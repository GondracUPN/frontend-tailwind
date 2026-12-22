// Préstamos a clientes: movimientos de capital (ni gasto de vida ni ingreso).
export const LOAN_TO_CLIENT = 'prestamo_cliente';
export const LOAN_RETURN = 'devolucion_prestamo';
export const MANUAL_DEBT = 'deuda_manual';
export const INSTALLMENT_COUNTS = [2, 3, 4, 5, 6, 9, 12, 24, 36, 72];

export const EXPENSE_CATEGORY_OPTIONS = [
  { value: 'life', label: 'Gasto de vida' },
  { value: 'income', label: 'Ingreso' },
  { value: 'investment', label: 'Inversion / bolsa' },
  { value: 'shipping', label: 'Envios' },
  { value: 'debt', label: 'Deuda / cuotas' },
  { value: 'card_payment', label: 'Pago de tarjeta' },
  { value: 'other', label: 'Otro' },
];

export const normalizeExpenseConcept = (concept) =>
  String(concept || '').trim().toLowerCase().replace(/\s+/g, '_');

export const normalizeDebitConcept = (concept) => {
  const value = normalizeExpenseConcept(concept);
  return value === 'gustos' ? 'gusto' : value === 'ingresos' ? 'ingreso' : value;
};

export const isLoanToClientConcept = (concept) => {
  const value = normalizeExpenseConcept(concept);
  return [LOAN_TO_CLIENT, 'prestamo', 'préstamo', 'prestamos', 'préstamos'].includes(value);
};

export const normalizeExpenseCategory = (category) => {
  const value = String(category || '').trim().toLowerCase();
  return EXPENSE_CATEGORY_OPTIONS.some((item) => item.value === value) ? value : 'life';
};

export const buildExpenseConceptCategoryMap = (items) => {
  const map = {};
  (Array.isArray(items) ? items : []).forEach((item) => {
    const key = normalizeExpenseConcept(item?.value);
    if (!key) return;
    map[key] = normalizeExpenseCategory(item?.metadata?.category);
  });
  return map;
};

export const getExpenseConceptCategory = (concept, categories = {}) => {
  const n = normalizeExpenseConcept(concept);
  if (!n) return 'life';
  if (n === 'devolucion_venta' || n === MANUAL_DEBT || isCapitalMovementConcept(n)) return 'other';
  if (n === 'cuota_prestamo') return 'debt';
  if (categories[n]) return normalizeExpenseCategory(categories[n]);
  if (n === 'ingreso' || n === 'cashback') return 'income';
  if (n === 'inversion' || n === 'bolsa') return 'investment';
  if (n === 'pago_envios') return 'shipping';
  if (n === 'deuda_cuotas') return 'debt';
  if (n === 'pago_tarjeta') return 'card_payment';
  return 'life';
};

export const isCapitalMovementConcept = (concept) => normalizeExpenseConcept(concept) === 'tipocambio' || isLoanToClientConcept(concept) || isLoanReturnConcept(concept);

/** Devolución de un préstamo a cliente: entra al saldo del banco sin ser ingreso. */
export const isLoanReturnConcept = (concept) => normalizeExpenseConcept(concept) === LOAN_RETURN;

export const isIncomeExpenseConcept = (concept, categories = {}) =>
  getExpenseConceptCategory(concept, categories) === 'income';

export const isLifeExpenseConcept = (concept, categories = {}) =>
  getExpenseConceptCategory(concept, categories) === 'life';

export const isInvestmentExpenseConcept = (concept, categories = {}) =>
  getExpenseConceptCategory(concept, categories) === 'investment';

export const isCardPaymentExpenseConcept = (concept, categories = {}) =>
  getExpenseConceptCategory(concept, categories) === 'card_payment';

export const isTechnicalBankImportNote = (notes) => {
  const value = String(notes || '').trim();
  return value.startsWith('__BANK_IMPORT__:') || value.startsWith('Importado BCP');
};

export const isTechnicalExpenseNote = (notes) => {
  const value = String(notes || '').trim();
  return isTechnicalBankImportNote(value) || value.startsWith('__SALE_INCOME__:') || value.startsWith('__REFUND__:');
};

/** Reembolso de un reclamo que llegó a una tarjeta propia (no la devolución de una venta a un cliente). */
export const isCardRefundExpense = (row) => /^__REFUND__:\d+(:\d+)?$/.test(String(row?.notas || '').trim());

export const isCreditRefundExpense = (row) => normalizeExpenseConcept(row?.metodoPago) === 'credito'
  && (normalizeExpenseConcept(row?.concepto) === 'cashback' || isCardRefundExpense(row));

export const visibleExpenseNotes = (notes, fallback = '-') =>
  isTechnicalExpenseNote(notes) ? fallback : (String(notes || '').trim() || fallback);

export const visibleExpenseDetail = (row, fallback = '-') => {
  if (!isCardRefundExpense(row)) return visibleExpenseNotes(row?.notas, fallback);
  return row.saleSku || (row.productoVinculadoId ? `MS-${row.productoVinculadoId}` : fallback);
};
