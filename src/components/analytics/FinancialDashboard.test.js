import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import FinancialDashboard, { autoGroupBy } from './FinancialDashboard';
import { getFinancialDashboard } from '../../services/analytics';

jest.mock('../../services/analytics', () => ({ getFinancialDashboard: jest.fn(), invalidateAnalyticsCache: jest.fn() }));
jest.mock('react-chartjs-2', () => ({ Line: () => <div data-testid="financial-chart" /> }));

test('muestra ganancia bruta y deja sin dato el resultado operativo incompleto', async () => {
  getFinancialDashboard.mockResolvedValue({
    definitions: { capital: 'Costo de compras', inventory: 'Stock', income: 'Ventas' },
    summary: { capitalInvested: 100, inventoryCapital: 40, recoveredCapital: 60, income: 90, cost: 60, grossProfit: 30, margin: 33.33, markup: 50, medianDays: 10, operatingExpenses: null, operatingResult: null, expenseStatus: 'Sin clasificación' },
    comparison: null, evolution: [{ period: '2026-02', income: 90, cost: 60, grossProfit: 30, purchases: 0 }],
    categories: [], models: [], states: [], sales: [], purchases: [], inventory: { records: [], aging: [], byStatus: [] }, insights: [], projection: null,
  });
  render(<FinancialDashboard view="ganancias" from="2026-02-01" to="2026-02-28" filters={{ vendedor: 'Gonzalo' }} />);
  await waitFor(() => expect(getFinancialDashboard).toHaveBeenCalledWith(expect.objectContaining({ from: '2026-02-01', vendedor: 'Gonzalo' })));
  expect(await screen.findByText('(=) Ganancia bruta')).toBeInTheDocument();
  expect(screen.getAllByText('No disponible').length).toBeGreaterThan(0);
  expect(screen.getAllByText('Sin clasificación').length).toBeGreaterThan(0);
});

test('con un período, el capital invertido e inmovilizado siguen al período; con Todo, el acumulado', async () => {
  getFinancialDashboard.mockResolvedValue({
    definitions: { capital: 'Costo acumulado', inventory: 'Stock', inventoryAtEnd: 'Sin vender al cierre.', income: 'Ventas' },
    summary: {
      capitalInvested: 100, purchaseCapitalInPeriod: 0, inventoryCapital: 100, inventoryCapitalAtEnd: 60,
      inventoryFromPeriodPurchases: 0, periodEnd: '2026-02-28', recoveredCapital: 0, income: 0, cost: 0, grossProfit: 0,
    },
    comparison: null, evolution: [], categories: [], models: [], states: [], sales: [],
    purchases: [{ id: 1, name: 'MacBook Air', purchaseDate: '2026-01-10', units: 1, capital: 100 }],
    inventory: { records: [], aging: [], byStatus: [] }, insights: [], projection: null,
  });

  render(<FinancialDashboard view="resumen" from="2026-02-01" to="2026-02-28" />);
  const capital = await screen.findByRole('button', { name: /Capital invertido en el período/i });
  expect(capital).toHaveTextContent('S/ 0.00');
  expect(capital).toHaveTextContent('Acumulado de todas las compras: S/ 100.00');
  const inventory = screen.getByRole('button', { name: /Capital inmovilizado al 2026-02-28/i });
  expect(inventory).toHaveTextContent('S/ 60.00');
  expect(inventory).toHaveTextContent('Stock de hoy: S/ 100.00');
  fireEvent.click(capital);
  expect(screen.getByRole('dialog', { name: 'Compras del período' })).not.toHaveTextContent('MacBook Air');
  fireEvent.click(screen.getByRole('button', { name: 'Cerrar' }));

  fireEvent.change(screen.getByLabelText('Período financiero'), { target: { value: 'all' } });
  await waitFor(() => expect(getFinancialDashboard.mock.calls.at(-1)[0]).not.toHaveProperty("from"));
  const total = await screen.findByRole('button', { name: /^Capital invertido(?! en el período)/i });
  fireEvent.click(total);
  expect(screen.getByRole('dialog', { name: 'Todos los productos comprados' })).toHaveTextContent('MacBook Air');
});

test('un mes se agrupa por día y un año por mes', async () => {
  expect(autoGroupBy('2026-12-01', '2026-12-31')).toBe('day');
  expect(autoGroupBy('2026-01-01', '2026-12-31')).toBe('month');
  expect(autoGroupBy(undefined, undefined)).toBe('month');

  getFinancialDashboard.mockClear();
  getFinancialDashboard.mockResolvedValue({
    definitions: {}, summary: {}, comparison: null, evolution: [], categories: [], models: [], states: [], sales: [], purchases: [],
    inventory: { records: [], aging: [], byStatus: [] }, insights: [], projection: null,
  });
  render(<FinancialDashboard view="resumen" from="2026-12-01" to="2026-12-31" />);
  await waitFor(() => expect(getFinancialDashboard).toHaveBeenCalledWith(expect.objectContaining({ groupBy: 'day' })));
});

test('desde la pregunta del stock se abre la lista de productos sin vender', async () => {
  const hoy = new Date();
  const mes = (atras) => { const d = new Date(hoy.getFullYear(), hoy.getMonth() - atras, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
  const fila = (atras) => ({ period: mes(atras), invested: 100, recovered: 90, unsold: 10, salesIncome: 100, salesCost: 70 });
  getFinancialDashboard.mockResolvedValue({
    definitions: {}, summary: { inventoryCapital: 20 }, comparison: null, evolution: [], categories: [], models: [], states: [], sales: [], purchases: [],
    capitalByMonth: [fila(5), fila(2), fila(1)],
    inventory: { aging: [], byStatus: [], records: [
      { id: 7, name: 'MacBook Air M2', purchaseDate: `${mes(1)}-01`, daysSincePurchase: 40, units: 1, capital: 10, status: 'recogido' },
      { id: 8, name: 'iPad viejo', purchaseDate: `${mes(5)}-01`, daysSincePurchase: 150, units: 1, capital: 10, status: 'comprado_en_camino' },
    ] }, insights: [], projection: null,
  });
  render(<FinancialDashboard view="resumen" />);
  fireEvent.click(await screen.findByRole('button', { name: 'Ver sin vender (1)' }));
  expect(screen.getByRole('dialog')).toHaveTextContent('MacBook Air M2');
  expect(screen.getByRole('dialog')).not.toHaveTextContent('iPad viejo');
  fireEvent.click(screen.getByRole('button', { name: 'Cerrar' }));
  fireEvent.click(screen.getByRole('button', { name: 'Ver los anteriores (1)' }));
  expect(screen.getByRole('dialog')).toHaveTextContent('iPad viejo');
  expect(screen.getByRole('dialog')).toHaveTextContent('En camino');
});
