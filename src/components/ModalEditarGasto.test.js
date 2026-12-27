import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import ModalEditarGasto from './ModalEditarGasto';

test('al editar un pago en soles recalcula el monto USD con el tipo de cambio', async () => {
  const originalFetch = global.fetch;
  localStorage.setItem('token', 'test-token');
  const gasto = {
    id: 9, concepto: 'pago_tarjeta', metodoPago: 'debito', moneda: 'PEN', monto: 375,
    fecha: '2026-10-05', tarjeta: 'bcp', tarjetaPago: 'io', tasaUsdPen: '3.7500', montoUsdAplicado: '100.00',
  };
  global.fetch = jest.fn(async (url, options = {}) => ({
    ok: true,
    json: async () => options.method === 'PATCH' ? { ...gasto, monto: '380.00' }
      : String(url).includes('/cards') ? [{ type: 'io', label: 'iO' }] : [],
  }));
  const onSaved = jest.fn();
  try {
    render(<ModalEditarGasto gasto={gasto} onClose={jest.fn()} onSaved={onSaved} />);
    await screen.findByRole('option', { name: 'iO' });
    expect(screen.queryByText(/Clasificación financiera/)).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Monto (S/)'), { target: { value: '380' } });
    fireEvent.change(screen.getByLabelText('Tipo de cambio (S/ por $)'), { target: { value: '3.8' } });
    expect(screen.getByText('Equivale a $ 100.00')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Actualizar' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    const patch = global.fetch.mock.calls.find(([, options]) => options?.method === 'PATCH');
    expect(JSON.parse(patch[1].body)).toMatchObject({
      monto: 380, fecha: '2026-10-05', moneda: 'PEN', tipoCambioDia: 3.8,
      pagoObjetivo: 'USD', montoUsdAplicado: 100,
    });
  } finally {
    global.fetch = originalFetch;
    localStorage.removeItem('token');
  }
});

test('pide el nombre al convertir un gasto de débito en préstamo y actualiza el registro original', async () => {
  const originalFetch = global.fetch;
  localStorage.setItem('token', 'test-token');
  const gasto = { id: 12, concepto: 'gusto', metodoPago: 'debito', moneda: 'PEN', monto: 100, fecha: '2026-12-05', tarjeta: 'efectivo', notas: 'Transferencia' };
  const updated = { ...gasto, concepto: 'prestamo_cliente', prestamoPersona: 'Jorge' };
  global.fetch = jest.fn(async (_url, options = {}) => ({
    ok: true,
    json: async () => options.method === 'PATCH' ? updated : [{ value: 'prestamos', label: 'prestamos', appliesDebit: true }],
  }));
  const onSaved = jest.fn();
  try {
    render(<ModalEditarGasto gasto={gasto} expenseConcepts={[{ value: 'prestamos', label: 'prestamos', appliesDebit: true }]} onSaved={onSaved} />);
    expect(screen.queryByLabelText('A quién le prestaste')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Concepto'), { target: { value: 'prestamo_cliente' } });
    fireEvent.click(screen.getByRole('button', { name: 'Actualizar' }));
    expect(screen.getByText('Indica a quién le prestaste.')).toBeInTheDocument();
    expect(global.fetch.mock.calls.some(([, options]) => options?.method === 'PATCH')).toBe(false);
    fireEvent.change(screen.getByLabelText('A quién le prestaste'), { target: { value: ' Jorge ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Actualizar' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(updated));
    const [url, options] = global.fetch.mock.calls.find(([, request]) => request?.method === 'PATCH');
    expect(url).toMatch(/\/gastos\/12$/);
    expect(JSON.parse(options.body)).toMatchObject({ concepto: 'prestamo_cliente', prestamoPersona: 'Jorge',
      monto: 100, moneda: 'PEN', tarjeta: 'efectivo', fecha: '2026-12-05', notas: 'Transferencia' });
    expect(screen.getAllByRole('option', { name: /^pr[eé]stamos?$/i })).toHaveLength(1);
  } finally {
    global.fetch = originalFetch;
    localStorage.removeItem('token');
  }
});

test('al editar crédito de otra cuenta ofrece intereses y los conceptos de esa cuenta al abrir', async () => {
  const originalFetch = global.fetch;
  localStorage.setItem('token', 'test-token');
  const gasto = { id: 22, concepto: 'gusto', metodoPago: 'credito', moneda: 'PEN', monto: 40, fecha: '2026-12-06', tarjeta: 'saga' };
  global.fetch = jest.fn(async (_url, options = {}) => ({
    ok: true,
    json: async () => options.method === 'PATCH' ? { ...gasto, concepto: 'intereses' } : [{ type: 'saga', label: 'Saga' }],
  }));
  const onSaved = jest.fn();
  try {
    render(<ModalEditarGasto gasto={gasto} externalUserId={8} onSaved={onSaved} expenseConcepts={[
      { value: 'movilidad', label: 'Movilidad personal', appliesCredit: true },
      { value: 'solo_debito', label: 'Solo débito', appliesDebit: true },
    ]} />);
    expect(screen.getByRole('option', { name: 'Intereses' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Movilidad personal' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'Solo débito' })).not.toBeInTheDocument();
    await screen.findByRole('option', { name: 'Saga' });
    expect(global.fetch).toHaveBeenCalledWith(expect.stringMatching(/\/cards\?userId=8$/), expect.any(Object));
    expect(global.fetch.mock.calls.some(([url]) => url.includes('/catalog/expense-concepts'))).toBe(false);
    fireEvent.change(screen.getByLabelText('Concepto'), { target: { value: 'intereses' } });
    fireEvent.click(screen.getByRole('button', { name: 'Actualizar' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ id: 22, concepto: 'intereses' })));
  } finally {
    global.fetch = originalFetch;
    localStorage.removeItem('token');
  }
});

test.each([
  { concepto: 'deuda_cuotas', cuotasMeses: null },
  { concepto: 'deuda_cuotas', cuotasMeses: 6 },
  { concepto: 'compras cuotas', cuotasMeses: 18 },
  { concepto: 'gusto', cuotasMeses: null },
])('permite editar las cuotas de $concepto con $cuotasMeses guardadas', async ({ concepto, cuotasMeses }) => {
  const originalFetch = global.fetch;
  localStorage.setItem('token', 'test-token');
  const gasto = { id: 21, concepto, cuotasMeses, metodoPago: 'credito', moneda: 'PEN', monto: 720, fecha: '2026-12-06', tarjeta: 'saga' };
  global.fetch = jest.fn(async (_url, options = {}) => ({
    ok: true,
    json: async () => options.method === 'PATCH' ? { ...gasto, ...JSON.parse(options.body) } : [{ type: 'saga', label: 'Saga' }],
  }));
  const onSaved = jest.fn();
  try {
    render(<ModalEditarGasto gasto={gasto} onSaved={onSaved} />);
    await screen.findByRole('option', { name: 'Saga' });
    if (concepto === 'gusto') {
      expect(screen.getByRole('option', { name: 'Sin cuotas' }).selected).toBe(true);
      fireEvent.change(screen.getByLabelText('Concepto'), { target: { value: 'deuda_cuotas' } });
    }
    const select = screen.getByLabelText('Número de cuotas');
    expect(select).toHaveValue(cuotasMeses == null ? '' : String(cuotasMeses));
    const available = Array.from(select.options, ({ value }) => Number(value)).slice(1);
    expect(available).toEqual(cuotasMeses === 18
      ? [2, 3, 4, 5, 6, 9, 12, 18, 24, 36, 72] : [2, 3, 4, 5, 6, 9, 12, 24, 36, 72]);
    if (cuotasMeses == null) {
      fireEvent.click(screen.getByRole('button', { name: 'Actualizar' }));
      expect(screen.getByRole('alert')).toHaveTextContent('Selecciona el número de cuotas.');
      expect(onSaved).not.toHaveBeenCalled();
    }
    fireEvent.change(select, { target: { value: '72' } });
    fireEvent.click(screen.getByRole('button', { name: 'Actualizar' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ concepto: 'deuda_cuotas', cuotasMeses: 72, monto: 720 })));
  } finally {
    global.fetch = originalFetch;
    localStorage.removeItem('token');
  }
});

test.each([
  [null, '3', 3],
  [3, '', null],
])('una inversión a crédito conserva su concepto al cambiar cuotas de %s a "%s"', async (cuotasMeses, value, expected) => {
  const originalFetch = global.fetch;
  localStorage.setItem('token', 'test-token');
  const gasto = { id: 30, concepto: 'inversion', cuotasMeses, metodoPago: 'credito', moneda: 'PEN', monto: 204.68, fecha: '2026-10-22', tarjeta: 'visa_qore' };
  global.fetch = jest.fn(async (_url, options = {}) => ({
    ok: true,
    json: async () => options.method === 'PATCH' ? { ...gasto, ...JSON.parse(options.body) } : [{ type: 'visa_qore', label: 'Visa Qore' }],
  }));
  const onSaved = jest.fn();
  try {
    render(<ModalEditarGasto gasto={gasto} onSaved={onSaved} />);
    await screen.findByRole('option', { name: 'Visa Qore' });
    fireEvent.change(screen.getByLabelText('Número de cuotas'), { target: { value } });
    fireEvent.click(screen.getByRole('button', { name: 'Actualizar' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ concepto: 'inversion', cuotasMeses: expected })));
  } finally {
    global.fetch = originalFetch;
    localStorage.removeItem('token');
  }
});

test.each(['prestamo_cliente', 'comida'])('edita los datos del préstamo y permite guardar como %s', async (concepto) => {
  const originalFetch = global.fetch;
  localStorage.setItem('token', 'test-token');
  const gasto = { id: 12, concepto: 'prestamo_cliente', prestamoPersona: 'Jorge', metodoPago: 'debito', moneda: 'PEN', monto: 100, fecha: '2026-12-05', tarjeta: 'efectivo' };
  const keepLoan = concepto === 'prestamo_cliente';
  global.fetch = jest.fn(async (_url, options = {}) => ({
    ok: true,
    json: async () => options.method === 'PATCH' ? { ...gasto, ...JSON.parse(options.body) } : [],
  }));
  const onSaved = jest.fn();
  try {
    render(<ModalEditarGasto gasto={gasto} onSaved={onSaved} />);
    expect(screen.getByRole('dialog', { name: 'Editar préstamo' })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Concepto'), { target: { value: concepto } });
    fireEvent.change(screen.getByLabelText('Cuenta de origen'), { target: { value: 'interbank' } });
    fireEvent.change(screen.getByLabelText('Monto (S/)'), { target: { value: '120.50' } });
    fireEvent.change(screen.getByLabelText('Fecha'), { target: { value: '2026-12-06' } });
    if (keepLoan) fireEvent.change(screen.getByLabelText('A quién le prestaste'), { target: { value: 'Ana' } });
    else expect(screen.queryByLabelText('A quién le prestaste')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Actualizar' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    const [url, options] = global.fetch.mock.calls.find(([, request]) => request?.method === 'PATCH');
    const body = JSON.parse(options.body);
    expect(url).toMatch(/\/gastos\/12$/);
    expect(body).toMatchObject({ concepto, tarjeta: 'interbank', monto: 120.5, fecha: '2026-12-06' });
    if (keepLoan) expect(body.prestamoPersona).toBe('Ana');
    else expect(body).not.toHaveProperty('prestamoPersona');
  } finally {
    global.fetch = originalFetch;
    localStorage.removeItem('token');
  }
});

test('una inversión de débito no se convierte en Bolsa al editarla', () => {
  render(<ModalEditarGasto gasto={{ id: 5, concepto: 'inversion', metodoPago: 'debito', moneda: 'PEN', monto: 1800, fecha: '2026-12-20', tarjeta: 'bcp' }}
    onClose={jest.fn()} onSaved={jest.fn()} />);
  expect(screen.getByRole('option', { name: 'Inversión (compra de equipos)' }).selected).toBe(true);
});
