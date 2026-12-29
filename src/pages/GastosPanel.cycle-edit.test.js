import { fireEvent, render, screen, within } from '@testing-library/react';
import api from '../api';
import GastosPanel from './GastosPanel';

jest.mock('../api', () => ({ __esModule: true, default: { get: jest.fn(), patch: jest.fn() } }));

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
