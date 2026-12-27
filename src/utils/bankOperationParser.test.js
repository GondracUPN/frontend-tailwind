import { cardTypeFromProduct, parseBankAmount, parseBankOperation, parseBankOperations } from './bankOperationParser';

const interbankReceipt = (number, amount, currency = 'S/', sourceCurrency = 'Soles', account = '285 3147915690') => `Interbank Servicio al Cliente <servicioalcliente@netinterbank.com.pe>
23 oct 2026, 2:02 p.m.
Interbank
Hola WALTER, te enviamos tu

Constancia de pago

Código de operación

${number}

Fecha y hora

23 Oct 2026

02:02 PM

Cuenta cargo

Cuenta Simple

${sourceCurrency}

${account}

Tarjeta de crédito

Visa Platinum

Soles

422224******7645

Moneda y monto

${currency} ${amount}

Celular en mano
En Interbank, nunca te pediremos tu clave.`;

test('detecta las tres constancias Interbank pegadas desde Gmail sin confundir la moneda de la tarjeta', () => {
  const result = parseBankOperations([
    interbankReceipt('0523604', '800.00'),
    interbankReceipt('0524863', '96.50', 'US$', 'Dólares', '285 3147915703'),
    interbankReceipt('0525728', '131.37'),
  ].join('\n\n'));

  expect(result.errors).toEqual([]);
  expect(result.total).toBe(3);
  expect(result.operations).toEqual([
    expect.objectContaining({ amount: 800, chargedAmount: 800, currency: 'PEN', chargedCurrency: 'PEN', sourceLast4: '5690', operationNumber: '0523604' }),
    expect.objectContaining({ amount: 96.5, chargedAmount: 96.5, currency: 'USD', chargedCurrency: 'USD', sourceLast4: '5703', operationNumber: '0524863' }),
    expect.objectContaining({ amount: 131.37, chargedAmount: 131.37, currency: 'PEN', chargedCurrency: 'PEN', sourceLast4: '5690', operationNumber: '0525728' }),
  ]);
  result.operations.forEach((operation) => expect(operation).toMatchObject({
    kind: 'card_payment', date: '2026-10-23', cardType: 'interbank', sourceBank: 'interbank',
    productName: 'Visa Platinum', cardLast4: '7645', exchangeRate: null,
  }));
});

test('rechaza constancias incompletas o sin importe cobrado en la moneda de origen', () => {
  expect(parseBankOperation(interbankReceipt('0523604', '800.00').replace('23 Oct 2026', ''))).toMatchObject({ ok: false });
  expect(parseBankOperation(interbankReceipt('0523604', '800.00').replace('Tarjeta de crédito', 'Servicio'))).toMatchObject({ ok: false });
  expect(parseBankOperation(interbankReceipt('0523604', '800.00', 'US$'))).toMatchObject({ ok: false });
});

const SAMPLE = `Realizaste un pago a tu tarjeta de **S/ 400.00** desde tu **Cuenta digital**.

Monto pagado **S/ 400.00**
Operación realizada **Pago de tarjeta propia BCP**
Fecha y hora **30 de Julio de 2026 - 09:22 PM**
Pagado a **AMEX Black LATAM Pass**
**** 0962
Tipo de pago **Otro**
Desde **Cuenta digital**
**** 5091
Moneda **Soles**
Canal **Banca Móvil BCP**
Número de operación **06912552**`;

test('parses a BCP own-card payment email', () => {
  expect(parseBankOperation(SAMPLE)).toEqual({
    ok: true,
    operation: {
      kind: 'card_payment',
      amount: 400,
      currency: 'PEN',
      chargedAmount: 400,
      chargedCurrency: 'PEN',
      exchangeRate: null,
      date: '2026-07-30',
      cardType: 'bcp_amex',
      productName: 'AMEX Black LATAM Pass',
      cardLast4: '0962',
      sourceBank: 'bcp',
      sourceLast4: '5091',
      operationNumber: '06912552',
    },
  });
});

test.each([
  ['VISA Infinite Sapphire', 'bcp_visa'],
  ['AMEX Black LATAM Pass', 'bcp_amex'],
])('reconoce %s y la cuenta BCP con la máscara pegada al nombre', (productName, cardType) => {
  const email = SAMPLE
    .replace('Pagado a **AMEX Black LATAM Pass**\n**** 0962', `Pagado a\n       ${productName}**** 1234`)
    .replace('Desde **Cuenta digital**\n**** 5091', 'Desde\n       Cuenta digital**** 5678');

  expect(parseBankOperation(email)).toMatchObject({
    ok: true,
    operation: { productName, cardType, cardLast4: '1234', sourceLast4: '5678' },
  });
});

test('reconoce un pago IO directo de dólares a dólares', () => {
  const result = parseBankOperation(`Fecha y hora: **Sábado, 05 Septiembre 2026 - 01:52 P. M.**
Empresa: **IO DE BCP**
Servicio: **PAGO DOLARES**
Titular del servicio: **Walter Gonzalo G.**
Código de usuario: **75135395**
Cuenta de origen: **Cuenta de ahorros**
**** 6124
**WALTER GONZALO**
Monto total: **$ 167.10**`);

  expect(result).toEqual({
    ok: true,
    operation: expect.objectContaining({
      amount: 167.1,
      chargedAmount: 167.1,
      chargedCurrency: 'USD',
      exchangeRate: null,
      date: '2026-09-05',
      sourceLast4: '6124',
    }),
  });
});

test('parses several pasted bank emails as a batch', () => {
  const second = SAMPLE
    .replace(/S\/ 400\.00/g, 'S/ 125.50')
    .replace('30 de Julio de 2026', '31 de Julio de 2026')
    .replace('06912552', '06912553');
  const result = parseBankOperations(`${SAMPLE}\n\n${second}`);

  expect(result.errors).toEqual([]);
  expect(result.total).toBe(2);
  expect(result.operations.map((operation) => operation.operationNumber)).toEqual(['06912552', '06912553']);
  expect(result.operations.map((operation) => operation.amount)).toEqual([400, 125.5]);
});

test('separa lotes mixtos de BCP e Interbank', () => {
  const result = parseBankOperations(`${SAMPLE}\n${interbankReceipt('0523604', '800.00')}\n${SAMPLE}`);
  expect(result.errors).toEqual([]);
  expect(result.operations.map((operation) => operation.sourceBank)).toEqual(['bcp', 'interbank', 'bcp']);
});

test('supports the separator generated by the Gmail userscript', () => {
  const result = parseBankOperations(`${SAMPLE}\n\n===== OPERACIÓN BANCARIA 2 =====\n\ntexto no reconocido`);

  expect(result.operations).toHaveLength(1);
  expect(result.errors).toHaveLength(1);
  expect(result.total).toBe(2);
});

test('separates USD paid, PEN charged and the bank exchange rate', () => {
  const email = `Realizaste un pago a tu tarjeta de **$ 280.00** desde tu **Cuenta digital**.
Monto pagado **$ 280.00**
Tipo de cambio **S/ 3.4220**
**Total cobrado al tipo de cambio** **S/ 958.16**
Operación realizada **Pago de tarjeta propia BCP**
Fecha y hora **27 de Julio de 2026 - 06:55 PM**
Pagado a **AMEX Black LATAM Pass**
**** 0962
Desde **Cuenta digital**
**** 5091
Moneda **Soles**
Número de operación [**05301023**](https://mail.google.com/example)`;

  const result = parseBankOperation(email);
  expect(result.ok).toBe(true);
  expect(result.operation).toMatchObject({
    amount: 280,
    currency: 'USD',
    chargedAmount: 958.16,
    chargedCurrency: 'PEN',
    exchangeRate: 3.422,
    date: '2026-07-27',
    cardType: 'bcp_amex',
    operationNumber: '05301023',
  });
});

test('maps the two similar Visa products to different cards', () => {
  expect(cardTypeFromProduct('Visa Qore')).toBe('visa_qore');
  expect(cardTypeFromProduct('Visa Sapphire')).toBe('bcp_visa');
});

test('distingue Qore (Visa Signature), Amex y Sapphire en un mismo lote', () => {
  const email = (product, last4, amount, operationNumber) => `Hola,
     Realizaste un pago a tu tarjeta de S/ ${amount} desde tu Cuenta Digital Soles.
       Monto pagado
       S/ ${amount}
       Operación realizada
       Pago de tarjeta propia BCP
       Fecha y hora
       22 de Diciembre de 2026 - 07:44 PM
       Pagado a
       ${product}**** ${last4}
       Desde
       Cuenta Digital Soles**** 1111
       Número de operación
       ${operationNumber}`;
  const result = parseBankOperations([
    email('VISA SIGNATURE BCP', '9746', '120.00', '01000001'),
    email('AMEX BLACK LATAM', '0962', '45.50', '01000002'),
    email('VISA SAPPHIRE', '9984', '300.00', '01000003'),
  ].map((text, index) => `===== OPERACIÓN BANCARIA ${index + 1} =====\n\n${text}`).join('\n\n'));

  expect(result.errors).toEqual([]);
  expect(result.operations.map(({ cardType, cardLast4, amount }) => [cardType, cardLast4, amount])).toEqual([
    ['visa_qore', '9746', 120],
    ['bcp_amex', '0962', 45.5],
    ['bcp_visa', '9984', 300],
  ]);
});

test.each([
  ['9746', 'visa_qore'],
  ['0962', 'bcp_amex'],
  ['9984', 'bcp_visa'],
])('en BCP los dígitos %s identifican la tarjeta aunque cambie el nombre', (last4, cardType) => {
  ['VISA', 'AMEX', 'NOMBRE NUEVO'].forEach((product) => {
    const email = SAMPLE.replace('Pagado a **AMEX Black LATAM Pass**\n**** 0962', `Pagado a\n${product}**** ${last4}`);
    expect(parseBankOperation(email)).toMatchObject({ ok: true, operation: { cardType, cardLast4: last4 } });
  });
});

test('supports bank amount separators', () => {
  expect(parseBankAmount('1,234.56')).toBe(1234.56);
  expect(parseBankAmount('1.234,56')).toBe(1234.56);
});

test('reconoce el pago en dólares del servicio IO de BCP', () => {
  const email = `Fecha y hora:\t**Domingo, 02 Agosto 2026 - 05:55 P. M.**
Empresa:\t**IO DE BCP**
Servicio:\t**PAGO DOLARES**
Titular del servicio:\t**Walter Gonzalo G.**
Código de usuario:\t**75135395**
Cuenta de origen:\t**Cuenta de ahorros**
**** 5091
**WALTER GONZALO**
Monto total:\t**$ 520.00**
Tipo de cambio:\t**S/ 3.4120**
Monto transferido al cambio:\t**S/ 1774.24**`;

  expect(parseBankOperation(email)).toEqual({
    ok: true,
    operation: {
      kind: 'card_payment',
      amount: 520,
      currency: 'USD',
      chargedAmount: 1774.24,
      chargedCurrency: 'PEN',
      exchangeRate: 3.412,
      date: '2026-08-02',
      cardType: 'io',
      productName: 'IO DE BCP',
      cardLast4: '',
      sourceBank: 'bcp',
      sourceLast4: '5091',
      operationNumber: '',
    },
  });
});


const ioCardReceipt = `io logo	
Menos banco,

más tú.
payment
Hola, Walter Gonzalo

Pagaste con éxito tu
Tarjeta iO

Detalle del pago
Fecha:

Martes, 10 de noviembre del 2026

Hora:

11:47 a.m.

Soles

Pago exitoso

info
Se realizó el pago:

S/957.90

Tarjeta de débito:

****5361

Código de operación:

e5e43b86-fed3-4db1-a8f0-00b0ba1e43e3`;

const bbvaOwnCardReceipt = `Hola
Has realizado con éxito la operación:

Pagar tarjetas propias

Importe transferido

S/ 60.96

Comisión	S/ 0.00
ITF	S/ 0.00
Importe cargado	S/ 60.96
Importe abonado	S/ 60.96


DETALLES DE LA OPERACIÓN
Titular de la cuenta

Titular de prueba

Tipo de operación

Pagar tarjetas propias

Número de operación

000000321

Fecha y hora de la operación

17 noviembre, 2026 00:50

Cuenta de origen

• 4321

Número de tarjeta

• 1234

Recuerda que, por ningún medio de comunicación ni por ningún motivo, te pediremos tus datos confidenciales, tales como clave de cajero, clave de Token digital o contraseña de la Banca por Internet y App BBVA.
El equipo BBVA`;

test('reconoce el pago de Tarjeta iO como pago desde BCP', () => {
  expect(parseBankOperation(ioCardReceipt)).toEqual({
    ok: true,
    operation: {
      kind: 'card_payment', amount: 957.9, currency: 'PEN', chargedAmount: 957.9, chargedCurrency: 'PEN',
      exchangeRate: null, date: '2026-11-10', cardType: 'io', productName: 'Tarjeta iO', cardLast4: '',
      sourceBank: 'bcp', sourceLast4: '5361', operationNumber: 'e5e43b86-fed3-4db1-a8f0-00b0ba1e43e3',
    },
  });
});

test('reconoce el pago a tarjeta BBVA con salida desde BCP', () => {
  expect(parseBankOperation(bbvaOwnCardReceipt)).toEqual({
    ok: true,
    operation: {
      kind: 'card_payment', amount: 60.96, currency: 'PEN', chargedAmount: 60.96, chargedCurrency: 'PEN',
      exchangeRate: null, date: '2026-11-17', cardType: 'bbva', productName: 'BBVA', cardLast4: '1234',
      receiptBank: 'bbva', sourceBank: 'bcp', sourceLast4: '', operationNumber: '000000321',
    },
  });
});

test('separa constancias consecutivas de Interbank y BBVA', () => {
  const result = parseBankOperations(`${interbankReceipt('0524863', '96.50', 'US$', 'Dólares')}\n\n${bbvaOwnCardReceipt}`);
  expect(result.errors).toEqual([]);
  expect(result.operations.map((op) => [op.cardType, op.sourceBank])).toEqual([['interbank', 'interbank'], ['bbva', 'bcp']]);
});

test('separa correos iO y BBVA pegados sin separador', () => {
  const result = parseBankOperations(ioCardReceipt + '\n\n' + bbvaOwnCardReceipt);
  expect(result.errors).toEqual([]);
  expect(result.operations.map((op) => [op.cardType, op.amount])).toEqual([['io', 957.9], ['bbva', 60.96]]);
});
