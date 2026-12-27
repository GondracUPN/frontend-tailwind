import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import ModalGastoDebito from './ModalGastoDebito';
import { createExpenseWithDuplicateCheck } from '../utils/createExpense';
import api from '../api';

jest.mock('../utils/createExpense', () => ({
  createExpenseWithDuplicateCheck: jest.fn(),
  ExpenseDuplicateCancelledError: class ExpenseDuplicateCancelledError extends Error {},
}));

beforeEach(() => {
  jest.clearAllMocks();
  global.fetch = jest.fn(() => new Promise(() => {}));
  localStorage.setItem('token', 'test-token');
  createExpenseWithDuplicateCheck.mockResolvedValue({ id: 12, concepto: 'ingreso' });
});

test('ingreso x500 muestra el faltante y guarda cantidad y destinatario', async () => {
  render(<ModalGastoDebito defaultConcept="ingresos" onClose={jest.fn()} onSaved={jest.fn()} expenseConcepts={[]} />);
  fireEvent.change(screen.getByLabelText('Monto'), { target: { value: '5000' } });
  fireEvent.click(screen.getByRole('checkbox', { name: 'x500' }));
  fireEvent.change(screen.getByLabelText('Cantidad de 500'), { target: { value: '11' } });
  fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));
  expect(screen.getByText(/no puede superar el monto/)).toBeInTheDocument();
  expect(createExpenseWithDuplicateCheck).not.toHaveBeenCalled();

  fireEvent.change(screen.getByLabelText('Cantidad de 500'), { target: { value: '8' } });
  expect(screen.getByText('Faltante: S/ 1000.00')).toBeInTheDocument();
  expect(screen.getByText('Faltan 2 transferencias de S/ 500 · Última: S/ 500.00')).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('¿A quién se le dio?'), { target: { value: 'renato' } });
  fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));
  await waitFor(() => expect(createExpenseWithDuplicateCheck).toHaveBeenCalledWith(
    expect.objectContaining({ monto: 5000, cantidad500: 8, destinatario500: 'renato' }),
    expect.any(Object),
  ));
});

afterEach(() => {
  jest.restoreAllMocks();
  localStorage.clear();
});

test('Bolsa inicia en soles y no cambia sola despues de una eleccion manual', () => {
  const props = {
    defaultConcept: 'bolsa',
    onClose: jest.fn(),
    onSaved: jest.fn(),
    expenseConcepts: [],
  };
  const { rerender } = render(<ModalGastoDebito {...props} />);

  expect(screen.getByRole('button', { name: 'Soles' })).toHaveClass('bg-emerald-700');

  fireEvent.click(screen.getByRole('button', { name: 'Dolares' }));
  expect(screen.getByRole('button', { name: 'Dolares' })).toHaveClass('bg-emerald-700');

  rerender(<ModalGastoDebito {...props} expenseConcepts={[{
    value: 'concepto_nuevo',
    label: 'Concepto nuevo',
    appliesDebit: true,
    metadata: { defaultCurrency: 'PEN' },
  }]} />);

  expect(screen.getByRole('button', { name: 'Dolares' })).toHaveClass('bg-emerald-700');
});

test('Préstamo abre el formulario de capital y usa el registro de D.Extra', async () => {
  const loan = { id: 31, concepto: 'prestamo_cliente' };
  const post = jest.spyOn(api, 'post').mockResolvedValue(loan);
  const onSaved = jest.fn();
  render(<ModalGastoDebito userId={7} onClose={jest.fn()} onSaved={onSaved}
    expenseConcepts={[{ value: 'prestamo', label: 'prestamo', appliesDebit: true }]} />);
  expect(screen.getAllByRole('option', { name: /^pr[eé]stamo$/i })).toHaveLength(1);
  fireEvent.change(screen.getByLabelText('Concepto'), { target: { value: 'prestamo_cliente' } });
  fireEvent.change(screen.getByLabelText('Nombre de la persona'), { target: { value: 'Jorge' } });
  fireEvent.change(screen.getByLabelText('Monto prestado (S/)'), { target: { value: '150.25' } });
  fireEvent.change(screen.getByLabelText('Fecha del préstamo'), { target: { value: '2026-12-06' } });
  fireEvent.click(screen.getByRole('button', { name: 'Guardar préstamo' }));
  await waitFor(() => expect(onSaved).toHaveBeenCalledWith(loan));
  expect(post).toHaveBeenCalledWith('/gastos/prestamos-cliente?userId=7', {
    persona: 'Jorge', monto: 150.25, fecha: '2026-12-06', banco: 'efectivo',
  });
  expect(createExpenseWithDuplicateCheck).not.toHaveBeenCalled();
});

test('ofrece tipocambio sin catálogo y muestra ambos saldos del cambio', async () => {
  render(<ModalGastoDebito onSaved={jest.fn()} />);
  fireEvent.change(screen.getByLabelText('Concepto'), { target: { value: 'tipocambio' } });
  fireEvent.change(screen.getByLabelText('Efectivo a cambiar (S/)'), { target: { value: '370' } });
  fireEvent.change(screen.getByLabelText('Tipo de cambio (S/ por $)'), { target: { value: '3.7' } });
  expect(screen.getByText('Efectivo: − S/ 370.00 · + $ 100.00')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));
  await waitFor(() => expect(createExpenseWithDuplicateCheck).toHaveBeenCalledWith(
    expect.objectContaining({ concepto: 'tipocambio', moneda: 'PEN', monto: 370, tipoCambioDia: 3.7, tarjeta: 'efectivo' }),
    expect.any(Object),
  ));
});

describe('Pago préstamo', () => {
  const completed = { id: 1, name: 'Pagado', currency: 'PEN', months: 1, upcoming: [], payments: [] };
  const bcp = { id: 2, name: 'BCP', currency: 'PEN', months: 12, upcoming: [{ dueDate: '2026-12-28', amount: 100.5 }], payments: [] };
  const usd = { id: 3, name: 'Interbank', currency: 'USD', months: 6, upcoming: [{ dueDate: '2026-12-15', amount: 80 }], payments: [] };
  const option = () => screen.queryByRole('option', { name: 'Pago préstamo' });

  test('solo se ofrece con préstamos bancarios activos', () => {
    const concepts = [{ value: 'cuota_prestamo', label: 'Cuota', appliesDebit: true }];
    const { rerender } = render(<ModalGastoDebito loans={null} defaultConcept="cuota_prestamo" expenseConcepts={concepts} />);
    expect(option()).not.toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'Cuota' })).not.toBeInTheDocument();
    expect(screen.getByLabelText('Concepto')).toHaveValue('comida');
    rerender(<ModalGastoDebito loans={[completed]} />);
    expect(option()).not.toBeInTheDocument();
    rerender(<ModalGastoDebito loans={[completed, bcp]} />);
    expect(option()).toBeInTheDocument();
  });

  test('paga la próxima cuota del préstamo elegido desde el banco indicado', async () => {
    const post = jest.spyOn(api, 'post').mockResolvedValue({ id: 90 });
    const onSaved = jest.fn();
    render(<ModalGastoDebito userId={7} loans={[completed, bcp, usd]} onSaved={onSaved} />);
    fireEvent.change(screen.getByLabelText('Concepto'), { target: { value: 'cuota_prestamo' } });
    expect(screen.queryByRole('option', { name: 'Pagado' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Pagar S/ 100.50' })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Préstamo a pagar'), { target: { value: '3' } });
    fireEvent.change(screen.getByLabelText('Cuenta de donde sale'), { target: { value: 'interbank' } });
    fireEvent.change(screen.getByLabelText('Fecha de pago'), { target: { value: '2026-12-10' } });
    fireEvent.click(screen.getByRole('button', { name: 'Pagar $ 80.00' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith());
    expect(post).toHaveBeenCalledWith('/schedules/loans/3/payments?userId=7', {
      dueDate: '2026-12-15', paidDate: '2026-12-10', expectedAmount: 80, banco: 'interbank',
    });
    expect(createExpenseWithDuplicateCheck).not.toHaveBeenCalled();
  });

  test('muestra el motivo si la cuota ya cambió', async () => {
    jest.spyOn(api, 'post').mockRejectedValue(Object.assign(new Error(), { status: 409, data: { message: 'La próxima cuota cambió.' } }));
    const onSaved = jest.fn();
    render(<ModalGastoDebito defaultConcept="cuota_prestamo" loans={[bcp]} onSaved={onSaved} />);
    fireEvent.click(screen.getByRole('button', { name: 'Pagar S/ 100.50' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('La próxima cuota cambió.');
    expect(onSaved).not.toHaveBeenCalled();
  });
});

test('registra una inversión en soles desde el BCP', async () => {
  render(<ModalGastoDebito onSaved={jest.fn()} />);
  fireEvent.change(screen.getByLabelText('Concepto'), { target: { value: 'inversion' } });
  fireEvent.change(screen.getByLabelText(/^Monto/), { target: { value: '1800' } });
  fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));
  await waitFor(() => expect(createExpenseWithDuplicateCheck).toHaveBeenCalledWith(
    expect.objectContaining({ concepto: 'inversion', metodoPago: 'debito', moneda: 'PEN', monto: 1800, tarjeta: 'bcp' }),
    expect.any(Object),
  ));
});
