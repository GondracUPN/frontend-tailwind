import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import api from '../api';
import DeudasEliminadas from './DeudasEliminadas';
import { GASTOS_CHANGED_EVENT } from '../utils/gastosSync';

jest.mock('../api', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn() } }));

const HOUR = 3_600_000;
const row = (id, userId, username, expiresIn = 5 * HOUR) => ({
  id, userId, username, moneda: 'PEN', fecha: '2026-12-01', totalCentavos: 5000, pagadoCentavos: 2000,
  expiraAt: new Date(Date.now() + expiresIn).toISOString(),
});

beforeEach(() => { api.get.mockReset(); api.post.mockReset(); });

test('el admin ve las deudas separadas por usuario y sin las vencidas', async () => {
  api.get.mockResolvedValue([row(1, 7, 'luis'), row(2, 9, 'ana'), row(3, 9, 'ana', -1000)]);
  render(<DeudasEliminadas isAdmin />);
  const luis = within(await screen.findByRole('group', { name: 'Deudas de luis' }));
  const ana = within(screen.getByRole('group', { name: 'Deudas de ana' }));
  expect(luis.getByText(/Deuda #1 · S\/ 50.00/)).toBeInTheDocument();
  expect(luis.queryByText(/Deuda #2/)).not.toBeInTheDocument();
  expect(ana.getByText(/Deuda #2/)).toBeInTheDocument();
  expect(screen.queryByText(/Deuda #3/)).not.toBeInTheDocument();
});

test('restaura la deuda y avisa a Gastos del usuario dueño', async () => {
  const changed = jest.fn();
  window.addEventListener(GASTOS_CHANGED_EVENT, changed);
  api.get.mockResolvedValueOnce([row(1, 7, 'luis')]).mockResolvedValue([]);
  api.post.mockResolvedValue({ id: 1 });
  try {
    render(<DeudasEliminadas />);
    fireEvent.click(await screen.findByRole('button', { name: 'Restaurar deuda #1' }));
    expect(await screen.findByText('No hay nada para restaurar.')).toBeInTheDocument();
    expect(api.post).toHaveBeenCalledWith('/gastos/deudas/1/restaurar', {});
    await waitFor(() => expect(changed).toHaveBeenCalled());
    expect(changed.mock.calls[0][0].detail).toMatchObject({ userId: 7 });
  } finally {
    window.removeEventListener(GASTOS_CHANGED_EVENT, changed);
  }
});

test('muestra un préstamo con su persona y lo devuelto', async () => {
  api.get.mockResolvedValue([{ ...row(70, 7, 'luis'), tipo: 'prestamo', persona: 'Jorge' }]);
  render(<DeudasEliminadas />);
  expect(await screen.findByText(/Préstamo a Jorge #70 · S\/ 50.00/)).toBeInTheDocument();
  expect(screen.getByText(/Devuelto S\/ 20.00/)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Restaurar préstamo #70' })).toBeInTheDocument();
});

test('si el plazo venció, quita la deuda y lo explica', async () => {
  api.get.mockResolvedValue([row(1, 7, 'luis')]);
  api.post.mockRejectedValue(Object.assign(new Error('HTTP 404'), { status: 404 }));
  render(<DeudasEliminadas />);
  fireEvent.click(await screen.findByRole('button', { name: 'Restaurar deuda #1' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('ya no se puede restaurar');
  expect(screen.queryByText(/Deuda #1/)).not.toBeInTheDocument();
});
