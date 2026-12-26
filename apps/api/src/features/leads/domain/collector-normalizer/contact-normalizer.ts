import { EMPTY, RECENT_PHONE_EVIDENCE_DAYS } from './constants';
import { isBaltimoreVariant } from './flow-policy';
import { clean } from './text-cleaner';
import { firstNonEmpty, memoryValue } from './text-cleaner';
import { isVehicleStatement } from './vehicle-normalizer';
import type { CollectorInput } from './types';

// Accept spoken/grouped US numbers such as "704 699 07 61" while keeping
// the area code and exact 10/11-digit boundary checks that prevent prices,
// mileage, years, or IDs from becoming phone evidence.
const PHONE_PATTERN = /(?<!\d)(?:\+?1[\s().,-]*)?(?:\([2-9]\d{2}\)|[2-9]\d{2})(?:[\s().,-]*\d){7}(?!\d)/g;
const EXPLICIT_PHONE_LABEL_PATTERN = /(?:phone(?:\s*(?:number|#))?|mobile(?:\s*(?:phone|#))?|cell(?:ular)?(?:\s*(?:phone|#))?|telephone|tel(?:ephone)?|teléfono|telefono|celular|m[oó]vil|n[uú]mero\s+de\s+tel[eé]fono)\b/iu;

export function extractPhone(value: string | null | undefined): string {
  const source = clean(value);
  const repeatedExchange = source.match(/(?<!\d)([2-9]\d{2})[\s.-]+(\d{3})[\s.-]+\2[\s.-]+(\d{4})(?!\d)/);
  if (repeatedExchange) return `+1${repeatedExchange[1]}${repeatedExchange[2]}${repeatedExchange[3]}`;
  const direct = /^\+?[\d\s().,-]+$/.test(source)
    && (source.replace(/\D/g, '').length === 10 || (source.replace(/\D/g, '').length === 11 && source.replace(/\D/g, '').startsWith('1')))
    ? source
    : EMPTY;
  const match = direct || source.match(PHONE_PATTERN)?.[0] || EMPTY;
  if (!match) return EMPTY;
  const digits = match.replace(/\D/g, '');
  if (digits.length === 10) return `+1${digits}`;
  return digits.length === 11 && digits.startsWith('1') ? `+${digits}` : EMPTY;
}

export function extractExplicitPhone(value: string | null | undefined): string {
  const source = clean(value);
  const label = source.match(EXPLICIT_PHONE_LABEL_PATTERN);
  if (!label || label.index === undefined) return EMPTY;

  // OCR commonly puts the value on the next line, so inspect only the short
  // span immediately after the label. This prevents an ID/passport number
  // elsewhere in the document from being mistaken for the sender's phone.
  const afterLabel = source.slice(label.index + label[0].length, label.index + label[0].length + 80);
  return extractPhone(afterLabel);
}

export function extractRecentMessagePhone(
  messages: Array<{ body?: string | null; direction?: string | null; occurred_at?: string | Date | null; is_attachment_evidence?: boolean }>,
  referenceAt: Date,
  maxAgeDays = RECENT_PHONE_EVIDENCE_DAYS,
): string {
  const cutoff = referenceAt.getTime() - maxAgeDays * 24 * 60 * 60 * 1000;
  return messages
    .map((message) => ({
      body: String(message.body ?? ''),
      direction: String(message.direction ?? '').toLowerCase(),
      occurredAt: message.occurred_at ? new Date(message.occurred_at).getTime() : Number.NaN,
      isAttachmentEvidence: message.is_attachment_evidence === true,
    }))
    .filter((message) => message.direction === 'inbound' && Number.isFinite(message.occurredAt) && message.occurredAt >= cutoff && message.occurredAt <= referenceAt.getTime())
    .sort((left, right) => right.occurredAt - left.occurredAt)
    .map((message) => message.isAttachmentEvidence ? extractExplicitPhone(message.body) : extractPhone(message.body))
    .find(Boolean) ?? EMPTY;
}

export function isPhoneOnlyLine(value: string): boolean {
  const source = clean(value);
  const digits = source.replace(/\D/g, '');
  const numericGroups = source.match(/\d+/g)?.length ?? 0;
  const isCanonicalPhoneLength = digits.length === 10 || (digits.length === 11 && digits.startsWith('1'));
  // GHL can prepend or duplicate a spoken area-code fragment, producing a
  // grouped phone line longer than 10/11 digits (for example
  // `301 455 455-4350`). Do not let the hyphen in that phone be interpreted
  // as a down-payment range. Comma-separated values remain eligible for
  // monetary ranges such as `10,000 - 12,000`.
  const isGroupedPhone = digits.length >= 10 && digits.length <= 15
    && numericGroups >= 3
    && !/,/.test(source);
  return (isCanonicalPhoneLength || isGroupedPhone)
    && !/[a-záéíóúüñ]/i.test(source);
}

export function isPhoneAreaCodeAmount(value: string, phone: string): boolean {
  const areaCode = phone.match(/^\+1(\d{3})/)?.[1] ?? EMPTY;
  return Boolean(areaCode && clean(value).replace(/\D/g, '') === areaCode);
}

const BUSINESS_NAME_MARKERS = /\b(?:auto\s*sales|motors?|dealership|dealer|llc|inc(?:orporated)?|corp(?:oration)?|company|tatuajes?|tattoos?|operaciones?|operations?|transport(?:ation)?|logistics|construction|remodeling|roofing|realty|consulting|services?|servicios?|shop|tienda|salon|barbershop|restaurant)\b/i;
const QUALIFICATION_RESPONSE_MARKERS = /\b(?:today|hoy|asap|as soon as possible|immediately|inmediato|para ya|ahora mismo|now if possible|if possible now|ahora si se puede|si es posible ahora|lo m[aá]s pronto posible|lo antes posible|lo antes que pueda|this week|esta semana|this month|este mes|next week|pr[oó]xima? semana|siguiente semana|next month|pr[oó]ximo mes|siguiente mes|(?:el\s+)?mes que viene|el otro mes|otro mes|mes entrante|baltimore|baltimor|baltmore|baltimroe|balitmore|baltimre|baltimorre|baltimoro|balitmor|baltimo|bomltimo|maryland|where are you located|where are you|what|which|how|como\s+as[ií]|how\s+so|what\s+do\s+you\s+mean|d[oó]nde est[aá]n ubicad[oa]s?|d[oó]nde est[aá]n|qué|que|ubicaci[oó]n|ubicados?|cu[aá]l(?:\s+ser[ií]a)?|ser[ií]a|gracias|thank you|thank|vehicle|car|auto|carro|coche|veh[ií]culo|suv|sedan|truck|troca|pickup|pick-up|van|minivan|crossover|coupe|coupé|hatchback|motorcycle|moto|requirements?|requisitos?|yes|yeah|yep|sim|correct|tengo|tiene|have it|i have|i'm looking|im looking|looking for|busco|buscando|quiero|want|buy|buying|purchase|purchasing|comprar|comprando|compra|interested|si|sí|no|no tengo|papeles?|cheques?|checks?|aplicar|apply|perfecto|perfect|claro|bien|bueno)\b/i;
const PROFILE_DISPLAY_LABEL_MARKERS = /\b(?:me\s+puede(?:s)?\s+(?:mandar|enviar)|(?:mandar|enviar)\s+(?:fotos?|informaci[oó]n)|fotos?\s+de|copiar)\b/i;
const CAMPAIGN_INFORMATION_LABEL = /^(?:m[aá]s\s+informaci[oó]n|m[aá]s\s+info|more\s+information|details)$/i;
const CAMPAIGN_INTEREST_LABEL = /^me\s+interrwa\s+lo\s+del$/i;
const VEHICLE_QUESTION_PROFILE_LABEL = /^tienen?\s+(?:un[ao]?\s+)?(?:ford|honda|toyota|chevrolet|chevy|nissan|hyundai|kia|mazda|jeep|ram|gmc|bmw|audi|lexus|acura|volvo|tesla|dodge|chrysler|buick|cadillac|lincoln|subaru|volkswagen)\b/i;
const GENERIC_VEHICLE_INTENT = /\b(?:need|needs|looking\s+for|want|wants|seeking|shopping\s+for|trying\s+to\s+find|necesito|busco|buscando|quiero|me\s+interesa)\b[\s\S]*\b(?:vehicle|car|auto|carro|coche|veh[ií]culo|truck|suv|sed[aá]n|van|camioneta|pickup|pick-up)\b/i;
const INVENTORY_INTENT = /\b(?:inventory|inventario|see\s+(?:the\s+)?inventory|can\s+i\s+see|show\s+me|mu[eé]strame|ver\s+(?:el\s+)?inventario)\b/i;
const GREETING_ONLY = /^(?:(?:hola|ola)[,.!?\s]+)?(?:buen\s+d[ií]a|buenos\s+d[ií]as|buenas\s+tardes|buenas\s+noches|saludos|hello|hi|hey|hola|ola|greetings)(?:[,.!?\s]+bendiciones)?[,.!?\s]*$/i;
const SINGLE_WORD_NAME_BLOCKLIST = /^(?:ok(?:ay|ey)?|si|s[ií]|sim|yes|no|yeah|yep|correct|cash|today|hoy|now|ahora|asap|inmediato|exacto|exactamente|stop|need|vehicle|car|auto|carro|coche|veh[ií]culo|requirements?|requisitos?|information|informaci[oó]n|details?|detalles?|location|baltimore|baltimor|baltmore|baltimroe|balitmore|baltimre|baltimorre|baltimoro|balitmor|baltimo|bomltimo|maryland|virginia|laurel|rosedale|sterling|elkton|manda|nada|bale|vale|ubicaci[oó]n|ubicasion|tacoma|toyota|hummer|honda|ford|nissan|chevrolet|chevy|hyundai|kia|mazda|subaru|volkswagen|vw|jeep|ram|gmc|bmw|mercedes|audi|lexus|acura|volvo|tesla|dodge|chrysler|buick|cadillac|lincoln|infiniti|genesis|mini|porsche|jaguar|rivian|lucid|mitsubishi|pontiac|saturn|oldsmobile|fiat|suzuki|isuzu|scion|mustang|rav4|civic|accord|camry|corolla|highlander|sienna|4runner|tundra|sequoia|prius|avalon|maverick|ranger|bronco|explorer|expedition|escape|edge|pilot|passport|ridgeline|odyssey|sierra|silverado|tahoe|suburban|traverse|equinox|camaro|malibu|blazer|colorado|yukon|acadia|terrain|wrangler|gladiator|cherokee|compass|renegade|charger|challenger|durango|journey|caravan|pacifica|frontier|titan|rogue|pathfinder|altima|sentra|versa|maxima|armada|sportage|telluride|sorento|soul|rio|palisade|santa fe|tucson|elantra|sonata|veloster|wrx|forester|outback|ascent|impreza|atlas|tiguan|jetta|passat|cayenne|range rover|defender|rlx|suv|sedan|truck|troca|pickup|pick-up|van|minivan|crossover|coupe|coupé|hatchback|motorcycle|moto|camioneta|financiar|finance|financing|down|payment|enganche|documents?|documentos?|identificaci[oó]n|income|ingresos|proof|prueba|phone|tel[eé]fono|number|n[uú]mero)$/i;
const NAME_DECLARATION = /(?:me llamo|mi nombre (?:es|se llama|se)|soy|yo soy|my name is|my name['’]s|i am|i['’]m|this is|call me(?!\s+at\b)|ll[aá]mame)\s+([a-záéíóúüñ][a-záéíóúüñ' -]{1,80})/i;
const MISWRITTEN_NAME_DECLARATION = /\b(?:mi|my)\s+(?:number|n[uú]mero)\s+(?:es|is)\s+([\p{L}][\p{L}'’-]*)/iu;
const DECLARED_NAME_CONTINUATION = /\s+(?:y|and|pero)\s+(?=(?:me|yo|estoy|ando|voy|busco|buscando|quiero|necesito|tengo|puedo|podr[ií]a|looking|i|my|the|a|un|una)\b)/i;
const NAME_QUESTION = /(?:__NAME_PROMPT__|what(?:'s| is)?\s+(?:your|the)\s+name|full\s+name|what\s+should\s+i\s+call|how\s+do\s+you\s+(?:call|go by)|c[oó]mo\s+te\s+llamas|cu[aá]l\s+es\s+tu\s+nombre|dime\s+tu\s+nombre|con\s+qui[eé]n\s+tengo\s+el\s+gusto)/i;
export const PHONE_LIKE_TEXT = /\b(?:mi|my)\s+(?:n[uú]mero|number|phone|tel[eé]fono|telephone|contact)\b/i;
const REAL_NAME_TOKEN = "[\\p{L}\\p{M}]+(?:[-'][\\p{L}\\p{M}]+)*";
const REAL_NAME_PATTERN = new RegExp(`^${REAL_NAME_TOKEN}(?:\\s+${REAL_NAME_TOKEN})*$`, 'u');
const NATIVE_WHATSAPP_NAME_PATTERN = /^[\p{L}\p{M}\d]+(?:[-'][\p{L}\p{M}\d]+)*(?:\s+[\p{L}\p{M}\d]+(?:[-'][\p{L}\p{M}\d]+)*)*$/u;
const NAME_SUFFIX_PUNCTUATION = /\b(jr|sr|ii|iii|iv|v)\.(?=\s|,|$)/gi;
const CONVERSATIONAL_NAME_PREFIX = /^(?:(?:hola|hello|hi|hey)[,!\s]+(?:(?:(?:le|les|te)\s+saluda(?:n)?|saludos?\s+de)[,!\s]+)?|(?:habla|abla)\s+)/i;
const TECHNICAL_NAME_LABEL = /^(?:precio|price)\s+(?:de|of)\b/i;
const LOCATION_RESPONSE = /^(?:(?:yo\s+)?(?:estoy|vivo))\s+en\b/i;
const ENGLISH_LOCATION_RESPONSE = /^(?:i(?:'m| am)\s+)?(?:in|from|near|around|located\s+in)\s+(?:maryland|md|virginia|va|pennsylvania|pa|delaware|de|new\s+york|ny|new\s+jersey|nj|district\s+of\s+columbia|washington\s+dc|dc)$/i;
const NAME_PARTICLES = new Set(['da', 'de', 'del', 'der', 'di', 'la', 'las', 'los', 'van', 'von', 'y']);

function declaredNameCandidate(value: string): string {
  const source = clean(value);
  const miswrittenName = source.match(MISWRITTEN_NAME_DECLARATION);
  if (miswrittenName) return miswrittenName[1].trim();
  const match = source.match(NAME_DECLARATION);
  if (!match) return EMPTY;
  return match[1].split(DECLARED_NAME_CONTINUATION)[0].trim();
}

function formatPersonalName(value: string): string {
  if (isLikelyBusinessName(value) || !REAL_NAME_PATTERN.test(value)) return value;
  return value.split(/\s+/).map((part, index) => {
    const lower = part.toLocaleLowerCase();
    if (index > 0 && NAME_PARTICLES.has(lower)) return lower;
    return lower.split(/([-'])/).map((piece) => /[-']/.test(piece) ? piece : piece ? `${piece[0].toLocaleUpperCase()}${piece.slice(1)}` : piece).join('');
  }).join(' ');
}

function normalizeNameSuffixPunctuation(value: string): string {
  return value.replace(NAME_SUFFIX_PUNCTUATION, '$1').replace(/,\s*$/, '').trim();
}

export function isInvalidRealName(value: string | null | undefined, catalogValues: readonly string[] = []): boolean {
  const normalized = clean(value).replace(/\s+/g, ' ').trim().toLocaleLowerCase();
  const repeatedEasternsDealerSuffix = /\s+e?de\s+easterns\s+motors(?:\s+e?de\s+easterns\s+motors)*$/i.test(normalized);
  const vehicleAlternativeLabel = /^(?:o\s+)?(?:alguna\s+parecida|algo\s+parecido|alguna\s+similar|algo\s+similar)$/i.test(normalized);
  return Boolean(normalized && (repeatedEasternsDealerSuffix || vehicleAlternativeLabel || catalogValues.some((candidate) => candidate.trim().replace(/\s+/g, ' ').toLocaleLowerCase() === normalized)));
}

function stripConversationalNamePrefix(value: string): string {
  return value.replace(CONVERSATIONAL_NAME_PREFIX, '').trim();
}

export function isValidRealName(value: string | null | undefined): boolean {
  const candidate = normalizeNameSuffixPunctuation(clean(value));
  if (!candidate || !REAL_NAME_PATTERN.test(candidate)) return false;
  const tokens = candidate.split(/\s+/);
  return tokens.some((token) => token.replace(/[-']/g, '').length >= 2)
    && tokens.every((token) => token.toLocaleLowerCase() === 'y'
    || token.replace(/[-']/g, '').length >= 2
    || /^[A-ZÁÉÍÓÚÜÑ]\.?$/u.test(token));
}

export function isLikelyBusinessName(value: string | null | undefined): boolean {
  return BUSINESS_NAME_MARKERS.test(clean(value));
}

export function isLikelyProfileDisplayName(value: string | null | undefined): boolean {
  return PROFILE_DISPLAY_LABEL_MARKERS.test(clean(value)) || NAME_DECLARATION.test(clean(value)) || !isValidRealName(value);
}

export function normalizeRealName(value: string | null | undefined, additionalInvalidValues: readonly string[] = []): string {
  // GHL Messenger profile labels can contain decorative emoji/symbols. Strip
  // only those decorations before validation so a valid name such as
  // `Andrea⚘️` is retained instead of being persisted as an empty value.
  const decoratedCandidate = clean(value).normalize('NFC').replace(/[\p{So}\p{Sk}\p{Cf}\uFE0F]/gu, '').replace(/\s+/g, ' ').trim();
  const declaredCandidate = declaredNameCandidate(decoratedCandidate) || decoratedCandidate;
  const candidate = normalizeNameSuffixPunctuation(stripConversationalNamePrefix(declaredCandidate));
  if (!candidate || isInvalidRealName(candidate, additionalInvalidValues)) return EMPTY;
  if (PHONE_LIKE_TEXT.test(candidate) || candidate.replace(/\D/g, '').length >= 7) return EMPTY;
  if (!isValidRealName(candidate)) return EMPTY;
  if (TECHNICAL_NAME_LABEL.test(candidate) || LOCATION_RESPONSE.test(candidate) || ENGLISH_LOCATION_RESPONSE.test(candidate)) return EMPTY;
  if (PROFILE_DISPLAY_LABEL_MARKERS.test(candidate)) return EMPTY;
  if (CAMPAIGN_INTEREST_LABEL.test(candidate)) return EMPTY;
  // Language-selection replies are conversation metadata, not buyer names.
  if (/^(?:espa[nñ]ol|english|ingl[eé]s|i\s+speak\s+(?:english|spanish|espa[nñ]ol)|speak\s+english|hablo\s+(?:ingl[eé]s|espa[nñ]ol))$/i.test(candidate)) return EMPTY;
  if (SINGLE_WORD_NAME_BLOCKLIST.test(candidate) || isBaltimoreVariant(candidate)) return EMPTY;
  if (QUALIFICATION_RESPONSE_MARKERS.test(candidate) || GENERIC_VEHICLE_INTENT.test(candidate) || INVENTORY_INTENT.test(candidate) || GREETING_ONLY.test(candidate) || isVehicleStatement(candidate)) return EMPTY;
  if (candidate.length > 100 || candidate.split(/\s+/).length > 5) return EMPTY;
  return formatPersonalName(candidate);
}

/**
 * Social channels provide a display identity rather than a typed name field.
 * Keep it verbatim so names made only of emoji/symbols are not replaced by
 * `Lead`. Conversational location replies are excluded because they can be
 * present in the same payload when GHL has no native profile name.
 */
export function profileDisplayNameFromInput(input: CollectorInput, invalidRealNames: readonly string[] = []): string {
  const candidate = firstNonEmpty(input.contact_name, input.contactName, input.profile?.name, input.name);
  if (!candidate
    || /^lead$/i.test(candidate)
    || /^\(lead\s+(?:sin\s+nombre|without\s+name)\)$/i.test(candidate)
    || ENGLISH_LOCATION_RESPONSE.test(candidate)
    || LOCATION_RESPONSE.test(candidate)
    || CAMPAIGN_INFORMATION_LABEL.test(candidate)
    || CAMPAIGN_INTEREST_LABEL.test(candidate)
    || VEHICLE_QUESTION_PROFILE_LABEL.test(candidate)
    || !/\p{L}/u.test(candidate)) return EMPTY;
  if (isInvalidRealName(candidate, invalidRealNames)) return EMPTY;
  return candidate;
}

const NON_CONVERSATIONAL_METADATA_LINE = /(?:\b(?:headline|source\s+url|attribution|ad\s*(?:id|name)|opportunity\s+(?:created|updated|changed)|employee\s+action\s+log\s+(?:created|updated|changed))\b|https?:\/\/|fb\.me\/|\.post\b)/i;

export function extractRealNameFromText(value: string, options: { onlyAfterNameQuestion?: boolean; invalidRealNames?: readonly string[] } = {}): string {
  const lines = String(value ?? '').replace(/\r\n?/g, '\n').split(/\n+/).map(clean).filter((line) => line && !NON_CONVERSATIONAL_METADATA_LINE.test(line));
  const segments = lines.flatMap((line) => line.split(/[.!?;]+/).map(clean).filter(Boolean));
  let firstCandidate = EMPTY;
  let nameAfterQuestion = EMPTY;
  let nameQuestionWindow = 0;
  for (const [index, segment] of segments.entries()) {
    if (NAME_QUESTION.test(segment)) {
      // The answer can arrive after several inbound messages (or after the
      // same message is repeated by GHL). Keep a bounded window so a later
      // qualification answer is not mistaken for the buyer's name.
      nameQuestionWindow = 8;
      continue;
    }
    const isAfterNameQuestion = nameQuestionWindow > 0;
    if (nameQuestionWindow > 0) nameQuestionWindow -= 1;
    const declared = normalizeRealName(declaredNameCandidate(segment), options.invalidRealNames);
    if (declared && (!options.onlyAfterNameQuestion || isAfterNameQuestion)) return declared;
    if (options.onlyAfterNameQuestion && !isAfterNameQuestion) continue;
    const candidate = segment.replace(/[.!?,;:]+$/g, '');
    if (options.onlyAfterNameQuestion) {
      const intentStart = candidate.search(/\b(?:busco|buscando|quiero|necesito|ando|estoy|vivo|tengo|me\s+interesa(?:n)?|interesa|interesan|looking|interested|need|want|buy|buying|purchase|purchasing|comprar|comprando|compra|voy|can|could|send|please|i\s+am|i'm)\b/i);
      if (intentStart > 0) {
        const prefix = candidate.slice(0, intentStart).replace(/\b(?:y|and)\s*$/i, '').trim();
        const hasNameLikeInterestLead = /\bme\s+interesa(?:n)?\b/i.test(candidate.slice(intentStart));
        const namePrefix = prefix.split(/\s+/).length >= 2 || hasNameLikeInterestLead
          ? normalizeRealName(prefix, options.invalidRealNames)
          : EMPTY;
        if (namePrefix) return namePrefix;
      }
    }
    const isTitleCasedToken = candidate[0] === candidate[0].toLocaleUpperCase() || candidate === candidate.toLocaleUpperCase();
    const isOneWordName = /^[a-záéíóúüñ][a-záéíóúüñ'-]{1,39}$/i.test(candidate) && isTitleCasedToken && !SINGLE_WORD_NAME_BLOCKLIST.test(candidate);
    const isFullName = /^[a-záéíóúüñ][a-záéíóúüñ'-]*(?:\s+[a-záéíóúüñ][a-záéíóúüñ'-]*){1,3}$/i.test(candidate);
    if (!isOneWordName && !isFullName) continue;
    const previousSegment = segments[index - 1] ?? EMPTY;
    const nextSegment = segments[index + 1] ?? EMPTY;
    if (isOneWordName && (/(?:^|\s)(?:no|not|manda|send|give)\s*$/i.test(previousSegment) || /^(?:una?|nada|vale|bale|ubicaci[oó]n)$/i.test(nextSegment))) continue;
    if (GENERIC_VEHICLE_INTENT.test(candidate) || /\b(?:quiero|busco|necesito|tengo|carro|auto|veh[ií]culo|suv|sedan|truck|troca|camioneta|pickup|van|financiar|finance|down|payment|hoy|today|yes|no)\b/i.test(candidate)) continue;
    const name = normalizeRealName(candidate, options.invalidRealNames);
    if (!name) continue;
    if (nameQuestionWindow > 0) {
      nameAfterQuestion = name;
      return nameAfterQuestion;
    }
    if (!firstCandidate) {
      firstCandidate = name;
      continue;
    }
    const previous = firstCandidate.toLocaleLowerCase();
    const current = name.toLocaleLowerCase();
    if (current.length > previous.length && current.startsWith(previous)) firstCandidate = name;
  }
  return nameAfterQuestion || (options.onlyAfterNameQuestion ? EMPTY : firstCandidate);
}

export function extractDeclaredRealNameFromText(value: string, invalidRealNames: readonly string[] = []): string {
  const lines = String(value ?? '').replace(/\r\n?/g, '\n').split(/\n+/).map(clean).filter((line) => line && !NON_CONVERSATIONAL_METADATA_LINE.test(line));
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const explicit = normalizeRealName(declaredNameCandidate(line), invalidRealNames);
    if (explicit) return explicit;
    if (!NAME_QUESTION.test(line)) continue;
    for (let offset = 1; offset <= 8 && index + offset < lines.length; offset += 1) {
      const answer = normalizeRealName(lines[index + offset], invalidRealNames);
      if (answer) return answer;
    }
  }
  return EMPTY;
}

export function profileNameFromInput(input: CollectorInput, allowDecoratedProfileName = false, invalidRealNames: readonly string[] = []): string {
  const candidate = firstNonEmpty(input.contact_name, input.contactName, input.profile?.name, input.name);
  if (!allowDecoratedProfileName) return isLikelyProfileDisplayName(candidate) ? EMPTY : normalizeRealName(candidate, invalidRealNames);
  if (!candidate || /[\p{N}]/u.test(candidate)) return EMPTY;
  const withoutDecoration = candidate.normalize('NFC').replace(/[\p{So}\p{Sk}\p{Cf}\uFE0F]/gu, '').replace(/\s+/g, ' ').trim();
  return isLikelyProfileDisplayName(withoutDecoration) ? EMPTY : normalizeRealName(withoutDecoration, invalidRealNames);
}

export function normalizeNativeWhatsappName(value: string | null | undefined, invalidRealNames: readonly string[] = []): string {
  const rawCandidate = clean(value).normalize('NFC').replace(/\s+/g, ' ').trim();
  const candidate = normalizeNameSuffixPunctuation(stripConversationalNamePrefix(rawCandidate));
  if (!candidate
    || /^lead$/i.test(candidate)
    || /^\(lead\s+(?:sin\s+nombre|without\s+name)\)$/i.test(candidate)
    || !/\p{L}/u.test(candidate)
    || /[\p{So}\p{Sk}\p{Cf}\uFE0F]/u.test(rawCandidate)
    || !NATIVE_WHATSAPP_NAME_PATTERN.test(candidate)
    || isInvalidRealName(candidate, invalidRealNames)
    || GREETING_ONLY.test(candidate)
    || /^buenas$/i.test(candidate)
    || PHONE_LIKE_TEXT.test(candidate)
    || LOCATION_RESPONSE.test(candidate)
    || ENGLISH_LOCATION_RESPONSE.test(candidate)
    || SINGLE_WORD_NAME_BLOCKLIST.test(candidate)
    || QUALIFICATION_RESPONSE_MARKERS.test(candidate)
    || GENERIC_VEHICLE_INTENT.test(candidate)
    || PROFILE_DISPLAY_LABEL_MARKERS.test(candidate)
    || isVehicleStatement(candidate)
    || candidate.split(/\s+/).length > 5) return EMPTY;
  return REAL_NAME_PATTERN.test(candidate) ? formatPersonalName(candidate) : candidate;
}

/**
 * WhatsApp profile names are the identity fallback when the transcript does
 * not contain a reliably declared name. Preserve the platform display value;
 * it may be a handle (for example, `libansandoval313`) rather than a legal name.
 */
export function whatsappProfileNameFallback(value: string | null | undefined, invalidRealNames: readonly string[] = []): string {
  const candidate = clean(value).normalize('NFC').replace(/\s+/g, ' ').trim();
  if (!candidate
    || /^lead$/i.test(candidate)
    || /^\(lead\s+(?:sin\s+nombre|without\s+name)\)$/i.test(candidate)
    || GREETING_ONLY.test(candidate)
    || /^buenas$/i.test(candidate)
    || isInvalidRealName(candidate, invalidRealNames)) return EMPTY;
  return candidate;
}

export function realNameFromQualificationMemory(memory: string | null | undefined, invalidRealNames: readonly string[] = []): string {
  return normalizeRealName(memoryValue(memory ?? EMPTY, ['real_name', 'real name', 'customer_name', 'customer name', 'contact_name', 'contact name', 'full_name', 'full name', 'name', 'nombre_real', 'nombre real', 'nombre completo', 'nombre']), invalidRealNames);
}
