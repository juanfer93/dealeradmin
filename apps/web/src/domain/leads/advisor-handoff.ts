export function isAdvisorHandoffLabel(value: string | null | undefined): boolean {
  return /^(?:Quiere hablar con un asesor|Wants to talk with a salesperson)$/i.test(value?.trim() ?? '');
}

export function formatVehicleTypeLabel(value: string | null | undefined, language: 'es' | 'en'): string {
  return isAdvisorHandoffLabel(value)
    ? language === 'en' ? 'Wants to talk with a salesperson' : 'Quiere hablar con un asesor'
    : value?.trim() ?? '';
}
