import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import api from '../api';
import GastosPanel from './GastosPanel';

jest.mock('../api', () => ({ __esModule: true, default: { get: jest.fn(), patch: jest.fn(), del: jest.fn() } }));

test('agrega y elimina desde el ciclo abierto, respetando la cancelación', async () => {
  const originalFetch = global.fetch;
  const confirm = jest.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
  const cards = [{ id: 10, tipo: 'interbank', creditLine: 1000, available: 500 }];
  let rows = [];
  localStorage.setItem('token', 'sesion-prueba');
  localStorage.setItem('user', JSON.stringify({ id: 2, username: 'prueba', role: 'user' }));
  api.get.mockImplementation(async (path) => path === '/cards/summary' ? cards : path === '/gastos' ? rows : []);
  api.del.mockImplementation(async () => { rows = []; });
  global.fetch = jest.fn(async (url, options) => {
    if (url.includes('/gastos?') && options?.method === 'POST') {
      rows = [{ id: 123, ...JSON.parse(options.body) }];
      return { ok: true, json: async () => rows[0] };
    }
    return { ok: true, json: async () => url.includes('/cards') ? cards : [] };
  });
  try {
    render(<GastosPanel />);
    await screen.findByText('Disponible: S/ 500.00');
    fireEvent.click(screen.getByRole('button', { name: 'Pagos por ciclo' }));
    fireEvent.change(screen.getByLabelText('Mes de pago'), { target: { value: '2026-07' } });
    fireEvent.click(within(screen.getByRole('table', { name: 'Ciclos por tarjeta' })).getByRole('button', { name: 'Interbank' }));
    const detail = within(screen.getByRole('dialog', { name: 'Gastos de Interbank' }));
    fireEvent.click(detail.getByRole('button', { name: 'Nuevo gasto' }));
    const form = within(screen.getByRole('dialog'));
    fireEvent.change(await form.findByLabelText('Moneda'), { target: { value: 'PEN' } });
    fireEvent.change(form.getByLabelText(/Monto/), { target: { value: '19.90' } });
    expect(form.getByLabelText('Tarjeta')).toBeDisabled();
    fireEvent.change(form.getByLabelText(/Fecha de compra/), { target: { value: '2026-06-27' } });
    fireEvent.click(form.getByRole('button', { name: 'Guardar' }));
    await screen.findByRole('dialog', { name: 'Gastos de Interbank' });
    expect(rows[0]).toMatchObject({ tarjeta: 'interbank', cicloOverride: '2026-07', fecha: '2026-06-27', monto: 19.9 });
    expect(detail.getAllByText('S/ 19.90')).toHaveLength(2);
    const remove = detail.getByRole('button', { name: /Eliminar gasto/ });
    fireEvent.click(remove);
    await waitFor(() => expect(remove).toBeEnabled());
    expect(api.del).not.toHaveBeenCalled();
    fireEvent.click(remove);
    await detail.findByText('No hay gastos en este ciclo.');
    expect(api.del).toHaveBeenCalledWith('/gastos/123');
    expect(detail.getByText('Pago de Julio 2026')).toBeInTheDocument();
  } finally {
    confirm.mockRestore();
    global.fetch = originalFetch;
    localStorage.clear();
  }
});

test('corrige un gasto desde el ciclo y recalcula el saldo sin perder la tarjeta ni el mes', async () => {
  const originalFetch = global.fetch;
  let expense = { id: 882, fecha: '2026-06-05', tarjeta: 'interbank', metodoPago: 'credito',
    moneda: 'PEN', monto: '339.32', concepto: 'pago_envios' };
  const payment = { id: 900, fecha: '2026-07-10', tarjetaPago: 'interbank', metodoPago: 'debito',
    moneda: 'PEN', pagoObjetivo: 'PEN', monto: '338.32', concepto: 'pago_tarjeta' };
  const cards = [{ id: 10, tipo: 'interbank', creditLine: 1000, available: 500 }];
  localStorage.setItem('token', 'sesion-prueba');
  localStorage.setItem('user', JSON.stringify({ id: 2, username: 'prueba', role: 'user' }));
  api.get.mockImplementation(async (path) => {
    if (path === '/gastos') return [expense, payment];
    return path === '/cards/summary' ? cards : [];
  });
  global.fetch = jest.fn(async (url, options) => {
    if (url.endsWith('/gastos/882') && options.method === 'PATCH') {
      expense = { ...expense, ...JSON.parse(options.body) };
      return { ok: true, json: async () => expense };
    }
    return { ok: true, json: async () => url.endsWith('/cards') ? cards : [] };
  });
  try {
    render(<GastosPanel />);
    await screen.findByText('Disponible: S/ 500.00');
    fireEvent.click(screen.getByRole('button', { name: 'Pagos por ciclo' }));
    fireEvent.change(screen.getByLabelText('Mes de pago'), { target: { value: '2026-07' } });
    fireEvent.click(within(screen.getByRole('table', { name: 'Ciclos por tarjeta' })).getByRole('button', { name: 'Interbank' }));
    const detail = within(screen.getByRole('dialog', { name: 'Gastos de Interbank' }));
    fireEvent.click(detail.getByRole('button', { name: /Editar gasto/ }));
    const editor = within(screen.getByRole('dialog', { name: /Editar gasto/ }));
    fireEvent.change(editor.getByDisplayValue('339.32'), { target: { value: '338.32' } });
    fireEvent.click(editor.getByRole('button', { name: 'Actualizar' }));
    await screen.findByRole('dialog', { name: 'Gastos de Interbank' });
    expect(detail.getByText('Pago de Julio 2026')).toBeInTheDocument();
    expect(detail.queryByText('S/ 339.32')).toBeNull();
    fireEvent.click(detail.getByRole('button', { name: 'Pagos' }));
    expect(detail.getByText('Total a pagar: S/ 338.32')).toBeInTheDocument();
    expect(detail.getByText(/^(Faltaba al vencer|Por pagar): S\/ 0.00$/)).toBeInTheDocument();
  } finally {
    global.fetch = originalFetch;
    localStorage.clear();
  }
});
