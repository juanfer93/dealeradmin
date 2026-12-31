const ADVISOR_LABELS = /^(?:Quiere hablar con un asesor|Wants to talk with a salesperson)$/i;

export function formatVehicleTypeLabel(value: string | null | undefined, language: 'es' | 'en'): string {
  const vehicle = value?.trim() ?? '';
  return ADVISOR_LABELS.test(vehicle)
    ? language === 'en' ? 'Wants to talk with a salesperson' : 'Quiere hablar con un asesor'
    : vehicle;
}
