import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import api from '../api';
import DExtraPanel from './DExtraPanel';

jest.mock('../api', () => ({ __esModule: true, default: { patch: jest.fn(), post: jest.fn(), del: jest.fn() } }));

test('abre una reserva para registrar otro pago sin cerrar D.Extra', () => {
  const onAdvance = jest.fn();
  const onClose = jest.fn();
  render(<DExtraPanel debts={[{ id: 'advance-10', adelantoId: 10, title: 'MS-279', total: 2600, received: 700, pending: 1900, startedAt: '2026-06-27', kinds: ['advance'], history: [], collectionRows: [] }]} onClose={onClose} onAdvance={onAdvance} />);
  fireEvent.click(screen.getByRole('button', { name: 'Cobrar MS-279' }));
  fireEvent.click(screen.getByRole('button', { name: 'Registrar pago del adelanto' }));
  expect(onAdvance).toHaveBeenCalledWith(10);
  expect(onClose).not.toHaveBeenCalled();
});

test('muestra solo lo que falta y cobra dentro del mismo cuadro', async () => {
  const row = { id: 3, saleId: 1, saleSku: 'MS-77', salePaymentType: 'card', monto: '1000.00', saleReceivedAmount: '400.00', tarjeta: 'bcp', salePaymentHistory: [{ amount: 400, paidAt: '2026-09-03' }] };
  const onCollected = jest.fn();
  const onClose = jest.fn();
  api.patch.mockResolvedValue({ ...row, saleReceivedAmount: '1000.00' });
  render(<DExtraPanel debts={[{
    id: 'sale-1', title: 'MS-77', total: 1000, received: 400, pending: 600,
    startedAt: '2026-09-01', kinds: ['card'], history: [{ date: '2026-09-03', amount: 400, type: 'card' }], collectionRows: [row],
  }]} onClose={onClose} onCollected={onCollected} />);
  expect(screen.getByText('Falta S/ 600.00')).toBeInTheDocument();
  expect(screen.queryByText(/2026-09-03/)).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Cobrar MS-77' }));
  expect(screen.getAllByText(/2026-09-03/).length).toBeGreaterThan(0);
  fireEvent.change(screen.getByLabelText('Nuevo pago recibido'), { target: { value: '600' } });
  fireEvent.change(screen.getByLabelText('Fecha del pago'), { target: { value: '2026-10-20' } });
  fireEvent.click(screen.getByRole('button', { name: 'Registrar pago' }));
  await waitFor(() => expect(onCollected).toHaveBeenCalledWith(expect.objectContaining({ id: 3 })));
  expect(api.patch).toHaveBeenCalledWith('/gastos/sale-income/3', { paymentAmount: 600, paidAt: '2026-10-20', bank: 'bcp' });
  expect(onClose).not.toHaveBeenCalled();
});

const loanDebt = { id: 'loan-40', loanId: 40, loanBank: 'bcp', clienteNombre: 'Jorge', title: 'Préstamo J · Jorge', total: 200, received: 50, pending: 150, startedAt: '2026-12-01', kinds: ['loan'], collectionRows: [],
  history: [{ id: 41, date: '2026-12-03', amount: 50, type: 'loan', bank: 'interbank' }] };

test('permite poner nombre a un préstamo antiguo desde D.Extra sin crear otro movimiento', async () => {
  const onLoansChanged = jest.fn();
  api.patch.mockResolvedValue({ id: 40, prestamoPersona: 'Jorge' });
  render(<DExtraPanel debts={[{ ...loanDebt, title: 'Préstamo #40', clienteNombre: null }]} onClose={jest.fn()} onLoansChanged={onLoansChanged} />);
  expect(screen.queryByRole('button', { name: 'Nuevo préstamo' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Agregar nombre' }));
  fireEvent.change(screen.getByLabelText('A quién le prestaste'), { target: { value: 'Jorge' } });
  fireEvent.click(screen.getByRole('button', { name: 'Guardar nombre' }));
  await waitFor(() => expect(onLoansChanged).toHaveBeenCalled());
  expect(api.patch).toHaveBeenCalledWith('/gastos/prestamos-cliente/40/persona', { persona: 'Jorge' });
  expect(screen.getByText('Falta S/ 150.00')).toBeInTheDocument();
});

test('registra y anula devoluciones de un préstamo sin tocar el cobro de ventas', async () => {
  const onLoansChanged = jest.fn();
  api.post.mockResolvedValue({ id: 50 });
  api.del.mockResolvedValue({ ok: true });
  render(<DExtraPanel debts={[loanDebt]} onClose={jest.fn()} onLoansChanged={onLoansChanged} />);
  expect(screen.getByText('Falta S/ 150.00')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Cobrar Préstamo J · Jorge' }));
  expect(screen.queryByLabelText('Nuevo pago recibido')).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Monto devuelto'), { target: { value: '150.01' } });
  fireEvent.click(screen.getByRole('button', { name: 'Registrar devolución' }));
  expect(await screen.findByText('La devolución no puede superar S/ 150.00.')).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Monto devuelto'), { target: { value: '150' } });
  fireEvent.change(screen.getByLabelText('Fecha de la devolución'), { target: { value: '2026-12-05' } });
  fireEvent.change(screen.getByLabelText('Cuenta donde entra'), { target: { value: 'io' } });
  fireEvent.click(screen.getByRole('button', { name: 'Registrar devolución' }));
  await waitFor(() => expect(onLoansChanged).toHaveBeenCalledTimes(1));
  expect(api.post).toHaveBeenCalledWith('/gastos/prestamos-cliente/40/devoluciones', { monto: 150, banco: 'io', fecha: '2026-12-05' });
  fireEvent.click(screen.getByRole('button', { name: /Anular devolución de S\/ 50.00/ }));
  await waitFor(() => expect(api.del).toHaveBeenCalledWith('/gastos/prestamos-cliente/devoluciones/41'));
  expect(screen.queryByRole('button', { name: 'Eliminar préstamo' })).not.toBeInTheDocument();
});

test('conserva el préstamo pagado con su importe original y las fechas de devolución', () => {
  const paid = { ...loanDebt, received: 200, pending: 0, history: [
    ...loanDebt.history, { id: 42, date: '2026-12-05', amount: 150, type: 'loan', bank: 'efectivo' },
  ] };
  render(<DExtraPanel debts={[paid]} initialOpenId={paid.id} />);
  expect(screen.getByText('− S/ 200.00')).toBeInTheDocument();
  expect(screen.getByText('✓ Deuda pagada')).toBeInTheDocument();
  expect(screen.getByText('2026-12-05 · Efectivo')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Registrar devolución' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Ocultar cobro de Préstamo J · Jorge' }));
  expect(screen.getByText('2026-12-05')).toBeInTheDocument();
});

test('permite quitar de D.Extra un préstamo con devoluciones sin solicitar su eliminación', async () => {
  const updated = { id: 40, prestamoArchivadoAt: '2026-12-07T15:00:00Z' };
  const onLoansChanged = jest.fn();
  api.del.mockClear();
  api.patch.mockResolvedValue(updated);
  render(<DExtraPanel debts={[loanDebt]} onClose={jest.fn()} onLoansChanged={onLoansChanged} />);
  fireEvent.click(screen.getByRole('button', { name: 'Cobrar Préstamo J · Jorge' }));
  fireEvent.click(screen.getByRole('button', { name: 'Quitar de D.Extra' }));
  await waitFor(() => expect(onLoansChanged).toHaveBeenCalledWith(updated));
  expect(api.patch).toHaveBeenCalledWith('/gastos/prestamos-cliente/40/archivar', {});
  expect(api.del).not.toHaveBeenCalled();
});
