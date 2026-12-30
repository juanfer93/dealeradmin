type ReengagementLanguage = 'es' | 'en';

export function formatReengagedContact(name: string, phone: string, reengagementCount = 1, language: ReengagementLanguage = 'es'): string {
  const label = language === 'en'
    ? (reengagementCount >= 3 ? 'writes insistently' : 'writes again')
    : (reengagementCount >= 3 ? 'escribe de forma insistente' : 'volvio a escribir');
  const contactName = name.trim() || 'Contacto';
  return `*${contactName} ${phone} ${label}*`;
}
