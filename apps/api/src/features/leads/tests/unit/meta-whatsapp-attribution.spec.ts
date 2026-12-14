import { describe, expect, it } from 'vitest';
import { metaWhatsappAttribution } from '../../domain/meta-whatsapp-attribution';

describe('Meta WhatsApp attribution', () => {
  it('recognizes the native Click-to-WhatsApp ad referral', () => {
    expect(metaWhatsappAttribution({
      message: { referral: { source_type: 'Ad', source_id: '120250843797450254', ctwa_clid: 'click-123' } },
    })).toEqual({ adId: '120250843797450254', clickId: 'click-123' });
  });

  it('recognizes the named contact fields saved by the GHL workflow for any dealer', () => {
    expect(metaWhatsappAttribution({ 'Meta CTWA Click ID': 'click-123', 'Meta CTWA Ad ID': 'ad-123' }))
      .toEqual({ adId: 'ad-123', clickId: 'click-123' });
    expect(metaWhatsappAttribution({
      contact: { customFields: [
        { fieldKey: 'contact.meta_ctwa_click_id', value: 'click-456' },
        { fieldKey: 'contact.meta_ctwa_ad_id', value: '120250843797450254' },
      ] },
    })).toEqual({ adId: '120250843797450254', clickId: 'click-456' });
    expect(metaWhatsappAttribution({ customData: { meta_ctwa_click_id: 'click-789', meta_ctwa_ad_id: 'ad-789' } }))
      .toEqual({ adId: 'ad-789', clickId: 'click-789' });
  });

  it('does not label a generic ad source or an empty field as confirmed CTWA', () => {
    expect(metaWhatsappAttribution({ message: { referral: { source_type: 'Post', source_id: 'post-1' } } })).toBeNull();
    expect(metaWhatsappAttribution({ customData: { meta_ctwa_click_id: '', meta_ctwa_ad_id: '' } })).toBeNull();
    expect(metaWhatsappAttribution({ source_id: 'ad-1' })).toBeNull();
  });
});
