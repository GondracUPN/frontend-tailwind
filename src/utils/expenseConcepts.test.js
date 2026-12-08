import { isCardRefundExpense, visibleExpenseNotes } from './expenseConcepts';

test('reconoce el reembolso a tarjeta y oculta su nota técnica', () => {
  expect(isCardRefundExpense({ notas: '__REFUND__:1:2' })).toBe(true);
  expect(isCardRefundExpense({ notas: '__REFUND__:1' })).toBe(true);
  expect(isCardRefundExpense({ notas: '__REFUND__:VENTA:5:9' })).toBe(false);
  expect(isCardRefundExpense({ notas: 'Devolución tienda' })).toBe(false);
  expect(visibleExpenseNotes('__REFUND__:1:2')).toBe('-');
  expect(visibleExpenseNotes('Compra en tienda')).toBe('Compra en tienda');
});

test('los préstamos a clientes son movimientos de capital, no gasto de vida ni ingreso', () => {
  const { getExpenseConceptCategory, isCapitalMovementConcept, isIncomeExpenseConcept, isLifeExpenseConcept, isLoanReturnConcept } = require('./expenseConcepts');
  for (const concept of ['prestamo_cliente', 'devolucion_prestamo']) {
    expect(getExpenseConceptCategory(concept, { [concept]: 'life' })).toBe('other');
    expect(isCapitalMovementConcept(concept)).toBe(true);
    expect(isLifeExpenseConcept(concept)).toBe(false);
    expect(isIncomeExpenseConcept(concept)).toBe(false);
  }
  expect(isLoanReturnConcept('devolucion_prestamo')).toBe(true);
  expect(isLoanReturnConcept('prestamo_cliente')).toBe(false);
  expect(isCapitalMovementConcept('cuota_prestamo')).toBe(false);
});
