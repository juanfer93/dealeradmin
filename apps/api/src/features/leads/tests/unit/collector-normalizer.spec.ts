import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ADVISOR_HANDOFF_VEHICLE, detectLeadLanguage, extractRecentMessagePhone, hasMinimumRoutingQualification, isAdvisorHandoffVehicle, isQualificationComplete, isValidRealName, normalizeCollectorInput as normalizeCollectorInputWithCatalog, normalizeRealName as normalizeRealNameWithCatalog } from '../../domain/collector-normalizer';
import { isInvalidRealName, profileDisplayNameFromInput } from '../../domain/collector-normalizer';
import { buildWhatsAppMessage } from '../../domain/message-builder';

const nameCatalogMigration = readFileSync(resolve(__dirname, '../../../../database/migrations/1710000055000-InvalidRealNames.ts'), 'utf8');
const applicationPromptNameMigration = readFileSync(resolve(__dirname, '../../../../database/migrations/1710000056000-InvalidApplicationPromptAsName.ts'), 'utf8');
const whatsappProfileInvalidNamesMigration = readFileSync(resolve(__dirname, '../../../../database/migrations/1710000061000-InvalidWhatsAppProfileNames.ts'), 'utf8');
const databaseInvalidRealNames = [
  ...[...nameCatalogMigration.matchAll(/\('((?:[^']|'')*)'\)/g)].map((match) => match[1]),
  ...[...applicationPromptNameMigration.matchAll(/\('whatsapp', '((?:[^']|'')*)',/g)].map((match) => match[1]),
  ...[...whatsappProfileInvalidNamesMigration.matchAll(/\('whatsapp', '((?:[^']|'')*)',/g)].map((match) => match[1]),
]
  .map((value) => value.replace(/''/g, "'").trim().replace(/\s+/g, ' ').toLocaleLowerCase());
const normalizeRealName = (value: string | null | undefined) => normalizeRealNameWithCatalog(value, databaseInvalidRealNames);
const normalizeCollectorInput = (input: Parameters<typeof normalizeCollectorInputWithCatalog>[0]) => normalizeCollectorInputWithCatalog({
  ...input,
  invalid_real_names: [...databaseInvalidRealNames, ...(input.invalid_real_names ?? [])],
});

describe('normalizeCollectorInput', () => {
  it('keeps an explicit Spanish sports car preference instead of a later advisor handoff reply', () => {
    const result = normalizeCollectorInput({
      source: 'arlington',
      channel: 'whatsapp',
      real_name: 'Carlos Mena',
      phone: '+17577075142',
      message: 'Cuenta de banco id todo',
      chat_history_log: [
        'Para comenzar, ¿con quién tengo el gusto?',
        'Carlos mena',
        'Tienen carros deportivos ?',
        'Nop solo busco deportivo',
        '4000',
        'Este mes',
        'Si tengo todo',
        'Cuenta de banco id todo',
        'Perfecto, Carlos. Un asesor te confirmará qué deportivos hay disponibles.',
      ].join('\n'),
      qualification_memory: 'real_name: Carlos Mena; vehicle: Quiere hablar con un asesor; down payment: 4000',
      down_payment: '4000',
      purchase_timeline: 'Este mes',
      identification: 'yes',
      bank_account: '',
      documents: 'identification: yes; proof of income: yes',
    });

    expect(result).toMatchObject({
      real_name: 'Carlos Mena',
      vehicle_type: 'Deportivo',
      bank_account: 'yes',
      qualification_complete: true,
      missing_qualification: [],
    });
  });

  it('rejects a greeting or unverified WhatsApp profile label while retaining the contact name', () => {
    const greeting = normalizeCollectorInput({ channel: 'whatsapp', profile: { name: 'Buenas' }, message: 'Hola buenas', chat_history_log: 'Hola buenas' });
    const unpromptedValidProfile = normalizeCollectorInput({
      channel: 'whatsapp',
      contact_name: 'Lead',
      profile: { name: 'Ana María' },
      message: 'Hola buenas',
      chat_history_log: 'Hola buenas',
    });
    const misusedLabel = normalizeCollectorInput({
      channel: 'whatsapp',
      contact_name: 'Silvia',
      profile: { name: 'Buco' },
      message: 'Buco. CR V Honda o Toyota Acura',
      chat_history_log: 'Buco. CR V Honda o Toyota Acura',
    });

    expect(greeting.real_name).toBe('');
    expect(unpromptedValidProfile.real_name).toBe('Ana María');
    expect(misusedLabel.real_name).toBe('Silvia');
  });

  it('does not treat a down-payment timeframe as the purchase timeframe', () => {
    const transcript = [
      'When are you planning to buy?',
      'Mañana',
      'Eso quería saber con cuánto puedo tener el inicial en esta semana, solo tengo 1000',
    ].join('\n');
    const result = normalizeCollectorInput({
      source: 'easterns-roanoke',
      channel: 'messenger',
      message: transcript,
      chat_history_log: transcript,
      vehicle_transcript: transcript,
    });

    expect(result.purchase_timeline).toBe('hoy');
    expect(result.down_payment).toBe('1000');
  });

  it('completes the five recent normalization regressions from inbound evidence', () => {
    const corvette = normalizeCollectorInput({
      source: 'arlington',
      channel: 'messenger',
      message: 'Do you by chance have a C6 Chevrolet Corvette?',
      chat_history_log: 'Do you by chance have a C6 Chevrolet Corvette?',
      vehicle_transcript: 'Do you by chance have a C6 Chevrolet Corvette?',
    });
    expect(corvette.vehicle_type).toMatch(/Corvette/i);

    const tigreTranscript = [
      'Toyota tundra negra 4x4 negro asientos de cuero',
      'Me llamo edgar',
      '2000',
      'Me hace favor de mandar foto de la tundra',
      'La otra semana',
    ].join('\n');
    const tigre = normalizeCollectorInput({
      source: 'arlington',
      channel: 'messenger',
      message: `¿Cuál es tu nombre?\n${tigreTranscript}\nWhen would you like to buy?`,
      chat_history_log: `¿Cuál es tu nombre?\n${tigreTranscript}\nWhen would you like to buy?`,
      vehicle_transcript: tigreTranscript,
    });
    expect(tigre).toMatchObject({
      real_name: 'Edgar',
      down_payment: '2000',
      purchase_timeline: 'próxima semana',
      qualification_progress: { language: 'es' },
    });

    const aguayoTranscript = [
      'tengo un honda accord 2024 ex con 55 mil millas es financian y quiera saber en cuanto me lo valoran',
      'Troca',
      '2500',
      'Si se puede esta semana',
      'Cuento con licencia TAX ID y me pagan con cheques personales',
    ].join('\n');
    const aguayo = normalizeCollectorInput({
      source: 'easterns-frederick',
      channel: 'messenger',
      contact_name: 'Aguayo Avelar',
      message: aguayoTranscript,
      chat_history_log: aguayoTranscript,
      vehicle_transcript: aguayoTranscript,
    });
    expect(aguayo).toMatchObject({
      vehicle_type: 'truck',
      down_payment: '2500 + trade-in',
      purchase_timeline: 'esta semana',
      identification: 'yes',
      has_identification: 'yes',
      has_income_proof: 'yes',
      qualification_progress: { language: 'es' },
    });

    const jesusTranscript = [
      '¿Cuál es tu nombre?',
      'Jesus me interesa Una pickup pero Los bancos me dicen Que no por mi credito',
      'Cuento con 3k de Los Cuales Debo descontar lo del seguro',
      'Este fin de semana',
      'Si tengo mi licencia activa cobro Cheques y tengo tambien Una constancia de trabajo de la empresa donde trabajo',
    ].join('\n');
    const jesus = normalizeCollectorInput({
      source: 'fredericksburg',
      channel: 'whatsapp',
      contact_name: 'Este Fin de Semana',
      message: jesusTranscript,
      chat_history_log: jesusTranscript,
      vehicle_transcript: jesusTranscript,
    });
    expect(jesus).toMatchObject({
      real_name: 'Jesus',
      vehicle_type: 'truck',
      down_payment: '3000',
      purchase_timeline: 'este fin de semana',
      identification: 'yes',
      has_identification: 'yes',
      has_income_proof: 'yes',
      qualification_progress: { language: 'es' },
    });

    const kariTranscript = [
      'Hola buenos días, mi number es kari story buscando una Ford F150 supercrew 2.7 4x4',
      'O alguna parecida',
      'De motor V6',
      'Serían $3000 de enganche, año 2022 o 2023',
      'Para este mes',
    ].join('\n');
    const kari = normalizeCollectorInput({
      source: 'fredericksburg',
      channel: 'whatsapp',
      contact_name: 'O Alguna Parecida',
      message: kariTranscript,
      chat_history_log: kariTranscript,
      vehicle_transcript: kariTranscript,
    });
    expect(kari).toMatchObject({
      real_name: 'Kari',
      vehicle_type: expect.stringContaining('Ford F-150'),
      down_payment: '3000',
      purchase_timeline: 'este mes',
      qualification_progress: { language: 'es' },
    });
    expect(normalizeRealName('O Alguna Parecida')).toBe('');
  });

  it('recognizes a small RV request instead of treating it as an unknown vehicle', () => {
    const result = normalizeCollectorInput({
      source: 'small-rv',
      channel: 'messenger',
      real_name: 'John Testerman',
      phone: '+17033388174',
      message: '703 338 8174',
      chat_history_log: [
        "I'm not looking for a car I am looking for a small RV",
        'Do you have any small RVs available?',
        "I'm not sure whether we have small RVs available. What's the best phone number to reach you?",
        '703 338 8174',
      ].join('\n'),
    });

    expect(result).toMatchObject({
      phone: '+17033388174',
      vehicle_type: 'Small RV',
      qualification_complete: true,
      missing_qualification: [],
    });
  });

  it('normalizes Marcelino’s WhatsApp down answer and Tax ID as ID evidence', () => {
    const transcript = [
      '*Headline:* Usados desde $191/mes* · ¿Cuál eliges?\n*Source URL:* https://fb.me/824EieFDM\n\nBUSCO UNA TROCA',
      'Dónde están ubicados',
      'Unos 1500',
      'Tax ID',
      'Sii',
      'Dónde están ubicados',
      'Posiblemente el próximo mes',
      'Me mandaría el inventario para chacar',
    ].join('\n');
    const result = normalizeCollectorInput({
      source: 'lucki',
      channel: 'whatsapp',
      contact_name: 'Marcelino',
      phone: '+17577152419',
      message: transcript,
      chat_history_log: transcript,
      profile: { name: 'Marcelino' },
    });

    expect(result).toMatchObject({
      real_name: 'Marcelino',
      vehicle_type: 'truck',
      down_payment: '1500',
      down_payment_amount: 1500,
      down_payment_sufficient: false,
      identification: 'yes',
      has_identification: 'yes',
      purchase_timeline: 'próximo mes',
    });
    expect(result.documents).toContain('identification: yes');
  });
  it('rejects database-catalogued false names and keeps ordinary names', () => {
    const databaseCatalog = ['excelente señorita', 'puedo llamar', 'por donde está el local', 'una ven talvez', 'esa era la pregunta', 'estoy entre ambos'];
    expect(isInvalidRealName('  Excelente Señorita ', databaseCatalog)).toBe(true);
    expect(isInvalidRealName('Puedo Llamar', databaseCatalog)).toBe(true);
    expect(isInvalidRealName('Por Donde Está El Local', databaseCatalog)).toBe(true);
    expect(isInvalidRealName('Una Ven Talvez', databaseCatalog)).toBe(true);
    expect(isInvalidRealName('Esa Era la Pregunta', databaseCatalog)).toBe(true);
    expect(isInvalidRealName('Estoy Entre Ambos', databaseCatalog)).toBe(true);
    expect(isInvalidRealName('Samantha ede Easterns Motors', ['samantha ede easterns motors'])).toBe(true);
    expect(isInvalidRealName('Samantha de Easterns Motors de Easterns Motors')).toBe(true);
    expect(isInvalidRealName('Samantha ede Easterns Motors de Easterns Motors')).toBe(true);
    expect(isInvalidRealName('María López', databaseCatalog)).toBe(false);
    expect(normalizeRealName('Licencia y Tax ID')).toBe('');
    expect(normalizeRealName('Puedo Llamar')).toBe('');
    expect(normalizeRealName('Por Donde Esta El Local')).toBe('');
    expect(normalizeRealName('Una Ven Tal Vez')).toBe('');
    expect(normalizeRealName('Esa Era la Pregunta')).toBe('');
    expect(normalizeRealName('Estoy Entre Ambos')).toBe('');
    expect(normalizeRealName('Samantha ede Easterns Motors')).toBe('');
    expect(normalizeRealName('Samantha de Easterns Motors de Easterns Motors')).toBe('');
    expect(normalizeRealName('Samantha de la Cruz')).toBe('Samantha de la Cruz');
    expect(normalizeRealNameWithCatalog('Cuenta de Banco', ['cuenta de banco'])).toBe('');
    expect(normalizeRealNameWithCatalog('Cuenta Bancaria', ['cuenta bancaria'])).toBe('');
    expect(normalizeRealNameWithCatalog('Bank Account', ['bank account'])).toBe('');
  });

  it('normalizes a misspelled Ram request without appending the bot follow-up question', () => {
    const result = normalizeCollectorInput({
      source: 'koons-fred',
      channel: 'messenger',
      real_name: 'Adhair Morales Mendoza',
      phone: '+12524553384',
      message: 'Kiero presios',
      chat_history_log: [
        'Ondeestan',
        '¡Hola! Estamos en Fredericksburg, Virginia. ¿Qué tipo de vehículo busca: sedán, SUV o camioneta?',
        'Vino enelisabes kiero una rram',
        '¡Una Ram! ¿Cuál es el mejor número de teléfono para comunicarnos con usted?',
        '252 4553384',
        '1500',
        'Ableme nosekelejoestan vivo en Elizabeth ziti carolina',
        'Kiero presios',
      ].join('\n'),
      vehicle_type: 'Quiere hablar con un asesor',
      qualification_memory: 'vehicle: Quiere hablar con un asesor; real_name: Adhair Morales Mendoza',
    });

    expect(result).toMatchObject({
      vehicle_type: 'Ram',
      vehicle_category: 'truck',
      advisor_handoff_requested: false,
    });
  });

  it('rejects a repeated Easterns Motors suffix from a Messenger profile label', () => {
    const invalidProfile = 'Samantha de Easterns Motors de Easterns Motors';
    const result = normalizeCollectorInput({
      source: 'easterns',
      channel: 'messenger',
      contact_name: invalidProfile,
      real_name: invalidProfile,
      message: 'Hola, busco una SUV.',
      chat_history_log: 'Hola, busco una SUV.',
    });

    expect(result.real_name).toBe('');
  });

  it('rejects a bank-account answer as a WhatsApp name and accepts the later stated name', () => {
    const transcript = [
      '__NAME_PROMPT__',
      'Una pregunta esto que viene en el Facebook es cierto que se puede sacar un carro y se puede estar pagando esa cantidad mensual',
      'Yo tengo social y todos mis papeles en regla',
      'Cuenta de banco y quiero sacar un carro financiado pero yo vivo acá en Carolina del Norte',
      '¿Me podrías decir tu nombre para continuar con tu registro?',
      '__NAME_PROMPT__',
      'Me llamo José Velázquez',
      'Una troca',
    ].join('\n');
    const result = normalizeCollectorInput({
      source: 'stafford',
      channel: 'whatsapp',
      profile: { name: 'stafford_test_profile' },
      real_name: 'Cuenta de Banco',
      message: 'Me llamo José Velázquez',
      chat_history_log: transcript,
      invalid_real_names: ['cuenta de banco'],
    });

    expect(result.real_name).toBe('José Velázquez');
  });

  it('does not mistake a July purchase timeline for the WhatsApp customer Julio', () => {
    const timelineReply = normalizeCollectorInput({
      source: 'stafford',
      channel: 'whatsapp',
      message: 'Voy a comprar en Julio',
      chat_history_log: '¿Cuándo planeas comprar?\nVoy a comprar en Julio',
    });
    const declaredName = normalizeCollectorInput({
      source: 'stafford',
      channel: 'whatsapp',
      message: 'Me llamo Julio',
      chat_history_log: '¿Cuál es tu nombre?\nMe llamo Julio',
    });
    const combinedSignals = normalizeCollectorInput({
      source: 'stafford',
      channel: 'whatsapp',
      message: 'Me llamo Julio y voy a comprar en Julio',
      chat_history_log: '¿Cuál es tu nombre?\nMe llamo Julio y voy a comprar en Julio',
    });
    const promptedName = normalizeCollectorInput({
      source: 'stafford',
      channel: 'whatsapp',
      message: 'Julio',
      chat_history_log: '¿Cuál es tu nombre completo?\nJulio',
      qualification_memory: 'real_name: Julio; vehicle: SUV; timeline: julio',
    });
    const staffordConversation = normalizeCollectorInput({
      source: 'stafford',
      channel: 'whatsapp',
      message: 'Yo vivo en Lynchburg Virginia',
      chat_history_log: '¿Cuál es tu nombre para poder ayudarte?\nJulio\nYo vivo en Lynchburg Virginia',
    });

    expect(timelineReply.real_name).toBe('');
    expect(timelineReply.purchase_timeline).toBe('julio');
    expect(declaredName.real_name).toBe('Julio');
    expect(combinedSignals.real_name).toBe('Julio');
    expect(combinedSignals.purchase_timeline).toBe('julio');
    expect(promptedName.real_name).toBe('Julio');
    expect(promptedName.purchase_timeline).toBe('');
    expect(staffordConversation.real_name).toBe('Julio');
    expect(staffordConversation.purchase_timeline).toBe('');
  });

  it('leaves name and vehicle unresolved when the available text cannot establish either', () => {
    const result = normalizeCollectorInput({
      source: 'easterns',
      channel: 'messenger',
      contact_name: 'Samantha ede Easterns Motors',
      real_name: 'Samantha ede Easterns Motors',
      message: 'Estoy entre ambos, todavía no sé cuál.',
      chat_history_log: 'Estoy entre ambos, todavía no sé cuál.',
    });

    expect(result.real_name).toBe('');
    expect(result.vehicle_type).toBe('');
    expect(result.missing_qualification).toContain('vehicle_type');
  });

  it('normalizes the GHL transcription pickop as a truck', () => {
    const result = normalizeCollectorInput({
      source: 'easterns',
      channel: 'messenger',
      real_name: 'Alfonso Saltos',
      message: 'pickop',
      chat_history_log: 'pickop',
    });

    expect(result).toMatchObject({ real_name: 'Alfonso Saltos', vehicle_type: 'truck', vehicle_category: 'truck' });
  });

  it('prefers a later WhatsApp name answer over an earlier qualification response', () => {
    const transcript = [
      'Usada',
      'BUSCO UNA TROCA',
      'Una taho o suburban 2010',
      'Excelente ¿cómo te llamas?',
      'Si me puedes mandar los modelos',
      'Si me puedes mandar los modelos',
      'Ramón',
      'Ramón',
    ].join('\n');

    expect(normalizeCollectorInput({
      source: 'lucki',
      channel: 'whatsapp',
      contact_name: 'Usada',
      message: 'Ramón',
      chat_history_log: transcript,
      phone: '+13367563298',
    }).real_name).toBe('Ramón');
  });

  it('replays the Lucki transcript when the name prompt comes after qualification answers', () => {
    const result = normalizeCollectorInput({
      source: 'lucki',
      channel: 'whatsapp',
      contact_name: 'Usada',
      real_name: 'Nose Depende Cuánto Pidan',
      message: 'Ramón',
      chat_history_log: [
        'Usada',
        'BUSCO UNA TROCA',
        'Una taho o suburban 2010',
        'Nose depende cuánto pidan',
        'Excelente ¡Por cierto, ¿cómo te llamas?',
        'Si me puedes mandar los modelos y yabeo',
        'Si me puedes mandar los modelos y yabeo',
        'Ramón',
      ].join('\n'),
      qualification_memory: 'real_name: Nose Depende Cuánto Pidan; vehicle: Ram Suburban 2010',
      phone: '+13367563298',
    });

    expect(result).toMatchObject({ real_name: 'Ramón', vehicle_type: 'Ram Suburban 2010' });
    expect(normalizeRealName('Nose Depende Cuánto Pidan')).toBe('');
  });

  it('uses the retained WhatsApp name only when the transcript has no real-name answer', () => {
    expect(normalizeCollectorInput({
      source: 'lucki',
      channel: 'whatsapp',
      contact_name: 'Y Viendo El Beiculo',
      profile: { name: 'Y Viendo El Beiculo' },
      message: 'Ramón',
      chat_history_log: '__NAME_PROMPT__\nSi me puedes mandar los modelos\nRamón',
    }).real_name).toBe('Ramón');

    expect(normalizeCollectorInput({
      source: 'lucki',
      channel: 'whatsapp',
      contact_name: '(Lead sin nombre)',
      profile: { name: 'Noo' },
      message: 'Honda Civic',
      chat_history_log: 'Honda Civic\n1000',
    }).real_name).toBe('Noo');
  });

  it('uses the native WhatsApp name instead of vehicle answers', () => {
    const result = normalizeCollectorInput({
      source: 'lucki',
      channel: 'whatsapp',
      contact_name: 'Luis Maquin',
      profile: { name: 'Luis Maquin' },
      phone: '+5219614387881',
      message: 'yo tengo una honda crv lo quero cambiar sera que se puede',
      chat_history_log: [
        '*Headline:* Usados desde $191/mes* · ¿Cuál eliges?',
        '*Source URL:* https://fb.me/5aZxvIJuU',
        'Una camioneta familiar',
        'Como toyota ho Honda',
        'yo tengo una honda crv lo quero cambiar sera que se puede',
      ].join('\n'),
      qualification_memory: 'real_name: Como Toyota Ho Honda; vehicle: Honda CR-V',
      real_name: 'Una Camioneta Familiar',
    });

    expect(result).toMatchObject({ real_name: 'Luis Maquin', vehicle_type: 'Honda CR-V' });
  });

  it.each(['Para Aprobar', 'Precio', 'Nose Depende Cuánto Pidan'])('rejects Lucki qualification text as a WhatsApp name: %s', (value) => {
    expect(normalizeCollectorInput({
      source: 'lucki',
      channel: 'whatsapp',
      contact_name: value,
      real_name: value,
      message: value,
      chat_history_log: value,
      phone: '+15402569357',
    }).real_name).toBe('');
    expect(normalizeRealName(value)).toBe('');
  });

  it('uses the configured WhatsApp profile name verbatim when transcript candidates cannot be trusted', () => {
    expect(normalizeCollectorInput({
      channel: 'whatsapp',
      real_name: 'Buscando Honda Civic',
      contact_name: 'Buscando Honda Civic',
      profile: { name: 'wpp_handle313' },
      message: 'Buscando Honda Civic',
      chat_history_log: '__NAME_PROMPT__\nBuscando Honda Civic',
      invalid_real_names: ['buscando honda civic'],
    }).real_name).toBe('wpp_handle313');
    expect(normalizeCollectorInput({
      channel: 'whatsapp',
      real_name: 'Exacto',
      contact_name: 'Exacto',
      profile: { name: 'Exacto' },
      message: 'Exacto',
      invalid_real_names: ['exacto'],
    }).real_name).toBe('');
  });

  it('does not mine a WhatsApp name from chat unless the bot asked for it first', () => {
    expect(normalizeCollectorInput({
      channel: 'whatsapp',
      profile: { name: 'wa_handle_312' },
      message: 'Me llamo Juan Perez',
      chat_history_log: 'Me llamo Juan Perez',
    }).real_name).toBe('wa_handle_312');
  });

  it('keeps the name before extra buying details after the bot name prompt', () => {
    expect(normalizeCollectorInput({
      channel: 'whatsapp',
      profile: { name: 'wa_handle_312' },
      message: 'Juan Inzunza busco una Honda Civic',
      chat_history_log: '__NAME_PROMPT__\nJuan Inzunza busco una Honda Civic',
    }).real_name).toBe('Juan Inzunza');
  });

  it('rejects a learned phrase as a WhatsApp name while retaining the profile fallback', () => {
    expect(normalizeCollectorInput({
      channel: 'whatsapp',
      real_name: 'Ahorita Estoy Trabajando',
      contact_name: 'Ahorita Estoy Trabajando',
      profile: { name: 'libansandoval313' },
      message: 'ahorita estoy trabajando',
      chat_history_log: '__NAME_PROMPT__\nahorita estoy trabajando',
      invalid_real_names: ['ahorita estoy trabajando'],
    }).real_name).toBe('libansandoval313');
  });

  it.each([
    ['Exacto', 'Exacto'],
    ['Stop', 'Stop'],
    ['Licencia y Social', 'Licencia y social'],
    ['Licencia y Tax Id', 'Licencia y Tax Id'],
    ['Estaré Pendiente', 'Estaré Pendiente'],
    ['Pero Madame Fotos', 'Pero Madame Fotos'],
  ])('rejects qualification text as a WhatsApp name: %s', (value, expectedInvalidValue) => {
    expect(normalizeCollectorInput({
      source: 'lucki',
      channel: 'whatsapp',
      contact_name: value,
      real_name: value,
      message: value,
      chat_history_log: value,
      phone: '+13013059391',
    }).real_name).toBe('');
    expect(normalizeRealName(expectedInvalidValue)).toBe('');
  });

  it('strips the conversational Abla prefix from a WhatsApp name', () => {
    expect(normalizeCollectorInput({
      source: 'country',
      channel: 'whatsapp',
      contact_name: 'Abla Jose Angel',
      message: 'Abla Jose Angel',
      chat_history_log: 'Troca\nAbla Jose Angel',
      phone: '+15714665383',
    }).real_name).toBe('Jose Angel');
  });

  it('does not treat a vehicle sentence as a WhatsApp name', () => {
    const result = normalizeCollectorInput({
      source: 'lucki',
      channel: 'whatsapp',
      contact_name: 'Es Un Subaru',
      message: 'Es un Subaru',
      chat_history_log: 'BUSCO UN SEDAN\nEs un Subaru',
      phone: '+18188446986',
    });

    expect(result).toMatchObject({ real_name: '', vehicle_type: 'Subaru' });
  });

  it('removes bot filler from the Mazda vehicle label while preserving the year', () => {
    const result = normalizeCollectorInput({
      source: 'lucki',
      channel: 'whatsapp',
      contact_name: 'Licencia y Social',
      real_name: 'Migue',
      vehicle_type: 'Mazda ¡Claro 2018',
      message: 'Miguel',
      chat_history_log: 'BUSCO UNA SUV\nUna año 2018 a 2020\nLicencia y social\n__NAME_PROMPT__\nMiguel',
      phone: '+14072363806',
    });

    expect(result).toMatchObject({ real_name: 'Miguel', vehicle_type: 'SUV 2018', vehicle_year: 2018 });
  });

  it('keeps the Mazda numeric model without trailing conversational wording', () => {
    const result = normalizeCollectorInput({
      source: 'lucki',
      channel: 'messenger',
      contact_name: 'Disculpe son un dealer',
      message: 'Mazda 300 estaria bien que cuante con Android auto nada mas',
      chat_history_log: 'Mazda 300 estaria bien que cuante con Android auto nada mas',
      phone: '+14433192084',
    });

    expect(result).toMatchObject({ real_name: '', vehicle_type: 'Mazda 300' });
  });

  it('does not treat Estoy as a Stafford WhatsApp name', () => {
    expect(normalizeCollectorInput({
      source: 'stafford',
      channel: 'whatsapp',
      contact_name: 'Estoy',
      message: 'Estoy',
      chat_history_log: 'Estoy',
      phone: '+1571673468',
    }).real_name).toBe('');
  });

  it('prefers the later Stafford WhatsApp name over a conversational profile label', () => {
    const result = normalizeCollectorInput({
      source: 'stafford',
      channel: 'whatsapp',
      contact_name: 'Estoy',
      message: 'Me puedes marcar con un asesor directo',
      chat_history_log: ['Estoy trabajando luego chat', '¿Cómo te llamas?', 'Alfredo Linares Pérez', 'Honda Civic 2013'].join('\n'),
      phone: '+15716734684',
    });

    expect(result).toMatchObject({ real_name: 'Alfredo Linares Pérez', vehicle_type: 'Honda Civic 2013' });
  });

  it('normalizes accented Spanish sedan wording during reconciliation', () => {
    expect(normalizeCollectorInput({
      source: 'fredericksburg-2',
      channel: 'messenger',
      message: 'Necesito un sedán de bajo precio',
      chat_history_log: 'Necesito un sedán de bajo precio',
      phone: '+15405607865',
    }).vehicle_type).toBe('Sedan');
  });

  it('recovers the phonetic Durango transcription used by GHL', () => {
    expect(normalizeCollectorInput({
      source: 'action-cars',
      channel: 'messenger',
      message: 'Dodge darango',
      chat_history_log: 'Dodge darango',
      phone: '+15405607865',
    }).vehicle_type).toBe('Dodge Durango');
  });

  it('does not promote a conversational reply into the lead name', () => {
    expect(normalizeRealName('Como así')).toBe('');
    const result = normalizeCollectorInput({
      source: 'arlington',
      channel: 'messenger',
      message: 'Como así ?',
      chat_history_log: [
        'QUIERO FINANCIAR UN VEHICULO!',
        'Tienen Infiniti q60',
        'Un Infiniti q50',
        '2405215639',
        'Para los sedanes requerimos entre $1000 y $1500 de enganche.',
        'Como así ?',
      ].join('\n'),
      phone: '+12405215639',
    });

    expect(result.real_name).toBe('');
    expect(result.vehicle_type).toMatch(/^Infiniti q50$/i);
    expect(result.phone).toBe('+12405215639');
  });

  it('uses a name answered after the Instagram name prompt, not the profile label', () => {
    const result = normalizeCollectorInput({
      source: 'arlington',
      channel: 'instagram',
      contact_name: 'Como Así',
      message: 'Como así ?',
      chat_history_log: '¿Cuál es tu nombre completo?\nDaniel Reyes\nTienen Infiniti Q50\nComo así ?',
    });

    expect(result.real_name).toBe('Daniel Reyes');
  });

  it('keeps the Messenger profile when the customer answers a vehicle question with "I am retired"', () => {
    const result = normalizeCollectorInput({
      channel: 'messenger',
      contact_name: 'DeJuan Hodgins Sr.',
      profile: { name: 'DeJuan Hodgins Sr.' },
      message: 'I am retired',
      chat_history_log: 'What vehicle are you looking for?\nI am retired',
    });

    expect(result.real_name).toBe('DeJuan Hodgins Sr.');
  });

  it('only replaces the Messenger profile with a name given after the bot asks for it', () => {
    const profile = normalizeCollectorInput({
      channel: 'messenger',
      contact_name: 'DeJuan Hodgins Sr.',
      message: 'I am retired',
      chat_history_log: 'What is your full name?\nI am retired',
    });
    const declared = normalizeCollectorInput({
      channel: 'messenger',
      contact_name: 'DeJuan Hodgins Sr.',
      message: 'My name is David Francisco Gomez',
      chat_history_log: 'What is your full name?\nMy name is David Francisco Gomez',
    });

    expect(profile.real_name).toBe('DeJuan Hodgins Sr.');
    expect(declared.real_name).toBe('David Francisco Gomez');
  });

  it('rejects an emoji-only Instagram profile so the lead uses the no-name fallback', () => {
    expect(normalizeCollectorInput({
      channel: 'instagram',
      contact_name: '🤷🏻‍♂️',
      message: 'I want an SUV',
    }).real_name).toBe('');
  });

  it('does not turn an English location reply such as In PA into a name', () => {
    expect(normalizeCollectorInput({
      channel: 'messenger',
      message: 'In PA',
      chat_history_log: 'What state are you in?\nIn PA',
    }).real_name).toBe('');
    expect(normalizeRealName('In PA')).toBe('');
    expect(normalizeRealName('For Sure')).toBe('');
  });

  it('does not reuse a conversational Messenger label when no native profile name is present', () => {
    expect(normalizeCollectorInput({
      channel: 'messenger',
      real_name: 'In Messenger',
      message: 'Quiere hablar con un asesor',
      chat_history_log: 'Quiere hablar con un asesor',
    }).real_name).toBe('');
  });

  it.each([
    ['What vehicles are eligible?\nAnything you got\n814 603 0494', 'en'],
    ['No sé qué carro quiero\n814 603 0494', 'es'],
    ['I am not sure what vehicle I want\n814 603 0494', 'en'],
    ['No tengo preferencia de vehículo\n814 603 0494', 'es'],
  ])('defaults an indecisive %s conversation to Sedan', (transcript, language) => {
    const result = normalizeCollectorInput({
      source: 'action-cars',
      channel: 'messenger',
      real_name: 'Indecisive Buyer',
      message: transcript.split('\n').at(-1) ?? '',
      chat_history_log: transcript,
    });

    expect(result).toMatchObject({
      phone: '+18146030494',
      vehicle_type: 'Sedan',
      vehicle_category: 'sedan',
      qualification_complete: true,
      missing_qualification: [],
      qualification_progress: { language },
    });
  });

  it('keeps an explicit vehicle ahead of a later indecision phrase', () => {
    const result = normalizeCollectorInput({
      source: 'action-cars',
      channel: 'messenger',
      real_name: 'Vehicle Buyer',
      message: 'I am not sure anymore',
      chat_history_log: 'Toyota Tacoma\nI am not sure anymore\n814 603 0494',
    });

    expect(result.vehicle_type).toBe('Toyota Tacoma');
  });

  it('keeps the requested Tacoma when the transcript says category first and brand later', () => {
    const result = normalizeCollectorInput({
      source: 'fredericksburg',
      channel: 'messenger',
      phone: '+13366570896',
      message: 'Quizás 1500',
      chat_history_log: [
        'Camioneta Tacoma, 4 x 4',
        'No me puedes mostrar algunos modelos de Toyota por favor',
        'No tengo prueba de ingresos, pero tengo el pasaporte nada más',
        '__DOWN_PROMPT__',
        'Quizás 1500',
      ].join('\n'),
    });

    expect(result).toMatchObject({
      vehicle_type: 'Toyota Tacoma',
      phone: '+13366570896',
      identification: 'yes',
      documents: expect.stringContaining('proof of income: no'),
      down_payment: '1500',
    });
  });

  it('keeps Tacoma instead of reducing "troquita Tacoma" to truck', () => {
    expect(normalizeCollectorInput({
      source: 'arlington',
      channel: 'messenger',
      phone: '+19319223125',
      message: 'Necesito una troquita tacoma tendrán de esas',
      chat_history_log: 'Necesito una troquita tacoma tendrán de esas',
    }).vehicle_type).toBe('Tacoma');
  });

  it('uses the workflow down-payment prompt context for an uncertain amount answer', () => {
    expect(normalizeCollectorInput({
      source: 'fredericksburg',
      channel: 'messenger',
      message: 'Quizás 1500',
      chat_history_log: '__DOWN_PROMPT__\nQuizás 1500',
    }).down_payment).toBe('1500');
  });

  it('normalizes Katherine Amaya\'s Spanish truck and down-payment answer', () => {
    const result = normalizeCollectorInput({
      source: 'koons-fredericksburg',
      channel: 'messenger',
      real_name: 'Katherine Amaya',
      phone: '5712417295',
      message: 'Estoy buscando una troca tengo $1500 de daw',
      chat_history_log: 'Estoy buscando una troca tengo $1500 de daw\n5712417295',
    });

    expect(result).toMatchObject({
      real_name: 'Katherine Amaya',
      phone: '+15712417295',
      vehicle_type: 'truck',
      down_payment: '1500',
    });
  });

  it.each([
    ['I am looking for a sedan this month.', 'en'],
    ['Quiero un sedán este mes.', 'es'],
    ['SUV', 'es'],
  ])('detects the conversation language without using a vehicle label alone: %s', (message, expected) => {
    expect(detectLeadLanguage(message)).toBe(expected);
  });

  it('recognizes a clearly English qualification conversation instead of defaulting to Spanish', () => {
    expect(detectLeadLanguage('I need more information. What documents do you need? I have proof of income.')).toBe('en');
  });

  it.each([
    ['I want a car. I have a bank account and proof of income. What do I need?', 'Quiero una camioneta\nTengo cuenta bancaria\nVoy a pagar en cash', 'es'],
    ['Quiero una camioneta. Tengo cuenta bancaria y prueba de ingresos. Quiero comprar hoy.', 'I want a truck\nI have a bank account\nCash', 'en'],
  ] as const)('uses the recent buyer language after a conversation changes language', (history, recent, language) => {
    const transcript = `${history}\n${recent}`;
    const result = normalizeCollectorInput({ message: recent.split('\n').at(-1), vehicle_transcript: transcript, chat_history_log: transcript, down_payment: 'cash' });
    expect(result.qualification_progress.language).toBe(language);
    expect(result.down_payment).toBe('Pagara en cash / de contado');
    expect(buildWhatsAppMessage('Buyer', '+15550001111', { ...result, language: result.qualification_progress.language }))
      .toContain(language === 'es' ? 'Pagara en cash / de contado' : 'Pay in cash');
  });

  it('routes an explicit English language request to the English dealer', () => {
    expect(detectLeadLanguage('English please')).toBe('en');
  });

  it.each([
    ['Quiero una camioneta. Voy a pagar en cash.', 'es'],
    ['Estoy buscando un carro y pagaré de contado.', 'es'],
    ['I want a truck. I will pay in cash.', 'en'],
    ['I want a truck. Voy a pagar de contado.', 'en'],
  ] as const)('keeps the buyer language when the payment is cash: %s', (transcript, language) => {
    const result = normalizeCollectorInput({
      message: transcript.split('. ').at(-1) ?? transcript,
      chat_history_log: transcript,
      vehicle_transcript: transcript,
    });
    expect(result.qualification_progress.language).toBe(language);
    expect(result.down_payment).toBe('Pagara en cash / de contado');
  });

  it('preserves a valid native GHL contact phone when the latest message is separate', () => {
    expect(normalizeCollectorInput({ phone: '(240) 681-5028', message: 'Ok' }).phone).toBe('+12406815028');
  });

  it('normalizes Marcus Snell\'s Action Messenger midsize answer as a qualified vehicle', () => {
    const transcript = [
      'Do you guys work with all credit or programs?',
      'Do you offer financing options?',
      'Midsize',
      '240-266-6377',
    ].join('\n');
    const result = normalizeCollectorInput({
      source: 'action-cars',
      channel: 'messenger',
      real_name: 'Marcus Snell',
      phone: '(240) 266-6377',
      message: '240-266-6377',
      chat_history_log: transcript,
    });

    expect(result).toMatchObject({
      real_name: 'Marcus Snell',
      phone: '+12402666377',
      vehicle_type: 'midsize',
      vehicle_category: 'sedan',
      qualification_complete: true,
      dealeradmin_send_now: true,
      missing_qualification: [],
    });
    expect(result.qualification_memory).toContain('vehicle: midsize');
  });

  it('keeps Toi/Moisés Stafford WhatsApp qualification memory across the inbound transcript', () => {
    const transcript = [
      'Quiero financiar un auto!',
      '__NAME_PROMPT__',
      'Moisés',
      'Buenos días. Quería ver los modelos que tiene Andas Yvis SI, si me puedo montar por favor, algunas fotos para lograr verlos.',
      '1500',
      'Esta semana',
    ].join('\n');
    const result = normalizeCollectorInput({
      source: 'stafford',
      channel: 'whatsapp',
      contact_name: 'Toi',
      phone: '+15715550123',
      message: 'Esta semana',
      chat_history_log: transcript,
      qualification_memory: 'real_name: Moisés; vehicle: Quiere hablar con un asesor; down payment: 1500',
    });

    expect(result).toMatchObject({
      real_name: 'Moisés',
      phone: '+15715550123',
      vehicle_type: 'Honda Civic',
      vehicle_category: 'sedan',
      down_payment: '1500',
      qualification_complete: true,
      dealeradmin_send_now: true,
      missing_qualification: [],
    });
    expect(result.qualification_memory).toContain('vehicle: Honda Civic');
  });

  it('classifies a four-door sports-car answer as a sedan instead of preserving the advisor marker', () => {
    const transcript = [
      'You have any used vehicle',
      'Four-door sports car',
      '7174193529',
      'looking for something in 16 and under',
      '2016',
      'Yes 1000',
      'browsing for right now, but very soon',
      'Maybe',
      'I like to see some pictures of cars',
      'Yes I do i’m 61',
    ].join('\n');
    const result = normalizeCollectorInput({
      source: 'action-cars',
      channel: 'messenger',
      real_name: 'Robert Schmidt',
      phone: '+17174193529',
      vehicle_type: 'Quiere hablar con un asesor',
      down_payment: '1000',
      qualification_memory: 'real_name: Robert Schmidt; vehicle: Quiere hablar con un asesor; down payment: 1000',
      message: 'Yes I do i’m 61',
      chat_history_log: transcript,
    });

    expect(result).toMatchObject({ vehicle_type: 'Sedan 2016', vehicle_category: 'sedan', vehicle_year: 2016 });
    expect(result.missing_qualification).not.toContain('vehicle_type');
    expect(result.qualification_memory).toContain('vehicle: Sedan');
  });

  it('normalizes Manuel Stafford\'s misspelled Camionetq answer as a truck', () => {
    const transcript = [
      '*Headline:* Financiamiento interno! Source URL: x Quiero financiar un auto!',
      'Si',
      '__NAME_PROMPT__',
      'Manuel',
      'Camionetq',
      'E financiado en otro lugar',
      'Si mandame models porfavor',
      'Solo mandame models el enhance ntpes',
      '2000',
      'Este mes',
      'Solo mandame modelosnporfavor',
    ].join('\n');

    expect(normalizeCollectorInput({
      source: 'stafford',
      channel: 'whatsapp',
      contact_name: 'Manuel Rivera',
      phone: '+12406882096',
      message: transcript,
      chat_history_log: transcript,
    })).toMatchObject({
      real_name: 'Manuel',
      phone: '+12406882096',
      vehicle_type: 'truck',
      vehicle_category: 'truck',
      down_payment: '2000',
      required_down_payment: 3000,
      down_payment_amount: 2000,
      down_payment_sufficient: false,
      qualification_step: 'complete',
    });
  });

  it('repairs Danilo Rivera\'s stale Ford F--150 snapshot and recognizes the $3,000 truck minimum', () => {
    const transcript = [
      'informacion',
      'Ford f150 fx4',
      '571 379 6440',
      '3k',
      'Pero no kiero algo caro',
      'Estoy mirando aver si me interasa algo',
      'Si tienes algo que me interese si',
      'Si pero primero kiero ver los carros aver cual me interesa',
      'Muestrame las fotos',
      'Si porfavor',
      'Ok',
      'Manda las fotos',
    ].join('\n');
    const result = normalizeCollectorInput({
      source: 'fredericksburg-2',
      channel: 'messenger',
      real_name: 'Danilo Rivera',
      phone: '+15713796440',
      vehicle_type: 'Ford F--150',
      down_payment: '3000',
      qualification_memory: 'real_name: Danilo Rivera; vehicle: Ford F--150; down payment: 3000',
      message: transcript,
      chat_history_log: transcript,
    });

    expect(result).toMatchObject({
      real_name: 'Danilo Rivera',
      phone: '+15713796440',
      vehicle_type: 'Ford F-150',
      vehicle_category: 'truck',
      required_down_payment: 3000,
      down_payment_amount: 3000,
      down_payment_sufficient: true,
      missing_qualification: [],
      qualification_complete: true,
    });
  });

  it('does not persist HighLevel\'s technical Location label as a buyer name', () => {
    const result = normalizeCollectorInput({
      source: 'action-cars',
      channel: 'messenger',
      real_name: 'Location',
      phone: '+14438593407',
      message: 'Primeor\nTahoe\n1000 down',
      chat_history_log: 'Primeor\nTahoe\n1000 down',
    });

    expect(result.real_name).toBe('');
    expect(normalizeRealName('Location')).toBe('');
  });

  it.each(['Más Información', 'Mas informacion', 'More information', 'Más info', 'Details'])('rejects a campaign information label as a buyer name: %s', (label) => {
      expect(normalizeRealName(label)).toBe('');
      expect(normalizeCollectorInput({ channel: 'messenger', real_name: label, message: 'SUV' }).real_name).toBe('');
      expect(profileDisplayNameFromInput({ channel: 'messenger', contact_name: label })).toBe('');
    });

  it('rejects a WhatsApp campaign interest label as a buyer name', () => {
    expect(normalizeRealName('Me Interrwa Lo del')).toBe('');
    expect(profileDisplayNameFromInput({ channel: 'whatsapp', contact_name: 'Me Interrwa Lo del' })).toBe('');
  });

  it('rejects a Messenger vehicle question as a profile name', () => {
    expect(profileDisplayNameFromInput({ channel: 'messenger', contact_name: 'Tienen Ford King Ranch' })).toBe('');
  });

  it('keeps the declared WhatsApp name and normalizes a noisy Silverado plus dollar down answer', () => {
    const result = normalizeCollectorInput({
      source: 'stafford',
      channel: 'whatsapp',
      real_name: 'Manda',
      phone: '+12404427364',
      message: 'Mi troca. No. Bale. Nada',
      chat_history_log: '¡Hola! Quiero más información\nManda. Una. Ubicasion\n__NAME_PROMPT__\nBenigno\nNo Agara. Ban. Por. Una. Silverado q. Qro. 2020\nMándame. Foto. De. Las. Troca. Y. En. Cuánto. Sale. Afinaciada\nY. No. Me. Agara. Mi. Ban\nYo. Cuento. Con. Mi. Ban. Y. 2000dolare\nMi troca. No. Bale. Nada',
    });

    expect(result).toMatchObject({
      real_name: 'Benigno',
      vehicle_type: 'Silverado 2020',
      down_payment: '2000 + trade-in',
      qualification_step: 'complete',
    });
  });

  it('accepts a van trade-in with a cash down amount even when the buyer writes it conversationally', () => {
    expect(normalizeCollectorInput({
      source: 'stafford',
      channel: 'whatsapp',
      message: 'Quiero cambiar mi van y poner 2000 de down',
      chat_history_log: '__NAME_PROMPT__\nBenigno\nQuiero cambiar mi van y poner 2000 de down',
    })).toMatchObject({
      real_name: 'Benigno',
      vehicle_type: 'van',
      down_payment: '2000 + trade-in',
    });
  });

  it('recognizes RLX and the natural English phrase a thousand from Messenger', () => {
    expect(normalizeCollectorInput({
      source: 'action-pre-owned-cars',
      channel: 'messenger',
      real_name: 'Snott Harris',
      message: 'I can put down a thousand',
      chat_history_log: '2018 RLX\n4439903443\nI can put down a thousand',
    })).toMatchObject({
      vehicle_type: 'RLX 2018',
      down_payment: '1000',
    });
  });

  it.each([
    ['stafford', 'whatsapp', 'Sí', 'Carlos\nSUV\n1000'],
    ['fredericksburg', 'messenger', 'Yes, I financed a vehicle before', 'Toyota Tacoma\n1000'],
  ])('does not require a down payment after the vehicle is identified: %s', (source, channel, answer, history) => {
    const result = normalizeCollectorInput({
      source,
      channel,
      real_name: channel === 'messenger' ? 'QA Buyer' : '',
      phone: '+12405550123',
      message: answer,
      chat_history_log: history,
      previous_predicted_bot_question: 'Para aplicar a la promoción de $1000 de enganche, ¿anteriormente ya has financiado algún vehículo?',
    });

    expect(result).toMatchObject(source === 'stafford'
      ? { down_payment: '1000', down_payment_amount: 1000, qualification_step: 'complete' }
      : { down_payment: '', down_payment_amount: null, qualification_step: 'complete' });
  });

  it('does not add an Offlease minimum when the buyer denies previous financing', () => {
    const result = normalizeCollectorInput({
      source: 'stafford',
      channel: 'whatsapp',
      message: 'No',
      chat_history_log: 'Carlos\nTroca\n1000',
      previous_predicted_bot_question: 'Para aplicar a la promoción de $1000 de enganche, ¿anteriormente ya has financiado algún vehículo?',
    });

    expect(result).toMatchObject({
      down_payment: '1000',
      down_payment_amount: 1000,
      down_payment_sufficient: false,
      qualification_step: 'complete',
    });
    expect(result.missing_qualification).not.toContain('down_payment_minimum');
    expect(result.next_question).toBe('');
  });

  it('recovers an earlier standalone financing answer during GHL reconciliation and ignores a time range as down payment', () => {
    const result = normalizeCollectorInput({
      source: 'stafford',
      channel: 'whatsapp',
      real_name: 'Josue Acosta',
      phone: '+12404229613',
      message: [
        'Josue Acosta',
        'Tengo mil en mano ahorita',
        'Si',
        'Este mes',
        'En la tarde',
        'Entre 1:30 a 5pm',
        'Okay',
        'SUV',
      ].join('\n'),
      chat_history_log: [
        'Josue Acosta',
        'Tengo mil en mano ahorita',
        'Si',
        'Este mes',
        'En la tarde',
        'Entre 1:30 a 5pm',
        'Okay',
        'SUV',
      ].join('\n'),
      previous_predicted_bot_question: 'Para aplicar a la promoción de $1000 de enganche, ¿anteriormente ya has financiado algún vehículo?',
    });

    expect(result).toMatchObject({
      down_payment: '',
      down_payment_amount: null,
    });
    expect(result.down_payment).not.toBe('5');
  });

  it.each([
    'Sí',
    'si podria',
    'Sí, podría',
    'si puedo',
    'con este monto',
    'Con este monto y no lo identifico',
    'ese monto sí lo tengo',
    'con esa cantidad está bien',
    'Claro',
    'Yes, I could',
    'I can finance 1000',
    'Anteriormente financié un vehículo',
  ])('keeps the common qualification complete for financing-history wording: %s', (answer) => {
    const result = normalizeCollectorInput({
      source: 'fredericksburg',
      channel: 'messenger',
      real_name: 'QA Buyer',
      phone: '+12405550123',
      message: answer,
      chat_history_log: 'Toyota Tacoma\n1000',
      previous_predicted_bot_question: 'Para aplicar a la promoción de $1000 de enganche, ¿anteriormente ya has financiado algún vehículo?',
    });

    expect(result).toMatchObject({
      down_payment: '',
      qualification_step: 'complete',
    });
  });

  it.each(['No', 'No, nunca', 'Nunca he financiado', 'No tengo historial de financiamiento'])('does not let a negative financing-history answer unlock $1000: %s', (answer) => {
    const result = normalizeCollectorInput({
      source: 'stafford',
      channel: 'whatsapp',
      real_name: 'QA Buyer',
      phone: '+12405550123',
      message: answer,
      chat_history_log: 'QA Buyer\nToyota Tacoma\n1000',
      previous_predicted_bot_question: 'Para aplicar a la promoción de $1000 de enganche, ¿anteriormente ya has financiado algún vehículo?',
    });

    expect(result).toMatchObject({ previous_financing: 'no', down_payment_sufficient: false });
  });

  it('does not reuse a financing answer when the predictor is asking a different question', () => {
    const result = normalizeCollectorInput({
      source: 'fredericksburg',
      channel: 'messenger',
      real_name: 'QA Buyer',
      phone: '+12405550123',
      message: 'Sí',
      chat_history_log: 'Toyota Tacoma\n1000\nPara aplicar a la promoción de $1000 de enganche, ¿anteriormente ya has financiado algún vehículo?\nSí',
      previous_predicted_bot_question: 'Te comento que el mínimo para este vehículo es de $3000. ¿Crees que podrías conseguir más?',
    });

    expect(result).toMatchObject({ previous_financing: '', down_payment: '', down_payment_sufficient: false });
    expect(result.next_question).toBe('');
  });

  it('repeats the financing-history question when the answer is unrelated', () => {
    const question = 'Para aplicar a la promoción de $1000 de enganche, ¿anteriormente ya has financiado algún vehículo?';
    const result = normalizeCollectorInput({
      source: 'fredericksburg',
      channel: 'messenger',
      real_name: 'QA Buyer',
      phone: '+12405550123',
      message: 'Estoy en Baltimore',
      chat_history_log: 'Toyota Tacoma\n1000',
      previous_predicted_bot_question: question,
    });

    expect(result).toMatchObject({ previous_financing: '', down_payment: '', down_payment_sufficient: false, next_question: '' });
  });

  it('repeats the exact minimum question when the down-payment answer is unrelated', () => {
    const question = 'Te comento que el mínimo para este vehículo es de $3000. ¿Crees que podrías conseguir un poco más?';
    const result = normalizeCollectorInput({
      source: 'fredericksburg',
      channel: 'messenger',
      real_name: 'QA Buyer',
      phone: '+12405550123',
      message: 'Estoy en Baltimore',
      chat_history_log: 'Toyota Tacoma\n1000',
      previous_predicted_bot_question: question,
    });

    expect(result).toMatchObject({ down_payment: '', down_payment_sufficient: false, next_question: '' });
  });

  it.each(['Bomltimo', 'baltimor', 'baltmore', 'baltimroe', 'balitmore', 'baltimre', 'baltimorre', 'baltimoro', 'balitmor', 'baltimo'])('canonicalizes Easterns Baltimore spelling variant %s for the locations lookup', (message) => {
    const result = normalizeCollectorInput({
      source: 'easterns',
      channel: 'messenger',
      real_name: 'Javier Rodriguez',
      phone: '+13016134765',
      vehicle_type: 'truck',
      message,
    });

    expect(result).toMatchObject({
      customer_location: 'Baltimore',
      qualification_step: 'complete',
      qualification_complete: true,
    });
  });

  it('does not apply fuzzy Baltimore correction outside Easterns', () => {
    expect(normalizeCollectorInput({
      source: 'fredericksburg',
      channel: 'messenger',
      phone: '+13016134765',
      vehicle_type: 'truck',
      message: 'Bomltimo',
    }).customer_location).toBe('');
  });

  it('keeps Millersville outside the Baltimore fuzzy correction used by its round robin', () => {
    expect(normalizeCollectorInput({
      source: 'easterns-millersville',
      channel: 'messenger',
      phone: '+13016134765',
      vehicle_type: 'truck',
      message: 'Bomltimo',
    }).customer_location).toBe('');
  });

  it('normalizes structured image interpretation as ordinary inbound evidence', () => {
    const result = normalizeCollectorInput({
      channel: 'messenger',
      real_name: 'Aldair M Denilson',
      message: "[image interpretation]\nvehicle: Chevrolet Equinox\nvehicle_type: SUV\ndocuments: I have my driver's license; I have proof of income",
    });

    expect(result).toMatchObject({
      vehicle_type: 'Chevrolet Equinox',
      identification: 'yes',
      has_income_proof: 'yes',
    });
    expect(result.documents).toContain('proof of income: yes');
  });

  it('removes image punctuation from a vehicle label', () => {
    const result = normalizeCollectorInput({
      channel: 'messenger',
      message: '[image interpretation]\nimage description: "bmw"',
    });

    expect(result.vehicle_type).toBe('BMW');
  });

  it('does not let a later image interpretation overwrite the requested vehicle', () => {
    const result = normalizeCollectorInput({
      channel: 'messenger',
      message: '[image interpretation]\nimage description: "bmw"',
      chat_history_log: 'Dodge Durango\n[image interpretation]\nimage description: "bmw"',
    });

    expect(result.vehicle_type).toBe('Dodge Durango');
  });

  it.each([
    ['Cadillac if you have one in stock', 'Cadillac'],
    ['Raw four', 'RAV4'],
    ['Rave four', 'RAV4'],
    ['Ttoca', 'truck'],
    ['unatroca', 'truck'],
    ['dumtruck', 'truck'],
    ['Dodge darango', 'Dodge Durango'],
  ])('normalizes production vehicle wording %s as %s', (message, expected) => {
    expect(normalizeCollectorInput({
      channel: 'messenger',
      message,
      chat_history_log: message,
    }).vehicle_type).toBe(expected);
  });

  it('does not carry a stale custom-field year after a new vehicle answer', () => {
    const result = normalizeCollectorInput({
      channel: 'messenger',
      message: 'Tundra',
      chat_history_log: 'Tundra',
      vehicle_type: 'truck 2008',
    });

    expect(result.vehicle_type).toBe('Tundra');
    expect(result.vehicle_year).toBeNull();
  });

  it('routes a phone-only inbound reply to an advisor without inventing a vehicle', () => {
    const result = normalizeCollectorInput({
      channel: 'messenger',
      real_name: 'Oscar Hernández',
      message: '804 546 1032',
    });

    expect(result).toMatchObject({
      phone: '+18045461032',
      vehicle_type: ADVISOR_HANDOFF_VEHICLE,
      advisor_handoff_requested: true,
      qualification_step: 'complete',
      qualification_complete: true,
    });
    expect(result.missing_qualification).not.toContain('vehicle_type');
    expect(isAdvisorHandoffVehicle(result.vehicle_type)).toBe(true);
    expect(isQualificationComplete({
      real_name: 'Oscar Hernández',
      phone: '+18045461032',
      vehicle_type: ADVISOR_HANDOFF_VEHICLE,
      down_payment: '2000',
      purchase_timeline: 'today',
    })).toBe(false);

    const withStoredPhoneOnly = normalizeCollectorInput({
      channel: 'messenger',
      real_name: 'Oscar Hernández',
      phone: '+18045461032',
      message: '804 546 1032',
    });
    expect(withStoredPhoneOnly).toMatchObject({
      vehicle_type: ADVISOR_HANDOFF_VEHICLE,
      advisor_handoff_requested: true,
      qualification_complete: true,
    });
  });

  it('does not route a WhatsApp profile phone as if the customer typed it in chat', () => {
    const result = normalizeCollectorInput({
      channel: 'whatsapp',
      real_name: 'Oscar Hernández',
      phone: '+18045461032',
      message: 'Hola',
    });

    expect(result).toMatchObject({
      phone: '+18045461032',
      vehicle_type: ADVISOR_HANDOFF_VEHICLE,
      advisor_handoff_requested: false,
      qualification_complete: false,
    });
    expect(result.missing_qualification).toContain('vehicle_type');
  });

  it('keeps the vehicle requirement for a WhatsApp message that only contains a phone number', () => {
    const result = normalizeCollectorInput({
      channel: 'whatsapp',
      real_name: 'Oscar Hernández',
      phone: '+18045461032',
      message: '804 546 1032',
      chat_history_log: '804 546 1032',
    });

    expect(result).toMatchObject({
      phone: '+18045461032',
      vehicle_type: ADVISOR_HANDOFF_VEHICLE,
      advisor_handoff_requested: false,
      qualification_complete: false,
    });
    expect(result.missing_qualification).toContain('vehicle_type');
    expect(hasMinimumRoutingQualification(result)).toBe(false);
  });

  it('recognizes a request to arrange a call as an explicit advisor handoff', () => {
    const transcript = [
      'Puedo consultar una llamada',
      'Con gusto 👍 ¿Cuál es el mejor número para contactarte?',
      'este minumero 571 436 7467',
    ].join('\n');
    const result = normalizeCollectorInput({
      source: 'messenger',
      channel: 'messenger',
      real_name: 'Nicolas Diaz',
      phone: '+15714367467',
      message: 'este minumero 571 436 7467',
      chat_history_log: transcript,
      vehicle_type: ADVISOR_HANDOFF_VEHICLE,
    });

    expect(result).toMatchObject({
      vehicle_type: ADVISOR_HANDOFF_VEHICLE,
      advisor_handoff_requested: true,
      qualification_complete: true,
      qualification_step: 'complete',
      missing_qualification: [],
    });
    expect(hasMinimumRoutingQualification(result)).toBe(true);
  });

  it('does not turn prices and mileage in a Messenger message into a phone', () => {
    expect(normalizeCollectorInput({
      channel: 'messenger',
      real_name: 'Negussie Gebremariam',
      message: 'Nissan Altima, Honda, Hyundai with price maximum $15,000\nMileage not more than 70,000',
      chat_history_log: 'Nissan Altima, Honda, Hyundai with price maximum $15,000\nMileage not more than 70,000',
    }).phone).toBe('');
  });

  it('accepts phone evidence only from messages inside the recent window', () => {
    const referenceAt = new Date('2026-09-12T15:00:00.000Z');
    expect(extractRecentMessagePhone([
      { body: 'My number is 240-681-5028', direction: 'inbound', occurred_at: '2026-09-12T14:59:00.000Z' },
      { body: 'I am still looking for a sedan', direction: 'inbound', occurred_at: '2026-09-12T15:00:00.000Z' },
    ], referenceAt)).toBe('+12406815028');
    expect(extractRecentMessagePhone([
      { body: 'My number is 240-681-5028', direction: 'inbound', occurred_at: '2026-07-12T14:59:00.000Z' },
      { body: 'I am still looking for a sedan', direction: 'inbound', occurred_at: '2026-09-12T15:00:00.000Z' },
    ], referenceAt)).toBe('');
    expect(extractRecentMessagePhone([
      { body: 'Call us at 240-681-5028', direction: 'outbound', occurred_at: '2026-09-12T14:59:00.000Z' },
    ], referenceAt)).toBe('');
  });

  it.each([
    ['7046990761', '+17046990761'],
    ['704-699-0761', '+17046990761'],
    ['(704) 699-0761', '+17046990761'],
    ['704 699 07 61', '+17046990761'],
    ['704.699.07.61', '+17046990761'],
    ['+1 704 699 07 61', '+17046990761'],
    ['1 (704) 699-0761', '+17046990761'],
  ])('normalizes phone formatting %s from an inbound message', (body, expected) => {
    const referenceAt = new Date('2026-10-07T02:05:00.000Z');
    expect(extractRecentMessagePhone([
      { body: `Es ${body}`, direction: 'inbound', occurred_at: '2026-10-07T02:03:56.142Z' },
    ], referenceAt)).toBe(expected);
  });

  it('accepts OCR phone evidence only when the capture explicitly labels it as a phone', () => {
    const referenceAt = new Date('2026-10-06T12:00:00.000Z');
    expect(extractRecentMessagePhone([
      {
        body: 'Phone Number: (804) 216-7319',
        direction: 'inbound',
        occurred_at: '2026-10-06T11:50:00.000Z',
        is_attachment_evidence: true,
      },
    ], referenceAt)).toBe('+18042167319');
    expect(extractRecentMessagePhone([
      {
        body: 'Número de teléfono\n+1-240-841-4199',
        direction: 'inbound',
        occurred_at: '2026-10-06T11:51:00.000Z',
        is_attachment_evidence: true,
      },
    ], referenceAt)).toBe('+12408414199');
  });

  it('rejects OCR numbers that are not explicitly labeled as phone numbers', () => {
    const referenceAt = new Date('2026-10-06T12:00:00.000Z');
    expect(extractRecentMessagePhone([
      {
        body: 'Passport OCR: ELMER GIOVANI SANCHEZ PALENCIA 19501047786',
        direction: 'inbound',
        occurred_at: '2026-10-06T11:50:00.000Z',
        is_attachment_evidence: true,
      },
      {
        body: 'ID number: 804-216-7319',
        direction: 'inbound',
        occurred_at: '2026-10-06T11:51:00.000Z',
        is_attachment_evidence: true,
      },
    ], referenceAt)).toBe('');
  });

  it.each([
    ['(240) 681-5028', '+12406815028'],
    ['240.681.5028', '+12406815028'],
    ['240 681 5028', '+12406815028'],
    ['+12406815028', '+12406815028'],
    ['12406815028', '+12406815028'],
    ['2406815028', '+12406815028'],
  ])('normalizes native GHL phone format %s', (phone, expected) => {
    expect(normalizeCollectorInput({ message: 'Ok', phone }).phone).toBe(expected);
  });

  it('repairs a duplicated exchange in a grouped phone transcription', () => {
    expect(normalizeCollectorInput({ message: '301 455 455-4350' }).phone).toBe('+13014554350');
  });

  it('normalizes dollar, plain-number, and k down-payment formats', () => {
    expect(normalizeCollectorInput({ message: 'I can put 1K down' }).down_payment).toBe('1000');
    expect(normalizeCollectorInput({ message: 'down payment is $1,000' }).down_payment).toBe('1000');
    expect(normalizeCollectorInput({ message: 'I have 1000 for down' }).down_payment).toBe('1000');
    expect(normalizeCollectorInput({ message: '500$' }).down_payment).toBe('');
  });

  it.each([
    ['2 a 3 mil', '2000 - 3000'],
    ['2000 - 3000', '2000 - 3000'],
    ['2 mil a 3 mil', '2000 - 3000'],
    ['2k to 3k', '2000 - 3000'],
    ['Yo puedo dar un enganche de 2 a 3 de enganche', '2000 - 3000'],
  ])('normalizes down-payment range %s as %s', (message, expected) => {
    expect(normalizeCollectorInput({ message, chat_history_log: message }).down_payment).toBe(expected);
  });

  it('does not turn a grouped phone line into a down-payment range', () => {
    const result = normalizeCollectorInput({
      source: 'action-cars',
      channel: 'messenger',
      vehicle_type: 'Mercedes S550',
      message: 'At least 2,000',
      chat_history_log: ['Mercedes S550', '301 455 455-4350', 'At least 2,000'].join('\n'),
    });

    expect(result.down_payment).toBe('2000');
    expect(result.down_payment).not.toBe('455 - 4350');
  });

  it('keeps a vehicle year out of down payment when GHL supplies it in the vehicle field', () => {
    const result = normalizeCollectorInput({
      source: 'fredericksburg',
      channel: 'messenger',
      vehicle_type: '2018 Honda Accord',
      down_payment: '2018',
      message: 'I can put 1000 down',
      chat_history_log: 'I can put 1000 down',
    });

    expect(result.vehicle_year).toBe(2018);
    expect(result.down_payment).toBe('');
    expect(result.down_payment_amount).toBe(null);
  });

  it('normalizes Spanish thousands and amount confirmations like the Julio conversation', () => {
    const transcript = [
      'Sedan',
      '5714439392',
      '1.500 está perfecto',
      'Este mes sería ideal',
      'Si tengo licencia de conducir y cuenta en el banco',
    ].join('\n');
    const result = normalizeCollectorInput({
      source: 'fredericksburg-2',
      channel: 'messenger',
      real_name: 'Julio Suarez Eguez',
      message: transcript,
      chat_history_log: transcript,
    });

    expect(result).toMatchObject({
      phone: '+15714439392',
      vehicle_type: 'Sedan',
      down_payment: '1500',
      down_payment_amount: 1500,
      required_down_payment: 1500,
      down_payment_sufficient: true,
    });
  });

  it('captures a Spanish down payment stated as “De $3,000 sería perfecto” in the Messenger conversation', () => {
    const transcript = [
      'Que tipo de camiones tienen',
      'Que tipo de camiones tienen',
      'Employee action log created',
      '¡Sí, contamos con opciones de Troca y camiones disponibles! ¿Cuál es el mejor número de teléfono para contactarte y enviarte los detalles?',
      '540-522-7779',
      '540-522-7779',
      'De $3,000 sería perfecto',
      'Si tuvieran trocas de dump eso me interesa',
      'Y que sea Chevrolet',
      'Este mes o al mes de diciembre',
    ].join('\n');
    const result = normalizeCollectorInput({
      source: 'action-cars',
      channel: 'messenger',
      real_name: 'Federico Choc Maaz',
      phone: '+15405227779',
      vehicle_type: 'Chevrolet',
      message: 'Este mes o al mes de diciembre',
      chat_history_log: transcript,
    });

    expect(result).toMatchObject({
      real_name: 'Federico Choc Maaz',
      phone: '+15405227779',
      vehicle_type: 'Chevrolet',
      down_payment: '3000',
      down_payment_amount: 3000,
      purchase_timeline: 'este mes',
    });
  });

  it('normalizes the real Javier Accord typo and qualifies its 3000 down', () => {
    const transcript = [
      'Me gustaria financiar un auto con ustedes.',
      'Honda acoitd',
      '2409060016',
      '3 mil',
      'Esta semana',
      'Si',
    ].join('\n');
    const result = normalizeCollectorInput({
      source: 'fredericksburg-2',
      channel: 'messenger',
      real_name: 'Javier Baez Mercedes',
      message: transcript,
      chat_history_log: transcript,
    });

    expect(result).toMatchObject({
      phone: '+12409060016',
      vehicle_type: 'Honda Accord',
      vehicle_category: 'sedan',
      required_down_payment: 1500,
      down_payment: '3000',
      down_payment_amount: 3000,
      down_payment_sufficient: true,
    });
  });

  it('inherits the amount from the last down-payment question when the buyer confirms it affirmatively', () => {
    const result = normalizeCollectorInput({
      source: 'fredericksburg-2',
      channel: 'messenger',
      real_name: 'Subaniel Salinas Torres',
      phone: '+12408311746',
      vehicle_type: 'Sedan',
      message: 'Sería. Bien eso. A solo. Ke trabajo de lunes a sábado',
      chat_history_log: 'Perfecto. Para este tipo de sedanes finos requerimos un enganche mínimo de $2000. ¿Con cuánto contarías para el enganche?\nSería. Bien eso. A solo. Ke trabajo de lunes a sábado',
    });
    expect(result).toMatchObject({ down_payment: '2000', down_payment_amount: 2000, required_down_payment: 1500, down_payment_sufficient: true });
  });

  it('does not turn a confirmation for another field into a down payment', () => {
    expect(normalizeCollectorInput({
      source: 'fredericksburg-2',
      channel: 'messenger',
      message: 'Sí, tengo cuenta bancaria',
      chat_history_log: 'Para este tipo de sedanes finos requerimos un enganche mínimo de $2000. ¿Con cuánto contarías para el enganche?\nSí, tengo cuenta bancaria',
    }).down_payment).toBe('');
  });

  it('inherits the minimum when the buyer confirms they can raise an insufficient down payment', () => {
    const result = normalizeCollectorInput({
      source: 'fredericksburg',
      channel: 'messenger',
      message: 'Sí, puedo subirle',
      chat_history_log: 'Para esta troca el mínimo es $3000. ¿Crees que podrías conseguir un poco más?\nSí, puedo subirle',
    });
    expect(result.down_payment).toBe('3000');
  });

  it.each(['Con ese monto', 'Con este monto', 'Sí, con ese monto', 'Ese monto sí lo tengo', 'Con esa cantidad está bien'])('uses the predictor suggested minimum for a contextual amount confirmation: %s', (reply) => {
    const result = normalizeCollectorInput({
      source: 'fredericksburg-2',
      channel: 'messenger',
      real_name: 'QA Customer',
      phone: '+15718351684',
      vehicle_type: 'Toyota Tacoma',
      message: reply,
      chat_history_log: reply,
      previous_predicted_bot_question: 'Perfecto. Para las trocas requerimos un enganche mínimo de $3000 (o pago de contado). ¿Con cuánto contarías tú para el enganche o cómo planeas tu pago?',
    });

    expect(result).toMatchObject({
      down_payment: '3000',
      down_payment_amount: 3000,
      required_down_payment: 3000,
      down_payment_sufficient: true,
      qualification_step: 'complete',
    });
  });

  it('does not treat an amount reference as a down confirmation without a predictor question', () => {
    expect(normalizeCollectorInput({
      source: 'fredericksburg-2',
      channel: 'messenger',
      vehicle_type: 'Toyota Tacoma',
      message: 'Con ese monto',
      chat_history_log: 'Con ese monto',
    })).toMatchObject({ down_payment: '' });
  });

  it.each([
    ['Sedan', 'Tengo 1000\nSí', 1500],
    ['SUV', 'Tengo 1500\nSí sí podría', 2000],
    ['minivan', 'Tengo 1500\nSi', 2000],
    ['Tacoma', 'Tengo 2500\nSi puedo conseguir solo que me den tiempo', 3000],
  ])('preserves the buyer amount without applying a minimum gate: %s', (vehicle, transcript, minimum) => {
    const result = normalizeCollectorInput({
      source: 'fredericksburg',
      channel: 'messenger',
      phone: '+15405550123',
      vehicle_type: vehicle,
      message: transcript,
      chat_history_log: transcript,
      previous_predicted_bot_question: `Te comento que el mínimo para este vehículo es de $${minimum}. ¿Crees que podrías conseguir un poco más?`,
    });

    expect(result).toMatchObject({
      down_payment: Number(transcript.match(/Tengo (\d+)/)?.[1]) >= 1500 ? transcript.match(/Tengo (\d+)/)?.[1] : '',
      down_payment_amount: Number(transcript.match(/Tengo (\d+)/)?.[1]) >= 1500 ? Number(transcript.match(/Tengo (\d+)/)?.[1]) : null,
      required_down_payment: minimum,
      down_payment_sufficient: false,
    });
  });

  it('preserves a larger explicit down payment when the buyer confirms the suggested minimum', () => {
    const result = normalizeCollectorInput({
      source: 'fredericksburg',
      channel: 'messenger',
      phone: '+15405550123',
      vehicle_type: 'Sedan',
      message: 'Tengo 10000\nSí',
      chat_history_log: 'Tengo 10000\nSí',
    });

    expect(result).toMatchObject({
      down_payment: '10000',
      down_payment_amount: 10000,
      required_down_payment: 1500,
      down_payment_sufficient: true,
    });
  });

  it.each([
    ['Sedan', '1000', 'Sí', 1500],
    ['Sedan', '1000', 'Si si podria', 1500],
    ['SUV', '1500', 'Sí, podría', 2000],
    ['SUV', '1500', 'Sí puedo', 2000],
    ['minivan', '1000', 'Claro, puedo conseguir más', 2000],
    ['van', '1200', 'Ok, puedo subirle', 2000],
    ['Tacoma', '2500', 'Yes, I could bring more', 3000],
    ['truck', '2000', 'Yeah, I can get more', 3000],
    ['pickup', '2500', 'Bien, podría conseguir más', 3000],
    ['SUV', '1500', 'Correcto, puedo subir más', 2000],
  ])('does not apply a minimum gate to varied down-payment replies: %s / %s / %s', (vehicle, amount, reply, minimum) => {
    const transcript = `${vehicle}\nTengo ${amount}\n${reply}`;
    const result = normalizeCollectorInput({
      source: 'fredericksburg',
      channel: 'messenger',
      phone: '+15405550123',
      vehicle_type: vehicle,
      message: transcript,
      chat_history_log: transcript,
      previous_predicted_bot_question: `Te comento que el mínimo para este vehículo es de $${minimum}. ¿Crees que podrías conseguir un poco más?`,
    });

    expect(result).toMatchObject({ down_payment: Number(amount) >= 1500 ? amount : '', down_payment_sufficient: false });
  });

  it('does not promote an affirmative turn when the predictor did not ask about increasing the down payment', () => {
    const result = normalizeCollectorInput({
      source: 'fredericksburg',
      channel: 'messenger',
      phone: '+15405550123',
      vehicle_type: 'Sedan',
      message: 'Tengo 1000\nSí',
      chat_history_log: 'Tengo 1000\nSí',
    });

    expect(result).toMatchObject({ down_payment: '', down_payment_sufficient: false });
  });

  it('does not reuse an old down question after the bot moves to the timeline question', () => {
    expect(normalizeCollectorInput({
      source: 'fredericksburg',
      channel: 'messenger',
      message: 'Sí',
      chat_history_log: 'Para este vehículo requerimos un enganche mínimo de $2000. ¿Con cuánto cuentas?\nExcelente. ¿Para cuándo te gustaría comprar?',
    }).down_payment).toBe('');
  });

  it('never stores a phone-shaped value as down payment', () => {
    const result = normalizeCollectorInput({
      phone: '3019876543',
      down_payment: '3019876543',
      qualification_memory: 'down payment: 3019876543',
    });

    expect(result.down_payment).toBe('');
    expect(result.qualification_memory).not.toContain('down payment: 3019876543');
  });

  it('does not cross transcript lines and read a phone area code as down payment', () => {
    const result = normalizeCollectorInput({
      phone: '+14438626592',
      vehicle_type: 'SUV',
      chat_history_log: 'But I have down payment\n443 862-6592\nCould you do 700?',
      message: 'No I need a car like yesterday!!',
    });

    expect(result.phone).toBe('+14438626592');
    expect(result.down_payment).toBe('');
  });

  it('ignores a stale area-code-only down field but keeps an explicit down amount', () => {
    expect(normalizeCollectorInput({ phone: '+14438626592', vehicle_type: 'SUV', message: 'A small SUV', down_payment: '443' }).down_payment).toBe('');
    expect(normalizeCollectorInput({ phone: '+14438626592', message: 'I have 443 down' }).down_payment).toBe('');
  });

  it('stores the cash portion when the lead combines it with a trade-in', () => {
    expect(normalizeCollectorInput({ message: 'Dar unos 2000 y mi carro' }).down_payment).toBe('2000 + trade-in');
    expect(normalizeCollectorInput({ message: 'I can put $2500 down and my car' }).down_payment).toBe('2500 + trade-in');
    expect(normalizeCollectorInput({ message: 'My car is the trade-in', down_payment: '2500' }).down_payment).toBe('2500 + trade-in');
  });

  it('recovers Stafford WhatsApp economic-sedan wording during late reconciliation', () => {
    const transcript = [
      'Gabriel Centeno',
      'Algo económico',
      'Normal',
      '1,000 máximo',
      'Puerto Rico',
      'Si',
      'Esta semana semana me encuentro en Fayetteville NC',
      'En la tarde',
    ].join('\n');
    const result = normalizeCollectorInput({
      source: 'stafford',
      channel: 'whatsapp',
      message: transcript,
      chat_history_log: transcript,
      phone: '+19392249226',
      vehicle_type: ADVISOR_HANDOFF_VEHICLE,
    });

    expect(result.vehicle_type).toBe('Sedan');
    expect(result.phone).toBe('+19392249226');
    expect(result.down_payment).toBe('1000');
    expect(result.previous_financing).toBe('yes');
    expect(result.down_payment_sufficient).toBe(false);
  });

  it('does not interpret a trade-in vehicle year as the down payment and recognizes bank statements as income proof', () => {
    const transcript = [
      'pudo ver su inventario',
      'Sedan',
      'Por laurel',
      'En realidad quería ver si puedo hacer un trade in. Tengo un subaru wrx 2021 que aun lo sigo pagando.',
      '1000',
      'Quisiera cambiarlo este mes',
      'Tengo ITIN. Y comprobante solo mis estados de cuenta ya que trabajo de manera independiente',
    ].join('\n');
    const result = normalizeCollectorInput({ message: transcript, chat_history_log: transcript, phone: '+12272599238' });

    expect(result.vehicle_type).toBe('Sedan 2021');
    expect(result.down_payment).toBe('1000 + trade-in');
    expect(result.identification).toBe('yes');
    expect(result.has_income_proof).toBe('yes');
    expect(result.documents).toContain('proof of income: yes');
    expect(result.missing_qualification).toEqual([]);
  });

  it.each([
    ['I have bank statements', 'yes'],
    ['I have account statements', 'yes'],
    ['Tengo colillas de cheques', 'yes'],
    ['I have check stubs', 'yes'],
    ['I have proof of income', 'yes'],
    ['I have a bank account', 'yes'],
    ['Tengo cuenta bancaria', 'yes'],
  ])('treats income evidence as proof of income: %s', (message, expected) => {
    expect(normalizeCollectorInput({ message }).has_income_proof).toBe(expected);
  });

  it.each([
    'I have a bank account',
    'Yes, I have a bank account',
    'Tengo cuenta bancaria',
  ])('normalizes a natural bank-account answer into bank_account: %s', (message) => {
    expect(normalizeCollectorInput({ message }).bank_account).toBe('yes');
  });

  it('normalizes Nicole’s WhatsApp declaration and bank account from her complete transcript', () => {
    const transcript = [
      'Buenos días mi nombre se Dayanna Santander',
      'Un auto o un suv',
      'La verdad no estoy muy segura aún, pero intentemos con un auto',
      'No he financiado antes',
      'Como con $1000',
      'Si es posible esta semana o la otra',
      'Tengo mi licencia de conducir o mi pasaporte y si tengo una cuenta',
      'Si, está bien',
    ].join('\n');
    const result = normalizeCollectorInput({
      source: 'fredericksburg',
      channel: 'whatsapp',
      contact_name: 'Nicole',
      profile: { name: 'Nicole 🖤' },
      phone: '+19732770199',
      message: transcript,
      chat_history_log: transcript,
      vehicle_transcript: transcript,
    });

    expect(normalizeRealName('mi nombre se Dayanna Santander')).toBe('Dayanna Santander');
    expect(result.real_name).toBe('Dayanna Santander');
    expect(result.bank_account).toBe('yes');
    expect(result.identification).toBe('yes');
  });

  it('keeps the buying week and Spanish identification when the buyer appends a process question', () => {
    const transcript = [
      '¿Cuáles son los requisitos para calificar para $0 de inicial?',
      'Un especialista puede revisar las opciones de pago inicial según su situación; no puedo confirmar requisitos para $0 de inicial. ¿Qué tipo de vehículo busca: sedán, SUV o camioneta?',
      'La verdad he estado buscando un Dodge charger',
      '¡Excelente! Un Dodge Charger. ¿Cuál es el mejor número de teléfono para contactarlo?',
      '571 263 9578',
      'Tengo 1000 de inicial',
      'Esta semana, pero quisiera más detalles de cómo es el proceso?',
      'Tengo identificacion pero comprobante de ingresos no lo tengo a mano',
      'Disculpe, donde puedo conseguir el comprobante de ingresos?',
    ].join('\n');
    const result = normalizeCollectorInput({
      source: 'alpha', channel: 'messenger', contact_name: 'Clever Díaz',
      phone: '+15712639578', message: transcript, chat_history_log: transcript,
      qualification_memory: 'vehicle: Dodge Charger; down payment: 1000',
    });

    expect(result).toMatchObject({
      vehicle_type: 'Dodge Charger', down_payment: '1000', purchase_timeline: 'esta semana',
      identification: 'yes', has_identification: 'yes', has_income_proof: 'no',
    });
    expect(result.documents).toContain('identification: yes');
    expect(result.documents).toContain('proof of income: no');
  });

  it('replays Hector Castillo history so a reconciler can recover delayed qualification answers', () => {
    const transcript = [
      'Tengo una nisan centra, nisan pronta, perdon, y quiero una troca para uso personal.',
      'Yo estoy aqui en Virginia, Alexandria.',
      'Yo le daria los 2000.',
      'A fines del otro mes ya tengo el dinero.',
      'Cuenta de banco si tengo cheques, pero no deposito mis cheques al banco porque los cambio cash.',
      '5715818502',
    ].join('\n');

    expect(normalizeCollectorInput({
      source: 'arlington',
      channel: 'messenger',
      real_name: 'Hector Castillo',
      phone: '+15715818502',
      message: transcript,
      chat_history_log: transcript,
    })).toMatchObject({
      vehicle_type: 'truck',
      customer_location: 'Alexandria',
      down_payment: '2000',
      purchase_timeline: 'próximo mes',
      bank_account: 'yes',
      qualification_complete: true,
    });
  });

  it.each(['I have my passport', 'Tengo mi pasaporte'])('treats passport as valid identification: %s', (message) => {
    expect(normalizeCollectorInput({ message }).identification).toBe('yes');
  });

  it('normalizes Lucy Arreola’s Easterns Messenger answers, including 4x4 and passport plus SSN', () => {
    const transcript = [
      'Quiero mi Auto con Eastern STERLING!',
      'Quiero un auto 4x4 económico',
      '4433558782',
      '1000 dolares',
      'Este mes',
      'Si tengo un número de seguro social y mi crédito es de 770',
      'Pasaporte y número de seguro social',
    ].join('\n');
    const result = normalizeCollectorInput({
      source: 'easterns',
      channel: 'messenger',
      real_name: 'Lucy Arreola',
      phone: '+14433558782',
      message: transcript,
      chat_history_log: transcript,
      vehicle_transcript: transcript,
    });

    expect(result).toMatchObject({
      real_name: 'Lucy Arreola',
      phone: '+14433558782',
      vehicle_type: '4x4',
      down_payment: '1000',
      identification: 'yes',
      purchase_timeline: 'este mes',
    });
  });

  it('accepts a trade-in as the down payment even without a cash amount', () => {
    expect(normalizeCollectorInput({ real_name: 'QA Customer', phone: '+13015550123', qualification_memory: 'make: Toyota; model: RAV4; down payment: trade-in; timeline: today; documents: driver license and proof of income; bank account: yes' })).toMatchObject({
      vehicle_type: 'Toyota RAV4',
      down_payment: 'trade-in',
      qualification_complete: true,
    });
  });

  it.each([
    'Quiero cambiar mi vehículo',
    'Cambio de auto',
    'I want to change my vehicle',
  ])('normalizes vehicle-change language as trade-in: %s', (message) => {
    expect(normalizeCollectorInput({ message }).down_payment).toBe('trade-in');
  });

  it('recognizes an explicit vehicle handoff as trade-in and keeps an explicit cash down amount', () => {
    const result = normalizeCollectorInput({
      channel: 'messenger',
      real_name: 'Davila Davila',
      phone: '+12027796699',
      message: 'Quisiera ver si puedo entregar mi vehículo y poner $2000 de enganche.',
    });
    expect(result.down_payment).toBe('2000 + trade-in');
    expect(result.vehicle_type).toBe('');
    expect(result.real_name).toBe('Davila Davila');
  });

  it('recognizes a Spanish vehicle handoff in history as trade-in without using the owned car as the purchase vehicle', () => {
    const transcript = [
      'Hola, ¿tendrías un Toyota Grand Highlander híbrido?',
      'Voy a entregar un auto que tengo, un Volkswagen Jetta TSI 2014 con 77 mil millas.',
      'Está saldado.',
    ].join('\n');
    const result = normalizeCollectorInput({
      source: 'action-cars',
      channel: 'messenger',
      real_name: 'QA Buyer',
      phone: '+13019560179',
      message: 'Está saldado.',
      chat_history_log: transcript,
    });

    expect(result.down_payment).toBe('trade-in');
  });

  it('scores the full transcript so narrative Chevrolet text cannot replace an explicit Camaro request', () => {
    const transcript = [
      'Hola, variedad en chevrolet maneja, busco uno en 4 o 6 cilindros con modelo 2lt',
      'Oh un chevrolet según su anuncio manejan con estética deportiva',
      'Un suv',
      '8642651776',
      'Es mi numero',
      'Si me interesa un camaro con paquete 2lt del año no estoy tan especial puede ser 2017 en adelante',
      'Claro es lo de menos, igual me gustaria hacer la compra en efectivo',
      'lo haria en esta semana, igual puedo esperar algunos dias la cosa que me guste el auto',
    ].join('\n');
    const result = normalizeCollectorInput({ channel: 'messenger', real_name: 'Gabriel Gonzalez', message: 'Con gusto!', chat_history_log: transcript });
    expect(result.vehicle_type).toBe('Chevrolet Camaro 2LT 2017');
    expect(result.purchase_timeline).toBe('esta semana');
  });

  it('normalizes the reproduced Messenger wording "para la siguiente semana" as purchase timing', () => {
    const transcript = [
      'Holaa',
      'Un sedan un honda civic sport',
      '2407293614',
      'Me parece bien si cuento con eso',
      'Ahorita por motivo de viaje sería para la siguiente semana',
    ].join('\n');

    expect(normalizeCollectorInput({
      channel: 'messenger',
      real_name: 'Garcia JDaniel',
      chat_history_log: transcript,
      message: 'Ahorita por motivo de viaje sería para la siguiente semana',
    })).toMatchObject({
      phone: '+12407293614',
      vehicle_type: 'Honda Sedan',
      purchase_timeline: 'próxima semana',
    });
  });

  it.each([
    ['Just looking', 'exploring options'],
    ['Solo mirar por el momento', 'explorando opciones'],
  ])('preserves non-committal purchase intent from the reproduced transcript: %s', (message, expected) => {
    expect(normalizeCollectorInput({ message }).purchase_timeline).toBe(expected);
  });

  it('distinguishes a seller from a buyer using the Carlos Inzunza Arlington transcript', () => {
    const transcript = [
      'Hi Carlos! We wanted to follow up. Do you have any questions?',
      'I am selling a tacoma 2021 trd sport 4 doors 2 axles',
      'Are you looking to sell your Tacoma to Arlington Motors, or are you looking for another vehicle?',
      'selling',
      'Got it—your 2021 Tacoma. Are you looking to buy another vehicle as well, or just sell it?',
      'just sell it',
    ].join('\n');

    expect(normalizeCollectorInput({
      source: 'arlington',
      channel: 'messenger',
      real_name: 'Carlos Inzunza',
      message: 'just sell it',
      chat_history_log: transcript,
    })).toMatchObject({
      real_name: 'Carlos Inzunza',
      vehicle_type: 'Tacoma 2021',
      vehicle_intent: 'sell',
    });
  });

  it.each([
    ['arlington', 'messenger', 'I want to sell my Tacoma 2021'],
    ['carhub', 'whatsapp', 'Quiero vender mi Ford F-150'],
    ['fredericksburg', 'messenger', 'Estoy vendiendo mi Toyota Corolla'],
    ['stafford', 'whatsapp', 'I am selling my 2018 Toyota Camry'],
  ])('recognizes sale intent for any dealer source: %s / %s / %s', (source, channel, message) => {
    expect(normalizeCollectorInput({ source, channel, message }).vehicle_intent).toBe('sell');
  });

  it('does not infer selling from a bot question and follows a later explicit buyer correction', () => {
    expect(normalizeCollectorInput({
      message: [
        'Are you looking to sell your Tacoma, or are you looking for another vehicle?',
        'No, I am looking for an Explorer.',
      ].join('\n'),
    }).vehicle_intent).toBe('buy');
  });

  it('does not lose earlier qualification facts when a later poll only contains vehicle and phone', () => {
    const result = normalizeCollectorInput({
      channel: 'messenger',
      real_name: 'Alynn Campos',
      phone: '+17176989246',
      message: 'Sedan\n7176989246',
      chat_history_log: 'Sedan\n7176989246',
      qualification_memory: 'real_name: Alynn Campos; vehicle: Sedan; timeline: este mes; documents: identification: yes; proof of income: yes; bank account: yes',
    });

    expect(result).toMatchObject({
      phone: '+17176989246',
      vehicle_type: 'Sedan',
      purchase_timeline: '',
      identification: 'yes',
      has_income_proof: 'yes',
      bank_account: 'yes',
    });
    expect(result.qualification_memory).not.toContain('timeline: este mes');
    expect(result.qualification_memory).toContain('bank account: yes');
  });

  it('normalizes Hummer vehicle text and immediate timing from the reproduced inbound wording', () => {
    const result = normalizeCollectorInput({
      channel: 'messenger',
      real_name: 'Ceddrick Moody',
      message: 'What vehicles are eligible?\nHummer sut\nI could pay for it cash\nNow if possible',
    });
    expect(result.vehicle_type).toBe('Hummer sut');
    expect(result.down_payment).toBe('Pagara en cash / de contado');
    expect(result.purchase_timeline).toBe('today');
  });

  it('accepts a standalone explicit make/model reply from the reproduced Davila conversation', () => {
    expect(normalizeCollectorInput({ message: 'Una Toyota Trail Hunter' }).vehicle_type).toBe('Toyota Trail Hunter');
  });

  it('keeps the make/model from the Sarah Saints Messenger transcript', () => {
    const transcript = [
      'Quiero financiar un auto',
      'Este caro menos de 8K',
      '2014 Honda Civic EX',
      '5716946924',
    ].join('\n');

    expect(normalizeCollectorInput({ channel: 'messenger', real_name: 'Sarah Saints', chat_history_log: transcript, message: '5716946924' })).toMatchObject({
      vehicle_type: 'Honda Civic EX 2014',
      phone: '+15716946924',
    });
  });

  it('normalizes the misspelled Corolla from the Milciades Hernandez Messenger transcript', () => {
    const transcript = [
      'Me gustaria financiar un auto',
      'Corola',
      '571.513.29.79',
    ].join('\n');

    expect(normalizeCollectorInput({ channel: 'messenger', real_name: 'Milciades Hernandez', message: '571.513.29.79', chat_history_log: transcript })).toMatchObject({
      vehicle_type: 'Corolla',
      phone: '+15715132979',
    });
  });

  it.each([
    ['Corola', 'Corolla'],
    ['civc', 'Civic'],
    ['Tacma', 'Tacoma'],
    ['tacomo', 'Tacoma'],
    ['Tecoma', 'Tacoma'],
    ['Tacomas', 'Tacoma'],
    ['Tacomos', 'Tacoma'],
    ['Tacmas', 'Tacoma'],
    ['Tecomas', 'Tacoma'],
    ['suvaru sti', 'Subaru STI'],
    ['Rav 4', 'RAV4'],
    ['Rave 4', 'RAV4'],
    ['4 runner', '4Runner'],
    ['for runner', '4Runner'],
    ['for runer', '4Runner'],
    ['Hundía Padilason', 'Hyundai Palisade'],
  ])('canonicalizes a controlled model spelling variant: %s', (message, expected) => {
    expect(normalizeCollectorInput({ message }).vehicle_type).toBe(expected);
  });

  it('normalizes an English HEMI Durangos request to Dodge Durango', () => {
    const result = normalizeCollectorInput({
      source: 'koons-culpeper',
      channel: 'messenger',
      real_name: 'Ryan Claddy',
      phone: '+14342701737',
      message: 'They have that',
      chat_history_log: [
        'Do u have any hemi Durangos down there',
        '4342701737',
        'Maybe like 1k or so',
        'Need to no if it is a hemi or not',
        'Next Friday',
        'They have that',
      ].join('\n'),
    });

    expect(result).toMatchObject({
      vehicle_type: 'Dodge Durango',
      qualification_complete: true,
    });
    expect(result.vehicle_type).not.toBe(ADVISOR_HANDOFF_VEHICLE);
    expect(result.missing_qualification).not.toContain('vehicle_type');
  });

  it.each(['Quiero financiar un auto', 'Este carro menos de 8K', 'Más información', '2014'])('does not promote non-vehicle text to vehicle_type: %s', (message) => {
    expect(normalizeCollectorInput({ vehicle_type: message, message }).vehicle_type).toBe('');
  });

  it.each([
    ['Dodge Charger', 'Dodge Charger'],
    ['Dodge Challenger', 'Dodge Challenger'],
    ['Toyota Tacoma', 'Toyota Tacoma'],
    ['ban', 'van'],
    ['a family van', 'van'],
    ['a 7 passenger van', 'van'],
    ['Tendrá alguna ban con Rampla para transporte de adulto mayor', 'van'],
    ['Ando buscando algo familiar para 7 pasajeros', 'van'],
    ['camión', 'truck'],
    ['camioneta', 'truck'],
    ['Truk', 'truck'],
  ])('normalizes common dealer vehicle request: %s', (message, expected) => {
    expect(normalizeCollectorInput({ message }).vehicle_type).toBe(expected);
  });

  it('does not treat the Spanish verb phrase "van a llamar" as a vehicle', () => {
    const phrase = 'Para qué me pidieron el número si no me van a llamar';
    const result = normalizeCollectorInput({
      source: 'stafford',
      channel: 'whatsapp',
      phone: '+18043076139',
      message: phrase,
      chat_history_log: ['Tacoma', 'Tienen tacomas', '8043076139', '2000', phrase].join('\n'),
      qualification_memory: 'real_name: Adil Paredes; vehicle: Tacoma; down payment: 2000',
      vehicle_type: 'Tacoma',
      down_payment: '2000',
    });

    expect(result).toMatchObject({
      vehicle_type: 'Tacoma',
      vehicle_category: 'truck',
      required_down_payment: 3000,
      down_payment_sufficient: false,
    });
  });

  it('keeps Arlington plural troca intent and ignores the phone line as down payment', () => {
    const transcript = ['Que trocas tiene', '540-746-5136'].join('\n');
    const result = normalizeCollectorInput({
      source: 'arlington',
      channel: 'messenger',
      real_name: 'Gera Delgado',
      phone: '+15407465136',
      message: transcript,
      chat_history_log: transcript,
    });

    expect(result).toMatchObject({
      vehicle_type: 'truck',
      down_payment: '',
      qualification_complete: true,
      missing_qualification: [],
    });
  });

  it('replays Alonzo Gerber’s Arlington Messenger vehicle answer as a routable Tacoma', () => {
    const transcript = [
      'Hola',
      'Una tacomo manual de 4 puerta',
      '2402740544',
      'Con 5000',
      'Mandame la direccion para yegar ber los beiculos',
    ].join('\n');

    expect(normalizeCollectorInput({
      source: 'arlington',
      channel: 'messenger',
      real_name: 'Alonzo Gerber',
      phone: '+12402740544',
      chat_history_log: transcript,
      message: 'Mandame la direccion para yegar ber los beiculos',
      vehicle_type: 'Quiere hablar con un asesor',
    })).toMatchObject({
      real_name: 'Alonzo Gerber',
      phone: '+12402740544',
      vehicle_type: 'Tacoma',
      vehicle_category: 'truck',
      required_down_payment: 3000,
      down_payment: '5000',
      qualification_complete: true,
    });
  });

  it('replays the noisy plural Toyota Tacoma answer from Action Cars as a routable truck', () => {
    const transcript = [
      'Toyotas Tacomas. Tienen',
      'Me puedes mandar. Las fotos. Para verlas. Porfa.',
      '703 3405401',
      'Me. Puedes. Mandarme. Las fotos para Verla’s. Porfa',
    ].join('\n');

    expect(normalizeCollectorInput({
      source: 'action-cars',
      channel: 'messenger',
      real_name: 'Fredy Bautista',
      phone: '+17033405401',
      chat_history_log: transcript,
      message: 'Me. Puedes. Mandarme. Las fotos para Verla’s. Porfa',
      vehicle_type: 'Quiere hablar con un asesor',
    })).toMatchObject({
      phone: '+17033405401',
      vehicle_type: 'Toyota Tacoma',
      vehicle_category: 'truck',
    });
  });

  it('replays the exact Jaimen Cruz GHL inbound transcript as a routable 4Runner lead', () => {
    const transcript = [
      'Holaa ando buscando una for runer 4x4 2010 ho 2015',
      '8046532943',
      'No se como trabajan ustedes',
    ].join('\n');

    expect(normalizeCollectorInput({
      source: 'koons-culpeper',
      channel: 'messenger',
      real_name: 'Jaimen Cruz',
      chat_history_log: transcript,
      message: 'No se como trabajan ustedes',
    })).toMatchObject({
      real_name: 'Jaimen Cruz',
      phone: '+18046532943',
      vehicle_type: '4Runner 2010',
    });
  });

  it('replays Jose Luis Salcedo Toyota Runner wording as a routable 4Runner lead', () => {
    const transcript = [
      'Buenos días, bueno quería que me diera una información para ver si tenían Toyota Runner del 2016 o 217-1819 20 alguno de esos modelos',
      '8435311632',
    ].join('\n');

    expect(normalizeCollectorInput({
      source: 'easterns-frederick',
      channel: 'messenger',
      real_name: 'Jose Luis Salcedo',
      phone: '+18435311632',
      chat_history_log: transcript,
      message: '8435311632',
    })).toMatchObject({
      real_name: 'Jose Luis Salcedo',
      phone: '+18435311632',
      vehicle_type: 'Toyota 4Runner 2016',
      vehicle_year: 2016,
    });
  });

  it('replays Rosali Saravia raw4 wording as a routable RAV4 lead', () => {
    const transcript = [
      'Estoy buscando un raw4',
      '202 5092809',
      'Es mi número de cell',
      'Hablo español',
      'En laurel, Maryland',
    ].join('\n');

    expect(normalizeCollectorInput({
      source: 'easterns-millersville',
      channel: 'messenger',
      real_name: 'Rosalí D Saravia',
      phone: '+12025092809',
      chat_history_log: transcript,
      message: '1,500',
    })).toMatchObject({
      real_name: 'Rosalí D Saravia',
      phone: '+12025092809',
      vehicle_type: 'RAV4',
      customer_location: 'Laurel',
    });
  });

  it('replays the spoken rava variant with its vehicle year', () => {
    const result = normalizeCollectorInput({
      source: 'fredericksburg-2',
      channel: 'messenger',
      real_name: 'Nati de Leon',
      phone: '+14847193424',
      message: 'Una rava de 2020',
    });

    expect(result).toMatchObject({
      real_name: 'Nati de Leon',
      phone: '+14847193424',
      vehicle_type: 'RAV4 2020',
      vehicle_year: 2020,
      qualification_complete: true,
    });
  });

  it('replays the exact Luis A Sandoval GHL inbound transcript as a routable Tacoma lead', () => {
    const transcript = [
      'Dónde queda moon?',
      'Dónde queda koon',
      'Fluke',
      'Truk',
      'Tecoma',
      'Economico',
      'No entra la llamada',
      'Llamarme por Messenger',
      'Este es mi numero 919 8797239',
      'Mil',
      'Puedes enseñarlos',
      'Vivo en carolina',
      'Estoy buscando pociones',
      'Si',
      'Tengo todos mis papeles?',
      'Ya le llamé y no entra la llamada',
    ].join('\n');

    expect(normalizeCollectorInput({
      source: 'koons-fred',
      channel: 'messenger',
      real_name: 'Dónde Queda Moon',
      chat_history_log: transcript,
      message: 'Ya le llamé y no entra la llamada',
    })).toMatchObject({
      phone: '+19198797239',
      vehicle_type: 'Tacoma',
      down_payment: '1000',
    });
  });

  it.each([
    ['1000', '1000'],
    ['2000', '2000'],
    ['3000', '3000'],
    ['3 mil', '3000'],
    ['dos mil', '2000'],
    ['tres mil', '3000'],
    ['4 mil', '4000'],
    ['5 mil', '5000'],
    ['10 mil', '10000'],
    ['1K', '1000'],
    ['2K', '2000'],
    ['3K', '3000'],
    ['4K', '4000'],
    ['five thousand', '5000'],
    ['siete mil', '7000'],
    ['six thousand', '6000'],
  ])('normalizes the down payment wording %s', (message, expected) => {
    expect(normalizeCollectorInput({ message: `Tengo ${message} para el enganche` }).down_payment).toBe(expected);
  });

  it('keeps the full "Tengo 2 mil" amount when the transcript also contains a phone', () => {
    const result = normalizeCollectorInput({
      source: 'fredericksburg',
      channel: 'messenger',
      real_name: 'Rafael Araque',
      phone: '+18644842725',
      message: 'Yes sir.',
      chat_history_log: [
        'Quiero Financiar!',
        'Suv',
        '8644842725 tex',
        'Tengo 2 mil',
        'Westa semana',
        'Yes sir.',
      ].join('\n'),
    });
    expect(result).toMatchObject({
      vehicle_type: 'SUV',
      down_payment: '2000',
      down_payment_amount: 2000,
      required_down_payment: 2000,
      down_payment_sufficient: true,
    });
  });

  it('keeps the latest down amount when a buyer first gives a lower amount', () => {
    const result = normalizeCollectorInput({
      source: 'fredericksburg-2',
      channel: 'messenger',
      real_name: 'Angel Fuentes',
      message: 'Esta bien. Gracias',
      chat_history_log: [
        'Buenas tardes. K requisitos pides para fonanciar una troca?',
        'Solo cuento con $1700 ahora',
        'Lo Maximo k puedo aseguran son $2000',
        'Esta bien. Gracias',
      ].join('\n'),
    });
    expect(result).toMatchObject({
      vehicle_type: 'truck',
      down_payment: '2000',
      down_payment_amount: 2000,
      required_down_payment: 3000,
      down_payment_sufficient: false,
    });
  });

  it('normalizes common Whisper Spanish phonetics from a three-row audio answer', () => {
    const result = normalizeCollectorInput({
      channel: 'whatsapp',
      message: 'Estoy interesado en tres filas de asiento, bien sea odisea o una paila o tajo.',
    });
    expect(result.vehicle_type).toBe('Odyssey o Pilot o Tahoe');
  });

  it('keeps the cash portion when vehicle-change language is combined with a payment', () => {
    expect(normalizeCollectorInput({ message: 'Quiero cambiar mi vehículo y poner $2,000' }).down_payment).toBe('2000 + trade-in');
    expect(normalizeCollectorInput({ down_payment: 'cambio mi auto + 2K' }).down_payment).toBe('2000 + trade-in');
  });

  it('combines a trade-in and cash amount when both are stored in memory', () => {
    expect(normalizeCollectorInput({ real_name: 'QA Customer', phone: '+13015550123', qualification_memory: 'make: Honda; model: Civic; down payment: trade-in + 2K; timeline: today; documents: ID and proof of income; bank account: yes' })).toMatchObject({
      vehicle_type: 'Honda Civic',
      down_payment: '2000 + trade-in',
      qualification_complete: true,
    });
  });

  it.each([
    ['today', 'today'],
    ['this week', 'this week'],
    ['this month', 'this month'],
    ['in 2 weeks', 'in 2 weeks'],
    ['en dos semanas', 'en dos semanas'],
    ['in a month', 'in a month'],
    ['next month', 'next month'],
  ])('preserves purchase timeline variant %s', (answer, expected) => {
    expect(normalizeCollectorInput({ message: answer }).purchase_timeline).toBe(expected);
  });

  it('uses the later buying window after a negative right-now answer', () => {
    const transcript = '540 603-8748 after 3:30\nNothing right now\nThis month if I can\nYes i have a driver license like a paystub';
    expect(normalizeCollectorInput({ channel: 'messenger', contact_name: 'Peggy Dunivan', message: transcript }).purchase_timeline).toBe('this month');
    expect(normalizeCollectorInput({ message: 'Nothing right now' }).purchase_timeline).toBe('');
    expect(normalizeCollectorInput({ message: 'Not right now. Next month.' }).purchase_timeline).toBe('next month');
  });

  it('keeps Jeckson’s WhatsApp vehicle options, down payment and Saturday answer', () => {
    const transcript = [
      'Jeckson', 'Suv', 'Busco un acura', 'O toyota camry', 'Los  1500',
      'Sábado', 'Si', 'Me depositan', 'Por texto por favor',
      'Por lo que me encuentro en el trabajo', 'Si podrán mandarme catálogo de los carros',
      'Camry y acura',
    ].join('\n');
    const result = normalizeCollectorInput({ source: 'arlington', channel: 'whatsapp', phone: '+17037058270', message: transcript, chat_history_log: transcript });
    expect(result.vehicle_type).toMatch(/SUV/i);
    expect(result.vehicle_type).toMatch(/Toyota Camry/i);
    expect(result.vehicle_type).toMatch(/Acura/i);
    expect(result.vehicle_type.match(/Camry/gi)).toHaveLength(1);
    expect(result.down_payment).toBe('1500');
    expect(result.purchase_timeline).toBe('sábado');
  });

  it('recognizes Cruz’s requested trukas dually as a truck', () => {
    const transcript = ['Que trukas dually tiene?', 'Si', 'Y ne puede mandar la informacion ppr aqui', '8044500766', 'De $4000 a $5000 talvez mas'].join('\n');
    const result = normalizeCollectorInput({ source: 'arlington', channel: 'messenger', contact_name: 'Cruz Juan Diego Martinez', phone: '+18044500766', message: transcript, chat_history_log: transcript });
    expect(result.vehicle_type).toMatch(/^truck$/i);
    expect(result.down_payment).toBe('4000 - 5000');
  });

  it.each(['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'])('preserves a Spanish calendar month as purchase timing: %s', (month) => {
    expect(normalizeCollectorInput({ message: `para ${month}` }).purchase_timeline).toBe(month);
  });

  it.each(['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'])('preserves an English calendar month as purchase timing: %s', (month) => {
    expect(normalizeCollectorInput({ message: `in ${month}` }).purchase_timeline).toBe(month.toLowerCase());
  });

  it.each([
    ['26 de octubre', '26 de octubre'],
    ['October 26', 'october 26'],
    ['26th of October', 'october 26'],
  ])('preserves a specific calendar date as purchase timing: %s', (answer, expected) => {
    expect(normalizeCollectorInput({ message: answer }).purchase_timeline).toBe(expected);
  });

  it('does not invent documents from an empty or placeholder value', () => {
    const result = normalizeCollectorInput({ message: 'I want a Tacoma', documents: '--' });
    expect(result.documents).toBe('');
    expect(result.next_question).toBe("What's the best phone number to reach you?");
    expect(result.qualification_progress).toMatchObject({
      step: 'phone',
      predicted_bot_question: "What's the best phone number to reach you?",
      language: 'en',
    });
  });

  it.each([
    ['en', 'I am looking for a Mustang', "What's the best phone number to reach you?"],
    ['es', 'Estoy buscando un Mustang', '¿Cuál es el mejor número para contactarte?'],
  ])('predicts the next qualification step and bot question in %s', (language, message, question) => {
    const result = normalizeCollectorInput({ channel: language === 'en' ? 'whatsapp' : 'whatsapp', message });
    expect(result.qualification_progress).toMatchObject({
      step: 'phone',
      predicted_bot_question: question,
      language,
      confidence: 0.95,
      evidence: 'normalized_fields',
    });
  });

  it('predicts the down-payment step after a vehicle and phone response', () => {
    const result = normalizeCollectorInput({ channel: 'whatsapp', message: 'My name is Taylor QA\nI am looking for a Mustang\n+1 (804) 309-2531' });
    expect(result).toMatchObject({ vehicle_type: 'Mustang', phone: '+18043092531' });
    expect(result.qualification_progress).toMatchObject({
      step: 'complete',
      last_answered_field: 'phone',
      predicted_bot_question: '',
    });
  });

  it('does not keep Okey as a WhatsApp name when a later full name is declared', () => {
    const message = [
      '*Headline:* Off Lease Motors Of Stafford',
      '*Source URL:* https://fb.me/7zLyw0eht',
      '¡Hola! Quiero más información',
      'Cómo puedo ver los autos',
      'Okey',
      '__NAME_PROMPT__',
      'Melquin Morales',
      'Un camaro',
      'O un Honda',
      '1500',
      'Cualquiera solo quisiera verlos',
    ].join('\n');
    expect(normalizeCollectorInput({
      source: 'stafford',
      channel: 'whatsapp',
      phone: '+17577019069',
      message,
      chat_history_log: message,
      contact_name: 'Okey',
    }).real_name).toBe('Melquin Morales');
  });

  it('uses a Spanish predicted question for the next missing field', () => {
    const result = normalizeCollectorInput({
      channel: 'messenger',
      real_name: 'Cliente QA',
      phone: '+18043092531',
      message: 'Estoy buscando un Mustang',
    });
    expect(result.qualification_progress).toMatchObject({
      step: 'complete',
      last_answered_field: 'phone',
      predicted_bot_question: '',
      language: 'es',
    });
  });

  it('uses the common vehicle-and-phone order without an AI call', () => {
    const first = normalizeCollectorInput({
      source: 'fredericksburg',
      channel: 'messenger',
      real_name: 'Cliente Offlease',
      message: 'Busco una Toyota Corolla',
    });
    expect(first.qualification_progress).toMatchObject({ step: 'phone', predicted_bot_question: '¿Cuál es el mejor número para contactarte?' });

    const second = normalizeCollectorInput({
      source: 'fredericksburg',
      channel: 'messenger',
      real_name: 'Cliente Offlease',
      phone: '+18045550123',
      message: 'Busco una Toyota Corolla y tengo 1000 para el enganche',
    });
    expect(second).toMatchObject({ vehicle_type: 'Toyota Corolla', down_payment: '', down_payment_sufficient: false });
    expect(second.qualification_progress).toMatchObject({ step: 'complete' });
    expect(second.next_question).toBe('');
  });

  it('relates Easterns location to the location step and skips it when already mentioned', () => {
    expect(normalizeCollectorInput({ source: 'easterns', channel: 'messenger', real_name: 'QA Customer', message: 'I want an SUV' }).qualification_progress).toMatchObject({
      step: 'customer_location',
      predicted_bot_question: 'What city are you located in?',
    });
    expect(normalizeCollectorInput({ source: 'easterns', channel: 'messenger', real_name: 'QA Customer', message: 'I want an SUV in Laurel' }).qualification_progress.step).toBe('phone');
  });

  it('uses the Stafford name-first flow while treating the WhatsApp phone as known', () => {
    expect(normalizeCollectorInput({ source: 'stafford', channel: 'whatsapp', phone: '+18045550123', message: 'Carlos' }).qualification_progress).toMatchObject({
      step: 'vehicle_type',
      predicted_bot_question: '¿Qué vehículo estás buscando?',
    });
  });

  it('uses the same native WhatsApp name and phone flow for Country Club Cars', () => {
    expect(normalizeCollectorInput({ source: 'country', channel: 'whatsapp', phone: '+18045550123', contact_name: 'Carlos', message: 'Carlos' })).toMatchObject({
      real_name: 'Carlos',
      phone: '+18045550123',
      qualification_step: 'vehicle_type',
    });
  });

  it('uses the same native WhatsApp name and phone flow for Lucki Mazda', () => {
    expect(normalizeCollectorInput({ source: 'lucki', channel: 'whatsapp', phone: '+18045550123', contact_name: 'Carlos', message: 'Carlos' })).toMatchObject({
      real_name: 'Carlos',
      phone: '+18045550123',
      qualification_step: 'vehicle_type',
    });
  });

  it('uses the native WhatsApp contact name and phone flow for Alpha Motorsports', () => {
    expect(normalizeCollectorInput({ source: 'alpha', channel: 'whatsapp', phone: '+18045550123', contact_name: 'Alpha Buyer', message: 'I am looking for an SUV' })).toMatchObject({
      real_name: 'Alpha Buyer',
      phone: '+18045550123',
      qualification_step: 'complete',
    });
  });

  it('never restores rejected WhatsApp reply text as the contact name', () => {
    for (const contactName of ['Exacto', 'Excelente Señorita', 'Me Interesa Un Sedán', 'Dnd Enabled By Customer']) {
      expect(normalizeCollectorInput({
        source: 'alpha',
        channel: 'whatsapp',
        phone: '+18045550123',
        contact_name: contactName,
        message: contactName,
        chat_history_log: contactName,
        invalid_real_names: [contactName.toLowerCase()],
      }).real_name).toBe('');
    }
  });

  it('does not promote an unverified WhatsApp profile or "en mi trabajo" to real_name', () => {
    const result = normalizeCollectorInput({
      source: 'stafford',
      channel: 'whatsapp',
      contact_name: 'Sergio Echeverri 😎',
      profile: { name: 'Sergio Echeverri 😎' },
      invalid_real_names: ['sergio echeverri', 'en mi trabajo'],
      phone: '+18048745893',
      vehicle_type: 'Honda Civic o Accord 2020',
      message: [
        'Sergio, buscas un Honda Civic o Accord 2020 en adelante. ¿Lo buscas financiado?',
        'No yo ahora mismo soy en mi trabajo',
      ].join('\n'),
      chat_history_log: [
        'Sergio, buscas un Honda Civic o Accord 2020 en adelante. ¿Lo buscas financiado?',
        'No yo ahora mismo soy en mi trabajo',
      ].join('\n'),
    });

    expect(result.real_name).toBe('');
    expect(result.vehicle_type).toBe('Honda Civic o Accord 2020');
    expect(result.phone).toBe('+18048745893');
  });

  it('keeps the declared WhatsApp name when the contact label is a rejected reply', () => {
    expect(normalizeCollectorInput({
      source: 'alpha',
      channel: 'whatsapp',
      phone: '+18045550123',
      contact_name: 'Exacto',
      profile: { name: 'Exacto' },
      message: 'Mi nombre es Carlos Mendoza',
      chat_history_log: '__NAME_PROMPT__\nExacto\nMi nombre es Carlos Mendoza',
    }).real_name).toBe('Carlos Mendoza');
  });

  it('uses the native WhatsApp contact name and phone for Action Cars while retaining Messenger fallback', () => {
    expect(normalizeCollectorInput({ source: 'action-cars', channel: 'whatsapp', phone: '+18045550123', contact_name: 'Action Buyer', message: 'I am looking for an SUV' })).toMatchObject({
      real_name: 'Action Buyer',
      phone: '+18045550123',
      qualification_step: 'complete',
    });
    expect(normalizeCollectorInput({ source: 'action-cars', channel: 'messenger', phone: '', contact_name: 'Action Messenger Buyer', message: 'I am looking for an SUV' })).toMatchObject({
      real_name: 'Action Messenger Buyer',
      qualification_step: 'phone',
    });
  });

  it('keeps a declared Action Cars Spanish name ahead of the native channel fallback', () => {
    expect(normalizeCollectorInput({
      source: 'action-cars',
      channel: 'messenger',
      contact_name: 'Perfil de Messenger',
      message: 'Me llamo Juan Pérez',
      chat_history_log: '¡Perfecto! Para registrarte correctamente y brindarte una mejor atención, ¿cuál es tu nombre y apellido?\nMe llamo Juan Pérez',
    }).real_name).toBe('Juan Pérez');
    expect(normalizeCollectorInput({
      source: 'action-cars',
      channel: 'messenger',
      contact_name: 'Perfil de Messenger',
      message: 'Busco una Mazda 300',
      chat_history_log: '¡Perfecto! Para registrarte correctamente y brindarte una mejor atención, ¿cuál es tu nombre y apellido?\nBusco una Mazda 300',
    }).real_name).toBe('Perfil de Messenger');
    expect(normalizeCollectorInput({
      source: 'action-cars',
      channel: 'whatsapp',
      contact_name: 'Perfil de WhatsApp',
      message: 'Me llamo Juan Pérez',
      chat_history_log: '¡Perfecto! Para registrarte correctamente y brindarte una mejor atención, ¿cuál es tu nombre y apellido?\nMe llamo Juan Pérez',
    }).real_name).toBe('Juan Pérez');
  });

  it('keeps CarHub Stafford on the Messenger phone-required flow', () => {
    expect(normalizeCollectorInput({ source: 'carhub', channel: 'messenger', phone: '', contact_name: 'CarHub Buyer', message: 'I am looking for an SUV' })).toMatchObject({
      real_name: 'CarHub Buyer',
      phone: '',
      qualification_step: 'phone',
    });
  });

  it('uses native WhatsApp identity and phone for CarHub Stafford while retaining Messenger phone collection', () => {
    expect(normalizeCollectorInput({ source: 'carhub', channel: 'whatsapp', phone: '+13015550123', contact_name: 'CarHub Buyer', message: 'I am looking for an SUV' })).toMatchObject({
      real_name: 'Carhub Buyer',
      phone: '+13015550123',
      qualification_step: 'complete',
    });
    expect(normalizeCollectorInput({ source: 'carhub', channel: 'messenger', phone: '', contact_name: 'CarHub Messenger Buyer', message: 'I am looking for an SUV' })).toMatchObject({
      real_name: 'CarHub Messenger Buyer',
      phone: '',
      qualification_step: 'phone',
    });
  });

  it('ignores Opportunity Created metadata and prefers a declared Country Club WhatsApp name', () => {
    const result = normalizeCollectorInput({
      source: 'country-club',
      channel: 'whatsapp',
      real_name: 'Opportunity Created',
      contact_name: 'Opportunity Created',
      profile: { name: 'Opportunity Created' },
      message: 'Josue ramirez',
      chat_history_log: 'Opportunity created\nEspañol\nEn donde estan ubicados\nUna toyota hilander 2019\n__NAME_PROMPT__\nJosue ramirez',
    });

    expect(result).toMatchObject({
      real_name: 'Josue Ramirez',
      vehicle_type: 'Toyota Highlander 2019',
    });
  });

  it('uses the native Country Club WhatsApp name only when no declared name exists', () => {
    expect(normalizeCollectorInput({
      source: 'country-club',
      channel: 'whatsapp',
      contact_name: 'Josue Ramirez',
      profile: { name: 'Josue Ramirez' },
      message: 'Una Toyota Highlander 2019',
    }).real_name).toBe('Josue Ramirez');
  });

  it('does not qualify the Country Club contact when the only vehicle is one they say they own', () => {
    const transcript = [
      '*Headline:* Hasta $700 de ayuda',
      '*Source URL:* https://fb.me/7foX0L0MJ',
      '¿Cuáles son los requisitos para la promoción? tengo un Ford expedición 2008',
      'Opportunity created',
      'Si',
      'Delmi RAMOS',
    ].join('\n');
    const result = normalizeCollectorInput({
      source: 'country',
      channel: 'whatsapp',
      contact_name: 'Ivonne',
      profile: { name: 'Ivonne' },
      phone: '+14109004801',
      message: 'Delmi RAMOS',
      chat_history_log: transcript,
    });

    expect(result).toMatchObject({
      vehicle_type: ADVISOR_HANDOFF_VEHICLE,
      vehicle_intent: '',
      vehicle_year: null,
      qualification_complete: false,
      qualification_step: 'vehicle_type',
      dealeradmin_send_now: false,
    });
    expect(result.missing_qualification).toContain('vehicle_type');
    const replayed = normalizeCollectorInput({
      source: 'country',
      channel: 'whatsapp',
      contact_name: 'Ivonne',
      phone: '+14109004801',
      message: transcript,
      chat_history_log: transcript,
      vehicle_type: 'Ford Expedition 2008',
      qualification_memory: 'real_name: Ivonne; vehicle: Ford Expedition 2008',
    });
    expect(replayed.vehicle_type).toBe(ADVISOR_HANDOFF_VEHICLE);
    expect(replayed.vehicle_year).toBeNull();
    expect(replayed.qualification_memory).not.toMatch(/vehicle:\s*Ford/i);
  });

  it('still qualifies a Country Club vehicle the buyer explicitly says they are looking for', () => {
    const result = normalizeCollectorInput({
      source: 'country',
      channel: 'whatsapp',
      contact_name: 'Carlos',
      phone: '+18045550123',
      message: 'Estoy buscando un Ford Expedition 2018',
    });

    expect(result).toMatchObject({
      vehicle_type: 'Ford Expedition 2018',
      vehicle_year: 2018,
      qualification_complete: true,
      dealeradmin_send_now: true,
      vehicle_owned_without_purchase_intent: false,
    });
  });

  it('skips a WhatsApp language-selection reply before a later declared name', () => {
    expect(normalizeCollectorInput({
      source: 'country-club',
      channel: 'whatsapp',
      contact_name: 'Disponible',
      message: 'Josue ramirez',
      chat_history_log: 'Español\n¿Cuál es tu nombre?\nJosue ramirez',
    }).real_name).toBe('Josue Ramirez');
    expect(normalizeCollectorInput({ source: 'country-club', channel: 'whatsapp', message: 'Español' }).real_name).toBe('');
  });

  it('skips an online application reply and captures the later Stafford WhatsApp name', () => {
    const result = normalizeCollectorInput({
      source: 'stafford',
      channel: 'whatsapp',
      phone: '+18046834849',
      message: 'Me gustó el misebiche',
      chat_history_log: [
        '¿Cuál es tu nombre?',
        'Llene una solicitud en línea',
        '¿Me compartes tu nombre, por favor?',
        'David francisco Portillo Gómez',
      ].join('\n'),
    });

    expect(result.real_name).toBe('David Francisco Portillo Gómez');
  });

  it('does not use a greeting as the Stafford WhatsApp buyer name', () => {
    const result = normalizeCollectorInput({
      source: 'lucki',
      channel: 'whatsapp',
      real_name: 'Un Saludo',
      contact_name: 'Un Saludo',
      profile: { name: 'Carlos Torres' },
      phone: '+15716292387',
      message: 'Estoy interesado en la Mazda CX-5 modelo 2020, 1500 de down.',
    });

    expect(result.real_name).toBe('Carlos Torres');
  });

  it('does not treat an English language reply as the buyer name', () => {
    expect(normalizeRealName('I speak english')).toBe('');
    expect(normalizeCollectorInput({
      source: 'carhub',
      channel: 'whatsapp',
      contact_name: 'Brian',
      profile: { name: 'Brian' },
      message: 'Brian',
      chat_history_log: '¿Cuál es tu nombre?\nI speak english\nWhat\'s your name?\nBrian',
    }).real_name).toBe('Brian');
  });

  it('ignores Lucki Employee Action Log metadata and falls back to the native WhatsApp name', () => {
    const transcript = [
      'BUSCO UNA SUV',
      'Honda',
      'Employee action log created',
      'Si es mi.primera vez',
      'Cuanto de down payment',
      'Tiene ho da element?',
    ].join('\n');

    expect(normalizeCollectorInput({
      source: 'lucki',
      channel: 'whatsapp',
      contact_name: 'Employee Action Log Created',
      profile: { name: 'Adriana' },
      message: 'Tiene ho da element?',
      chat_history_log: transcript,
    }).real_name).toBe('Adriana');
    expect(normalizeRealName('Employee Action Log Created')).toBe('');
  });

  it('treats a standalone ITIN message as identification instead of a buyer name', () => {
    const result = normalizeCollectorInput({
      source: 'lucki',
      channel: 'whatsapp',
      contact_name: 'Employee Action Log Created',
      profile: { name: 'Adriana' },
      message: 'Itin',
      chat_history_log: 'Honda element\nItin',
    });

    expect(result).toMatchObject({ real_name: 'Adriana', identification: 'yes' });
    expect(result.documents).toContain('identification: yes');
  });

  it('uses the CarHub form name and facts without changing the normal Messenger flow', () => {
    const form = `*Headline:* El Secreto para Conseguir las MEJORES Ofertas en Autos
*Source URL:* https://fb.me/5eo7ugHfj

¡Hola! Completé el formulario y me gustaría obtener más información sobre el negocio.
Phone number: (301) 956-0179
¿Prefieres pagar de contado o financiar?: Financiamiento
¿En qué rango se encuentra tu puntaje de crédito?: 450 - 550
¿Cuánto planeas dar de enganche?: Planeo usar mi vehículo actual como (parte del) enganche
Full name: Jose Eduardo Martins Cabral
¿Cuándo planeas comprar tu próximo vehículo?: Entre 1 semana y 1 mes
¿Prefieres que te contactemos por llamada o mensaje de texto?: Mensaje de texto
¿Hay algún tipo de vehículo que te interese?: SUV`;
    expect(normalizeCollectorInput({
      source: 'carhub',
      channel: 'messenger',
      contact_name: 'Eduardoxeca',
      message: form,
      chat_history_log: form,
    })).toMatchObject({
      real_name: 'Jose Eduardo Martins Cabral',
      phone: '+13019560179',
      purchase_timeline: 'Entre 1 semana y 1 mes',
      form_context: {
        headline: 'El Secreto para Conseguir las MEJORES Ofertas en Autos',
        source_url: 'https://fb.me/5eo7ugHfj',
        phone: '+13019560179',
        financing_preference: 'Financiamiento',
        full_name: 'Jose Eduardo Martins Cabral',
        vehicle: 'SUV',
        credit_score_range: '450 - 550',
        down_payment_preference: 'Planeo usar mi vehículo actual como (parte del) enganche',
        purchase_timeline: 'Entre 1 semana y 1 mes',
        contact_preference: 'Mensaje de texto',
      },
    });
    const compactForm = form.replace(/\s+/g, ' ');
    expect(normalizeCollectorInput({
      source: 'carhub',
      channel: 'messenger',
      contact_name: 'Eduardoxeca',
      message: compactForm,
      chat_history_log: compactForm,
    }).form_context).toMatchObject({
      headline: 'El Secreto para Conseguir las MEJORES Ofertas en Autos',
      source_url: 'https://fb.me/5eo7ugHfj',
      phone: '+13019560179',
      financing_preference: 'Financiamiento',
      credit_score_range: '450 - 550',
      down_payment_preference: 'Planeo usar mi vehículo actual como (parte del) enganche',
      full_name: 'Jose Eduardo Martins Cabral',
      purchase_timeline: 'Entre 1 semana y 1 mes',
      contact_preference: 'Mensaje de texto',
      vehicle: 'SUV',
    });
    expect(normalizeCollectorInput({
      source: 'carhub',
      channel: 'messenger',
      contact_name: 'Eduardoxeca',
      message: 'I am looking for a Honda Civic',
    })).toMatchObject({ real_name: 'Eduardoxeca', vehicle_type: 'Honda Civic' });
  });

  it('keeps no-down as a known flexible-dealer answer', () => {
    expect(normalizeCollectorInput({ source: 'easterns', channel: 'messenger', real_name: 'Cliente', message: 'No tengo pago inicial' })).toMatchObject({
      down_payment: 'No down payment',
      qualification_step: 'vehicle_type',
    });
  });

  it('allows cash payment to bypass the Offlease down minimum', () => {
    const result = normalizeCollectorInput({
      source: 'fredericksburg',
      channel: 'messenger',
      real_name: 'Cliente QA',
      phone: '+15405550123',
      message: 'Busco una Tacoma y voy a pagar de contado',
    });
    expect(result).toMatchObject({
      down_payment: 'Pagara en cash / de contado',
      vehicle_category: 'truck',
      required_down_payment: 3000,
      down_payment_sufficient: true,
      qualification_step: 'complete',
      qualification_complete: true,
    });
  });

  it('preserves the vehicle description and identifies the purchase timeline', () => {
    const result = normalizeCollectorInput({ message: 'I want a Toyota RAV4 SUV this week' });
    expect(result.vehicle_type).toContain('Toyota RAV4 SUV');
    expect(result.purchase_timeline).toBe('this week');
  });

  it.each([
    ['Tiene Mustang', 'Mustang'],
    ['Estoy buscando un Mustang', 'Mustang'],
    ['I am looking for a Ford Explorer', 'Ford Explorer'],
  ])('classifies a vehicle statement as vehicle data and not a real name: %s', (message, expected) => {
    const result = normalizeCollectorInput({ message, real_name: message });
    expect(result.real_name).toBe('');
    expect(result.vehicle_type).toBe(expected);
  });

  it('ignores the Easterns advertising phrase when it arrives in vehicle_type', () => {
    expect(normalizeCollectorInput({ message: 'financiar con Easterns', vehicle_type: 'financiar con Easterns' }).vehicle_type).toBe('');
  });

  it('removes the known GHL custom-code plus AI concatenation from vehicle values', () => {
    expect(normalizeCollectorInput({ vehicle_type: 'Toyota hilanderVehicle: Toyota hilanderToyota hilander' }).vehicle_type)
      .toBe('Toyota Highlander');
  });

  it('stores document answers as structured text and proposes the next question', () => {
    const result = normalizeCollectorInput({ message: 'Yes, I have my ID' });
    expect(result.documents).toContain('identification: yes');
    expect(result.has_identification).toBe('yes');
    expect(result.next_question).toBe('What vehicle are you looking for?');
  });

  it('captures affirmative document answers before the document name', () => {
    const result = normalizeCollectorInput({
      message: "Yes, I have my driver's license and proof of income",
      down_payment: ',',
    });
    expect(result.documents).toContain('identification: yes');
    expect(result.documents).toContain('proof of income: yes');
    expect(result.down_payment).toBe('');
    expect(result.next_question).toBe('What vehicle are you looking for?');
  });

  it('preserves an explicit negative proof-of-income answer', () => {
    const result = normalizeCollectorInput({
      identification: 'yes',
      documents: 'identification: yes, proof of income: no',
    });

    expect(result.has_identification).toBe('yes');
    expect(result.has_income_proof).toBe('no');
    expect(result.documents).toContain('proof of income: no');
  });

  it('deduplicates repeated document facts before persistence', () => {
    const result = normalizeCollectorInput({
      documents: 'identification: yes; identification: yes; proof of income: yes; identification: yes',
      qualification_memory: 'vehicle: Ford; down payment: 2000; timeline: today; bank account: yes',
    });

    expect(result.documents.match(/identification: yes/g)).toHaveLength(1);
    expect(result.documents.match(/proof of income: yes/g)).toHaveLength(1);
  });

  it('keeps existing memory and does not erase valid fields with an empty reply', () => {
    const result = normalizeCollectorInput({
      message: '',
      vehicle_type: 'SUV',
      down_payment: '1500',
      qualification_memory: 'vehicle: SUV; down payment: 1500',
    });
    expect(result.vehicle_type).toBe('SUV');
    expect(result.down_payment).toBe('1500');
    expect(result.qualification_memory).toContain('vehicle: SUV');
  });

  it('uses a standalone numeric reply as the pending down payment and normalizes urgent Spanish timing', () => {
    const result = normalizeCollectorInput({
      message: '2,000',
      vehicle_type: '',
      qualification_memory: 'vehicle: Suv',
    });
    expect(result.down_payment).toBe('2000');
    expect(result.vehicle_type).toBe('SUV');

    expect(normalizeCollectorInput({ message: 'Para ya' }).purchase_timeline).toBe('hoy');
  });

  it('extracts an amount-leading voice transcription as the down payment', () => {
    const result = normalizeCollectorInput({
      source: 'easterns',
      channel: 'messenger',
      phone: '+14435317327',
      vehicle_type: 'truck',
      message: '5,000 x ahora podemos ablar de mas si me ayudan con un buen pago de mes',
      chat_history_log: '5,000 x ahora podemos ablar de mas si me ayudan con un buen pago de mes',
    });

    expect(result.down_payment).toBe('5000');
  });

  it('keeps a standalone amount when a later inbound reply also contains its timeline', () => {
    const result = normalizeCollectorInput({
      message: '2000\nesta semana',
      chat_history_log: 'busco un Mustang\n2000\nesta semana',
      real_name: 'Late Repair',
    });
    expect(result.down_payment).toBe('2000');
    expect(result.purchase_timeline).toBe('esta semana');
    expect(result.vehicle_type).toBe('Mustang');
  });

  it('does not turn a callback hour into a down payment after a valid earlier amount', () => {
    const transcript = [
      'RAV4',
      '1500',
      'Está semana',
      '¿A qué hora te queda mejor recibir la llamada?',
      '10',
      '10',
    ].join('\n');

    expect(normalizeCollectorInput({ message: transcript, chat_history_log: transcript })).toMatchObject({
      vehicle_type: 'RAV4 2010',
      down_payment: '1500',
    });
  });

  it('ignores a callback hour when reconciliation provides inbound messages only', () => {
    const transcript = ['RAV4', '1500', 'Está semana', 'Si tengo cuenta', 'Pasaporte nomas', '10', '10'].join('\n');

    expect(normalizeCollectorInput({ message: transcript, chat_history_log: transcript })).toMatchObject({
      vehicle_type: 'RAV4 2010',
      down_payment: '1500',
    });
  });

  it.each([
    ['1000', '1000'],
    ['2000', '2000'],
    ['3000', '3000'],
  ])('keeps standalone cash amount %s as down payment', (message, expected) => {
    expect(normalizeCollectorInput({ message }).down_payment).toBe(expected);
  });

  it.each(['2006', '2018', '2019', '2025', '2026'])('does not classify a standalone vehicle year as down payment: %s', (message) => {
    expect(normalizeCollectorInput({ message }).down_payment).toBe('');
  });

  it('does not classify a vehicle year range as down payment', () => {
    const result = normalizeCollectorInput({
      message: 'Que trocas tiene\n2006 - 2026',
      chat_history_log: 'Que trocas tiene\n2006 - 2026',
    });

    expect(result).toMatchObject({
      vehicle_type: 'truck 2006',
      vehicle_year: 2006,
      down_payment: '',
    });
  });

  it('separates a vehicle year from down payment when only the vehicle is mentioned', () => {
    expect(normalizeCollectorInput({ message: 'Me interesa la F150 2018' })).toMatchObject({
      vehicle_type: 'F-150 2018',
      vehicle_year: 2018,
      down_payment: '',
    });
  });

  it.each(['05', '15', '26'])('treats a standalone Stafford year reply as a vehicle year, not down payment: %s', (year) => {
    expect(normalizeCollectorInput({ message: `Civic\n${year}`, chat_history_log: `Civic\n${year}` })).toMatchObject({
      vehicle_type: `Civic ${2000 + Number(year)}`,
      vehicle_year: 2000 + Number(year),
      down_payment: '',
    });
  });

  it('does not treat a two-digit year rendered beside down as a payment', () => {
    expect(normalizeCollectorInput({ message: 'Jaime Civic, 15 de down', chat_history_log: 'Jaime Civic, 15 de down' })).toMatchObject({
      vehicle_type: 'Civic 2015',
      vehicle_year: 2015,
      down_payment: '',
    });
  });

  it('keeps a vehicle year separate from an explicit intermediate down payment', () => {
    expect(normalizeCollectorInput({ message: 'Quiero el Honda Civic 2020 y tengo 2500 de down' })).toMatchObject({
      vehicle_type: 'Honda Civic 2020',
      vehicle_year: 2020,
      down_payment: '2500',
      down_payment_amount: 2500,
    });
  });

  it('accepts an intermediate down payment with Spanish payment context', () => {
    expect(normalizeCollectorInput({ message: 'Tengo 1800 para dar de cuota inicial' })).toMatchObject({
      vehicle_year: null,
      down_payment: '1800',
      down_payment_amount: 1800,
    });
  });

  it('separates a vehicle year from a second explicit down payment', () => {
    expect(normalizeCollectorInput({ message: 'Busco carro 2008 con 2000 down' })).toMatchObject({
      vehicle_year: 2008,
      down_payment: '2000',
      down_payment_amount: 2000,
    });
  });

  it('does not interpret the final digits of a phone reply as a vehicle year', () => {
    const result = normalizeCollectorInput({
      source: 'koons-culpeper',
      channel: 'messenger',
      real_name: 'Benito Ruiz',
      phone: '+17173981944',
      message: 'camioneta',
      chat_history_log: [
        'cual es la direccion y que tipo de trocas tienen boy a ir mañana viernes por la tarde',
        '717 398 1944',
        'camioneta',
      ].join('\n'),
    });

    expect(result).toMatchObject({
      real_name: 'Benito Ruiz',
      phone: '+17173981944',
      vehicle_type: 'truck',
      vehicle_year: null,
    });
  });

  it('extracts a declared personal name from a Stafford conversation', () => {
    expect(normalizeCollectorInput({ message: 'Elias alvarado' }).real_name).toBe('Elias Alvarado');
  });

  it('skips a greeting and extracts the following simple name from the Stafford WhatsApp transcript', () => {
    const result = normalizeCollectorInput({
      channel: 'whatsapp',
      phone: '+19297563553',
      message: 'Saludos\n__NAME_PROMPT__\nAmin\nBusco carro del 2019 en adelante\nSedan\n500$',
      chat_history_log: 'Saludos\n__NAME_PROMPT__\nAmin\nBusco carro del 2019 en adelante\nSedan\n500$',
    });

    expect(result.real_name).toBe('Amin');
    expect(result.vehicle_type).toBe('Sedan 2019');
    expect(result.down_payment).toBe('');
    expect(result.qualification_step).toBe('complete');
    expect(result.qualification_progress.predicted_bot_question).toBe('');
  });

  it('does not promote a location question and combines a colloquial truck with its Ford make', () => {
    const transcript = [
      'Donde estan hubicados',
      '__NAME_PROMPT__',
      'Javier ayala',
      'Tendras una tropical ford',
      'Trokita',
      '4 puertas',
      '1000',
      'Down',
      'X el momento solo cuento con 1000..',
      'Me esperaria a junta esa cantidad gracias..si se puede con 1000 esta semana',
      'Si',
      'Despues de las7',
    ].join('\n');
    const result = normalizeCollectorInput({
      channel: 'whatsapp',
      phone: '+19842986568',
      message: transcript,
      chat_history_log: transcript,
      qualification_memory: 'documents: identification: yes; proof of income: yes',
    });

    expect(result.real_name).toBe('Javier Ayala');
    expect(result.vehicle_type).toBe('Ford Truck');
    expect(result.down_payment).toBe('1000');
    expect(result.purchase_timeline).toBe('esta semana');
    expect(result.identification).toBe('yes');
    expect(result.has_income_proof).toBe('yes');
  });

  it('extracts a down payment from transcribed cuento con phrasing with punctuation', () => {
    const transcript = [
      'Quiero. Una. Camioneta.',
      'Cuento. Con. 1500.',
      'Mi numero es 7576728541',
    ].join('\n');
    const result = normalizeCollectorInput({
      channel: 'messenger',
      message: transcript,
      chat_history_log: transcript,
    });

    expect(result.vehicle_type).toBe('truck');
    expect(result.phone).toBe('+17576728541');
    expect(result.down_payment).toBe('1500');
    expect(result.down_payment_amount).toBe(1500);
    expect(result.down_payment_sufficient).toBe(false);
  });

  it('normalizes carro económico to Sedan for WhatsApp and Messenger contacts', () => {
    expect(normalizeCollectorInput({
      channel: 'whatsapp',
      message: 'Busco un carro economico para esta semana',
    }).vehicle_type).toBe('Sedan');

    expect(normalizeCollectorInput({
      channel: 'messenger',
      message: 'Busco un carro economico para esta semana',
    }).vehicle_type).toBe('Sedan');
  });

  it.each([
    ['carros económicos', 'Sedan'],
    ['economical car', 'Sedan'],
    ['affordable car', 'Sedan'],
    ['Camaros', 'Camaro'],
    ['nisan', 'Nissan'],
  ])('normalizes vehicle wording %s to %s', (message, expected) => {
    const result = normalizeCollectorInput({
      channel: 'messenger',
      message,
      vehicle_type: message,
      chat_history_log: message,
    });

    expect(result.vehicle_type).toBe(expected);
  });

  it.each([
    ['U coche 🚗 pequeño', 'Sedan'],
    ['un coche pekeno', 'Sedan'],
    ['auto chico', 'Sedan'],
  ])('normalizes compact-car wording %s to %s', (message, expected) => {
    const result = normalizeCollectorInput({
      channel: 'messenger',
      message,
      vehicle_type: ADVISOR_HANDOFF_VEHICLE,
    });

    expect(result.vehicle_type).toBe(expected);
    expect(result.qualification_memory).toContain(`vehicle: ${expected}`);
    expect(result.missing_qualification).not.toContain('vehicle_type');
  });

  it('normalizes Spanish turismo passenger wording to Sedan', () => {
    const result = normalizeCollectorInput({
      channel: 'messenger',
      message: 'Pues un turismo para viajar al trabajo',
      vehicle_type: ADVISOR_HANDOFF_VEHICLE,
    });

    expect(result).toMatchObject({
      vehicle_type: 'Sedan',
      vehicle_category: 'sedan',
    });
    expect(result.missing_qualification).not.toContain('vehicle_type');
  });

  it('replays Orlando Jones Jr. without losing the suffix, small-car category, or down payment', () => {
    const result = normalizeCollectorInput({
      source: 'action-cars',
      channel: 'messenger',
      real_name: 'Orlando Jones Jr.',
      phone: '+14102270075',
      message: "I’m looking for a small car that I can use to run back-and-forth to DC on a daily basis from Maryland\nI’m looking for a car $10,000 or less I’ll put down at least 2000 if not pay for the whole thing upfront",
    });

    expect(result).toMatchObject({
      real_name: 'Orlando Jones Jr',
      phone: '+14102270075',
      vehicle_type: 'Sedan',
      vehicle_year: null,
      down_payment: '2000',
    });
    expect(normalizeCollectorInput({ source: 'action-cars', channel: 'messenger', message: 'Busco un carro pequeño' }).vehicle_type).toBe('Sedan');
  });

  it('extracts a declared personal name from the complete inbound transcript', () => {
    const result = normalizeCollectorInput({
      real_name: '',
      message: '*Headline:* Financiamiento interno! Quiero financiar un auto!\nElias alvarado\nAun auto económico para el trabajo',
      chat_history_log: '*Headline:* Financiamiento interno! Quiero financiar un auto!\nElias alvarado\nAun auto económico para el trabajo',
    });
    expect(result.real_name).toBe('Elias Alvarado');
    expect(result.vehicle_type).toBe('Sedan');
  });

  it('uses the Facebook profile name as Messenger identity when no name is declared', () => {
    expect(normalizeCollectorInput({
      channel: 'messenger',
      contact_name: 'Hay Les Aviso',
      message: 'Que requisitos necesito',
    }).real_name).toBe('Hay Les Aviso');
  });

  it('does not replace a Messenger label with a conversational reply', () => {
    const transcript = [
      'Quiero financiar un auto',
      'Ando en busca de honda oh un Toyota',
      'Un Sedan 🚘',
      '5715162438',
      '$2000',
      'Lo necesito lo más pronto Sería esta semana',
      'Me pagan cheque',
      'Licencia y pasaporte',
    ].join('\n');

    expect(normalizeCollectorInput({
      source: 'arlington',
      channel: 'messenger',
      real_name: 'Me Pagan Cheque',
      contact_name: 'Andrea⚘️',
      message: 'Licencia y pasaporte',
      chat_history_log: transcript,
    }).real_name).toBe('Andrea⚘️');
  });

  it('lets an explicitly declared name replace the Facebook profile name', () => {
    expect(normalizeCollectorInput({
      channel: 'messenger',
      contact_name: 'Como Así',
      chat_history_log: '¿Cuál es tu nombre completo?\nJuan Pérez',
      message: 'Juan Pérez',
    }).real_name).toBe('Juan Pérez');
    expect(normalizeCollectorInput({
      channel: 'messenger',
      contact_name: 'Como Así',
      chat_history_log: 'Infiniti Q50\nMe lo puede explicar',
      message: 'Me lo puede explicar',
    }).real_name).toBe('');
  });

  it('uses only a declared chat name for WhatsApp', () => {
    expect(normalizeCollectorInput({
      channel: 'whatsapp',
      real_name: 'EliasJosue 🕊Mnegra',
      message: 'Me llamo Elias Alvarado',
      chat_history_log: '__NAME_PROMPT__\nMe llamo Elias Alvarado',
    }).real_name).toBe('Elias Alvarado');
    expect(normalizeCollectorInput({
      channel: 'whatsapp',
      real_name: 'EliasJosue 🕊Mnegra',
      message: 'Estoy buscando un Mustang',
    }).real_name).toBe('');
  });

  it('normalizes a complete Messenger conversation using the chat phone', () => {
    const result = normalizeCollectorInput({
      channel: 'messenger',
      real_name: 'Emma Oertly',
      phone: '',
      chat_history_log: 'Busco una Honda Civic\nMi número es 804-970-1204\nPuedo dar 2000 de down\nLo compraré este mes\nTengo mi licencia y estados de cuenta, y sí tengo cuenta bancaria\nGracias',
    });

    expect(result).toMatchObject({
      real_name: 'Emma Oertly',
      phone: '+18049701204',
      vehicle_type: 'Honda Civic',
      down_payment: '2000',
      purchase_timeline: 'este mes',
      has_income_proof: 'yes',
    });
  });

  it('normalizes a complete WhatsApp conversation using the registered phone and declared name', () => {
    const result = normalizeCollectorInput({
      channel: 'whatsapp',
      real_name: 'EliasJosue 🕊Mnegra',
      phone: '+18049701205',
      chat_history_log: 'I am looking for a Honda Civic\nI can put 2000 down\nI will buy this month\nI have my driver license and bank statements, and I have a bank account\n__NAME_PROMPT__\nMy name is Elias Alvarado\nThank you',
    });

    expect(result).toMatchObject({
      real_name: 'Elias Alvarado',
      phone: '+18049701205',
      vehicle_type: 'Honda Civic',
      down_payment: '2000',
      purchase_timeline: 'this month',
      has_income_proof: 'yes',
    });
  });

  it('does not use WhatsApp ad metadata as a name and maps a family passenger request to a van', () => {
    const transcript = [
      '*Headline:* Financiamiento interno! *Source URL:* https://fb.me/cUWAq5MPm Me interrwa lo del.post',
      'Ando buscando algo familiar para 7 pasajeros',
      '__NAME_PROMPT__',
      'Francisco medina',
      'Puedo conseguir 2000',
      'Tengo 2000',
      'Cuando se pueda.',
      'Esta semana si es posible',
      'Estoy en baltimore',
      'Si',
      'Mañana',
      'A las 1130',
      'Tienes algunos modelos para ver',
    ].join('\n');

    expect(normalizeCollectorInput({
      source: 'stafford',
      channel: 'whatsapp',
      real_name: 'Me Interrwa Lo del',
      phone: '+14434202361',
      vehicle_type: ADVISOR_HANDOFF_VEHICLE,
      qualification_memory: 'real_name: Me Interrwa Lo del; vehicle: Quiere hablar con un asesor; down payment: 2000; timeline: esta semana',
      message: 'Tienes algunos modelos para ver',
      chat_history_log: transcript,
    })).toMatchObject({
      real_name: 'Francisco Medina',
      phone: '+14434202361',
      vehicle_type: 'van',
      down_payment: '2000',
      purchase_timeline: 'esta semana',
    });
  });

  it('does not use a Stafford WhatsApp vehicle label as the buyer name', () => {
    const result = normalizeCollectorInput({
      source: 'stafford',
      channel: 'whatsapp',
      contact_name: 'Un Ford Explorer Estoppel',
      real_name: 'Un Ford Explorer Estoppel',
      phone: '+17712024963',
      message: 'Ford Explorer',
      chat_history_log: 'Ford Explorer\n1000\nEstoy en Stafford',
    });

    expect(result.real_name).toBe('');
    expect(result.vehicle_type).toBe('Ford Explorer');
  });

  it('does not use a Stafford WhatsApp vehicle question as the buyer name', () => {
    const result = normalizeCollectorInput({
      source: 'stafford',
      channel: 'whatsapp',
      contact_name: 'Tienes Tacomas',
      real_name: 'Tienes Tacomas',
      phone: '+12409886272',
      message: 'CR-V',
      chat_history_log: 'Tienes Tacomas\nCR-V',
    });

    expect(result.real_name).toBe('');
    expect(normalizeRealName('Tienes Tacomas')).toBe('');
  });

  it('falls back to the Stafford WhatsApp contact name when the conversation only has a greeting', () => {
    const result = normalizeCollectorInput({
      source: 'stafford',
      channel: 'whatsapp',
      contact_name: 'Buen Dis',
      phone: '+16862055349',
      message: 'Buen día',
      chat_history_log: 'Buen día',
    });

    expect(result.real_name).toBe('');
  });

  it('prefers a real Stafford WhatsApp name declared after a greeting', () => {
    const result = normalizeCollectorInput({
      source: 'stafford',
      channel: 'whatsapp',
      contact_name: 'Buen Dis',
      phone: '+16862055349',
      message: 'Jessica',
      chat_history_log: 'Buen día\n__NAME_PROMPT__\nJessica',
    });

    expect(result.real_name).toBe('Jessica');
  });

  it('strips a greeting prefix from a Stafford WhatsApp contact name', () => {
    const result = normalizeCollectorInput({
      source: 'stafford',
      channel: 'whatsapp',
      contact_name: 'Hola Le Saluda Calixto',
      message: 'Quiero una SUV',
    });

    expect(result.real_name).toBe('Calixto');
  });

  it('strips a bare greeting from a Stafford WhatsApp contact name', () => {
    expect(normalizeCollectorInput({
      source: 'stafford',
      channel: 'whatsapp',
      contact_name: 'Hola Manuel Cordero',
      message: 'Busco una CR-V',
    }).real_name).toBe('Manuel Cordero');
  });

  it('does not treat a temporal reply or generic MKT label as a WhatsApp name', () => {
    expect(normalizeRealName('Mañana')).toBe('');
    expect(normalizeRealName('MKT')).toBe('');
  });

  it('ignores the stored Buen dis greeting variant before a later Stafford name', () => {
    const result = normalizeCollectorInput({
      source: 'stafford',
      channel: 'whatsapp',
      contact_name: 'Buen Dis',
      phone: '+16862055349',
      message: 'Buen dis\nJessica',
      chat_history_log: 'Buen dis\n__NAME_PROMPT__\nJessica',
    });

    expect(result.real_name).toBe('Jessica');
  });

  it('does not use a vehicle statement as an Arlington buyer name', () => {
    expect(normalizeCollectorInput({
      source: 'arlington',
      channel: 'messenger',
      real_name: 'Tienen Ford King Ranch',
      phone: '+14348062679',
      vehicle_type: 'Ford King ranch',
      message: 'Tienen Ford King ranch, +14348062679 Ford King ranch, comprobante de ingresos, quiere comprar este mes.',
    })).toMatchObject({
      real_name: '',
      vehicle_type: 'Ford King ranch',
    });
  });

  it('uses the latest vehicle and Stafford WhatsApp phone when the buyer changes vehicle', () => {
    const result = normalizeCollectorInput({
      source: 'stafford',
      channel: 'whatsapp',
      real_name: 'Juan Jose Castillo',
      phone: '+19107093650',
      chat_history_log: [
        '__NAME_PROMPT__',
        'Juan Jose Castillo',
        'Estoy interesado en un Honda CRV 2014',
        'O un Honda Civic 2012',
        'Un sedan',
        '1500',
      ].join('\n'),
      message: '1500',
    });

    expect(result).toMatchObject({
      real_name: 'Juan Jose Castillo',
      phone: '+19107093650',
      vehicle_type: 'sedan 2014',
      down_payment: '1500',
      required_down_payment: 1500,
      down_payment_sufficient: true,
    });
  });

  it('keeps the requested SUV when the WhatsApp buyer only mentions owning a Camry', () => {
    const transcript = [
      'Me interesa un suv',
      'Mi nombre es yaniel',
      'Tienes algún suv con muy pocas millas que pueda absorber el negativo de otro carro',
      'Yo tengo un Toyota Camry 2025',
      'Ok y no hay alguna posibilidad de no dar down porq la verdad no puedo ahora mismo haser ese gasto en down',
      'Quisiera q me enviara los autos que tiene',
      'Primero quiero ver las opciones y le diría',
    ].join('\n');
    const result = normalizeCollectorInput({
      channel: 'whatsapp',
      contact_name: 'Yaniel',
      phone: '+17868262324',
      message: 'Primero quiero ver las opciones y le diría',
      chat_history_log: transcript,
    });

    expect(result).toMatchObject({
      real_name: 'Yaniel',
      vehicle_type: 'SUV',
      vehicle_intent: 'buy',
      down_payment: 'trade-in',
      purchase_timeline: 'explorando opciones',
      vehicle_year: null,
    });
  });

  it('does not read now as purchase timing when it only refers to the down payment', () => {
    expect(normalizeCollectorInput({
      message: 'No puedo ahora mismo hacer ese gasto en down\nPrimero quiero ver las opciones y le diría',
      chat_history_log: 'No puedo ahora mismo hacer ese gasto en down\nPrimero quiero ver las opciones y le diría',
    }).purchase_timeline).toBe('explorando opciones');
    expect(normalizeCollectorInput({ message: 'Quiero comprar de una' }).purchase_timeline).toBe('hoy');
  });

  it('treats Tavox looking for photos as exploring options, without inventing an urgent purchase', () => {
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
    const result = normalizeCollectorInput({
      source: 'stafford',
      channel: 'whatsapp',
      contact_name: 'Tavox',
      real_name: 'Gustavo',
      phone: '+18047019747',
      vehicle_type: 'RAV4 2013 - 2020',
      message: 'Ok espero',
      chat_history_log: transcript,
      purchase_timeline: 'lo más pronto posible',
      qualification_memory: 'real_name: Gustavo; vehicle: RAV4 2013 - 2020; timeline: lo más pronto posible',
    });

    expect(result.purchase_timeline).toBe('explorando opciones');
    expect(result.qualification_memory).not.toMatch(/lo m[aá]s pronto posible/i);
    expect(normalizeCollectorInput({ message: 'Buenas ando en búsqueda de una RAV4 del 2013 al 2020' }).purchase_timeline).toBe('');
  });

  it('uses the latest vehicle and Messenger phone for Fredericksburg', () => {
    const result = normalizeCollectorInput({
      source: 'fredericksburg',
      channel: 'messenger',
      real_name: 'Juan Jose Castillo',
      chat_history_log: [
        'Estoy interesado en una Honda CRV 2014',
        'O un Honda Civic 2012',
        'Un sedan',
        '804-970-1204',
        'Tengo 1500 para el down',
      ].join('\n'),
      message: 'Tengo 1500 para el down',
    });

    expect(result).toMatchObject({
      real_name: 'Juan Jose Castillo',
      phone: '+18049701204',
      vehicle_type: 'sedan 2014',
      down_payment: '1500',
      required_down_payment: 1500,
      down_payment_sufficient: true,
    });
  });

  it('associates each answer with its field and ignores agent questions', () => {
    const transcript = [
      'What vehicle are you looking for?',
      'Honda Civic',
      'What is your phone number?',
      '804-970-1204',
      'How much can you put down?',
      '2000',
      'When are you planning to buy?',
      'This month',
      'Do you have ID and a bank account?',
      'Yes, I have my passport and bank statements.',
      'What is your name?',
      'Emma Oertly',
    ].join('\n');
    const result = normalizeCollectorInput({ channel: 'messenger', real_name: 'Emma Oertly', chat_history_log: transcript });

    expect(result).toMatchObject({
      real_name: 'Emma Oertly',
      phone: '+18049701204',
      vehicle_type: 'Honda Civic',
      down_payment: '2000',
      purchase_timeline: 'this month',
      identification: 'yes',
      has_income_proof: 'yes',
      qualification_complete: true,
    });
    expect(result.bank_account).toBe('');
  });

  it.each(['Que requisitos necesito', 'What requirements do I need'])('does not classify a requirements question as a real name: %s', (message) => {
    expect(normalizeCollectorInput({ message, real_name: message }).real_name).toBe('');
  });

  it.each([
    'Quiero financiar un auto',
    'Me gustaría financiar un auto con ustedes',
  ])('does not classify an advertising financing button as a vehicle: %s', (message) => {
    expect(normalizeCollectorInput({ message, vehicle_type: 'financiar un auto' }).vehicle_type).toBe('');
  });

  it.each(['Más información', 'Más info', 'Quiero más información', 'More details', 'Learn more'])('does not classify an information intent as a vehicle: %s', (message) => {
    expect(normalizeCollectorInput({ message, vehicle_type: message }).vehicle_type).toBe('');
  });

  it('removes campaign-button suffix contamination and captures a numeric reply followed by tengo', () => {
    expect(normalizeCollectorInput({ message: 'Quiero mi Auto con Eastern!10', down_payment: '10' })).toMatchObject({
      vehicle_type: '',
      down_payment: '',
    });
    expect(normalizeCollectorInput({ message: '900 tengo10' }).down_payment).toBe('');
    expect(normalizeCollectorInput({ message: '900 tengo' }).down_payment).toBe('');
  });

  it('reads keyed facts from contaminated workflow memory without preserving the boundary digits', () => {
    const result = normalizeCollectorInput({
      message: '900 tengo10',
      qualification_memory: '2down payment: 10 + trade-in0; vehicle: SUV',
    });
    expect(result.down_payment).toBe('');
    expect(result.vehicle_type).toBe('SUV');
    expect(result.qualification_memory).not.toContain('trade-in0');
  });

  it.each([
    'Quiero mi Auto con Eastern STERLING!',
    'Quiero mi Auto con Eastern BALTIMORE!',
    'Quiero mi Auto con Eastern LAUREL!',
  ])('does not infer trade-in from an Easterns advertising CTA in history: %s', (buttonReply) => {
    const transcript = [buttonReply, 'Tienes un 2014 Toyota Tacoma 4x4?', '3016460540'].join('\n');
    const result = normalizeCollectorInput({
      source: 'easterns',
      channel: 'messenger',
      real_name: 'Jose Cabrera',
      message: '3016460540',
      chat_history_log: transcript,
    });

    expect(result.phone).toBe('+13016460540');
    expect(result.vehicle_type).toContain('Tacoma');
    expect(result.down_payment).toBe('');
    expect(result.qualification_memory).not.toMatch(/trade[- ]?in/i);
  });

  it('merges conversation history and replaces stale keyed facts without duplicating them', () => {
    const result = normalizeCollectorInput({
      message: 'I have proof of income',
      chat_history_log: 'I want a Toyota RAV4 SUV this week; down payment is 1K',
      qualification_memory: 'vehicle: Suv; down payment: 500',
    });
    expect(result.vehicle_type).toContain('Toyota RAV4 SUV');
    expect(result.down_payment).toBe('1000');
    expect(result.qualification_memory.match(/down payment:/g)).toHaveLength(1);
  });

  it.each([
    'vehicle_type = SUV\ndown_payment: $2,000\ndocuments: driver license, proof of income\npurchase_timeline: this week\nbank account: yes',
    '{"vehicle_type":"SUV","down_payment":"2K","documents":"ID and proof of income","purchase_timeline":"this week","bank_account":"yes"}',
    '• vehicle: SUV | • down payment: 2000 | • identification: yes | • proof of income: yes | • timeline: this week | • bank account: yes',
  ])('does not promote a purchase timeline from generated qualification memory: %s', (qualification_memory) => {
    const result = normalizeCollectorInput({ qualification_memory, real_name: 'QA Customer', phone: '+13015550123' });
    expect(result).toMatchObject({
      vehicle_type: 'SUV',
      down_payment: '2000',
      purchase_timeline: '',
      qualification_complete: true,
      missing_qualification: [],
    });
    expect(result.documents).toMatch(/(?:driver license|ID)/i);
    expect(result.documents).toMatch(/proof of income/i);
  });

  it('keeps a partial memory on the collector branch and reports exactly what is missing', () => {
    const result = normalizeCollectorInput({
      qualification_memory: 'vehicle: SUV; down payment: 2K; documents: identification: yes',
    });
    expect(result.qualification_complete).toBe(false);
    expect(result.missing_qualification).toEqual(['phone']);
    expect(result.next_question).toBe("What's the best phone number to reach you?");
  });

  it('uses qualification memory as the canonical document value when a custom field is stale', () => {
    const result = normalizeCollectorInput({
      documents: 'not specified',
      qualification_memory: 'vehicle: SUV; down payment: 2K; documents: driver license and proof of income; timeline: today; bank account: yes',
      real_name: 'QA Customer',
      phone: '+13015550123',
    });
    expect(result.documents).toContain('driver license and proof of income');
    expect(result.qualification_complete).toBe(true);
    expect(result.qualification_source).toBe('both');
  });

  it('treats phone and vehicle as routing-complete while later cycles collect additive facts', () => {
    expect(isQualificationComplete({
      real_name: 'QA Customer',
      phone: '+13015550123',
      vehicle_type: 'SUV',
      down_payment: '2000',
      purchase_timeline: 'today',
      has_identification: 'yes',
      has_income_proof: 'yes',
      bank_account: 'yes',
    })).toBe(true);
    expect(isQualificationComplete({
      real_name: 'QA Customer',
      phone: '+13015550123',
      vehicle_type: 'SUV',
      down_payment: '2000',
      purchase_timeline: 'today',
      has_identification: 'yes',
      has_income_proof: '',
    })).toBe(true);
  });

  it('requires only a phone and real vehicle or explicit handoff before a lead enters dealerADMIN', () => {
    expect(hasMinimumRoutingQualification({ real_name: 'QA Customer', phone: '+15551234567', vehicle_type: 'SUV' })).toBe(true);
    expect(hasMinimumRoutingQualification({ real_name: '', phone: '+15551234567', vehicle_type: 'SUV' })).toBe(true);
    expect(hasMinimumRoutingQualification({ real_name: 'QA Customer', phone: '+15551234567', vehicle_type: '' })).toBe(false);
    expect(hasMinimumRoutingQualification({ real_name: 'QA Customer', phone: '+15551234567', vehicle_type: ADVISOR_HANDOFF_VEHICLE })).toBe(false);
    expect(hasMinimumRoutingQualification({ real_name: 'QA Customer', phone: '+15551234567', vehicle_type: ADVISOR_HANDOFF_VEHICLE, advisor_handoff_requested: true })).toBe(true);
    expect(hasMinimumRoutingQualification({ real_name: 'QA Customer', phone: '', vehicle_type: 'SUV' })).toBe(false);
  });

  it('keeps the advisor default and routes a buyer who has no specific vehicle preference', () => {
    const transcript = [
      'I need a car asap. I have had my job for a while now and I am in desperate need of a vehicle. I am a single mom looking for a safe reliable cheap vehicle that I can get with possibly no money down.',
      'I dont care what it is as long as it runs',
      'Im looking for the cheapest vehicle possible.',
      'Im in Brooklyn park md.',
      '443-409-7196 ive spoke to people before i have a steady income i dont wanna be bsed again i need to get something asap',
      'Yes',
      'I get paid on Wednesday so I would like to be able to do so around then if possible as far as insurance wise.',
    ].join('\n');
    const result = normalizeCollectorInput({
      source: 'action-cars',
      channel: 'messenger',
      real_name: 'Shannon Marrie',
      phone: '+14434097196',
      message: 'I get paid on Wednesday so I would like to be able to do so around then if possible as far as insurance wise.',
      chat_history_log: transcript,
      vehicle_type: ADVISOR_HANDOFF_VEHICLE,
    });

    expect(result).toMatchObject({
      real_name: 'Shannon Marrie',
      phone: '+14434097196',
      vehicle_type: ADVISOR_HANDOFF_VEHICLE,
      qualification_complete: true,
      qualification_step: 'complete',
      missing_qualification: [],
      advisor_handoff_requested: true,
    });
  });

  it.each([
    ['stafford', 'whatsapp', '+15715558001'],
    ['fredericksburg', 'messenger', '+15405558002'],
  ])('completes the common routing rule for %s with phone and vehicle only', (source, channel, phone) => {
    const result = normalizeCollectorInput({
      source,
      channel,
      phone,
      message: source === 'stafford' ? 'Honda Civic' : 'Toyota Tacoma',
    });

    expect(result).toMatchObject({
      vehicle_type: source === 'stafford' ? 'Honda Civic' : 'Toyota Tacoma',
      phone,
      qualification_step: 'complete',
      qualification_complete: true,
      missing_qualification: [],
    });
  });

  it('does not treat campaign or intent text as a purchase timeline', () => {
    expect(normalizeCollectorInput({ purchase_timeline: 'Quiero Financiar!' }).purchase_timeline).toBe('');
    expect(normalizeCollectorInput({ qualification_memory: 'timeline: Dónde están ubicados102020' }).purchase_timeline).toBe('');
    expect(normalizeCollectorInput({ message: 'Hoy mismo' }).purchase_timeline).toBe('hoy');
  });

  it('requires purchase context before treating “hoy” in a sentence as the buying timeline', () => {
    expect(normalizeCollectorInput({ message: 'Hoy comí papas' }).purchase_timeline).toBe('');
    expect(normalizeCollectorInput({ message: 'Hoy comí papas. Quiero comprar la otra semana' }).purchase_timeline).toBe('próxima semana');
    expect(normalizeCollectorInput({ message: 'Hoy quiero comprar un carro' }).purchase_timeline).toBe('hoy');
    expect(normalizeCollectorInput({ message: 'Quiero comprar lo antes posible' }).purchase_timeline).toBe('hoy');
  });

  it('does not promote purchase timing from free-form qualification memory', () => {
    const result = normalizeCollectorInput({
      qualification_memory: 'El lead tiene una troca para trade-in y quiere el vehículo hoy mismo.',
    });
    expect(result.down_payment).toBe('trade-in');
    expect(result.purchase_timeline).toBe('');
  });

  it.each([
    ['real_name: Maria Lopez; vehicle: SUV', '.', 'Maria Lopez'],
    ['nombre completo: Juan Pérez; vehículo: Sedan', 'Thu Chikitha Linda', 'Juan Pérez'],
  ])('uses the real name from memory when the contact name is invalid: %s', (memory, field, expected) => {
    expect(normalizeCollectorInput({ real_name: field, qualification_memory: memory }).real_name).toBe(expected);
  });

  it('captures a standalone full-name answer without confusing vehicle intent for a name', () => {
    expect(normalizeCollectorInput({ message: 'María José López' }).real_name).toBe('María José López');
    expect(normalizeCollectorInput({ message: 'Quiero una camioneta' }).real_name).toBe('');
  });

  it('keeps the Messenger profile name when the first reply is generic vehicle intent', () => {
    expect(normalizeCollectorInput({
      channel: 'messenger',
      real_name: 'Juiccy Zayy',
      message: 'Need a vehicle fast',
      chat_history_log: 'Need a vehicle fast\nSUV\nBaltimore',
    }).real_name).toBe('Juiccy Zayy');
    expect(normalizeCollectorInput({ message: 'Need a vehicle fast' }).real_name).toBe('');
  });

  it.each([
    ['I am Ana Torres', 'Ana Torres'],
    ["I'm Juan Pérez", 'Juan Pérez'],
    ['My name\'s María López', 'María López'],
    ['Llámame Carlos', 'Carlos'],
  ])('recognizes declared names in Spanish and English: %s', (message, expected) => {
    expect(normalizeCollectorInput({ channel: 'whatsapp', message, chat_history_log: `__NAME_PROMPT__\n${message}` }).real_name).toBe(expected);
  });

  it('rejects a qualification prompt fragment as the real name', () => {
    expect(normalizeCollectorInput({
      channel: 'messenger',
      real_name: 'Cuál Sería El',
      message: 'SUV',
    }).real_name).toBe('');
  });

  it('recognizes prior financing after a below-standard down payment answer', () => {
    const result = normalizeCollectorInput({
      source: 'fredericksburg-2',
      channel: 'messenger',
      real_name: 'Leandro Bolzan',
      phone: '+17257103809',
      message: 'Sí',
      chat_history_log: 'SUV\n7257103809\n1000',
      previous_predicted_bot_question: 'Para validar los $1000, ¿anteriormente ya has financiado algún vehículo?',
      down_payment: '1000',
    });

    expect(result).toMatchObject({
      real_name: 'Leandro Bolzan',
      vehicle_type: 'SUV',
      down_payment: '',
      previous_financing: 'yes',
      down_payment_sufficient: false,
      required_down_payment: 2000,
      down_payment_amount: null,
    });
  });

  it('does not recover an Offlease promotion from inbound-only history', () => {
    const result = normalizeCollectorInput({
      source: 'fredericksburg-2',
      channel: 'messenger',
      real_name: 'Leandro Bolzan',
      phone: '+17257103809',
      message: 'Sim',
      chat_history_log: 'Ola\nSUV\n7257103809\n1000/2000\nSim',
      previous_predicted_bot_question: 'Para este vehículo requerimos un enganche mínimo de $2000.',
    });

    expect(result).toMatchObject({
      real_name: 'Leandro Bolzan',
      vehicle_type: 'SUV',
      down_payment: '1000 - 2000',
      previous_financing: '',
      down_payment_sufficient: true,
      required_down_payment: 2000,
    });
  });

  it('extracts the requested vehicle from Portuguese audio text after a greeting comma', () => {
    const result = normalizeCollectorInput({
      source: 'fredericksburg-2',
      channel: 'messenger',
      real_name: 'Leandro Bolzan',
      phone: '+17257103809',
      message: 'Olá, Buenos dias! Eu estive em Pittsburgh. Eu estou procurando um caro SUV. Quanto seria de down payment?',
      chat_history_log: 'Olá, Buenos dias! Eu estive em Pittsburgh. Eu estou procurando um caro SUV. Quanto seria de down payment?',
    });

    expect(result.vehicle_type).toBe('SUV');
  });

  it('captures a one-word name explicitly sent after the WhatsApp bot asks without promoting qualification replies', () => {
    const transcript = '*Headline:* Financiamiento inmediato\n__NAME_PROMPT__\nYahir\nQuiero ver si puedo con 1000\nLo más pronto posible\nQue y qué papeles ocupo para aplicar\nSedan\nSi sin problema\nSi está bien no hay problema\nHoy si gusta\nA las 5 si se puede por favor';
    const result = normalizeCollectorInput({
      channel: 'whatsapp',
      message: 'A las 5 si se puede por favor',
      chat_history_log: transcript,
      phone: '+18048446382',
    });
    expect(result.real_name).toBe('Yahir');
    expect(normalizeCollectorInput({ channel: 'whatsapp', message: 'Sedan' }).real_name).toBe('');
    expect(normalizeCollectorInput({ channel: 'whatsapp', message: 'Lo más pronto posible' }).real_name).toBe('');
    expect(normalizeCollectorInput({ channel: 'whatsapp', message: 'me llamo yahir', chat_history_log: '__NAME_PROMPT__\nme llamo yahir' }).real_name).toBe('Yahir');
    expect(normalizeCollectorInput({ channel: 'whatsapp', message: 'Mi nombre es Yahir Pérez', chat_history_log: '__NAME_PROMPT__\nMi nombre es Yahir Pérez' }).real_name).toBe('Yahir Pérez');
    expect(normalizeCollectorInput({ channel: 'whatsapp', message: 'Quiero ver si puedo con 1000' }).down_payment).toBe('1000');
  });

  it('captures a full WhatsApp name sent after a greeting and recognizes an exploring-options reply', () => {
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
    const result = normalizeCollectorInput({
      source: 'action-cars',
      channel: 'whatsapp',
      contact_name: 'Actionpainting93',
      phone: '+15403336356',
      message: 'Estoy mirando perdon',
      chat_history_log: transcript,
    });

    expect(result).toMatchObject({
      real_name: 'Carlos Martinez',
      phone: '+15403336356',
      vehicle_type: 'Van',
      purchase_timeline: 'explorando opciones',
    });
  });

  it('prefers the declared WhatsApp name over an availability reply and falls back to the native profile name', () => {
    const result = normalizeCollectorInput({
      source: 'stafford',
      channel: 'whatsapp',
      real_name: 'Ahorita Estoy Trabajando',
      contact_name: 'libansandoval313',
      profile: { name: 'libansandoval313' },
      phone: '+17579434663',
      message: 'muchas gracias',
      chat_history_log: [
        'hola buenas tardes',
        '¿Cuál es tu nombre?',
        'mi nombre es Livan y me podría hacer el favor de ayudarme a calificar para un financiamiento, ando buscando una camioneta Mitsubishi outlander sport 2019 me podría ayudar',
        'este es mi número 757 943 4663',
        'ahorita estoy trabajando',
        'muchas gracias',
      ].join('\\n'),
    });

    expect(normalizeRealName('Ahorita Estoy Trabajando')).toBe('');
    expect(result.real_name).toBe('Livan');
    expect(normalizeCollectorInput({ source: 'stafford', channel: 'whatsapp', contact_name: 'libansandoval313', message: 'ahorita estoy trabajando' }).real_name).toBe('libansandoval313');
  });

  it.each([
    ['elias alvarado', 'Elias Alvarado'],
    ['JUAN de la cruz', 'Juan de la Cruz'],
    ["maria-jose o'neal", "Maria-Jose O'Neal"],
  ])('formats personal names consistently: %s', (message, expected) => {
    expect(normalizeCollectorInput({ message }).real_name).toBe(expected);
  });

  it('prefers a declared personal name over a commercial Messenger profile, while retaining it as fallback', () => {
    expect(normalizeCollectorInput({ real_name: 'Tatuajes y operaciones', message: 'Juan Andino' }).real_name).toBe('Juan Andino');
    expect(normalizeCollectorInput({ real_name: 'Tatuajes y operaciones', message: 'Quiero una camioneta' }).real_name).toBe('Tatuajes y operaciones');
  });

  it('rejects qualification answers as names and removes contaminated name memory', () => {
    const result = normalizeCollectorInput({
      real_name: 'En este mes',
      qualification_memory: '20; real_name: En este mes; vehicle: sedan; timeline: este mes',
      message: 'Giovanni Amador',
    });

    expect(result.real_name).toBe('Giovanni Amador');
    expect(result.qualification_memory).not.toContain('real_name: En este mes');
    expect(result.qualification_memory).not.toMatch(/(?:^|;)\s*20(?:;|$)/);
  });

  it('rejects a phone phrase as a name and removes it from memory', () => {
    const result = normalizeCollectorInput({
      message: 'Mí número es 5714223667',
      qualification_memory: '0',
      phone: '+15714223667',
    });

    expect(result.real_name).toBe('');
    expect(result.qualification_memory).toBe('vehicle: Quiere hablar con un asesor');
  });

  it('keeps the Messenger profile name instead of the intent message', () => {
    const result = normalizeCollectorInput({
      channel: 'messenger',
      contact_name: 'Juan Perez',
      message: 'Can I See Inventory',
      chat_history_log: 'Can I See Inventory',
    });

    expect(result.real_name).toBe('Juan Perez');
    expect(result.real_name).not.toContain('Inventory');
  });

  it('uses the WhatsApp profile name when the inbound body is only a greeting', () => {
    expect(normalizeCollectorInput({
      channel: 'whatsapp',
      profile: { name: 'Juan Perez' },
      message: 'Buenos Días Bendiciones',
    }).real_name).toBe('Juan Perez');
  });

  it('does not promote a compound greeting to a WhatsApp name', () => {
    expect(normalizeCollectorInput({
      channel: 'whatsapp',
      contact_name: 'Juan Pablo',
      message: 'Hola buenas tardes',
      chat_history_log: 'Hola buenas tardes\nBusco un SUV',
      phone: '+16674169089',
      vehicle_type: 'SUV',
    }).real_name).toBe('Juan Pablo');
  });

  it('normalizes decorative profile symbols before validating a real name', () => {
    expect(isValidRealName('EliasJosue 🕊Mnegra')).toBe(false);
    expect(normalizeRealName('EliasJosue 🕊Mnegra')).toBe('Eliasjosue Mnegra');
  });

  it.each([
    ['J0hn Doe', false],
    ['Juan_123', false],
    ['A B', false],
    ['Precio de Hailader', true],
    ['Juan-Perez', true],
    ["Maria O'Neal", true],
  ] as const)('validates strict real-name characters: %s', (value, expected) => {
    expect(isValidRealName(value)).toBe(expected);
    expect(normalizeRealName(value)).toBe(expected ? normalizeRealName(value) : '');
  });

  it('rejects the production vehicle-price label even though its characters are alphabetic', () => {
    expect(normalizeRealName('Precio de Hailader')).toBe('');
  });

  it('keeps Messenger real_name priority and falls back from invalid WhatsApp real_name to history', () => {
    expect(normalizeCollectorInput({
      source: 'messenger',
      real_name: 'Maria Lopez',
      message: 'SUV',
    }).real_name).toBe('Maria Lopez');

    expect(normalizeCollectorInput({
      source: 'whatsapp',
      real_name: 'EliasJosue 🕊Mnegra',
      message: 'A las 5 si se puede',
      chat_history_log: '__NAME_PROMPT__\nMe llamo Carlos Mendoza\nSUV',
    }).real_name).toBe('Carlos Mendoza');
  });

  it('replays the Stafford WhatsApp transcript and ignores the vehicle-price label as a name', () => {
    const transcript = [
      '*Headline:* Off Lease Motors Of Stafford *Source URL:* https://fb.me/46LvP8ksN ¡Hola! Quiero más información',
      'Hailander 2014',
      'Precio de hailader',
      '__NAME_PROMPT__',
      'Andres',
      'Yo no e financiado ante',
      'Ha civic 2014',
      'Para hacer uber',
      '1000',
      'Estoy en virginia',
    ];

    const result = normalizeCollectorInput({
      source: 'stafford',
      channel: 'whatsapp',
      real_name: 'Precio de Hailader',
      contact_name: "I'm Andres",
      phone: '+17577762572',
      message: transcript.at(-1),
      chat_history_log: transcript.join('\n'),
      qualification_memory: 'real_name: Precio de Hailader; vehicle: Civic; down payment: 1000',
      vehicle_type: 'Civic',
      down_payment: '1000',
    });

    expect(result.real_name).toBe('Andres');
    expect(result.vehicle_type).toBe('Civic 2014');
    expect(normalizeRealName('Precio de Hailader')).toBe('');
  });

  it.each([
    'Can I See Inventory',
    'Buenos Días Bendiciones',
    'Ana María López García Hernández Rivera',
  ])('rejects non-name text from becoming real_name: %s', (message) => {
    expect(normalizeCollectorInput({ channel: 'whatsapp', message }).real_name).toBe('');
  });

  it('does not treat a document confirmation as bank-account confirmation', () => {
    const result = normalizeCollectorInput({
      message: 'Sí, sí tengo',
      documents: 'identification: yes, proof of income: yes',
    });

    expect(result.identification).toBe('yes');
    expect(result.has_income_proof).toBe('yes');
    expect(result.bank_account).toBe('');
  });

  it.each([
    [{ vehicle_type: 'SUV' }, 'custom_fields'],
    [{ qualification_memory: 'vehicle: SUV' }, 'qualification_memory'],
    [{ vehicle_type: 'SUV', qualification_memory: 'vehicle: SUV' }, 'both'],
    [{}, 'none'],
  ] as const)('identifies whether qualification came from %s', (input, expected) => {
    expect(normalizeCollectorInput(input).qualification_source).toBe(expected);
  });

  it('normalizes comma-separated grouped phone evidence from Koons', () => {
    const result = normalizeCollectorInput({
      source: 'koons-culpeper',
      channel: 'messenger',
      real_name: 'Ruben Albarenga',
      message: '301,659,90 59',
      chat_history_log: '¿Dónde están ubicados?\nCamioneta 150\nTiene algunas fotos\n301,659,90 59',
    });

    expect(result).toMatchObject({
      phone: '+13016599059',
      vehicle_type: 'truck',
      qualification_complete: true,
      missing_qualification: [],
    });
  });

  it('treats Civic 2014/15 as the latest model year and never as a $15 down payment', () => {
    const result = normalizeCollectorInput({
      source: 'stafford',
      channel: 'whatsapp',
      contact_name: 'Me Puede Mandar Fotos',
      phone: '+15713169760',
      message: 'Soy Jaime !',
      chat_history_log: 'Tienes hondas civic 2014/15\n__NAME_PROMPT__\nSoy Jaime !',
    });

    expect(result).toMatchObject({
      real_name: 'Jaime',
      vehicle_type: 'Civic 2015',
      vehicle_year: 2015,
      down_payment: '',
    });
    expect(result.down_payment_amount).toBeNull();
  });

  it('keeps a valid 1500 down payment when a later callback hour is 10', () => {
    const transcript = [
      'Manuel',
      'Me interesa una rav 4',
      '1500',
      'Está semana',
      'Si tengo cuenta',
      'Pasaporte nomas',
      'Si',
      '10',
      'Una pregunta solo quiero saber en q estado están. Para ver si no estoy muy lejos',
      'Disculpe',
      'Ok perfecto',
      'Xf si nesesito un carro',
    ].join('\n');

    const result = normalizeCollectorInput({
      source: 'stafford',
      channel: 'whatsapp',
      phone: '+13237728671',
      message: transcript,
      chat_history_log: transcript,
    });

    expect(result).toMatchObject({
      vehicle_type: 'RAV4',
      down_payment: '1500',
      down_payment_amount: 1500,
    });
  });

  it('rejects Stafford photo-request labels and keeps the name explicitly declared by the buyer', () => {
    const result = normalizeCollectorInput({
      source: 'stafford',
      channel: 'whatsapp',
      real_name: 'Me Puede Mandar Fotos',
      contact_name: 'Me Puede Mandar Fotos',
      phone: '+14103016969',
      message: 'Ando buscando un Honda civic',
      chat_history_log: '¿Cuál es tu nombre?\nHola cómo está mi nombre es Manuel\nAndo buscando un Honda civic',
      qualification_memory: 'real_name: Me Puede Mandar Fotos; vehicle: Honda Civic',
    });

    expect(result.real_name).toBe('Manuel');
    expect(normalizeRealName('Me Puede Mandar Fotos')).toBe('');
  });

  it('rounds 999 and hides a general down payment below 1000 without blocking routing', () => {
    expect(normalizeCollectorInput({
      source: 'action-cars',
      real_name: 'QA Customer',
      phone: '+13015550123',
      vehicle_type: 'Honda Civic',
      message: '999',
    })).toMatchObject({
      down_payment: '1000',
      down_payment_amount: 1000,
      qualification_complete: true,
    });

    expect(normalizeCollectorInput({
      source: 'action-cars',
      real_name: 'QA Customer',
      phone: '+13015550124',
      vehicle_type: 'Honda Civic',
      message: '850',
    })).toMatchObject({
      down_payment: '',
      down_payment_amount: null,
      qualification_complete: true,
    });
  });

  it('uses the dealer-specific visibility minimum while retaining the phone-plus-vehicle route', () => {
    expect(normalizeCollectorInput({
      source: 'fredericksburg',
      real_name: 'QA Customer',
      phone: '+13015550125',
      vehicle_type: 'Honda Civic',
      message: '1200',
    })).toMatchObject({
      down_payment: '',
      down_payment_amount: null,
      qualification_complete: true,
    });

    expect(normalizeCollectorInput({
      source: 'fredericksburg',
      real_name: 'QA Customer',
      phone: '+13015550126',
      vehicle_type: 'Honda Civic',
      message: '1500',
    }).down_payment).toBe('1500');

    expect(normalizeCollectorInput({
      source: 'stafford',
      real_name: 'QA Customer',
      phone: '+13015550127',
      vehicle_type: 'Honda Civic',
      message: '1200',
    }).down_payment).toBe('1200');
  });

  it.each([
    ['Honda Civic 2006', 2006],
    ['Honda Civic 2026', 2026],
  ])('recognizes valid vehicle years only in the 2006-2026 range: %s', (message, year) => {
    expect(normalizeCollectorInput({ message })).toMatchObject({ vehicle_year: year, down_payment: '' });
  });

  it.each(['2005', '1200', '2500', '3000'])('classifies an out-of-range four-digit value as down payment: %s', (message) => {
    expect(normalizeCollectorInput({ vehicle_type: 'Honda Civic', message }).down_payment).toBe(message);
  });

  it('unifies a recognized vehicle year with the vehicle type and rejects a concatenated year amount', () => {
    expect(normalizeCollectorInput({
      vehicle_type: 'Civic 2015',
      message: 'Civic 2015',
      down_payment: '20165',
    })).toMatchObject({
      vehicle_type: 'Civic 2015',
      vehicle_year: 2015,
      down_payment: '',
    });
    expect(normalizeCollectorInput({ message: 'Corolla' }).vehicle_type).toBe('Corolla');
  });

  it('preserves vehicle year alternatives and requested model alternatives', () => {
    const yearOptions = normalizeCollectorInput({
      source: 'fredericksburg',
      channel: 'whatsapp',
      message: 'Toyota runner 2013 o 2014',
    });
    expect(yearOptions).toMatchObject({ vehicle_type: 'Toyota 4Runner 2013 o 2014', vehicle_year: 2013 });

    const modelOptions = normalizeCollectorInput({
      source: 'fredericksburg',
      channel: 'whatsapp',
      message: 'Estoy buscando Honda CRV y también Toyota RAV4',
    });
    expect(modelOptions.vehicle_type).toBe('Honda CR-V o Toyota RAV4');
  });

  it('keeps a WhatsApp Honda Accord alternative when transcription shortens it to acor', () => {
    const transcript = 'Me interesa un sedán\nErnesto\nHonda civic o acor';
    const result = normalizeCollectorInput({
      source: 'lucki',
      channel: 'whatsapp',
      contact_name: 'Ernesto Antonio',
      phone: '+17038897796',
      message: transcript,
      chat_history_log: transcript,
    });

    expect(result.vehicle_type).toBe('Honda Civic o Accord');
  });

  it('normalizes Darryl’s Ford Transit XLT year and later Transit Connect wording', () => {
    const transcript = [
      'Do you have any 2016 Ford transit XLT?',
      'I want to see available vehicles',
      'I seen one in Alexandria, but they didn’t give the address to where the truck was located 2016. It was for $7900. I’m basically looking for a work Truck used willing to pay up to $7500 on the road tax tags and registration can make a deal today',
      'Mileage 130,000 to 150,000 miles',
      '202-627-8741',
      'I don’t read Spanish language',
      'Darryl Corum',
      '__DOWN_PROMPT__',
      'I’m willing to pay $7500 cash that includes everything if it meets my criteria I don’t want any windows in it the transit connector Ford',
      'I’m trying to make a deal right away',
    ].join('\n');
    const result = normalizeCollectorInput({
      source: 'action-cars',
      channel: 'messenger',
      real_name: 'Darryl Corum',
      phone: '+12026278741',
      message: transcript,
      chat_history_log: transcript,
    });

    expect(result).toMatchObject({
      vehicle_year: 2016,
      down_payment: 'Pagara en cash / de contado',
      purchase_timeline: 'today',
    });
    expect(result.vehicle_type).toBe('Ford Transit XLT o Ford Transit Connect 2016');
  });

  it('combines model requests sent in separate WhatsApp messages', () => {
    const inboundMessages = ['BUSCO UNA SUV', 'Toyota highlander', 'O honda crv', '2500$'].join('\n');
    const result = normalizeCollectorInput({
      source: 'stafford',
      channel: 'whatsapp',
      phone: '+18048339050',
      message: inboundMessages,
      chat_history_log: inboundMessages,
      vehicle_transcript: inboundMessages,
    });

    expect(result).toMatchObject({
      vehicle_type: 'Toyota Highlander o Honda CR-V',
      down_payment: '2500',
      phone: '+18048339050',
    });
  });

  it.each([
    ['Toyota 4Runner 2013 a 2015', 'Toyota 4Runner 2013 - 2015', 2013],
    ['Honda CRV 2019 2021', 'Honda CR-V 2019 - 2021', 2019],
  ])('preserves a vehicle year range: %s', (message, vehicle_type, vehicle_year) => {
    expect(normalizeCollectorInput({ source: 'fredericksburg', channel: 'whatsapp', message })).toMatchObject({ vehicle_type, vehicle_year });
  });

  it('normalizes the Country Club WhatsApp Luis, Sedan, trade-in, and approximate $1,000 exchange', () => {
    const transcript = [
      '*Headline:* 💰 Hasta $700 de ayuda',
      '*Source URL:* https://fb.me/cyWjnQiwd',
      'Hola',
      'Sedan',
      'Luis',
      'Tengo un carro para dar y unos 700 a mil',
    ].join('\n');
    const result = normalizeCollectorInput({
      source: 'country',
      channel: 'whatsapp',
      contact_name: 'لويس فينتو',
      profile: { name: 'لويس فينتو' },
      phone: '+12277259260',
      message: transcript,
      chat_history_log: transcript,
    });

    expect(result).toMatchObject({
      real_name: 'Luis',
      vehicle_type: 'Sedan',
      down_payment: '1000 + trade-in',
      down_payment_amount: 1000,
    });
  });

  it('does not treat the Messenger dealer vehicle menu as the buyer choice when they ask for a call', () => {
    const transcript = [
      '¿Qué tipos de autos están incluidos?',
      'Podemos ayudarle a encontrar un sedán, SUV o camioneta. ¿Qué tipo de vehículo está buscando?',
      'Mándame su número para llamar',
      '¡Claro! Un especialista de Koons Culpeper le puede proporcionar el número y más detalles. ¿Cuál es el mejor número para que le llamen?',
      '5406074419',
      'Bueno',
    ].join('\n');
    const result = normalizeCollectorInput({
      source: 'koons-culpeper',
      channel: 'messenger',
      contact_name: 'Abe ZN',
      real_name: 'Abe ZN',
      phone: '+15406074419',
      message: transcript,
      chat_history_log: transcript,
    });

    expect(result).toMatchObject({
      vehicle_type: ADVISOR_HANDOFF_VEHICLE,
      advisor_handoff_requested: true,
      qualification_step: 'complete',
      qualification_complete: true,
      missing_qualification: [],
    });

    const explicitChoice = normalizeCollectorInput({
      source: 'koons-culpeper',
      channel: 'messenger',
      contact_name: 'Abe ZN',
      real_name: 'Abe ZN',
      phone: '+15406074419',
      message: transcript.replace('Mándame su número para llamar', 'Sedan\nMándame su número para llamar'),
      chat_history_log: transcript.replace('Mándame su número para llamar', 'Sedan\nMándame su número para llamar'),
    });
    expect(explicitChoice.vehicle_type).toBe('Sedan');
  });

  it('keeps Franklin Avila’s Sedan year range and both ends of his down-payment range', () => {
    const transcript = [
      'Quiero financiar un auto',
      '¡Hola! Te saludamos de Arlington Motors. ¿Qué tipo de vehículo te gustaría tener? ¿Un sedán, un SUV o una troca?',
      'Un sedán del 2017 a 2020',
      '¡Excelente elección! Sí contamos con opciones de sedán. ¿A qué número podemos enviarte nuestro inventario e información sobre modelos del 2017 al 2020?',
      '2028179570',
      'Para los sedanes requerimos entre $1000 y $1500 de enganche. ¿Con cuánto contarías tú para el enganche?',
      'Con 1500 o 2000$ pero no tengo buen crédito',
      'Solo estoy mirando para decidir comprar uno y los pagos como serían',
      'Po eso quiero saber cuánto serían los pagos por letras y si por mes o por quincena',
      'Si me decido puede ser esta semana',
    ].join('\n');
    const result = normalizeCollectorInput({
      source: 'arlington',
      channel: 'messenger',
      contact_name: 'Franklin Avila',
      real_name: 'Franklin Avila',
      phone: '+12028179570',
      message: transcript,
      chat_history_log: transcript,
    });

    expect(result).toMatchObject({
      vehicle_type: 'Sedan 2017 - 2020',
      down_payment: '1500 a 2000',
      down_payment_amount: 2000,
      purchase_timeline: 'esta semana',
    });
  });

  it('ignores Alpha ad metadata and classifies “Tacoma es cash” as cash purchase', () => {
    const transcript = [
      '*Headline:* Tu próxima troca desde $2,000 de inicial 🚘',
      '*Source URL:* https://fb.me/55Y5z953y',
      '¡Hola! Quiero más información',
      'Opportunity created',
      'Tacoma es cash',
    ].join('\n');
    const result = normalizeCollectorInput({
      source: 'alpha',
      channel: 'whatsapp',
      contact_name: '🖤',
      phone: '+15717369664',
      message: transcript,
      chat_history_log: transcript,
    });

    expect(result).toMatchObject({
      vehicle_type: 'Tacoma',
      down_payment: 'Pagara en cash / de contado',
      down_payment_amount: null,
    });
  });

  it('keeps Everett Wilson’s Sedan or SUV choice and recognizes tomorrow as ASAP', () => {
    const transcript = [
      '⚡ I have the downpayment!',
      '⭐ I have ID + Bank Account',
      'Thanks for letting me know! What type of vehicle are you looking for: Sedan, SUV or Truck?',
      'Sedan or Suv',
      'Great, a sedan or SUV! What’s the best phone number to reach you?',
      '4349069874',
      'When are you planning to buy?',
      'Tomorrow',
        'I have $2,000',
    ].join('\n');
    const result = normalizeCollectorInput({
      source: 'fredericksburg',
      channel: 'messenger',
      contact_name: 'Everett Wilson',
      real_name: 'Everett Wilson',
      phone: '+14349069874',
      message: transcript,
      chat_history_log: transcript,
    });

    expect(result).toMatchObject({
      vehicle_type: 'sedan or SUV',
      purchase_timeline: 'today',
        down_payment: '2000',
        down_payment_amount: 2000,
    });
  });

  it('normalizes Josselin Sanchez as buying next month without losing her Sedan or $1,500 down payment', () => {
    const transcript = [
      'Josselin Sánchez',
      'Sedan normal',
      '1,000',
      '1500',
      'El mes que viene',
      'Si',
      'Todos los días después de las 4:30',
    ].join('\n');
    const result = normalizeCollectorInput({
      source: 'stafford',
      channel: 'whatsapp',
      contact_name: 'Josselin Sanchez',
      real_name: 'Josselin Sanchez',
      phone: '+14086077954',
      message: transcript,
      chat_history_log: transcript,
    });

    expect(result).toMatchObject({
      real_name: 'Josselin Sanchez',
      vehicle_type: 'Sedan',
      down_payment: '1500',
      purchase_timeline: 'próximo mes',
    });
  });

  it('keeps Leydis’s requested SUV separate from the Honda trade-in and recognizes pay checks as income proof', () => {
    const transcript = [
      'Hola tengo una ven honda del 2012 que la quisiera dar de Dow payment ?? Me interesaría un carro menos de 20 mil',
      'La aplicación sería a nombre de mi Esposo Igor Vargas el tiene mal crédito',
      'Es correcto SUV el auto que busco',
      'Bueno para serte sincera lo que busco es dar la Honda de enganche sin dar dinero que la valoren la ven como el enganche',
      'Me puedes mandar el lik para ver todo los autos que tienes y te mando si me gusta alguna y podemos comenzar con el proceso te parece?',
      'Esta semana',
      'Tengo cheque de pagos',
      'Y la licencia',
      'Si',
    ].join('\n');
    const result = normalizeCollectorInput({
      source: 'stafford',
      channel: 'whatsapp',
      contact_name: 'Leydis',
      real_name: 'Leydis',
      phone: '+12022929883',
      message: transcript,
      chat_history_log: transcript,
    });

    expect(result).toMatchObject({
      real_name: 'Leydis',
      vehicle_type: 'SUV',
      down_payment: 'trade-in',
      purchase_timeline: 'esta semana',
      identification: 'yes',
      has_income_proof: 'yes',
    });
    expect(result.documents).toContain('proof of income: yes');
    expect(result.vehicle_type).not.toMatch(/Honda/);
  });
});
