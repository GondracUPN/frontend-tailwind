import { MANUAL_DEBT, isLoanReturnConcept, isLoanToClientConcept, visibleExpenseNotes } from './expenseConcepts';

export const debtCurrencySymbol = (currency) => currency === 'USD' ? '$' : 'S/';

const cents = (value) => Math.round(Number(value || 0) * 100);
const dateText = (value) => String(value || '').slice(0, 10);
const sellerShare = (seller, owner) => {
  const name = String(seller || '').toLowerCase();
  if (name === 'ambos') return 0.5;
  return owner && name.includes(owner) ? 1 : 0;
};

const inicial = (nombre) => String(nombre || '').trim().charAt(0).toUpperCase();
// "Deuda J · MS-12": inicial del cliente para saber de quién es la deuda.
const conCliente = (prefijo, nombre, ref) => {
  const letra = inicial(nombre);
  return letra ? `${prefijo} ${letra} · ${ref}` : ref;
};
const clientePedido = (vendedor) => String(vendedor || '').trim().match(/^gonzalo\s*\(([^)]+)\)$/i)?.[1] || '';

export function buildExtraDebts(rows = [], advances = [], owner = '') {
  const incomes = rows.filter((row) => row.concepto === 'ingreso' && row.metodoPago === 'debito');
  const groups = new Map();
  for (const row of incomes) {
    if (!row.saleId || !row.salePaymentType) continue;
    const key = `sale-${row.saleId}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  const debts = [];
  for (const [key, group] of groups) {
    const total = group.reduce((sum, row) => sum + cents(row.monto), 0);
    const received = group.reduce((sum, row) => sum + cents(row.saleReceivedAmount), 0);
    const paid = received >= total;
    const collectible = group.filter((row) => ['card', 'debt', 'cash'].includes(row.salePaymentType));
    if (total <= 0 || (paid && !collectible.length)) continue;
    const outstanding = group.filter((row) => cents(row.monto) > cents(row.saleReceivedAmount));
    const history = group.flatMap((row) => {
      const payments = Array.isArray(row.salePaymentHistory) ? row.salePaymentHistory : [];
      if (payments.length) return payments.filter((payment) => !payment.cancelledAt).map((payment) => ({ date: dateText(payment.paidAt), amount: Number(payment.amount), type: row.salePaymentType }));
      return cents(row.saleReceivedAmount) > 0 ? [{ date: dateText(row.salePaidAt || row.fecha), amount: Number(row.saleReceivedAmount), type: row.salePaymentType }] : [];
    }).sort((a, b) => a.date.localeCompare(b.date));
    debts.push({
      id: key, title: conCliente('Deuda', group.find((row) => row.saleClienteNombre)?.saleClienteNombre, group[0].saleSku || `Venta #${group[0].saleId}`),
      clienteNombre: group.find((row) => row.saleClienteNombre)?.saleClienteNombre || null,
      total: total / 100, received: received / 100, pending: Math.max(0, total - received) / 100,
      startedAt: group.map((row) => dateText(row.fecha)).sort()[0], history,
      kinds: [...new Set((paid ? collectible : outstanding).map((row) => row.salePaymentType))],
      collectionRows: paid ? [] : collectible.filter((row) => outstanding.includes(row)),
    });
  }
  for (const advance of advances) {
    const share = sellerShare(advance.producto?.vendedor, owner);
    if (!share || advance.completadoAt) continue;
    const advanceRows = incomes.filter((row) => String(row.notas || '').startsWith(`__SALE_ADVANCE__:${advance.id}:`));
    const total = cents(Number(advance.montoVenta) * share);
    const cuotas = Array.isArray(advance.cuotas) && advance.cuotas.length
      ? advance.cuotas : [{ fecha: advance.fechaAdelanto, monto: Number(advance.montoAdelanto) }];
    const unmatchedDirect = cuotas.flatMap((cuota, index) =>
      cuota.tipoPago !== 'card' && !advanceRows.some((row) => String(row.notas || '').endsWith(`:${index}`))
        ? [{ date: dateText(cuota.fecha), amount: Number(cuota.monto) * share, type: 'direct' }]
        : []);
    const received = advanceRows.reduce((sum, row) => sum + cents(row.saleReceivedAmount), 0)
      + unmatchedDirect.reduce((sum, payment) => sum + cents(payment.amount), 0);
    if (total <= received) continue;
    const history = [
      ...advanceRows.flatMap((row) => {
        const payments = Array.isArray(row.salePaymentHistory) ? row.salePaymentHistory : [];
        if (payments.length) return payments.map((payment) => ({ date: dateText(payment.paidAt), amount: Number(payment.amount), type: row.salePaymentType }));
        return cents(row.saleReceivedAmount) > 0 ? [{ date: dateText(row.salePaidAt || row.fecha), amount: Number(row.saleReceivedAmount), type: row.salePaymentType }] : [];
      }),
      ...unmatchedDirect,
    ];
    debts.push({
      adelantoId: advance.id, id: `advance-${advance.id}`, title: `${['Adelanto', inicial(clientePedido(advance.producto?.vendedor))].filter(Boolean).join(' ')} · ${advance.producto?.codigoInventario || advance.productoId}`,
      total: total / 100, received: received / 100, pending: (total - received) / 100,
      startedAt: dateText(advance.fechaAdelanto), history: history.sort((a, b) => a.date.localeCompare(b.date)),
      kinds: ['advance'], collectionRows: advanceRows.filter((row) => row.salePaymentType === 'card' && cents(row.monto) > cents(row.saleReceivedAmount)),
    });
  }
  for (const row of incomes) {
    if (row.saleId || String(row.notas || '').startsWith('__SALE_ADVANCE__:') || !Number(row.cantidad500)) continue;
    const total = cents(row.monto);
    const received = Number(row.cantidad500) * 50000;
    if (total <= received) continue;
    debts.push({ id: `legacy-${row.id}`, title: row.saleSku || row.notas || `Ingreso #${row.id}`,
      total: total / 100, received: received / 100, pending: (total - received) / 100,
      startedAt: dateText(row.fecha), history: [{ date: dateText(row.fecha), amount: received / 100, type: 'debt' }],
      kinds: ['debt'], collectionRows: [] });
  }
  // Préstamos a clientes: lo prestado menos las devoluciones (cada una es su propia fila de débito).
  const returnsByLoan = new Map();
  for (const row of rows) {
    if (!isLoanReturnConcept(row.concepto) || !row.prestamoId) continue;
    const key = String(row.prestamoId);
    if (!returnsByLoan.has(key)) returnsByLoan.set(key, []);
    returnsByLoan.get(key).push(row);
  }
  for (const loan of rows.filter((row) => row.metodoPago === 'debito' && !row.prestamoArchivadoAt
    && !row.saleId && !row.scheduledChargeId && isLoanToClientConcept(row.concepto))) {
    const returns = returnsByLoan.get(String(loan.id)) || [];
    const total = cents(loan.monto);
    const received = returns.reduce((sum, row) => sum + cents(row.monto), 0);
    if (total <= 0) continue;
    const person = String(loan.prestamoPersona || '').trim();
    debts.push({
      id: `loan-${loan.id}`, loanId: loan.id, loanBank: loan.tarjeta || null, clienteNombre: person || null,
      title: person ? conCliente('Préstamo', person, person) : `Préstamo #${loan.id}`,
      note: visibleExpenseNotes(loan.notas, ''), moneda: loan.moneda === 'USD' ? 'USD' : 'PEN',
      total: total / 100, received: received / 100, pending: Math.max(0, total - received) / 100,
      startedAt: dateText(loan.fecha), kinds: ['loan'], collectionRows: [],
      history: returns.map((row) => ({ id: row.id, date: dateText(row.fecha), amount: Number(row.monto), type: 'loan', bank: row.tarjeta || null }))
        .sort((a, b) => a.date.localeCompare(b.date)),
    });
  }
  for (const row of rows) {
    if (row.concepto !== MANUAL_DEBT || !row.deudaManual || row.metodoPago !== 'debito') continue;
    const { totalCentavos, pagos } = row.deudaManual;
    const paidCents = pagos.reduce((sum, payment) => sum + payment.centavos, 0);
    debts.push({
      id: `debt-${row.id}`, manualDebtId: row.id, title: `Deuda #${row.id}`,
      moneda: row.moneda, total: totalCentavos / 100, received: paidCents / 100,
      pending: (totalCentavos - paidCents) / 100, startedAt: dateText(row.fecha), kinds: ['manual'], collectionRows: [],
      history: pagos.map((payment, index) => ({ paymentIndex: index, date: payment.fecha, amount: payment.centavos / 100, type: 'manual' }))
        .sort((a, b) => a.date.localeCompare(b.date)),
    });
  }
  return debts.sort((a, b) => a.startedAt.localeCompare(b.startedAt));
}
