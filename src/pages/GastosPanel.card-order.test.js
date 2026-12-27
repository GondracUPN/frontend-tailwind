import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import api from '../api';
import GastosPanel from './GastosPanel';

jest.mock('../api', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn(), patch: jest.fn() } }));

test('conserva en Gastos y en Pagos por ciclo el orden editado de las tarjetas', async () => {
  const fetchCards = global.fetch;
  const hitTest = document.elementFromPoint;
  global.fetch = jest.fn(async () => ({ ok: true, json: async () => [] }));
  localStorage.setItem('token', 'sesion-prueba');
  localStorage.setItem('user', JSON.stringify({ id: 2, username: 'renato', role: 'user' }));
  let serverOrder = null;
  api.patch.mockImplementation(async (path, body) => {
    if (path === '/cards/order') serverOrder = body.ids;
    return body;
  });
  api.get.mockImplementation(async (path) => path === '/cards/summary' ? [
    { id: 10, tipo: 'interbank', creditLine: 100, available: 50 },
    { id: 20, tipo: 'bbva', creditLine: 200, available: 150 },
    { id: 30, tipo: 'bcp_visa', creditLine: 300, available: 250 },
    { id: 40, tipo: 'io', creditLine: 400, available: 350 },
    { id: 50, tipo: 'saga', creditLine: 500, available: 450 },
    { id: 60, tipo: 'bcp_amex', creditLine: 600, available: 550 },
  ].map((card) => ({ ...card, orden: serverOrder ? serverOrder.indexOf(card.id) + 1 : null })) : []);

  const cycleOrder = () => {
    fireEvent.click(screen.getByRole('button', { name: 'Pagos por ciclo' }));
    const table = within(screen.getByRole('table', { name: 'Ciclos por tarjeta' }));
    const names = table.getAllByRole('row').slice(1).map((row) => within(row).getAllByRole('cell')[0].textContent);
    fireEvent.click(screen.getByRole('button', { name: 'Cerrar pagos por ciclo' }));
    return names;
  };
  const editedOrder = ['IO', 'BBVA', 'BCP Visa', 'Interbank', 'Saga', 'BCP Amex'];

  try {
    const { unmount } = render(<GastosPanel />);
    const balance = await screen.findByText('Disponible: S/ 150.00');
    const balanceGrid = balance.parentElement.parentElement;
    expect(cycleOrder()).toEqual(['Interbank', 'BBVA', 'BCP Visa', 'IO', 'Saga', 'BCP Amex']);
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
    expect(within(list).getAllByRole('button').map((button) => button.textContent)).toEqual(editedOrder);
    expect(localStorage.getItem('gastos:tarjetas-orden:2')).toBe('["40","20","30","10","50","60"]');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Listo' }));
    expect(dialog).not.toBeInTheDocument();
    const cardBalances = () => screen.getAllByText(/^Disponible: S\//).map((node) => node.textContent);
    const balances = [350, 150, 250, 50, 450, 550].map((amount) => `Disponible: S/ ${amount.toFixed(2)}`);
    expect(cardBalances()).toEqual(balances);
    expect(cycleOrder()).toEqual(editedOrder);
    await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/cards/order', { ids: [40, 20, 30, 10, 50, 60] }));
    unmount();

    // Sin nada guardado en el navegador (caché borrada u otro equipo) manda el orden de la cuenta.
    Object.keys(localStorage).filter((key) => key.startsWith('gastos')).forEach((key) => localStorage.removeItem(key));
    const second = render(<GastosPanel />);
    await screen.findByText('Disponible: S/ 350.00');
    expect(cardBalances()).toEqual(balances);
    expect(cycleOrder()).toEqual(editedOrder);
    second.unmount();

    // Un orden que solo existía en el navegador se sube a la cuenta.
    serverOrder = null;
    api.patch.mockClear();
    Object.keys(localStorage).filter((key) => key.startsWith('gastos')).forEach((key) => localStorage.removeItem(key));
    localStorage.setItem('gastos:tarjetas-orden:2', '["60","20"]');
    render(<GastosPanel />);
    await waitFor(() => expect(serverOrder).toEqual([60, 20, 10, 30, 40, 50]));
    expect(api.patch).toHaveBeenCalledTimes(1);
  } finally {
    global.fetch = fetchCards;
    document.elementFromPoint = hitTest;
    localStorage.clear();
  }
});

test('el administrador edita con el catálogo de la cuenta externa seleccionada', async () => {
  api.get.mockClear();
  const originalFetch = global.fetch;
  global.fetch = jest.fn(async () => ({ ok: true, json: async () => [{ tipo: 'saga', label: 'Saga' }] }));
  localStorage.setItem('token', 'sesion-admin');
  localStorage.setItem('user', JSON.stringify({ id: 1, username: 'admin', role: 'admin' }));
  api.get.mockImplementation(async (path) => {
    if (path === '/gastos/all?userId=8') return [
      { id: 70, metodoPago: 'credito', concepto: 'gusto', moneda: 'PEN', monto: 25, fecha: '2026-12-07', tarjeta: 'saga', notas: 'Compra de otra cuenta' },
    ];
    if (path === '/catalog/expense-concepts?userId=8') return [{ id: 4, value: 'estudios', label: 'Estudios', appliesCredit: true }];
    return [];
  });
  try {
    render(<GastosPanel userId={8} />);
    const row = (await screen.findByText('Compra de otra cuenta')).closest('tr');
    fireEvent.click(within(row).getByTitle('Editar'));
    const editor = within(screen.getByRole('dialog', { name: 'Editar gasto (Crédito)' }));
    expect(editor.getByRole('option', { name: 'Estudios' })).toBeInTheDocument();
    expect(editor.getByRole('option', { name: 'Intereses' })).toBeInTheDocument();
    expect(api.get).toHaveBeenCalledWith('/catalog/expense-concepts?userId=8', { maxAgeMs: 60_000 });
    expect(api.get.mock.calls.some(([path]) => path === '/catalog/expense-concepts')).toBe(false);
    await editor.findByRole('option', { name: 'Saga' });
  } finally {
    global.fetch = originalFetch;
    localStorage.clear();
  }
});

test('Gastos elimina un préstamo archivado en D.Extra y devuelve el efectivo', async () => {
  const originalFetch = global.fetch;
  global.fetch = jest.fn(async () => ({ ok: true, json: async () => [] }));
  localStorage.setItem('token', 'sesion-prueba');
  localStorage.setItem('user', JSON.stringify({ id: 2, username: 'renato', role: 'user' }));
  let prestamoArchivadoAt = null;
  let deleted = false;
  const confirm = jest.spyOn(window, 'confirm').mockReturnValue(true);
  api.del = jest.fn(async () => { deleted = true; return { ok: true }; });
  let prestamoPersona = 'Jorge';
  const loanRow = () => ({ id: 70, metodoPago: 'debito', concepto: 'prestamos', moneda: 'PEN', monto: 100, fecha: '2026-12-01', tarjeta: 'efectivo', prestamoPersona, prestamoArchivadoAt });
  global.fetch.mockImplementation(async (_url, options = {}) => {
    if (options.method === 'PATCH') {
      const body = JSON.parse(options.body);
      prestamoPersona = body.prestamoPersona;
      return { ok: true, json: async () => ({ ...loanRow(), ...body }) };
    }
    return { ok: true, json: async () => [] };
  });
  api.patch.mockImplementation(async () => {
    prestamoArchivadoAt = '2026-12-07T15:00:00Z';
    return { id: 70, prestamoArchivadoAt };
  });
  api.get.mockImplementation(async (path) => {
    if (path === '/wallet') return { efectivoPen: 300, efectivoUsd: 0 };
    if (path === '/gastos') return deleted ? [] : [
      loanRow(),
      { id: 71, metodoPago: 'debito', concepto: 'devolucion_prestamo', moneda: 'PEN', monto: 30, fecha: '2026-12-03', tarjeta: 'efectivo', prestamoId: 70 },
    ];
    return [];
  });
  try {
    render(<GastosPanel />);
    expect(await screen.findByText('S/ 230.00')).toBeInTheDocument();
    expect(screen.getByText('Deuda: S/ 70.00 pendiente')).toBeInTheDocument();
    const actions = within(screen.getByText('Deuda: S/ 70.00 pendiente').closest('tr'));
    expect(actions.getByRole('cell', { name: 'Préstamo' })).toBeInTheDocument();
    expect(actions.getByRole('button', { name: 'Registrar devolución' })).toHaveTextContent('S/');
    fireEvent.click(actions.getByRole('button', { name: 'Registrar devolución' }));
    const panel = within(screen.getByRole('dialog', { name: 'Registrar devolución' }));
    expect(screen.queryByRole('dialog', { name: 'D.Extra' })).not.toBeInTheDocument();
    expect(panel.getByText('Préstamo J · Jorge · Pendiente S/ 70.00')).toBeInTheDocument();
    expect(panel.getByLabelText('Monto devuelto')).toHaveFocus();
    expect(panel.queryByRole('list', { name: 'Devoluciones registradas' })).not.toBeInTheDocument();
    expect(panel.queryByRole('button', { name: 'Editar nombre' })).not.toBeInTheDocument();
    fireEvent.click(panel.getByRole('button', { name: 'Cancelar' }));
    fireEvent.click(actions.getByRole('button', { name: 'Editar préstamo' }));
    const editDialog = screen.getByRole('dialog', { name: 'Editar préstamo' });
    const editPanel = within(editDialog);
    expect(screen.queryByRole('dialog', { name: 'D.Extra' })).not.toBeInTheDocument();
    expect(editPanel.queryByText('Total por cobrar')).not.toBeInTheDocument();
    expect(editPanel.queryByLabelText('Monto devuelto')).not.toBeInTheDocument();
    expect(editPanel.getByLabelText('A quién le prestaste')).toHaveValue('Jorge');
    expect(editPanel.getByLabelText('Cuenta de origen')).toHaveValue('efectivo');
    expect(editPanel.getByLabelText('Monto (S/)')).toHaveValue(100);
    expect(editPanel.getByLabelText('Fecha')).toHaveValue('2026-12-01');
    fireEvent.change(editPanel.getByLabelText('A quién le prestaste'), { target: { value: 'Jorge G.' } });
    fireEvent.click(editPanel.getByRole('button', { name: 'Actualizar' }));
    await waitFor(() => expect(editDialog).not.toBeInTheDocument());
    const patch = global.fetch.mock.calls.find(([, options]) => options?.method === 'PATCH');
    expect(patch[0]).toMatch(/\/gastos\/70$/);
    expect(JSON.parse(patch[1].body)).toMatchObject({ concepto: 'prestamo_cliente', prestamoPersona: 'Jorge G.' });
    fireEvent.click(screen.getByRole('button', { name: 'D.Extra (1)' }));
    const extra = within(screen.getByRole('dialog', { name: 'D.Extra' }));
    fireEvent.click(extra.getByRole('button', { name: 'Ver pagos y detalles' }));
    fireEvent.click(extra.getByRole('button', { name: 'Quitar de D.Extra' }));
    expect(await screen.findByText('Fuera de D.Extra')).toBeInTheDocument();
    expect(extra.getByText('No hay saldos pendientes.')).toBeInTheDocument();
    fireEvent.click(extra.getByRole('button', { name: 'Cerrar' }));
    expect(api.patch).toHaveBeenCalledWith('/gastos/prestamos-cliente/70/archivar', {});
    expect(screen.getByRole('cell', { name: 'Devolución de préstamo' })).toBeInTheDocument();
    expect(screen.getByText('S/ 230.00')).toBeInTheDocument();
    // Aunque ya esté fuera de D.Extra, la papelera lo elimina de verdad.
    fireEvent.click(screen.getByRole('button', { name: 'Eliminar préstamo' }));
    expect(await screen.findByText('S/ 300.00')).toBeInTheDocument();
    expect(api.del).toHaveBeenCalledWith('/gastos/prestamos-cliente/70');
    expect(screen.queryByText('Fuera de D.Extra')).not.toBeInTheDocument();
  } finally {
    confirm.mockRestore();
    global.fetch = originalFetch;
    localStorage.clear();
  }
});
