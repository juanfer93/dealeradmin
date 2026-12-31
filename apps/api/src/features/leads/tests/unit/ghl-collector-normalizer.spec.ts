import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const body = readFileSync(resolve(__dirname, '../../domain/ghl-collector-normalizer.js'), 'utf8');
const sourceModules = [
  '01-runtime-text.js',
  '02-contact-memory.js',
  '03-vehicle.js',
  '04-contact-flow.js',
  '05-qualification-pipeline.js',
].map((fileName) => readFileSync(resolve(__dirname, '../../domain/ghl-collector-normalizer/source/modules', fileName), 'utf8').trim());
const execute = (inputData: Record<string, unknown>) => new Function('inputData', body)(inputData) as Record<string, any>;

describe('HighLevel collector custom-code normalizer', () => {
  it.each([
    ['I want a car. I have proof of income. What do I need?', 'Quiero una camioneta\nTengo cuenta bancaria\nVoy a pagar en cash', 'es'],
    ['Quiero una camioneta. Tengo cuenta bancaria y prueba de ingresos.', 'I want a truck\nI have a bank account\nCash', 'en'],
  ])('follows a buyer language change when normalizing cash in Custom Code', (history, recent, language) => {
    const transcript = `${history}\n${recent}`;
    const result = execute({ message: recent.split('\n').at(-1), chat_history_log: transcript, vehicle_transcript: transcript, down_payment: 'cash' });
    expect(result.qualification_progress).toMatchObject({ language });
    expect(result.down_payment).toBe('Pagara en cash / de contado');
  });
  it('keeps a small RV as the requested vehicle in Custom Code', () => {
    const result = execute({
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
  it('keeps the standalone entrypoint generated from the maintainable source', () => {
    expect(body).toContain('Generated GHL Custom Code entrypoint.');
    for (const sourceModule of sourceModules) expect(body).toContain(sourceModule);
    expect(body).not.toMatch(/(^|\n)\s*import\s|\brequire\s*\(/);
  });

  it('marks a buyer who asks to see models and prices as exploring options without changing other normalized details', () => {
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

    expect(execute({
      source: 'arlington',
      channel: 'whatsapp',
      real_name: 'Danny',
      phone: '+12405736525',
      vehicle_type: 'Honda Civic o Toyota Corolla',
      down_payment: '1500',
      message: 'Quiero ver los modelos y los precios de eso voy a ver si compro',
      chat_history_log: transcript,
    })).toMatchObject({
      real_name: 'Danny',
      phone: '+12405736525',
      vehicle_type: expect.stringMatching(/Honda Civic.*Toyota Corolla/i),
      down_payment: '1500',
      purchase_timeline: 'explorando opciones',
    });
  });

  it('keeps Tavox exploring RAV4 photos instead of a stale ASAP timeline', () => {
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
    const result = execute({
      source: 'stafford', channel: 'whatsapp', contact_name: 'Tavox', real_name: 'Gustavo',
      phone: '+18047019747', vehicle_type: 'RAV4 2013 - 2020',
      message: 'Ok espero', chat_history_log: transcript,
      purchase_timeline: 'lo más pronto posible',
      qualification_memory: 'real_name: Gustavo; vehicle: RAV4 2013 - 2020; timeline: lo más pronto posible',
    });

    expect(result.purchase_timeline).toBe('explorando opciones');
    expect(result.qualification_memory).not.toMatch(/lo m[aá]s pronto posible/i);
    expect(execute({ message: 'Buenas ando en búsqueda de una RAV4 del 2013 al 2020' }).purchase_timeline).toBe('');
  });

  it('normalizes the Stafford Josselin purchase month and keeps the Sedan classification', () => {
    const transcript = [
      'Josselin Sánchez',
      'Sedan normal',
      '1,000',
      '1500',
      'El mes que viene',
      'Si',
      'Todos los días después de las 4:30',
    ].join('\n');
    expect(execute({
      source: 'stafford',
      channel: 'whatsapp',
      contact_name: 'Josselin Sanchez',
      real_name: 'Josselin Sanchez',
      phone: '+14086077954',
      down_payment: '1500',
      message: transcript,
      chat_history_log: transcript,
    })).toMatchObject({
      vehicle_type: 'Sedan',
      real_name: expect.stringMatching(/Josselin S[aá]nchez/),
      purchase_timeline: 'próximo mes',
    });
  });

  it('normalizes Leydis’s SUV request, Honda trade-in, and pay checks as income proof', () => {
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
    expect(execute({
      source: 'stafford',
      channel: 'whatsapp',
      contact_name: 'Leydis',
      real_name: 'Leydis',
      phone: '+12022929883',
      down_payment: 'trade-in',
      message: transcript,
      chat_history_log: transcript,
    })).toMatchObject({
      real_name: 'Leydis',
      vehicle_type: 'SUV',
      down_payment: 'trade-in',
      purchase_timeline: 'esta semana',
      identification: 'yes',
      has_income_proof: 'yes',
    });
  });

  it('keeps Clever Díaz’s buying week, down payment, and identification while marking income proof unavailable', () => {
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

    expect(execute({
      source: 'alpha', channel: 'messenger', contact_name: 'Clever Díaz',
      phone: '+15712639578', message: transcript, chat_history_log: transcript,
      qualification_memory: 'vehicle: Dodge Charger; down payment: 1000',
    })).toMatchObject({
      vehicle_type: 'Dodge Charger', down_payment: '1000', purchase_timeline: 'esta semana',
      identification: 'yes', has_identification: 'yes', has_income_proof: 'no',
    });
  });

  it('keeps a concrete purchase date ahead of model browsing intent', () => {
    expect(execute({ message: 'Quiero ver los modelos y comprar este mes' }).purchase_timeline).toBe('este mes');
  });

  it('does not turn the bot’s “buy this week” question into a date when the customer only asks to see options', () => {
    const transcript = [
      'Truck 250',
      "Excellent! Yes, we have truck options available. What's the best phone number to contact you and send you the details?",
      '443 9771363',
      "Perfect. For trucks, the regular down payment starts at $3,000. How much would you have available for the down payment?",
      'Me puedes mandar algunas referencias mas como chevy',
      '¡Claro! Podemos revisar opciones de troca como Chevy. ¿Con cuánto contarías para el enganche?',
      '7000',
      '¡Perfecto, anotado: $7,000 de enganche! ¿Para cuándo te gustaría comprar tu troca: esta semana, este mes o solo estás mirando?',
      'Mandeme opciones',
      'Para ver primero lo que tienen',
    ].join('\n');

    expect(execute({
      source: 'fredericksburg',
      channel: 'messenger',
      message: 'Para ver primero lo que tienen',
      chat_history_log: transcript,
    })).toMatchObject({
      purchase_timeline: 'explorando opciones',
      qualification_progress: { language: 'es' },
    });
  });

  it('still captures this week when the customer explicitly states it', () => {
    const result = execute({
      channel: 'messenger',
      message: 'Quiero comprar esta semana',
      chat_history_log: 'When do you want to buy?\nQuiero comprar esta semana',
    });
    expect(result.purchase_timeline).toBe('esta semana');
  });

  it('does not turn a conversational answer or dealer suffix into a buyer name', () => {
    for (const name of [
      'Estoy Entre Ambos',
      'Samantha ede Easterns Motors',
      'Samantha de Easterns Motors',
      'Samantha de Easterns Motors de Easterns Motors',
      'Samantha ede Easterns Motors de Easterns Motors',
    ]) {
      expect(execute({ source: 'easterns', channel: 'messenger', contact_name: name, real_name: name, message: name }).real_name).toBe('');
    }
  });

  it('normalizes pickop to truck and leaves unrelated text unclassified', () => {
    expect(execute({ source: 'easterns', channel: 'messenger', real_name: 'Alfonso Saltos', message: 'pickop' })).toMatchObject({
      real_name: 'Alfonso Saltos',
      vehicle_type: 'truck',
      vehicle_category: 'truck',
    });
    expect(execute({ source: 'easterns', channel: 'messenger', message: 'Estoy entre ambos, no sé cuál.' })).toMatchObject({
      real_name: '',
      vehicle_type: '',
    });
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

    expect(execute({
      source: 'lucki',
      channel: 'whatsapp',
      contact_name: 'Usada',
      message: 'Ramón',
      chat_history_log: transcript,
      phone: '+13367563298',
    }).real_name).toBe('Ramón');
  });

  it('replays the Lucki transcript when the name prompt comes after qualification answers', () => {
    const result = execute({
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
  });

  it('uses the retained WhatsApp name only when the transcript has no real-name answer', () => {
    expect(execute({
      source: 'lucki',
      channel: 'whatsapp',
      contact_name: 'Y Viendo El Beiculo',
      profile: { name: 'Y Viendo El Beiculo' },
      message: 'Ramón',
      chat_history_log: '__NAME_PROMPT__\nSi me puedes mandar los modelos\nRamón',
    }).real_name).toBe('Ramón');

    expect(execute({
      source: 'lucki',
      channel: 'whatsapp',
      contact_name: '(Lead sin nombre)',
      profile: { name: 'Noo' },
      message: 'Honda Civic',
      chat_history_log: 'Honda Civic\n1000',
    }).real_name).toBe('Noo');

    expect(execute({
      source: 'alpha',
      channel: 'whatsapp',
      contact_name: 'Alpha Buyer',
      profile: { name: 'Alpha Buyer' },
      message: 'Honda Civic',
      chat_history_log: 'Honda Civic\n1000',
    }).real_name).toBe('Alpha Buyer');
  });

  it('uses the native WhatsApp name instead of vehicle answers', () => {
    const result = execute({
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

  it('does not fall back to rejected WhatsApp reply text', () => {
    for (const contactName of ['Exacto', 'Excelente Señorita', 'Me Interesa Un Sedán', 'Dnd Enabled By Customer']) {
      expect(execute({
        source: 'alpha',
        channel: 'whatsapp',
        contact_name: contactName,
        profile: { name: contactName },
        message: contactName,
        chat_history_log: contactName,
      }).real_name).toBe('');
    }
  });

  it('keeps the declared WhatsApp name when the contact label is a rejected reply', () => {
    expect(execute({
      source: 'alpha',
      channel: 'whatsapp',
      contact_name: 'Exacto',
      profile: { name: 'Exacto' },
      message: 'Mi nombre es Carlos Mendoza',
      chat_history_log: 'Exacto\nMi nombre es Carlos Mendoza',
    }).real_name).toBe('Carlos Mendoza');
  });

  it.each(['Para Aprobar', 'Precio', 'Nose Depende Cuánto Pidan'])('rejects Lucki qualification text as a WhatsApp name: %s', (value) => {
    expect(execute({
      source: 'lucki',
      channel: 'whatsapp',
      contact_name: value,
      real_name: value,
      message: value,
      chat_history_log: value,
      phone: '+15402569357',
    }).real_name).toBe('');
  });

  it.each(['Exacto', 'Stop', 'Licencia y Social', 'Licencia y Tax Id', 'Estaré Pendiente', 'Pero Madame Fotos'])('rejects qualification text as a WhatsApp name in Custom Code: %s', (value) => {
    expect(execute({
      source: 'lucki',
      channel: 'whatsapp',
      contact_name: value,
      real_name: value,
      message: value,
      chat_history_log: value,
      phone: '+13013059391',
    }).real_name).toBe('');
  });

  it('strips the conversational Abla prefix and rejects a vehicle sentence as a name in Custom Code', () => {
    expect(execute({
      source: 'country',
      channel: 'whatsapp',
      contact_name: 'Abla Jose Angel',
      message: 'Abla Jose Angel',
      chat_history_log: 'Troca\nAbla Jose Angel',
      phone: '+15714665383',
    }).real_name).toBe('Jose Angel');

    expect(execute({
      source: 'lucki',
      channel: 'whatsapp',
      contact_name: 'Es Un Subaru',
      message: 'Es un Subaru',
      chat_history_log: 'BUSCO UN SEDAN\nEs un Subaru',
      phone: '+18188446986',
    })).toMatchObject({ real_name: '', vehicle_type: 'Subaru' });
  });

  it('removes bot filler from the Mazda vehicle label while preserving the year in Custom Code', () => {
    expect(execute({
      source: 'lucki',
      channel: 'whatsapp',
      contact_name: 'Licencia y Social',
      real_name: 'Migue',
      vehicle_type: 'Mazda ¡Claro 2018',
      message: 'Miguel',
      chat_history_log: 'BUSCO UNA SUV\nUna año 2018 a 2020\nLicencia y social\nMiguel',
      phone: '+14072363806',
    })).toMatchObject({ real_name: 'Miguel', vehicle_type: 'SUV 2018', vehicle_year: 2018 });
  });

  it('keeps the Mazda numeric model without trailing conversational wording', () => {
    expect(execute({
      source: 'lucki',
      channel: 'messenger',
      contact_name: 'Disculpe son un dealer',
      message: 'Mazda 300 estaria bien que cuante con Android auto nada mas',
      chat_history_log: 'Mazda 300 estaria bien que cuante con Android auto nada mas',
      phone: '+14433192084',
    })).toMatchObject({ real_name: '', vehicle_type: 'Mazda 300' });
  });

  it('does not treat Estoy as a Stafford WhatsApp name', () => {
    expect(execute({
      source: 'stafford',
      channel: 'whatsapp',
      contact_name: 'Estoy',
      message: 'Estoy',
      chat_history_log: 'Estoy',
      phone: '+1571673468',
    }).real_name).toBe('');
  });

  it('prefers the later Stafford WhatsApp name over a conversational profile label', () => {
    const result = execute({
      source: 'stafford',
      channel: 'whatsapp',
      contact_name: 'Estoy',
      message: 'Me puedes marcar con un asesor directo',
      chat_history_log: ['Estoy trabajando luego chat', '¿Cómo te llamas?', 'Alfredo Linares Pérez', 'Honda Civic 2013'].join('\n'),
      phone: '+15716734684',
    });

    expect(result).toMatchObject({ real_name: 'Alfredo Linares Pérez', vehicle_type: 'Honda Civic 2013' });
  });

  it('normalizes the phonetic Durango transcription in the standalone GHL entrypoint', () => {
    expect(execute({
      channel: 'messenger',
      message: 'Dodge darango',
      chat_history_log: 'Dodge darango',
      phone: '+15405607865',
    }).vehicle_type).toBe('Dodge Durango');
  });

  it('reconstructs Juan Arias Tacoma evidence from the complete transcript', () => {
    const result = execute({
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
      down_payment: '1500',
    });
  });

  it('keeps a Tacoma model after a Spanish truck category', () => {
    expect(execute({
      source: 'arlington',
      channel: 'messenger',
      phone: '+19319223125',
      message: 'Necesito una troquita tacoma tendrán de esas',
      chat_history_log: 'Necesito una troquita tacoma tendrán de esas',
    }).vehicle_type).toBe('Tacoma');
  });

  it('uses the workflow prompt marker to normalize an uncertain down-payment answer', () => {
    expect(execute({
      source: 'fredericksburg',
      channel: 'messenger',
      message: 'Quizás 1500',
      chat_history_log: '__DOWN_PROMPT__\nQuizás 1500',
    }).down_payment).toBe('1500');
  });

  it('promotes a complete qualification memory without custom fields', () => {
    const result = execute({
      real_name: 'QA Customer',
      phone: '+13015550123',
      qualification_memory: 'vehicle_type = SUV\ndown_payment: 2000\ndocuments: driver license, proof of income\npurchase_timeline: this week\nbank_account: yes',
    });
    expect(result).toMatchObject({
      vehicle_type: 'SUV',
      down_payment: '2000',
      purchase_timeline: '',
      identification: 'yes',
      has_income_proof: 'yes',
      qualification_complete: true,
      qualification_source: 'qualification_memory',
      missing_qualification: [],
    });
  });

  it('normalizes the Action Messenger midsize answer from Marcus Snell', () => {
    const result = execute({
      source: 'action-cars',
      channel: 'messenger',
      real_name: 'Marcus Snell',
      phone: '(240) 266-6377',
      message: '240-266-6377',
      chat_history_log: 'Do you guys work with all credit or programs?\nDo you offer financing options?\nMidsize\n240-266-6377',
    });

    expect(result).toMatchObject({
      vehicle_type: 'midsize',
      vehicle_category: 'sedan',
      qualification_complete: true,
      dealeradmin_send_now: true,
      missing_qualification: [],
    });
  });

  it.each([
    ['carro economico', 'Sedan'],
    ['carros económicos', 'Sedan'],
    ['economical car', 'Sedan'],
    ['Camaros', 'Camaro'],
    ['Cadillac if you have one in stock', 'Cadillac'],
    ['Raw four', 'RAV4'],
    ['Rave four', 'RAV4'],
    ['Ttoca', 'truck'],
    ['unatroca', 'truck'],
    ['dumtruck', 'truck'],
  ])('canonicalizes %s as %s in the deployed Custom Code body', (vehicle, expected) => {
    const result = execute({
      channel: 'messenger',
      message: vehicle,
      vehicle_type: vehicle,
      chat_history_log: vehicle,
    });

    expect(result.vehicle_type).toBe(expected);
  });

  it('does not let a later image interpretation overwrite the requested vehicle', () => {
    const result = execute({
      channel: 'messenger',
      message: '[image interpretation]\nimage description: "bmw"',
      chat_history_log: 'Dodge Durango\n[image interpretation]\nimage description: "bmw"',
    });

    expect(result.vehicle_type).toBe('Dodge Durango');
  });

  it('does not carry a stale custom-field year after a new vehicle answer', () => {
    const result = execute({
      channel: 'messenger',
      message: 'Tundra',
      chat_history_log: 'Tundra',
      vehicle_type: 'truck 2008',
    });

    expect(result.vehicle_type).toBe('Tundra');
    expect(result.vehicle_year).toBeNull();
  });

  it('defaults English and Spanish indecision to Sedan while preserving explicit vehicles', () => {
    const english = execute({
      source: 'action-cars',
      channel: 'messenger',
      real_name: 'Tom C Cordwell',
      message: '814 603 0494',
      chat_history_log: 'What vehicles are eligible?\nAnything you got\n814 603 0494',
    });
    const spanish = execute({
      source: 'action-cars',
      channel: 'messenger',
      real_name: 'Comprador indeciso',
      message: '814 603 0494',
      chat_history_log: 'No sé qué carro quiero\n814 603 0494',
    });
    const explicit = execute({
      source: 'action-cars',
      channel: 'messenger',
      real_name: 'Vehicle Buyer',
      message: 'I am not sure anymore',
      chat_history_log: 'Toyota Tacoma\nI am not sure anymore\n814 603 0494',
    });

    expect(english).toMatchObject({ vehicle_type: 'Sedan', qualification_complete: true, missing_qualification: [] });
    expect(spanish).toMatchObject({ vehicle_type: 'Sedan', qualification_complete: true, missing_qualification: [] });
    expect(explicit.vehicle_type).toBe('Toyota Tacoma');
  });

  it('normalizes Spanish turismo passenger wording to Sedan', () => {
    const result = execute({
      source: 'fredericksburg-2',
      channel: 'messenger',
      real_name: 'Ez Arnd',
      phone: '+12409700122',
      message: '2409700122',
      chat_history_log: '¿Cuál es el proceso de compra?\nPues un turismo para viajar al trabajo\n2409700122',
      vehicle_type: 'Quiere hablar con un asesor',
    });

    expect(result).toMatchObject({
      vehicle_type: 'Sedan',
      vehicle_category: 'sedan',
      missing_qualification: [],
    });
  });

  it('preserves Toi/Moisés Stafford WhatsApp qualification memory', () => {
    const result = execute({
      source: 'stafford',
      channel: 'whatsapp',
      contact_name: 'Toi',
      phone: '+15715550123',
      message: 'Esta semana',
      chat_history_log: 'Quiero financiar un auto!\nMoisés\nBuenos días. Quería ver los modelos que tiene Andas Yvis SI, si me puedo montar por favor, algunas fotos para lograr verlos.\n1500\nEsta semana',
      qualification_memory: 'real_name: Moisés; vehicle: Quiere hablar con un asesor; down payment: 1500',
    });

    expect(result).toMatchObject({
      vehicle_type: 'Honda Civic',
      vehicle_category: 'sedan',
      qualification_complete: true,
      dealeradmin_send_now: true,
      missing_qualification: [],
    });
  });

  it('repairs a preserved advisor vehicle when GHL later contains a preference such as "I love sedans"', () => {
    const result = execute({
      source: 'action-cars',
      channel: 'messenger',
      real_name: 'Katelyn Borley',
      phone: '+16147830827',
      vehicle_type: 'Quiere hablar con un asesor',
      down_payment: '1000',
      purchase_timeline: 'this week',
      chat_history_log: 'What vehicles are eligible?\nI love sedans\nI am located in Ohio\n6147830827\nI can put 1000 down.\nThis week\nYes',
    });

    expect(result).toMatchObject({
      vehicle_type: 'sedan',
      vehicle_category: 'sedan',
      qualification_complete: true,
      missing_qualification: [],
    });
  });

  it('classifies Robert Schmidt\'s four-door sports-car answer as a sedan', () => {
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
    const result = execute({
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
  });

  it('uses memory to repair stale custom fields and reports both sources', () => {
    const result = execute({
      real_name: 'QA Customer',
      phone: '+13015550123',
      vehicle_type: 'Truck',
      down_payment: '10',
      documents: 'not specified',
      qualification_memory: 'vehicle: SUV; down payment: 2K; documents: ID and proof of income; timeline: today; bank account: yes',
    });
    expect(result).toMatchObject({
      vehicle_type: 'SUV',
      down_payment: '2000',
      purchase_timeline: '',
      identification: 'yes',
      has_income_proof: 'yes',
      qualification_complete: true,
      qualification_source: 'both',
    });
  });

  it('does not promote a campaign-button suffix into a down payment', () => {
    const result = execute({ message: 'Quiero mi Auto con Eastern!10', down_payment: '10' });
    expect(result.down_payment).toBe('');
    expect(result.qualification_complete).toBe(false);
  });

  it.each([
    'Quiero mi Auto con Eastern STERLING!',
    'Quiero mi Auto con Eastern BALTIMORE!',
    'Quiero mi Auto con Eastern LAUREL!',
  ])('does not infer trade-in from an Easterns advertising CTA in history: %s', (buttonReply) => {
    const transcript = [buttonReply, 'Tienes un 2014 Toyota Tacoma 4x4?', '3016460540'].join('\n');
    const result = execute({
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

  it('normalizes carro económico to Sedan for WhatsApp and Messenger contacts in Custom Code', () => {
    expect(execute({
      channel: 'whatsapp',
      message: 'Busco un carro economico para esta semana',
    }).vehicle_type).toBe('Sedan');

    expect(execute({
      channel: 'messenger',
      message: 'Busco un carro economico para esta semana',
    }).vehicle_type).toBe('Sedan');
  });

  it('replays Carlitos with the Easterns location from transcript history in Custom Code', () => {
    const result = execute({
      source: 'easterns',
      channel: 'messenger',
      real_name: 'Carlitos Caguana',
      message: '4438392149',
      chat_history_log: 'Quiero mi Auto con Eastern!\nUn auto\nPequeño\nMe puede mandar fotos para chequiar\nBaltimore\n4438392149',
    });

    expect(result).toMatchObject({
      phone: '+14438392149',
      vehicle_type: 'Sedan',
      customer_location: 'Baltimore',
      qualification_complete: true,
      missing_qualification: [],
    });
  });

  it.each(['Bomltimo', 'baltimor', 'baltmore', 'baltimroe', 'balitmore', 'baltimre', 'baltimorre', 'baltimoro', 'balitmor', 'baltimo'])('canonicalizes Easterns Baltimore spelling variant %s for the locations lookup in Custom Code', (message) => {
    expect(execute({
      source: 'easterns',
      channel: 'messenger',
      real_name: 'Javier Rodriguez',
      phone: '+13016134765',
      vehicle_type: 'truck',
      message,
    })).toMatchObject({
      customer_location: 'Baltimore',
      qualification_step: 'complete',
      qualification_complete: true,
    });
  });

  it('does not apply fuzzy Baltimore correction outside Easterns in Custom Code', () => {
    expect(execute({
      source: 'fredericksburg',
      channel: 'messenger',
      phone: '+13016134765',
      vehicle_type: 'truck',
      message: 'Bomltimo',
    }).customer_location).toBe('');
  });

  it('keeps Millersville outside the Baltimore fuzzy correction used by its round robin in Custom Code', () => {
    expect(execute({
      source: 'easterns-millersville',
      channel: 'messenger',
      phone: '+13016134765',
      vehicle_type: 'truck',
      message: 'Bomltimo',
    }).customer_location).toBe('');
  });

  it('normalizes comma-separated grouped phone evidence from Ruben in Custom Code', () => {
    const result = execute({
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

  it('keeps a Stafford lead with an emoji or missing GHL name', () => {
    const result = execute({
      source: 'stafford',
      channel: 'whatsapp',
      contact_name: '🤷🏻‍♂️',
      phone: '(703) 229-7352',
      message: 'Ahorasi',
      chat_history_log: 'Quiero financiar un auto\n🤷🏻‍♂️\nAhorasi',
    });

    expect(result).toMatchObject({
      phone: '+17032297352',
      vehicle_type: 'Quiere hablar con un asesor',
      qualification_complete: false,
    });
    // The collector may use the only inbound text as a temporary identity;
    // the service still persists the lead with its neutral fallback when GHL
    // supplies only an emoji/blank contact name.
    expect(result.real_name).toBe('Ahorasi');
  });

  it('removes a WhatsApp greeting prefix from a Stafford contact name', () => {
    const result = execute({
      source: 'stafford',
      channel: 'whatsapp',
      contact_name: 'Hola Le Saluda Calixto',
      message: 'Quiero una SUV',
    });

    expect(result.real_name).toBe('Calixto');
  });

  it('removes a bare greeting from a Stafford contact name in Custom Code', () => {
    expect(execute({
      source: 'stafford',
      channel: 'whatsapp',
      contact_name: 'Hola Manuel Cordero',
      message: 'Busco una CR-V',
    }).real_name).toBe('Manuel Cordero');
  });

  it('rejects temporal replies and generic MKT labels as WhatsApp names in Custom Code', () => {
    expect(execute({ channel: 'whatsapp', contact_name: 'MKT', message: 'Mañana' }).real_name).toBe('');
  });

  it('prefers the latest explicit WhatsApp name when an earlier reply is truncated', () => {
    expect(execute({
      channel: 'whatsapp',
      contact_name: 'MKT',
      message: 'Si. Solo whasap',
      chat_history_log: 'Mañana\nJos\nJose\nSi. Solo whasap',
    }).real_name).toBe('Jose');
  });

  it('does not discard an Easterns lead when GHL marks it stop bot', () => {
    const result = execute({
      source: 'easterns',
      channel: 'messenger',
      real_name: 'Jose Barahona',
      phone: '(571) 421-4544',
      tags: 'stop bot',
      message: 'no gracias',
      chat_history_log: 'Jose Barahona\nsedan\nno gracias\n5714214544',
    });

    expect(result).toMatchObject({
      real_name: 'Jose Barahona',
      phone: '+15714214544',
      qualification_complete: false,
    });
  });

  it('normalizes Kathy Warren from Easterns Frederick when the vehicle is in narrative text', () => {
    const result = execute({
      source: 'easterns-frederick',
      channel: 'messenger',
      real_name: 'Kathy Warren',
      phone: '(717) 404-1201',
      message: 'Dobyou have any locations in W Va??',
      chat_history_log: [
        'Can someone with a repo on their credit report get a vehicle??',
        'It’s my daughter who’s vehicle may not last much longer, it has over 250,000 miles on it & costs alot to repair right now. She’s the 1 with a repo from about 3 1/2 - 4 yrs ago.',
        'She has 3 kids, so she needs an SUV',
        'Do you have your job is your credit They both work full time',
        'They also have NO down payment available',
        'I guess just send it to me, & I’ll inform her',
        'Please, no phone calls, I work f/t with Uber Eats.',
        'Dobyou have any locations in W Va??',
      ].join('\n'),
    });

    expect(result).toMatchObject({
      real_name: 'Kathy Warren',
      phone: '+17174041201',
      vehicle_type: 'SUV',
      down_payment: 'No down payment',
      qualification_complete: true,
      missing_qualification: [],
    });
  });

  it('normalizes Sharon Yates from Easterns Frederick without filtering the stop bot tag', () => {
    const result = execute({
      source: 'easterns-frederick',
      channel: 'messenger',
      real_name: 'Sharon Yates',
      phone: '(240) 458-8934',
      tags: 'stop bot',
      message: 'Thanks',
      chat_history_log: [
        "Hello. I'm sorry. I don't understand spanish.",
        'An suv',
        'Preferably an Armada or infinity qx55',
        '$3000',
        'My credit falls into the bad category. I am looking to buy in a month once I have some pay stubs.',
        'I have an id but not proof of income. Thats the only reason I want to wait a month. I get my 1st check from my new job on the 23rd.',
        'Thanks',
      ].join('\n'),
    });

    expect(result).toMatchObject({
      real_name: 'Sharon Yates',
      phone: '+12404588934',
      vehicle_type: 'Armada',
      down_payment: '3000',
      identification: 'yes',
      has_income_proof: 'no',
      qualification_complete: true,
      missing_qualification: [],
    });
  });

  it('repairs the Culpeper Toyota Tundra transcription before advisor fallback', () => {
    const result = execute({
      source: 'koons-culpeper',
      channel: 'messenger',
      real_name: 'Lucas Benavides',
      phone: '(703) 434-2184',
      message: 'esta semana',
      chat_history_log: [
        'hola busco una toyata tandra',
        '703 434 2184',
        'yo ya ando el cheke de banco del neyvi',
        'de 30mil',
        'esta semana',
      ].join('\n'),
    });

    expect(result).toMatchObject({
      real_name: 'Lucas Benavides',
      phone: '+17034342184',
      vehicle_type: 'Toyota Tundra',
    });
    expect(result.vehicle_type).not.toBe('Quiere hablar con un asesor');
  });

  it('replays Jose Luis Salcedo Toyota Runner wording as a 4Runner in Custom Code', () => {
    const transcript = [
      'Buenos días, bueno quería que me diera una información para ver si tenían Toyota Runner del 2016 o 217-1819 20 alguno de esos modelos',
      '8435311632',
    ].join('\n');

    expect(execute({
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

  it('replays Rosali Saravia raw4 wording as RAV4 in Custom Code', () => {
    const transcript = [
      'Estoy buscando un raw4',
      '202 5092809',
      'Es mi número de cell',
      'Hablo español',
      'En laurel, Maryland',
    ].join('\n');

    expect(execute({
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
      customer_location: 'laurel',
    });
  });

  it('replays the spoken rava variant with its vehicle year in Custom Code', () => {
    expect(execute({
      source: 'fredericksburg-2',
      channel: 'messenger',
      real_name: 'Nati de Leon',
      phone: '+14847193424',
      message: 'Una rava de 2020',
    })).toMatchObject({
      real_name: 'Nati de Leon',
      phone: '+14847193424',
      vehicle_type: 'RAV4 2020',
      vehicle_year: 2020,
      qualification_complete: true,
    });
  });

  it.each([
    '4Runner',
    '4runner',
    '4 Runner',
    '4-runner',
    '4-Runner',
    '4runer',
    '4 runer',
    '4-runer',
    '4Runners',
    '4 runners',
    'four runner',
    'four-runner',
    'for runner',
    'for-runner',
    'for runer',
    'for-runer',
  ])('repairs the Culpeper 4Runner transcription variant "%s" before advisor fallback', (vehicleReply) => {
    const result = execute({
      source: 'koons-culpeper',
      channel: 'messenger',
      real_name: 'Roberto Huertas',
      phone: '7577357377',
      message: '7577357377',
      chat_history_log: `¿Qué documentos necesito?\n${vehicleReply}\n7577357377`,
    });

    expect(result).toMatchObject({
      real_name: 'Roberto Huertas',
      phone: '+17577357377',
      vehicle_type: '4Runner',
    });
    expect(result.vehicle_type).not.toBe('Quiere hablar con un asesor');
    expect(result.missing_qualification).not.toContain('vehicle_type');
  });

  it.each([
    ['Alicia Torres', '4runer', '7577357001'],
    ['Brandon Reed', '4 Runner', '7577357002'],
    ['Carla Nguyen', '4-runner', '7577357003'],
    ['Diego Morales', 'four runner', '7577357004'],
    ['Fatima Khan', 'for runer', '7577357005'],
    ['Jorge Miller', '4Runners', '7577357006'],
  ])('normalizes 4Runner variants for independent contact %s', (name, vehicleReply, phone) => {
    const result = execute({
      source: 'koons-culpeper',
      channel: 'messenger',
      real_name: name,
      phone,
      message: phone,
      chat_history_log: `I need vehicle information\n${vehicleReply}\n${phone}`,
    });

    expect(result).toMatchObject({
      real_name: name,
      phone: `+1${phone}`,
      vehicle_type: '4Runner',
    });
    expect(result.vehicle_type).not.toBe('Quiere hablar con un asesor');
  });

  it('normalizes the Culpeper colloquial truck answer Troka', () => {
    const result = execute({
      source: 'koons-culpeper',
      channel: 'messenger',
      contact_name: 'Osman Ali P Guillén',
      phone: '8049250909',
      message: '8049250909',
      chat_history_log: 'Puedo ver el inventario\nTroka\n8049250909',
    });

    expect(result).toMatchObject({
      real_name: 'Osman Ali P Guillén',
      phone: '+18049250909',
      vehicle_type: 'truck',
      qualification_complete: true,
      missing_qualification: [],
    });
  });

  it('classifies Culpeper Chevrolet 250 evidence as a truck', () => {
    const result = execute({
      source: 'koons-culpeper',
      channel: 'messenger',
      real_name: 'Jose Argueta',
      phone: '+12408259829',
      message: 'Mi número 2408259829',
      chat_history_log: 'Habla español\nCamioneta 250 tiene\nBusco una Chevrolet 250\nMi número 2408259829',
    });

    expect(result).toMatchObject({
      vehicle_type: 'Chevrolet 250',
      vehicle_category: 'truck',
      required_down_payment: 3000,
    });
  });

  it('normalizes Stafford "For 250" as a Ford F-250 instead of a down payment', () => {
    const result = execute({
      source: 'stafford',
      channel: 'whatsapp',
      phone: '(703) 229-7352',
      message: 'For 250',
      chat_history_log: 'For 250',
    });

    expect(result).toMatchObject({ vehicle_type: 'F-250', phone: '+17032297352', down_payment: '' });
    expect(result.vehicle_type).not.toBe('Quiere hablar con un asesor');
  });

  it('normalizes the Spanish transcription "ban" as a van', () => {
    const result = execute({
      source: 'fredericksburg-2',
      channel: 'messenger',
      real_name: 'Samuelito Sandoval',
      phone: '+15712685358',
      vehicle_type: 'Quiere hablar con un asesor',
      message: 'Tendrá alguna ban con Rampla para transporte de adulto mayor',
      chat_history_log: 'Tendrá alguna ban con Rampla para transporte de adulto mayor',
    });

    expect(result).toMatchObject({
      real_name: 'Samuelito Sandoval',
      phone: '+15712685358',
      vehicle_type: 'van',
    });
    expect(result.missing_qualification).not.toContain('vehicle_type');
  });

  it('does not treat the Spanish verb phrase "van a llamar" as a vehicle', () => {
    const phrase = 'Para qué me pidieron el número si no me van a llamar';
    const result = execute({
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

  it.each([
    ['U coche 🚗 pequeño', 'Sedan'],
    ['un coche pekeno', 'Sedan'],
    ['auto chico', 'Sedan'],
  ])('normalizes compact-car wording %s to %s in Custom Code', (message, expected) => {
    const result = execute({
      channel: 'messenger',
      message,
      vehicle_type: 'Quiere hablar con un asesor',
    });

    expect(result.vehicle_type).toBe(expected);
    expect(result.qualification_memory).toContain(`vehicle: ${expected}`);
    expect(result.missing_qualification).not.toContain('vehicle_type');
  });

  it('replays Orlando Jones Jr. without losing the suffix, small-car category, or down payment in Custom Code', () => {
    expect(execute({
      source: 'action-cars',
      channel: 'messenger',
      real_name: 'Orlando Jones Jr.',
      phone: '+14102270075',
      message: "I’m looking for a small car that I can use to run back-and-forth to DC on a daily basis from Maryland\nI’m looking for a car $10,000 or less I’ll put down at least 2000 if not pay for the whole thing upfront",
    })).toMatchObject({
      real_name: 'Orlando Jones Jr',
      phone: '+14102270075',
      vehicle_type: 'Sedan',
      vehicle_year: null,
      down_payment: '2000',
    });
    expect(execute({ source: 'action-cars', channel: 'messenger', message: 'Busco un carro pequeño' }).vehicle_type).toBe('Sedan');
  });

  it('normalizes Stafford WhatsApp "Algo económico" to Sedan during reconciliation', () => {
    expect(execute({
      source: 'stafford',
      channel: 'whatsapp',
      phone: '+19392249226',
      vehicle_type: 'Quiere hablar con un asesor',
      message: 'Gabriel Centeno\nAlgo económico\nNormal\n1,000 máximo\nPuerto Rico\nSi\nEsta semana semana me encuentro en Fayetteville NC',
      chat_history_log: 'Gabriel Centeno\nAlgo económico\nNormal\n1,000 máximo\nPuerto Rico\nSi\nEsta semana semana me encuentro en Fayetteville NC',
    })).toMatchObject({ vehicle_type: 'Sedan', previous_financing: 'yes', down_payment_sufficient: false });
  });

  it('normalizes Stafford WhatsApp "Camionetq" as a truck in Custom Code', () => {
    expect(execute({
      source: 'stafford',
      channel: 'whatsapp',
      phone: '+12406882096',
      real_name: 'Manuel',
      message: 'Manuel\nCamionetq\nE financiado en otro lugar\n2000\nEste mes',
      chat_history_log: 'Manuel\nCamionetq\nE financiado en otro lugar\n2000\nEste mes',
    })).toMatchObject({
      real_name: 'Manuel',
      vehicle_type: 'truck',
      required_down_payment: 3000,
      down_payment: '2000',
      down_payment_sufficient: false,
    });
  });

  it.each([
    ['1000', '1000'],
    ['2000', '2000'],
    ['3000', '3000'],
    ['3 mil', '3000'],
    ['Tengo 2 mil', '2000'],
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
  ])('normalizes down-payment spelling %s in Custom Code', (message, expected) => {
    expect(execute({ message }).down_payment).toBe(expected);
  });

  it('keeps the full "Tengo 2 mil" amount when the transcript also contains a phone', () => {
    const result = execute({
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
      qualification_step: 'complete',
    });
  });

  it('separates a vehicle year from down payment when GHL repeats the year in custom fields', () => {
    expect(execute({
      source: 'fredericksburg',
      channel: 'messenger',
      vehicle_type: '2018 Honda Accord',
      down_payment: '2018',
      message: 'I can put 1000 down',
      chat_history_log: 'I can put 1000 down',
    })).toMatchObject({
      vehicle_year: 2018,
      down_payment: '',
      down_payment_amount: null,
    });
  });

  it('keeps the minimum as additive evidence without blocking the common flow', () => {
    const result = execute({
      source: 'fredericksburg',
      channel: 'messenger',
      real_name: 'QA Customer',
      phone: '+15405550123',
      message: 'Toyota Corolla, tengo 1K',
    });
    expect(result).toMatchObject({
      vehicle_type: 'Toyota Corolla',
      vehicle_category: 'sedan',
      required_down_payment: 1500,
      down_payment: '',
      down_payment_sufficient: false,
      qualification_step: 'complete',
      qualification_complete: true,
    });
    expect(result.next_question).toBe('');
  });

  it.each([
    ['stafford', 'whatsapp', 'SUV', 'Sí'],
    ['fredericksburg', 'messenger', 'Toyota Tacoma', 'Yes, I financed a vehicle before'],
  ])('keeps the common qualification complete after financing-history wording: %s', (source, channel, vehicle, answer) => {
    const result = execute({
      source,
      channel,
      phone: '+15405550123',
      real_name: 'QA Buyer',
      message: answer,
      chat_history_log: `QA Buyer\n${vehicle}\n1000`,
      previous_predicted_bot_question: 'Para aplicar a la promoción de $1000 de enganche, ¿anteriormente ya has financiado algún vehículo?',
    });
    expect(result).toMatchObject({
      previous_financing: 'yes',
      qualification_step: 'complete',
    });
    expect(result).toMatchObject(source === 'stafford'
      ? { down_payment: '1000', down_payment_amount: 1000 }
      : { down_payment: '', down_payment_amount: null });
  });

  it('keeps the regular minimum when the financing-history answer is negative in Custom Code', () => {
    expect(execute({
      source: 'stafford',
      channel: 'whatsapp',
      phone: '+15405550123',
      message: 'No',
      chat_history_log: 'Carlos\nTroca\n1000',
      previous_predicted_bot_question: 'Para aplicar a la promoción de $1000 de enganche, ¿anteriormente ya has financiado algún vehículo?',
    })).toMatchObject({
      previous_financing: 'no',
      down_payment: '1000',
      down_payment_amount: 1000,
      down_payment_sufficient: false,
      qualification_step: 'complete',
    });
    expect(execute({
      source: 'stafford',
      channel: 'whatsapp',
      real_name: 'QA Buyer',
      phone: '+15405550123',
      message: 'No',
      chat_history_log: 'QA Buyer\nToyota Tacoma\n1000',
      previous_predicted_bot_question: 'Para aplicar a la promoción de $1000 de enganche, ¿anteriormente ya has financiado algún vehículo?',
    }).next_question).toBe('');
  });

  it.each(['Sí', 'si podria', 'Sí, podría', 'si puedo', 'con este monto', 'Con este monto y no lo identifico', 'ese monto sí lo tengo', 'Claro', 'Yes, I could', 'I can finance 1000', 'Anteriormente financié un vehículo'])('accepts varied affirmative financing-history wording in Custom Code: %s', (answer) => {
    expect(execute({
      source: 'fredericksburg',
      channel: 'messenger',
      real_name: 'QA Buyer',
      phone: '+15405550123',
      message: answer,
      chat_history_log: 'Toyota Tacoma\n1000',
      previous_predicted_bot_question: 'Para aplicar a la promoción de $1000 de enganche, ¿anteriormente ya has financiado algún vehículo?',
    })).toMatchObject({ previous_financing: 'yes', down_payment: '', down_payment_sufficient: false });
  });

  it('does not reuse an old financing question when the current predictor question is about the regular minimum in Custom Code', () => {
    expect(execute({
      source: 'fredericksburg',
      channel: 'messenger',
      real_name: 'QA Buyer',
      phone: '+15405550123',
      message: 'Sí',
      chat_history_log: 'Toyota Tacoma\n1000\nPara aplicar a la promoción de $1000 de enganche, ¿anteriormente ya has financiado algún vehículo?\nSí',
      previous_predicted_bot_question: 'Te comento que el mínimo para este vehículo es de $3000. ¿Crees que podrías conseguir más?',
    })).toMatchObject({ previous_financing: '', down_payment: '', down_payment_sufficient: false });
  });

  it('repeats the financing-history question when Custom Code receives an unrelated answer', () => {
    const question = 'Para aplicar a la promoción de $1000 de enganche, ¿anteriormente ya has financiado algún vehículo?';
    expect(execute({
      source: 'fredericksburg',
      channel: 'messenger',
      real_name: 'QA Buyer',
      phone: '+15405550123',
      message: 'Estoy en Baltimore',
      chat_history_log: 'Toyota Tacoma\n1000',
      previous_predicted_bot_question: question,
    })).toMatchObject({ previous_financing: '', down_payment: '', down_payment_sufficient: false, next_question: '' });
  });

  it.each([
    ['Sedan', 'Tengo 1000\nSí', '1500'],
    ['SUV', 'Tengo 1500\nSí sí podría', '2000'],
    ['minivan', 'Tengo 1500\nSi', '2000'],
    ['Tacoma', 'Tengo 2500\nSi puedo conseguir solo que me den tiempo', '3000'],
  ])('preserves an inbound amount without applying a minimum gate in Custom Code: %s', (vehicle, transcript, minimum) => {
    expect(execute({
      source: 'fredericksburg',
      channel: 'messenger',
      phone: '+15405550123',
      vehicle_type: vehicle,
      message: transcript,
      chat_history_log: transcript,
      previous_predicted_bot_question: `Te comento que el mínimo para este vehículo es de $${minimum}. ¿Crees que podrías conseguir un poco más?`,
    })).toMatchObject({
      down_payment: Number(transcript.match(/Tengo (\d+)/)?.[1]) >= 1500 ? transcript.match(/Tengo (\d+)/)?.[1] : '',
      down_payment_amount: Number(transcript.match(/Tengo (\d+)/)?.[1]) >= 1500 ? Number(transcript.match(/Tengo (\d+)/)?.[1]) : null,
      required_down_payment: Number(minimum),
      down_payment_sufficient: false,
    });
  });

  it.each(['Con ese monto', 'Con este monto', 'Sí, con ese monto', 'Ese monto sí lo tengo', 'Con esa cantidad está bien'])('uses the predicted minimum for a contextual amount confirmation in Custom Code: %s', (reply) => {
    expect(execute({
      source: 'fredericksburg-2',
      channel: 'messenger',
      real_name: 'QA Customer',
      phone: '+15718351684',
      vehicle_type: 'Toyota Tacoma',
      message: reply,
      chat_history_log: reply,
      previous_predicted_bot_question: 'Perfecto. Para las trocas requerimos un enganche mínimo de $3000 (o pago de contado). ¿Con cuánto contarías tú para el enganche o cómo planeas tu pago?',
    })).toMatchObject({
      down_payment: '3000',
      down_payment_amount: 3000,
      required_down_payment: 3000,
      down_payment_sufficient: true,
      qualification_step: 'complete',
    });
  });

  it('does not treat an amount reference as a down confirmation without a predictor question in Custom Code', () => {
    expect(execute({
      source: 'fredericksburg-2',
      channel: 'messenger',
      vehicle_type: 'Toyota Tacoma',
      message: 'Con ese monto',
      chat_history_log: 'Con ese monto',
    })).toMatchObject({ down_payment: '' });
  });

  it('does not promote an affirmative turn without the predictor shortfall question in Custom Code', () => {
    expect(execute({
      source: 'fredericksburg',
      channel: 'messenger',
      phone: '+15405550123',
      vehicle_type: 'Sedan',
      message: 'Tengo 1000\nSí',
      chat_history_log: 'Tengo 1000\nSí',
    })).toMatchObject({ down_payment: '', down_payment_sufficient: false });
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
  ])('does not apply a minimum gate to varied replies in Custom Code: %s / %s / %s', (vehicle, amount, reply, minimum) => {
    const transcript = `${vehicle}\nTengo ${amount}\n${reply}`;
    expect(execute({
      source: 'fredericksburg',
      channel: 'messenger',
      phone: '+15405550123',
      vehicle_type: vehicle,
      message: transcript,
      chat_history_log: transcript,
      previous_predicted_bot_question: `Te comento que el mínimo para este vehículo es de $${minimum}. ¿Crees que podrías conseguir un poco más?`,
    })).toMatchObject({ down_payment: Number(amount) >= 1500 ? amount : '', down_payment_sufficient: false });
  });

  it('allows Offlease trade-in to satisfy the down-payment requirement', () => {
    const result = execute({
      source: 'stafford',
      channel: 'messenger',
      real_name: 'Carlos',
      phone: '+15405550123',
      message: 'Toyota Tacoma, 2K y trade-in',
      purchase_timeline: 'this week',
    });
    expect(result).toMatchObject({
      vehicle_category: 'truck',
      required_down_payment: 3000,
      down_payment: '2000 + trade-in',
      down_payment_sufficient: true,
      qualification_complete: true,
      qualification_step: 'complete',
    });
  });

  it.each(['Tacoma con trade in', 'Busco una Tacoma y tengo mi carro para entregar', 'Quiero una Tacoma, cambio mi vehículo'])('accepts flexible trade-in wording for Offlease: %s', (message) => {
    expect(execute({
      source: 'fredericksburg',
      channel: 'messenger',
      real_name: 'QA Customer',
      phone: '+15405550123',
      message,
    })).toMatchObject({
      vehicle_category: 'truck',
      required_down_payment: 3000,
      down_payment: 'trade-in',
      down_payment_sufficient: true,
      qualification_step: 'complete',
    });
  });

  it('recognizes a Spanish vehicle handoff as trade-in in Custom Code', () => {
    const transcript = [
      'Hola, ¿tendrías un Toyota Grand Highlander híbrido?',
      'Voy a entregar un auto que tengo, un Volkswagen Jetta TSI 2014 con 77 mil millas.',
      'Está saldado.',
    ].join('\n');
    const result = execute({
      source: 'action-cars',
      channel: 'messenger',
      real_name: 'QA Buyer',
      phone: '+13019560179',
      message: 'Está saldado.',
      chat_history_log: transcript,
    });

    expect(result.down_payment).toBe('trade-in');
  });

  it('recognizes no tengo pago inicial as a flexible-dealer down answer', () => {
    expect(execute({ source: 'easterns', real_name: 'QA Customer', message: 'No tengo pago inicial' })).toMatchObject({
      down_payment: 'No down payment',
      qualification_step: 'vehicle_type',
    });
  });

  it('lets Offlease cash payment continue past the down-payment step', () => {
    expect(execute({
      source: 'fredericksburg',
      channel: 'messenger',
      real_name: 'QA Customer',
      phone: '+15405550123',
      message: 'Busco una Tacoma y voy a pagar de contado',
    })).toMatchObject({
      down_payment: 'Pagara en cash / de contado',
      vehicle_category: 'truck',
      required_down_payment: 3000,
      down_payment_sufficient: true,
      qualification_step: 'complete',
    });
  });

  it('skips a greeting and extracts the following simple name from the Stafford WhatsApp transcript in Custom Code', () => {
    const result = execute({
      channel: 'whatsapp',
      contact_name: '~',
      phone: '+19297563553',
      message: 'Saludos\nAmin\nBusco carro del 2019 en adelante\nSedan\n500$',
      chat_history_log: 'Saludos\nAmin\nBusco carro del 2019 en adelante\nSedan\n500$',
    });

    expect(result.real_name).toBe('Amin');
    expect(result.vehicle_type).toBe('Sedan 2019');
    expect(result.down_payment).toBe('');
    expect(result.qualification_step).toBe('complete');
    expect(result.qualification_progress.predicted_bot_question).toBe('');
  });

  it('uses the Stafford contact name after a greeting, but prefers a later real name', () => {
    expect(execute({
      source: 'stafford',
      channel: 'whatsapp',
      contact_name: 'Buen Dis',
      phone: '+16862055349',
      message: 'Buen día',
      chat_history_log: 'Buen día',
    }).real_name).toBe('');

    expect(execute({
      source: 'stafford',
      channel: 'whatsapp',
      contact_name: 'Buen Dis',
      phone: '+16862055349',
      message: 'Jessica',
      chat_history_log: 'Buen día\nJessica',
    }).real_name).toBe('Jessica');
  });

  it('ignores the stored Buen dis greeting variant before a later Stafford name', () => {
    expect(execute({
      source: 'stafford',
      channel: 'whatsapp',
      contact_name: 'Buen Dis',
      phone: '+16862055349',
      message: 'Buen dis\nJessica',
      chat_history_log: 'Buen dis\nJessica',
    }).real_name).toBe('Jessica');
  });

  it('does not cross transcript lines and read a phone area code as down payment in Custom Code', () => {
    const result = execute({
      phone: '+14438626592',
      vehicle_type: 'SUV',
      chat_history_log: 'But I have down payment\n443 862-6592\nCould you do 700?',
      message: 'No I need a car like yesterday!!',
    });

    expect(result.phone).toBe('+14438626592');
    expect(result.down_payment).toBe('');
  });

  it('extracts an amount-leading voice transcription as the down payment in Custom Code', () => {
    const result = execute({
      source: 'easterns',
      channel: 'messenger',
      phone: '+14435317327',
      vehicle_type: 'truck',
      message: '5,000 x ahora podemos ablar de mas si me ayudan con un buen pago de mes',
      chat_history_log: '5,000 x ahora podemos ablar de mas si me ayudan con un buen pago de mes',
    });

    expect(result.down_payment).toBe('5000');
  });

  it('ignores a stale area-code-only down field but keeps an explicit down amount in Custom Code', () => {
    expect(execute({ phone: '+14438626592', vehicle_type: 'SUV', message: 'A small SUV', down_payment: '443' }).down_payment).toBe('');
    expect(execute({ phone: '+14438626592', message: 'I have 443 down' }).down_payment).toBe('');
  });

  it.each([
    'Quiero financiar un auto',
    'Me gustaría financiar un auto con ustedes',
  ])('does not classify an advertising financing button as a vehicle in Custom Code: %s', (message) => {
    expect(execute({ message, vehicle_type: 'financiar un auto' }).vehicle_type).toBe('');
  });

  it.each(['Más información', 'Más info', 'Quiero más información', 'More details', 'Learn more'])('does not classify an information intent as a vehicle in Custom Code: %s', (message) => {
    expect(execute({ message, vehicle_type: message }).vehicle_type).toBe('');
  });

  it('keeps the make/model from the Sarah Saints Messenger transcript in Custom Code', () => {
    const transcript = [
      'Quiero financiar un auto',
      'Este carro menos de 8K',
      '2014 Honda Civic EX',
      '5716946924',
    ].join('\n');

    expect(execute({ channel: 'messenger', contact_name: 'Sarah Saints', chat_history_log: transcript, message: '5716946924' })).toMatchObject({
      vehicle_type: 'Honda Civic EX 2014',
      phone: '+15716946924',
    });
  });

  it('normalizes the misspelled Corolla from the Milciades Hernandez Messenger transcript in Custom Code', () => {
    const transcript = [
      'Me gustaria financiar un auto',
      'Corola',
      '571.513.29.79',
    ].join('\n');

    expect(execute({ channel: 'messenger', contact_name: 'Milciades Hernandez', message: '571.513.29.79', chat_history_log: transcript })).toMatchObject({
      vehicle_type: 'Corolla',
      phone: '+15715132979',
    });
  });

  it.each([
    ['Corola', 'Corolla'],
    ['civc', 'Civic'],
    ['Tacma', 'Tacoma'],
    ['Tecoma', 'Tacoma'],
    ['Rav 4', 'RAV4'],
    ['4 runner', '4Runner'],
    ['for runner', '4Runner'],
    ['for runer', '4Runner'],
    ['Hundía Padilason', 'Hyundai Palisade'],
  ])('canonicalizes a controlled model spelling variant in Custom Code: %s', (message, expected) => {
    expect(execute({ message }).vehicle_type).toBe(expected);
  });

  it('replays the exact Jaimen Cruz GHL inbound transcript in Custom Code', () => {
    const transcript = [
      'Holaa ando buscando una for runer 4x4 2010 ho 2015',
      '8046532943',
      'No se como trabajan ustedes',
    ].join('\n');

    expect(execute({
      source: 'koons-culpeper',
      channel: 'messenger',
      contact_name: 'Jaimen Cruz',
      chat_history_log: transcript,
      message: 'No se como trabajan ustedes',
    })).toMatchObject({
      phone: '+18046532943',
      vehicle_type: '4Runner 2010',
    });
  });

  it('replays the exact Luis A Sandoval GHL inbound transcript in Custom Code', () => {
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

    expect(execute({
      source: 'koons-fred',
      channel: 'messenger',
      contact_name: 'Dónde Queda Moon',
      chat_history_log: transcript,
      message: 'Ya le llamé y no entra la llamada',
    })).toMatchObject({
      phone: '+19198797239',
      vehicle_type: 'Tacoma',
      down_payment: '1000',
    });
  });

  it.each(['Este carro menos de 8K', 'Más información', '2014'])('does not promote arbitrary Custom Code text to vehicle_type: %s', (value) => {
    expect(execute({ message: value, vehicle_type: value }).vehicle_type).toBe('');
  });

  it('extracts a declared personal name from the complete inbound transcript in Custom Code', () => {
    const transcript = '*Headline:* Financiamiento interno! Quiero financiar un auto!\nElias alvarado\nAun auto económico para el trabajo';
    expect(execute({ real_name: 'EliasJosue 🕊Mnegra', message: transcript, chat_history_log: transcript })).toMatchObject({
      real_name: 'Elias Alvarado',
      vehicle_type: 'Sedan',
    });
  });

  it('does not use WhatsApp ad metadata as a name and maps a family passenger request to a van in Custom Code', () => {
    const transcript = [
      '*Headline:* Financiamiento interno! *Source URL:* https://fb.me/cUWAq5MPm Me interrwa lo del.post',
      'Ando buscando algo familiar para 7 pasajeros',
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

    expect(execute({
      source: 'stafford',
      channel: 'whatsapp',
      real_name: 'Me Interrwa Lo del',
      phone: '+14434202361',
      vehicle_type: 'Quiere hablar con un asesor',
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

  it('does not use a vehicle statement as an Arlington buyer name in Custom Code', () => {
    expect(execute({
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

  it('replays Alonzo Gerber’s Arlington Messenger vehicle answer as a routable Tacoma in Custom Code', () => {
    const transcript = [
      'Hola',
      'Una tacomo manual de 4 puerta',
      '2402740544',
      'Con 5000',
      'Mandame la direccion para yegar ber los beiculos',
    ].join('\n');

    expect(execute({
      source: 'arlington',
      channel: 'messenger',
      real_name: 'Alonzo Gerber',
      contact_name: 'Alonzo Gerber',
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

  it('uses the Messenger contact label as real_name in Custom Code', () => {
    expect(execute({
      channel: 'messenger',
      contact_name: 'Hay Les Aviso',
      message: 'Que requisitos necesito',
    }).real_name).toBe('Hay Les Aviso');
  });

  it('preserves a Messenger profile label with decorative emoji in Custom Code', () => {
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

    expect(execute({
      source: 'arlington',
      channel: 'messenger',
      real_name: 'Me Pagan Cheque',
      contact_name: 'Andrea⚘️',
      message: 'Licencia y pasaporte',
      chat_history_log: transcript,
    }).real_name).toBe('Andrea⚘️');
  });

  it('keeps the Messenger profile name ahead of vehicle-intent text in Custom Code', () => {
    expect(execute({
      channel: 'messenger',
      contact_name: 'Juiccy Zayy',
      message: 'Need a vehicle fast',
      chat_history_log: 'Need a vehicle fast\nSUV\nBaltimore',
    }).real_name).toBe('Juiccy Zayy');
    expect(execute({ message: 'Need a vehicle fast' }).real_name).toBe('');
  });

  it.each(['Más Información', 'Mas informacion', 'More information', 'Más info', 'Details'])('rejects a campaign information label as a buyer name in Custom Code: %s', (label) => {
      expect(execute({ channel: 'messenger', contact_name: label, message: 'SUV' }).real_name).toBe('');
    });

  it.each([
    ['I am Ana Torres', 'Ana Torres'],
    ["I'm Juan Pérez", 'Juan Pérez'],
    ['My name\'s María López', 'María López'],
    ['Llámame Carlos', 'Carlos'],
  ])('recognizes declared names in Spanish and English in Custom Code: %s', (message, expected) => {
    expect(execute({ channel: 'whatsapp', message }).real_name).toBe(expected);
  });

  it('keeps the requested vehicle after a name intro separated by a comma', () => {
    expect(execute({
      channel: 'messenger',
      contact_name: 'QA Igual',
      message: 'Soy QA Igual, busco un Honda Civic y tengo 1500 de down; compro esta semana.',
    })).toMatchObject({
      vehicle_type: 'Honda Civic',
      down_payment: '1500',
      vehicle_category: 'sedan',
      required_down_payment: 1500,
      down_payment_sufficient: true,
    });
  });

  it('uses the latest vehicle for Stafford WhatsApp and Fredericksburg Messenger', () => {
    const stafford = execute({
      source: 'stafford',
      channel: 'whatsapp',
      contact_name: 'Juan Jose Castillo',
      contact_phone: '+19107093650',
      chat_history_log: [
        'Juan Jose Castillo',
        'Estoy interesado en una Honda CRV 2014',
        'O un Honda Civic 2012',
        'Un sedan',
        '1500',
      ].join('\n'),
      message: '1500',
    });
    const fredericksburg = execute({
      source: 'fredericksburg',
      channel: 'messenger',
      contact_name: 'Juan Jose Castillo',
      message: 'Tengo 1500 para el down',
      chat_history_log: [
        'Estoy interesado en una Honda CRV 2014',
        'O un Honda Civic 2012',
        'Un sedan',
        '804-970-1204',
        'Tengo 1500 para el down',
      ].join('\n'),
    });

    expect(stafford).toMatchObject({ vehicle_type: 'sedan 2014', down_payment: '1500', required_down_payment: 1500, down_payment_sufficient: true });
    expect(fredericksburg).toMatchObject({ phone: '+18049701204', vehicle_type: 'sedan 2014', down_payment: '1500', required_down_payment: 1500, down_payment_sufficient: true });
  });

  it('uses only a declared chat name for WhatsApp in Custom Code', () => {
    expect(execute({
      channel: 'whatsapp',
      contact_name: 'EliasJosue 🕊Mnegra',
      message: 'Me llamo Elias Alvarado',
    }).real_name).toBe('Elias Alvarado');
    expect(execute({
      channel: 'whatsapp',
      contact_name: 'EliasJosue 🕊Mnegra',
      message: 'Estoy buscando un Mustang',
    }).real_name).toBe('');
  });

  it('separates the WhatsApp name Julio from a purchase planned for July in Custom Code', () => {
    const nameAnswer = execute({
      source: 'stafford',
      channel: 'whatsapp',
      message: 'Julio',
      chat_history_log: '¿Cuál es tu nombre?\nJulio',
      qualification_memory: 'real_name: Julio; vehicle: SUV; timeline: julio',
    });
    const purchaseAnswer = execute({
      source: 'stafford',
      channel: 'whatsapp',
      message: 'Voy a comprar en Julio',
      chat_history_log: '¿Cuándo planeas comprar?\nVoy a comprar en Julio',
    });
    const bothAnswers = execute({
      source: 'stafford',
      channel: 'whatsapp',
      message: 'Me llamo Julio y voy a comprar en Julio',
      chat_history_log: '¿Cuál es tu nombre?\nMe llamo Julio y voy a comprar en Julio',
    });

    expect(nameAnswer).toMatchObject({ real_name: 'Julio', purchase_timeline: '' });
    expect(purchaseAnswer).toMatchObject({ real_name: '', purchase_timeline: 'julio' });
    expect(bothAnswers).toMatchObject({ real_name: 'Julio', purchase_timeline: 'julio' });
  });

  it('scores the complete Custom Code transcript and localizes a Spanish timeline', () => {
    const transcript = [
      'Hola, variedad en chevrolet maneja, busco uno en 4 o 6 cilindros con modelo 2lt',
      'Oh un chevrolet según su anuncio manejan con estética deportiva',
      'Un suv',
      '8642651776',
      'Es mi numero',
      'Si me interesa un camaro con paquete 2lt del año',
      'me gustaria hacer la compra en efectivo esta semana',
    ].join('\n');
    expect(execute({ channel: 'messenger', real_name: 'Gabriel Gonzalez', message: 'Con gusto!', chat_history_log: transcript })).toMatchObject({
      vehicle_type: 'Chevrolet Camaro 2LT',
      purchase_timeline: 'esta semana',
    });
  });

  it('replays the Fredericksburg WhatsApp exchange and repairs the Este mea timeline typo', () => {
    const transcript = [
      'Me interesa una SUV o troca',
      'Darwin',
      'Mucho gusto, Darwin. Vi que buscas una SUV o una troca. ¿Cuál de las dos prefieres?',
      'Toyota runner 2013 o 2014',
      '1,000',
      'Este mea',
      'Sí',
      'Estabien. Mándame algún link para ver los vehículos xfa',
    ].join('\n');

    expect(execute({
      source: 'fredericksburg',
      channel: 'whatsapp',
      contact_name: 'Darwin',
      phone: '+12272451032',
      message: transcript,
      chat_history_log: transcript,
    })).toMatchObject({
      real_name: 'Darwin',
      vehicle_type: 'Toyota 4Runner 2013 o 2014',
      vehicle_year: 2013,
      down_payment: '',
      purchase_timeline: 'este mes',
      qualification_complete: true,
    });
  });

  it.each([
    ['Toyota 4Runner 2013 a 2015', 'Toyota 4Runner 2013 - 2015', 2013],
    ['Honda CRV 2019 2021', 'Honda CR-V 2019 - 2021', 2019],
  ])('preserves a vehicle year range in Custom Code: %s', (message, vehicle_type, vehicle_year) => {
    expect(execute({ source: 'fredericksburg', channel: 'whatsapp', message })).toMatchObject({ vehicle_type, vehicle_year });
  });

  it('keeps multiple requested models as alternatives in Custom Code', () => {
    expect(execute({
      source: 'fredericksburg',
      channel: 'whatsapp',
      message: 'Estoy buscando Honda CRV y también Toyota RAV4',
    }).vehicle_type).toBe('Honda CR-V o Toyota RAV4');
  });

  it.each([
    ['I am looking for a Mustang', 'en', 'phone', "What's the best phone number to reach you?"],
    ['Estoy buscando un Mustang', 'es', 'phone', '¿Cuál es el mejor número para contactarte?'],
  ])('predicts step and next question for %s in Custom Code', (message, language, step, question) => {
    const result = execute({ channel: 'whatsapp', message });
    expect(result.qualification_progress).toMatchObject({
      step,
      language,
      predicted_bot_question: question,
    });
    expect(result.next_question).toBe(question);
  });

  it('maps answers after questions without using the questions as evidence', () => {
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
    const result = execute({ channel: 'messenger', contact_name: 'Emma Oertly', chat_history_log: transcript });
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

  it('marks a phone-only inbound handoff as advisor contact without qualifying it as a vehicle', () => {
    const result = execute({
      real_name: 'Oscar Hernández',
      message: '804 546 1032',
    });

    expect(result).toMatchObject({
      phone: '+18045461032',
      vehicle_type: 'Quiere hablar con un asesor',
      qualification_step: 'vehicle_type',
      qualification_complete: false,
    });
    expect(result.missing_qualification).toContain('vehicle_type');
  });

  it.each(['Quiero cambiar mi vehículo', 'Cambio de auto', 'I want to change my vehicle'])('maps vehicle-change language to trade-in: %s', (message) => {
    const result = execute({ message });
    expect(result.down_payment).toBe('trade-in');
  });

  it('recognizes explicit vehicle handoff and Hummer text in Custom Code', () => {
    const result = execute({ message: 'Hummer sut\nQuisiera ver si puedo entregar mi vehículo\nAhora si se puede' });
    expect(result.vehicle_type).toBe('Hummer sut');
    expect(result.down_payment).toBe('trade-in');
    expect(result.purchase_timeline).toBe('hoy');
  });

  it('replays the noisy Subaru STI answer with the common speech-to-text alias', () => {
    const result = execute({
      channel: 'messenger',
      real_name: 'Roger Romero',
      message: 'Si ando en busca de un suvaru sti 2017',
      vehicle_type: 'Quiere hablar con un asesor',
    });

    expect(result).toMatchObject({
      vehicle_type: 'Subaru STI 2017',
      vehicle_year: 2017,
    });
    expect(result.missing_qualification).not.toContain('vehicle_type');
  });

  it.each([
    ['camión', 'truck'],
    ['camioneta', 'truck'],
  ])('normalizes Spanish vehicle categories in Custom Code: %s', (message, expected) => {
    expect(execute({ message }).vehicle_type).toBe(expected);
  });

  it('keeps an incomplete memory on the collector branch and names what is missing', () => {
    const result = execute({ qualification_memory: 'vehicle: SUV; down payment: 2K; documents: identification: yes' });
    expect(result.qualification_complete).toBe(false);
    expect(result.missing_qualification).toEqual(['phone']);
  });

  it('keeps a trade-in vehicle year out of the down payment and recognizes bank statements', () => {
    const transcript = [
      'pudo ver su inventario',
      'Sedan',
      'Por laurel',
      'En realidad quería ver si puedo hacer un trade in. Tengo un subaru wrx 2021 que aun lo sigo pagando.',
      '1000',
      'Quisiera cambiarlo este mes',
      'Tengo ITIN. Y comprobante solo mis estados de cuenta ya que trabajo de manera independiente',
    ].join('\n');
    const result = execute({ message: transcript, chat_history_log: transcript, phone: '+12272599238' });

    expect(result).toMatchObject({
      vehicle_type: 'Sedan 2021',
      down_payment: '1000 + trade-in',
      identification: 'yes',
      has_income_proof: 'yes',
    });
    expect(result.documents).toContain('proof of income: yes');
  });

  it.each(['I have bank statements', 'I have account statements', 'Tengo colillas de cheques', 'I have check stubs', 'I have a bank account', 'Tengo cuenta bancaria'])('maps income evidence in the Custom Code: %s', (message) => {
    expect(execute({ message }).has_income_proof).toBe('yes');
  });

  it('replays Hector Castillo history in the deployed Custom Code shape', () => {
    const transcript = [
      'Tengo una nisan centra, nisan pronta, perdon, y quiero una troca para uso personal.',
      'Yo estoy aqui en Virginia, Alexandria.',
      'Yo le daria los 2000.',
      'A fines del otro mes ya tengo el dinero.',
      'Cuenta de banco si tengo cheques, pero no deposito mis cheques al banco porque los cambio cash.',
      '5715818502',
    ].join('\n');

    expect(execute({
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

  it.each(['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'])('preserves a Spanish calendar month in Custom Code: %s', (month) => {
    expect(execute({ message: `para ${month}` }).purchase_timeline).toBe(month);
  });

  it.each(['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'])('preserves an English calendar month in Custom Code: %s', (month) => {
    expect(execute({ message: `in ${month}` }).purchase_timeline).toBe(month.toLowerCase());
  });

  it.each([
    ['26 de octubre', '26 de octubre'],
    ['October 26', 'october 26'],
    ['26th of October', 'october 26'],
  ])('preserves a specific calendar date in Custom Code: %s', (answer, expected) => {
    expect(execute({ message: answer }).purchase_timeline).toBe(expected);
  });

  it.each(['I have my passport', 'Tengo mi pasaporte'])('maps passport as identification in the Custom Code: %s', (message) => {
    expect(execute({ message }).identification).toBe('yes');
  });

  it('normalizes an explicit phone from the inbound message for the GHL contact phone output', () => {
    const result = execute({
      message: 'Sedan, mi numero de telefono es (804) 309-2531',
      qualification_memory: 'documents: identification: yes; proof of income: yes',
    });
    expect(result).toMatchObject({ vehicle_type: 'Sedan', phone: '+18043092531' });
    expect(result.qualification_memory).toContain('vehicle: Sedan');
  });

  it('does not normalize prices and mileage as a Messenger phone', () => {
    const result = execute({
      channel: 'messenger',
      contact_name: 'Negussie Gebremariam',
      message: 'Nissan Altima, Honda, Hyundai with price maximum $15,000\nMileage not more than 70,000',
    });

    expect(result.phone).toBe('');
  });

  it.each([
    ['Tiene Mustang', 'Mustang'],
    ['Estoy buscando un Mustang', 'Mustang'],
    ['I am looking for a Ford Explorer', 'Ford Explorer'],
  ])('classifies a vehicle statement as vehicle data and not a real name in Custom Code: %s', (message, expected) => {
    const result = execute({ message, real_name: message });
    expect(result.real_name).toBe('');
    expect(result.vehicle_type).toBe(expected);
  });

  it('ignores the Easterns advertising phrase when it arrives in vehicle_type in Custom Code', () => {
    expect(execute({ message: 'financiar con Easterns', vehicle_type: 'financiar con Easterns' }).vehicle_type).toBe('');
  });

  it.each([
    ['1000', '1000'],
    ['2000', '2000'],
    ['3000', '3000'],
    ['3 mil', '3000'],
    ['Tengo 2 mil', '2000'],
    ['dos mil', '2000'],
    ['tres mil', '3000'],
    ['4 mil', '4000'],
    ['5 mil', '5000'],
    ['10 mil', '10000'],
    ['1K', '1000'],
    ['2K', '2000'],
    ['3K', '3000'],
    ['4K', '4000'],
    ['siete mil', '7000'],
    ['six thousand', '6000'],
    ['five thousand', '5000'],
  ])('keeps standalone cash amount %s as down payment in Custom Code', (message, expected) => {
    expect(execute({ message }).down_payment).toBe(expected);
  });

  it.each([
    ['2 a 3 mil', '2000 - 3000'],
    ['2000 - 3000', '2000 - 3000'],
    ['2 mil a 3 mil', '2000 - 3000'],
    ['2k to 3k', '2000 - 3000'],
    ['Yo puedo dar un enganche de 2 a 3 de enganche', '2000 - 3000'],
  ])('normalizes down-payment range %s as %s in Custom Code', (message, expected) => {
    expect(execute({ message }).down_payment).toBe(expected);
  });

  it('does not turn a grouped phone line into a down-payment range in Custom Code', () => {
    const result = execute({
      source: 'action-cars',
      channel: 'messenger',
      vehicle_type: 'Mercedes S550',
      message: 'At least 2,000',
      chat_history_log: ['Mercedes S550', '301 455 455-4350', 'At least 2,000'].join('\n'),
    });

    expect(result.down_payment).toBe('2000');
    expect(result.down_payment).not.toBe('455 - 4350');
  });

  it.each(['2018', '2019', '2025'])('does not classify a standalone vehicle year as down payment in Custom Code: %s', (message) => {
    expect(execute({ message }).down_payment).toBe('');
  });

  it('keeps the Custom Code vehicle year separate from an explicit down payment', () => {
    expect(execute({ message: 'Quiero el Honda Civic 2020 y tengo 2500 de down' })).toMatchObject({
      vehicle_year: 2020,
      down_payment: '2500',
    });
  });

  it('accepts Spanish down-payment intent for an intermediate amount in Custom Code', () => {
    expect(execute({ message: 'Doy 1800' })).toMatchObject({
      vehicle_year: null,
      down_payment: '1800',
    });
  });

  it('extracts Elias Alvarado from the Stafford conversation in Custom Code', () => {
    expect(execute({ message: 'Elias alvarado' }).real_name).toBe('Elias Alvarado');
  });

  it('prefers the phone written in the message and ignores a stale contact phone', () => {
    const result = execute({
      phone: '+14970120410',
      message: 'Mi número es 8049701204',
    });

    expect(result.phone).toBe('+18049701204');
  });

  it('uses a valid native contact phone when the conversation message omits it', () => {
    const result = execute({
      phone: '+14970120410',
      message: 'Estoy buscando una SUV',
    });

    expect(result.phone).toBe('+14970120410');
  });

  it('preserves Samuel Etienne phone when GHL sends it separately from the final message', () => {
    const result = execute({
      phone: '(240) 681-5028',
      message: 'Ok',
      qualification_memory: 'vehicle: SUVvehicle: SUVvehicle: SUV',
    });

    expect(result.phone).toBe('+12406815028');
    expect(result.dealeradmin_send_now).toBe(true);
  });

  it.each([
    ['(240) 681-5028', '+12406815028'],
    ['240.681.5028', '+12406815028'],
    ['240 681 5028', '+12406815028'],
    ['+12406815028', '+12406815028'],
    ['12406815028', '+12406815028'],
    ['2406815028', '+12406815028'],
  ])('normalizes phone format %s', (phone, expected) => {
    expect(execute({ message: 'Ok', phone }).phone).toBe(expected);
  });

  it.each([
    ['7046990761', '+17046990761'],
    ['704-699-0761', '+17046990761'],
    ['(704) 699-0761', '+17046990761'],
    ['704 699 07 61', '+17046990761'],
    ['704.699.07.61', '+17046990761'],
    ['+1 704 699 07 61', '+17046990761'],
    ['1 (704) 699-0761', '+17046990761'],
  ])('normalizes phone formatting %s from the conversation', (phone, expected) => {
    expect(execute({ message: `Es ${phone}` }).phone).toBe(expected);
  });

  it('repairs a duplicated exchange in a grouped phone transcription in Custom Code', () => {
    expect(execute({ message: '301 455 455-4350' }).phone).toBe('+13014554350');
  });

  it('captures a standalone full-name answer without treating a vehicle request as a name', () => {
    expect(execute({ message: 'María José López' }).real_name).toBe('María José López');
    expect(execute({ message: 'Quiero una camioneta' }).real_name).toBe('');
  });

  it('captures one-word Yahir from the reproduced WhatsApp transcript only', () => {
    const result = execute({
      channel: 'whatsapp',
      message: 'A las 5 si se puede por favor',
      chat_history_log: '*Headline:* Financiamiento inmediato\nYahir\nQuiero ver si puedo con 1000\nLo más pronto posible\nQue y qué papeles ocupo para aplicar\nSedan\nSi sin problema\nSi está bien no hay problema\nHoy si gusta\nA las 5 si se puede por favor',
    });
    expect(result.real_name).toBe('Yahir');
    expect(execute({ channel: 'whatsapp', message: 'Sedan' }).real_name).toBe('');
    expect(execute({ channel: 'whatsapp', message: 'Lo más pronto posible' }).real_name).toBe('');
    expect(execute({ channel: 'whatsapp', message: 'Mi nombre es Yahir Pérez' }).real_name).toBe('Yahir Pérez');
    expect(execute({ channel: 'whatsapp', message: 'Quiero ver si puedo con 1000' }).down_payment).toBe('1000');
  });

  it('does not promote a location question and combines a colloquial truck with its Ford make in Custom Code', () => {
    const transcript = [
      'Donde estan hubicados',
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
    expect(execute({
      channel: 'whatsapp',
      phone: '+19842986568',
      message: transcript,
      chat_history_log: transcript,
      documents: 'identification: yes; proof of income: yes',
    })).toMatchObject({
      real_name: 'Javier Ayala',
      vehicle_type: 'Ford Truck',
      down_payment: '1000',
      purchase_timeline: 'esta semana',
      identification: 'yes',
      has_income_proof: 'yes',
    });
  });

  it.each([
    ['elias alvarado', 'Elias Alvarado'],
    ['JUAN de la cruz', 'Juan de la Cruz'],
    ["maria-jose o'neal", "Maria-Jose O'Neal"],
  ])('formats personal names consistently in Custom Code: %s', (message, expected) => {
    expect(execute({ message }).real_name).toBe(expected);
  });

  it('prefers a declared personal name over a commercial profile, while retaining it as fallback', () => {
    expect(execute({ real_name: 'Tatuajes y operaciones', message: 'Juan Andino' }).real_name).toBe('Juan Andino');
    expect(execute({ real_name: 'Tatuajes y operaciones', message: 'Quiero una camioneta' }).real_name).toBe('Tatuajes y operaciones');
  });

  it('rejects a timeline as a name, cleans contaminated memory, and requires bank account confirmation', () => {
    const result = execute({
      real_name: 'En este mes',
      qualification_memory: '20; real_name: En este mes; vehicle: sedan; timeline: este mes',
      message: 'Giovanni Amador',
    });

    expect(result.real_name).toBe('Giovanni Amador');
    expect(result.qualification_memory).not.toContain('real_name: En este mes');
    expect(result.qualification_memory).not.toMatch(/(?:^|;)\s*20(?:;|$)/);
    expect(result.missing_qualification).toContain('phone');
    expect(result.qualification_complete).toBe(false);
  });

  it('does not treat a document confirmation as bank-account confirmation', () => {
    const result = execute({
      message: 'Sí, sí tengo',
      documents: 'identification: yes, proof of income: yes',
    });

    expect(result.identification).toBe('yes');
    expect(result.has_income_proof).toBe('yes');
    expect(result.bank_account).toBe('');
  });

  it('keeps mixed document statuses attached to their own document', () => {
    const result = execute({
      documents: 'identification: yes, proof of income: no',
    });

    expect(result.identification).toBe('yes');
    expect(result.has_income_proof).toBe('no');
  });

  it('does not convert vehicle digits in qualification memory into a phone', () => {
    const result = execute({
      qualification_memory: 'real_name: Stefanni.veliz; vehicle: SUV20202020202020; timeline: today',
    });

    expect(result.phone).toBe('');
    expect(result.vehicle_type).toBe('SUV');
  });

  it('never treats a phone phrase as a real name or qualification memory', () => {
    const result = execute({
      message: 'Mí número es 5714223667',
      qualification_memory: '0',
      phone: '(571) 422-3667',
    });

    expect(result.real_name).toBe('');
    expect(result.qualification_memory).toBe('vehicle: Quiere hablar con un asesor');
    expect(result.phone).toBe('+15714223667');
  });

  it('keeps Messenger identity instead of the intent message', () => {
    const result = execute({
      channel: 'messenger',
      contact_name: 'Juan Perez',
      message: 'Can I See Inventory',
      chat_history_log: 'Can I See Inventory',
    });

    expect(result.real_name).toBe('Juan Perez');
    expect(result.real_name).not.toContain('Inventory');
  });

  it('uses the WhatsApp profile name when the inbound body is only a greeting', () => {
    expect(execute({
      channel: 'whatsapp',
      profile: { name: 'Juan Perez' },
      message: 'Buenos Días Bendiciones',
    }).real_name).toBe('Juan Perez');
  });

  it('does not promote a compound greeting to a WhatsApp name', () => {
    expect(execute({
      channel: 'whatsapp',
      contact_name: 'Juan Pablo',
      message: 'Hola buenas tardes',
      chat_history_log: 'Hola buenas tardes\nBusco un SUV',
      phone: '+16674169089',
      vehicle_type: 'SUV',
    }).real_name).toBe('Juan Pablo');
  });

  it('maps the Stafford shorthand year pair to 2015 and does not extract $15', () => {
    expect(execute({
      source: 'stafford',
      channel: 'whatsapp',
      contact_name: 'Me Puede Mandar Fotos',
      phone: '+15713169760',
      message: 'Soy Jaime !',
      chat_history_log: 'Tienes hondas civic 2014/15\nSoy Jaime !',
    })).toMatchObject({
      real_name: 'Jaime',
      vehicle_type: 'Civic 2015',
      vehicle_year: 2015,
      down_payment: '',
    });
  });

  it('prefers the explicitly declared Stafford name over a photo-request profile label', () => {
    expect(execute({
      source: 'stafford',
      channel: 'whatsapp',
      real_name: 'Me Puede Mandar Fotos',
      contact_name: 'Me Puede Mandar Fotos',
      phone: '+14103016969',
      message: 'Ando buscando un Honda civic',
      chat_history_log: 'Hola cómo está mi nombre es Manuel\nAndo buscando un Honda civic',
      qualification_memory: 'real_name: Me Puede Mandar Fotos; vehicle: Honda Civic',
    }).real_name).toBe('Manuel');
  });

  it('extracts a declared name from a sentence before the qualification answer', () => {
    expect(execute({
      source: 'stafford',
      channel: 'whatsapp',
      real_name: 'Ahorita Estoy Trabajando',
      contact_name: 'libansandoval313',
      profile: { name: 'libansandoval313' },
      message: 'muchas gracias',
      chat_history_log: '¿Cuál es tu nombre?\nmi nombre es Livan y me podría ayudar a calificar para un financiamiento\nahorita estoy trabajando',
    }).real_name).toBe('Livan');
  });

  it.each([
    'Can I See Inventory',
    'Buenos Días Bendiciones',
    'Ana María López García Hernández Rivera',
  ])('rejects non-name text from becoming real_name: %s', (message) => {
    expect(execute({ channel: 'whatsapp', message }).real_name).toBe('');
  });

  it('rounds 999, hides insufficient Offlease amounts, and routes with phone plus vehicle', () => {
    expect(execute({ source: 'action-cars', phone: '+13015550123', vehicle_type: 'Honda Civic', message: '999' })).toMatchObject({
      down_payment: '1000',
      down_payment_amount: 1000,
      qualification_complete: true,
    });
    expect(execute({ source: 'fredericksburg', phone: '+13015550124', vehicle_type: 'Honda Civic', message: '1200' })).toMatchObject({
      down_payment: '',
      down_payment_amount: null,
      qualification_complete: true,
    });
    expect(execute({ source: 'fredericksburg', phone: '+13015550125', vehicle_type: 'Honda Civic', message: '1500' }).down_payment).toBe('1500');
  });

  it.each([
    ['Honda Civic 2006', 2006, ''],
    ['Honda Civic 2026', 2026, ''],
    ['2005', null, '2005'],
    ['1200', null, '1200'],
    ['2500', null, '2500'],
    ['3000', null, '3000'],
  ])('keeps valid years separate from out-of-range amounts in Custom Code: %s', (message, year, down) => {
    expect(execute({ vehicle_type: 'Honda Civic', message })).toMatchObject({ vehicle_year: year, down_payment: down });
  });

  it('unifies Civic/Corolla years in vehicle_type and rejects a concatenated year amount in Custom Code', () => {
    expect(execute({
      vehicle_type: 'Civic 2015',
      message: 'Civic 2015',
      down_payment: '20165',
    })).toMatchObject({
      vehicle_type: 'Civic 2015',
      vehicle_year: 2015,
      down_payment: '',
    });
    expect(execute({ message: 'Corolla' }).vehicle_type).toBe('Corolla');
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

    expect(execute({
      source: 'country',
      channel: 'whatsapp',
      contact_name: 'لويس فينتو',
      profile: { name: 'لويس فينتو' },
      phone: '+12277259260',
      message: transcript,
      chat_history_log: transcript,
    })).toMatchObject({
      real_name: 'Luis',
      vehicle_type: 'Sedan',
      down_payment: '1000 + trade-in',
      down_payment_amount: 1000,
    });
  });

  it('ignores a dealer vehicle menu in Messenger and routes a call request to an advisor', () => {
    const transcript = [
      '¿Qué tipos de autos están incluidos?',
      'Podemos ayudarle a encontrar un sedán, SUV o camioneta. ¿Qué tipo de vehículo está buscando?',
      'Mándame su número para llamar',
      '¡Claro! Un especialista de Koons Culpeper le puede proporcionar el número y más detalles. ¿Cuál es el mejor número para que le llamen?',
      '5406074419',
      'Bueno',
    ].join('\n');
    const input = {
      source: 'koons-culpeper',
      channel: 'messenger',
      contact_name: 'Abe ZN',
      real_name: 'Abe ZN',
      phone: '+15406074419',
      message: transcript,
      chat_history_log: transcript,
    };

    expect(execute(input)).toMatchObject({
      vehicle_type: 'Quiere hablar con un asesor',
      advisor_handoff_requested: true,
      qualification_step: 'complete',
      qualification_complete: true,
      missing_qualification: [],
    });
    const explicitChoiceTranscript = transcript.replace('Mándame su número para llamar', 'Sedan\nMándame su número para llamar');
    expect(execute({ ...input, message: explicitChoiceTranscript, chat_history_log: explicitChoiceTranscript }).vehicle_type).toBe('Sedan');
  });

  it('preserves Franklin Avila’s Sedan year range and $1,500 to $2,000 down range in Custom Code', () => {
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

    expect(execute({
      source: 'arlington',
      channel: 'messenger',
      contact_name: 'Franklin Avila',
      real_name: 'Franklin Avila',
      phone: '+12028179570',
      message: transcript,
      chat_history_log: transcript,
    })).toMatchObject({
      vehicle_type: 'Sedan 2017 - 2020',
      down_payment: '1500 a 2000',
      down_payment_amount: 2000,
      purchase_timeline: 'esta semana',
    });
  });

  it('ignores Alpha ad metadata and classifies “Tacoma es cash” as cash purchase in Custom Code', () => {
    const transcript = [
      '*Headline:* Tu próxima troca desde $2,000 de inicial 🚘',
      '*Source URL:* https://fb.me/55Y5z953y',
      '¡Hola! Quiero más información',
      'Opportunity created',
      'Tacoma es cash',
    ].join('\n');

    expect(execute({
      source: 'alpha',
      channel: 'whatsapp',
      contact_name: '🖤',
      phone: '+15717369664',
      message: transcript,
      chat_history_log: transcript,
    })).toMatchObject({
      vehicle_type: 'Tacoma',
      down_payment: 'Pagara en cash / de contado',
      down_payment_amount: null,
    });
  });

  it('preserves Everett Wilson’s Sedan or SUV choice and reads tomorrow as ASAP in Custom Code', () => {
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

    expect(execute({
      source: 'fredericksburg',
      channel: 'messenger',
      contact_name: 'Everett Wilson',
      real_name: 'Everett Wilson',
      phone: '+14349069874',
      message: transcript,
      chat_history_log: transcript,
    })).toMatchObject({
      vehicle_type: 'sedan or SUV',
      purchase_timeline: 'today',
      down_payment: '2000',
      down_payment_amount: 2000,
    });
  });
});
