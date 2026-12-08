import { fireEvent, render, screen, within } from '@testing-library/react';
import api from '../api';
import { getProductos } from '../services/productosStore';
import { getExpenseConcepts } from '../services/expenseConceptCatalog';
import AnalisisGastos from './AnalisisGastos';

jest.mock('../api', () => ({ __esModule: true, default: { get: jest.fn() } }));
jest.mock('../services/productosStore', () => ({ getProductos: jest.fn() }));
jest.mock('../services/expenseConceptCatalog', () => ({ getExpenseConcepts: jest.fn() }));

test('agrupa Intereses al final de Gastos de vida y abre solo sus movimientos', async () => {
  localStorage.setItem('token', 'sesion-prueba');
  localStorage.setItem('user', JSON.stringify({ id: 7, role: 'user' }));
  getProductos.mockResolvedValue([]);
  getExpenseConcepts.mockResolvedValue([]);
  const now = new Date();
  const fecha = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
  const rows = [
    { id: 1, fecha, concepto: 'comida', metodoPago: 'debito', moneda: 'PEN', monto: 5 },
    { id: 2, fecha, concepto: 'intereses', metodoPago: 'credito', moneda: 'PEN', monto: 20 },
    { id: 3, fecha, concepto: 'Interés', metodoPago: 'credito', moneda: 'USD', monto: 10 },
  ];
  api.get.mockImplementation(async (path) => {
    if (path === '/gastos') return rows;
    if (path === '/auth/me/expense-analysis') return { showInvestmentBolsa: false };
    return [];
  });

  try {
    render(<AnalisisGastos setVista={jest.fn()} />);
    const card = within(await screen.findByRole('region', { name: 'Gastos de vida' }));
    const entries = card.getAllByRole('listitem');
    expect(entries).toHaveLength(2);
    expect(entries[0]).toHaveTextContent('comida');
    const interest = within(entries[1]).getByRole('button', { name: 'Intereses S/ 57.00' });
    expect(card.getByText(/Total S\/ 62\.00/)).toBeInTheDocument();

    fireEvent.click(interest);
    expect(screen.getByRole('heading', { name: 'Intereses' })).toBeInTheDocument();
    expect(screen.getByText('2 movimientos · Total S/ 57.00')).toBeInTheDocument();
  } finally {
    localStorage.clear();
  }
});
