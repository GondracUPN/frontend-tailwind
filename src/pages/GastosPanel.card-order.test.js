import { fireEvent, render, screen, within } from '@testing-library/react';
import api from '../api';
import GastosPanel from './GastosPanel';

jest.mock('../api', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn() } }));

test('intercambia tarjetas entre filas desde Cambiar orden y conserva el mismo orden en Gastos', async () => {
  const fetchCards = global.fetch;
  const hitTest = document.elementFromPoint;
  global.fetch = jest.fn(async () => ({ ok: true, json: async () => [] }));
  localStorage.setItem('token', 'sesion-prueba');
  localStorage.setItem('user', JSON.stringify({ id: 2, username: 'renato', role: 'user' }));
  api.get.mockImplementation(async (path) => path === '/cards/summary' ? [
    { id: 10, tipo: 'interbank', creditLine: 100, available: 50 },
    { id: 20, tipo: 'bbva', creditLine: 200, available: 150 },
    { id: 30, tipo: 'bcp_visa', creditLine: 300, available: 250 },
    { id: 40, tipo: 'io', creditLine: 400, available: 350 },
    { id: 50, tipo: 'saga', creditLine: 500, available: 450 },
    { id: 60, tipo: 'bcp_amex', creditLine: 600, available: 550 },
  ] : []);

  try {
    const { unmount } = render(<GastosPanel />);
    const balance = await screen.findByText('Disponible: S/ 150.00');
    const balanceGrid = balance.parentElement.parentElement;
    expect(screen.queryByRole('button', { name: 'Cambiar orden' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Ingresar linea de credito / Tarjeta' }));
    const dialog = screen.getByRole('dialog', { name: 'Tarjetas de crédito' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cambiar orden' }));
    const list = within(dialog).getByRole('list', { name: 'Orden de tarjetas' });
    expect(list).toHaveClass(...balanceGrid.classList);
    expect(list).toHaveClass('lg:grid-cols-3');
    const first = within(list).getByRole('button', { name: 'Interbank' });
    const destination = within(list).getByRole('button', { name: 'IO' });
    list.setPointerCapture = jest.fn();
    document.elementFromPoint = jest.fn(() => destination);

    const pointer = (element, type) => fireEvent(element, Object.assign(new Event(type, { bubbles: true }), {
      button: 0, pointerId: 1, clientX: 20, clientY: 100,
    }));
    pointer(first, 'pointerdown');
    pointer(list, 'pointermove');
    pointer(list, 'pointerup');
    expect(list.setPointerCapture).toHaveBeenCalledWith(1);
    expect(within(list).getAllByRole('button').map((button) => button.textContent)).toEqual(['IO', 'BBVA', 'BCP Visa', 'Interbank', 'Saga', 'BCP Amex']);
    expect(localStorage.getItem('gastos:tarjetas-orden:2')).toBe('["40","20","30","10","50","60"]');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Listo' }));
    expect(dialog).not.toBeInTheDocument();
    const cardBalances = () => screen.getAllByText(/^Disponible: S\//).map((node) => node.textContent);
    const balances = [350, 150, 250, 50, 450, 550].map((amount) => `Disponible: S/ ${amount.toFixed(2)}`);
    expect(cardBalances()).toEqual(balances);
    unmount();

    render(<GastosPanel />);
    await screen.findByText('Disponible: S/ 350.00');
    expect(cardBalances()).toEqual(balances);
  } finally {
    global.fetch = fetchCards;
    document.elementFromPoint = hitTest;
    localStorage.clear();
  }
});
