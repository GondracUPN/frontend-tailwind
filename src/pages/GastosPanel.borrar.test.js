import { act, fireEvent, render, screen } from '@testing-library/react';
import api from '../api';
import GastosPanel from './GastosPanel';

jest.mock('pdfjs-dist/webpack', () => ({ getDocument: jest.fn() }));
jest.mock('../api', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn(), del: jest.fn() } }));

test('borrar un gasto muestra el avance y no se envía dos veces', async () => {
  localStorage.setItem('token', 'sesion-prueba');
  localStorage.setItem('user', JSON.stringify({ id: 2, username: 'renato', role: 'user' }));
  const hoy = new Date().toLocaleDateString('en-CA');
  const gasto = { id: 91, userId: 2, fecha: hoy, concepto: 'comida', metodoPago: 'debito', moneda: 'PEN', monto: 20 };
  api.get.mockImplementation(async (path) => path.startsWith('/gastos') && !path.startsWith('/gastos/') ? [gasto] : []);
  let terminar;
  api.del.mockImplementation(() => new Promise((resolve) => { terminar = resolve; }));
  const confirmar = jest.spyOn(window, 'confirm').mockReturnValue(true);
  render(<GastosPanel />);
  const borrar = await screen.findByTitle('Borrar');
  fireEvent.click(borrar);
  fireEvent.click(borrar);
  expect(api.del).toHaveBeenCalledTimes(1);
  expect(borrar).toBeDisabled();
  expect(borrar).toHaveAttribute('aria-busy', 'true');
  await act(async () => { terminar({}); });
  confirmar.mockRestore();
  localStorage.clear();
});
