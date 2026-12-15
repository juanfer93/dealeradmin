import { describe, expect, it } from 'vitest';
import { normalizeCollectorInput } from '../../domain/collector-normalizer';
import { buildWhatsAppMessage } from '../../domain/message-builder';

describe('seller intent copy E2E without Docker', () => {
  it('shows Tavox as wanting options after asking for RAV4 photos', () => {
    const transcript = [
      'Buenas ando en búsqueda de una RAV4 del 2013 al 2020',
      'Gustavo',
      '2 filas',
      'Por los momentos estoy buscando',
      'Me gustaría ver fotos si tanto por fuera como por dentro',
      'Espero las imágenes entonces',
      'Negro, gris o blanco',
      'No',
      'Ok espero',
    ].join('\n');
    const normalized = normalizeCollectorInput({
      source: 'stafford', channel: 'whatsapp', contact_name: 'Tavox', real_name: 'Gustavo',
      phone: '+18047019747', vehicle_type: 'RAV4 2013 - 2020',
      message: 'Ok espero', chat_history_log: transcript,
      purchase_timeline: 'lo más pronto posible',
    });

    expect(buildWhatsAppMessage(normalized.real_name, normalized.phone, {
      language: 'es',
      vehicle_type: normalized.vehicle_type,
      purchase_timeline: normalized.purchase_timeline,
    })).toBe('Gustavo +18047019747 RAV4 2013 - 2020, Quiere ver opciones.');
  });

  it('normalizes the transcribed Hyundai Palisade model spelling', () => {
    const normalized = normalizeCollectorInput({
      source: 'action-cars',
      channel: 'whatsapp',
      phone: '+18483434200',
      message: 'Hundía Padilason',
      chat_history_log: 'Hundía Padilason',
    });

    expect(normalized.vehicle_type).toBe('Hyundai Palisade');
  });

  it('normalizes a WhatsApp lead who gives their full name after a greeting and is still browsing', () => {
    const transcript = [
      '*Headline:* Chat with us',
      '*Source URL:* https://fb.me/ajXkK9I3m',
      'Buenos diaa',
      'Carlos martinez',
      'Yo soy desvilitado Busco lo mas economico',
      'Otro tipo vehiculo',
      'Van',
      'Por ahorita no cuento con nada',
      'Estoy mirando perdon',
    ].join('\n');
    const normalized = normalizeCollectorInput({
      source: 'action-cars',
      channel: 'whatsapp',
      contact_name: 'Actionpainting93',
      phone: '+15403336356',
      message: 'Estoy mirando perdon',
      chat_history_log: transcript,
    });
    const copy = buildWhatsAppMessage(normalized.real_name, normalized.phone, {
      language: 'es',
      vehicle_type: normalized.vehicle_type,
      vehicle_intent: normalized.vehicle_intent,
      down_payment: normalized.down_payment,
      purchase_timeline: normalized.purchase_timeline,
    });

    expect(normalized).toMatchObject({
      real_name: 'Carlos Martinez',
      phone: '+15403336356',
      vehicle_type: 'Van',
      purchase_timeline: 'explorando opciones',
    });
    expect(copy).toBe('Carlos Martinez +15403336356 Van, Quiere ver opciones.');
  });

  it('normalizes Danny’s request to see models, prices, and mileage as wanting options', () => {
    const transcript = [
      'Tendría carros del 2015 o 2016 que sean Toyota o Honda',
      'Danny',
      'Este modelo de este año',
      'Honda Civic, Toyota Corolla Camry',
      '1500 pero deseo ver los modelos podría mandarme',
      'Quiero ver los modelos y los precios de eso voy a ver si compro',
      'Ok',
      'El que me guste',
      'Y el precio y el millaje',
    ].join('\n');
    const normalized = normalizeCollectorInput({
      source: 'arlington',
      channel: 'whatsapp',
      real_name: 'Danny',
      phone: '+12405736525',
      vehicle_type: 'Honda Civic o Toyota Corolla',
      down_payment: '1500',
      message: 'Quiero ver los modelos y los precios de eso voy a ver si compro',
      chat_history_log: transcript,
    });
    const copy = buildWhatsAppMessage(normalized.real_name, normalized.phone, {
      language: 'es',
      vehicle_type: normalized.vehicle_type,
      down_payment: normalized.down_payment,
      purchase_timeline: normalized.purchase_timeline,
    });

    expect(normalized).toMatchObject({
      real_name: 'Danny',
      phone: '+12405736525',
      vehicle_type: expect.stringMatching(/Honda Civic.*Toyota Corolla/i),
      down_payment: '1500',
      purchase_timeline: 'explorando opciones',
    });
    expect(copy).toContain('Quiere ver opciones');
  });

  it('normalizes Carlos Inzunza’s real Arlington conversation into a seller copy', () => {
    const transcript = [
      'I am selling a tacoma 2021 trd sport 4 doors 2 axles',
      'Are you looking to sell your Tacoma to Arlington Motors, or are you looking for another vehicle?',
      'selling',
      'Got it—your 2021 Tacoma. Are you looking to buy another vehicle as well, or just sell it?',
      'just sell it',
    ].join('\n');
    const normalized = normalizeCollectorInput({
      source: 'arlington',
      channel: 'messenger',
      real_name: 'Carlos Inzunza',
      message: 'just sell it',
      chat_history_log: transcript,
    });
    const copy = buildWhatsAppMessage(normalized.real_name, normalized.phone, {
      language: 'es',
      vehicle_type: normalized.vehicle_type,
      vehicle_intent: normalized.vehicle_intent,
      down_payment: normalized.down_payment,
      purchase_timeline: normalized.purchase_timeline,
    });

    expect(normalized).toMatchObject({ vehicle_type: 'Tacoma 2021', vehicle_intent: 'sell' });
    expect(copy).toBe('Carlos Inzunza Quiere vender su vehículo Tacoma 2021.');
  });

  it('stress-tests ambiguous context: bot sell question alone must not relabel a buyer', () => {
    const normalized = normalizeCollectorInput({
      message: [
        'Are you looking to sell your Tacoma, or are you looking for another vehicle?',
        'No, I am looking for an Explorer.',
      ].join('\n'),
      chat_history_log: 'Bot: Are you looking to sell your Tacoma?\nCustomer: No, I am looking for an Explorer.',
    });
    const copy = buildWhatsAppMessage('Lead', '+15550001111', {
      language: 'en',
      vehicle_type: normalized.vehicle_type,
      vehicle_intent: normalized.vehicle_intent,
    });

    expect(normalized.vehicle_intent).toBe('buy');
    expect(copy).not.toMatch(/sell|vender/i);
    expect(copy).not.toMatch(/Wants to sell their vehicle/);
  });

  it('keeps the requested SUV and carries the Camry as trade-in context across WhatsApp messages', () => {
    const transcript = [
      'Me interesa un suv',
      'Mi nombre es yaniel',
      'Tienes algún suv con muy pocas millas que pueda absorber el negativo de otro carro',
      'Yo tengo un Toyota Camry 2025',
      'Ok y no hay alguna posibilidad de no dar down porq la verdad no puedo ahora mismo haser ese gasto en down',
      'Quisiera q me enviara los autos que tiene',
      'Primero quiero ver las opciones y le diría',
    ].join('\n');
    const normalized = normalizeCollectorInput({
      channel: 'whatsapp',
      contact_name: 'Yaniel',
      phone: '+17868262324',
      message: 'Primero quiero ver las opciones y le diría',
      chat_history_log: transcript,
    });
    const copy = buildWhatsAppMessage(normalized.real_name, normalized.phone, {
      language: 'es',
      vehicle_type: normalized.vehicle_type,
      vehicle_intent: normalized.vehicle_intent,
      down_payment: normalized.down_payment,
      purchase_timeline: normalized.purchase_timeline,
    });

    expect(normalized).toMatchObject({
      vehicle_type: 'SUV',
      vehicle_intent: 'buy',
      vehicle_year: null,
      down_payment: 'trade-in',
      purchase_timeline: 'explorando opciones',
    });
    expect(copy).toContain('SUV');
    expect(copy).toContain('Quiere ver opciones');
    expect(copy).not.toMatch(/Toyota Camry|2025/);
    expect(copy).not.toMatch(/Quiere vender|Wants to sell/i);
  });

  it('builds accurate WhatsApp copies for Josselin’s next-month purchase and Leydis’s SUV trade-in', () => {
    const josselinTranscript = [
      'Josselin Sánchez',
      'Sedan normal',
      '1,000',
      '1500',
      'El mes que viene',
      'Si',
      'Todos los días después de las 4:30',
    ].join('\n');
    const josselin = normalizeCollectorInput({
      source: 'stafford', channel: 'whatsapp', contact_name: 'Josselin Sanchez',
      real_name: 'Josselin Sanchez', phone: '+14086077954', message: josselinTranscript,
      chat_history_log: josselinTranscript,
    });
    const josselinCopy = buildWhatsAppMessage(josselin.real_name, josselin.phone, {
      language: 'es', vehicle_type: josselin.vehicle_type, down_payment: josselin.down_payment,
      purchase_timeline: josselin.purchase_timeline,
    });
    expect(josselin.purchase_timeline).toBe('próximo mes');
    expect(josselinCopy).toContain('Sedan');
    expect(josselinCopy).toContain('1500');

    const leydisTranscript = [
      'Hola tengo una ven honda del 2012 que la quisiera dar de Dow payment ?? Me interesaría un carro menos de 20 mil',
      'La aplicación sería a nombre de mi Esposo Igor Vargas el tiene mal crédito',
      'Es correcto SUV el auto que busco',
      'Bueno para serte sincera lo que busco es dar la Honda de enganche sin dar dinero que la valoren la ven como el enganche',
      'Me puedes mandar el lik para ver todo los autos que tienes y te mando si me gusta alguna y podemos comenzar con el proceso te parece?',
      'Esta semana', 'Tengo cheque de pagos', 'Y la licencia', 'Si',
    ].join('\n');
    const leydis = normalizeCollectorInput({
      source: 'stafford', channel: 'whatsapp', contact_name: 'Leydis', real_name: 'Leydis',
      phone: '+12022929883', message: leydisTranscript, chat_history_log: leydisTranscript,
    });
    const leydisCopy = buildWhatsAppMessage(leydis.real_name, leydis.phone, {
      language: 'es', vehicle_type: leydis.vehicle_type, down_payment: leydis.down_payment,
      purchase_timeline: leydis.purchase_timeline,
    });
    expect(leydis).toMatchObject({
      vehicle_type: 'SUV', down_payment: 'trade-in', purchase_timeline: 'esta semana',
      has_income_proof: 'yes', identification: 'yes',
    });
    expect(leydisCopy).toContain('SUV');
    expect(leydisCopy).not.toContain('Honda');
    expect(leydisCopy).not.toMatch(/Quiere vender|Wants to sell/i);
  });
});
