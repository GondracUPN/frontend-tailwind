import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import GastosPanel from './GastosPanel';
import api from '../api';
import { getAnalyticsSummary } from '../services/analytics';

jest.mock('../api', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn() } }));
jest.mock('../services/analytics', () => ({ ...jest.requireActual('../services/analytics'), getAnalyticsSummary: jest.fn() }));

const abrir = async (bolsaActiva) => {
  localStorage.clear();
  localStorage.setItem('token', 'sesion-prueba');
  localStorage.setItem('user', JSON.stringify({ id: 2, username: 'renato', role: 'user' }));
  api.get.mockImplementation(async (path) => {
    if (path === '/gastos') return [{ id: 1, fecha: '2026-10-01', monto: '350', moneda: 'PEN', metodoPago: 'debito', concepto: 'prestamo', prestamoPersona: 'Juan' }];
    if (path === '/wallet') return { efectivoPen: 1050, efectivoUsd: 0, loans: [{ id: 5, name: 'Banco', currency: 'PEN', principal: 700, tea: 0, months: 2, day: 28, nextMonth: '2026-12', payments: [], upcoming: [{ dueDate: '2026-12-28', amount: 350 }, { dueDate: '2027-01-28', amount: 350 }] }] };
    if (path === '/auth/me/expense-analysis') return { showInvestmentBolsa: bolsaActiva };
    if (path === '/gastos/bolsa-registro') return [{ month: '2026-02', amount: 700 }];
    return [];
  });
  getAnalyticsSummary.mockResolvedValue({ summary: { capitalInmovilizado: 3150, capitalAccesorios: 350 }, noVendidosDelPeriodo: [] });
  render(<GastosPanel />);
  await waitFor(() => expect(screen.getByRole('button', { name: /D\.Extra \(1\)/ })).toBeInTheDocument());
  fireEvent.click(screen.getByRole('button', { name: 'Ver para compra' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Ver total' }));
  return (titulo) => within(screen.getByText(titulo, { selector: 'div' }).parentElement);
};
afterEach(() => localStorage.clear());

test('muestra D.Extra, accesorios y Bolsa, y resta los préstamos al final', async () => {
  const caja = await abrir(true);
  expect(caja('Invertido propio').getByText('S/ 3500.00')).toBeInTheDocument();
  expect(caja('D.Extra').getByText('S/ 350.00')).toBeInTheDocument();
  expect(caja('Bolsa').getByText('S/ 700.00')).toBeInTheDocument();
  // 3500 + 700 efectivo + 350 D.Extra + 700 Bolsa
  expect(caja('Resultado').getByText('S/ 5250.00')).toBeInTheDocument();
  expect(caja('Total con 20%').getByText('S/ 5950.00')).toBeInTheDocument();
  expect(caja('Total con 20%').getByText(/S\/ 5250\.00/)).toBeInTheDocument();
});

test('sin Bolsa activada no la muestra ni la suma', async () => {
  const caja = await abrir(false);
  expect(screen.queryByText('Lo invertido desde enero 2026')).not.toBeInTheDocument();
  expect(caja('Resultado').getByText('S/ 4550.00')).toBeInTheDocument();
});
