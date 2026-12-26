import { buildExtraDebts } from './extraDebts';

test('agrupa venta mixta, descuenta cobros y conserva fechas', () => {
  const rows = [
    { id: 1, saleId: 9, saleSku: 'MS-9', concepto: 'ingreso', metodoPago: 'debito', salePaymentType: 'direct', monto: 300, saleReceivedAmount: 300, fecha: '2026-09-01' },
    { id: 2, saleId: 9, saleSku: 'MS-9', concepto: 'ingreso', metodoPago: 'debito', salePaymentType: 'card', monto: 500, saleReceivedAmount: 200, fecha: '2026-09-01', salePaymentHistory: [{ amount: 200, paidAt: '2026-09-04' }] },
    { id: 3, saleId: 9, saleSku: 'MS-9', concepto: 'ingreso', metodoPago: 'debito', salePaymentType: 'debt', monto: 500, saleReceivedAmount: 0, fecha: '2026-09-01' },
  ];
  const [debt] = buildExtraDebts(rows, [], 'gonzalo');
  expect(debt).toMatchObject({ title: 'MS-9', total: 1300, received: 500, pending: 800, startedAt: '2026-09-01' });
  expect(debt.history).toEqual(expect.arrayContaining([{ date: '2026-09-04', amount: 200, type: 'card' }]));
  expect(buildExtraDebts(rows.map((row) => ({ ...row, saleReceivedAmount: row.monto })), [], 'gonzalo'))
    .toMatchObject([{ pending: 0, kinds: ['card', 'debt'], collectionRows: [] }]);
  expect(buildExtraDebts([rows[0]])).toEqual([]);
});

test('muestra un adelanto activo y lo quita cuando se completa', () => {
  const advance = { id: 4, productoId: 20, producto: { vendedor: 'Gonzalo', codigoInventario: 77 }, montoVenta: 2000, montoAdelanto: 700, fechaAdelanto: '2026-09-01', cuotas: [{ fecha: '2026-09-01', monto: 500 }, { fecha: '2026-09-03', monto: 200 }] };
  const [debt] = buildExtraDebts([], [advance], 'gonzalo');
  expect(debt).toMatchObject({ total: 2000, received: 700, pending: 1300 });
  expect(debt.history).toHaveLength(2);
  expect(buildExtraDebts([], [{ ...advance, completadoAt: '2026-09-05' }], 'gonzalo')).toEqual([]);
});

test('muestra el saldo de los préstamos y excluye los archivados, incluso con devoluciones', () => {
  const loan = { id: 40, concepto: 'prestamo_cliente', metodoPago: 'debito', monto: '200.00', fecha: '2026-12-01', tarjeta: 'bcp', prestamoPersona: 'jorge' };
  const returns = [
    { id: 41, concepto: 'devolucion_prestamo', metodoPago: 'debito', monto: '50.10', fecha: '2026-12-03', tarjeta: 'interbank', prestamoId: 40 },
    { id: 42, concepto: 'devolucion_prestamo', metodoPago: 'debito', monto: '10.00', fecha: '2026-12-02', tarjeta: 'bcp', prestamoId: 99 },
  ];
  const [fresh] = buildExtraDebts([loan], [], 'gonzalo');
  expect(fresh).toMatchObject({ id: 'loan-40', loanId: 40, title: 'Préstamo J · jorge', total: 200, received: 0, pending: 200, kinds: ['loan'], collectionRows: [] });
  const [partial] = buildExtraDebts([loan, ...returns], [], 'gonzalo');
  expect(partial).toMatchObject({ pending: 149.9, received: 50.1 });
  expect(partial.history).toEqual([{ id: 41, date: '2026-12-03', amount: 50.1, type: 'loan', bank: 'interbank' }]);
  const [paid] = buildExtraDebts([loan, { ...returns[0], monto: '200.00' }], [], 'gonzalo');
  expect(paid).toMatchObject({ id: 'loan-40', total: 200, received: 200, pending: 0, history: [{ date: '2026-12-03', amount: 200 }] });
  expect(buildExtraDebts([{ ...loan, prestamoArchivadoAt: '2026-12-07T15:00:00Z' }, ...returns], [], 'gonzalo')).toEqual([]);
});

test('reconoce el concepto Préstamo anterior en D.Extra y usa el mismo ID para sus devoluciones', () => {
  const [debt] = buildExtraDebts([
    { id: 50, concepto: 'prestamo', metodoPago: 'debito', moneda: 'USD', monto: 100, fecha: '2026-12-01', notas: 'Jorge' },
    { id: 51, concepto: 'devolucion_prestamo', prestamoId: '50', metodoPago: 'debito', moneda: 'USD', monto: 25, fecha: '2026-12-03' },
    { id: 52, concepto: 'prestamo', metodoPago: 'credito', moneda: 'USD', monto: 75 },
    { id: 53, concepto: 'cuota_prestamo', metodoPago: 'debito', moneda: 'PEN', monto: 75 },
  ]);
  expect(debt).toMatchObject({ loanId: 50, note: 'Jorge', moneda: 'USD', total: 100, received: 25, pending: 75 });
});
