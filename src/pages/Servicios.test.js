import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import api from '../api';
import Servicios from './Servicios';
import AnalisisGastos from './AnalisisGastos';

jest.mock('../api', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn(), patch: jest.fn(), del: jest.fn() } }));
jest.mock('../services/productosStore', () => ({ getProductos: jest.fn().mockResolvedValue([]) }));

test('una cuenta cliente carga sus conceptos de débito y crédito sin acceder a los catálogos de administración', async () => {
  localStorage.setItem('token', 'sesion-prueba');
  localStorage.setItem('user', JSON.stringify({ id: 7, username: 'cliente', role: 'user' }));
  localStorage.setItem('gastos-panel-cache:7', 'anterior');
  localStorage.setItem('gastos-panel-cache:8', 'otra cuenta');
  api.get.mockImplementation(async (path) => path === '/auth/me/expense-analysis'
    ? { showInvestmentBolsa: true }
    : [{ id: 1, label: 'Taxi', appliesDebit: true }]);
  api.post.mockResolvedValue({ id: 2, label: 'Internet', appliesDebit: true, appliesCredit: true });

  try {
    render(<Servicios setVista={jest.fn()} />);
    expect(await screen.findByText('Taxi · Débito')).toBeInTheDocument();
    expect(api.get.mock.calls).toEqual([
      ['/catalog/expense-concepts', { maxAgeMs: 60_000 }],
      ['/auth/me/expense-analysis'],
    ]);
    expect(screen.queryByText('Nuevo modelo / opcion de producto')).not.toBeInTheDocument();
    expect(screen.queryByText('Servicios (Admin)')).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Concepto'), { target: { value: 'Internet' } });
    fireEvent.click(screen.getByRole('checkbox', { name: 'Crédito' }));
    fireEvent.click(screen.getByRole('button', { name: 'Agregar concepto' }));
    expect(await screen.findByText('Internet · Débito / Crédito')).toBeInTheDocument();
    expect(api.post).toHaveBeenCalledWith('/catalog/expense-concepts', expect.objectContaining({
      label: 'Internet', appliesDebit: true, appliesCredit: true,
    }));
    expect(localStorage.getItem('gastos-panel-cache:7')).toBeNull();
    expect(localStorage.getItem('gastos-panel-cache:8')).toBe('otra cuenta');

    api.del.mockResolvedValue({});
    const item = screen.getByText('Internet · Débito / Crédito').parentElement;
    fireEvent.click(item.querySelector('button'));
    await waitFor(() => expect(screen.queryByText('Internet · Débito / Crédito')).not.toBeInTheDocument());
    expect(api.del).toHaveBeenCalledWith('/catalog/expense-concepts/2');
  } finally {
    localStorage.clear();
  }
});

test('la casilla de Servicios oculta y vuelve a mostrar ambas tarjetas de Bolsa en Análisis de gastos', async () => {
  localStorage.setItem('token', 'sesion-bolsa');
  localStorage.setItem('user', JSON.stringify({ id: 9, username: 'cliente', role: 'user' }));
  let visible = true;
  api.get.mockImplementation(async (path) => path === '/auth/me/expense-analysis'
    ? { showInvestmentBolsa: visible }
    : []);
  api.patch.mockImplementation(async (_, preferences) => {
    visible = preferences.showInvestmentBolsa;
    return preferences;
  });
  const setVista = jest.fn();

  try {
    const { rerender } = render(<Servicios setVista={setVista} />);
    const checkbox = () => screen.getByRole('checkbox', { name: 'Mostrar Inversión Bolsa' });
    await waitFor(() => expect(checkbox()).toBeChecked());
    fireEvent.click(checkbox());
    await waitFor(() => expect(checkbox()).not.toBeChecked());
    expect(api.patch).toHaveBeenLastCalledWith('/auth/me/expense-analysis', { showInvestmentBolsa: false });

    rerender(<AnalisisGastos setVista={setVista} />);
    expect(await screen.findByText('Total gastado (mes)')).toBeInTheDocument();
    expect(screen.queryByText('Inversión Bolsa')).not.toBeInTheDocument();
    expect(screen.queryByText('Bolsa acumulado')).not.toBeInTheDocument();

    rerender(<Servicios setVista={setVista} />);
    await waitFor(() => expect(checkbox()).toBeEnabled());
    fireEvent.click(checkbox());
    await waitFor(() => expect(checkbox()).toBeChecked());

    rerender(<AnalisisGastos setVista={setVista} />);
    expect(await screen.findByText('Inversión Bolsa')).toBeInTheDocument();
    expect(screen.getByText('Bolsa acumulado')).toBeInTheDocument();
  } finally {
    localStorage.clear();
  }
});
