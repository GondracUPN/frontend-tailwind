import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import Ganancias from './Ganancias';
import api from '../api';
import { formatDisplayMoney } from '../components/ui/VisualUI';

jest.mock('../api', () => ({ get: jest.fn(), patch: jest.fn() }));
jest.mock('../components/ModalVenta', () => () => null);

beforeEach(() => { localStorage.clear(); jest.clearAllMocks(); });

test('identifica PEN y USD y conserva los decimales al presentar importes', () => {
  expect(formatDisplayMoney(254201.5)).toBe('S/ 254,201.50');
  expect(formatDisplayMoney('12450.75', 'USD')).toBe('US$ 12,450.75');
  expect(formatDisplayMoney(-25)).toBe('S/ -25.00');
});

test('muestra carga sin presentar ceros financieros como resultado definitivo', async () => {
  let complete;
  api.get.mockImplementation(() => new Promise(resolve => { complete = resolve; }));
  render(<Ganancias setVista={jest.fn()} />);
  expect(screen.getByRole('status')).toHaveTextContent('Cargando ventas');
  expect(screen.getByText('Ventas totales')).not.toBeVisible();
  complete([]);
  await waitFor(() => expect(screen.queryByRole('status')).not.toBeInTheDocument());
  expect(screen.getByLabelText('Mes (global)')).toBeVisible();
});

test('conserva filtros independientes por vendedor y evita escrituras al filtrar', async () => {
  api.get.mockResolvedValue([]);
  render(<Ganancias setVista={jest.fn()} />);
  await waitFor(() => expect(screen.queryByRole('status')).not.toBeInTheDocument());
  const months = screen.getAllByLabelText('Mes', { exact: true });
  fireEvent.change(months[0], { target: { value: '1' } });
  expect(months[0]).toHaveValue('1');
  expect(months[1]).toHaveValue('');
  expect(screen.getByLabelText('Mes (global)')).toHaveValue('');
  expect(api.get.mock.calls.filter(([path]) => path.startsWith('/ventas'))).toHaveLength(1);
  const year = new Date().getFullYear();
  expect(api.get).toHaveBeenCalledWith(`/ventas?from=${year}-01-01&to=${year}-12-31`);
});

test('diferencia un error de consulta de un resultado de cero ventas', async () => {
  const log = jest.spyOn(console, 'error').mockImplementation(() => {});
  api.get.mockRejectedValue(new Error('Sin conexión'));
  render(<Ganancias setVista={jest.fn()} />);
  expect(await screen.findByRole('alert')).toHaveTextContent('No se pudieron cargar las ventas');
  expect(screen.getByText('Ventas totales')).not.toBeVisible();
  log.mockRestore();
});

test('integra accesorios y costo vendido en la tabla, por tipo y por vendedor', async () => {
  const year = new Date().getFullYear();
  const make = (id, vendedor, cantidad, costoVendido, precioVenta) => ({ id, vendedor, cantidad, costoVendido, precioVenta, ganancia: precioVenta - costoVendido, fechaVenta: year + '-01-12', producto: { id, tipo: 'accesorios', stockInicial: 100, valor: { costoTotal: 10000 }, detalle: { modelo: 'AirTag' } } });
  api.get.mockResolvedValue([make(1, 'Gonzalo', 1, 100, 150), make(2, 'ambos', 4, 400, 600)]);
  render(<Ganancias setVista={jest.fn()} />);
  await screen.findByText('Accesorios (5)');
  // Una sola fila para todos los accesorios, sin una fila por modelo.
  expect(screen.queryByRole('row', { name: /^AirTag/ })).not.toBeInTheDocument();
  const row = screen.getByRole('row', { name: /Accesorios \(5\)/ });
  expect(row).toHaveTextContent('S/ 300.00'); expect(row).toHaveTextContent('S/ 450.00'); expect(row).toHaveTextContent('S/ 150.00'); expect(row).toHaveTextContent('50.00%');
  expect(row).not.toHaveTextContent('10,000');
  const open = within(row).getByRole('button', { name: 'Ver ventas' });
  open.focus();
  fireEvent.click(open);
  const panel = screen.getByRole('region', { name: 'Ventas de accesorios de Gonzalo' });
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(panel.closest('tr').previousElementSibling).toBe(row);
  expect(panel.closest('td')).toHaveAttribute('colspan', '8');
  expect(open).toHaveAttribute('aria-expanded', 'true');
  expect(within(panel).getByText('AirTag')).toBeInTheDocument();
  expect(within(panel).getByText(/^ACC-1 · /)).toBeVisible();
  expect(within(row).queryByText('AirTag')).not.toBeInTheDocument();
  expect(within(panel).getAllByRole('button', { name: 'Editar' })).toHaveLength(2);
  expect(api.get.mock.calls.filter(([path]) => path.startsWith('/ventas'))).toHaveLength(1);
  fireEvent.click(within(row).getByRole('button', { name: 'Ocultar ventas' }));
  expect(screen.queryByRole('region', { name: 'Ventas de accesorios de Gonzalo' })).not.toBeInTheDocument();
  expect(open).toHaveAttribute('aria-expanded', 'false');
  expect(open).toHaveFocus();
  fireEvent.change(screen.getAllByLabelText('Mes', { exact: true })[0], { target: { value: '2' } });
  expect(screen.queryByText('Accesorios (5)')).not.toBeInTheDocument();
});

test('muestra el margen del accesorio incluido y conserva el total de una venta compartida', async () => {
  const year = new Date().getFullYear();
  api.get.mockResolvedValue([{
    id: 1, productoId: 10, vendedor: 'ambos', fechaVenta: year + '-02-12',
    precioVenta: 1650, ganancia: 550, tipoCambio: 4,
    tipoCambioGonzalo: 3.8, tipoCambioRenato: 4.2,
    producto: { id: 10, tipo: 'macbook', detalle: { modelo: 'MacBook Air' }, valor: { valorProducto: 250, valorDec: 200, costoTotal: 1000 } },
    distribucionStock: [{ productoId: 10, costoUnitario: 1000 }, { productoId: 20, nombre: 'Cable USB-C', costoUnitario: 100 }],
    desgloseAccesorios: [
      { productoId: 10, cantidad: 1, ingreso: 1500, costo: 1000, ganancia: 500 },
      { productoId: 20, codigoInventario: 9, nombre: 'Cable USB-C', cantidad: 1, ingreso: 150, costo: 100, ganancia: 50 },
    ],
  }]);
  render(<Ganancias setVista={jest.fn()} />);
  const [gonzalo, renato] = await screen.findAllByRole('region', { name: /Ventas del vendedor/ });
  const amounts = (row) => within(row).getAllByRole('cell').slice(1, 5).map((cell) => cell.textContent);
  const accessories = within(gonzalo).getByRole('row', { name: /Accesorios \(1\)/ });
  expect(amounts(accessories)).toEqual(['S/ 50.00', '—', 'S/ 75.00', 'S/ 25.00']);
  expect(amounts(within(gonzalo).getByRole('row', { name: /MacBook/i }))).toEqual(['S/ 475.00', '--', 'S/ 750.00', 'S/ 275.00']);
  expect(amounts(within(renato).getByRole('row', { name: /MacBook/i }))).toEqual(['S/ 525.00', '--', 'S/ 750.00', 'S/ 225.00']);
  expect(within(gonzalo).getByText('MS-10')).toBeVisible();
  expect(screen.getByText('S/ 1,650.00')).toBeVisible();
  expect(screen.getByText('S/ 550.00')).toBeVisible();
  fireEvent.click(within(accessories).getByRole('button', { name: 'Ver ventas' }));
  const panel = screen.getByRole('region', { name: 'Ventas de accesorios de Gonzalo' });
  expect(within(panel).getByText('Cable USB-C')).toBeVisible();
  expect(within(panel).getByText(/^ACC-9 · /)).toBeVisible();
  expect(within(panel).getByText(/Incluido con .*Ganancia S\/ 25.00/)).toBeVisible();
  expect(within(panel).queryByRole('button', { name: 'Editar' })).not.toBeInTheDocument();
  fireEvent.click(screen.getAllByRole('button', { name: 'Calcular Sunat' })[0]);
  const sunat = screen.getByRole('columnheader', { name: 'DEC ($)' }).closest('table');
  expect(within(sunat).getByText('MS-10')).toBeVisible();
  const sunatAccessories = within(sunat).getByRole('row', { name: /Accesorios \(1\)/ });
  expect(within(sunatAccessories).getAllByRole('cell').slice(4, 7).map((cell) => cell.textContent))
    .toEqual(['S/ 75.00', 'S/ 50.00', 'S/ 25.00']);
});

test('una venta compartida con el reparto editado muestra lo que gana cada uno', async () => {
  const year = new Date().getFullYear();
  const base = { vendedor: 'ambos', fechaVenta: year + '-02-12', tipoCambio: 4, tipoCambioGonzalo: 4, tipoCambioRenato: 4 };
  api.get.mockResolvedValue([
    { ...base, id: 1, productoId: 10, precioVenta: 1200, ganancia: 400, ajusteRepartoGonzalo: '100.00',
      producto: { id: 10, tipo: 'macbook', detalle: { modelo: 'MacBook Air' }, valor: { valorProducto: 200, valorDec: 200, costoTotal: 800 } } },
    { ...base, id: 2, productoId: 20, precioVenta: 100, ganancia: 60, costoVendido: 40, ajusteRepartoGonzalo: '-10.00',
      producto: { id: 20, tipo: 'accesorios', detalle: { descripcionOtro: 'Cable' }, valor: {} } },
  ]);
  render(<Ganancias setVista={jest.fn()} />);
  const [gonzalo, renato] = await screen.findAllByRole('region', { name: /Ventas del vendedor/ });
  const amounts = (region, name) => within(within(region).getByRole('row', { name })).getAllByRole('cell').slice(1, 5).map((cell) => cell.textContent);
  expect(amounts(gonzalo, /MacBook/i)).toEqual(['S/ 400.00', '--', 'S/ 700.00', 'S/ 300.00']);
  expect(amounts(renato, /MacBook/i)).toEqual(['S/ 400.00', '--', 'S/ 500.00', 'S/ 100.00']);
  expect(amounts(gonzalo, /Accesorios/)).toEqual(['S/ 20.00', '—', 'S/ 40.00', 'S/ 20.00']);
  expect(amounts(renato, /Accesorios/)).toEqual(['S/ 20.00', '—', 'S/ 60.00', 'S/ 40.00']);
  expect(within(gonzalo).getByText('Compartido · reparto editado')).toBeVisible();
  expect(screen.getByText('S/ 320.00')).toBeVisible();
  expect(screen.getByText('S/ 140.00')).toBeVisible();
  expect(screen.getByText('S/ 460.00')).toBeVisible();
});

test('muestra la entrega cobrada aparte, sin sumarla a ingresos ni ganancia', async () => {
  const year = new Date().getFullYear();
  api.get.mockResolvedValue([{ id: 1, vendedor: 'Gonzalo', precioVenta: 2000, ganancia: 500, entregaCobrada: '40.00', fechaVenta: year + '-01-12', producto: { id: 1, tipo: 'macbook', valor: { costoTotal: 1500 }, detalle: {} } }]);
  render(<Ganancias setVista={jest.fn()} />);
  expect(await screen.findByText('+ Entrega S/ 40.00')).toBeInTheDocument();
  expect(screen.getByText('Entregas cobradas (aparte)').parentElement).toHaveTextContent('S/ 40.00');
  expect(screen.getAllByText('Ingresos por ventas')[0].parentElement).toHaveTextContent('S/ 2,000.00');
  expect(screen.getAllByText('Ganancia comercial')[0].parentElement).toHaveTextContent('S/ 500.00');
});

test('compara lo cobrado con el costo real y suma el delivery de las compras', async () => {
  const year = new Date().getFullYear();
  const venta = (id, extra) => ({ id, vendedor: 'Gonzalo', precioVenta: 2000, ganancia: 500, fechaVenta: year + '-01-12', producto: { id, tipo: 'macbook', valor: { costoTotal: 1500 }, detalle: {} }, ...extra });
  api.get.mockImplementation((path) => Promise.resolve(path.startsWith('/productos/delivery/resumen') ? { total: 30 } : [
    venta(1, { entregaCobrada: '20.00', entregaMedio: 'taxi', entregaCosto: '25.00' }), venta(2, { entregaCobrada: '10.00' }),
  ]));
  api.patch.mockResolvedValue({});
  render(<Ganancias setVista={jest.fn()} />);
  expect(await screen.findByText('Diferencia S/ -5.00')).toBeInTheDocument();
  expect(screen.getByText('Falta el costo real')).toBeInTheDocument();
  const delivery = screen.getByRole('region', { name: 'Delivery' });
  await waitFor(() => expect(within(delivery).getByText('Gasto total en delivery').parentElement).toHaveTextContent('S/ 55.00'));
  expect(within(delivery).getByText('Cobrado menos gastado').parentElement).toHaveTextContent('S/ 5.00');

  fireEvent.click(screen.getAllByRole('button', { name: 'Delivery' })[1]);
  fireEvent.change(screen.getByLabelText('Medio de la entrega'), { target: { value: 'metropolitano' } });
  fireEvent.click(screen.getByRole('button', { name: 'Guardar delivery' }));
  await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/ventas/2/delivery', { medio: 'metropolitano' }));
});
