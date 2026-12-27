const MONTHS_ES = {
  enero: 1,
  febrero: 2,
  marzo: 3,
  abril: 4,
  mayo: 5,
  junio: 6,
  julio: 7,
  agosto: 8,
  septiembre: 9,
  setiembre: 9,
  octubre: 10,
  noviembre: 11,
  diciembre: 12,
};

const stripMarkup = (value) => String(value || '')
  .replace(/\*{3}([^*\n]+)\*{3}/g, '$1')
  .replace(/\*\*([^*\n]+)\*\*/g, '$1')
  .replace(/\[[^\]]*\]\([^)]*\)/g, (match) => match.replace(/^\[|\]\([^)]*\)$/g, ''))
  .replace(/\u00a0/g, ' ')
  .replace(/\r/g, '')
  .replace(/^[\t ]*\|[^\n]*\|[\t ]*$/gm, (row) => row.replace(/\|/g, ' '));

const fold = (value) => String(value || '')
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .toLowerCase();

export function parseBankAmount(raw) {
  const value = String(raw || '').replace(/\s/g, '');
  if (!value) return null;
  let normalized = value;
  const lastComma = value.lastIndexOf(',');
  const lastDot = value.lastIndexOf('.');
  if (lastComma > lastDot) normalized = value.replace(/\./g, '').replace(',', '.');
  else normalized = value.replace(/,/g, '');
  const amount = Number(normalized);
  return Number.isFinite(amount) && amount > 0 ? amount : null;
}

// Tarjetas BCP conocidas por sus últimos 4 dígitos: el banco cambia el nombre
// comercial en los correos, pero no el número. Si se renueva una, agregarla aquí.
const BCP_CARD_BY_LAST4 = {
  9746: 'visa_qore',
  '0962': 'bcp_amex',
  9984: 'bcp_visa',
};

export function cardTypeFromProduct(productName) {
  const value = fold(productName);
  if (value.includes('io de bcp') || value === 'io') return 'io';
  // El BCP nombra la Qore como "VISA SIGNATURE BCP" en sus correos.
  if (value.includes('qore') || value.includes('visa signature')) return 'visa_qore';
  if (value.includes('sapphire')) return 'bcp_visa';
  if (value.includes('amex') || value.includes('american express')) return 'bcp_amex';
  if (value.includes('visa')) return 'bcp_visa';
  return '';
}

function parseSpanishDate(text) {
  // Acepta "10 de noviembre del 2026" (iO) y "17 noviembre, 2026" (BBVA).
  const match = text.match(/(\d{1,2})(?:\s+de)?\s+([a-záéíóúñ]+),?(?:\s+del?)?\s+(\d{4})/i);
  if (!match) return '';
  const monthName = fold(match[2]);
  const month = MONTHS_ES[monthName]
    || (monthName.length === 3 ? MONTHS_ES[Object.keys(MONTHS_ES).find((name) => name.startsWith(monthName))] : null);
  if (!month) return '';
  return `${match[3]}-${String(month).padStart(2, '0')}-${String(Number(match[1])).padStart(2, '0')}`;
}

export function parseBankOperation(input) {
  const text = stripMarkup(input);
  const normalized = fold(text);
  const isIoServicePayment = normalized.includes('io de bcp') && normalized.includes('pago dolares');

  if (normalized.includes('interbank') && normalized.includes('constancia de pago')) {
    const amountMatch = text.match(/Moneda\s+y\s+monto\s*:?\s*(S\/|US\$|USD|\$)\s*([\d.,]+)/i);
    const amount = parseBankAmount(amountMatch?.[2]);
    const currency = /^S\/$/i.test(amountMatch?.[1] || '') ? 'PEN' : 'USD';
    const date = parseSpanishDate(text.match(/Fecha\s+y\s+hora\s*:?\s*([^\n]+)/i)?.[1] || '');
    const source = text.match(/Cuenta\s+cargo\s*:?\s*([^\n]+)\s+(Soles|D[oó]lares)\s+([\d *Xx]+)/i);
    const card = text.match(/Tarjeta\s+de\s+cr[eé]dito\s*:?\s*([^\n]+)\s+(?:Soles|D[oó]lares)\s+([\d *Xx]+)/i);
    const operationNumber = text.match(/C[oó]digo\s+de\s+operaci[oó]n\s*:?\s*(\d+)/i)?.[1] || '';
    const missing = [];
    if (!amount) missing.push('monto');
    if (!date) missing.push('fecha');
    if (!source) missing.push('cuenta cargo');
    if (!card) missing.push('tarjeta destino');
    if (missing.length) return { ok: false, error: `No se pudo reconocer: ${missing.join(', ')}.` };
    const chargedCurrency = fold(source[2]) === 'soles' ? 'PEN' : 'USD';
    if (chargedCurrency !== currency) {
      return { ok: false, error: 'La constancia usa monedas distintas para la cuenta cargo y el monto; falta el monto cobrado para importar.' };
    }
    return {
      ok: true,
      operation: {
        kind: 'card_payment', amount, currency, chargedAmount: amount, chargedCurrency,
        exchangeRate: null, date, cardType: 'interbank', productName: card[1].trim(),
        cardLast4: card[2].replace(/\s/g, '').slice(-4), sourceBank: 'interbank',
        sourceLast4: source[3].replace(/\s/g, '').slice(-4), operationNumber,
      },
    };
  }

  if (isIoServicePayment) {
    const amount = parseBankAmount(text.match(/Monto\s+total\s*:\s*(?:US\$|USD|\$)\s*([\d.,]+)/i)?.[1]);
    const exchangeRate = parseBankAmount(text.match(/Tipo\s+de\s+cambio\s*:\s*S\/\s*([\d.,]+)/i)?.[1]);
    const convertedAmount = parseBankAmount(text.match(/Monto\s+transferido\s+al\s+cambio\s*:\s*S\/\s*([\d.,]+)/i)?.[1]);
    // IO también permite pagar desde una cuenta en dólares; ese comprobante
    // no incluye conversión ni un segundo monto cobrado.
    const chargedAmount = convertedAmount || amount;
    const chargedCurrency = convertedAmount ? 'PEN' : 'USD';
    const date = parseSpanishDate(text);
    const sourceLast4 = text.match(/Cuenta\s+de\s+origen\s*:\s*[^\n]*(?:\n|\s)+(?:\*{2,}|X{2,})\s*(\d{4})/i)?.[1] || '';
    const missing = [];
    if (!amount) missing.push('monto en dólares');
    if (!date) missing.push('fecha');
    if (missing.length) return { ok: false, error: `No se pudo reconocer: ${missing.join(', ')}.` };

    return {
      ok: true,
      operation: {
        kind: 'card_payment',
        amount,
        currency: 'USD',
        chargedAmount,
        chargedCurrency,
        exchangeRate,
        date,
        cardType: 'io',
        productName: 'IO DE BCP',
        cardLast4: '',
        sourceBank: 'bcp',
        sourceLast4,
        operationNumber: '',
      },
    };
  }

  // Pago de la Tarjeta iO desde la app iO: el dinero sale siempre de BCP.
  if (normalized.includes('pagaste con exito tu') && normalized.includes('tarjeta io')) {
    const amountMatch = text.match(/Se\s+realiz[oó]\s+el\s+pago\s*:?\s*(S\/|US\$|USD|\$)\s*([\d.,]+)/i);
    const amount = parseBankAmount(amountMatch?.[2]);
    const currency = /^S\/$/i.test(amountMatch?.[1] || '') ? 'PEN' : 'USD';
    const date = parseSpanishDate(text.match(/Fecha\s*:?\s*([^\n]+(?:\n\s*[^\n]+)?)/i)?.[1] || text);
    const sourceLast4 = text.match(/Tarjeta\s+de\s+d[eé]bito\s*:?\s*(?:\*+|X+|•+)?\s*(\d{4})/i)?.[1] || '';
    const operationNumber = text.match(/C[oó]digo\s+de\s+operaci[oó]n\s*:?\s*([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}|\d{5,})/i)?.[1] || '';
    const missing = [];
    if (!amount) missing.push('monto');
    if (!date) missing.push('fecha');
    if (missing.length) return { ok: false, error: `No se pudo reconocer: ${missing.join(', ')}.` };
    return {
      ok: true,
      operation: {
        kind: 'card_payment', amount, currency, chargedAmount: amount, chargedCurrency: currency,
        exchangeRate: null, date, cardType: 'io', productName: 'Tarjeta iO', cardLast4: '',
        sourceBank: 'bcp', sourceLast4, operationNumber,
      },
    };
  }

  // Un lote puede omitir el encabezado de BBVA al separar la constancia.
  const isBbvaOwnCardPayment = normalized.includes('pagar tarjetas propias') && (
    /\bbbva\b/.test(normalized) || (
      normalized.includes('importe transferido') && normalized.includes('fecha y hora de la operacion')
      && normalized.includes('numero de tarjeta')
    )
  );
  if (isBbvaOwnCardPayment) {
    const amountMatch = text.match(/Importe\s+cargado\s*:?\s*(S\/|US\$|USD|\$)\s*([\d.,]+)/i)
      || text.match(/Importe\s+transferido\s*:?\s*(S\/|US\$|USD|\$)\s*([\d.,]+)/i);
    const amount = parseBankAmount(amountMatch?.[2]);
    const currency = /^S\/$/i.test(amountMatch?.[1] || '') ? 'PEN' : 'USD';
    const date = parseSpanishDate(text.match(/Fecha\s+y\s+hora\s+de\s+la\s+operaci[oó]n\s*:?\s*([^\n]+(?:\n\s*[^\n]+)?)/i)?.[1] || text);
    const cardLast4 = text.match(/N[uú]mero\s+de\s+tarjeta\s*:?\s*(?:•|\*|X)*\s*(\d{4})/i)?.[1] || '';
    const operationNumber = text.match(/N[uú]mero\s+de\s+operaci[oó]n\s*:?\s*(\d{5,})/i)?.[1] || '';
    const missing = [];
    if (!amount) missing.push('monto');
    if (!date) missing.push('fecha');
    if (missing.length) return { ok: false, error: `No se pudo reconocer: ${missing.join(', ')}.` };
    return {
      ok: true,
      operation: {
        kind: 'card_payment', amount, currency, chargedAmount: amount, chargedCurrency: currency,
        exchangeRate: null, date, cardType: 'bbva', productName: 'BBVA', cardLast4,
        receiptBank: 'bbva', sourceBank: 'bcp', sourceLast4: '', operationNumber,
      },
    };
  }

  if (!normalized.includes('pago a tu tarjeta') && !normalized.includes('pago de tarjeta propia')) {
    return { ok: false, error: 'Se reconocen pagos de tarjeta BCP, IO, BBVA y constancias de pago de tarjeta Interbank.' };
  }

  const amountMatch = text.match(/Monto\s+pagado\s+(?:S\/|US\$|USD|\$)\s*([\d.,]+)/i)
    || text.match(/pago\s+a\s+tu\s+tarjeta\s+de\s+(?:S\/|US\$|USD|\$)\s*([\d.,]+)/i);
  const amount = parseBankAmount(amountMatch?.[1]);
  const currencyToken = amountMatch?.[0] || '';
  const currency = /US\$|USD|\$/i.test(currencyToken) && !/S\//i.test(currencyToken) ? 'USD' : 'PEN';
  const exchangeRate = parseBankAmount(text.match(/Tipo\s+de\s+cambio\s+S\/\s*([\d.,]+)/i)?.[1]);
  const chargedMatch = text.match(/Total\s+cobrado(?:\s+al\s+tipo\s+de\s+cambio)?\s+(S\/|US\$|USD|\$)\s*([\d.,]+)/i);
  const chargedAmount = parseBankAmount(chargedMatch?.[2]) || amount;
  const chargedCurrency = chargedMatch
    ? (/US\$|USD|\$/i.test(chargedMatch[1]) && !/S\//i.test(chargedMatch[1]) ? 'USD' : 'PEN')
    : currency;

  const paidToMatch = text.match(/Pagado\s+a\s+([^\n]+?)\s*(?:\*{2,}|X{2,})\s*(\d{4})\b/i);
  const productName = paidToMatch?.[1]?.trim() || '';
  const cardLast4 = paidToMatch?.[2] || '';
  const cardType = BCP_CARD_BY_LAST4[cardLast4] || cardTypeFromProduct(productName);
  const sourceLast4 = text.match(/Desde\s+[^\n]+?\s*(?:\*{2,}|X{2,})\s*(\d{4})\b/i)?.[1] || '';
  const operationNumber = text.match(/N[uú]mero\s+de\s+operaci[oó]n\s+(\d{5,})/i)?.[1]
    || text.match(/operaci[oó]n[^\d]{0,30}(\d{5,})/i)?.[1]
    || '';
  const date = parseSpanishDate(text);

  const missing = [];
  if (!amount) missing.push('monto');
  if (!date) missing.push('fecha');
  if (!cardType) missing.push('tarjeta destino');
  if (missing.length) {
    return { ok: false, error: `No se pudo reconocer: ${missing.join(', ')}.` };
  }

  return {
    ok: true,
    operation: {
      kind: 'card_payment',
      amount,
      currency,
      chargedAmount,
      chargedCurrency,
      exchangeRate,
      date,
      cardType,
      productName,
      cardLast4,
      sourceBank: 'bcp',
      sourceLast4,
      operationNumber,
    },
  };
}

const BANK_BATCH_SEPARATOR = /^\s*=+\s*OPERACI(?:O|Ó)N\s+BANCARIA(?:\s+\d+)?\s*=+\s*$/gim;

function splitBankOperationTexts(input) {
  const text = String(input || '').replace(/\r/g, '');
  const explicitParts = text.split(BANK_BATCH_SEPARATOR).map((part) => part.trim()).filter(Boolean);
  if (explicitParts.length > 1) return explicitParts;

  const starts = [];
  const startPatterns = [
    /Constancia\s+de\s+pago(?=\s+C[oó]digo\s+de\s+operaci[oó]n)/gi,
    /Realizaste\s+un\s+pago\s+a\s+tu\s+tarjeta/gi,
    /Pagaste\s+con\s+[eé]xito\s+tu/gi,
    /Has\s+realizado\s+con\s+[eé]xito\s+la\s+operaci[oó]n/gi,
    /Fecha\s+y\s+hora\s*:?[^\n]*(?:\n|\s)[\s\S]{0,300}?Empresa\s*:\s*(?:\*\*)?IO\s+DE\s+BCP/gi,
  ];
  startPatterns.forEach((pattern) => {
    for (const match of text.matchAll(pattern)) starts.push(match.index);
  });
  const uniqueStarts = [...new Set(starts)].sort((a, b) => a - b);
  if (uniqueStarts.length < 2) return text.trim() ? [text.trim()] : [];

  return uniqueStarts
    .map((start, index) => text.slice(start, uniqueStarts[index + 1] ?? text.length).trim())
    .filter(Boolean);
}

export function parseBankOperations(input) {
  const parts = splitBankOperationTexts(input);
  const operations = [];
  const errors = [];

  parts.forEach((rawText, index) => {
    const result = parseBankOperation(rawText);
    if (result.ok) operations.push({ ...result.operation, rawText, sourceIndex: index });
    else errors.push({ sourceIndex: index, rawText, error: result.error });
  });

  return { operations, errors, total: parts.length };
}
