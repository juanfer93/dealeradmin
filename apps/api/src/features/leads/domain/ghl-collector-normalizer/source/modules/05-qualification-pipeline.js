const historyForExtraction = stripCampaignButtonPhrases(stripNonConversationMetadata(rawHistory));
const amountRangeToken = '(?:\\d{1,3}(?:[,.]\\d{3})+|\\d+(?:[,.]\\d+)?\\s*(?:k|mil|thousand)?|(?:un|one|a|dos|two|tres|three|cuatro|four|cinco|five|seis|six|siete|seven|ocho|eight|nueve|nine|diez|ten)\\s+(?:mil|thousand)(?:\\s+(?:quinientos|five hundred))?)';
const amountRangeParts = (start, end, assumeThousands = false, separator = '-') => {
  const unit = `${start} ${end}`.match(/\b(?:mil|thousand|k)\b/i)?.[0] || '';
  const applyContext = (value) => {
    const trimmed = String(value).trim();
    if (unit && /^\\d+(?:[.,]\\d+)?$/.test(trimmed)) return `${trimmed} ${unit}`;
    if (assumeThousands && /^\d{1,2}(?:[.,]\d+)?$/.test(trimmed)) return `${trimmed} mil`;
    return trimmed;
  };
  const normalized = [amount(applyContext(start)), amount(applyContext(end))]
    .map((value) => Number(value))
    .filter((value) => Number.isFinite(value))
    .sort((left, right) => left - right);
  return normalized.length === 2 ? `${normalized[0]} ${separator} ${normalized[1]}` : '';
};
const amount = (value) => {
  const source = clean(value).toLowerCase();
  if (!source || emptyMarker(source)) return '';
  if (noDownPaymentResponse.test(source)) return 'No down payment';
  const rangeMatch = source.match(new RegExp(`^\\$?(${amountRangeToken})(?:\\s*(mil|thousand|k))?\\s*(a|to|o|or|[-–—])\\s*\\$?(${amountRangeToken})(?:\\s*(mil|thousand|k))?(?:\\s*(?:down|payment|enganche|inicial|d[oó]lares?|dollars?))?$`, 'i'));
  if (rangeMatch) {
    const start = `${rangeMatch[1]} ${rangeMatch[2] || ''}`.trim();
    const end = `${rangeMatch[4]} ${rangeMatch[5] || ''}`.trim();
    return amountRangeParts(start, end, false, /^(?:o|or|a)$/i.test(rangeMatch[3]) ? 'a' : '-');
  }
  const tradeMarker = tradeInLanguage;
  if (tradeMarker.test(source)) {
    const cash = source.match(/\$?\s*(\d[\d,.]*\s*k?)\b/i)?.[1];
    const base = cash ? amount(cash) : '';
    return base ? `${base} + trade-in` : 'trade-in';
  }
  const compound = source.match(/^(.+?)\s*\+\s*trade[- ]?in\d*$/i);
  if (compound) { const base = amount(compound[1]); return base ? `${base} + trade-in` : ''; }
  if (source.replace(/\D/g, '').length >= 10) return '';
  if (/\b(?:cash|contado|efectivo|paid in full|paga(?:r)? de contado)\b/i.test(source)) return cashDownPayment;
  const compact = source.replace(/[$,]/g, '').trim();
  const k = compact.match(/^(\d+(?:\.\d+)?)\s*k$/i);
  if (k) return String(Math.round(Number(k[1]) * 1000));
  const numeric = compact.match(/^(\d+(?:\.\d+)?)(?:\s*(?:dollars?|d[oó]lar(?:es|e)?|usd))?$/i);
  if (numeric) return String(Math.round(Number(numeric[1])));
  const thousand = source.match(/\b(\d{1,2})\s*(?:mil|thousand)\b/i);
  if (thousand) return String(Number(thousand[1]) * 1000);
  const words = {
    mil: 1000, 'un mil': 1000, 'one thousand': 1000, 'a thousand': 1000,
    'mil quinientos': 1500, 'one thousand five hundred': 1500,
    'dos mil': 2000, 'two thousand': 2000, 'dos mil quinientos': 2500,
    'two thousand five hundred': 2500, 'tres mil': 3000, 'three thousand': 3000,
    'tres mil quinientos': 3500, 'three thousand five hundred': 3500,
    'cuatro mil': 4000, 'four thousand': 4000, 'cinco mil': 5000,
    'five thousand': 5000, 'seis mil': 6000, 'six thousand': 6000,
    'siete mil': 7000, 'seven thousand': 7000, 'ocho mil': 8000,
    'eight thousand': 8000, 'nueve mil': 9000, 'nine thousand': 9000,
    'diez mil': 10000, 'ten thousand': 10000,
  };
  for (const [phrase, value] of Object.entries(words).sort((left, right) => right[0].length - left[0].length)) {
    if (source.includes(phrase)) return String(value);
  }
  return '';
};
const validAmount = (value) => amount(value);
const GENERAL_DOWN_PAYMENT_MINIMUM = 1000;
const OFFLEASE_DOWN_PAYMENT_MINIMUM = 1500;
const OFFLEASE_DEALER_IDS = new Set(['fredericksburg', 'fredericksburg-2', 'fredericksburg 2']);
const isOffleaseDealer = (value) => {
  const normalized = clean(value).toLocaleLowerCase();
  return OFFLEASE_DEALER_IDS.has(normalized) || /^offlease(?:\s+motors)?\s+fredericksburg(?:\s*2)?$/i.test(normalized);
};
const visibleDownPayment = (value, dealerOrSource) => {
  const normalized = validAmount(value);
  if (!normalized || /^no down payment$/i.test(normalized) || normalized === cashDownPayment) return normalized;
  const range = normalized.match(/^\s*\$?\s*(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?\s*k?)\s*(?:-|a|to)\s*\$?\s*(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?\s*k?)\s*$/i);
  const match = range ? [range[0], range[2]] : normalized.match(/\$?\s*(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)/);
  if (!match) return normalized;
  const compact = match[1].replace(/,/g, '');
  const amountValue = /^\d{1,3}(?:\.\d{3})+$/.test(compact) ? Number(compact.replace(/\./g, '')) : Number.parseFloat(compact);
  if (!Number.isFinite(amountValue)) return normalized;
  const effectiveAmount = amountValue === 999 ? 1000 : amountValue;
  const rounded = amountValue === 999 ? '1000' : normalized;
  const minimum = isOffleaseDealer(dealerOrSource) ? OFFLEASE_DOWN_PAYMENT_MINIMUM : GENERAL_DOWN_PAYMENT_MINIMUM;
  return effectiveAmount < minimum ? '' : rounded;
};
const isVehicleYear = (value) => {
  const normalized = String(value ?? '').replace(/[$,\s]/g, '');
  const parsed = Number(normalized);
  return /^\d{4}$/.test(normalized) && Number.isInteger(parsed) && parsed >= 2006 && parsed <= 2026;
};
const isShortVehicleYear = (value) => {
  const normalized = String(value ?? '').replace(/[$,\s]/g, '');
  const parsed = Number(normalized);
  return /^(?:0[5-9]|1\d|2[0-6])$/.test(normalized) && Number.isInteger(parsed);
};
const amountToken = '(?:\\d{1,3}(?:,\\d{3})+|\\d{1,2}\\s*(?:mil|thousand)|mil(?:\\s+quinientos)?|(?:un|one|a|dos|two|tres|three|cuatro|four|cinco|five|seis|six|siete|seven|ocho|eight|nueve|nine|diez|ten)\\s+(?:mil|thousand)(?:\\s+(?:quinientos|five hundred))?|\\d+(?:[,.]\\d+)?\\s*k?)(?:\\s*d[oó]lar(?:es|e)?)?';
const tradeIn = (text) => {
  const source = clean(stripNonConversationMetadata(text));
  if (!source || campaign || isNonVehicleIntent(source)) return '';
  const token = amountToken;
  const trade = '(?:trade[- ]?in|my car|my vehicle|my van|my truck|mi carro|mi auto|mi vehículo|mi van|mi troca|mi camioneta|carro como enganche|(?:carro|auto|vehículo)\\s+para\\s+(?:dar|entregar|cambiar)|(?:entregar|entrego|entregue|dar|doy)\\s+(?:(?:mi|el|de)\\s+)?(?:vehículo|carro|auto|van|troca|camioneta|camion))';
  const match = source.match(new RegExp(`\\$?\\s*(${token})\\s*(?:down|payment|enganche|inicial)?\\s*(?:\\+|and|y)\\s*${trade}`, 'i')) || source.match(new RegExp(`${trade}\\s*(?:(?:and|plus|with|y|mas|más|con)\\s*(?:put|poner|pay|pagar|give|dar)?\\s*|[^0-9;.!?]{0,16}(?:down|payment|enganche|inicial|deposit|dep[oó]sito)[^0-9;.!?]{0,8})\\$?\\s*(${token})`, 'i'));
  const value = validAmount(match?.[1]);
  return value ? `${value} + trade-in` : hasTradeInIntent(source) ? 'trade-in' : '';
};
const downFrom = (text) => {
  const source = stripNonConversationMetadata(String(text ?? ''))
    // A question about qualifying for “$0 de inicial” is not a declaration
    // that the buyer has no down payment. Remove that question before looking
    // for both zero-down evidence and numeric answers in the same history.
    .replace(/^[^\r\n]*\$0\b[^\r\n]*\b(?:down|enganche|pago\s+inicial|inicial)\b[^\r\n]*[?¿][^\r\n]*$/gim, ' ')
    .replace(/\r\n?/g, '\n')
    // Dates such as "the 23rd" are not down-payment amounts.
    .replace(/\b\d+(?:st|nd|rd|th)\b/gi, ' ')
    .trim();
  if (!source.trim() || campaign) return '';
  if (noDownPaymentResponse.test(source)) return 'No down payment';
  // In conversational Spanish, "unos 700 a mil" means an approximate
  // qualifying amount up to $1,000, not two amounts multiplied by "mil".
  if (/\b(?:unos?\s+)?\d{1,3}\s+a\s+mil\b/i.test(source)) return '1000';
  const cashEvidenceSource = source.replace(/(?:bank account|cuenta bancaria|cuenta de banco|cheque|check)[^.!?\n]*(?:[.!?]|$)/gi, '');
  if (/\b(?:pay|pagar|pago|pagar[eé]|voy\s+a\s+pagar|purchase|buy|comprar|compra|hacer\s+la\s+compra|put|poner|down|enganche|inicial)[^.!?\n]{0,80}\b(?:cash|contado|efectivo|paid\s+in\s+full|paga(?:r)?\s+de\s+contado)\b|\b(?:es|son|ser[ií]a|ser[aá]|paga(?:r[aá])?|will\s+pay|is\s+paid)\b[^.!?\n]{0,40}\b(?:cash|contado|efectivo)\b/i.test(cashEvidenceSource)) return cashDownPayment;
  const token = `(${amountToken})`;
  const safeSource = source.split('\n').filter((line) => !isPhoneOnlyLine(line)).join('\n');
  const informalAmount = safeSource.match(new RegExp(`(?:tanda|cantidad|lo m[aá]ximo|lo m[aá]s que tengo|maximum|maximo|m[aá]ximo)[^\\n]{0,60}?\\$?(${amountToken})`, 'i'))?.[1];
  const rangeMatches = [...safeSource.matchAll(new RegExp(`\\$?(${amountToken})(?:\\s*(mil|thousand|k))?\\s*(a|to|o|or|[-–—])\\s*\\$?(${amountToken})(?:\\s*(mil|thousand|k))?`, 'gi'))];
  const shortUnitRange = safeSource.match(/\$?(\d{1,2})\s*(?:a|to|[-–—/])\s*(\d{1,2})\s*(mil|thousand|k)\b/i);
  if (shortUnitRange) {
    const normalizedRange = amountRangeParts(`${shortUnitRange[1]} ${shortUnitRange[3]}`, `${shortUnitRange[2]} ${shortUnitRange[3]}`);
    if (normalizedRange) return normalizedRange;
  }
  for (const rangeMatch of rangeMatches) {
    const start = `${rangeMatch[1]} ${rangeMatch[2] || ''}`.trim();
    const end = `${rangeMatch[4]} ${rangeMatch[5] || ''}`.trim();
    if (isVehicleYear(start) || isVehicleYear(end)) continue;
    const assumeThousands = /\b(?:down|payment|enganche|inicial|deposit|dep[oó]sito)\b/i.test(source)
      && [start, end].every((value) => /^\d{1,2}$/.test(value.trim()));
    const normalizedRange = amountRangeParts(start, end, assumeThousands, /^(?:o|or)$/i.test(rangeMatch[3]) ? 'a' : '-');
    if (normalizedRange) return normalizedRange;
  }
  const explicit = source.match(new RegExp(`(?:down|enganche|inicial|deposit|dep[oó]sito)[ \\t]*(?:payment|pago)?[ \\t]*(?:is|es|de|:)?[ \\t]*\\$?[ \\t]*${token}`, 'i'));
  const atLeast = source.match(new RegExp(`\\b(?:at least|minimum of)\\s+\\$?[ \\t]*${token}\\b`, 'i'))?.[1];
  const amountLeading = source.match(new RegExp(`(?:^|\\n)\\s*\\$?${token}\\b[^\\n]{0,100}\\b(?:down|payment|pago(?:\\s+inicial)?|enganche|inicial)\\b`, 'i'))?.[1];
  const contextualPromptLine = source
    .split('\n')
    .map((line, index, lines) => line.trim() === '__DOWN_PROMPT__' ? (lines[index + 1] || '').trim() : '')
    .find(Boolean) || '';
  const contextualPromptAmount = contextualPromptLine.match(new RegExp(`^(?:(?:quiz[aá]s|maybe|perhaps|aprox(?:imadamente)?|approximately|around|unos?)\\s+)?\\$?${token}\\b`, 'i'))?.[1];
  const withAmount = source.match(new RegExp(`\\b(?:puedo|puede|can|could|i can|i could)[ \\t]+(?:con|with)[ \\t]*\\$?[ \\t]*${token}\\b`, 'i'));
  const directCon = source.match(new RegExp(`(?:^|\\n)\\s*con[ \\t]+\\$?[ \\t]*${token}\\b`, 'i'));
  const declared = source.match(new RegExp(`\\b(?:i have|tengo|i can put|puedo poner)[ \\t]+\\$?[ \\t]*${token}[ \\t]*(?:down|payment|enganche|inicial)?\\b`, 'i'));
  const spanishDeclared = source.match(new RegExp(`\\b(?:doy|dar(?:e|é|ia|ía)?|pongo|poner|i(?:'|’)ll put|i put)[ \\t]+(?:down[ \\t]+)?(?:los|las|el|la|unos|unas|un|una)?[ \\t]*(?:at least[ \\t]+|de[ \\t]+|para[ \\t]+)?\\$?[ \\t]*${token}\\b`, 'i'));
  const noisyDeclared = source.match(new RegExp(`\\b(?:cuento|cuenta)\\b[^\\n]{0,80}?(?:y|and|plus)[ \\t.,;:]*\\$?[ \\t]*${token}\\b`, 'i'));
  const standalone = safeSource.match(new RegExp(`(?:^|\\n)\\$?[ \\t]*${token}[ \\t]*\\$?[ \\t]*(?:(?:tengo|have|available|disponible|i have|i can put|m[aá]ximo|maximum)[ \\t]*\\d{0,2})?[ \\t]*\\.?[ \\t]*(?=\\n|$)`, 'im'));
  const candidate = standalone?.[1]?.replace(/[$,\s]/g, '') || '';
  const value = explicit?.[1] || atLeast || amountLeading || contextualPromptAmount || withAmount?.[1] || directCon?.[1] || declared?.[1] || spanishDeclared?.[1] || noisyDeclared?.[1] || informalAmount || standalone?.[1];
  if (value && isShortVehicleYear(value) && (vehicleBrands.test(source) || vehicleModels.test(source) || vehicleCategories.test(source))) return '';
  if (!explicit && !spanishDeclared && isVehicleYear(candidate)
    && (vehicleYearFrom(source) !== null || /^20(?:1\d|2[0-6])$/.test(candidate))) return '';
  return validAmount(value);
};
const affirmativeDownConfirmation = (value) => {
  const source = normalizeMatch(value).replace(/[.,!?¡¿-]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!source || source.length > 120 || /\b(?:phone|number|n[uú]mero|tel[eé]fono|document|documentos?|identificaci[oó]n|license|licencia|income|ingresos?|proof|prueba|bank|banco|cuenta|vehicle|veh[ií]culo|carro|auto|suv|sedan|truck|troca|van|hoy|today|semana|week|mes|month|ubicad|located|location)\b/i.test(source)) return false;
  if (/^(?:yes|yeah|yep|correct|that's right|thats right|si|claro|correcto|okay|ok|bien|esta bien|seria bien|me parece bien|that works|works for me)(?:\s+(?:yes|yeah|yep|si|claro|correcto|okay|ok))*?(?:\s+(?:eso|that|works|for me))?$/i.test(source)
    || /^(?:(?:si|claro|correcto|ok(?:ay)?|bien)[,\s]+)?(?:con\s+(?:ese|este)\s+(?:monto|enganche|down)|con\s+(?:esa|esta)\s+cantidad|(?:ese|este)\s+(?:monto|enganche|down)|(?:esa|esta)\s+cantidad|con\s+eso|with\s+that\s+(?:amount|down)|that\s+(?:amount|down))(?:\s+(?:si|s[ií]\s+lo\s+tengo|s[ií]\s+puedo|esta\s+bien|est[aá]\s+bien|works?|is\s+(?:fine|okay|perfect)))?$/i.test(source)) return true;
  return /^(?:yes|yeah|yep|si|claro|correcto|okay|ok|bien|esta bien|seria bien|me parece bien)(?=\s|$)(?:\s+(?:yes|yeah|yep|si|claro|correcto|okay|ok))*\s*(?:puedo|podria|can|could|i can|i could)\b(?:.*\b(?:subir(?:le|lo)?|raise|increase|more|mas|conseguir|get|bring|put)\b.*|\s*)$/i.test(source);
};
const lastMeaningfulLine = (value) => String(value ?? '').replace(/\r\n?/g, '\n').split(/\n+/).map(clean).filter(Boolean).at(-1) || '';
const questionedDownPayment = (value) => {
  const lastQuestion = String(value ?? '').replace(/\r\n?/g, '\n').match(/[^?\n]*\?/g)?.at(-1) || '';
  if (!lastQuestion || !/(?:down|payment|enganche|inicial|deposit|dep[oó]sito|m[ií]nimo|minimum|required|conseguir|bring|subir|raise|increase|m[aá]s|more)/i.test(lastQuestion)) return '';
  const amount = lastQuestion.match(new RegExp(`(?:down|payment|enganche|inicial|deposit|dep[oó]sito|m[ií]nimo|minimum|required)[^?\\n]{0,80}?\\$?[ \\t]*(${amountToken})`, 'i'))?.[1]
    || lastQuestion.match(new RegExp(`\\$?[ \\t]*(${amountToken})[^?\\n]{0,80}?(?:down|payment|enganche|inicial|deposit|dep[oó]sito|m[ií]nimo|minimum|required)`, 'i'))?.[1]
    || lastQuestion.match(new RegExp(`\\$?[ \\t]*(${amountToken})`, 'i'))?.[1];
  return validAmount(amount);
};
// In Spanish, "van a llamar/hacer/comprar" is a verb phrase, not a vehicle
// answer. Only let `van` survive when the message presents it explicitly as a
// vehicle (for example "una van", "mi van", "van con rampa", or a standalone
// "van"). This prevents a later conversational sentence from overriding an
// earlier model such as Tacoma.
const isFalsePositiveVanVerb = (value) => {
  const candidate = clean(value);
  if (!/\bvan\s+a\s+[a-záéíóúüñ]+(?:ar|er|ir)\b/i.test(candidate)) return false;
  return !/(?:^|\b)(?:una?\s+|mi\s+|my\s+|tengo\s+|tiene\s+|busco\s+|buscando\s+|quiero\s+|looking\s+for\s+|need\s+|needs\s+|have\s+|has\s+)(?:van)\b|^van$|\bvan\s+(?:con|para|de)\b/i.test(candidate);
};
const isVehicleOptionPrompt = (line) => {
  const asksForChoice = /\b(?:what|which)\s+(?:(?:type|kind)\s+of\s+)?(?:vehicles?|cars?|trucks?)\b[\s\S]*\b(?:looking for|searching for|want|need|seeking)\b|\b(?:qu[eé]|cu[aá]l)\s+(?:(?:tipo|clase)\s+de\s+)?(?:veh[ií]culos?|autos?|carros?)\b[\s\S]*\b(?:buscando|busca|quiere|prefiere)\b/i.test(line);
  const options = line.match(/\b(?:sed[aá]ns?|suvs?|camionetas?|trucks?|trocas?|vans?|pickups?|pick-up)\b/gi) || [];
  return asksForChoice && options.length >= 2;
};
const isTradeInVehicleOffer = (line) => {
  if (!hasTradeInIntent(line) || !/\b(?:down|payment|enganche|pago\s+inicial)\b/i.test(line)) return false;
  const requests = [...line.matchAll(/\b(?:looking for|busco|quiero|want|interested in|interesado en|me interesa(?:n)?)\b([^.!?]*)/gi)];
  const explicitlyRequested = requests.some((request) => {
    const requestedVehicle = (request[1] || '').replace(/\b(?:dar|doy|entregar|entrego|entregue|give|trade)\b[\s\S]*$/i, '');
    return vehicleCategories.test(requestedVehicle) || vehicleModels.test(requestedVehicle);
  });
  return !explicitlyRequested;
};
const vehicleFrom = (text) => {
  const source = stripNonConversationMetadata(text).trim();
  if (!source || campaign) return '';
  const candidates = [];
  const lines = source.split(/\n+/).map(clean).filter(Boolean);
  for (const [lineIndex, line] of lines.entries()) {
    // Ignore dealer prompts that list examples rather than a buyer choice.
    if (isVehicleOptionPrompt(line)) continue;
    const candidate = normalizeWhisperVehicleAliases(stripCampaignButtonPhrases(line));
    if (!candidate || isCampaignButton(candidate) || isNonVehicleIntent(candidate)) continue;
    if (isFalsePositiveVanVerb(candidate)) continue;
    // A vehicle offered as a trade-in is not the vehicle the buyer wants.
    if (isTradeInVehicleOffer(candidate)) continue;
    // Internal structured fields can appear beside the buyer's evidence. They
    // describe a field, not a new vehicle answer, and must not override the
    // actual vehicle with a later `vehicle_type: SUV` marker.
    if (/^\s*(?:vehicle_type|vehicle_category)\s*[:=]/i.test(candidate)) continue;
    if (hasTradeInIntent(candidate)
      && /\b(?:tengo|tiene|have|has|my|mi)\b/i.test(candidate)
      && !/\b(?:looking for|busco|quiero|want|interested in|interesado en)\b/i.test(candidate)) continue;
    const hasVehicleEvidence = (vehicleModels.test(candidate) || vehicleBrands.test(candidate) || vehicleCategories.test(candidate))
      && !/\b(?:passport|pasaporte|license|licencia|bank\s+account|bank\s+statements?|income|document(?:s|os)?|identification|id)\b/i.test(candidate);
    const candidateForVehicle = /\b(?:need|needs|looking for|busco|quiero|want|interested in|interesado en)\b/i.test(candidate) || hasVehicleEvidence
      ? candidate
      : candidate.split(/[;,]/, 1)[0];
    const cleaned = candidateForVehicle
      .replace(/(?:\+?1[\s().-]*)?(?:\(?[2-9]\d{2}\)?[\s.-]*)\d{3}[\s.-]?\d{4}/g, ' ')
      .replace(/(?:down|enganche|inicial|deposit|dep[oó]sito)\s*(?:payment|pago)?\s*(?:is|es|de|:)?\s*\$?[\d,.]+\s*k?/gi, '')
      .replace(/\b(?:today|hoy|asap|immediately|this week|esta semana|this month|este mes|next week|pr[oó]xima? semana|next month|pr[oó]ximo mes)\b/gi, '')
      // Keep comma-separated natural language such as "Soy Ana, busco un Civic".
      // Semicolon remains the transcript separator used to stop at the next field.
      .split(/;/, 1)[0]
      .trim();
    const requested = cleaned.match(/(?:looking for|busco|quiero|want|interested in|interesado en)\s+(?:a|an|un|una)?\s*([^.!?]+)/i)?.[1];
    if (requested && !isNonVehicleIntent(requested)) {
      const requestedLabel = vehicleLabel(requested);
      if (requestedLabel) candidates.push({ label: requestedLabel, score: 100 + (vehicleModels.test(requested) ? 25 : 0) + lineIndex / 1000, lineIndex, hasModel: vehicleModels.test(requested), brand: requested.match(vehicleBrands)?.[0] || '', isColloquialTruck: false });
    }
    const category = cleaned.match(/\b(?:suv|sedans?|trucks?|troka|troca|trokita|troquita|troque|trokas|pickup|pick-up|van|minivan|crossover|coupe|coupé|hatchback|motorcycle|moto|camioneta|camionetq|camion|camión)\b/i);
    const hasModel = vehicleModels.test(cleaned);
    const brand = cleaned.match(vehicleBrands)?.[0] || '';
    const label = vehicleLabel(cleaned);
    const imageEvidence = /\b(?:image\s+(?:interpretation|description|decription)|\[image\s+interpretation\])\b/i.test(candidate);
    const followsVehicleQuestion = lineIndex > 0 && /\b(?:what|which)\s+(?:vehicles?|cars?|trucks?)|\b(?:qu[eé]|cu[aá]l)\s+(?:veh[ií]culos?|carros?|autos?)\b/i.test(lines[lineIndex - 1]);
    if (label && (category || vehicleContext.test(candidate) || followsVehicleQuestion || vehicleBrands.test(candidate) || hasModel || vehicleCategories.test(candidate))) {
      const lowQualityNarrative = /\b(?:seg[uú]n|anuncio|anuncios|variedad|maneja|manejan|opciones|informaci[oó]n)\b/i.test(candidate);
      const score = (hasModel ? 80 : category ? 25 : brand ? 15 : 0)
        + (vehicleContext.test(candidate) ? 10 : 0)
        + (followsVehicleQuestion ? 10 : 0)
        - (lowQualityNarrative && !hasModel ? 30 : 0)
        + lineIndex / 1000;
      candidates.push({ label, score, lineIndex, hasModel, brand, isColloquialTruck: /\b(?:troka|troca|trokita|troquita|troque|trokas)\b/i.test(candidate), isSyntheticEvidence: imageEvidence });
    }
  }
  // A buyer can change the vehicle during the same conversation. The last
  // explicit vehicle answer is the active choice, so the down payment must be
  // evaluated against that answer rather than an earlier, more specific model.
  const textualCandidates = candidates.filter((candidate) => !candidate.isSyntheticEvidence);
  const activeCandidates = textualCandidates.length > 0 ? textualCandidates : candidates;
  activeCandidates.sort((left, right) => right.lineIndex - left.lineIndex || right.score - left.score);
  const latest = activeCandidates[0];
  // Whisper can leave a standalone colloquial truck token after the requested
  // model. Preserve that specific model, while an explicit later category
  // such as Sedan/SUV remains the active buyer choice.
  const earlierModel = latest?.brand && !latest.hasModel
    ? activeCandidates.find((candidate) => candidate.hasModel && candidate.lineIndex < latest.lineIndex)
    : undefined;
  const best = earlierModel
    || (latest?.isColloquialTruck && !latest.hasModel
      ? activeCandidates.find((candidate) => candidate.hasModel && candidate.lineIndex < latest.lineIndex) || latest
      : latest);
  if (!best) return '';
  const activeLine = lines[best.lineIndex] || '';
  const alternativeConnector = activeLine.match(/\s+(o|or|y|and)\s+/i)?.[1] || 'o';
  const alternatives = activeLine.split(/\s+(?:o|or|y|and)\s+/i)
    .map((part) => normalizeWhisperVehicleAliases(part))
    .filter((part) => vehicleModels.test(part) || vehicleCategories.test(part))
    .map((part) => vehicleLabel(part))
    .filter((label, index, labels) => label && labels.findIndex((item) => item.toLocaleLowerCase() === label.toLocaleLowerCase()) === index);
  if (alternatives.length > 1) return alternatives.join(alternativeConnector.toLocaleLowerCase() === 'or' ? ' or ' : ' o ');
  // Preserve multiple makes/models even when Messenger transcription drops
  // the conjunction (for example, "Tacoma una RAM"). Pair an adjacent make
  // and model such as "Toyota Tacoma" before returning alternatives.
  const mentions = [
    ...Array.from(activeLine.matchAll(new RegExp(vehicleBrands.source, 'gi')), (match) => ({ kind: 'brand', label: match[0], start: match.index || 0, end: (match.index || 0) + match[0].length })),
    ...Array.from(activeLine.matchAll(new RegExp(vehicleModels.source, 'gi')), (match) => ({ kind: 'model', label: match[0], start: match.index || 0, end: (match.index || 0) + match[0].length })),
  ].sort((left, right) => left.start - right.start || (left.kind === 'brand' ? -1 : 1));
  const vehicleMentions = [];
  const consumedMentions = new Set();
  for (let mentionIndex = 0; mentionIndex < mentions.length; mentionIndex += 1) {
    const mention = mentions[mentionIndex];
    if (consumedMentions.has(mentionIndex)) continue;
    if (mentions.slice(0, mentionIndex).some((earlier) => earlier.start <= mention.start && earlier.end >= mention.end)) continue;
    if (mention.kind === 'brand') {
      const adjacentModelIndex = mentions.findIndex((next) => next.kind === 'model' && next.start >= mention.end && /^\s*$/.test(activeLine.slice(mention.end, next.start)));
      if (adjacentModelIndex >= 0) {
        const adjacentModel = mentions[adjacentModelIndex];
        consumedMentions.add(adjacentModelIndex);
        vehicleMentions.push(vehicleLabel(`${mention.label} ${adjacentModel.label}`));
        continue;
      }
    }
    vehicleMentions.push(vehicleLabel(mention.label));
  }
  const distinctVehicleMentions = vehicleMentions.filter((label, index, labels) => label && labels.findIndex((item) => item.toLocaleLowerCase() === label.toLocaleLowerCase()) === index).sort((left, right) => left.localeCompare(right));
  if (distinctVehicleMentions.length > 1) return distinctVehicleMentions.join(' o ');
  const brands = [...new Set(activeCandidates.map((candidate) => candidate.brand).filter(Boolean).map((brand) => brand.toLocaleLowerCase()))];
  if (!vehicleBrands.test(best.label) && brands.length === 1 && (best.hasModel || latest?.isColloquialTruck)) {
    const brand = activeCandidates.find((candidate) => candidate.brand && candidate.brand.toLocaleLowerCase() === brands[0])?.brand || brands[0];
    return clean(`${brand} ${best.label}`).replace(/\b([a-z]+)\b/gi, (token) => token[0].toLocaleUpperCase() + token.slice(1).toLocaleLowerCase()).replace(/\b(\d)\s*lt\b/gi, '$1LT');
  }
  return canonicalVehicleLabel(clean(best.label).replace(/\b(\d)\s*lt\b/gi, '$1LT'));
};
const cleanVehicleValue = (value) => {
  if (isCampaignButton(value) || isNonVehicleIntent(value)) return '';
  const candidate = clean(value).replace(/(?:19|20)\d{2}(?:\d{2})*$/i, '').trim();
  if (!candidate) return '';
  if (economicCarIntent.test(candidate)) return 'Sedan';
  const connector = candidate.match(/\s+(o|or)\s+/i)?.[1]?.toLocaleLowerCase();
  const alternatives = candidate.split(/\s+(?:o|or)\s+/i)
    .map((part) => vehicleLabel(part))
    .filter((label, index, labels) => (vehicleModels.test(label) || vehicleCategories.test(label)) && labels.findIndex((item) => item.toLocaleLowerCase() === label.toLocaleLowerCase()) === index);
  if (alternatives.length > 1) return alternatives.join(connector === 'or' ? ' or ' : ' o ');
  // Do not allow arbitrary Custom Code/memory text to become vehicle_type.
  // Keep exact categories and recognized make/model labels only.
  const label = vehicleLabel(candidate);
  const categoryOnly = /^(?:suv|sedan|truck|troka|troca|pickup|pick-up|van|minivan|crossover|coupe|coupé|hatchback|motorcycle|moto|camioneta|camionetq|camion|camión|carro|auto|coche)$/i.test(candidate);
  return label || categoryOnly ? (label || candidate.replace(/^(?:troka|troca)$/i, 'truck').replace(/^camion(?:eta|etq)?$/i, 'truck').replace(/^camión(?:eta)?$/i, 'truck')) : '';
};
const isConcatenatedVehicleYearAmount = (value, vehicleYear) => {
  const normalized = validAmount(value);
  const yearPrefix = Number(normalized.slice(0, 4));
  return vehicleYear !== null && /^\d{5,6}$/.test(normalized) && yearPrefix >= 2006 && yearPrefix <= 2026;
};
const vehicleYearFrom = (value) => {
  const lines = String(value ?? '').replace(/\r\n?/g, '\n').split(/\n+/).map(clean).filter(Boolean);
  const years = /\b(20(?:0[6-9]|1\d|2[0-6])|0[5-9]|1\d|2[0-6])\b/g;
  const financialPrefix = /(?:\$|doy|dar(?:é|as|emos)?|pongo|poner|tengo|have|i have|i can put|puedo poner|down|payment|enganche|inicial|pago\s+inicial|cuota\s+inicial|deposit|dep[oó]sito)\s*(?:de|para|as|is|es|:)?\s*$/i;
  const financialSuffix = /^\s*(?:down|payment|enganche|inicial|pago\s+inicial|cuota\s+inicial|deposit|dep[oó]sito)\b/i;
  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    const line = lines[lineIndex];
    const candidates = [];
    for (const match of line.matchAll(years)) {
      const rawYear = match[1];
      const year = rawYear.length === 2 ? 2000 + Number(rawYear) : Number(rawYear);
      const index = match.index || 0;
      const before = line.slice(Math.max(0, index - 60), index);
      const after = line.slice(index + match[0].length, index + match[0].length + 60);
      if (financialPrefix.test(before) || financialSuffix.test(after) || /\b(?:down|payment|enganche|inicial|pago\s+inicial|cuota\s+inicial|deposit|dep[oó]sito)\b[^\d]{0,40}$/i.test(before)) continue;
      const neighborhood = [lines[lineIndex - 1] || '', line, lines[lineIndex + 1] || ''].join(' ');
      const standaloneVehicleReply = rawYear.length === 2
        && (vehicleBrands.test(neighborhood) || vehicleModels.test(neighborhood) || vehicleCategories.test(neighborhood))
        && (/^\d{2}$/.test(line) || /^\s*(?:de|del|down|year|año|ano|model|modelo)\b/i.test(after));
      if (rawYear.length === 2 && !standaloneVehicleReply && !/(?:[-–—/]|\ba\b|\bto\b)\s*$/i.test(before) && !/^\s*(?:[-–—/]|\ba\b|\bto\b)/i.test(after)
        && !/\b(?:year|año|ano|model|modelo)\b/i.test(`${before} ${after}`)) continue;
      if (vehicleBrands.test(neighborhood) || vehicleModels.test(neighborhood) || vehicleCategories.test(neighborhood)
        || vehicleContext.test(neighborhood) || /\b(?:vehicle|car|auto|carro|coche|veh[ií]culo|model|modelo|year|año|ano)\b/i.test(neighborhood)) {
        candidates.push({ year, shorthand: rawYear.length === 2 });
      }
    }
    if (candidates.length > 0) {
      const shorthandYears = candidates.filter((candidate) => candidate.shorthand).map((candidate) => candidate.year);
      return shorthandYears.length > 0 ? Math.max(...shorthandYears) : candidates[0].year;
    }
  }
  return null;
};
const vehicleYearLabelFrom = (value) => {
  const lines = String(value ?? '').replace(/\r\n?/g, '\n').split(/\n+/).map(clean).filter(Boolean);
  const years = /\b(20(?:0[6-9]|1\d|2[0-6]))\b/g;
  for (const line of lines) {
    if (!(vehicleBrands.test(line) || vehicleModels.test(line) || vehicleCategories.test(line) || vehicleContext.test(line))) continue;
    const matches = [...line.matchAll(years)];
    for (let index = 0; index < matches.length - 1; index += 1) {
      const firstYear = matches[index];
      const secondYear = matches[index + 1];
      const between = line.slice((firstYear.index || 0) + firstYear[0].length, secondYear.index || 0);
      if (!/^\s*(?:(o|or)|(?:a|al|hasta|to)|[-–—/])?\s*$/i.test(between)) continue;
      const connector = between.match(/\b(o|or)\b/i)?.[1];
      return connector ? `${firstYear[1]} o ${secondYear[1]}` : `${firstYear[1]} - ${secondYear[1]}`;
    }
  }
  return '';
};
const timelineMonths = {
  january: ['january', 'enero', 'jan(?:uary)?'], february: ['february', 'febrero', 'feb(?:ruary)?'],
  march: ['march', 'marzo', 'mar(?:ch)?'], april: ['april', 'abril', 'apr(?:il)?'],
  may: ['may', 'mayo', 'may'], june: ['june', 'junio', 'jun(?:e)?'],
  july: ['july', 'julio', 'jul(?:y)?'], august: ['august', 'agosto', 'aug(?:ust)?'],
  september: ['september', 'septiembre', 'sep(?:t(?:ember|iembre)?|tiembre)|setiembre'],
  october: ['october', 'octubre', 'oct(?:ober)?'], november: ['november', 'noviembre', 'nov(?:ember)?'],
  december: ['december', 'diciembre', 'dec(?:ember)?'],
};
const timelineMonthKey = (value) => Object.entries(timelineMonths).find(([, [, spanish, pattern]]) => new RegExp(`\\b(?:${pattern}|${spanish})\\b`, 'i').test(value))?.[0] || '';
const timelineQuestion = /\b(?:when (?:are you|do you|would you|will you) (?:plan(?:ning)? to )?(?:buy|purchase)|when are you looking to buy|what month (?:do you|are you planning to) (?:buy|purchase)|cu[aá]ndo (?:planeas|piensas|quieres|vas a|te gustar[ií]a) (?:comprar|adquirir)|en qu[eé] mes (?:planeas|piensas|quieres|vas a) (?:comprar|adquirir))\b/i;
const explicitMonthTiming = /\b(?:in|en|para|by|during|this|next|pr[oó]ximo|pr[oó]xima|siguiente)\s+(?:january|jan|enero|february|feb|febrero|march|mar|marzo|april|apr|abril|may|mayo|june|jun|junio|july|jul|julio|august|aug|agosto|september|sept|sep|septiembre|setiembre|october|oct|octubre|november|nov|noviembre|december|dec|diciembre)\b/i;
const monthNamesPattern = Object.values(timelineMonths).map(([, spanish, pattern]) => `(?:${pattern}|${spanish})`).join('|');
const timelineDate = (value) => {
  const spanish = String(value).match(/\b(0?[1-9]|[12]\d|3[01])\s+de\s+(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)\b/i);
  if (spanish) return `${Number(spanish[1])} de ${spanish[2].replace(/^setiembre$/i, 'septiembre')}`;
  const english = String(value).match(/\b(january|february|march|april|may|june|july|august|september|october|november|december)\s+(0?[1-9]|[12]\d|3[01])(?:st|nd|rd|th)?\b/i);
  if (english) return `${english[1].toLowerCase()} ${Number(english[2])}`;
  const englishDayFirst = String(value).match(/\b(0?[1-9]|[12]\d|3[01])(?:st|nd|rd|th)?\s+(?:of\s+)?(january|february|march|april|may|june|july|august|september|october|november|december)\b/i);
  return englishDayFirst ? `${englishDayFirst[2].toLowerCase()} ${Number(englishDayFirst[1])}` : '';
};
const timelineFrom = (text) => {
  const source = String(text ?? '').replace(/\r\n?/g, '\n').trim();
  // Histories include the bot's own questions. Only customer statements may
  // establish a purchase date; month-only answers still use the prompt above
  // as context to distinguish a purchase month from a name.
  const lines = source.split(/\r?\n/).map(clean).filter(Boolean);
  const leadingWeeklyAnswers = lines
    .filter((line) => !line.includes('¿') && /\?/.test(line))
    .map((line) => line.match(/^\s*((?:this week|esta semana)\b)/i)?.[1] || '')
    .filter(Boolean);
  const customerEvidence = [conversationalEvidence(source), ...leadingWeeklyAnswers].filter(Boolean).join('; ');
  for (let index = 0; index < lines.length; index += 1) {
    const monthOnly = timelineMonthKey(lines[index]) && new RegExp(`^\\s*(?:${monthNamesPattern})\\s*[.!?]*$`, 'i').test(lines[index]);
    if (monthOnly && lines.slice(Math.max(0, index - 3), index).some((line) => timelineQuestion.test(line))) return timelineMonthKey(lines[index]);
  }
  const dateText = customerEvidence.match(/\b(?:\d{1,2}\s+de\s+(?:enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)|(?:january|february|march|april|may|june|july|august|september|october|november|december)\s+\d{1,2}(?:st|nd|rd|th)?|\d{1,2}(?:st|nd|rd|th)?\s+(?:of\s+)?(?:january|february|march|april|may|june|july|august|september|october|november|december))\b/i)?.[0] || '';
  if (dateText) return timelineDate(dateText);
  const evidence = explicitMonthTiming.test(customerEvidence) ? customerEvidence : customerEvidence.replace(new RegExp(`\\b(?:${monthNamesPattern})\\b`, 'gi'), ' ');
  const hit = evidence.match(/\b(?:tomorrow|today|hoy|now if possible|if possible now|ahora si se puede|si es posible ahora|asap|as soon as possible|immediately|inmediato|para ya|ahora mismo|de inmediato|lo antes posible|this week|esta semana|this month|este mes|este mea|next week|pr[oó]xima? semana|next month|pr[oó]ximo mes|(?:el\s+)?mes que viene|el otro mes|otro mes|mes entrante|end of next month|a (?:fines?|finales?) del otro mes|a (?:fines?|finales?) del pr[oó]ximo mes|para (?:fines?|finales?) del (?:otro|pr[oó]ximo|siguiente) mes|within \d+ days?|en \d+ d[ií]as?|jan(?:uary)?|enero|feb(?:ruary)?|febrero|mar(?:ch)?|marzo|apr(?:il)?|abril|may|mayo|jun(?:e)?|junio|jul(?:y)?|julio|aug(?:ust)?|agosto|sep(?:t(?:ember|iembre)?|tiembre)|setiembre|septiembre|oct(?:ober)?|octubre|nov(?:ember)?|noviembre|dec(?:ember)?|diciembre)\b/i)?.[0] || '';
  const date = timelineDate(hit);
  if (date) return date;
  if (/tomorrow|today|hoy|now if possible|if possible now|ahora si se puede|si es posible ahora|asap|immediately|inmediato|para ya|ahora mismo|de inmediato|lo antes/i.test(hit)) return 'today';
  if (/this week|esta semana/i.test(hit)) return 'this week';
  if (/this month|este mea?/i.test(hit)) return 'this month';
  if (/next week|pr[oó]xima? semana/i.test(hit)) return 'next week';
  if (/next month|pr[oó]ximo mes|(?:el\s+)?mes que viene|el otro mes|otro mes|mes entrante|end of next month|a (?:fines?|finales?) del (?:otro|pr[oó]ximo|siguiente) mes|para (?:fines?|finales?) del (?:otro|pr[oó]ximo|siguiente) mes/i.test(hit)) return 'next month';
  const month = timelineMonthKey(hit);
  if (month) return month;
  if (/\b(?:quiero|quisiera|deseo|me gustar[ií]a|i want|i would like|i'd like)\b[^.!?\n]{0,100}\b(?:ver|mirar|revisar|conocer|see|look at|check|review)\b[^.!?\n]{0,100}\b(?:modelos?|opciones?|inventario|precios?|models?|options?|inventory|prices?)\b/i.test(customerEvidence)
    || /\b(?:m[aá]ndame|m[aá]ndeme|env[ií]ame|env[ií]eme|p[aá]same|comp[aá]rteme|dame)\b[^.!?\n]{0,100}\b(?:opciones?|referencias?|modelos?|inventario|veh[ií]culos?|cars?|trucks?|options?|references?|inventory)\b/i.test(customerEvidence)
    || /\b(?:para\s+ver\s+primero\s+(?:lo\s+)?que\s+(?:tienen|hay)|(?:quiero|quisiera|me\s+gustar[ií]a)\s+ver\s+primero\s+(?:lo\s+)?que\s+(?:tienen|hay))\b/i.test(customerEvidence)
    || /\b(?:por\s+(?:los?\s+)?momentos?|de\s+momento|por\s+ahora)\s+(?:(?:solo|s[oó]lo)\s+)?(?:estoy|ando|sigo)\s+(?:buscando|mirando|viendo)\b/i.test(customerEvidence)
    || /\b(?:quiero|quisiera|me\s+gustar[ií]a)\s+ver\s+(?:fotos?|im[aá]genes)\b/i.test(customerEvidence)) return 'exploring options';
  return hit;
};
const yesNo = (value) => {
  const source = clean(value).toLowerCase();
  if (/\b(?:no|n[oó]|sin|not|dont|don't|no tengo|i do not|do not have|not available)\b/i.test(source)) return 'no';
  if (/\b(?:yes|sí|si|yeah|yep|correct|tengo|have it|i do|i have|available)\b/i.test(source)) return 'yes';
  return '';
};
const conversationalEvidence = (...values) => values
  .flatMap((value) => String(value ?? '').replace(/\r\n?/g, '\n').split(/\n+/))
  .map((line) => line.trim())
  .filter(Boolean)
  .filter((line) => !line.includes('?') && !/^\s*(?:do you|does|did|what|which|when|where|how|can you|are you|tienes|tiene|cu[aá]l|qu[eé]|cu[aá]ndo|d[oó]nde|c[oó]mo)\b/i.test(line))
  .join('; ');
const documentFieldStatus = (value, pattern) => {
  const source = clean(value);
  if (!source) return '';
  const labeled = source.match(new RegExp(`(?:^|[;,])\\s*(?:${pattern})\\s*[:=]\\s*([^;,]+)`, 'i'))?.[1] || '';
  const labeledStatus = labeled ? yesNo(labeled) : '';
  if (labeledStatus) return labeledStatus;
  const segment = source.split(/[;,]/).find((part) => new RegExp(pattern, 'i').test(part)) || '';
  if (!segment) return '';
  return yesNo(segment) || 'yes';
};
const documentStatus = (pattern, memoryAliases, custom) => {
  const fieldStatus = emptyMarker(custom) ? '' : documentFieldStatus(custom, pattern);
  if (fieldStatus) return fieldStatus;
  const customStatus = emptyMarker(custom) ? '' : yesNo(custom);
  if (customStatus) return customStatus;
  if (new RegExp(pattern, 'i').test(clean(custom)) && !/\b(?:no|n[oó]|sin|not|dont|don't|no tengo|do not have|not available)\b/i.test(clean(custom))) return 'yes';
  const conversational = conversationalEvidence(rawMessage, rawHistory);
  const positive = 'yes|sí|si|yeah|yep|correct|tengo|have it|i do|i have|available';
  const negative = "no|n[oó]|sin|not|dont|don't|no tengo|i do not|do not have|not available";
  if (/\b(?:tengo|have)\s+cheques?\s+de\s+pagos?\b/i.test(conversational)) return 'yes';
  if (/(?:\b(?:yes|s[ií]|correct)\b[^.!?\n]{0,30}\b(?:license|licencia)\b|\b(?:license|licencia)\b[^.!?\n]{0,30}\b(?:yes|s[ií]|correct)\b)/i.test(conversational)
    && /license|licencia/i.test(pattern)) return 'yes';
  const answerPattern = `(?<![\\p{L}\\p{N}_])(?:no\\s+(?:(?:lo|la|los|las)\\s+)?tengo|do not have|don't have|dont have|not available|no|nó|sin|not|yes|sí|si|yeah|yep|correct|tengo|have it|i do|i have|available)(?![\\p{L}\\p{N}_])`;
  const documentMatches = [...conversational.matchAll(new RegExp(pattern, 'giu'))];
  const allAnswerMatches = [...conversational.matchAll(new RegExp(answerPattern, 'giu'))];
  const negativeMatches = allAnswerMatches.filter((answer) => /^(?:no|nó|sin|not|do not have|don't have|dont have|not available)/i.test(answer[0]));
  const answerMatches = allAnswerMatches.filter((answer) => {
    if (!/^(?:yes|sí|si|yeah|yep|correct|tengo|have it|i do|i have|available)/i.test(answer[0])) return true;
    const answerStart = answer.index ?? 0;
    const answerEnd = answerStart + answer[0].length;
    return !negativeMatches.some((negativeAnswer) => {
      const negativeStart = negativeAnswer.index ?? 0;
      const negativeEnd = negativeStart + negativeAnswer[0].length;
      return answerStart >= negativeStart && answerEnd <= negativeEnd;
    });
  });
  const nearestAnswer = documentMatches.flatMap((document) => answerMatches
    .map((answer) => {
      const documentStart = document.index ?? 0;
      const documentEnd = documentStart + document[0].length;
      const answerStart = answer.index ?? 0;
      const answerEnd = answerStart + answer[0].length;
      return { answer, distance: answerEnd <= documentStart ? documentStart - answerEnd : answerStart >= documentEnd ? answerStart - documentEnd : 0 };
    })
    .filter(({ distance }) => distance <= 160))
    .sort((left, right) => left.distance - right.distance)[0]?.answer[0] || '';
  const conversationalStatus = nearestAnswer ? yesNo(nearestAnswer) : '';
  if (conversationalStatus) return conversationalStatus;
  if (new RegExp(pattern, 'i').test(conversational) && !new RegExp(`\\b(?:${negative})\\b`, 'i').test(conversational)) return 'yes';
  const memory = [memoryValue(memoryAliases), memoryValue(['documents', 'docs', 'documentos'])].filter(Boolean);
  for (const value of memory) {
    if (new RegExp(pattern, 'i').test(value)) return yesNo(value) || 'yes';
  }
  return '';
};
const vehicleSource = [historyForExtraction, stripNonConversationMetadata(rawMessage)].filter(Boolean).join('\n');
const transcriptVehicle = vehicleFrom(vehicleSource);
const phoneFromConversation = phoneFrom(message, history);
// Keep the WhatsApp/Messenger shorthand "carro económico" as the stable
// Sedan category.
const explicitVehicle = first(
  campaign ? '' : cleanVehicleValue(transcriptVehicle),
  cleanVehicleValue(memoryValue(['vehicle', 'vehicle_type'])),
  cleanVehicleValue(inputData.vehicle_type),
);
const extractedVehicle = familyPassengerVanIntent.test(vehicleSource)
  ? 'van'
  : economicSedanIntent.test(vehicleSource)
    ? 'Sedan'
    : genericSedanIntent.test(vehicleSource)
      ? 'Sedan'
      : /\b(?:four|4)[-\s]?door\s+sports?\s+cars?\b/i.test(vehicleSource)
        ? 'Sedan'
        : explicitVehicle || (indecisiveVehicleIntent.test(vehicleSource) ? 'Sedan' : '');
const existingAdvisorMarker = [memoryValue(['vehicle', 'vehicle_type']), inputData.vehicle_type].some(isAdvisorHandoffVehicle);
const advisorHandoffRequested = /\b(?:m[aá]ndame|env[ií]ame|dame|p[aá]same)\s+(?:el\s+|su\s+|tu\s+)?(?:n[uú]mero|tel[eé]fono)[\s\S]{0,60}\b(?:llamar|llamen|llamarme|comunicarme)\b|\b(?:quiero|necesito|me gustar[ií]a)\s+(?:hablar|comunicarme)\s+con\s+(?:un\s+)?(?:asesor|representante|especialista)\b|\b(?:send|give)\s+me\s+(?:the\s+)?(?:phone\s+)?number\s+to\s+call\b|\b(?:i want|i need|i would like)\s+to\s+speak\s+with\s+(?:an?\s+)?(?:advisor|representative|specialist)\b/i.test(`${message}\n${history}`);
const phone = phoneFrom(message, history, inputData.phone);
const vehicleYearEvidenceSource = vehicleSource.split(/\n+/).filter((line) => !(/\b(?:dar|doy|entregar|entrego|entregue|give|trade)\b[^.!?\n]{0,100}\b(?:down|dow(?:n)?(?:\s+payment)?|enganche|pago\s+inicial)\b/i.test(line))).join('\n');
const transcriptVehicleYear = vehicleYearFrom(vehicleYearEvidenceSource);
const transcriptVehicleYearLabel = vehicleYearLabelFrom(vehicleYearEvidenceSource);
  const vehicleYear = [
    transcriptVehicleYear,
    ...(transcriptVehicle ? [] : [
      vehicleYearFrom(inputData.vehicle_type),
      vehicleYearFrom(memoryValue(['vehicle', 'vehicle_type'])),
    ]),
  ].find((value) => value !== null) ?? null;
const vehicleBase = extractedVehicle || (existingAdvisorMarker || phoneFromConversation || (isWhatsAppChannel(inputData.channel) && phone)
  ? advisorHandoffVehicle
  : '');
const vehicle = vehicleBase && (transcriptVehicleYearLabel || vehicleYear !== null) && vehicleBase !== advisorHandoffVehicle
  ? `${vehicleBase} ${transcriptVehicleYearLabel || vehicleYear}`
  : vehicleBase;
// Prefer a phone found in the conversation before accepting custom/memory down values.
// This prevents a stale area-code-only value (e.g. 443) from becoming a down payment.
const memoryDown = memoryValue(['down payment', 'down_payment', 'downpayment']);
const inputDown = clean(inputData.down_payment);
const latestInboundMessage = lastMeaningfulLine(rawMessage);
const previousFinancingQuestion = /(?:has\s+financiado|han?\s+financiado|have\s+you\s+financed|did\s+you\s+finance|financ(?:ed|ing)\s+before|financiamiento\s+(?:de autos?|de un veh[ií]culo)|(?:ya|antes|anteriormente|previously|before)[^?\n]{0,80}(?:financ(?:e|ed|ing)|financiad[oa]))/i;
const previousFinancingYes = /(?:ya\s+he\s+financiado|he\s+financiado\s+antes|financi(?:é|e)\s+antes|(?:ya|anteriormente)\s+financi(?:é|e)(?=\s|$|[,.;!?])|i\s+have\s+financed\s+before|i\s+financed\s+(?:a|an|the)\s+(?:vehicle|car)|financed\s+before|previous(?:ly)?\s+financ(?:ed|ing))/i;
const previousFinancingNo = /^(?:no(?=[\s,.;!?]|$)|nope|nah|nunca|jamas|never|not\s+before|no\s+(?:he\s+)?financiado|no\s+tengo\s+(?:historial|experiencia|financiamiento))/i;
const previousFinancingAffirmative = /^(?:yes|yeah|yep|si|sí|claro|correcto|tengo|have it|i do|i have|i can|i could|could|can|puedo|podr[ií]a|es posible|possible|con (?:este|ese) monto|(?:este|ese) monto|con (?:esta|esa) cantidad|(?:esta|esa) cantidad)(?=[\s,.;!?]|$)/i;
const predictorQuestion = clean(inputData.previous_predicted_bot_question ?? '');
const historyQuestions = rawHistory.match(/[^?\n]*\?/g) || [];
const latestTranscriptQuestion = clean(historyQuestions.at(-1) || '');
const financingQuestionAsked = previousFinancingQuestion.test(predictorQuestion || latestTranscriptQuestion);
const previousFinancing = financingQuestionAsked && previousFinancingNo.test(latestInboundMessage)
  ? 'no'
  : financingQuestionAsked && previousFinancingAffirmative.test(latestInboundMessage)
    ? 'yes'
    : previousFinancingYes.test(conversationalEvidence(predictorQuestion && !financingQuestionAsked ? rawHistory.split(/\r?\n/).slice(0, -1).join('\n') : rawMessage, rawMemory))
      ? 'yes'
      : previousFinancingNo.test(conversationalEvidence(predictorQuestion && !financingQuestionAsked ? rawHistory.split(/\r?\n/).slice(0, -1).join('\n') : rawMessage, rawMemory))
        ? 'no'
        : first(memoryValue(['previous_financing', 'previous financing', 'financing history', 'historial de financiamiento']), '');
const recoveredStaffordPreviousFinancing = ['stafford', 'country', 'lucki'].includes(inputData.source) && isWhatsAppChannel(inputData.channel)
  && economicSedanIntent.test(rawHistory)
  && rawHistory.split(/\r?\n/).map(clean).some((line) => /^\$?1[,.]?000(?:\s+m[aá]xim(?:o|um))?$/i.test(line))
  ? (() => {
    const lines = rawHistory.split(/\r?\n/).map(clean).filter(Boolean);
    const timelineIndex = lines.findIndex((line) => /\b(?:today|hoy|this week|esta semana|this month|este mes|next week|pr[oó]xima? semana|next month|pr[oó]ximo mes)\b/i.test(line));
    const beforeTimeline = timelineIndex >= 0 ? lines.slice(0, timelineIndex) : lines;
    return beforeTimeline.some((line) => /^(?:yes|yeah|yep|si|sí|claro|correcto|tengo)$/i.test(line)) ? 'yes' : '';
  })()
  : '';
const effectivePreviousFinancing = previousFinancing || recoveredStaffordPreviousFinancing;
const confirmedQuestionDown = affirmativeDownConfirmation(latestInboundMessage)
  ? (questionedDownPayment(rawHistory) || questionedDownPayment(inputData.previous_predicted_bot_question || ''))
  : '';
const cashDownCandidate = campaign ? '' : first(
  downFrom(rawMessage),
  downFrom(rawHistory),
  confirmedQuestionDown,
  isPhoneAreaCodeAmount(memoryDown, phone) || (vehicleYear !== null && (validAmount(memoryDown) === String(vehicleYear) || isConcatenatedVehicleYearAmount(memoryDown, vehicleYear))) ? '' : memoryDown,
  isPhoneAreaCodeAmount(inputDown, phone) || (vehicleYear !== null && (validAmount(inputDown) === String(vehicleYear) || isConcatenatedVehicleYearAmount(inputDown, vehicleYear))) ? '' : validAmount(inputDown),
);
const cashDown = isConcatenatedVehicleYearAmount(cashDownCandidate, vehicleYear) ? '' : cashDownCandidate;
const tradeDown = campaign ? '' : first(tradeIn(message), tradeIn(historyForExtraction), tradeIn(memoryText(rawMemory)));
const downCandidate = cashDown || tradeDown;
const conversationalDownSource = `${message}; ${historyForExtraction}`;
const source = clean(inputData.source).toLocaleLowerCase();
let down = validAmount(cashDown && hasTradeInIntent(conversationalDownSource) && !/trade[- ]?in/i.test(cashDown)
  ? `${cashDown} + trade-in`
  : downCandidate);
down = visibleDownPayment(down, source);
const sourceAware = Boolean(source);
const stafford = source === 'stafford' || source === 'country' || source === 'lucki' || source === 'carhub' || source === 'alpha' || source === 'action-cars';
const requiresLocation = ['easterns', 'easterns-millersville'].includes(source);
const allowFuzzyBaltimore = source === 'easterns';
const phoneSatisfiedByNative = stafford && isWhatsAppChannel(inputData.channel);
const customerLocationAliases = [
  ['Baltimore', /\bbaltimore\b/i],
  ['Laurel', /\blaurel\b/i],
  ['Sterling', /\bsterling\b/i],
  ['Millersville', /\bmillersville\b/i],
  ['Frederick', /\bfrederick\b/i],
  ['Fredericksburg', /\bfredericksburg\b/i],
  ['Woodbridge', /\bwoodbridge\b/i],
  ['Alexandria', /\balexandria\b/i],
  ['Culpeper', /\bculpeper\b/i],
  ['Stafford', /\bstafford\b/i],
];
const normalizeCustomerLocation = (value, allowFuzzyBaltimore) => {
  const candidate = clean(value);
  return allowFuzzyBaltimore && isBaltimoreVariant(candidate) ? 'Baltimore' : candidate;
};
const suppliedCustomerLocation = first(inputData.customer_location);
const transcriptText = `${history}; ${message}`;
const exactTranscriptAlias = customerLocationAliases.find(([, pattern]) => pattern.test(transcriptText));
const exactTranscriptLocation = exactTranscriptAlias ? transcriptText.match(exactTranscriptAlias[1])?.[0] || exactTranscriptAlias[0] : '';
const customerLocation = suppliedCustomerLocation
  ? normalizeCustomerLocation(suppliedCustomerLocation, allowFuzzyBaltimore)
  : exactTranscriptLocation || (allowFuzzyBaltimore && isBaltimoreVariant(`${history}; ${message}`) ? 'Baltimore' : '');
const vehicleCategory = /\b(?:truck|troka|troca|trokita|troquita|troque|trokas|pickup|pick[- ]?up|camioneta|camion|camión|tacoma|tundra|f[- ]?150|f[- ]?250|f[- ]?350|maverick|ranger|silverado|sierra|colorado|frontier|titan|ridgeline|gladiator|ram|(?:chevrolet|chevy)\s+(?:250|350|2500|3500))\b/i.test(vehicle)
  ? 'truck'
  : /\b(?:suv|van|minivan|crossover|highlander|rav\s*4|4\s*runner|sienna|grand caravan|caravan|pacifica|odyssey|transit|promaster|pilot|passport|cr[- ]?v|hr[- ]?v|tahoe|suburban|traverse|equinox|blazer|yukon|acadia|terrain|wrangler|cherokee|compass|renegade|durango|explorer|expedition|escape|edge|armada|rogue|pathfinder|sportage|telluride|sorento|palisade|santa fe|tucson|forester|outback|ascent|atlas|tiguan|cayenne|range rover|defender)\b/i.test(vehicle)
    ? 'suv_or_van'
    : /\b(?:camaro|challenger|charger|mercedes(?:[- ]?benz)?|bmw|audi|lexus|acura|infiniti|genesis|cadillac|lincoln|volvo|tesla|porsche|jaguar)\b/i.test(vehicle)
      ? 'luxury_sedan'
      : /\b(?:sedan|midsize|mid[- ]?size|medium[- ]?size|mediano|mediana|civic|corolla|camry|accord|altima|sentra|versa|maxima|malibu|jetta|passat|sonata|elantra|optima|forte|rio|impala|avalon|prius|mustang|coupe|hatchback)\b/i.test(vehicle)
        ? 'sedan'
        : '';
const requiredDownPayment = ({ sedan: 1500, luxury_sedan: 2000, suv_or_van: 2000, truck: 3000 }[vehicleCategory] || null);
const tradeInDownPayment = hasTradeInIntent(down);
const downPaymentCash = String(down).replace(/\s*\+\s*trade[- ]?in\d*$/i, '').trim();
const downPaymentRange = downPaymentCash.match(/^\s*(\d+(?:\.\d+)?)\s*(?:-|a|to)\s*(\d+(?:\.\d+)?)\s*$/);
const downPaymentAmount = downPaymentRange
  ? Number(downPaymentRange[2])
  : /^\d+(?:\.\d+)?$/.test(downPaymentCash.replace(/[$,\s]/g, '')) ? Number(downPaymentCash.replace(/[$,\s]/g, '')) : null;
const downPaymentSufficient = requiredDownPayment !== null && (tradeInDownPayment || down === cashDownPayment || down.toLocaleLowerCase().includes(cashDownPayment.toLocaleLowerCase()) || (downPaymentAmount !== null && downPaymentAmount >= requiredDownPayment));
const transcriptTimeline = first(timelineFrom(rawMessage), timelineFrom(rawHistory));
// Do not trust stale custom fields or generated memory to invent a purchase
// timeline; accept only customer transcript evidence.
const rawTimeline = transcriptTimeline;
const identification = documentStatus('id\\b|identification\\b|identificaci[oó]n\\b|driver.?s license\\b|license\\b|licencia\\b|itin\\b|passport\\b|pasaporte\\b', ['identification', 'id', 'itin', 'passport', 'pasaporte'], inputData.identification || inputData.documents);
const income = documentStatus('proof of income|income proof|prueba de ingresos|comprobante de ingresos|estados? de cuenta|account statements?|bank statements?|financial statements?|pay ?checks?|pay stubs?|check stubs?|cheques? de pagos?|me pagan (?:con|en) cheques?|recibo (?:el |mi )?pago en cheques?|cheques? de n[oó]mina|talones? de pago|colillas? de cheques?|recibos? de n[oó]mina|bank account|cuenta bancaria|cuenta de banco', ['income', 'proof of income', 'estados de cuenta', 'account statements', 'bank statements', 'check stubs', 'bank account', 'cuenta bancaria', 'cuenta de banco'], inputData.documents);
const bankEvidenceSource = conversationalEvidence(rawMessage, rawHistory);
const bankAccountNegative = /\b(?:no|sin)\s+(?:tengo|have)\s+(?:una?\s+)?(?:bank account|cuenta bancaria|cuenta de banco)\b/i.test(bankEvidenceSource);
const bankAccountPositive = /\b(?:yes|sí|si|yeah|yep|correct|tengo|i\s+(?:have|do(?:\s+have)?))\b[^;!?]{0,50}\b(?:a\s+|an\s+|una?\s+)?(?:bank account|cuenta bancaria|cuenta de banco)\b/i.test(bankEvidenceSource);
const bankContext = bankAccountPositive ? 'yes' : bankEvidenceSource.match(/(?:bank account|cuenta bancaria|cuenta de banco)\s*(?:is|are|:|=)?\s*(yes|sí|si|yeah|yep|correct|tengo|have it|i do|i have|available|no|not|sin|dont|don't|no tengo|i do not|do not have|not available)\b/i)?.[1] || (bankAccountNegative ? 'no' : '');
const bankAccount = first(yesNo(inputData.bank_account), yesNo(bankContext), yesNo(memoryValue(['bank account', 'bank_account', 'cuenta bancaria', 'cuenta de banco'])));
const documents = first(memoryValue(['documents', 'docs', 'documentos']), inputData.documents, [identification === 'yes' ? 'identification: yes' : '', income === 'yes' ? 'proof of income: yes' : ''].filter(Boolean).join(', '));
const customPresent = [inputData.vehicle_type, inputData.down_payment, inputData.purchase_timeline, inputData.documents, inputData.identification, inputData.bank_account].some((value) => clean(value) && !emptyMarker(value));
const qualificationSource = rawMemory && customPresent ? 'both' : rawMemory ? 'qualification_memory' : customPresent ? 'custom_fields' : 'none';
// The queue handoff requires a phone and vehicle for every
// dealer. Down payment, timing, documents, and bank-account evidence remain
// visible but non-blocking for every dealer.
// Prefer a phone written in the inbound conversation, then a native GHL phone.
const languageText = stripNonConversationMetadata(inputData.vehicle_transcript || [rawHistory, rawMessage].filter(Boolean).join('\n').split(/\n+/).map((line) => conversationalEvidence(line)).filter(Boolean).join('\n'))
  .split(/\n+/).filter((line) => !/^\s*(?:\[image interpretation\]|image description:)/i.test(line)).join('\n');
const languageScores = (text) => [
  (text.match(/\b(?:i|i'm|im|my|want|wants|need|looking|have|this|next|today|where|what|can|with|and|the|yes|yeah|yep|do|does|when|how|english|please)\b/gi) || []).length
    + (text.match(/\b(?:proof of income|bank account|driver(?:'s)? license|this month|next month|more information|requirements?)\b/gi) || []).length,
  (text.match(/\b(?:yo|mi|quiero|quiere|necesito|busco|tengo|este|esta|hoy|donde|qué|que|con|y|el|la|los|las)\b/gi) || []).length
    + (text.match(/\b(?:prueba de ingresos|cuenta bancaria|licencia de conducir|este mes|pr[oó]ximo mes|más información|requisitos?)\b/gi) || []).length,
];
// A substantive recent buyer message can change the language; cash alone cannot.
const recentLanguageScores = languageText.split(/\n+/).reverse().map(languageScores).find(([english, spanish]) => Math.abs(english - spanish) >= 2);
const [englishSignals, spanishSignals] = recentLanguageScores || languageScores(languageText);
const language = languageText ? (englishSignals > spanishSignals ? 'en' : 'es') : 'en';
const englishCalendarMonth = Object.entries(timelineMonths).some(([key, [english]]) => rawTimeline === key && new RegExp(`\\b${english}\\b`, 'i').test(`${message}; ${history}`));
const timelineValue = englishCalendarMonth ? rawTimeline : language === 'es'
  ? ({ today: 'hoy', 'this week': 'esta semana', 'this month': 'este mes', 'next week': 'próxima semana', 'next month': 'próximo mes', 'within 30 days': 'en 30 días', 'exploring options': 'explorando opciones', january: 'enero', february: 'febrero', march: 'marzo', april: 'abril', may: 'mayo', june: 'junio', july: 'julio', august: 'agosto', september: 'septiembre', october: 'octubre', november: 'noviembre', december: 'diciembre' }[rawTimeline] || rawTimeline)
  : rawTimeline;
const nameMonthCollision = !transcriptTimeline
  && Boolean(realName)
  && clean(realName).toLocaleLowerCase() === clean(timelineValue).toLocaleLowerCase()
  && Boolean(timelineMonthKey(realName))
  && timelineMonthKey(realName) === timelineMonthKey(timelineValue);
const timeline = nameMonthCollision ? '' : timelineValue;
const hasRealVehicle = Boolean(vehicle) && !isAdvisorHandoffVehicle(vehicle);
const routingVehicleSatisfied = hasRealVehicle || (advisorHandoffRequested && isAdvisorHandoffVehicle(vehicle));
const coreMissing = (sourceAware
  ? [!phone && !phoneSatisfiedByNative ? 'phone' : '', !routingVehicleSatisfied ? 'vehicle_type' : '']
  : [!phone ? 'phone' : '', !routingVehicleSatisfied ? 'vehicle_type' : ''])
  .filter(Boolean);
const qualificationMissing = [
  ...coreMissing,
  requiresLocation && !customerLocation ? 'customer_location' : '',
].filter(Boolean);
const parts = memoryText(rawMemory).split(';').map((part) => clean(part).replace(/^\d+(?=(?:vehicle|vehicle[_ ]?type|down|down[_ ]?payment|documents?|timeline)\b)/i, '')).filter((part) => Boolean(part) && !/^\$?\d[\d,.]*$/.test(part));
const canonical = [['real_name', realName], ['vehicle', vehicle], ['down payment', down], ['previous financing', effectivePreviousFinancing], ['documents', documents], ['timeline', timeline]].filter(([, value]) => value).map(([key, value]) => `${key}: ${String(value).replace(/\s*;\s*/g, ', ')}`);
const qualificationMemory = [...new Set([...parts.filter((part) => !/^(?:real_name|real name|name|nombre|nombre real|nombre completo|vehicle|vehicle_type|down|down payment|down_payment|previous financing|previous_financing|financing history|historial de financiamiento|documents?|docs|timeline|purchase timeline|purchase_timeline)\s*(?::|=|-)/i.test(part)), ...canonical])].join('; ');
const qualificationStep = sourceAware
  ? (!routingVehicleSatisfied
      ? 'vehicle_type'
      : requiresLocation && !customerLocation
        ? 'customer_location'
        : !phone && !phoneSatisfiedByNative
          ? 'phone'
          : 'complete')
  : (!routingVehicleSatisfied
        ? 'vehicle_type'
      : !phone
        ? 'phone'
        : 'complete');
const questions = {
  en: {
    real_name: 'What is your full name?', vehicle_type: 'What vehicle are you looking for?', customer_location: 'What city are you located in?', phone: "What's the best phone number to reach you?",
    down_payment: 'How much do you have for the down payment?', purchase_timeline: 'When are you planning to buy?',
    documents: 'Do you have identification and proof of income?', bank_account: 'Do you have a bank account?', complete: '',
  },
  es: {
    real_name: '¿Cuál es tu nombre completo?', vehicle_type: '¿Qué vehículo estás buscando?', customer_location: '¿En qué ciudad te encuentras?', phone: '¿Cuál es el mejor número para contactarte?',
    down_payment: '¿Cuánto tienes para el enganche?', purchase_timeline: '¿Cuándo planeas comprar?',
    documents: '¿Tienes identificación y comprobante de ingresos?', bank_account: '¿Tienes una cuenta bancaria?', complete: '',
  },
};
const predictedBotQuestion = questions[language][qualificationStep];
const lastAnsweredField = qualificationStep === 'complete'
  ? 'phone'
  : (sourceAware
    ? [['real_name', stafford && Boolean(realName)], ['vehicle_type', hasRealVehicle], ['customer_location', Boolean(customerLocation)], ['phone', Boolean(phone) || phoneSatisfiedByNative], ['purchase_timeline', timeline], ['documents', identification === 'yes' && income === 'yes'], ['bank_account', bankAccount === 'yes']]
    : [['real_name', realName], ['phone', phone], ['vehicle_type', hasRealVehicle], ['down_payment', down], ['purchase_timeline', timeline], ['documents', identification === 'yes' && income === 'yes'], ['bank_account', bankAccount === 'yes']])
    .reverse().find(([, complete]) => Boolean(complete))?.[0] || null;
// Prefer a phone written in the conversation, but preserve a validated native
// GHL contact phone when the webhook delivers the conversation message
// separately (for example, message = "Ok"). Never scan
// qualification_memory/qualifier text: vehicle values such as
// "SUV20202020202020" must not become a lead phone.
const appendOnlyHistory = [history, message]
  .filter((value, index, values) => value && values.findIndex((item) => item.toLowerCase() === value.toLowerCase()) === index)
  .join('\n');
return {
  channel: String(inputData.channel ?? ''),
  real_name: realName,
  vehicle_type: vehicle,
  advisor_handoff_requested: advisorHandoffRequested,
  vehicle_year: vehicleYear,
  customer_location: customerLocation,
  vehicle_category: vehicleCategory || null,
  required_down_payment: requiredDownPayment,
  down_payment_amount: downPaymentAmount,
  down_payment_sufficient: downPaymentSufficient,
  down_payment: down,
  previous_financing: effectivePreviousFinancing,
  purchase_timeline: timeline,
  documents,
  identification,
  bank_account: bankAccount,
  qualification_memory: qualificationMemory,
  // This write-back value is derived only from the inbound chat/transcript.
  // Never source the number from qualification fields or a stale contact value.
  phone,
  chat_history_log: appendOnlyHistory,
  dealeradmin_send_now: coreMissing.length === 0,
  has_identification: identification,
  has_income_proof: income,
  next_question: predictedBotQuestion,
  qualification_step: qualificationStep,
  qualification_progress: {
    step: qualificationStep,
    last_answered_field: lastAnsweredField,
    predicted_bot_question: predictedBotQuestion,
    language,
    confidence: qualificationStep === 'complete' ? 1 : 0.95,
    evidence: qualificationStep === 'complete' ? 'complete' : 'normalized_fields',
  },
  qualification_complete: coreMissing.length === 0 && (!requiresLocation || Boolean(customerLocation)),
  missing_qualification: qualificationMissing,
  qualification_source: qualificationSource,
};
