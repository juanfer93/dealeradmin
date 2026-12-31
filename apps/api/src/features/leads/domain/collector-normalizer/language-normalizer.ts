import type { CollectorLanguage } from './types';
import { clean, stripNonConversationMetadata } from './text-cleaner';

const ENGLISH_LANGUAGE_SIGNALS = [
  /\b(?:i|i'm|im|my|want|wants|need|looking|have|this|next|today|where|what|can|with|and|the|yes|yeah|yep|do|does|when|how|english|please)\b/gi,
  /\b(?:proof of income|bank account|driver(?:'s)? license|this month|next month|more information|requirements?)\b/gi,
];

const SPANISH_LANGUAGE_SIGNALS = [
  /\b(?:yo|mi|quiero|quiere|necesito|busco|tengo|este|esta|hoy|donde|qué|que|con|y|el|la|los|las)\b/gi,
  /\b(?:prueba de ingresos|cuenta bancaria|licencia de conducir|este mes|pr[oó]ximo mes|más información|requisitos?)\b/gi,
];

function languageScore(source: string, signals: RegExp[]): number {
  return signals.reduce((score, signal) => score + (source.match(signal)?.length ?? 0), 0);
}

/** Detect the language of a conversation without treating a vehicle label as language evidence. */
export function detectLeadLanguage(value: string | null | undefined): CollectorLanguage {
  const transcript = stripNonConversationMetadata(value).split(/\n+/)
    .filter((line) => !/^\s*(?:\[image interpretation\]|image description:)/i.test(line)).join('\n');
  const source = clean(transcript).toLocaleLowerCase();
  if (!source) return 'es';
  // Recent substantive buyer messages can change the conversation language.
  // Short acknowledgements, names, numbers and cash/de contado alone cannot.
  const lines = transcript.split(/\n+/).map(clean).filter(Boolean);
  for (const line of lines.reverse()) {
    const english = languageScore(line, ENGLISH_LANGUAGE_SIGNALS);
    const spanish = languageScore(line, SPANISH_LANGUAGE_SIGNALS);
    if (Math.abs(english - spanish) >= 2) return english > spanish ? 'en' : 'es';
  }
  const englishScore = languageScore(source, ENGLISH_LANGUAGE_SIGNALS);
  const spanishScore = languageScore(source, SPANISH_LANGUAGE_SIGNALS);
  return englishScore > spanishScore ? 'en' : 'es';
}
