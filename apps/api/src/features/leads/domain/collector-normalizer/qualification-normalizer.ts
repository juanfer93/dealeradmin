import { EMPTY } from './constants';
import { detectLeadLanguage } from './language-normalizer';
import type { CollectorLanguage } from './types';
import { clean, conversationalEvidence } from './text-cleaner';

const TIMELINE_MONTHS: Array<[string, string, string]> = [
  ['january', 'enero', 'jan(?:uary)?'],
  ['february', 'febrero', 'feb(?:ruary)?'],
  ['march', 'marzo', 'mar(?:ch)?'],
  ['april', 'abril', 'apr(?:il)?'],
  ['may', 'mayo', 'may'],
  ['june', 'junio', 'jun(?:e)?'],
  ['july', 'julio', 'jul(?:y)?'],
  ['august', 'agosto', 'aug(?:ust)?'],
  ['september', 'septiembre', 'sep(?:t(?:ember|iembre)?|tiembre)|setiembre'],
  ['october', 'octubre', 'oct(?:ober)?'],
  ['november', 'noviembre', 'nov(?:ember)?'],
  ['december', 'diciembre', 'dec(?:ember)?'],
];

const TIMELINE_QUESTION = /\b(?:when (?:are you|do you|would you|will you) (?:plan(?:ning)? to )?(?:buy|purchase)|when are you looking to buy|what month (?:do you|are you planning to) (?:buy|purchase)|cu[aá]ndo (?:planeas|piensas|quieres|vas a|te gustar[ií]a) (?:comprar|adquirir)|en qu[eé] mes (?:planeas|piensas|quieres|vas a) (?:comprar|adquirir))\b/i;
const EXPLICIT_MONTH_TIMING = /\b(?:in|en|para|by|during|this|next|pr[oó]ximo|pr[oó]xima|siguiente)\s+(?:january|jan|enero|february|feb|febrero|march|mar|marzo|april|apr|abril|may|mayo|june|jun|junio|july|jul|julio|august|aug|agosto|september|sept|sep|septiembre|setiembre|october|oct|octubre|november|nov|noviembre|december|dec|diciembre)\b/i;
const MONTH_NAMES_PATTERN = TIMELINE_MONTHS.map(([, spanish, pattern]) => `(?:${pattern}|${spanish})`).join('|');

function timelineMonth(value: string): [string, string] | null {
  const source = clean(value).toLowerCase();
  for (const [english, spanish, pattern] of TIMELINE_MONTHS) {
    if (new RegExp(`\\b(?:${pattern}|${spanish})\\b`, 'i').test(source)) return [english, spanish];
  }
  return null;
}

function timelineDate(value: string): string {
  const source = clean(value).toLowerCase();
  const spanish = source.match(/\b(0?[1-9]|[12]\d|3[01])\s+de\s+(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)\b/i);
  if (spanish) return `${Number(spanish[1])} de ${spanish[2].replace(/^setiembre$/i, 'septiembre')}`;
  const english = source.match(/\b(january|february|march|april|may|june|july|august|september|october|november|december)\s+(0?[1-9]|[12]\d|3[01])(?:st|nd|rd|th)?\b/i);
  if (english) return `${english[1].toLowerCase()} ${Number(english[2])}`;
  const englishDayFirst = source.match(/\b(0?[1-9]|[12]\d|3[01])(?:st|nd|rd|th)?\s+(?:of\s+)?(january|february|march|april|may|june|july|august|september|october|november|december)\b/i);
  if (englishDayFirst) return `${englishDayFirst[2].toLowerCase()} ${Number(englishDayFirst[1])}`;
  return EMPTY;
}

export function extractTimeline(message: string): string {
  const source = String(message ?? '').replace(/\r\n?/g, '\n').trim();
  if (!source) return EMPTY;
  const timingSource = source.replace(/\b(?:ahora mismo|right now|at this moment)\b/gi, (phrase, offset: number) => {
    const lineStart = source.lastIndexOf('\n', offset) + 1;
    const lineEnd = source.indexOf('\n', offset);
    const line = source.slice(lineStart, lineEnd < 0 ? source.length : lineEnd);
    return /\b(?:down|payment|enganche|pago\s+inicial|gasto|expense)\b/i.test(line) ? ' ' : phrase;
  }).replace(/[^\n;.!?]*\b(?:down\s*payment|downpayment|payment|enganche|pago\s+inicial|inicial)\b[^\n;.!?]*/gi, (clause) =>
    /\b(?:buy|purchase|comprar|adquirir)\b/i.test(clause) ? clause : clause.replace(/\b(?:tomorrow|mañana|today|hoy|this week|esta semana|next week|pr[oó]xima semana|siguiente semana|la otra semana|this weekend|este fin de semana|el fin de semana|este finde|el finde)\b/gi, ' '),
  );
  const lines = timingSource.split(/\r?\n/).map(clean).filter(Boolean);
  for (let index = 0; index < lines.length; index += 1) {
    const month = timelineMonth(lines[index]);
    if (month && TIMELINE_MONTHS.some(([, spanish, pattern]) => new RegExp(`^\\s*(?:${pattern}|${spanish})\\s*[.!?]*$`, 'i').test(lines[index]))) {
      const previousLines = lines.slice(Math.max(0, index - 3), index);
      if (previousLines.some((line) => TIMELINE_QUESTION.test(line))) return normalizeTimeline(lines[index]);
    }
  }
  const customerEvidence = conversationalEvidence(timingSource);
  // A customer may state the buying window, then append a follow-up question
  // in the same Messenger message (for example, “Esta semana, pero quisiera
  // más detalles…?”). The generic evidence filter drops question lines, so
  // preserve an explicit leading purchase window from those mixed messages.
  const leadingWeeklyAnswers = timingSource.split(/\r?\n/)
    .map(clean)
    .filter((line) => !line.includes('¿') && /\?/.test(line))
    .map((line) => line.match(/^\s*((?:this week|esta semana)\b)/i)?.[1] ?? EMPTY)
    .filter(Boolean);
  const timelineEvidence = [customerEvidence, ...leadingWeeklyAnswers].filter(Boolean).join('; ');
  const standaloneSaturday = lines.find((line) => /^(?:(?:el|este|this)\s+)?(?:s[aá]bado|saturday)[.!]*$/i.test(line));
  if (standaloneSaturday) return normalizeTimeline(standaloneSaturday);
  const date = timelineEvidence.match(/\b(?:\d{1,2}\s+de\s+(?:enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)|(?:january|february|march|april|may|june|july|august|september|october|november|december)\s+\d{1,2}(?:st|nd|rd|th)?|\d{1,2}(?:st|nd|rd|th)?\s+(?:of\s+)?(?:january|february|march|april|may|june|july|august|september|october|november|december))\b/i)?.[0];
  if (date) return timelineDate(date);
  // Conversation histories contain the dealer's own prompts. Never infer a
  // customer's purchase date from a date that appears only in a bot question
  // such as “are you buying this week?”. Keep the month-only answer handling
  // above, which uses the preceding question solely as context for that reply.
  const evidence = EXPLICIT_MONTH_TIMING.test(timelineEvidence)
    ? timelineEvidence
    : timelineEvidence.replace(new RegExp(`\\b(?:${MONTH_NAMES_PATTERN})\\b`, 'gi'), ' ');
  const explicitRelativeTiming = evidence.match(/\b(?:this weekend|este fin de semana|el fin de semana|este finde|el finde|la otra semana)\b/i)?.[0];
  if (explicitRelativeTiming) return normalizeTimeline(explicitRelativeTiming);
  const findTiming = (text: string): string => text.match(/\b(?:tomorrow|today|ma[ñn]ana|hoy|now if possible|if possible now|ahora si se puede|si es posible ahora|asap|as soon as possible|immediately|inmediato|para ya|ahora mismo|right now|at this moment|lo m[aá]s pronto posible|lo antes posible|lo antes que pueda|this week|esta semana|this month|este mes|este mea|esta mes|next week|pr[oó]xima? semana|siguiente semana|next month|pr[oó]ximo mes|siguiente mes|(?:el\s+)?mes que viene|mes entrante|el otro mes|otro mes|end of next month|a (?:fines?|finales?) del otro mes|a (?:fines?|finales?) del pr[oó]ximo mes|para (?:fines?|finales?) del (?:otro|pr[oó]ximo|siguiente) mes|within \d+ days?|en \d+ d[ií]as?|in \d+ (?:days?|weeks?|months?)|en \d+ (?:d[ií]as?|semanas?|mes(?:es)?)|in a month|en un mes|in two weeks|en dos semanas|jan(?:uary)?|enero|feb(?:ruary)?|febrero|mar(?:ch)?|marzo|apr(?:il)?|abril|may|mayo|jun(?:e)?|junio|jul(?:y)?|julio|aug(?:ust)?|agosto|sep(?:t(?:ember|iembre)?|tiembre)|setiembre|septiembre|oct(?:ober)?|octubre|nov(?:ember)?|noviembre|dec(?:ember)?|diciembre)\b/i)?.[0] ?? EMPTY;
  // "De una" is immediate only with a purchase verb or as a standalone
  // buying-time answer. In "en búsqueda de una RAV4" it is just an article.
  const immediatePurchase = /\b(?:comprar|adquirir|llevarme|cerrar\s+(?:el\s+)?trato)\s+de una\b/i.test(evidence)
    || lines.some((line, index) => /^de una[.!]*$/i.test(line)
      && lines.slice(Math.max(0, index - 3), index).some((previous) => TIMELINE_QUESTION.test(previous)));
  // A buyer may answer a payment question with "Nothing right now" and then
  // give their actual buying window. The negative answer is not a timeline.
  const match = immediatePurchase ? 'de una' : findTiming(evidence.replace(/\b(?:nothing|not|no|nada)\s+(?:right now|ahora mismo)\b/gi, ' '));
  if (match) {
    const isToday = /^(?:today|hoy)$/i.test(match);
    if (isToday) {
      const explicitPurchaseIntent = /\b(?:buy|purchase|comprar|adquirir|make\s+a\s+deal|cerrar\s+(?:un\s+)?trato|hacer\s+(?:un\s+)?trato)\b[^.!?;\n]{0,80}\b(?:today|hoy)\b|\b(?:today|hoy)\b[^.!?;\n]{0,80}\b(?:buy|purchase|comprar|adquirir|make\s+a\s+deal|cerrar\s+(?:un\s+)?trato|hacer\s+(?:un\s+)?trato)\b/i.test(customerEvidence);
      const standaloneUrgency = /\b(?:asap|as soon as possible|immediately|inmediato|para ya|ahora mismo|right now|at this moment|lo m[aá]s pronto posible|lo antes posible|lo antes que pueda|de una)\b/i.test(customerEvidence);
      const directAnswer = lines.some((line, index) => /^(?:today|hoy)(?:\s+same\s+day|\s+mismo)?[.!]*$/i.test(line)
        && (/\b(?:today|hoy)\s+mismo\b/i.test(line)
          || /^(?:today|hoy)[.!]*$/i.test(line)
          || lines.slice(Math.max(0, index - 3), index).some((previous) => TIMELINE_QUESTION.test(previous))));
      if (!explicitPurchaseIntent && !standaloneUrgency && !directAnswer) {
        const nextTiming = findTiming(evidence.replace(/\b(?:today|hoy)\b/gi, ' '));
        return nextTiming ? normalizeTimeline(nextTiming) : EMPTY;
      }
    }
    return normalizeTimeline(match);
  }
  if (/\b(?:quiero|quisiera|deseo|me gustar[ií]a|i want|i would like|i'd like)\b[^.!?\n]{0,100}\b(?:ver|mirar|revisar|conocer|see|look at|check|review)\b[^.!?\n]{0,100}\b(?:modelos?|opciones?|inventario|precios?|models?|options?|inventory|prices?)\b/i.test(customerEvidence)
    || /\b(?:m[aá]ndame|m[aá]ndeme|env[ií]ame|env[ií]eme|p[aá]same|comp[aá]rteme|dame)\b[^.!?\n]{0,100}\b(?:opciones?|referencias?|modelos?|inventario|veh[ií]culos?|cars?|trucks?|options?|references?|inventory)\b/i.test(customerEvidence)
    || /\b(?:para\s+ver\s+primero\s+(?:lo\s+)?que\s+(?:tienen|hay)|(?:quiero|quisiera|me\s+gustar[ií]a)\s+ver\s+primero\s+(?:lo\s+)?que\s+(?:tienen|hay))\b/i.test(customerEvidence)
    || /\b(?:primero\s+)?quiero\s+ver\s+(?:las\s+)?opciones\b|\bquisiera\s+(?:ver|mirar)\s+(?:las\s+)?opciones\b|\b(?:first\s+)?(?:i\s+want|i(?:'d|\s+would)\s+like)\s+to\s+see\s+(?:the\s+)?options\b/i.test(evidence)
    || /\b(?:solo|sólo|just|only)\b.*\b(?:mirar|mirando|ver|viendo|looking|browsing)\b/i.test(customerEvidence)
    || /\b(?:estoy|est[aá]|ando|sigo)\s+(?:(?:solo|s[oó]lo)\s+)?(?:mirando|viendo|observando|revisando)\b/i.test(customerEvidence)
    || /\b(?:por\s+(?:los?\s+)?momentos?|de\s+momento|por\s+ahora)\s+(?:(?:solo|s[oó]lo)\s+)?(?:estoy|ando|sigo)\s+(?:buscando|mirando|viendo)\b/i.test(customerEvidence)
    || /\b(?:quiero|quisiera|me\s+gustar[ií]a)\s+ver\s+(?:fotos?|im[aá]genes)\b/i.test(customerEvidence)) return 'exploring options';
  return EMPTY;
}

export function normalizeTimeline(value: string, language: CollectorLanguage = detectLeadLanguage(value)): string {
  const source = clean(value).toLowerCase();
  if (!source) return EMPTY;
  const spanish = language === 'es';
  const localized = (english: string, spanishValue: string): string => spanish ? spanishValue : english;
  const date = timelineDate(source);
  if (date) return date;
  if (/\b(tomorrow|today|ma[ñn]ana|hoy|now if possible|if possible now|ahora si se puede|si es posible ahora|asap|as soon as possible|immediately|inmediato|para ya|de una|ahora mismo|de inmediato|lo m[aá]s pronto posible|lo antes posible|lo antes que pueda)\b/i.test(source)) return 'today';
  if (/\b(?:this|este|el)\s+(?:weekend|fin de semana|finde)\b/i.test(source)) return localized('this weekend', 'este fin de semana');
  if (/\b(this|esta)\s+(week|semana)\b/i.test(source)) return localized('this week', 'esta semana');
  if (/^(?:(?:el|este|this)\s+)?(?:s[aá]bado|saturday)[.!]*$/i.test(source)) return localized('saturday', 'sábado');
  if (/\b(this|este|esta)\s+(?:month|mes|mea)\b/i.test(source)) return localized('this month', 'este mes');
  if (/\b(?:next|proxim[oa]|pr[oó]xim[oa]|siguiente)\s+(week|semana)\b|\bla\s+otra\s+semana\b/i.test(source)) return localized('next week', 'próxima semana');
  if (/\b(?:next|proxim[oa]|pr[oó]xim[oa]|siguiente)\s+(?:month|mes)\b|\b(?:el\s+)?mes que viene\b|\bmes entrante\b|\b(?:el\s+)?otro mes\b|\bend of next month\b|\ba (?:fines?|finales?) del (?:otro|pr[oó]ximo|siguiente) mes\b|\bpara (?:fines?|finales?) del (?:otro|pr[oó]ximo|siguiente) mes\b/i.test(source)) return localized('next month', 'próximo mes');
  if (/\b(30|thirty)\s+days?\b/i.test(source)) return localized('within 30 days', 'en 30 días');
  if (/\b(?:in|en)\s+(?:a|un|one|uno|two|dos|\d+)\s+(?:days?|d[ií]as?|weeks?|semanas?|months?|mes(?:es)?)\b/i.test(source)) return clean(value).toLowerCase();
  const month = timelineMonth(source);
  if (month) {
    const englishMonth = TIMELINE_MONTHS.some(([english]) => new RegExp(`\\b${english}\\b`, 'i').test(source));
    return englishMonth ? month[0] : localized(month[0], month[1]);
  }
  if (/\b(?:exploring options|explorando opciones)\b/i.test(source) || /\b(solo|sólo|just|only)\b.*\b(mirar|mirando|ver|viendo|looking|browsing)\b/i.test(source)) return localized('exploring options', 'explorando opciones');
  return EMPTY;
}

export function yesNo(value: string): 'yes' | 'no' | '' {
  const source = clean(value).toLowerCase();
  if (!source) return '';
  if (/\b(no|n[oó]|dont|don't|no tengo|i do not|do not have|don't have|not available)\b/i.test(source)) return 'no';
  if (/\b(yes|sí|si|yeah|yep|correct|tengo|cuento con|cuenta con|have it|i do|i have|available)\b/i.test(source)) return 'yes';
  return '';
}

export function mergeDocuments(current: string, message: string): { value: string; id: string; income: string } {
  const source = conversationalEvidence(message);
  const currentSource = clean(current);
  const standaloneIdentification = source
    .split(/[\n;,]+/)
    .map(clean)
    .some((line) => /^(?:id|tax[ -]?(?:id|identification)|taxpayer id|itin|identification|identificaci[oó]n|driver.?s license|license|licencia|passport|pasaporte)\.?$/i.test(line));
  const answer = (documentPattern: string): 'yes' | 'no' | '' => {
    const positive = 'yes|sí|si|yeah|yep|correct|tengo|cuento con|cuenta con|have it|i do|i have|available';
    const negative = "no|nó|dont|don't|no tengo|i do not|do not have|don't have|not available";
    const explicitNegative = source.match(new RegExp(`\\b(?:no\\s+(?:tengo\\s+)?|sin\\s+|do not have\\s+|don't have\\s+|dont have\\s+)(?:${documentPattern})`, 'iu'))?.[0] ?? '';
    if (explicitNegative) return 'no';
    const confirmation = `(?<![\\p{L}\\p{N}_])(?:${positive}|${negative})(?![\\p{L}\\p{N}_])`;
    const evidenceMatches = [...source.matchAll(new RegExp(confirmation, 'giu'))];
    const documentMatches = [...source.matchAll(new RegExp(documentPattern, 'giu'))];
    const nearestContext = documentMatches.flatMap((document) => evidenceMatches
      .map((answer) => {
        const documentStart = document.index ?? 0;
        const documentEnd = documentStart + document[0].length;
        const answerStart = answer.index ?? 0;
        const answerEnd = answerStart + answer[0].length;
        return { answer, distance: answerEnd <= documentStart ? documentStart - answerEnd : answerStart >= documentEnd ? answerStart - documentEnd : 0 };
      })
      .filter(({ distance }) => distance <= 160))
      .sort((left, right) => left.distance - right.distance)[0]?.answer[0] ?? '';
    const explicit = yesNo(nearestContext);
    if (explicit) return explicit;
    const currentSegment = currentSource.split(/[;,]/).find((segment) => new RegExp(documentPattern, 'i').test(segment)) ?? '';
    if (currentSegment) {
      const currentExplicit = yesNo(currentSegment);
      if (currentExplicit) return currentExplicit;
      return 'yes';
    }
    return '';
  };
  const id = standaloneIdentification ? 'yes' : answer('id\\b|tax[ -]?(?:id|identification)\\b|taxpayer id\\b|identification\\b|identificaci[oó]n\\b|driver.?s license\\b|license\\b|licencia\\b|itin\\b|passport\\b|pasaporte\\b');
  const income = answer('proof of income|income proof|prueba de ingresos|comprobante de ingresos|constancias? de trabajo|employment letters?|estados? de cuenta|account statements?|bank statements?|financial statements?|pay ?checks?|pay stubs?|check stubs?|personal checks?|cheques? de pagos?|me pagan (?:con|en) cheques?|cobro (?:con|en)?\\s*cheques?|recibo (?:el |mi )?pago en cheques?|cheques? de n[oó]mina|talones? de pago|colillas? de cheques?|recibos? de n[oó]mina|bank account|cuenta bancaria|cuenta de banco');
  const parts = [...new Set(clean(current).split(';').map(clean).filter(Boolean))];
  if (id && !/\b(?:id|tax[ -]?(?:id|identification)|taxpayer id|identification|identificación|license|licencia)\s*:/i.test(current) && !/\b(?:id|tax[ -]?(?:id|identification)|taxpayer id|identification|identificación|license|licencia)\b/i.test(current)) parts.push(`identification: ${id}`);
  if (income && !/\b(?:proof of income|income proof|prueba de ingresos|comprobante de ingresos)\s*:/i.test(current) && !/\b(?:proof of income|income proof|prueba de ingresos|comprobante de ingresos)\b/i.test(current)) parts.push(`proof of income: ${income}`);
  return { value: [...new Set(parts.filter(Boolean))].join('; '), id, income };
}
