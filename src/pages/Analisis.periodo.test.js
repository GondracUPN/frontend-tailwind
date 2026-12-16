import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import Analisis from './Analisis';
import { getAnalyticsSummary } from '../services/analytics';

jest.mock('../services/analytics', () => ({
  getAnalyticsSummary: jest.fn(),
  getSunatExchangeRate: jest.fn(async () => ({ buy: 3.7, sell: 3.7, date: '2026-12-01' })),
  invalidateAnalyticsCache: jest.fn(),
}));
jest.mock('../components/analytics/ProfitTimeSeries', () => () => null);
jest.mock('../components/analytics/IncomeCostProfitChart', () => () => null);
jest.mock('../components/analytics/MarginByMonth', () => () => null);
jest.mock('../components/analytics/ProfitComparison', () => () => null);
jest.mock('../components/analytics/FinancialDashboard', () => () => null);
jest.mock('../components/finanzas/FinanzasPanel', () => () => null);
jest.mock('../components/analytics/ProductAnalysisPanel', () => () => null);

const summary = {
  summary: { inventoryUnsoldUnits: 3, inventoryAvailableUnits: 2, comprasPeriodoUnidades: 4, capitalTotal: 1000 },
  sales: { perMonth: [
    { month: '2026-10', ventas: 1, ingresos: 1000, ganancia: 200 },
    { month: '2026-11', ventas: 1, ingresos: 1000, ganancia: 300 },
  ] },
  comprasPeriodo: [], noVendidosDelPeriodo: [], inventoryByType: [],
};

beforeEach(() => {
  localStorage.clear();
  getAnalyticsSummary.mockReset();
  getAnalyticsSummary.mockResolvedValue(summary);
});

test('el margen es ponderado de todo el periodo y no duplica tarjetas del panel financiero', async () => {
  render(<Analisis setVista={jest.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: 'Dinero y stock' }));
  fireEvent.click(screen.getByRole('button', { name: 'Completo' }));
  expect(await screen.findByText('Margen histórico')).toBeInTheDocument();
  // (200 + 300) / 2000 = 25 %; markup 500 / 1500 = 33,3 %
  expect(screen.getByText(/2 meses con ventas/)).toBeInTheDocument();
  expect(screen.queryByText('Capital total')).not.toBeInTheDocument();
  expect(screen.queryByText('Rotacion (mediana)')).not.toBeInTheDocument();
});

test('fuera de Económico no pide el historial completo ni recarga por cada dígito del año', async () => {
  render(<Analisis setVista={jest.fn()} />);
  await waitFor(() => expect(getAnalyticsSummary).toHaveBeenCalled());
  const calls = getAnalyticsSummary.mock.calls.length;
  // Solo la carga principal: sin historial (pestaña Resumen) ni resumen anual.
  expect(calls).toBe(1);
  expect(getAnalyticsSummary.mock.calls[0][0]).not.toHaveProperty('refresh');
});

test('el campo de año solo recarga al completar un año válido', async () => {
  render(<Analisis setVista={jest.fn()} />);
  await waitFor(() => expect(getAnalyticsSummary).toHaveBeenCalled());
  fireEvent.click(screen.getByRole('button', { name: 'Este año' }));
  const input = await screen.findByPlaceholderText('Año');
  await waitFor(() => expect(getAnalyticsSummary.mock.calls.some(([q]) => q.fromVenta === `${new Date().getFullYear()}-01-01`)).toBe(true));
  const before = getAnalyticsSummary.mock.calls.length;
  for (const partial of ['2', '20', '202']) fireEvent.change(input, { target: { value: partial } });
  expect(getAnalyticsSummary.mock.calls.length).toBe(before);
  fireEvent.change(input, { target: { value: '2025' } });
  await waitFor(() => expect(getAnalyticsSummary.mock.calls.some(([q]) => q.fromVenta === '2025-01-01')).toBe(true));
});

test('el margen ignora las ventas sin costo y lo avisa', async () => {
  getAnalyticsSummary.mockResolvedValue({ ...summary, sales: { perMonth: [
    { month: '2026-11', ventas: 2, ingresos: 3000, ingresosConCosto: 1000, ganancia: 250, ventasSinCosto: 1 },
  ] } });
  render(<Analisis setVista={jest.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: 'Dinero y stock' }));
  fireEvent.click(screen.getByRole('button', { name: 'Completo' }));
  expect(await screen.findByText('1 venta sin costo: fuera del margen')).toBeInTheDocument();
  // 250 / 1000 = 25 %, no 250 / 3000.
  expect(screen.getByTitle('Margen sobre venta = ganancia / precio de venta')).toHaveTextContent('25');
});

test('Logística muestra el porcentaje de paquetes perdidos y cuántos se reembolsaron', async () => {
  getAnalyticsSummary.mockResolvedValue({ ...summary, logistica: { paquetesPerdidos: { total: 20, perdidos: 2, reembolsados: 1, sinReembolso: 1, rate: 10, rateReembolsados: 5 } } });
  render(<Analisis setVista={jest.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: 'Dinero y stock' }));
  fireEvent.click(screen.getByRole('button', { name: 'Completo' }));
  const card = await screen.findByTestId('paquetes-perdidos');
  expect(card).toHaveTextContent('Paquetes perdidos (nunca entregados): 10%');
  expect(card).toHaveTextContent('2 de 20 equipos comprados');
  expect(card).toHaveTextContent('Reembolsados: 1 (5%)');
});
