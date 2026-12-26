import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import api from '../api';
import { buildExtraDebts } from '../utils/extraDebts';
import DExtraPanel from './DExtraPanel';

jest.mock('../api', () => ({ __esModule: true, default: { patch: jest.fn(), post: jest.fn(), del: jest.fn() } }));

test('abre una reserva para registrar otro pago sin cerrar D.Extra', () => {
  const onAdvance = jest.fn();
  const onClose = jest.fn();
  render(<DExtraPanel debts={[{ id: 'advance-10', adelantoId: 10, title: 'MS-279', total: 2600, received: 700, pending: 1900, startedAt: '2026-06-27', kinds: ['advance'], history: [], collectionRows: [] }]} onClose={onClose} onAdvance={onAdvance} />);
  const button = screen.getByRole('button', { name: 'Cobrar MS-279' });
  expect(button).toHaveTextContent('S/');
  fireEvent.click(button);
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
  const button = screen.getByRole('button', { name: 'Cobrar MS-77' });
  expect(button).toHaveTextContent('S/');
  fireEvent.click(button);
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
  const panel = screen.getByRole('dialog', { name: 'D.Extra' });
  fireEvent.click(screen.getByRole('button', { name: 'Registrar devolución de Préstamo J · Jorge' }));
  expect(screen.getByRole('dialog', { name: 'Registrar devolución' })).toBeInTheDocument();
  expect(panel).toHaveAttribute('inert');
  expect(screen.queryByLabelText('Nuevo pago recibido')).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Monto devuelto'), { target: { value: '150.01' } });
  fireEvent.click(screen.getByRole('button', { name: 'Registrar devolución' }));
  expect(await screen.findByText('La devolución no puede superar S/ 150.00.')).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Monto devuelto'), { target: { value: '150' } });
  fireEvent.change(screen.getByLabelText('Fecha de la devolución'), { target: { value: '2026-12-05' } });
  fireEvent.change(screen.getByLabelText('Cuenta donde entra'), { target: { value: 'io' } });
  fireEvent.click(screen.getByRole('button', { name: 'Registrar devolución' }));
  await waitFor(() => expect(onLoansChanged).toHaveBeenCalledWith({ id: 50 }));
  expect(api.post).toHaveBeenCalledWith('/gastos/prestamos-cliente/40/devoluciones', { monto: 150, banco: 'io', fecha: '2026-12-05' });
  expect(screen.getByRole('dialog', { name: 'D.Extra' })).toBe(panel);
  fireEvent.click(screen.getByRole('button', { name: 'Ver pagos y detalles' }));
  fireEvent.click(screen.getByRole('button', { name: /Anular devolución de S\/ 50.00/ }));
  await waitFor(() => expect(api.del).toHaveBeenCalledWith('/gastos/prestamos-cliente/devoluciones/41'));
  expect(screen.getByRole('button', { name: 'Eliminar préstamo' })).toBeInTheDocument();
});

test('permite cobrar el saldo en efectivo de una venta con un pago directo previo', async () => {
  const sale = { saleId: 508, saleSku: 'MS-508', concepto: 'ingreso', metodoPago: 'debito', fecha: '2026-12-02' };
  const cash = { ...sale, id: 2, salePaymentType: 'cash', monto: '400.00', saleReceivedAmount: '0.00', tarjeta: 'efectivo', saleClientDebt: true };
  const debts = buildExtraDebts([
    { ...sale, id: 1, salePaymentType: 'direct', monto: '1200.00', saleReceivedAmount: '1200.00' }, cash,
  ]);
  const onCollected = jest.fn();
  api.patch.mockResolvedValue({ ...cash, saleReceivedAmount: '200.01' });
  render(<DExtraPanel debts={debts} onCollected={onCollected} />);
  const button = screen.getByRole('button', { name: 'Cobrar MS-508' });
  expect(button).toHaveTextContent('S/');
  fireEvent.click(button);
  expect(screen.getByText('Recibido S/ 1200.00')).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Nuevo pago recibido'), { target: { value: '200.01' } });
  fireEvent.change(screen.getByLabelText('Fecha del pago'), { target: { value: '2026-12-05' } });
  fireEvent.click(screen.getByRole('button', { name: 'Registrar pago' }));
  await waitFor(() => expect(onCollected).toHaveBeenCalled());
  expect(api.patch).toHaveBeenCalledWith('/gastos/sale-income/2', { paymentAmount: 200.01, paidAt: '2026-12-05', bank: 'bcp' });
});

test('crea una deuda en USD y registra pagos sobre el panel sin desmontarlo', async () => {
  const row = { id: 90, concepto: 'deuda_manual', metodoPago: 'debito', moneda: 'USD', fecha: '2026-12-01', monto: '0.00', deudaManual: { totalCentavos: 5000, pagos: [] } };
  const onManualDebtSaved = jest.fn();
  api.post.mockResolvedValueOnce(row).mockResolvedValueOnce({ ...row, deudaManual: { totalCentavos: 5000, pagos: [{ centavos: 2000, fecha: '2026-12-02' }] } });
  const { rerender } = render(<DExtraPanel debts={[]} onManualDebtSaved={onManualDebtSaved} />);
  const panel = screen.getByRole('dialog', { name: 'D.Extra' });
  fireEvent.click(within(panel).getByRole('button', { name: 'Añadir deuda' }));
  const create = within(screen.getByRole('dialog', { name: 'Añadir deuda' }));
  expect(panel).toHaveAttribute('inert');
  expect(create.getByLabelText('Moneda')).toHaveValue('PEN');
  fireEvent.change(create.getByLabelText('Moneda'), { target: { value: 'USD' } });
  fireEvent.change(create.getByLabelText(/Monto de la deuda/), { target: { value: '50' } });
  fireEvent.change(create.getByLabelText('Fecha de la deuda'), { target: { value: '2026-12-01' } });
  fireEvent.click(create.getByRole('button', { name: 'Guardar deuda' }));
  await waitFor(() => expect(onManualDebtSaved).toHaveBeenCalledWith(row));
  expect(api.post).toHaveBeenCalledWith('/gastos/deudas', { monto: 50, moneda: 'USD', fecha: '2026-12-01' });

  rerender(<DExtraPanel debts={buildExtraDebts([row])} onManualDebtSaved={onManualDebtSaved} />);
  expect(screen.getByRole('dialog', { name: 'D.Extra' })).toBe(panel);
  expect(within(panel).getByText('Pagado $ 0.00')).toBeInTheDocument();
  const trigger = within(panel).getByRole('button', { name: 'Registrar pago de Deuda #90' });
  expect(trigger).toHaveTextContent('$');
  fireEvent.click(trigger);
  const payment = within(screen.getByRole('dialog', { name: 'Registrar pago de deuda' }));
  fireEvent.change(payment.getByLabelText(/Monto pagado/), { target: { value: '20' } });
  fireEvent.change(payment.getByLabelText('Fecha del pago'), { target: { value: '2026-12-02' } });
  fireEvent.click(payment.getByRole('button', { name: 'Registrar pago' }));
  await waitFor(() => expect(onManualDebtSaved).toHaveBeenCalledTimes(2));
  expect(api.post).toHaveBeenCalledWith('/gastos/deudas/90/pagos', { monto: 20, fecha: '2026-12-02' });
  rerender(<DExtraPanel debts={buildExtraDebts([onManualDebtSaved.mock.calls[1][0]])} onManualDebtSaved={onManualDebtSaved} />);
  expect(within(panel).getByText('Falta $ 30.00')).toBeInTheDocument();
});

test('conserva el préstamo pagado con su importe original y las fechas de devolución', () => {
  const paid = { ...loanDebt, received: 200, pending: 0, history: [
    ...loanDebt.history, { id: 42, date: '2026-12-05', amount: 150, type: 'loan', bank: 'efectivo' },
  ] };
  render(<DExtraPanel debts={[paid]} />);
  expect(screen.getByText('No hay saldos pendientes.')).toBeInTheDocument();
  expect(screen.queryByText('✓ Deuda pagada')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Historial' }));
  expect(screen.getByText('− S/ 200.00')).toBeInTheDocument();
  expect(screen.getByText('✓ Deuda pagada')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /Registrar devolución/ })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Ver pagos y detalles' }));
  expect(screen.getByText('2026-12-05 · Efectivo')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Ocultar detalles' }));
  expect(screen.getByText('2026-12-05')).toBeInTheDocument();
});

test('permite quitar de D.Extra un préstamo con devoluciones sin solicitar su eliminación', async () => {
  const updated = { id: 40, prestamoArchivadoAt: '2026-12-07T15:00:00Z' };
  const onLoansChanged = jest.fn();
  api.del.mockClear();
  api.patch.mockResolvedValue(updated);
  render(<DExtraPanel debts={[loanDebt]} onClose={jest.fn()} onLoansChanged={onLoansChanged} />);
  fireEvent.click(screen.getByRole('button', { name: 'Ver pagos y detalles' }));
  fireEvent.click(screen.getByRole('button', { name: 'Quitar de D.Extra' }));
  await waitFor(() => expect(onLoansChanged).toHaveBeenCalledWith(updated));
  expect(api.patch).toHaveBeenCalledWith('/gastos/prestamos-cliente/40/archivar', {});
  expect(api.del).not.toHaveBeenCalled();
});

test('elimina un préstamo desde D.Extra solo tras confirmar', async () => {
  const onLoansChanged = jest.fn();
  const confirm = jest.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
  api.del.mockReset();
  api.del.mockResolvedValue({ ok: true });
  render(<DExtraPanel debts={[loanDebt]} onClose={jest.fn()} onLoansChanged={onLoansChanged} />);
  fireEvent.click(screen.getByRole('button', { name: 'Ver pagos y detalles' }));
  const remove = screen.getByRole('button', { name: 'Eliminar préstamo' });
  fireEvent.click(remove);
  await waitFor(() => expect(remove).toBeEnabled());
  expect(api.del).not.toHaveBeenCalled();
  fireEvent.click(remove);
  await waitFor(() => expect(onLoansChanged).toHaveBeenCalledWith({ ok: true }));
  expect(api.del).toHaveBeenCalledWith('/gastos/prestamos-cliente/40');
  confirm.mockRestore();
});

describe('corrección de deudas manuales', () => {
  const row = { id: 90, concepto: 'deuda_manual', metodoPago: 'debito', moneda: 'PEN', fecha: '2026-12-01', monto: '0.00',
    deudaManual: { totalCentavos: 5000, pagos: [{ centavos: 2000, fecha: '2026-12-05' }, { centavos: 1000, fecha: '2026-12-02' }] } };

  beforeEach(() => { api.del.mockReset(); api.del.mockResolvedValue({ id: 90 }); });
  afterEach(() => jest.restoreAllMocks());

  test('al saldar una deuda pasa al historial y al anular el último pago vuelve a pendientes', () => {
    const panel = (paid) => <DExtraPanel debts={buildExtraDebts([
      paid ? { ...row, deudaManual: { ...row.deudaManual, pagos: [
        ...row.deudaManual.pagos, { centavos: 2000, fecha: '2026-12-06' },
      ] } } : row,
    ])} />;
    const { rerender } = render(panel(false));
    expect(screen.getByText('Falta S/ 20.00')).toBeInTheDocument();
    rerender(panel(true));
    expect(screen.getByText('No hay saldos pendientes.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Historial' }));
    expect(screen.getByText('✓ Deuda pagada')).toBeInTheDocument();
    rerender(panel(false));
    expect(screen.getByText('No hay deudas pagadas.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Pendientes' }));
    expect(screen.getByText('Falta S/ 20.00')).toBeInTheDocument();
  });

  test('anula un pago con confirmación usando su posición original', async () => {
    const onManualDebtSaved = jest.fn();
    jest.spyOn(window, 'confirm').mockReturnValue(true);
    render(<DExtraPanel debts={buildExtraDebts([row])} onManualDebtSaved={onManualDebtSaved} />);
    fireEvent.click(screen.getByRole('button', { name: 'Ver pagos' }));
    fireEvent.click(screen.getByRole('button', { name: /Anular pago de S\/ 20.00 del 2026-12-05/ }));
    await waitFor(() => expect(onManualDebtSaved).toHaveBeenCalledWith({ id: 90 }));
    expect(api.del).toHaveBeenCalledWith('/gastos/deudas/90/pagos/0');
  });

  test('no llama a la API si se cancela la confirmación', () => {
    jest.spyOn(window, 'confirm').mockReturnValue(false);
    render(<DExtraPanel debts={buildExtraDebts([row])} onManualDebtSaved={jest.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Ver pagos' }));
    fireEvent.click(screen.getByRole('button', { name: 'Eliminar deuda' }));
    expect(api.del).not.toHaveBeenCalled();
  });

  test('elimina una deuda sin pagos', async () => {
    const onManualDebtSaved = jest.fn();
    jest.spyOn(window, 'confirm').mockReturnValue(true);
    render(<DExtraPanel debts={buildExtraDebts([{ ...row, deudaManual: { totalCentavos: 5000, pagos: [] } }])} onManualDebtSaved={onManualDebtSaved} />);
    fireEvent.click(screen.getByRole('button', { name: 'Opciones' }));
    fireEvent.click(screen.getByRole('button', { name: 'Eliminar deuda' }));
    await waitFor(() => expect(onManualDebtSaved).toHaveBeenCalled());
    expect(api.del).toHaveBeenCalledWith('/gastos/deudas/90');
  });
});
