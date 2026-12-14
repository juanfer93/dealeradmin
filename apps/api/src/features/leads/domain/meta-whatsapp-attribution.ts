type RecordValue = Record<string, unknown>;

const asRecord = (value: unknown): RecordValue =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as RecordValue : {};

const text = (value: unknown): string | null =>
  typeof value === 'string' || typeof value === 'number' ? String(value).trim() || null : null;

const normalizedKey = (value: string): string => value.toLowerCase().replace(/[^a-z0-9]/g, '');

function namedValue(record: RecordValue, names: string[]): string | null {
  const keys = new Set(names.map(normalizedKey));
  for (const [key, value] of Object.entries(record)) {
    if (keys.has(normalizedKey(key))) {
      const found = text(value);
      if (found) return found;
    }
  }
  return null;
}

export type MetaWhatsappAttribution = { adId: string | null; clickId: string | null };

/** Only a CTWA referral or the two named GHL contact fields confirm Meta ad attribution. */
export function metaWhatsappAttribution(payload: unknown): MetaWhatsappAttribution | null {
  const root = asRecord(payload);
  const contact = asRecord(root.contact);
  const customData = asRecord(root.customData ?? root.custom_data);
  const referral = asRecord(root.whatsapp_referral ?? root.whatsappReferral ?? asRecord(root.message).referral);
  const fields = [root, contact, customData, asRecord(contact.customFields ?? contact.custom_fields)];
  const fieldValues = [root.customFields, root.custom_fields, contact.customFields, contact.custom_fields]
    .filter(Array.isArray)
    .flatMap((value) => value as unknown[])
    .map(asRecord);
  const namedField = (names: string[]): string | null => {
    for (const field of fieldValues) {
      const key = text(field.fieldKey ?? field.field_key ?? field.key);
      if (key && names.some((name) => normalizedKey(key) === normalizedKey(name))) {
        const found = text(field.value);
        if (found) return found;
      }
    }
    return null;
  };
  const clickNames = ['meta_ctwa_click_id', 'contact.meta_ctwa_click_id', 'ctwa_clid'];
  const adNames = ['meta_ctwa_ad_id', 'contact.meta_ctwa_ad_id'];
  const clickId = fields.map((field) => namedValue(field, clickNames)).find(Boolean)
    || namedField(clickNames)
    || namedValue(referral, ['ctwa_clid']);
  const referralIsAd = normalizedKey(text(referral.source_type ?? referral.sourceType) || '') === 'ad';
  const adId = fields.map((field) => namedValue(field, adNames)).find(Boolean)
    || namedField(adNames)
    || (referralIsAd ? namedValue(referral, ['source_id', 'sourceId']) : null);
  return clickId || adId ? { adId: adId || null, clickId: clickId || null } : null;
}
