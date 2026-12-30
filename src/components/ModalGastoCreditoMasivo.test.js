jest.mock('pdfjs-dist/webpack', () => ({ getDocument: jest.fn() }));
jest.mock('../utils/createExpense', () => ({
  createExpenseWithDuplicateCheck: jest.fn(),
  ExpenseDuplicateCancelledError: class ExpenseDuplicateCancelledError extends Error {},
}));

import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import * as pdfjsLib from 'pdfjs-dist/webpack';
import { createExpenseWithDuplicateCheck } from '../utils/createExpense';
import * as XLSX from 'xlsx';
import ModalGastoCreditoMasivo, { bcpCycleFromPdf, compareBulkExpenses, debitPaymentBody, interbankCycleFromPdf, parseBulkRows, pdfLinesToBulkText, pdfTextItemsToLines, spreadsheetToBulkLines } from './ModalGastoCreditoMasivo';

test.each([
  ['American Express', 'bcp_amex', 'BCP Amex'],
  ['VISA', 'bcp_visa', 'BCP Visa'],
])('el PDF BCP %s usa el año del ciclo y elige la tarjeta para comparar el período', async (title, cardType, cardLabel) => {
  const originalFetch = global.fetch;
  pdfjsLib.getDocument.mockReturnValue({ promise: Promise.resolve({
    numPages: 1,
    getPage: async () => ({ getTextContent: async () => ({
      items: [
        `Estado de Cuenta Tarjeta ${title}`,
        'Ciclo de Facturación',
        '30/10/26 22/11/26',
        'Fecha límite de pago',
        '21/12/26',
        '30Oct 29Oct PRIMERA COMPRA CONSUMO 45.00',
        '31Oct 30Oct SEGUNDA COMPRA CONSUMO 45.00',
        '06Nov 05Nov TERCERA COMPRA CONSUMO 62.00',
        'MONTO TOTAL FACTURADO 1,015.33 888.12',
        'Información vigente en 2027',
      ].map((str, index) => ({ str, transform: [1, 0, 0, 1, 45, 560 - index * 10] })),
    }) }),
  }) });
  const creditExpense = { metodoPago: 'credito', tarjeta: cardType, moneda: 'PEN', monto: 45, concepto: 'gusto' };
  const saved = [
    { ...creditExpense, id: 1, fecha: '2026-10-30', notas: 'Compra conciliada' },
    { ...creditExpense, id: 2, fecha: '2026-11-03', monto: 75, notas: 'Gasto sin movimiento en el PDF' },
    { ...creditExpense, id: 3, fecha: '2026-11-16', notas: 'Gasto muy posterior al período' },
    { ...creditExpense, id: 4, fecha: '2026-10-29', tarjeta: 'io', notas: 'Gasto de otra tarjeta' },
    { ...creditExpense, id: 5, fecha: '2026-11-06', monto: 75, notas: 'Gasto posterior sin coincidencia' },
    { ...creditExpense, id: 6, fecha: '2026-11-06', monto: 62, notas: 'Compra registrada al día siguiente' },
  ];
  global.fetch = jest.fn(async (url) => ({
    ok: true,
    json: async () => String(url).includes('/cards') ? [{ tipo: 'io', label: 'iO' }, { tipo: cardType, label: cardLabel }] : saved,
  }));
  try {
    const { container } = render(<ModalGastoCreditoMasivo userId={1} onClose={jest.fn()} onSaved={jest.fn()} />);
    await screen.findByRole('option', { name: cardLabel });
    expect(screen.getByLabelText('Tarjeta para todas las líneas')).toHaveValue('io');
    fireEvent.change(screen.getByPlaceholderText('Solo si el PDF está protegido'), { target: { value: 'clave-de-prueba' } });
    const pdfFile = new File(['pdf'], 'estado.pdf', { type: 'application/pdf' });
    Object.defineProperty(pdfFile, 'arrayBuffer', { value: async () => new ArrayBuffer(1) });
    fireEvent.change(container.querySelector('input[type="file"]'), { target: { files: [pdfFile] } });
    expect(await screen.findByText('Movimientos en el sistema (3)')).toBeInTheDocument();
    expect(screen.getByLabelText('Tarjeta para todas las líneas')).toHaveValue(cardType);
    expect(pdfjsLib.getDocument).toHaveBeenCalledWith(expect.objectContaining({ password: 'clave-de-prueba' }));
    expect(screen.getByText('Ciclo de facturación del PDF · 2026-10-30 al 2026-11-22')).toBeInTheDocument();
    expect(screen.getByText('Vence el 2026-12-21')).toBeInTheDocument();
    expect(screen.getByText(/Fechas de los movimientos: 2026-10-29 al 2026-11-05 · Coinciden por fecha y monto: 2\/3/)).toBeInTheDocument();
    expect(screen.getByText('Compra conciliada').closest('tr')).toHaveTextContent('SEGUNDA COMPRA');
    expect(screen.getByText('Compra registrada al día siguiente').closest('tr')).toHaveTextContent('TERCERA COMPRA');
    const systemOnlyRow = screen.getByText('Gasto sin movimiento en el PDF').closest('tr');
    expect(systemOnlyRow.cells[0]).toBeEmptyDOMElement();
    expect(systemOnlyRow).toHaveTextContent('2026-11-03');
    expect(screen.queryByText('Gasto muy posterior al período')).not.toBeInTheDocument();
    expect(screen.queryByText('Gasto posterior sin coincidencia')).not.toBeInTheDocument();
    expect(screen.queryByText('Gasto de otra tarjeta')).not.toBeInTheDocument();
  } finally {
    global.fetch = originalFetch;
    pdfjsLib.getDocument.mockReset();
    localStorage.removeItem('credit-statement-password:1');
  }
});

test('reutiliza el PDF de débito entre vistas, lo reemplaza al subir otro y lo limpia al cerrar', async () => {
  const originalFetch = global.fetch;
  global.fetch = jest.fn(async (url) => ({
    ok: true,
    json: async () => String(url).includes('/cards') ? [{ tipo: 'bcp_amex' }] : [],
  }));
  const makeDocument = (rows) => ({
    promise: Promise.resolve({
      numPages: 1,
      getPage: async () => ({ getTextContent: async () => ({
        items: ['2026', ...rows].map((str, index) => ({ str, transform: [1, 0, 0, 1, 45, 560 - index * 10] })),
      }) }),
    }),
  });
  pdfjsLib.getDocument
    .mockReturnValueOnce(makeDocument([
      '02NOV 02NOV TIENDA ORIGINAL 85.00 [CARGO]',
      '03NOV 03NOV PAGO TARJETA 200.00 [CARGO]',
      '04NOV 04NOV DEPOSITO ORIGINAL 40.00 [ABONO]',
    ]))
    .mockReturnValueOnce(makeDocument(['02DIC 02DIC TIENDA NUEVA 50.00 [CARGO]']));
  function Importer() {
    const [open, setOpen] = React.useState(true);
    return open
      ? <ModalGastoCreditoMasivo mode="debito" userId={1} onClose={() => setOpen(false)} />
      : <button onClick={() => setOpen(true)}>Abrir importador</button>;
  }
  try {
    const { container } = render(<Importer />);
    const upload = (name) => {
      const file = new File(['pdf'], name, { type: 'application/pdf' });
      Object.defineProperty(file, 'arrayBuffer', { value: async () => new ArrayBuffer(1) });
      fireEvent.change(container.querySelector('input[type="file"]'), { target: { files: [file] } });
    };
    const select = (name) => fireEvent.click(screen.getByRole('button', { name }));

    upload('noviembre.pdf');
    select('Abonos');
    expect(await screen.findByText('Archivo: noviembre.pdf')).toBeInTheDocument();
    expect(screen.getByLabelText('Líneas de abonos').value).toContain('DEPOSITO ORIGINAL');
    select('Gastos (cargos)');
    expect(screen.getByLabelText('Líneas de gastos').value).toContain('TIENDA ORIGINAL');
    select('Pagos (cargos)');
    expect(screen.getByLabelText('Líneas de pagos').value).toContain('PAGO TARJETA');
    select('Abonos');
    expect(screen.getByLabelText('Líneas de abonos').value).toContain('DEPOSITO ORIGINAL');
    expect(pdfjsLib.getDocument).toHaveBeenCalledTimes(1);

    upload('diciembre.pdf');
    expect(await screen.findByText('Archivo: diciembre.pdf')).toBeInTheDocument();
    expect(screen.getByText('El PDF no contiene abonos para esta vista.')).toBeInTheDocument();
    expect(screen.getByLabelText('Líneas de abonos')).toHaveValue('');
    select('Gastos (cargos)');
    expect(screen.getByLabelText('Líneas de gastos').value).toContain('TIENDA NUEVA');
    expect(screen.getByLabelText('Líneas de gastos').value).not.toContain('TIENDA ORIGINAL');
    expect(pdfjsLib.getDocument).toHaveBeenCalledTimes(2);

    select('Cerrar');
    select('Abrir importador');
    expect(screen.queryByText(/Archivo: .+\.pdf/)).not.toBeInTheDocument();
    expect(await screen.findByLabelText('Líneas de pagos')).toHaveValue('');
  } finally {
    global.fetch = originalFetch;
    pdfjsLib.getDocument.mockReset();
  }
});

test('guarda el número de cuotas elegido en cada deuda de una importación de crédito', async () => {
  const originalFetch = global.fetch;
  global.fetch = jest.fn(async (url) => ({
    ok: true, json: async () => String(url).includes('/cards') ? [{ tipo: 'bcp_amex', label: 'BCP Amex' }] : [],
  }));
  localStorage.setItem('token', 'test-token');
  createExpenseWithDuplicateCheck.mockResolvedValue({ id: 1 });
  try {
    render(<ModalGastoCreditoMasivo userId={1} />);
    fireEvent.change(screen.getByLabelText('Líneas de gastos'), { target: { value: [
      'deuda_cuotas | PEN | 1200 | 04/11/2026 | Equipo A',
      'gusto | USD | 720 | 05/11/2026 | Equipo B',
      'gusto | PEN | 30 | 06/11/2026 | Compra',
    ].join('\n') } });
    await screen.findByRole('option', { name: 'BCP Amex' });
    const first = await screen.findByRole('combobox', { name: 'Número de cuotas, línea 1' });
    expect(Array.from(first.options, ({ value }) => value)).toEqual(['', '2', '3', '4', '5', '6', '9', '12', '24', '36', '72']);
    fireEvent.change(screen.getByLabelText('Tipo de gasto 2'), { target: { value: 'deuda_cuotas' } });
    const second = screen.getByLabelText('Número de cuotas, línea 2');
    fireEvent.change(second, { target: { value: '72' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar masivo' }));
    expect(screen.getByText('Línea 1: selecciona el número de cuotas.')).toBeInTheDocument();
    expect(createExpenseWithDuplicateCheck).not.toHaveBeenCalled();
    fireEvent.change(first, { target: { value: '9' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar masivo' }));
    await waitFor(() => expect(createExpenseWithDuplicateCheck).toHaveBeenCalledTimes(3));
    const bodies = createExpenseWithDuplicateCheck.mock.calls.map(([body]) => body);
    expect(bodies).toEqual(expect.arrayContaining([
      expect.objectContaining({ notas: 'Equipo A', concepto: 'deuda_cuotas', cuotasMeses: 9, monto: 1200 }),
      expect.objectContaining({ notas: 'Equipo B', concepto: 'deuda_cuotas', cuotasMeses: 72, monto: 720 }),
    ]));
    expect(bodies.find(({ notas }) => notas === 'Compra')).not.toHaveProperty('cuotasMeses');
  } finally {
    global.fetch = originalFetch;
    localStorage.removeItem('token');
    createExpenseWithDuplicateCheck.mockReset();
  }
});

test('separa intereses y seguro de iO por moneda con la fecha del último consumo', () => {
  const lines = [
    'sobre tu Tarjeta de Crédito iO del 26/07/2026 hasta el 25/08/2026',
    'Consumos directos (Sin cuotas)',
    '21-AGO MICROSOFT 32.99 [PEN]',
    '19-AGO G2A.COM 5.67 [USD]',
    'Abonos',
    '22-AGO PAGO DE TARJETA iO - BANCA MÓVIL 478.33 [USD]',
    'Resumen de movimientos',
    'Ciclo de facturación: 26/07/2026 al 25/08/2026',
    '+ INTERÉS COMPENSATORIO 133.46 23.77',
    '+ INTERÉS MORATORIO 0.01 0.00',
    '+ SEGURO DE DESGRAVAMEN 9.25 0.00',
    '= PAGO TOTAL DEL MES 324.59 29.45',
  ];
  const { rows, errors } = parseBulkRows(pdfLinesToBulkText(lines));
  expect(errors).toEqual([]);
  expect(rows).toHaveLength(6);
  expect(rows.slice(2).map(({ body }) => body)).toMatchObject([
    { concepto: 'intereses', moneda: 'PEN', monto: 133.46, notas: 'INTERÉS COMPENSATORIO', fecha: '2026-08-21' },
    { concepto: 'intereses', moneda: 'USD', monto: 23.77, notas: 'INTERÉS COMPENSATORIO', fecha: '2026-08-21' },
    { concepto: 'intereses', moneda: 'PEN', monto: 0.01, notas: 'INTERÉS MORATORIO', fecha: '2026-08-21' },
    { concepto: 'desgravamen', moneda: 'PEN', monto: 9.25, notas: 'SEGURO DE DESGRAVAMEN', fecha: '2026-08-21' },
  ]);
  expect(pdfLinesToBulkText(lines, 'debito')).not.toMatch(/intereses|desgravamen/i);
});

test('iO conserva devoluciones repetidas y cashback, omite pagos y separa consumos sin cuotas', () => {
  const lines = [
    'Ciclo de facturación: 26/06/2026 al 25/07/2026',
    'Abonos',
    ...Array(5).fill('08-JUL DEVOLUCIÓN PAGO DE SERVICIOS 68.99 [PEN]'),
    '12-JUL PAGO DE TARJETA iO - BANCA MÓVIL 1,870.27 [PEN]',
    '13-JUL CUDE.BCP.PAGO TC iO 53.92 [PEN]',
    '16-JUL ABONO CON CASHBACK 22.42 [PEN]',
    '17-JUL DEVOLUCIÓN DE COMPRA -EBAY US 492.00 [USD]',
    'SUBTOTAL 0.00 0.00',
    'Consumos directos (Sin cuotas)',
    '08-JUL CLARO 68.99 [PEN]',
    'FECHA DESCRIPCIÓN SOLES DÓLARES',
    '21-JUL EBAY US 492.00 [USD]',
    'Consumos en cuotas',
    '24-JUL TIENDA 10.00 [PEN]',
    'Resumen de movimientos',
    'Tu pago del mes esta compuesto por:',
    '+ SEGURO DE DESGRAVAMEN 6.82 0.00',
  ];
  const { rows, errors } = parseBulkRows(pdfLinesToBulkText(lines));
  expect(errors).toEqual([]);
  const bodies = rows.map(({ body }) => body);
  expect(bodies).toHaveLength(10);
  expect(bodies.slice(0, 5)).toMatchObject(Array(5).fill({ concepto: 'cashback', monto: 68.99 }));
  expect(bodies.slice(5)).toMatchObject([
    { concepto: 'cashback', monto: 22.42, moneda: 'PEN' },
    { concepto: 'cashback', monto: 492, moneda: 'USD' },
    { notas: 'CLARO', monto: 68.99 },
    { concepto: 'inversion', monto: 492 },
    { concepto: 'desgravamen', monto: 6.82, fecha: '2026-07-21' },
  ]);
});

test('iO sin consumos fecha los cargos al cierre y solo lee el desglose del pago mensual', () => {
  const lines = [
    'Tarjeta de Crédito iO', 'Ciclo de facturación:', '26/10/2026 al 25/11/2026',
    'Abonos', '19-NOV ABONO CON CASHBACK 10.50 [PEN]',
    'Consumos directos (Sin cuotas)', 'SUBTOTAL 0.00 0.00',
    'Resumen de movimientos', 'INTERÉS COMPENSATORIO 99.00 99.00',
    'Tu pago del mes está compuesto por:',
    '+ INTERÉS COMPENSATORIO 226.90 3.39', '+ INTERÉS MORATORIO 0.06 0.00',
    '+ SEGURO DE DESGRAVAMEN 10.84 0.00', '= PAGO TOTAL DEL MES 3,858.40 41.23',
    'INTERÉS MORATORIO 99.00 99.00',
  ];
  const { rows, errors } = parseBulkRows(pdfLinesToBulkText(lines));
  expect(errors).toEqual([]);
  expect(rows.map(({ body }) => body)).toMatchObject([
    { concepto: 'cashback', monto: 10.5, fecha: '2026-11-19' },
    { concepto: 'intereses', moneda: 'PEN', monto: 226.90, fecha: '2026-11-25' },
    { concepto: 'intereses', moneda: 'USD', monto: 3.39, fecha: '2026-11-25' },
    { concepto: 'intereses', moneda: 'PEN', monto: 0.06, fecha: '2026-11-25' },
    { concepto: 'desgravamen', moneda: 'PEN', monto: 10.84, fecha: '2026-11-25' },
  ]);
});

test('el ciclo de enero conserva las compras de diciembre en el año anterior', () => {
  const text = pdfLinesToBulkText([
    'Ciclo de Facturación 23/12/26 al 22/01/27',
    '02Ene 31Dic COMPRA DE FIN DE AÑO CONSUMO 12.00',
    '04Ene 03Ene COMPRA DE ENERO CONSUMO 40.00',
  ]);
  expect(parseBulkRows(text).rows.map(({ body }) => body.fecha)).toEqual(['2026-12-31', '2027-01-03']);
});

test.each(['American Express', 'VISA'])('extrae las fechas y los cargos individuales del resumen BCP %s', (title) => {
  const lines = [
    `Estado de Cuenta Tarjeta ${title}`,
    'Ciclo de Facturación',
    '23/10/26 22/11/26',
    'Fecha límite de pago',
    '21/12/26',
    'INTERESES   38.23',
    'GASTO MENSUAL POR SEGURO DE   DESGRAVAMEN   20.00',
    'MONTO TOTAL FACTURADO   1,015.33   888.12',
  ];
  expect(bcpCycleFromPdf(lines)).toEqual({ from: '2026-10-23', to: '2026-11-22', due: '2026-12-21' });
  expect(parseBulkRows(pdfLinesToBulkText(lines)).rows.map(({ body }) => body)).toMatchObject([
    { concepto: 'intereses', monto: 38.23, moneda: 'PEN', fecha: '2026-11-22' },
    { concepto: 'desgravamen', monto: 20, moneda: 'PEN', fecha: '2026-11-22' },
  ]);
});

test('concilia una devolución por su código y conserva la revisión si cambia la lista del panel', async () => {
  const originalFetch = global.fetch;
  const refund = {
    id: 13, fecha: '2026-11-05', moneda: 'USD', monto: 606.99, concepto: 'ingreso',
    metodoPago: 'credito', tarjeta: 'bcp_amex', notas: '__REFUND__:2:13', saleSku: 'MS-451', productoVinculadoId: 23,
  };
  global.fetch = jest.fn(async (url) => ({
    ok: true,
    json: async () => String(url).includes('/cards') ? [{ tipo: 'bcp_amex' }] : [refund],
  }));
  try {
    const { rerender } = render(<ModalGastoCreditoMasivo userId={1} existingRows={[]} />);
    fireEvent.change(screen.getByLabelText('Líneas de gastos'), { target: {
      value: 'gusto | USD | 606.99 | 05/11/2026 | Compra\ncashback | USD | 606.99 | 05/11/2026 | Devolución',
    } });
    const refundRow = (await screen.findByText('MS-451')).closest('tr');
    expect(refundRow).toHaveTextContent('Devolución');
    expect(refundRow).toHaveTextContent('$ -606.99');
    expect(refundRow).toHaveTextContent('Reembolso');
    expect(refundRow.cells[1]).toHaveTextContent('$ -606.99');
    expect(refundRow.cells[1]).toHaveTextContent('Reembolso');
    expect(screen.queryByText('__REFUND__:2:13')).not.toBeInTheDocument();
    const check = refundRow.querySelector('input[type="checkbox"]');
    expect(check).toBeChecked();
    fireEvent.click(check);
    expect(check).not.toBeChecked();
    const comparison = screen.getByRole('columnheader', { name: 'Movimientos en el sistema (1)' }).closest('table').parentElement;
    comparison.scrollTop = 120;

    rerender(<ModalGastoCreditoMasivo userId={1} existingRows={[{ ...refund }]} />);

    expect(screen.getByText('MS-451').closest('tr')).toBe(refundRow);
    expect(check).not.toBeChecked();
    expect(comparison).toBeInTheDocument();
    expect(comparison.scrollTop).toBe(120);
    expect(global.fetch.mock.calls.filter(([url]) => String(url).endsWith('/gastos'))).toHaveLength(1);
  } finally {
    global.fetch = originalFetch;
  }
});

test('distingue compras, reembolsos y pagos del XLSX de crédito por su signo', () => {
  const matrix = [
    ['Fecha', 'Descripcion', 'Moneda', 'Monto'],
    ['2026-11-02', 'PAYPAL TIENDA', '$', 60],
    ['2026-11-03', 'PAYPAL TIENDA', '$', -93.24],
    ['2026-11-05', 'PAYPAL TIENDA', '$', 606.99],
    ['2026-11-06', 'PAGO TARJ WEB APP', '$', 700],
  ];
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(matrix), 'data');
  const data = XLSX.write(workbook, { bookType: 'xlsx', type: 'array' });
  const parsed = parseBulkRows(spreadsheetToBulkLines(data, 'estado.xlsx').join('\n'));
  expect(parsed.errors).toEqual([]);
  expect(parsed.rows.map(({ body }) => [body.concepto, body.moneda, body.monto])).toEqual([
    ['cashback', 'USD', 60],
    ['gusto', 'USD', 93.24],
    ['cashback', 'USD', 606.99],
  ]);
});

test('distingue una devolución y un pago en la columna Abonos del estado de crédito', () => {
  const csv = [
    'Fecha,Descripcion,Moneda,Cargo,Abono',
    '02/11/2026,TIENDA,PEN,85,',
    '03/11/2026,TIENDA,PEN,,30',
    '04/11/2026,PAGO TARJETA,PEN,,200',
  ].join('\n');
  expect(spreadsheetToBulkLines(Buffer.from(csv), 'estado.csv')).toEqual([
    'gusto | PEN | 85 | 02/11/2026 | TIENDA',
    'cashback | PEN | 30 | 03/11/2026 | TIENDA',
  ]);
});

test.each([
  ['BCP', ['02NOV 02NOV TIENDA 85.00 [USD]', '03NOV 03NOV TIENDA 30.00- [USD]', '04NOV 04NOV PAGO TARJETA 200.00- [USD]']],
  ['iO', ['Consumos directos', '02-NOV TIENDA 85.00 [USD]', 'Abonos', '03-NOV TIENDA 30.00 [USD]', '04-NOV PAGO TARJETA 200.00 [USD]']],
  ['Falabella', ['02/11/2026 02/11/2026 TIENDA 85.00 [USD]', '03/11/2026 03/11/2026 TIENDA (30.00) [USD]', '04/11/2026 04/11/2026 PAGO TARJETA -200.00 [USD]']],
  ['columnas', ['02/11/2026 TIENDA 85.00 [USD] [CARGO]', '03/11/2026 TIENDA 30.00 [USD] [ABONO]', '04/11/2026 PAGO TARJETA 200.00 [USD] [ABONO]']],
])('el PDF %s identifica el reembolso del comercio sin importar el pago a la tarjeta', (_, lines) => {
  const parsed = parseBulkRows(pdfLinesToBulkText(['2026', ...lines]));
  expect(parsed.errors).toEqual([]);
  expect(parsed.rows.map(({ body }) => [body.concepto, body.moneda, body.monto])).toEqual([
    ['gusto', 'USD', 85],
    ['cashback', 'USD', 30],
  ]);
});

test('omite CUOTA DEL MES al importar gastos de crédito desde PDF, CSV y XLSX', () => {
  const pdf = pdfLinesToBulkText([
    '2026',
    'Consumos en cuotas',
    '12-AGO CUOTA DEL MES 99.00 [PEN]',
    '13-AGO COMPRA EN TIENDA 45.00 [PEN]',
    '14Ago 14Ago CUOTA DEL MES CONSUMO 80.00 [PEN]',
  ]);
  expect(pdf).not.toMatch(/cuota del mes/i);
  expect(parseBulkRows(pdf).rows.map((row) => row.body.monto)).toEqual([45]);

  const matrix = [
    ['Fecha', 'Descripcion', 'Monto', 'Moneda'],
    ['12/08/2026', 'CUOTA DEL MES', 99, 'PEN'],
    ['13/08/2026', 'COMPRA EN TIENDA', 45, 'PEN'],
  ];
  const csv = Buffer.from(matrix.map((row) => row.join(',')).join('\n'), 'utf8');
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(matrix), 'Movimientos');
  const xlsx = XLSX.write(workbook, { bookType: 'xlsx', type: 'array' });
  for (const [data, name] of [[csv, 'movimientos.csv'], [xlsx, 'movimientos.xlsx']]) {
    const lines = spreadsheetToBulkLines(data, name);
    expect(lines).toHaveLength(1);
    expect(parseBulkRows(lines.join('\n')).rows.map((row) => row.body.monto)).toEqual([45]);
  }
  expect(parseBulkRows('gusto | PEN | 99 | 12/08/2026 | CUOTA DEL MES\ngusto | PEN | 45 | 13/08/2026 | COMPRA EN TIENDA').rows).toHaveLength(1);
});

test('omite todo lo que sigue a Detalle Plan Cuotas Soles en el PDF de crédito', () => {
  const parsed = parseBulkRows(pdfLinesToBulkText([
    '2026',
    'Consumos directos',
    '12-AGO COMPRA EN TIENDA 45.00 [PEN]',
    'DETALLE PLAN CUOTAS SOLES',
    '13-AGO COMPRA YA REGISTRADA 80.00 [PEN]',
    'Consumos directos',
    '14-AGO OTRA COMPRA DUPLICADA 120.00 [PEN]',
  ]));

  expect(parsed.errors).toEqual([]);
  expect(parsed.rows.map((row) => row.body.monto)).toEqual([45]);
});

test('detiene CSV, XLSX y texto pegado al llegar a Detalle Plan Cuotas Soles', () => {
  const matrix = [
    ['Fecha', 'Descripcion', 'Monto', 'Moneda'],
    ['12/08/2026', 'COMPRA EN TIENDA', 45, 'PEN'],
    ['', 'DETALLE PLAN CUOTAS SOLES', '', ''],
    ['13/08/2026', 'CUOTA DE COMPRA ANTERIOR', 80, 'PEN'],
  ];
  const csv = Buffer.from(matrix.map((row) => row.join(',')).join('\n'), 'utf8');
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(matrix), 'Movimientos');
  const xlsx = XLSX.write(workbook, { bookType: 'xlsx', type: 'array' });
  for (const [data, name] of [[csv, 'movimientos.csv'], [xlsx, 'movimientos.xlsx']]) {
    const lines = spreadsheetToBulkLines(data, name);
    expect(parseBulkRows(lines.join('\n')).rows.map((row) => row.body.monto)).toEqual([45]);
  }
  const pasted = 'gusto | PEN | 45 | 12/08/2026 | COMPRA EN TIENDA\nDETALLE PLAN CUOTAS SOLES\ngusto | PEN | 80 | 13/08/2026 | CUOTA DE COMPRA ANTERIOR';
  expect(parseBulkRows(pasted).rows.map((row) => row.body.monto)).toEqual([45]);
});

test('separa las columnas Cargos/Debe y Abonos/Haber de un estado de débito', () => {
  const item = (str, x, y) => ({ str, transform: [1, 0, 0, 1, x, y] });
  const lines = pdfTextItemsToLines([
    item('2026', 40, 640),
    item('CARGOS / DEBE', 425, 610), item('ABONOS / HABER', 620, 610),
    item('01AGO', 20, 580), item('01AGO', 80, 580), item('PAGO TARJETA BCP', 145, 580), item('3,900.86', 470, 580),
    item('01AGO', 20, 560), item('01AGO', 80, 560), item('ABON PLIN-Kenny', 145, 560), item('25.00', 660, 560),
    item('02AGO', 20, 540), item('02AGO', 80, 540), item('IMPUESTO ITF', 145, 540), item('0.35', 470, 540),
    item('03AGO', 20, 520), item('03AGO', 80, 520), item('DEPOSITO EFECTIVO', 145, 520), item('4,100.00', 660, 520),
  ]);
  expect(lines).toContain('01AGO 01AGO PAGO TARJETA BCP 3,900.86 [CARGO]');
  expect(lines).toContain('01AGO 01AGO ABON PLIN-Kenny 25.00 [ABONO]');
  const pagos = pdfLinesToBulkText(lines, 'debito');
  expect(pagos).toContain('pago_tarjeta | PEN | 3900.86 | 01/08/2026');
  expect(pagos).not.toContain('25');
  const gastos = pdfLinesToBulkText(lines, 'debito_gastos');
  expect(gastos).toContain('pago_tarjeta | PEN | 3900.86 | 01/08/2026');
  expect(gastos).toContain('itf | PEN | 0.35 | 02/08/2026');
  expect(gastos).not.toContain('25');
  const abonos = pdfLinesToBulkText(lines, 'debito_abonos');
  expect(abonos).toContain('ingreso | PEN | 25 | 01/08/2026 | ABON PLIN-Kenny');
  expect(abonos).toContain('ingreso | PEN | 4100 | 03/08/2026 | DEPOSITO EFECTIVO');
  expect(abonos).not.toContain('3900.86');
  expect(parseBulkRows(abonos, 'debito_abonos').rows).toHaveLength(2);
});

test('conserva cargos IO con códigos y nombres del estado BCP', () => {
  const lines = [
    '2026',
    '02AGO 02AGO IO D000075135395 1,774.24 [CARGO]',
    '02AGO 02AGO IO D000075135395 2,217.80 [CARGO]',
    '03AGO 03AGO YC-IO*WALTER GONZA 85.00 [CARGO]',
    '03AGO 03AGO DEPOSITO EFECTIVO 4,100.00 [ABONO]',
  ];
  const parsed = parseBulkRows(pdfLinesToBulkText(lines, 'debito_gastos'), 'debito_gastos');
  expect(parsed.errors).toEqual([]);
  expect(parsed.rows.map((row) => [row.body.monto, row.body.notas])).toEqual([
    [1774.24, 'IO D000075135395'],
    [2217.8, 'IO D000075135395'],
    [85, 'YC-IO*WALTER GONZA'],
  ]);
});

test('el formato BCP de ahorros conserva todos los cargos con importe, incluidos pagos a tarjeta y Yape', () => {
  const item = (str, x, y) => ({ str, transform: [1, 0, 0, 1, x, y] });
  const lines = pdfTextItemsToLines([
    item('01/08/26', 399, 666),
    item('CARGOS / DEBE', 343, 630), item('ABONOS / HABER', 485, 630),
    item('02AGO', 37, 543), item('02AGO', 80, 543), item('IO D000075135395', 123, 543), item('1,774.24', 368, 543),
    item('07AGO', 37, 387), item('07AGO', 80, 387), item('PAG.T.PROP.AMEX.BM', 123, 387), item('3,635.15', 368, 387),
    item('19AGO', 37, 431), item('19AGO', 80, 431), item('Pago YAPE a 000000', 123, 431), item('17.25', 390, 431),
    item('20AGO', 37, 522), item('20AGO', 80, 522), item('IMPUESTO ITF', 123, 522), item('0.60', 397, 522),
    item('20AGO', 37, 510), item('20AGO', 80, 510), item('DEPOSITO EFECTIVO', 123, 510), item('4,100.00', 505, 510),
    item('31AGO', 37, 477), item('31AGO', 80, 477), item('MANT. CUENTA AGO26', 123, 477), item('0.00', 397, 477),
  ]);
  const parsed = parseBulkRows(pdfLinesToBulkText(lines, 'debito_gastos'), 'debito_gastos');
  expect(parsed.errors).toEqual([]);
  expect(parsed.rows.map((row) => [row.body.fecha, row.body.concepto, row.body.monto]).sort((a, b) => a[0].localeCompare(b[0]))).toEqual([
    ['2026-08-02', 'gusto', 1774.24],
    ['2026-08-07', 'pago_tarjeta', 3635.15],
    ['2026-08-19', 'gusto', 17.25],
    ['2026-08-20', 'itf', 0.6],
  ]);
  const payment = { id: 44, fecha: '2026-08-07', moneda: 'PEN', monto: 3635.15, concepto: 'pago_tarjeta', metodoPago: 'debito', tarjeta: 'bbva', tarjetaPago: 'bcp_amex' };
  expect(compareBulkExpenses(parsed.rows, [payment], 'bcp', 'debito_gastos').pairs.find((pair) => pair.source.concepto === 'pago_tarjeta')?.target?.id).toBe(44);
});

test('en CSV cada vista usa exclusivamente su columna', () => {
  const csv = [
    'Fecha Proc.,Fecha Valor,Descripcion,Cargos/Debe,Abonos/Haber',
    '01/08/2026,01/08/2026,PAGO TARJETA,3900.86,',
    '01/08/2026,01/08/2026,ABON PLIN,,25.00',
    '02/08/2026,02/08/2026,DEPOSITO EFECTIVO,,4100.00',
  ].join('\n');
  const data = Buffer.from(csv, 'utf8');
  expect(spreadsheetToBulkLines(data, 'cuenta.csv', 'debito')).toEqual(['pago_tarjeta | PEN | 3900.86 | 01/08/2026 | PAGO TARJETA']);
  expect(spreadsheetToBulkLines(data, 'cuenta.csv', 'debito_gastos')).toEqual(['pago_tarjeta | PEN | 3900.86 | 01/08/2026 | PAGO TARJETA']);
  expect(spreadsheetToBulkLines(data, 'cuenta.csv', 'debito_abonos')).toEqual([
    'ingreso | PEN | 25 | 01/08/2026 | ABON PLIN',
    'ingreso | PEN | 4100 | 02/08/2026 | DEPOSITO EFECTIVO',
  ]);
});

test('un pago en Abonos se compara solo con pagos a tarjeta en soles', () => {
  const lines = [
    '2026',
    '04AGO 04AGO PAGO TARJETA AMEX 500.00 [ABONO]',
    '04AGO 04AGO ABON PLIN-Kenny 25.00 [ABONO]',
  ];
  const imported = parseBulkRows(pdfLinesToBulkText(lines, 'debito_abonos'), 'debito_abonos').rows;
  expect(imported.map((row) => row.body.concepto)).toEqual(['pago_tarjeta', 'ingreso']);
  const saved = [
    { id: 1, fecha: '2026-08-04', moneda: 'PEN', monto: 500, concepto: 'pago_tarjeta', metodoPago: 'debito', tarjeta: 'bbva', tarjetaPago: 'bcp_amex' },
    { id: 2, fecha: '2026-08-04', moneda: 'USD', monto: 500, concepto: 'pago_tarjeta', metodoPago: 'debito', tarjeta: 'bcp', tarjetaPago: 'bcp_amex' },
    { id: 3, fecha: '2026-08-04', moneda: 'PEN', monto: 25, concepto: 'ingreso', metodoPago: 'debito', tarjeta: 'bcp' },
  ];
  const comparison = compareBulkExpenses(imported, saved, 'bcp', 'debito_abonos');
  expect(comparison.matched).toBe(2);
  expect(comparison.pairs.map((pair) => pair.target?.id)).toEqual([3, 1]);
  expect(compareBulkExpenses(imported, saved.filter((row) => row.id !== 1), 'bcp', 'debito_abonos').matched).toBe(1);
  expect(compareBulkExpenses([{ ...imported[1], body: { ...imported[1].body, monto: 500 } }], [saved[0]], 'bcp', 'debito_abonos').matched).toBe(0);
});

test('limita los pagos del sistema al período del archivo con un día de margen', () => {
  const imported = parseBulkRows('ingreso | PEN | 25 | 01/08/2026 | ABON PLIN', 'debito_abonos').rows;
  const payment = {
    id: 81, fecha: '2026-07-10', moneda: 'PEN', monto: 1774.24, montoUsdAplicado: 520,
    concepto: 'pago_tarjeta', metodoPago: 'debito', tarjeta: 'bcp', tarjetaPago: 'io',
  };
  const comparison = compareBulkExpenses(imported, [payment], 'bcp', 'debito_abonos');
  expect(comparison.candidates).not.toContainEqual(payment);
  expect(comparison.matched).toBe(0);
  const matchingFile = parseBulkRows('pago_tarjeta | PEN | 1774.24 | 11/07/2026 | TRAN.CTAS.TERC.BM', 'debito_abonos').rows;
  expect(compareBulkExpenses(matchingFile, [payment], 'bcp', 'debito_abonos').pairs[0].target.id).toBe(81);
});

test('Abonos reserva las coincidencias exactas y muestra cada registro junto a su único par', () => {
  const imported = parseBulkRows([
    'ingreso | PEN | 100 | 05/11/2026 | YAPE A',
    'ingreso | PEN | 100 | 06/11/2026 | YAPE B',
    'ingreso | PEN | 100 | 06/11/2026 | YAPE C',
    'ingreso | PEN | 150 | 07/11/2026 | DEPOSITO',
  ].join('\n'), 'debito_abonos').rows;
  const income = { monto: 100, concepto: 'ingreso', moneda: 'PEN', metodoPago: 'debito', tarjeta: 'bcp' };
  const saved = [
    { ...income, id: 1, fecha: '2026-11-06' },
    { ...income, id: 2, fecha: '2026-11-06' },
    { ...income, id: 3, fecha: '2026-11-08', monto: 150 },
    { ...income, id: 4, fecha: '2026-11-05', concepto: 'pago_tarjeta', tarjetaPago: 'io' },
    { ...income, id: 5, fecha: '2026-11-05', tarjeta: 'bbva' },
    { ...income, id: 6, fecha: '2026-11-06', monto: 2000 },
  ];
  const comparison = compareBulkExpenses(imported, saved, 'bcp', 'debito_abonos');
  expect(comparison.displayRows.map(({ imported: source, saved: target }) => [source.notas, target?.id ?? null])).toEqual([
    ['YAPE A', null], ['YAPE B', 1], ['YAPE C', 2], ['DEPOSITO', 3],
  ]);
  expect(comparison.candidates.map(({ id }) => id)).toEqual([1, 2, 3]);
  expect(comparison.missing.map(({ notas }) => notas)).toEqual(['YAPE A']);
});

test('omite transferencias internas Interbank y BBVA de los abonos y cargos importados', () => {
  const lines = [
    'ingreso | PEN | 500 | 30/09/2026 | TRANSF.BCO.INTERBA * 123',
    'ingreso | PEN | 250 | 30/09/2026 | TRANSF.BCO.BBVA * 456',
    'ingreso | PEN | 100 | 30/09/2026 | TRANSF.DALE',
  ].join('\n');
  expect(parseBulkRows(lines, 'debito_abonos').rows.map((row) => row.body.monto)).toEqual([100]);
});

test('compara solo cobros recibidos de ventas por tarjeta y x500', () => {
  const imported = parseBulkRows('ingreso | PEN | 200 | 04/09/2026 | PAGO PARCIAL', 'debito_abonos').rows;
  const saleIncome = { id: 9, fecha: '2026-09-01', moneda: 'PEN', monto: 500, concepto: 'ingreso', metodoPago: 'debito', tarjeta: 'bcp', salePaymentType: 'card', saleReceivedAmount: 200, salePaymentHistory: [{ amount: 200, paidAt: '2026-09-04' }] };
  expect(compareBulkExpenses(imported, [saleIncome], 'bcp', 'debito_abonos').matched).toBe(1);
  expect(compareBulkExpenses(imported, [{ ...saleIncome, saleReceivedAmount: 0, salePaymentHistory: [] }], 'bcp', 'debito_abonos').matched).toBe(0);
});

test('concilia los depósitos de ventas en efectivo por el banco de cada cobro vigente', () => {
  const imported = parseBulkRows([
    'ingreso | PEN | 200 | 04/09/2026 | DEPOSITO',
    'ingreso | PEN | 300 | 04/09/2026 | DEPOSITO',
    'ingreso | PEN | 400 | 04/09/2026 | DEPOSITO',
  ].join('\n'), 'debito_abonos').rows;
  const saleIncome = {
    id: 9, fecha: '2026-09-01', moneda: 'PEN', monto: 1000, concepto: 'ingreso', metodoPago: 'debito',
    tarjeta: 'efectivo', salePaymentType: 'cash', salePaymentHistory: [
      { amount: 200, paidAt: '2026-09-04', bank: 'bcp' },
      { amount: 300, paidAt: '2026-09-04', bank: 'bbva' },
      { amount: 400, paidAt: '2026-09-04', bank: 'bcp', cancelledAt: '2026-09-05' },
    ],
  };
  const comparison = compareBulkExpenses(imported, [saleIncome], 'bcp', 'debito_abonos');
  expect(comparison.candidates).toEqual([expect.objectContaining({ monto: 200, tarjeta: 'bcp' })]);
  expect(comparison.missing.map(({ monto }) => monto)).toEqual([300, 400]);
});

test('permite marcar una transferencia genérica del abono como pago antes de comparar', async () => {
  const originalFetch = global.fetch;
  const saved = { id: 22, fecha: '2026-08-04', moneda: 'PEN', monto: 500, concepto: 'pago_tarjeta', metodoPago: 'debito', tarjeta: 'bbva', tarjetaPago: 'bcp_amex' };
  global.fetch = jest.fn(async (url) => ({ ok: true, json: async () => String(url).includes('/cards') ? [{ type: 'bcp_amex', label: 'BCP Amex' }] : [saved] }));
  try {
    render(<ModalGastoCreditoMasivo mode="debito" userId={1} onClose={jest.fn()} onSaved={jest.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Abonos' }));
    await waitFor(() => expect(screen.queryByText('Cargando abonos existentes para comparar...')).not.toBeInTheDocument());
    fireEvent.change(screen.getByLabelText('Líneas de abonos'), { target: { value: 'ingreso | PEN | 500 | 04/08/2026 | TRAN.CTAS.TERC.BM' } });
    expect(screen.getByText(/Coinciden por fecha y monto: 0\/1/)).toBeInTheDocument();
    expect(screen.queryByText(/Pago a tarjeta BCP_AMEX · Banco BBVA/)).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Tipo de abono línea 1'), { target: { value: 'pago_tarjeta' } });
    expect(screen.getByText(/Coinciden por fecha y monto: 1\/1/)).toBeInTheDocument();
    expect(screen.getByText(/Pago a tarjeta BCP_AMEX · Banco BBVA/)).toBeInTheDocument();
  } finally {
    global.fetch = originalFetch;
  }
});

test('guarda un pago nuevo de Abonos como pago a tarjeta en PEN', async () => {
  const originalFetch = global.fetch;
  global.fetch = jest.fn(async (url) => ({ ok: true, json: async () => String(url).includes('/cards') ? [{ type: 'bcp_amex', label: 'BCP Amex' }] : [] }));
  localStorage.setItem('token', 'test-token');
  createExpenseWithDuplicateCheck.mockResolvedValue({ id: 44 });
  try {
    render(<ModalGastoCreditoMasivo mode="debito" userId={1} onClose={jest.fn()} onSaved={jest.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Abonos' }));
    fireEvent.change(screen.getByLabelText('Líneas de abonos'), { target: { value: 'pago_tarjeta | PEN | 500 | 04/08/2026 | PAGO TARJETA AMEX' } });
    await screen.findByRole('option', { name: 'BCP Amex' });
    await waitFor(() => expect(screen.queryByText('Cargando abonos existentes para comparar...')).not.toBeInTheDocument());
    expect(screen.getByLabelText('Tarjeta pagada en abonos nuevos')).toHaveValue('bcp_amex');
    fireEvent.click(screen.getByRole('button', { name: 'Guardar masivo' }));
    await waitFor(() => expect(createExpenseWithDuplicateCheck).toHaveBeenCalledWith(expect.objectContaining({
      concepto: 'pago_tarjeta', metodoPago: 'debito', moneda: 'PEN', monto: 500,
      tarjeta: 'bcp', tarjetaPago: 'bcp_amex', pagoObjetivo: 'PEN',
    }), { userId: 1, notify: false }));
  } finally {
    global.fetch = originalFetch;
    localStorage.removeItem('token');
    createExpenseWithDuplicateCheck.mockReset();
  }
});

test('la vista Abonos compara ingresos del banco y guarda solo los nuevos', async () => {
  const originalFetch = global.fetch;
  const saved = { id: 12, fecha: '2026-08-01', moneda: 'PEN', monto: 25, concepto: 'ingreso', metodoPago: 'debito', tarjeta: 'bcp', notas: 'ABON PLIN' };
  const unrelated = { ...saved, id: 14, concepto: 'pago_tarjeta', monto: 4100, fecha: '2026-08-03', tarjetaPago: 'io' };
  global.fetch = jest.fn(async (url) => ({ ok: true, json: async () => String(url).includes('/cards') ? [] : [unrelated, saved] }));
  localStorage.setItem('token', 'test-token');
  createExpenseWithDuplicateCheck.mockResolvedValue({ id: 13 });
  try {
    const onSaved = jest.fn();
    render(<ModalGastoCreditoMasivo mode="debito" userId={1} onClose={jest.fn()} onSaved={onSaved} />);
    fireEvent.click(screen.getByRole('button', { name: 'Abonos' }));
    expect(screen.getByLabelText('Banco del abono')).toBeInTheDocument();
    expect(screen.queryByText('Tarjeta pagada en todas las líneas')).not.toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText('Cargando abonos existentes para comparar...')).not.toBeInTheDocument());
    fireEvent.change(screen.getByLabelText('Líneas de abonos'), { target: { value: 'ingreso | PEN | 25 | 01/08/2026 | ABON PLIN\ningreso | PEN | 4100 | 03/08/2026 | DEPOSITO EFECTIVO' } });
    expect(screen.getByText(/Coinciden por fecha y monto: 1\/2/)).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Coincidencias en el sistema (1)' })).toBeInTheDocument();
    expect(screen.queryByText('Pago a tarjeta IO · Banco BCP')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Guardar masivo' }));
    await waitFor(() => expect(createExpenseWithDuplicateCheck).toHaveBeenCalledTimes(1));
    expect(createExpenseWithDuplicateCheck).toHaveBeenCalledWith(expect.objectContaining({
      concepto: 'ingreso', metodoPago: 'debito', tarjeta: 'bcp', moneda: 'PEN', monto: 4100,
    }), { userId: 1, notify: false });
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
  } finally {
    global.fetch = originalFetch;
    localStorage.removeItem('token');
    createExpenseWithDuplicateCheck.mockReset();
  }
});

test('lee la columna Dólares del PDF Amex aunque el pago termine en signo menos', () => {
  const item = (str, x, y) => ({ str, transform: [1, 0, 0, 1, x, y] });
  const lines = pdfTextItemsToLines([
    item('2026', 45, 620), item('Soles', 471, 603), item('Dólares', 524, 603),
    item('24Ago', 47, 561), item('23Ago', 92, 561), item('PAGO BANCA MOVIL', 136, 561), item('PAGO', 410, 561), item('564.97-', 485, 561),
    item('24Ago', 47, 534), item('23Ago', 92, 534), item('PAGO BANCA MOVIL', 136, 534), item('PAGO', 410, 534), item('700.00-', 545, 534),
    item('25Ago', 47, 501), item('23Ago', 92, 501), item('PAYPAL *EBAY US', 136, 501), item('840', 321, 501), item('CONSUMO', 410, 501), item('850.00', 545, 501),
  ]);
  expect(lines).toContain('24Ago 23Ago PAGO BANCA MOVIL PAGO 564.97- [PEN]');
  expect(lines).toContain('24Ago 23Ago PAGO BANCA MOVIL PAGO 700.00- [USD]');
  const payments = pdfLinesToBulkText(lines, 'debito');
  expect(payments).toContain('pago_tarjeta | PEN | 564.97 | 23/08/2026');
  expect(payments).toContain('pago_tarjeta | USD | 700 | 23/08/2026');
  expect(pdfLinesToBulkText(lines)).toContain('inversion | USD | 850 | 23/08/2026');
});

test('lee los consumos de todas las páginas Amex aunque el resumen diga Cuenta de cargo', () => {
  const item = (str, x, y) => ({ str, transform: [1, 0, 0, 1, x, y] });
  const firstPage = pdfTextItemsToLines([
    item('24/08/26 22/09/26', 45, 762), item('Cuenta de cargo', 411, 706),
    item('Soles', 471, 603), item('Dólares', 524, 603),
    item('25Ago', 47, 501), item('23Ago', 92, 501), item('PAYPAL *EBAY US 840', 136, 501), item('CONSUMO', 410, 501), item('850.00', 545, 501),
    item('04Set', 47, 321), item('03Set', 92, 321), item('PAYPAL *EBAY US 840', 136, 321), item('CONSUMO', 410, 321), item('500.00', 545, 321),
  ]);
  const secondPage = pdfTextItemsToLines([
    item('Soles', 471, 684), item('Dólares', 524, 684),
    item('21Set', 47, 516), item('19Set', 92, 516), item('PAYPAL *EBAY US 840', 136, 516), item('CONSUMO', 410, 516), item('269.99', 545, 516),
  ]);
  expect(firstPage.every((line) => !line.includes('[CARGO]'))).toBe(true);
  const parsed = parseBulkRows(pdfLinesToBulkText([...firstPage, ...secondPage]));
  expect(parsed.errors).toEqual([]);
  expect(parsed.rows.map((row) => row.body.fecha)).toEqual(['2026-08-23', '2026-09-03', '2026-09-19']);
});

test('Mercado Pago positivo es un consumo y PAGO BANCA MOVIL sigue siendo pago', () => {
  const lines = [
    '2026',
    '25Ago 23Ago MERCADO PAGO 604 CONSUMO 45.00 [PEN]',
    '25Ago 23Ago MERCADOPAGO 840 CONSUMO 12.50 [USD]',
    '25Ago 23Ago PAGO BANCA MOVIL PAGO 700.00 [USD]',
  ];
  const gastos = pdfLinesToBulkText(lines, 'credito');
  expect(gastos).toContain('gusto | PEN | 45 | 23/08/2026');
  expect(gastos).toContain('gusto | USD | 12.5 | 23/08/2026');
  expect(gastos).not.toContain('700');
  const pagos = pdfLinesToBulkText(lines, 'debito');
  expect(pagos).toContain('pago_tarjeta | USD | 700 | 23/08/2026');
  expect(pagos).not.toContain('MERCADO PAGO');
  const csv = [
    'Fecha,Descripcion,Monto,Moneda',
    '23/08/2026,OTRO COMERCIO,-30.00,PEN',
    '23/08/2026,MERCADO PAGO,45.00,PEN',
  ].join('\n');
  expect(spreadsheetToBulkLines(Buffer.from(csv, 'utf8'), 'movimientos.csv')).toContain('gusto | PEN | 45 | 23/08/2026 | MERCADO PAGO');
});

test('gastos de débito incluye ITF y compara cargos con egresos de todos los bancos', () => {
  const pdf = pdfLinesToBulkText([
    '2026',
    '25Ago 23Ago MERCADO PAGO 604 CONSUMO 45.00 [PEN]',
    '25Ago 23Ago ITF POR PAGO TARJETA 0.20 [PEN]',
    '25Ago 23Ago PAGO BANCA MOVIL PAGO 700.00 [USD]',
    '25Ago 23Ago DEVOLUCION COMPRA DEVOLUCION 12.00- [PEN]',
  ], 'debito_gastos');
  expect(pdf).toContain('gusto | PEN | 45 | 23/08/2026');
  expect(pdf).toContain('itf | PEN | 0.2 | 23/08/2026');
  expect(pdf).not.toContain('700');
  expect(pdf).not.toContain('DEVOLUCION');
  const parsed = parseBulkRows(pdf, 'debito_gastos');
  expect(parsed.errors).toEqual([]);
  expect(parsed.rows.map((row) => row.body.metodoPago)).toEqual(['debito', 'debito']);
  expect(parseBulkRows('pago_tarjeta | PEN | 700 | 23/08/2026', 'debito_gastos').rows).toHaveLength(1);
  const imported = [
    { lineNumber: 1, body: { fecha: '2026-08-23', moneda: 'PEN', monto: 45, concepto: 'gusto' } },
    { lineNumber: 2, body: { fecha: '2026-08-23', moneda: 'USD', monto: 12.5, concepto: 'gusto' } },
  ];
  const saved = [
    { id: 1, fecha: '2026-08-23', moneda: 'PEN', monto: 45, concepto: 'gusto', metodoPago: 'debito', tarjeta: 'bcp' },
    { id: 2, fecha: '2026-08-23', moneda: 'USD', monto: 12.5, concepto: 'gusto', metodoPago: 'credito', tarjeta: 'bcp_amex' },
    { id: 3, fecha: '2026-08-23', moneda: 'PEN', monto: 700, concepto: 'pago_tarjeta', metodoPago: 'debito', tarjeta: 'bcp' },
    { id: 4, fecha: '2026-08-23', moneda: 'PEN', monto: 45, concepto: 'ingresos', metodoPago: 'debito', tarjeta: 'bcp' },
    { id: 5, fecha: '2026-08-23', moneda: 'USD', monto: 12.5, concepto: 'itf', metodoPago: 'debito', tarjeta: 'interbank' },
  ];
  const comparison = compareBulkExpenses(imported, saved, 'bcp', 'debito_gastos');
  expect(comparison.matched).toBe(2);
  expect(comparison.candidates.map((row) => row.id)).toEqual([5, 1, 3]);
});

test('cargos IO se cotejan con pagos a tarjeta y otros gastos guardados del período', () => {
  const parsed = parseBulkRows(pdfLinesToBulkText([
    '2026',
    '02AGO 02AGO IO D000075135395 1,774.24 [CARGO]',
    '03AGO 03AGO YC-IO*WALTER GONZA 85.00 [CARGO]',
  ], 'debito_gastos'), 'debito_gastos');
  const saved = [
    { id: 81, fecha: '2026-08-02', moneda: 'PEN', monto: 1774.24, montoUsdAplicado: 520, concepto: 'pago_tarjeta', metodoPago: 'debito', tarjeta: 'bcp', tarjetaPago: 'io' },
    { id: 82, fecha: '2026-08-03', moneda: 'PEN', monto: 85, concepto: 'gusto', metodoPago: 'debito', tarjeta: 'bcp' },
    { id: 83, fecha: '2026-08-03', moneda: 'PEN', monto: 85, concepto: 'gusto', metodoPago: 'debito', tarjeta: 'bbva' },
    { id: 84, fecha: '2026-07-01', moneda: 'PEN', monto: 100, concepto: 'pago_tarjeta', metodoPago: 'debito', tarjeta: 'bcp', tarjetaPago: 'io' },
  ];
  const comparison = compareBulkExpenses(parsed.rows, saved, 'bcp', 'debito_gastos');
  expect(comparison.candidates.map((row) => row.id)).toEqual([81, 82, 83]);
  expect(comparison.pairs.map((pair) => pair.target?.id)).toEqual([81, 82]);
});

test('importa un gasto de débito con el concepto del catálogo y ofrece Gusto una sola vez', async () => {
  const originalFetch = global.fetch;
  global.fetch = jest.fn(async () => ({ ok: true, json: async () => [] }));
  localStorage.setItem('token', 'test-token');
  createExpenseWithDuplicateCheck.mockResolvedValue({ id: 101 });
  try {
    const { getByRole } = render(<ModalGastoCreditoMasivo mode="debito" initialDebitView="gastos" userId={1}
      expenseConcepts={[
        { value: 'gustos', label: 'gusto', appliesDebit: true },
        { value: 'mantenimiento', label: 'Mantenimiento', appliesDebit: true },
        { value: 'solo_credito', label: 'Solo crédito', appliesDebit: false },
      ]} />);
    fireEvent.change(screen.getByLabelText('Líneas de gastos'), { target: { value: 'Mantenimiento | PEN | 45 | 23/08/2026 | Compra' } });
    const select = await screen.findByRole('combobox', { name: 'Tipo de gasto 1' });
    expect(select).toHaveValue('mantenimiento');
    expect(Array.from(select.options).filter((option) => /^gustos?$/i.test(option.text))).toHaveLength(1);
    expect(Array.from(select.options).map((option) => option.value)).toEqual(expect.arrayContaining(['comida', 'gusto', 'itf', 'pago_tarjeta', 'mantenimiento']));
    expect(select.querySelector('option[value="solo_credito"]')).toBeNull();
    fireEvent.click(getByRole('button', { name: 'Guardar masivo' }));
    await waitFor(() => expect(createExpenseWithDuplicateCheck).toHaveBeenCalledWith(expect.objectContaining({ concepto: 'mantenimiento', metodoPago: 'debito' }), expect.any(Object)));
  } finally {
    global.fetch = originalFetch;
    localStorage.removeItem('token');
  }
});

test('pide el nombre al cambiar un cargo de débito a Préstamo y lo guarda junto al movimiento', async () => {
  const originalFetch = global.fetch;
  global.fetch = jest.fn(async () => ({ ok: true, json: async () => [] }));
  localStorage.setItem('token', 'test-token');
  createExpenseWithDuplicateCheck.mockResolvedValue({ id: 70 });
  try {
    render(<ModalGastoCreditoMasivo mode="debito" initialDebitView="gastos" userId={1}
      expenseConcepts={[{ value: 'prestamos', label: 'prestamos', appliesDebit: true }]} />);
    fireEvent.change(screen.getByLabelText('Líneas de gastos'), { target: { value: 'gusto | PEN | 100 | 07/12/2026 | Transferencia' } });
    const select = await screen.findByRole('combobox', { name: 'Tipo de gasto 1' });
    expect(Array.from(select.options).filter((option) => /pr[eé]stamos?/i.test(option.label))).toHaveLength(1);
    fireEvent.change(select, { target: { value: 'prestamo_cliente' } });
    const name = await screen.findByRole('textbox', { name: 'A quién le prestaste, línea 1' });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar masivo' }));
    expect(screen.getByText('Línea 1: indica a quién le prestaste.')).toBeInTheDocument();
    fireEvent.change(name, { target: { value: ' Jorge ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar masivo' }));
    await waitFor(() => expect(createExpenseWithDuplicateCheck).toHaveBeenCalledWith(expect.objectContaining({
      concepto: 'prestamo_cliente', prestamoPersona: 'Jorge', metodoPago: 'debito', monto: 100,
    }), expect.any(Object)));
  } finally {
    global.fetch = originalFetch;
    localStorage.removeItem('token');
  }
});

test('el botón junto a la contraseña permite comparar y guardar gastos de débito', async () => {
  const originalFetch = global.fetch;
  const item = (str, x, y) => ({ str, transform: [1, 0, 0, 1, x, y] });
  pdfjsLib.getDocument.mockReturnValue({ promise: Promise.resolve({
    numPages: 1,
    getPage: async () => ({ getTextContent: async () => ({ items: [
      item('2026', 45, 620), item('Soles', 471, 603), item('Dólares', 524, 603),
      item('25Ago', 47, 561), item('23Ago', 92, 561), item('MERCADO PAGO', 136, 561), item('604', 321, 561), item('CONSUMO', 410, 561), item('45.00', 490, 561),
      item('25Ago', 47, 545), item('23Ago', 92, 545), item('ITF POR PAGO TARJETA', 136, 545), item('0.20', 490, 545),
      item('25Ago', 47, 534), item('23Ago', 92, 534), item('PAGO BANCA MOVIL', 136, 534), item('PAGO', 410, 534), item('700.00-', 545, 534),
    ] }) }),
  }) });
  const saved = [
    { id: 1, fecha: '2026-08-23', moneda: 'PEN', monto: 45, concepto: 'gusto', metodoPago: 'debito', tarjeta: 'bcp' },
    { id: 3, fecha: '2026-08-23', moneda: 'PEN', monto: 45, concepto: 'gusto', metodoPago: 'credito', tarjeta: 'bcp_amex' },
    { id: 2, fecha: '2026-08-23', moneda: 'USD', monto: 700, concepto: 'pago_tarjeta', metodoPago: 'debito', tarjeta: 'bcp' },
  ];
  global.fetch = jest.fn(async (url) => ({ ok: true, json: async () => String(url).includes('/cards') ? [] : saved }));
  localStorage.setItem('token', 'test-token');
  createExpenseWithDuplicateCheck.mockResolvedValue({ id: 4 });
  try {
    const onSaved = jest.fn();
    const { container } = render(<ModalGastoCreditoMasivo mode="debito" userId={1} onClose={jest.fn()} onSaved={onSaved} />);
    fireEvent.click(screen.getByRole('button', { name: 'Gastos (cargos)' }));
    expect(screen.getByText('Agregar gastos masivos (Débito)')).toBeInTheDocument();
    expect(screen.getByText('Tarjeta gasto')).toBeInTheDocument();
    expect(screen.queryByText('Tarjeta pagada en todas las líneas')).not.toBeInTheDocument();
    const pdfFile = new File(['pdf'], 'estado.pdf', { type: 'application/pdf' });
    Object.defineProperty(pdfFile, 'arrayBuffer', { value: async () => new ArrayBuffer(1) });
    fireEvent.change(container.querySelector('input[type="file"]'), { target: { files: [pdfFile] } });
    expect(await screen.findByText(/Coinciden por fecha y monto: 1\/2/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/^Tarjeta gasto/), { target: { value: 'bbva' } });
    expect(screen.getByText(/Coinciden por fecha y monto: 1\/2/)).toBeInTheDocument();
    expect(screen.getByText('Comparación con cargos de todos los bancos de débito')).toBeInTheDocument();
    expect(screen.getByLabelText('Líneas de gastos').value).toContain('itf | PEN | 0.2');
    expect(screen.getByLabelText('Líneas de gastos').value).not.toContain('pago_tarjeta');
    fireEvent.click(screen.getByRole('button', { name: 'Guardar masivo' }));
    await waitFor(() => expect(createExpenseWithDuplicateCheck).toHaveBeenCalledTimes(1));
    expect(createExpenseWithDuplicateCheck.mock.calls[0][0]).toMatchObject({ concepto: 'itf', metodoPago: 'debito', moneda: 'PEN', monto: 0.2, tarjeta: 'bbva' });
    expect(createExpenseWithDuplicateCheck.mock.calls[0][0]).not.toHaveProperty('tarjetaPago');
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
  } finally {
    global.fetch = originalFetch;
    pdfjsLib.getDocument.mockReset();
    createExpenseWithDuplicateCheck.mockReset();
    localStorage.removeItem('token');
  }
});

test('guarda un cargo de pago a tarjeta con el banco de origen y la tarjeta pagada', async () => {
  const originalFetch = global.fetch;
  global.fetch = jest.fn(async (url) => ({ ok: true, json: async () => String(url).includes('/cards') ? [{ type: 'bcp_amex', label: 'BCP Amex' }] : [] }));
  localStorage.setItem('token', 'test-token');
  createExpenseWithDuplicateCheck.mockResolvedValue({ id: 98 });
  try {
    render(<ModalGastoCreditoMasivo mode="debito" userId={1} onClose={jest.fn()} onSaved={jest.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Gastos (cargos)' }));
    fireEvent.change(screen.getByLabelText(/^Tarjeta gasto/), { target: { value: 'bbva' } });
    fireEvent.change(screen.getByLabelText('Líneas de gastos'), { target: { value: 'pago_tarjeta | PEN | 3635.15 | 07/08/2026 | PAG.T.PROP.AMEX.BM' } });
    await waitFor(() => expect(screen.getByLabelText('Tarjeta pagada línea 1')).toHaveValue('bcp_amex'));
    await waitFor(() => expect(screen.queryByText('Cargando gastos existentes para comparar...')).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'Guardar masivo' }));
    await waitFor(() => expect(createExpenseWithDuplicateCheck).toHaveBeenCalledWith(expect.objectContaining({
      concepto: 'pago_tarjeta', metodoPago: 'debito', moneda: 'PEN', monto: 3635.15,
      tarjeta: 'bbva', tarjetaPago: 'bcp_amex', pagoObjetivo: 'PEN',
    }), expect.anything()));
  } finally {
    global.fetch = originalFetch;
    createExpenseWithDuplicateCheck.mockReset();
    localStorage.removeItem('token');
  }
});

test('Guardar masivo envía el pago en soles y conserva monto USD y tipo de cambio', async () => {
  const originalFetch = global.fetch;
  global.fetch = jest.fn(async (url) => ({ ok: true, json: async () => String(url).includes('/cards') ? [{ type: 'io', label: 'iO' }] : [] }));
  localStorage.setItem('token', 'test-token');
  createExpenseWithDuplicateCheck.mockResolvedValue({ id: 1 });
  const onSaved = jest.fn();
  try {
    render(<ModalGastoCreditoMasivo mode="debito" userId={1} onClose={jest.fn()} onSaved={onSaved} />);
    await screen.findByRole('option', { name: 'iO' });
    await waitFor(() => expect(screen.queryByText('Cargando pagos existentes para comparar...')).not.toBeInTheDocument());
    fireEvent.change(screen.getByLabelText('Líneas de pagos'), { target: { value: 'pago_tarjeta | USD | 100 | 05/10/2026 | Banco' } });
    fireEvent.click(await screen.findByRole('button', { name: 'Tipo de cambio línea 1' }));
    fireEvent.change(screen.getByLabelText('Tipo de cambio para línea 1'), { target: { value: '3.75' } });
    expect(screen.getByText('Equivale a S/ 375.00')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Guardar masivo' }));
    await waitFor(() => expect(createExpenseWithDuplicateCheck).toHaveBeenCalledWith(expect.objectContaining({
      moneda: 'PEN', monto: 375, pagoObjetivo: 'USD', montoUsdAplicado: 100, tipoCambioDia: 3.75,
      tarjeta: 'bcp', tarjetaPago: 'io',
    }), { userId: 1, notify: false }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
  } finally {
    global.fetch = originalFetch;
    localStorage.removeItem('token');
    createExpenseWithDuplicateCheck.mockReset();
  }
});

test('un TC ingresado encuentra el pago en otro banco y evita duplicarlo', async () => {
  const originalFetch = global.fetch;
  const saved = { id: 9, fecha: '2026-10-05', moneda: 'PEN', monto: 375, metodoPago: 'debito', concepto: 'pago_tarjeta', tarjeta: 'bbva', tarjetaPago: 'io' };
  global.fetch = jest.fn(async (url) => ({ ok: true, json: async () => String(url).includes('/cards') ? [{ type: 'io', label: 'iO' }] : [saved] }));
  localStorage.setItem('token', 'test-token');
  createExpenseWithDuplicateCheck.mockClear();
  try {
    render(<ModalGastoCreditoMasivo mode="debito" userId={1} onClose={jest.fn()} onSaved={jest.fn()} />);
    await screen.findByRole('option', { name: 'iO' });
    await waitFor(() => expect(screen.queryByText('Cargando pagos existentes para comparar...')).not.toBeInTheDocument());
    fireEvent.change(screen.getByLabelText('Líneas de pagos'), { target: { value: 'pago_tarjeta | USD | 100 | 05/10/2026 | Banco' } });
    fireEvent.click(await screen.findByRole('button', { name: 'Tipo de cambio línea 1' }));
    fireEvent.change(screen.getByLabelText('Tipo de cambio para línea 1'), { target: { value: '3.75' } });
    await waitFor(() => expect(screen.getByText(/Coinciden por fecha y monto: 1\/1/)).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'Guardar masivo' }));
    expect(screen.getByText('No hay gastos pendientes sin marcar para guardar.')).toBeInTheDocument();
    expect(createExpenseWithDuplicateCheck).not.toHaveBeenCalled();
  } finally {
    global.fetch = originalFetch;
    localStorage.removeItem('token');
  }
});

test('guarda un pago importado en dólares como soles pagados con el tipo de cambio elegido', () => {
  expect(debitPaymentBody({ moneda: 'USD', monto: 100, fecha: '2026-10-05' }, '3.75')).toMatchObject({
    moneda: 'PEN', monto: 375, pagoObjetivo: 'USD', montoUsdAplicado: 100, tipoCambioDia: 3.75,
  });
  expect(debitPaymentBody({ moneda: 'PEN', monto: 375 }, '3.75')).toMatchObject({
    moneda: 'PEN', monto: 375, pagoObjetivo: 'USD', montoUsdAplicado: 100, tipoCambioDia: 3.75,
  });
});

test('compara pagos de débito entre dólares y soles solo cuando hay tipo de cambio', () => {
  const imported = [{ lineNumber: 1, body: { fecha: '2026-10-05', moneda: 'USD', monto: 100, metodoPago: 'debito', concepto: 'pago_tarjeta' } }];
  const saved = [{ id: 9, fecha: '2026-10-05', moneda: 'PEN', monto: 375, metodoPago: 'debito', concepto: 'pago_tarjeta', tarjeta: 'bcp', tarjetaPago: 'io' }];
  expect(compareBulkExpenses(imported, saved, 'io', 'debito').matched).toBe(0);
  expect(compareBulkExpenses(imported, saved, 'io', 'debito', { 1: '3.75' }).pairs[0].target.id).toBe(9);
  expect(compareBulkExpenses(imported, [{ ...saved[0], monto: 380, tasaUsdPen: '3.8', montoUsdAplicado: '100' }], 'io', 'debito').matched).toBe(1);
  expect(compareBulkExpenses(imported, [{ ...saved[0], tasaUsdPen: '3.75' }], 'io', 'debito').matched).toBe(1);
  expect(compareBulkExpenses(imported, [{ ...saved[0], tasaUsdPen: '3.8' }], 'io', 'debito', { 1: '3.75' }).matched).toBe(1);
  expect(compareBulkExpenses(imported, [{ ...saved[0], tasaUsdPen: '3.8', montoUsdAplicado: '100' }], 'io', 'debito').matched).toBe(0);
  const solesImported = [{ ...imported[0], body: { ...imported[0].body, moneda: 'PEN', monto: 375 } }];
  const dollarsSaved = [{ ...saved[0], moneda: 'USD', monto: 100 }];
  expect(compareBulkExpenses(solesImported, [{ ...dollarsSaved[0], tasaUsdPen: '3.75' }], 'io', 'debito').matched).toBe(1);
});

test('muestra el equivalente USD de un pago en soles del sistema y oculta TC si ya coincide', async () => {
  const originalFetch = global.fetch;
  const saved = { id: 9, fecha: '2026-10-05', moneda: 'PEN', monto: 375, tasaUsdPen: '3.75', metodoPago: 'debito', concepto: 'pago_tarjeta', tarjeta: 'bbva', tarjetaPago: 'io' };
  global.fetch = jest.fn(async (url) => ({ ok: true, json: async () => String(url).includes('/cards') ? [{ type: 'io', label: 'iO' }] : [saved] }));
  try {
    render(<ModalGastoCreditoMasivo mode="debito" userId={1} onClose={jest.fn()} onSaved={jest.fn()} />);
    fireEvent.change(screen.getByLabelText('Líneas de pagos'), { target: { value: 'pago_tarjeta | USD | 100 | 05/10/2026 | Banco' } });
    expect(await screen.findByText(/Equivale a \$ 100\.00/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Tipo de cambio línea 1' })).not.toBeInTheDocument();
    localStorage.setItem('token', 'test-token');
    fireEvent.click(screen.getByRole('button', { name: 'Guardar masivo' }));
    expect(screen.getByText('No hay gastos pendientes sin marcar para guardar.')).toBeInTheDocument();
    expect(createExpenseWithDuplicateCheck).not.toHaveBeenCalled();
  } finally {
    global.fetch = originalFetch;
    localStorage.removeItem('token');
  }
});

test('lee consumos, omite pagos y conserva devoluciones del estado BCP', () => {
  const text = pdfLinesToBulkText([
    '24/07/26 23/08/26',
    '10Ago 07Ago PAYPAL *EBAY US 786762515 840 CONSUMO 22.60',
    '10Ago 07Ago PAGO BANCA MOVIL PAGO 1,072.00-',
    '31Jul 30Jul PAYPAL *EBAY US 786762515 840 DEVOLUCION 495.97-',
    '27Jul 25Jul CE / PEDIDOSYA PLUS MIRAFLORES 604 CONSUMO 10.14',
  ]);

  expect(text).toContain('inversion | USD | 22.6 | 07/08/2026');
  expect(text).toContain('cashback | USD | 495.97 | 30/07/2026');
  expect(text).toContain('comida | PEN | 10.14 | 25/07/2026');
  expect(text).not.toContain('1,072.00');
});

test('clasifica automáticamente comercios conocidos del PDF', () => {
  const text = pdfLinesToBulkText([
    '01/08/26 31/08/26',
    '05Ago 04Ago EVARISTO 604 CONSUMO 20.00',
    '06Ago 05Ago PVEA SUPERMERCADO 604 CONSUMO 30.00',
    '07Ago 06Ago AMAZON PRIME 840 CONSUMO 14.99',
    '08Ago 07Ago ALIGNET 604 CONSUMO 45.00',
    '09Ago 08Ago PAYPAL *EBAY US 840 CONSUMO 120.00',
    '10Ago 09Ago SP CENTEX LUXURY GOODS 840 CONSUMO 250.00',
    '11Ago 10Ago PAYPAL *EBAY US 840 DEVOLUCION 50.00-',
  ]);

  expect(text).toContain('comida | PEN | 20');
  expect(text).toContain('comida | PEN | 30');
  expect(text).toContain('gastos_recurrentes | USD | 14.99');
  expect(text).toContain('pago_envios | PEN | 45');
  expect(text).toContain('inversion | USD | 120');
  expect(text).toContain('inversion | USD | 250');
  expect(text).toContain('cashback | USD | 50');
});

test('clasifica Alignet y Eshopex como envíos, y cadenas de comida como comida', () => {
  const text = pdfLinesToBulkText([
    '01/09/26 30/09/26',
    '05Sep 04Sep ALIGNET*MALL ALIGNETPS LIMA PE 604 CONSUMO 42.00',
    '06Sep 05Sep Eshopex Peru Lince PE 604 CONSUMO 85.00',
    '07Sep 06Sep MCDONALDS MIRAFLORES 604 CONSUMO 28.00',
    '08Sep 07Sep OXXO SAN ISIDRO 604 CONSUMO 12.00',
    '09Sep 08Sep KFC LIMA 604 CONSUMO 35.00',
  ]);

  expect(text).toContain('pago_envios | PEN | 42 | 04/09/2026');
  expect(text).toContain('pago_envios | PEN | 85 | 05/09/2026');
  expect(text).toContain('comida | PEN | 28 | 06/09/2026');
  expect(text).toContain('comida | PEN | 12 | 07/09/2026');
  expect(text).toContain('comida | PEN | 35 | 08/09/2026');
});

test('clasifica plataformas de delivery como comida', () => {
  const text = pdfLinesToBulkText([
    '01/09/26 30/09/26',
    '05Sep 04Sep RAPPI PERU 604 CONSUMO 42.00',
    '06Sep 05Sep PEDIDOS YA PLUS 604 CONSUMO 18.90',
    '07Sep 06Sep UBER EATS 604 CONSUMO 31.50',
    '08Sep 07Sep DIDI FOOD 604 CONSUMO 22.00',
  ]);

  expect(text.split('\n')).toHaveLength(4);
  expect(text.split('\n').every((line) => line.startsWith('comida | PEN |'))).toBe(true);
});

test('clasifica RIDES y viajes Uber como transporte en PDF y texto masivo', () => {
  const text = pdfLinesToBulkText([
    'Ciclo de facturación: 26/08/2026 al 25/09/2026',
    'Consumos directos (Sin cuotas)',
    '27-AGO RIDES 12.90 [PEN]',
    '27-AGO UBER RIDES 19.70 [PEN]',
    '28-AGO UBER TRIP 8.50 [PEN]',
    '29-AGO UBER EATS 24.00 [PEN]',
  ]);
  const parsed = parseBulkRows([
    'gusto | PEN | 12.90 | 27/08/2026 | RIDES',
    'gusto | PEN | 19.70 | 27/08/2026 | UBER RIDES',
    'gusto | PEN | 8.50 | 28/08/2026 | UBER TRIP',
    'comida | PEN | 24.00 | 29/08/2026 | UBER EATS',
  ].join('\n'));

  expect(text.split('\n').map((line) => line.split(' | ')[0])).toEqual([
    'transporte', 'transporte', 'transporte', 'comida',
  ]);
  expect(parsed.errors).toEqual([]);
  expect(parsed.rows.map((row) => row.body.concepto)).toEqual([
    'transporte', 'transporte', 'transporte', 'comida',
  ]);
});

test('prioriza la columna visual Dólares aunque el movimiento BCP no tenga código 840', () => {
  const text = pdfLinesToBulkText([
    '24/08/26 23/09/26',
    '14Set 11Set PAYPAL *IMEI CHECK 35314369001 GB CONSUMO 10.50 [USD]',
    '14Set 12Set Mol *SC CARBON PRO HQ S 40720659785 RO CONSUMO 5.25 [USD]',
    '13Set 13Set LARCO C4 LIMA PE CONSUMO 6.89 [PEN]',
  ]);

  expect(text).toContain('gusto | USD | 10.5 | 11/09/2026');
  expect(text).toContain('gusto | USD | 5.25 | 12/09/2026');
  expect(text).toContain('gusto | PEN | 6.89 | 13/09/2026');
});

test('ignora dirección, tarjeta enmascarada y periodo del encabezado', () => {
  const text = pdfLinesToBulkText([
    'AV.LOS GORRIONES N.288 MZ.B LT 377-89XX-XXXX-0962 24/07/26 23/08/26',
    '10Ago 07Ago PAYPAL *EBAY US 786762515 840 CONSUMO 22.60',
  ]);

  expect(text).not.toContain('GORRIONES');
  expect(text).not.toContain('962');
  expect(text.split('\n')).toHaveLength(1);
});

test('lee el CSV de Interbank, importa consumos negativos y omite pagos positivos', () => {
  const parsed = parseBulkRows([
    'Fecha,"Descripcion","Moneda","Monto"',
    '2026-09-25,"SEGURO DESGRAVAMEN","S/","-4.64"',
    '2026-09-24,"Vercel Pro","$","-20.00"',
    '2026-09-21,"PAGO TARJ WEB APP","$","57.86"',
  ].join('\n'));

  expect(parsed.errors).toEqual([]);
  expect(parsed.rows).toHaveLength(2);
  expect(parsed.rows[0].body).toMatchObject({ fecha: '2026-09-25', moneda: 'PEN', monto: 4.64, concepto: 'desgravamen' });
  expect(parsed.rows[1].body).toMatchObject({ fecha: '2026-09-24', moneda: 'USD', monto: 20, notas: 'Vercel Pro' });
});

test('conserva fechas día/mes/año al cargar un CSV con movimientos de octubre', () => {
  const csv = [
    'Fecha,Descripción,Monto,Moneda,Estado',
    '03/10/2026,PEDIDOSYA FOOD,-87.2,PEN,EN PROCESO',
    '02/10/2026,PAGO DE TARJETA,140.0,USD,',
    '01/10/2026,UBER RIDES,-5.4,PEN,',
    '30/09/2026,UBER RIDES,-3.8,PEN,',
  ].join('\n');
  const lines = spreadsheetToBulkLines(Buffer.from(csv, 'utf8'), 'movimientos_sep_oct_2026_actualizado.csv');
  const parsed = parseBulkRows(lines.join('\n'));

  expect(parsed.errors).toEqual([]);
  expect(parsed.rows.map((row) => row.body.fecha)).toEqual([
    '2026-10-03', '2026-10-01', '2026-09-30',
  ]);
  expect(parsed.rows[1].body.concepto).toBe('transporte');
});

test('lee XLSX/CSV con columnas separadas de soles y dólares sin confundirlas', () => {
  const parsed = parseBulkRows([
    'Fecha,Descripcion,Soles,Dolares',
    '11/09/2026,PAYPAL IMEI CHECK,,10.50',
    '12/09/2026,LARCO C4,6.89,',
    '13/09/2026,PAGO TARJETA,-100.00,',
  ].join('\n'));

  expect(parsed.errors).toEqual([]);
  expect(parsed.rows).toHaveLength(2);
  expect(parsed.rows[0].body).toMatchObject({ moneda: 'USD', monto: 10.5, notas: 'PAYPAL IMEI CHECK' });
  expect(parsed.rows[1].body).toMatchObject({ moneda: 'PEN', monto: 6.89, notas: 'LARCO C4' });
});

test('la marca de columna visual también corrige PDFs con fecha completa', () => {
  const text = pdfLinesToBulkText([
    '11/09/2026 PAYPAL IMEI CHECK US$ 10.50 [USD]',
    '12/09/2026 COMPRA LOCAL S/ 6.89 [PEN]',
  ]);

  expect(text).toContain('gusto | USD | 10.5 | 11/09/2026');
  expect(text).toContain('gusto | PEN | 6.89 | 12/09/2026');
});

test('lee Últimos movimientos, usa consumos positivos y omite pagos y exceso de línea', () => {
  const parsed = parseBulkRows([
    'Últimos movimientos\t\t',
    'FECHA\tDESCRIPCIÓN\tMONTO',
    '23/09/2026\tB81 TX VERIFY\tUS$ 2.50',
    '24/08/2026\tBM. PAGO TARJETA DE CRED.\tS/ -2.26',
    '07/08/2026\t*** EXCESO LINEA ***\tS/ -77.58',
    '06/08/2026\tOPENAI *CHATGPT SUBSCR\tUS$ 23.60',
  ].join('\n'));

  expect(parsed.errors).toEqual([]);
  expect(parsed.rows).toHaveLength(2);
  expect(parsed.rows.map((row) => row.body.monto)).toEqual([2.5, 23.6]);
  expect(parsed.rows.every((row) => row.body.moneda === 'USD')).toBe(true);
});

test('compara tarjeta sin distinguir mayúsculas y montos guardados con signo', () => {
  const imported = [{ lineNumber: 1, body: { fecha: '2026-09-25', moneda: 'PEN', monto: 4.64, metodoPago: 'credito', notas: 'Seguro' } }];
  const saved = [{ id: 9, fecha: '2026-09-25', moneda: 'PEN', monto: '-4.64', metodoPago: 'credito', tarjeta: 'interbank', notas: 'Seguro' }];
  const comparison = compareBulkExpenses(imported, saved, 'Interbank');

  expect(comparison.matched).toBe(1);
  expect(comparison.missing).toEqual([]);
});

test('Interbank considera coincidencia si la fecha difiere hasta un día', () => {
  const imported = [
    { lineNumber: 1, body: { fecha: '2026-06-28', moneda: 'USD', monto: 35.68, metodoPago: 'credito', notas: 'Temu' } },
    { lineNumber: 2, body: { fecha: '2026-07-06', moneda: 'PEN', monto: 53.03, metodoPago: 'credito', notas: 'Eshopex' } },
  ];
  const saved = [
    { id: 10, fecha: '2026-06-29', moneda: 'USD', monto: '35.68', metodoPago: 'credito', tarjeta: 'interbank' },
    { id: 11, fecha: '2026-07-07', moneda: 'PEN', monto: '53.03', metodoPago: 'credito', tarjeta: 'interbank' },
  ];

  const comparison = compareBulkExpenses(imported, saved, 'interbank');
  expect(comparison.matched).toBe(2);
  expect(comparison.missing).toEqual([]);
});

test('prioriza fecha exacta sobre la coincidencia de un día contiguo', () => {
  const imported = [{ lineNumber: 1, body: { fecha: '2026-07-07', moneda: 'PEN', monto: 53.03, metodoPago: 'credito' } }];
  const saved = [
    { id: 10, fecha: '2026-07-06', moneda: 'PEN', monto: '53.03', metodoPago: 'credito', tarjeta: 'interbank' },
    { id: 11, fecha: '2026-07-07', moneda: 'PEN', monto: '53.03', metodoPago: 'credito', tarjeta: 'interbank' },
  ];

  expect(compareBulkExpenses(imported, saved, 'interbank').pairs[0].target.id).toBe(11);
});

test('omite cualquier fila BBVA que diga pago o exceso, pero conserva desgravamen', () => {
  const parsed = parseBulkRows([
    'FECHA\tDESCRIPCIÓN\tMONTO',
    '18/09/2026\tSEGURO DE DESGRAVAMEN\tS/ 0.11',
    '17/09/2026\tPAGO CUENTA\tS/ -100.00',
    '16/09/2026\tEXCESO LINEA\tS/ -20.00',
    '15/09/2026\tPHANTOM\tS/ 59.49',
  ].join('\n'));

  expect(parsed.errors).toEqual([]);
  expect(parsed.rows).toHaveLength(2);
  expect(parsed.rows.map((row) => row.body.concepto)).toEqual(['desgravamen', 'gusto']);
});

test('lee consumos iO y registra devoluciones como cashback, omitiendo pagos', () => {
  const text = pdfLinesToBulkText([
    'Ciclo de facturación: 26/08/2026 al 25/09/2026',
    'Abonos',
    '30-AGO PAGO DE TARJETA iO - BANCA MÓVIL 324.59 [PEN]',
    '16-SEP DEVOLUCIÓN DE COMPRA -EBAY US 492.00 [USD]',
    'Consumos directos (Sin cuotas)',
    '26-AGO OXXO CRONOS 23.70 [PEN]',
    '17-SEP ELECTRONIC ARTS 16.99 [USD]',
  ]);

  expect(text).toContain('comida | PEN | 23.7 | 26/08/2026 | OXXO CRONOS');
  expect(text).toContain('gusto | USD | 16.99 | 17/09/2026 | ELECTRONIC ARTS');
  expect(text).toContain('cashback | USD | 492 | 16/09/2026');
  expect(text).not.toContain('PAGO DE TARJETA');
});

test('importa en débito solo pagos a tarjeta desde PDF y CSV', () => {
  const pdf = pdfLinesToBulkText([
    '24/07/26 23/08/26',
    '10Ago 07Ago PAGO BANCA MOVIL PAGO 1,072.00-',
    '10Ago 07Ago TIENDA CONSUMO 22.60',
    '31Jul 30Jul TIENDA DEVOLUCION 50.00-',
  ], 'debito');
  const csv = [
    'Fecha,Descripcion,Moneda,Monto',
    '03/10/2026,PAGO TARJ WEB APP,USD,57.86',
    '02/10/2026,TIENDA,PEN,-20.00',
    '01/10/2026,DEVOLUCION,PEN,10.00',
  ].join('\n');
  const parsed = parseBulkRows(csv, 'debito');

  expect(pdf).toContain('pago_tarjeta | PEN | 1072 | 07/08/2026');
  expect(pdf).not.toContain('22.6');
  expect(pdf).not.toContain('50');
  expect(parsed.errors).toEqual([]);
  expect(parsed.rows).toHaveLength(1);
  expect(parsed.rows[0].body).toMatchObject({ concepto: 'pago_tarjeta', metodoPago: 'debito', moneda: 'USD', monto: 57.86 });
});

test('fuerza las devoluciones de crédito a cashback aunque la línea diga gusto', () => {
  const parsed = parseBulkRows('gusto | PEN | 35 | 04/10/2026 | Devolución compra', 'credito');
  expect(parsed.errors).toEqual([]);
  expect(parsed.rows[0].body.concepto).toBe('cashback');
});

test('incluye pagos iO en débito y busca la tarjeta pagada en todos los bancos', () => {
  const text = pdfLinesToBulkText([
    'Ciclo: 26/08/2026 al 25/09/2026',
    'Abonos',
    '30-AGO PAGO DE TARJETA iO - BANCA MOVIL 324.59 [PEN]',
    '16-SEP DEVOLUCION DE COMPRA -EBAY US 492.00 [USD]',
  ], 'debito');
  const imported = parseBulkRows(text, 'debito').rows;
  const saved = [
    { id: 1, fecha: '2026-08-30', moneda: 'PEN', monto: 324.59, metodoPago: 'debito', concepto: 'pago_tarjeta', tarjeta: 'bcp', tarjetaPago: 'io' },
    { id: 2, fecha: '2026-08-30', moneda: 'PEN', monto: 324.59, metodoPago: 'debito', concepto: 'pago_tarjeta', tarjeta: 'bbva', tarjetaPago: 'io' },
  ];

  expect(imported).toHaveLength(1);
  expect(imported[0].body.concepto).toBe('pago_tarjeta');
  expect(compareBulkExpenses(imported, saved, 'io', 'debito').candidates).toHaveLength(2);
  expect(compareBulkExpenses(imported, [saved[1]], 'io', 'debito').pairs[0].target.id).toBe(2);
});

test('lee Banco Falabella y omite pagos aunque su monto sea negativo', () => {
  const text = pdfLinesToBulkText([
    'Último día de pago 15/10/2026',
    '19/08/2026 20/08/2026 Compra El Brasero Peru 44.00',
    '21/08/2026 21/08/2026 Pago Mobile Peru -100.00',
    '20/08/2026 21/08/2026 Compra Eshopex Peru Peru 133.59',
    '19/09/2026 19/09/2026 Seguro Desgravamen 13.90',
  ]);

  expect(text).toContain('gusto | PEN | 44 | 19/08/2026 | Compra El Brasero Peru');
  expect(text).toContain('pago_envios | PEN | 133.59 | 20/08/2026');
  expect(text).toContain('desgravamen | PEN | 13.9 | 19/09/2026');
  expect(text).not.toContain('Pago Mobile');
});

test('no repite en la tabla un gasto del sistema emparejado con el día anterior', () => {
  const imported = [
    { lineNumber: 1, body: { fecha: '2026-07-12', moneda: 'PEN', monto: 11.90, metodoPago: 'credito', notas: 'Spotify' } },
    { lineNumber: 2, body: { fecha: '2026-07-13', moneda: 'USD', monto: 20.84, metodoPago: 'credito', notas: 'Disney Plus' } },
  ];
  const spotify = { id: 20, fecha: '2026-07-13', moneda: 'PEN', monto: '11.90', metodoPago: 'credito', tarjeta: 'interbank', notas: 'Spotify' };
  const disney = { id: 21, fecha: '2026-07-14', moneda: 'USD', monto: '20.84', metodoPago: 'credito', tarjeta: 'interbank', notas: 'Disney Plus' };

  const comparison = compareBulkExpenses(imported, [spotify, disney], 'interbank');
  const spotifyAppearances = comparison.displayRows.filter((row) => row.saved?.id === spotify.id);

  expect(comparison.matched).toBe(2);
  expect(spotifyAppearances).toHaveLength(1);
  expect(spotifyAppearances[0].matched).toBe(true);
});

test('lee el estado de cuenta Interbank con sus columnas S/ y US$', () => {
  const row = (y, ...cells) => cells.map(([x, str]) => ({ str, transform: [1, 0, 0, 1, x, y] }));
  const lines = [
    ...pdfTextItemsToLines([
      ...row(690, [148, 'de tu Tarjeta de Crédito del 26/12/2026 al cierre de 26/01/2027']),
      ...row(543, [100, 'ÚLTIMO DÍA DE PAGO'], [267, 'PAGO DEL MES']),
      ...row(495, [267, 'S/ 100.00']),
      ...row(474, [95, '22/02/2027']),
      ...row(273, [115, 'www.interbankbenefit.pe']),
    ]),
    ...pdfTextItemsToLines([
      ...row(702, [51, 'TU ESTADO DE CUENTA ANTERIOR'], [488, 'S/'], [526, 'US$']),
      ...row(693, [92, 'Debías en el estado de cuenta anterior *'], [476, '577.60'], [522, '110.18']),
      ...row(672, [51, 'PAGOS REALIZADOS']),
      ...row(663, [51, '21-Ene'], [92, 'PAGO TARJ WEB APP'], [476, '-568.51'], [528, '0.00']),
      ...row(636, [51, 'SUBTOTAL'], [481, '9.09'], [526, '1.32']),
      ...row(621, [51, 'TUS CONSUMOS']),
      ...row(585, [51, '27-Dic'], [92, 'TIENDA UNO'], [477, '1,129.00'], [528, '0.00']),
      ...row(576, [51, '06-Ene'], [92, 'MERCADO PAGO'], [483, '0.00'], [529, '13.15']),
      ...row(564, [51, '07-Ene'], [92, 'TIENDA UNO'], [483, '-20.00'], [529, '0.00']),
      ...row(444, [51, 'SUBTOTAL'], [471, '1,109.00'], [517, '13.15']),
      ...row(420, [51, 'OTROS COBROS'], [488, 'S/'], [526, 'US$']),
      ...row(408, [51, '26-Ene'], [92, 'INTERES COMPENSATORIO (1)'], [485, '23.18'], [533, '4.16']),
      ...row(396, [51, '26-Ene'], [92, 'SEGURO DESGRAVAMEN'], [487, '5.20']),
      ...row(384, [51, '26-Ene'], [92, 'INTERES MORATORIO (2)'], [531, '0.75']),
      ...row(372, [51, 'SUBTOTAL'], [476, '28.38'], [526, '4.91']),
      ...row(348, [50, 'Esto se debe a que el interés se calcula desde la fecha de corte.']),
      ...row(333, [51, '(2) Interés moratorio: por no haber realizado el pago mínimo.']),
      ...row(294, [51, 'PAGO DEL MES (Suma de subtotales)'], [471, '1,146.47'], [517, '19.38']),
    ]),
  ];
  expect(interbankCycleFromPdf(lines)).toEqual({ from: '2026-12-27', to: '2027-01-26', due: '2027-02-22' });
  const text = pdfLinesToBulkText(lines);
  const { rows, errors } = parseBulkRows(text);
  expect(errors).toEqual([]);
  expect(rows.map(({ body }) => [body.fecha, body.moneda, Math.abs(body.monto), body.notas])).toEqual([
    ['2026-12-27', 'PEN', 1129, 'TIENDA UNO'],
    ['2027-01-06', 'USD', 13.15, 'MERCADO PAGO'],
    ['2027-01-07', 'PEN', 20, 'TIENDA UNO'],
    ['2027-01-26', 'PEN', 23.18, 'INTERES COMPENSATORIO'],
    ['2027-01-26', 'USD', 4.16, 'INTERES COMPENSATORIO'],
    ['2027-01-26', 'PEN', 5.2, 'SEGURO DESGRAVAMEN'],
    ['2027-01-26', 'USD', 0.75, 'INTERES MORATORIO'],
  ]);
  expect(rows.map(({ body }) => body.concepto).slice(2)).toEqual(['cashback', 'intereses', 'intereses', 'desgravamen', 'intereses']);
});
