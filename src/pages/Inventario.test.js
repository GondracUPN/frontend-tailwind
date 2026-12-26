import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import api from '../api';
import Inventario, { groupInventoryEntries } from './Inventario';

jest.mock('../api', () => ({
  __esModule: true,
  default: {
    get: jest.fn(),
    patch: jest.fn(),
    post: jest.fn(),
    put: jest.fn(),
    del: jest.fn(),
  },
}));

const entry = {
  producto: {
    id: 42,
    tipo: 'iphone',
    estado: 'usado',
    accesorios: ['Caja'],
    detalle: { numero: '15', modelo: 'Pro', almacenamiento: '256 GB' },
    tracking: [{ id: 1, estado: 'recogido', fechaRecogido: '2026-06-20' }],
  },
  ficha: null,
};

beforeEach(() => {
  jest.clearAllMocks();
  api.get.mockResolvedValue([entry]);
});

test('agrega un Apple Pencil a otro tipo de equipo y lo retira desde la misma ficha', async () => {
  const pencil = { producto: { id: 815, tipo: 'accesorios', stockActual: 1, stockInicial: 1, detalle: { modelo: 'Apple Pencil Pro' } } };
  api.get.mockResolvedValue([entry, pencil]);
  api.put.mockResolvedValueOnce({ revision: 1, accesorios: [{ productoId: 815, nombre: 'Apple Pencil Pro' }] })
    .mockResolvedValueOnce({ revision: 2, accesorios: [] });
  render(<Inventario setVista={jest.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Completar ficha' }));
  const editor = within(screen.getByRole('dialog', { name: 'Completar ficha de inventario' }));
  fireEvent.click(editor.getByRole('button', { name: 'Agregar accesorio del stock' }));
  fireEvent.change(editor.getByRole('textbox', { name: 'Buscar accesorio del stock' }), { target: { value: 'pencil' } });
  fireEvent.click(editor.getByRole('button', { name: /Apple Pencil Pro/ }));
  const quitar = await editor.findByRole('button', { name: 'Quitar Apple Pencil Pro del equipo' });
  expect(api.put).toHaveBeenNthCalledWith(1, '/inventario/42/accesorios-stock', { productoIds: [815], revision: 0 });
  await waitFor(() => expect(quitar).toBeEnabled());
  fireEvent.click(quitar);
  await waitFor(() => expect(quitar).not.toBeInTheDocument());
  expect(api.put).toHaveBeenNthCalledWith(2, '/inventario/42/accesorios-stock', { productoIds: [], revision: 1 });
});

test('encuentra ACC-435 y permite ordenar accesorios por fecha reciente o código ACC', async () => {
  const accesorio = (id, referenciaId, llegada, alta, empaqueAccesorio) => ({
    producto: { id, codigoInventario: id, referenciaId, empaqueAccesorio, tipo: 'accesorios', stockActual: 1,
      detalle: { modelo: `Accesorio ${id}` }, tracking: llegada ? [{ fechaRecogido: llegada }] : [] },
    ficha: { createdAt: alta },
  });
  api.get.mockResolvedValue([
    entry,
    accesorio(435, null, '2026-09-02', '2026-11-02'),
    accesorio(900, 1, '2026-06-01', '2026-06-01', 'con_caja'),
    accesorio(101, 2, null, '2026-10-01', 'sin_caja'),
  ]);
  render(<Inventario setVista={jest.fn()} />);
  await screen.findByText('MS-42');
  fireEvent.change(screen.getByPlaceholderText('Buscar producto, color, serial o IMEI'), { target: { value: 'acc-435' } });
  expect(screen.getByText('ACC-435')).toBeVisible();
  expect(screen.queryByText('ACC-101')).not.toBeInTheDocument();
  fireEvent.change(screen.getByPlaceholderText('Buscar accesorio por nombre, código ACC o comprador'), { target: { value: '' } });
  const codigos = () => screen.getAllByText(/^ACC-/).map((element) => element.textContent);
  expect(codigos()).toEqual(['ACC-101', 'ACC-435', 'ACC-900']);
  const orden = screen.getByLabelText('Ordenar inventario');
  expect(within(orden).getAllByRole('option').map((item) => item.textContent)).toEqual([
    'Más recientes', 'Código ACC: menor a mayor', 'Código ACC: mayor a menor',
  ]);
  fireEvent.change(orden, { target: { value: 'codeDesc' } });
  expect(codigos()).toEqual(['ACC-900', 'ACC-435', 'ACC-101']);
  const empaque = screen.getByLabelText('Empaque');
  fireEvent.change(empaque, { target: { value: 'con_caja' } });
  expect(codigos()).toEqual(['ACC-900']);
  fireEvent.change(empaque, { target: { value: 'sin_caja' } });
  expect(codigos()).toEqual(['ACC-101']);
  fireEvent.change(empaque, { target: { value: 'sin_indicar' } });
  expect(codigos()).toEqual(['ACC-435']);
});

test('el selector muestra más de veinte accesorios disponibles, incluidos los que no tienen referencia', async () => {
  const disponibles = Array.from({ length: 21 }, (_, i) => ({
    producto: { id: i + 435, tipo: 'accesorios', stockActual: 1, detalle: { modelo: `Cable ${i + 435}` } },
  }));
  api.get.mockResolvedValue([entry, ...disponibles]);
  render(<Inventario setVista={jest.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Completar ficha' }));
  const editor = within(screen.getByRole('dialog', { name: 'Completar ficha de inventario' }));
  fireEvent.click(editor.getByRole('button', { name: 'Agregar accesorio del stock' }));
  expect(editor.getAllByRole('button', { name: /^Cable \d/ })).toHaveLength(21);
  fireEvent.change(editor.getByRole('textbox', { name: 'Buscar accesorio del stock' }), { target: { value: 'acc 435' } });
  expect(editor.getByRole('button', { name: /Cable 435/ })).toBeVisible();
  expect(editor.queryByRole('button', { name: /Cable 436/ })).not.toBeInTheDocument();
});

test('fusiona al confirmar y permite separar los lotes desde Editar stock', async () => {
  localStorage.setItem('token', 'test');
  localStorage.setItem('user', JSON.stringify({ role: 'admin' }));
  const lote = (id, empaqueAccesorio, stockInicial, costoTotal) => ({
    producto: { id, tipo: 'accesorios', vendedor: 'Gonzalo', estado: 'nuevo', empaqueAccesorio, stockInicial,
      stockActual: stockInicial, detalle: { modelo: 'Cable USB-C' }, valor: { costoTotal } }, ficha: null,
  });
  let rows = [lote(433, 'sin_caja', 2, 20), lote(435, 'sin_caja', 3, 60), lote(436, 'con_caja', 1, 5)];
  api.get.mockImplementation(async (path) => path === '/inventario' ? rows : []);
  api.post.mockImplementation(async (path) => {
    if (path === '/accesorios/fusionar') rows = rows.map((row) => row.producto.id === 436 ? row : ({
      ...row, producto: { ...row.producto, fusionAccesorioId: 433 },
    }));
    return { fusionAccesorioId: 433 };
  });
  api.del.mockImplementation(async () => {
    rows = rows.map((row) => ({ ...row, producto: { ...row.producto, fusionAccesorioId: null } }));
    return { ok: true };
  });
  const confirm = jest.spyOn(window, 'confirm').mockReturnValue(true);
  try {
    render(<Inventario setVista={jest.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Accesorios' }));
    const origen = (await screen.findByText('ACC-433')).closest('article');
    expect(screen.getAllByRole('button', { name: 'Fusionar con otro lote' })).toHaveLength(3);
    fireEvent.click(within(origen).getByRole('button', { name: 'Fusionar con otro lote' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Fusionar lotes de accesorios' }));
    expect(dialog.getAllByRole('checkbox')).toHaveLength(1);
    fireEvent.click(dialog.getByRole('checkbox', { name: /ACC-435/ }));
    expect(dialog.getAllByText('S/ 16.00')).toHaveLength(2);
    expect(dialog.getByText('S/ 80.00')).toBeVisible();
    expect(api.post).not.toHaveBeenCalled();
    fireEvent.click(dialog.getByRole('button', { name: 'Confirmar fusión' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Fusionar lotes de accesorios' })).not.toBeInTheDocument());
    expect(api.post).toHaveBeenCalledWith('/accesorios/fusionar', { productoIds: [433, 435] });
    expect(screen.getByText('Costo promedio')).toBeVisible();
    const fusionado = screen.getByText('Costo promedio').closest('article');
    expect(within(fusionado).queryByRole('button', { name: 'Fusionar con otro lote' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Desfusionar lotes' })).not.toBeInTheDocument();
    fireEvent.click(within(fusionado).getByRole('button', { name: 'Editar stock' }));
    const editor = within(screen.getByRole('dialog', { name: 'Completar ficha de inventario' }));
    fireEvent.click(editor.getByRole('button', { name: 'Desfusionar lotes' }));
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'Fusionar con otro lote' })).toHaveLength(3));
    expect(api.del).toHaveBeenCalledWith('/accesorios/fusiones/433');
  } finally {
    confirm.mockRestore();
    localStorage.removeItem('token');
    localStorage.removeItem('user');
  }
});

test('muestra en el historial la ganancia de un accesorio incluido aunque ya no tenga stock', async () => {
  const cubo = { producto: { id: 815, tipo: 'accesorios', stockActual: 0, stockInicial: 1, detalle: { modelo: 'Cubo USB-C' } } };
  api.get.mockImplementation(async (path) => path === '/ventas/accesorio-resumen?productoId=815'
    ? { unidadesVendidas: 1, unidadesDisponibles: 0, ventaBruta: 19.8, gananciaNeta: 9.8,
      ventas: [{ id: 296, equipoId: 42, cantidad: 1, fechaVenta: '2026-11-26', precioUnitario: 19.8, ventaBruta: 19.8, costo: 10, gananciaNeta: 9.8 }] }
    : [cubo]);
  render(<Inventario setVista={jest.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Accesorios' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Editar stock' }));
  fireEvent.click(screen.getByRole('button', { name: 'Ver historial de ventas' }));
  const venta = await screen.findByText('Incluido en equipo MS-42');
  expect(venta.parentElement).toHaveTextContent(/Ganancia\s*S\/ 9\.80/);
});

test('al buscar una serie o IMEI de un producto vendido lo muestra como vendido', async () => {
  const vendido = {
    producto: { id: 455, tipo: 'ipad', detalle: { gama: 'Pro', procesador: 'M2' }, tracking: [] },
    ficha: { serial: 'DMPXK123ABCD', imei: '356789012345678', color: 'Gris' },
    venta: { id: 413, fechaVenta: '2026-11-08', vendedor: 'Gonzalo (Jorge)' },
  };
  api.get.mockImplementation(async (path) => (String(path).startsWith('/inventario/buscar') ? [vendido] : [entry]));
  render(<Inventario setVista={jest.fn()} />);
  await screen.findAllByText(/iPhone 15 Pro/);
  fireEvent.change(screen.getByPlaceholderText('Buscar producto, color, serial o IMEI'), { target: { value: 'dmpx k123' } });
  const seccion = await screen.findByRole('region', { name: 'Productos vendidos o fuera de inventario' });
  expect(api.get).toHaveBeenCalledWith('/inventario/buscar?q=dmpxk123');
  expect(within(seccion).getByText(/MS-455/)).toBeInTheDocument();
  expect(within(seccion).getByText('Vendido 2026-11-08 · Gonzalo (Jorge)')).toBeInTheDocument();
  expect(screen.queryByText('No hay productos que coincidan con este filtro.')).not.toBeInTheDocument();
});

test('fusiona en Inventario los lotes con el mismo código y la misma foto y suma el stock', () => {
  const grouped = groupInventoryEntries([
    {
      producto: { id: 421, codigoInventario: 421, tipo: 'accesorios', stockInicial: 5, stockActual: 5, detalle: { modelo: 'Apple Pencil Pro' } },
      ficha: { enAlmacen: true, fotoUrl: '/pencil.jpg' },
    },
    {
      producto: { id: 430, codigoInventario: 421, tipo: 'accesorios', stockInicial: 20, stockActual: 18, detalle: { modelo: 'Apple Pencil Pro' } },
      ficha: { enAlmacen: true, fotoUrl: '/pencil.jpg', fotosTomadas: true },
    },
  ]);

  expect(grouped).toHaveLength(1);
  expect(grouped[0]).toMatchObject({
    producto: {
      id: 430,
      codigoInventario: 421,
      stockInicial: 25,
      stockActual: 23,
      __inventoryGroup: true,
      __lotIds: [421, 430],
    },
    ficha: { fotoUrl: '/pencil.jpg', enAlmacen: true, fotosTomadas: true },
  });
});

test.each([['/471.jpg', '/472.jpg'], [null, null], ['/471.jpg', null]])('separa los lotes 471 y 472 con código y título iguales pero fotos %s y %s', (a, b) => {
  const make = (id, fotoUrl) => ({ producto: { id, codigoInventario: 471, tipo: 'accesorios', soloInventario: true,
    vendedor: 'Gonzalo', stockInicial: 1, stockActual: 1, detalle: { modelo: 'Mismo título' } }, ficha: { fotoUrl } });
  const result = groupInventoryEntries([make(471, a), make(472, b)]);
  expect(result).toHaveLength(2);
  expect(result.map((row) => row.producto.__lotIds)).toEqual([[471], [472]]);
  expect(result.every((row) => row.producto.stockActual === 1 && !row.producto.__inventoryGroup)).toBe(true);
});

test('el editor no ofrece el lote 472 al editar el 471 si las fotos son distintas', async () => {
  api.get.mockResolvedValue([471, 472].map((id) => ({ producto: { id, codigoInventario: 471,
    tipo: 'accesorios', soloInventario: true, estado: 'nuevo', vendedor: 'Gonzalo', stockInicial: 1, stockActual: 1,
    detalle: { modelo: 'Mismo título' }, valor: { valorProducto: 10, monedaCompra: 'PEN', costoEnvio: 0 } },
    ficha: { enAlmacen: true, fotoUrl: `/${id}.jpg` } })));
  render(<Inventario setVista={jest.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Accesorios' }));
  const buttons = await screen.findAllByRole('button', { name: 'Editar stock' });
  expect(buttons).toHaveLength(2);
  // El orden inicial muestra primero el lote más reciente (472).
  fireEvent.click(buttons[1]);
  const select = screen.getByRole('combobox', { name: 'Lote que se edita' });
  expect(within(select).getAllByRole('option')).toHaveLength(1);
  expect(select).toHaveValue('471');
  expect(within(select).queryByRole('option', { name: /Lote 472/ })).not.toBeInTheDocument();
});

test.each([['PEN', 'S/ 12.00'], ['USD', 'S/ 39.00']])('accesorio simple %s muestra venta y costo por unidad con envío, sin usar totales legados', async (monedaCompra, expected) => {
  api.get.mockResolvedValue([{ producto: { id: 710, tipo: 'accesorios', soloInventario: true,
    stockInicial: 2, stockActual: 1, detalle: { modelo: 'Cable simple' },
    valor: { valorProducto: 20, monedaCompra, costoEnvio: 4, costoTotalProrrateado: 999 } },
    ficha: { enAlmacen: true, primerPrecioSoles: 50, ultimoPrecioSoles: 45 } }]);
  render(<Inventario setVista={jest.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Accesorios' }));
  const prices = await screen.findByLabelText('Precios del producto');
  expect(prices).toHaveTextContent('Venta');
  expect(prices).toHaveTextContent('S/ 50.00');
  expect(prices).toHaveTextContent('Costo unitario');
  expect(prices).toHaveTextContent(expected);
  expect(prices).not.toHaveTextContent('S/ 45.00');
});

test('editar una ficha agrupada selecciona un lote y conserva su costo unitario y cantidad propios', async () => {
  const make = (id, count, total) => ({ producto: { id, codigoInventario: 701, tipo: 'accesorios', estado: 'nuevo', vendedor: 'Gonzalo',
    stockInicial: count, stockActual: count, detalle: { modelo: 'Cable' },
    valor: { valorProducto: total, monedaCompra: 'PEN', costoEnvio: 0, fechaCompra: '2026-10-20' } }, ficha: { enAlmacen: true, fotoUrl: '/cable.jpg' } });
  api.get.mockResolvedValue([make(701, 2, 20), make(702, 3, 45)]);
  api.patch.mockResolvedValue({ enAlmacen: true });
  render(<Inventario setVista={jest.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Accesorios' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Editar stock' }));
  expect(screen.getByLabelText('Lote que se edita')).toHaveValue('702');
  expect(screen.getByLabelText('Cantidad comprada')).toHaveValue(3);
  expect(screen.getByLabelText('Costo por unidad')).toHaveValue(15);
  expect(screen.getByLabelText('Costo total del lote')).toHaveValue('45.00');
  fireEvent.change(screen.getByLabelText('Lote que se edita'), { target: { value: '701' } });
  expect(screen.getByLabelText('Cantidad comprada')).toHaveValue(2);
  expect(screen.getByLabelText('Costo por unidad')).toHaveValue(10);
  expect(screen.getByLabelText('Costo total del lote')).toHaveValue('20.00');
  expect(screen.getByLabelText('Costo total del lote')).toHaveAttribute('readonly');
  fireEvent.change(screen.getByLabelText('Costo por unidad'), { target: { value: '12' } });
  fireEvent.click(screen.getByRole('button', { name: 'Guardar ficha' }));
  await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/productos/701', expect.objectContaining({ valor: expect.objectContaining({ valorProducto: 24 }) })));
  expect(api.patch).not.toHaveBeenCalledWith('/productos/702', expect.anything());
});

test.each(['PEN', 'USD'])('alta simple %s permite ingresar total del lote y recalcula costo por cantidad', async (monedaCompra) => {
  api.get.mockResolvedValue([]);
  api.post.mockResolvedValue({ id: 703 });
  api.patch.mockResolvedValue({ enAlmacen: true });
  render(<Inventario setVista={jest.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Accesorios' }));
  fireEvent.click(screen.getByRole('button', { name: 'Agregar accesorio simple' }));
  const dialog = screen.getByRole('dialog', { name: 'Agregar accesorio simple' });
  fireEvent.change(within(dialog).getByLabelText('Nombre / título del accesorio *'), { target: { value: 'Cable simple' } });
  fireEvent.change(within(dialog).getByLabelText('Comprado por *'), { target: { value: 'Gonzalo' } });
  fireEvent.change(within(dialog).getByLabelText('Moneda de compra'), { target: { value: monedaCompra } });
  fireEvent.change(within(dialog).getByLabelText('Costo total del lote'), { target: { value: '100' } });
  fireEvent.change(within(dialog).getByLabelText('Cantidad *'), { target: { value: '3' } });
  expect(within(dialog).getByLabelText('Precio de compra por unidad').value).toBe(String(100 / 3));
  expect(within(dialog).getByLabelText('Costo total del lote')).toHaveValue(100);
  fireEvent.change(within(dialog).getByLabelText('Cantidad *'), { target: { value: '4' } });
  expect(within(dialog).getByLabelText('Precio de compra por unidad')).toHaveValue(25);
  fireEvent.change(within(dialog).getByLabelText('Precio de compra por unidad'), { target: { value: '30' } });
  expect(within(dialog).getByLabelText('Costo total del lote')).toHaveValue(120);
  fireEvent.click(within(dialog).getByRole('button', { name: 'Agregar accesorio' }));
  await waitFor(() => expect(api.post).toHaveBeenCalledWith('/productos', expect.objectContaining({ cantidad: 4,
    valor: expect.objectContaining({ valorProducto: 120, monedaCompra }) })));
});

test('editar total del lote simple conserva el importe exacto al dividir entre tres unidades', async () => {
  api.get.mockResolvedValue([{ producto: { id: 710, tipo: 'accesorios', soloInventario: true,
    stockInicial: 2, stockActual: 1, detalle: { modelo: 'Cable' },
    valor: { valorProducto: 20, monedaCompra: 'PEN', costoEnvio: 4 } }, ficha: { enAlmacen: true } }]);
  api.patch.mockResolvedValue({ enAlmacen: true });
  render(<Inventario setVista={jest.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Accesorios' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Editar stock' }));
  expect(screen.getByLabelText('Costo total del lote')).not.toHaveAttribute('readonly');
  expect(screen.queryByLabelText('Precio mínimo (S/)')).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Costo total del lote'), { target: { value: '100' } });
  expect(screen.getByLabelText('Costo por unidad')).toHaveValue(50);
  fireEvent.change(screen.getByLabelText('Cantidad comprada'), { target: { value: '3' } });
  expect(screen.getByLabelText('Costo por unidad').value).toBe(String(100 / 3));
  expect(screen.getByLabelText('Costo total del lote')).toHaveValue(100);
  fireEvent.click(screen.getByRole('button', { name: 'Guardar ficha' }));
  await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/productos/710', expect.objectContaining({
    valor: expect.objectContaining({ valorProducto: 100, costoEnvio: 4 }) })));
  expect(api.patch).toHaveBeenCalledWith('/inventario/710', expect.objectContaining({ cantidadStock: 3 }));
  const savedFicha = api.patch.mock.calls.find(([path]) => path === '/inventario/710')[1];
  expect(savedFicha).not.toHaveProperty('ultimoPrecioSoles');
});

test('alta simple con título libre calcula unitario por cantidad y usa cambio USD fijo', async () => {
  api.get.mockResolvedValue([entry]); api.post.mockResolvedValue({ id: 703 }); api.patch.mockResolvedValue({ enAlmacen: true });
  render(<Inventario setVista={jest.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Accesorios' }));
  fireEvent.click(screen.getByRole('button', { name: 'Agregar accesorio simple' }));
  const dialog = screen.getByRole('dialog', { name: 'Agregar accesorio simple' });
  fireEvent.change(within(dialog).getByLabelText('Nombre / título del accesorio *'), { target: { value: 'Soporte plegable Temu' } });
  expect(within(dialog).getByLabelText('Nombre / título del accesorio *')).not.toHaveAttribute('list');
  expect(dialog.querySelector('datalist')).toBeNull();
  fireEvent.change(within(dialog).getByLabelText('Comprado por *'), { target: { value: 'Gonzalo' } });
  fireEvent.change(within(dialog).getByLabelText('Precio de compra por unidad'), { target: { value: '10' } });
  fireEvent.change(within(dialog).getByLabelText('Cantidad *'), { target: { value: '5' } });
  fireEvent.change(within(dialog).getByLabelText('Moneda de compra'), { target: { value: 'USD' } });
  expect(within(dialog).getByLabelText('Tipo de cambio de compra')).toHaveValue(3.7);
  expect(within(dialog).getByLabelText('Tipo de cambio de compra')).toHaveAttribute('readonly');
  expect(dialog).toHaveTextContent('Costo total del lote: USD 50.00');
  expect(dialog).toHaveTextContent('Compra en soles: S/ 185.00');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Agregar accesorio' }));
  await waitFor(() => expect(api.post).toHaveBeenCalledWith('/productos', expect.objectContaining({ tipo: 'accesorios', soloInventario: true, vendedor: 'Gonzalo', cantidad: 5,
    detalle: { modelo: 'Soporte plegable Temu', modelosCompatibles: [] }, valor: expect.objectContaining({ valorProducto: 50, monedaCompra: 'USD', tipoCambioCompra: 3.7, valorDec: 0, peso: 0 }) })));
  expect(api.post.mock.calls[0][1]).not.toHaveProperty('referenciaId');
  expect(api.get.mock.calls.some(([path]) => path.startsWith('/accesorios/'))).toBe(false);
});

test('separa todos los accesorios del inventario y los muestra tengan o no foto', async () => {
  api.get.mockResolvedValue([
    entry,
    { producto: { id: 501, codigoInventario: 501, tipo: 'accesorios', stockInicial: 3, stockActual: 0, detalle: { modelo: 'Cable USB-C' } }, ficha: null },
    { producto: { id: 502, codigoInventario: 502, tipo: 'accesorios', stockInicial: 4, stockActual: 2, detalle: { modelo: 'Cubo 20W' } }, ficha: { fotoUrl: '/cubo.jpg' } },
  ]);
  render(<Inventario setVista={jest.fn()} />);

  expect(await screen.findByText('MS-42')).toBeInTheDocument();
  expect(screen.queryByText('MS-501')).not.toBeInTheDocument();
  expect(screen.getByText('Total inventario').parentElement).toHaveTextContent('1');

  fireEvent.click(screen.getByRole('button', { name: 'Accesorios' }));
  expect(screen.getByText('ACC-501')).toBeInTheDocument();
  expect(screen.getByText('ACC-502')).toBeInTheDocument();
  expect(screen.getByText('Sin foto de inventario')).toBeInTheDocument();
  expect(screen.getAllByText('Accesorio')).toHaveLength(2);
});

test('Valor cambia a costo y ganancia del stock restante al seleccionar Accesorios', async () => {
  const lot = (id, stockInicial, stockActual, valor, ficha, fields = {}) => ({
    producto: { id, tipo: 'accesorios', stockInicial, stockActual, valor, detalle: { modelo: `Accesorio ${id}` }, ...fields },
    ficha,
  });
  api.get.mockResolvedValue([
    { ...entry, producto: { ...entry.producto, valor: { costoTotal: 1000 } } },
    lot(501, 4, 2, { costoTotal: 120 }, null, {
      referenciaId: 1,
      referencia: { precioMinimoSoles: '45.00', precioPublicadoSoles: '55.00' },
    }),
    lot(502, 5, 3, { monedaCompra: 'PEN', valorProducto: 50, costoEnvio: 10 }, { primerPrecioSoles: 22 }, { soloInventario: true }),
    lot(503, 1, 1, { costoTotal: 10 }, null),
    lot(504, 2, 0, { costoTotal: 80 }, { primerPrecioSoles: 100 }),
    lot(505, 2, 2, { costoTotal: 80 }, { primerPrecioSoles: 100 }, { archivadoAt: '2026-11-01' }),
  ]);

  render(<Inventario setVista={jest.fn()} />);
  await screen.findByText('MS-42');
  const costs = screen.getByLabelText('Costos de inventario');
  expect(costs).toHaveTextContent('S/ 1,000.00');
  expect(screen.getByText('Mínimo').parentElement).toHaveTextContent('S/ 1,200.00');
  expect(screen.getByText('Máximo').parentElement).toHaveTextContent('S/ 1,300.00');

  fireEvent.click(screen.getByRole('button', { name: 'Accesorios' }));
  expect(costs).toHaveTextContent('S/ 106.00');
  expect(screen.getByText('Ganancia mínima').parentElement).toHaveTextContent('S/ 60.00');
  expect(screen.getByText('Ganancia máxima').parentElement).toHaveTextContent('S/ 80.00');
  expect(screen.getByText('Unidades sin estimación de ganancia (1)')).toBeInTheDocument();
});

test('alta simple en soles con envío y compatibilidad libre, sin catálogo Apple ni campos de producto', async () => {
  api.get.mockResolvedValue([entry]); api.post.mockResolvedValue({ id: 503 }); api.patch.mockResolvedValue({ enAlmacen: true });
  render(<Inventario setVista={jest.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Accesorios' }));
  expect(screen.queryByText('Sin referencia')).toBeNull();
  expect(screen.queryByText('Ingresar accesorios')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Agregar accesorio simple' }));
  const dialog = screen.getByRole('dialog', { name: 'Agregar accesorio simple' });
  fireEvent.change(within(dialog).getByLabelText('Nombre / título del accesorio *'), { target: { value: 'Case marca libre' } });
  fireEvent.change(within(dialog).getByLabelText('Comprado por *'), { target: { value: 'Renato' } });
  fireEvent.change(within(dialog).getByLabelText('Precio de compra por unidad'), { target: { value: '15' } });
  fireEvent.change(within(dialog).getByLabelText('Cantidad *'), { target: { value: '2' } });
  fireEvent.change(within(dialog).getByLabelText('Familia compatible'), { target: { value: 'otro' } });
  fireEvent.change(within(dialog).getByLabelText('Modelos personalizados'), { target: { value: 'Galaxy S25, Pixel 10' } });
  fireEvent.click(within(dialog).getByLabelText('Hubo costo de envío'));
  fireEvent.change(within(dialog).getByLabelText('Costo de envío (S/)'), { target: { value: '8' } });
  fireEvent.change(within(dialog).getByLabelText(/Precio de venta \(opcional\)/), { target: { value: '35' } });
  expect(within(dialog).queryByLabelText('Tipo de cambio de compra')).toBeNull();
  expect(within(dialog).queryByText(/Casillero|DEC|Tracking/)).toBeNull();
  fireEvent.click(within(dialog).getByRole('button', { name: 'Agregar accesorio' }));
  await waitFor(() => expect(api.post).toHaveBeenCalledWith('/productos', expect.objectContaining({ soloInventario: true, vendedor: 'Renato', cantidad: 2,
    detalle: { modelo: 'Case marca libre', modelosCompatibles: ['Galaxy S25', 'Pixel 10'] }, valor: expect.objectContaining({ valorProducto: 30, monedaCompra: 'PEN', costoEnvio: 8 }) })));
  expect(api.post.mock.calls[0][1].valor).not.toHaveProperty('tipoCambioCompra');
  expect(api.patch).toHaveBeenCalledWith('/inventario/503', { enAlmacen: true, fotosTomadas: false, primerPrecioSoles: 35 });
});

test('alta simple: nuevo va con caja, usado permite elegir empaque y la mica oculta estado y empaque', async () => {
  api.get.mockResolvedValue([entry]); api.post.mockResolvedValue({ id: 505 }); api.patch.mockResolvedValue({ enAlmacen: true });
  render(<Inventario setVista={jest.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Accesorios' }));
  fireEvent.click(screen.getByRole('button', { name: 'Agregar accesorio simple' }));
  const dialog = within(screen.getByRole('dialog', { name: 'Agregar accesorio simple' }));
  expect(dialog.getByLabelText('Estado del accesorio')).toHaveValue('nuevo');
  expect(dialog.getByLabelText(/^Empaque/)).toBeDisabled();
  fireEvent.change(dialog.getByLabelText('Estado del accesorio'), { target: { value: 'usado' } });
  expect(dialog.getByLabelText(/^Empaque/)).toBeEnabled();
  fireEvent.click(dialog.getByLabelText(/Es mica/));
  expect(dialog.queryByLabelText('Estado del accesorio')).toBeNull();
  expect(dialog.queryByLabelText(/^Empaque/)).toBeNull();
  fireEvent.change(dialog.getByLabelText('Nombre / título del accesorio *'), { target: { value: 'Mica templada' } });
  fireEvent.change(dialog.getByLabelText('Comprado por *'), { target: { value: 'Gonzalo' } });
  fireEvent.change(dialog.getByLabelText('Precio de compra por unidad'), { target: { value: '3' } });
  fireEvent.change(dialog.getByLabelText('Familia compatible'), { target: { value: 'otro' } });
  fireEvent.change(dialog.getByLabelText('Modelos personalizados'), { target: { value: 'iPhone 15' } });
  fireEvent.change(dialog.getByLabelText(/Precio de venta \*/), { target: { value: '20' } });
  fireEvent.click(dialog.getByRole('button', { name: 'Agregar accesorio' }));
  await waitFor(() => expect(api.post).toHaveBeenCalledWith('/productos', expect.objectContaining({ estado: 'nuevo',
    detalle: { modelo: 'Mica templada', modelosCompatibles: ['iPhone 15'], gama: 'Mica' } })));
  expect(api.post.mock.calls[0][1]).not.toHaveProperty('empaqueAccesorio');
});

test('agrega un accesorio con dos tamaños compatibles de la misma familia', async () => {
  api.get.mockImplementation(async (path) => path === '/apple-catalog/accessory-compatibility' ? [
    { id: 'ipad-pro-m4:11', family: 'ipad', range: 'Pro', label: 'iPad Pro 11″ (M4)', screen: '11″', chip: 'M4', year: 2024 },
    { id: 'ipad-pro-m4:13', family: 'ipad', range: 'Pro', label: 'iPad Pro 13″ (M4)', screen: '13″', chip: 'M4', year: 2024 },
    { id: 'ipad-air-m2:11', family: 'ipad', range: 'Air', label: 'iPad Air 11″ (M2)', screen: '11″', chip: 'M2', year: 2024 },
    { id: 'iphone-13-mini', family: 'iphone', range: 'Mini', label: 'iPhone 13 mini', screen: '5.4″', chip: 'A15', year: 2021 },
  ] : [entry]);
  api.post.mockResolvedValue({ id: 504 });
  api.patch.mockResolvedValue({ enAlmacen: true });
  render(<Inventario setVista={jest.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Accesorios' }));
  fireEvent.click(screen.getByRole('button', { name: 'Agregar accesorio simple' }));
  const dialog = within(screen.getByRole('dialog', { name: 'Agregar accesorio simple' }));
  fireEvent.change(dialog.getByLabelText('Nombre / título del accesorio *'), { target: { value: 'Apple Pencil Pro' } });
  fireEvent.change(dialog.getByLabelText('Comprado por *'), { target: { value: 'Gonzalo' } });
  fireEvent.change(dialog.getByLabelText('Precio de compra por unidad'), { target: { value: '15' } });
  fireEvent.change(dialog.getByLabelText('Cantidad *'), { target: { value: '2' } });
  const family = dialog.getByLabelText('Familia compatible');
  expect(dialog.queryByLabelText('Gama')).not.toBeInTheDocument();
  fireEvent.change(family, { target: { value: 'ipad' } });
  const range = await dialog.findByLabelText('Gama');
  expect(dialog.queryByRole('group', { name: 'Modelos' })).not.toBeInTheDocument();
  expect(dialog.queryByLabelText('Tamaño de pantalla')).not.toBeInTheDocument();
  expect(within(range).queryByRole('option', { name: 'Mini' })).not.toBeInTheDocument();
  fireEvent.change(range, { target: { value: 'Pro' } });
  const size = dialog.getByLabelText('Tamaño de pantalla');
  expect(dialog.queryByRole('group', { name: 'Modelos' })).not.toBeInTheDocument();
  fireEvent.change(size, { target: { value: '11″' } });
  expect(dialog.queryByRole('checkbox', { name: /iPad Air/ })).not.toBeInTheDocument();
  expect(dialog.queryByRole('checkbox', { name: /iPad Pro 13″/ })).not.toBeInTheDocument();
  fireEvent.click(dialog.getByRole('checkbox', { name: /iPad Pro 11″/ }));
  fireEvent.change(size, { target: { value: '13″' } });
  expect(dialog.queryByRole('checkbox', { name: /iPad Pro 11″/ })).not.toBeInTheDocument();
  fireEvent.click(dialog.getByRole('checkbox', { name: /iPad Pro 13″/ }));
  expect(dialog.queryByRole('checkbox', { name: /iPhone 13/ })).not.toBeInTheDocument();
  fireEvent.change(range, { target: { value: 'Air' } });
  expect(size).toHaveValue('');
  expect(within(size).queryByRole('option', { name: '13″' })).not.toBeInTheDocument();
  fireEvent.change(size, { target: { value: '11″' } });
  expect(dialog.getByRole('checkbox', { name: /iPad Air/ })).toBeInTheDocument();
  expect(dialog.queryByRole('checkbox', { name: /iPad Pro/ })).not.toBeInTheDocument();
  expect(dialog.getByRole('button', { name: /Quitar iPad Pro 13″/ })).toBeVisible();

  const confirmation = jest.spyOn(window, 'confirm').mockReturnValue(false);
  try {
    fireEvent.change(family, { target: { value: 'iphone' } });
    expect(confirmation).toHaveBeenCalled();
    expect(family).toHaveValue('ipad');
  } finally { confirmation.mockRestore(); }

  fireEvent.click(dialog.getByRole('button', { name: 'Agregar accesorio' }));
  await waitFor(() => expect(api.post).toHaveBeenCalledWith('/productos', expect.objectContaining({
    detalle: { modelo: 'Apple Pencil Pro', modelosCompatibles: ['iPad Pro 11″ (M4)', 'iPad Pro 13″ (M4)'] },
  })));
});

test('en iPhone basta serie y gama: sin tamaño y el modelo queda seleccionado', async () => {
  api.get.mockImplementation(async (path) => path === '/apple-catalog/accessory-compatibility' ? [
    { id: 'iphone-13-mini', family: 'iphone', range: 'Mini', label: 'iPhone 13 mini', screen: '5.4″', chip: 'A15', year: 2021 },
    { id: 'iphone-13-normal', family: 'iphone', series: '13', range: 'Normal', label: 'iPhone 13', screen: '6.1″', chip: 'A15', year: 2021 },
    { id: 'iphone-14-plus', family: 'iphone', series: '14', range: 'Plus', label: 'iPhone 14 Plus', screen: '6.7″', chip: 'A15', year: 2022 },
    { id: 'iphone-x-air', family: 'iphone', series: 'Air', range: 'Air', label: 'iPhone Air', screen: '6.5″', chip: 'A19 Pro', year: 2025 },
  ] : [entry]);
  render(<Inventario setVista={jest.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Accesorios' }));
  fireEvent.click(screen.getByRole('button', { name: 'Agregar accesorio simple' }));
  const dialog = within(screen.getByRole('dialog', { name: 'Agregar accesorio simple' }));
  fireEvent.change(dialog.getByLabelText('Familia compatible'), { target: { value: 'iphone' } });
  const series = await dialog.findByLabelText('Serie de iPhone');
  expect(dialog.queryByLabelText('Gama')).not.toBeInTheDocument();
  fireEvent.change(series, { target: { value: '13' } });
  const range = dialog.getByLabelText('Gama');
  expect(within(range).getAllByRole('option').map((option) => option.textContent)).toEqual(['Elige la gama', 'Normal', 'Mini']);
  fireEvent.change(range, { target: { value: 'Mini' } });
  expect(dialog.queryByLabelText('Tamaño de pantalla')).not.toBeInTheDocument();
  expect(dialog.getByRole('checkbox', { name: /iPhone 13 mini/ })).toBeChecked();

  fireEvent.change(series, { target: { value: '14' } });
  expect(range).toHaveValue('');
  expect(within(range).getAllByRole('option').map((option) => option.textContent)).toEqual(['Elige la gama', 'Plus']);
  expect(dialog.queryByLabelText('Tamaño de pantalla')).not.toBeInTheDocument();
  expect(dialog.getByRole('button', { name: 'Quitar iPhone 13 mini' })).toBeVisible();

  fireEvent.change(series, { target: { value: 'Air' } });
  expect(dialog.queryByLabelText('Gama')).not.toBeInTheDocument();
  expect(dialog.queryByLabelText('Tamaño de pantalla')).not.toBeInTheDocument();
  expect(dialog.getByRole('checkbox', { name: /iPhone Air/ })).toBeChecked();
});

test('guarda precio de venta del accesorio simple sin precio mínimo ni id interno de detalle', async () => {
  const accessory = {
    producto: {
      id: 503, tipo: 'accesorios', estado: 'nuevo', soloInventario: true,
      stockInicial: 3, stockActual: 3,
      detalle: { id: 91, modelo: 'Cable USB-C', descripcionOtro: null, modelosCompatibles: ['iPhone 15'] },
      valor: { valorProducto: '15.00', valorDec: '0.00', peso: '0.00', fechaCompra: '2026-10-19', costoEnvio: '0.00', monedaCompra: 'PEN' },
      tracking: [],
    },
    ficha: { enAlmacen: true },
  };
  api.get.mockImplementation(async () => [accessory]);
  api.patch.mockImplementation(async (path, body) => {
    if (path === '/productos/503') {
      if ('id' in body.detalle) throw new Error('detalle.property id should not exist');
      return accessory.producto;
    }
    accessory.ficha = { ...accessory.ficha, ...body };
    return accessory.ficha;
  });
  render(<Inventario setVista={jest.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Accesorios' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Editar stock' }));
  const dialog = screen.getByRole('dialog', { name: 'Completar ficha de inventario' });
  fireEvent.change(within(dialog).getByLabelText('Comprado por'), { target: { value: 'ambos' } });
  fireEvent.change(within(dialog).getByLabelText('Precio de venta (S/)'), { target: { value: '35.50' } });
  expect(within(dialog).queryByLabelText('Precio mínimo (S/)')).not.toBeInTheDocument();
  fireEvent.click(within(dialog).getByRole('button', { name: 'Guardar ficha' }));
  await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/inventario/503', expect.objectContaining({ primerPrecioSoles: 35.5 })));
  expect(api.patch).toHaveBeenCalledWith('/productos/503', expect.objectContaining({ vendedor: 'ambos', detalle: { modelo: 'Cable USB-C', modelosCompatibles: ['iPhone 15'] } }));
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Completar ficha de inventario' })).not.toBeInTheDocument());
  fireEvent.click(screen.getByRole('button', { name: 'Editar stock' }));
  expect(screen.getByLabelText('Precio de venta (S/)')).toHaveValue(35.5);
  expect(screen.queryByLabelText('Precio mínimo (S/)')).not.toBeInTheDocument();
});

test('muestra el error de guardado también en la ficha de accesorios', async () => {
  api.get.mockResolvedValue([{
    producto: { id: 504, tipo: 'accesorios', estado: 'nuevo', stockInicial: 1, stockActual: 1, detalle: { modelo: 'Cable USB-C' }, valor: { valorProducto: 15 } },
    ficha: { enAlmacen: true },
  }]);
  api.patch.mockRejectedValue(new Error('No se pudo guardar el accesorio'));
  render(<Inventario setVista={jest.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Accesorios' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Editar stock' }));
  fireEvent.click(screen.getByRole('button', { name: 'Guardar ficha' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('No se pudo guardar el accesorio');
  expect(screen.getByRole('alert')).toBeVisible();
  expect(screen.getByRole('dialog', { name: 'Completar ficha de inventario' })).toBeVisible();
});

test('lista un producto disponible y abre su ficha de cotejo', async () => {
  render(<Inventario setVista={jest.fn()} />);

  expect(await screen.findByText(/iPhone 15 Pro/)).toBeInTheDocument();
  expect(screen.getByText('MS-42')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Agregar foto' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Vender' })).not.toBeInTheDocument();
  fireEvent.change(screen.getByPlaceholderText('Buscar producto, color, serial o IMEI'), { target: { value: 'ms-code-42' } });
  expect(screen.getByText('MS-42')).toBeInTheDocument();
  expect(screen.getAllByText('Por cotejar')).toHaveLength(2);

  fireEvent.click(screen.getByRole('button', { name: 'Completar ficha' }));
  expect(within(screen.getByRole('dialog', { name: 'Completar ficha de inventario' })).getByRole('heading', { name: 'iPhone 15 Pro' })).toBeInTheDocument();
  expect(screen.getByLabelText('Color')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Caja' })).toBeInTheDocument();
  await waitFor(() => expect(api.get).toHaveBeenCalledWith('/inventario'));
});

test('muestra Vender en la tarjeta solamente cuando el producto ya esta en almacen', async () => {
  api.get.mockResolvedValue([{ ...entry, ficha: { enAlmacen: true } }]);
  render(<Inventario setVista={jest.fn()} />);

  expect(await screen.findByRole('button', { name: 'Vender' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Completar ficha' }));
  expect(within(screen.getByRole('dialog', { name: 'Completar ficha de inventario' })).queryByRole('button', { name: 'Vender' })).not.toBeInTheDocument();
});

test('cambia Completar ficha por Editar ficha cuando almacen, fotos y Marketplace estan listos', async () => {
  api.get.mockResolvedValue([{
    ...entry,
    ficha: { enAlmacen: true, fotosTomadas: true, marketplaceSubido: true },
  }]);
  render(<Inventario setVista={jest.fn()} />);

  expect(await screen.findByRole('button', { name: 'Editar ficha' })).toBeInTheDocument();
  expect(screen.getByText('Disponible')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Completar ficha' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Editar ficha' }));
  expect(screen.getByRole('dialog', { name: 'Completar ficha de inventario' })).toBeInTheDocument();
});

test('desde Vender permite poner numero, lugar y precio para copiar el mensaje al cliente', async () => {
  const writeText = jest.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText },
  });
  api.get.mockResolvedValue([{
    ...entry,
    ficha: { enAlmacen: true, primerPrecioSoles: 1250 },
  }]);
  render(<Inventario setVista={jest.fn()} />);

  fireEvent.click(await screen.findByRole('button', { name: 'Vender' }));
  expect(screen.getByRole('dialog', { name: 'Opciones para vender' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /Poner cliente/ }));
  expect(await screen.findByRole('heading', { name: 'Venta' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Volver a elegir' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /Realizar venta/ })).toBeInTheDocument();
  fireEvent.change(screen.getByPlaceholderText('Ej: 987654321 o +51...'), { target: { value: '987654321' } });
  expect(screen.getByDisplayValue('MS-42 - iPhone 15 Pro')).toBeInTheDocument();
  expect(screen.getByDisplayValue('1250')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Copiar texto' }));
  await waitFor(() => expect(writeText).toHaveBeenCalledWith([
    'wa.me/+51987654321',
    'Producto: MS-42 - iPhone 15 Pro',
    'Precio acordado: S/ 1250',
    'Lugar: Almacen',
    '987654321',
  ].join('\n')));
  expect(api.patch).not.toHaveBeenCalledWith('/productos/42', expect.anything());
});

test('desde Vender abre la calculadora rapida del producto en el panel lateral', async () => {
  api.get.mockResolvedValue([{
    ...entry,
    producto: {
      ...entry.producto,
      valor: { valorProducto: 300, costoEnvio: 110, costoTotal: 1220 },
    },
    ficha: { enAlmacen: true },
  }]);
  render(<Inventario setVista={jest.fn()} />);

  fireEvent.click(await screen.findByRole('button', { name: 'Vender' }));
  fireEvent.click(screen.getByRole('button', { name: /Calculadora/ }));

  expect(await screen.findByRole('heading', { name: 'Calculadora rapida' })).toBeInTheDocument();
  expect(screen.getByText(/Costo total base:/)).toHaveTextContent('S/ 1220.00');
  expect(screen.getByRole('button', { name: 'Volver a elegir' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /Poner cliente/ })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /Realizar venta/ })).toBeInTheDocument();
});

test('desde Vender reutiliza el registro completo de venta y retira el producto del inventario', async () => {
  api.get
    .mockResolvedValueOnce([{ ...entry, ficha: { enAlmacen: true } }])
    .mockResolvedValue([]);
  api.post.mockResolvedValue({ id: 9, productoId: 42, tipoCambio: 3.75, fechaVenta: '2026-07-31', precioVenta: 1500 });
  render(<Inventario setVista={jest.fn()} />);

  fireEvent.click(await screen.findByRole('button', { name: 'Vender' }));
  fireEvent.click(screen.getByRole('button', { name: /Realizar venta/ }));
  expect(await screen.findByRole('heading', { name: 'Registrar Venta' }, { timeout: 5000 })).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Tipo de cambio'), { target: { value: '3.75' } });
  fireEvent.change(screen.getByLabelText('Fecha de venta'), { target: { value: '2026-07-31' } });
  fireEvent.change(screen.getByLabelText('Precio de venta (S/)'), { target: { value: '1500' } });
  fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));

  await waitFor(() => expect(api.post).toHaveBeenCalledWith('/ventas', expect.objectContaining({
    productoId: 42,
    fechaVenta: '2026-07-31',
    precioVenta: 1500,
    tipoCambio: 3.75,
    incomeBank: 'bcp',
    operacionKey: expect.any(String),
  })));
  await waitFor(() => expect(screen.queryByText('MS-42')).not.toBeInTheDocument());
});

test('resume costo y precios de inventario y permite ocultar solo los costos', async () => {
  api.get.mockResolvedValue([{
    ...entry,
    producto: {
      ...entry.producto,
      valor: { valorProducto: 90, valorSoles: 333, costoEnvio: 37, costoTotal: 370 },
    },
  }]);
  render(<Inventario setVista={jest.fn()} />);

  const costs = await screen.findByLabelText('Costos de inventario');
  await waitFor(() => expect(within(costs).getByText('$ 100.00')).toBeInTheDocument());
  expect(within(costs).getByText('S/ 370.00')).toBeInTheDocument();
  expect(screen.getByText('S/ 450.00')).toBeInTheDocument();
  expect(screen.getByText('S/ 500.00')).toBeInTheDocument();
  expect(costs).toHaveClass('blur-sm');
  expect(screen.getByRole('button', { name: 'Mostrar costos de inventario' })).toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: 'Mostrar costos de inventario' }));
  expect(costs).not.toHaveClass('blur-sm');
  expect(screen.getByText('S/ 450.00')).toBeVisible();
  expect(screen.getByText('S/ 500.00')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Ocultar costos de inventario' })).toBeInTheDocument();
});

test('confirma antes de quitar el cotejo de almacén', async () => {
  api.get.mockResolvedValue([{ ...entry, ficha: { enAlmacen: true } }]);
  api.patch.mockResolvedValue({ enAlmacen: false });
  render(<Inventario setVista={jest.fn()} />);

  const storageCheck = await screen.findByRole('checkbox', { name: 'Almacén' });
  fireEvent.click(storageCheck);
  expect(screen.getByRole('alertdialog')).toBeInTheDocument();
  expect(api.patch).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole('button', { name: 'No, mantener' }));
  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  expect(storageCheck).toBeChecked();

  fireEvent.click(storageCheck);
  fireEvent.click(screen.getByRole('button', { name: 'Sí, quitar' }));
  await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/inventario/42', { enAlmacen: false }));
});

test('muestra la foto solamente al pulsar Ver foto', async () => {
  api.get.mockResolvedValue([{
    ...entry,
    ficha: { fotoUrl: 'https://res.cloudinary.com/demo/image/upload/foto.jpg', fotosTomadas: true },
  }]);
  render(<Inventario setVista={jest.fn()} />);

  expect(screen.queryByRole('img', { name: 'iPhone 15 Pro' })).not.toBeInTheDocument();
  expect(screen.queryByText('Ampliar')).not.toBeInTheDocument();
  fireEvent.click(await screen.findByRole('button', { name: 'Ampliar foto de iPhone 15 Pro' }));
  expect(screen.getByRole('img', { name: 'iPhone 15 Pro' })).toHaveClass('max-h-[calc(100dvh-1.5rem)]');
  fireEvent.click(screen.getByRole('button', { name: 'Ampliar foto' }));
  expect(screen.getByRole('button', { name: 'Reducir foto' })).toBeInTheDocument();
  expect(screen.getByRole('img', { name: 'iPhone 15 Pro' })).toHaveClass('w-full', 'max-w-none');
  expect(screen.getByRole('button', { name: 'Cerrar foto' })).toBeInTheDocument();
});

test('filtra por check de fotos y descarga solo portadas disponibles en ZIP', async () => {
  const originalFetch = global.fetch;
  const originalCreateObjectUrl = URL.createObjectURL;
  const originalRevokeObjectUrl = URL.revokeObjectURL;
  const anchorClick = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  global.fetch = jest.fn().mockResolvedValueOnce({
    ok: true,
    blob: async () => new Blob(['zip'], { type: 'application/zip' }),
  });
  URL.createObjectURL = jest.fn(() => 'blob:inventario-portadas');
  URL.revokeObjectURL = jest.fn();
  const coverEntries = Array.from({ length: 12 }, (_, index) => {
    const id = 42 + index;
    return {
      ...entry,
      producto: {
        ...entry.producto,
        id,
      },
      ficha: {
        fotoUrl: `https://res.cloudinary.com/demo/image/upload/${id}.jpg`,
        enAlmacen: true,
        fotosTomadas: true,
      },
    };
  });
  api.get.mockResolvedValue([
    ...coverEntries,
    {
      ...entry,
      producto: {
        ...entry.producto,
        id: 99,
        tipo: 'ipad',
        detalle: { gama: 'Pro', procesador: 'M2', tamano: '11' },
      },
      ficha: {
        fotoUrl: 'https://res.cloudinary.com/demo/image/upload/solo-portada.jpg',
        fotosTomadas: false,
      },
    },
    {
      ...entry,
      producto: {
        ...entry.producto,
        id: 100,
        tipo: 'macbook',
        detalle: { gama: 'Air', procesador: 'M3', tamano: '13' },
      },
      ficha: {
        fotoUrl: null,
        enAlmacen: true,
        fotosTomadas: true,
      },
    },
  ]);

  try {
    render(<Inventario setVista={jest.fn()} />);
    expect(await screen.findByText('MS-99')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Disponibles' }));

    expect(screen.getByText('MS-42')).toBeInTheDocument();
    expect(screen.getByText('MS-53')).toBeInTheDocument();
    expect(screen.getByText('MS-100')).toBeInTheDocument();
    expect(screen.queryByText('MS-99')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Descargar portadas (13)' }));

    await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(1));
    const [url, options] = global.fetch.mock.calls[0];
    expect(url).toContain('/inventario/fotos-zip');
    expect(options.method).toBe('POST');
    expect(options.body).toBeInstanceOf(FormData);
    expect(options.body.get('scope')).toBe('conFotosPortada');
    expect(options.body.get('productoIds')).toBe(JSON.stringify([100, 53, 52, 51, 50, 49, 48, 47, 46, 45, 44, 43, 42]));
    expect(options.body.get('watermark')).toBeNull();
    expect(anchorClick).toHaveBeenCalled();
  } finally {
    global.fetch = originalFetch;
    URL.createObjectURL = originalCreateObjectUrl;
    URL.revokeObjectURL = originalRevokeObjectUrl;
    anchorClick.mockRestore();
  }
});

test('ordena los productos con fotos por código MS en ambos sentidos', async () => {
  api.get.mockResolvedValue([42, 7, 105].map((id) => ({
    ...entry,
    producto: { ...entry.producto, id },
    ficha: { fotoUrl: `https://example.com/${id}.jpg`, enAlmacen: true, fotosTomadas: true },
  })));
  render(<Inventario setVista={jest.fn()} />);

  await screen.findByText('MS-42');
  fireEvent.click(screen.getByRole('button', { name: 'Disponibles' }));
  const orderSelect = screen.getByRole('combobox', { name: 'Ordenar inventario' });

  fireEvent.change(orderSelect, { target: { value: 'codeAsc' } });
  expect(screen.getAllByText(/^MS-/).map((element) => element.textContent)).toEqual(['MS-7', 'MS-42', 'MS-105']);

  fireEvent.change(orderSelect, { target: { value: 'codeDesc' } });
  expect(screen.getAllByText(/^MS-/).map((element) => element.textContent)).toEqual(['MS-105', 'MS-42', 'MS-7']);
});

test('los filtros respetan el flujo de cotejo, fotos y Marketplace', async () => {
  api.get.mockResolvedValue([
    { ...entry, producto: { ...entry.producto, id: 42 }, ficha: null },
    { ...entry, producto: { ...entry.producto, id: 43 }, ficha: { enAlmacen: false, fotosTomadas: true, marketplaceSubido: false } },
    { ...entry, producto: { ...entry.producto, id: 44 }, ficha: { enAlmacen: true, fotosTomadas: false, marketplaceSubido: false } },
    { ...entry, producto: { ...entry.producto, id: 45 }, ficha: { enAlmacen: true, fotosTomadas: true, marketplaceSubido: false } },
    { ...entry, producto: { ...entry.producto, id: 46 }, ficha: { enAlmacen: true, fotosTomadas: true, marketplaceSubido: true } },
  ]);
  render(<Inventario setVista={jest.fn()} />);

  await screen.findByText('MS-42');
  fireEvent.click(screen.getByRole('button', { name: 'Por cotejar' }));
  expect(screen.getByText('MS-42')).toBeInTheDocument();
  expect(screen.getByText('MS-43')).toBeInTheDocument();
  expect(screen.queryByText('MS-44')).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: 'En almacén' }));
  expect(screen.getByText('MS-44')).toBeInTheDocument();
  expect(screen.getByText('MS-45')).toBeInTheDocument();
  expect(screen.getByText('MS-46')).toBeInTheDocument();
  expect(screen.queryByText('MS-43')).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: 'Sin foto' }));
  expect(screen.getByText('MS-44')).toBeInTheDocument();
  expect(screen.queryByText('MS-43')).not.toBeInTheDocument();
  expect(screen.queryByText('MS-45')).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: 'Disponibles' }));
  expect(screen.getByText('MS-45')).toBeInTheDocument();
  expect(screen.getByText('MS-46')).toBeInTheDocument();
  expect(screen.queryByText('MS-43')).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: 'Sin Marketplace' }));
  expect(screen.getByText('MS-45')).toBeInTheDocument();
  expect(screen.queryByText('MS-43')).not.toBeInTheDocument();
  expect(screen.queryByText('MS-46')).not.toBeInTheDocument();
});

test('mantiene las tarjetas con portada en escritorio y muestra más columnas', async () => {
  const originalWidth = window.innerWidth;
  const originalHeight = window.innerHeight;
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 900 });
  api.get.mockResolvedValue([{
    ...entry,
    ficha: { fotoUrl: 'https://res.cloudinary.com/demo/image/upload/portada.jpg' },
  }]);

  render(<Inventario setVista={jest.fn()} />);

  const cover = await screen.findByRole('button', { name: 'Ampliar foto de iPhone 15 Pro' });
  expect(screen.queryByRole('table')).not.toBeInTheDocument();
  expect(cover.closest('article').parentElement).toHaveClass('grid-cols-4');

  Object.defineProperty(window, 'innerWidth', { configurable: true, value: originalWidth });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: originalHeight });
});

test('subir la portada marca almacén pero no la sesión de fotos', async () => {
  api.patch.mockResolvedValue({ enAlmacen: false, fotosTomadas: false });
  api.post.mockResolvedValue({
    fotoUrl: 'https://res.cloudinary.com/demo/image/upload/portada.jpg',
    enAlmacen: true,
    fotosTomadas: false,
  });
  render(<Inventario setVista={jest.fn()} />);

  fireEvent.click(await screen.findByRole('button', { name: 'Completar ficha' }));
  const photosFinished = screen.getByRole('checkbox', { name: 'Sesión de fotos terminada' });
  const coverInput = screen.getByText('Arrastra la foto aquí').closest('label').querySelector('input');
  expect(photosFinished).not.toBeChecked();

  fireEvent.change(coverInput, {
    target: { files: [new File(['foto'], 'portada.jpg', { type: 'image/jpeg' })] },
  });

  expect(await screen.findByText('Nueva foto seleccionada; se subirá al guardar.')).toBeInTheDocument();
  expect(photosFinished).not.toBeChecked();
  fireEvent.click(screen.getByRole('button', { name: 'Guardar ficha' }));

  await waitFor(() => expect(api.post).toHaveBeenCalledWith(
    '/inventario/42/foto',
    expect.objectContaining({ dataUrl: expect.stringContaining('data:image/jpeg;base64,') }),
  ));
  expect(screen.getByRole('checkbox', { name: 'Almacén' })).toBeChecked();
  expect(screen.getByRole('checkbox', { name: 'Fotos' })).not.toBeChecked();
});

test('mantiene el serial y el IMEI ocultos fuera de la ficha', async () => {
  api.get.mockResolvedValue([{
    ...entry,
    ficha: { serial: 'SN-PRIVADO-123', imei: '490154203237518' },
  }]);
  render(<Inventario setVista={jest.fn()} />);

  expect(await screen.findByText(/iPhone 15 Pro/)).toBeInTheDocument();
  expect(screen.queryByText('SN-PRIVADO-123')).not.toBeInTheDocument();
  expect(screen.queryByText('490154203237518')).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: 'Completar ficha' }));
  expect(screen.getByLabelText('Serial')).toHaveValue('SN-PRIVADO-123');
  expect(screen.getByLabelText('IMEI 1')).toHaveValue('490154203237518');
});

test('guarda el precio en soles dentro de la ficha', async () => {
  api.get.mockResolvedValue([entry]);
  api.patch.mockResolvedValue({ primerPrecioSoles: 125.5 });
  render(<Inventario setVista={jest.fn()} />);

  fireEvent.click(await screen.findByRole('button', { name: 'Completar ficha' }));
  const priceInput = screen.getByLabelText('Precio (S/)');
  expect(priceInput).toHaveValue(null);
  fireEvent.change(priceInput, { target: { value: '125.50' } });
  fireEvent.click(screen.getByRole('button', { name: 'Guardar ficha' }));

  await waitFor(() => expect(api.patch).toHaveBeenCalledWith(
    '/inventario/42',
    expect.objectContaining({ primerPrecioSoles: 125.5 }),
  ));
  expect(api.patch).not.toHaveBeenCalledWith('/productos/42', expect.anything());
});

test.each(['Guardar ficha', 'Cerrar ficha', 'Cerrar', 'fondo'])('guarda una ficha con solo texto mediante %s', async (action) => {
  api.get.mockResolvedValue([{ ...entry, reglas: { tipo: 'iphone', serial: { visible: true, required: true } } }]);
  api.patch.mockImplementation(async (_, payload) => ({ ...payload }));
  render(<Inventario setVista={jest.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Completar ficha' }));
  const dialog = screen.getByRole('dialog', { name: 'Completar ficha de inventario' });
  const editor = within(dialog);
  expect(editor.queryByText(/Guardar como ficha completa/)).not.toBeInTheDocument();
  const observaciones = 'Equipo revisado, sin foto';
  fireEvent.change(editor.getByLabelText('Observaciones'), { target: { value: observaciones } });
  if (action === 'fondo') fireEvent.mouseDown(dialog);
  else fireEvent.click(editor.getByRole('button', { name: action }));

  await waitFor(() => expect(dialog).not.toBeInTheDocument());
  expect(api.patch).toHaveBeenCalledWith('/inventario/42', expect.objectContaining({ observaciones }));
  expect(api.patch.mock.calls[0][1]).not.toHaveProperty('exigirCompleta');
  expect(api.post).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Completar ficha' }));
  expect(screen.getByLabelText('Observaciones')).toHaveValue(observaciones);
});

test('conserva el texto abierto cuando falla el guardado al cerrar', async () => {
  api.patch.mockRejectedValueOnce(new Error('Sin conexión'));
  render(<Inventario setVista={jest.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Completar ficha' }));
  const editor = within(screen.getByRole('dialog', { name: 'Completar ficha de inventario' }));
  fireEvent.change(editor.getByLabelText('Observaciones'), { target: { value: 'Pendiente de revisar' } });
  fireEvent.click(editor.getByRole('button', { name: 'Cerrar ficha' }));
  expect(await editor.findByRole('alert')).toHaveTextContent('Sin conexión');
  expect(editor.getByLabelText('Observaciones')).toHaveValue('Pendiente de revisar');
});

test('copia los datos disponibles con el formato de iPhone y el precio normal', async () => {
  const writeText = jest.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText },
  });
  api.get.mockResolvedValue([entry]);
  render(<Inventario setVista={jest.fn()} />);

  fireEvent.click(await screen.findByRole('button', { name: 'Completar ficha' }));
  fireEvent.change(screen.getByLabelText('Precio (S/)'), { target: { value: '1250' } });
  fireEvent.click(screen.getByRole('button', { name: 'Copiar datos' }));

  await waitFor(() => expect(writeText).toHaveBeenCalledWith(
    'iPhone 15 Pro\n256 GB\nS/ 1250',
  ));
  expect(await screen.findByRole('button', { name: 'Copiado' })).toBeInTheDocument();
});

test('copia RAM, SSD y conectividad sin dejar lineas vacias', async () => {
  const writeText = jest.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText },
  });
  api.get.mockResolvedValue([{
    ...entry,
    producto: {
      ...entry.producto,
      tipo: 'macbook',
      detalle: {
        gama: 'Pro', procesador: 'M4 Pro', tamano: '14', ram: '24 GB', almacenamiento: '1TB', conexion: 'Wifi + Cel',
      },
    },
  }]);
  render(<Inventario setVista={jest.fn()} />);

  fireEvent.click(await screen.findByRole('button', { name: 'Completar ficha' }));
  fireEvent.click(screen.getByRole('button', { name: 'Copiar datos' }));

  await waitFor(() => expect(writeText).toHaveBeenCalledWith(
    'MacBook Pro M4 Pro 14" 24 GB RAM Wifi Celular\n1 TB SSD',
  ));
});

test('copia Wifi o GPS aunque el producto no tenga conexion celular', async () => {
  const writeText = jest.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText },
  });
  api.get.mockResolvedValue([{
    ...entry,
    producto: {
      ...entry.producto,
      tipo: 'ipad',
      detalle: { gama: 'Pro', procesador: 'M4', tamano: '13', almacenamiento: '256', conexion: 'Wifi' },
    },
  }]);
  render(<Inventario setVista={jest.fn()} />);

  expect(await screen.findByText('iPad Pro M4 13"')).toBeInTheDocument();
  fireEvent.click(await screen.findByRole('button', { name: 'Completar ficha' }));
  fireEvent.click(screen.getByRole('button', { name: 'Copiar datos' }));

  await waitFor(() => expect(writeText).toHaveBeenCalledWith(
    'iPad Pro M4 13" Wifi\n256 GB',
  ));
});

test('guarda y muestra el último precio en la vista rápida', async () => {
  api.get.mockResolvedValue([{
    ...entry,
    ficha: { primerPrecioSoles: 125.5, ultimoPrecioSoles: 99.9 },
  }]);
  api.patch.mockResolvedValue({ ultimoPrecioSoles: 89.5 });
  render(<Inventario setVista={jest.fn()} />);

  const prices = await screen.findByLabelText('Precios del producto');
  expect(within(prices).getByText('P')).toBeInTheDocument();
  expect(within(prices).getByText('S/ 125.50')).toBeInTheDocument();
  expect(within(prices).getByText('PU')).toBeInTheDocument();
  expect(within(prices).getByText('S/ 99.90')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Completar ficha' }));
  const lastPriceInput = screen.getByLabelText('Último precio (S/)');
  expect(lastPriceInput).toHaveValue(99.9);
  fireEvent.change(lastPriceInput, { target: { value: '89.50' } });
  fireEvent.click(screen.getByRole('button', { name: 'Guardar ficha' }));

  await waitFor(() => expect(api.patch).toHaveBeenCalledWith(
    '/inventario/42',
    expect.objectContaining({ ultimoPrecioSoles: 89.5 }),
  ));
});

test('solicita fecha solo cuando la garantía es limitada', async () => {
  render(<Inventario setVista={jest.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Completar ficha' }));

  fireEvent.click(screen.getByLabelText('¿Tiene garantía?'));
  fireEvent.change(screen.getByLabelText('Tipo de garantía'), { target: { value: 'applecare' } });
  expect(screen.getByLabelText('Garantía hasta (opcional)')).not.toBeRequired();
  expect(screen.getByText('La fecha de AppleCare es opcional.')).toBeInTheDocument();

  fireEvent.change(screen.getByLabelText('Tipo de garantía'), { target: { value: 'limitada' } });
  expect(screen.getByLabelText('Garantía hasta')).toBeRequired();
  expect(screen.queryByLabelText('Detalle de garantía')).not.toBeInTheDocument();
});

test('muestra la fecha de garantía directamente en la tarjeta del inventario', async () => {
  api.get.mockResolvedValue([{
    ...entry,
    ficha: {
      tieneGarantia: true,
      tipoGarantia: 'limitada',
      garantiaHasta: '2027-01-01',
    },
  }]);
  render(<Inventario setVista={jest.fn()} />);

  const warranty = await screen.findByLabelText('Garantía del producto');
  expect(warranty).toHaveTextContent('Garantía: Hasta 1 de enero de 2027');
  expect(screen.queryByRole('dialog', { name: 'Completar ficha de inventario' })).not.toBeInTheDocument();
});

test('para un producto nuevo oculta batería y garantía y limpia esos datos al guardar', async () => {
  const newEntry = {
    ...entry,
    producto: { ...entry.producto, estado: 'Nuevo' },
    ficha: {
      ciclosBateria: 12,
      saludBateria: 98,
      tieneGarantia: true,
      tipoGarantia: 'limitada',
      garantiaHasta: '2027-01-01',
    },
  };
  api.get.mockResolvedValue([newEntry]);
  api.patch.mockResolvedValue({});
  render(<Inventario setVista={jest.fn()} />);

  fireEvent.click(await screen.findByRole('button', { name: 'Completar ficha' }));

  expect(screen.getByLabelText('Color')).toBeInTheDocument();
  expect(screen.getByLabelText('Serial')).toBeInTheDocument();
  expect(screen.getByLabelText('IMEI 1')).toBeInTheDocument();
  expect(screen.getByLabelText('IMEI 2')).toBeInTheDocument();
  expect(screen.queryByLabelText('Ciclos de batería')).not.toBeInTheDocument();
  expect(screen.queryByLabelText('Salud de batería (%)')).not.toBeInTheDocument();
  expect(screen.queryByLabelText('¿Tiene garantía?')).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: 'Guardar ficha' }));
  await waitFor(() => expect(api.patch).toHaveBeenCalledWith(
    '/inventario/42',
    expect.objectContaining({
      ciclosBateria: null,
      saludBateria: null,
      tieneGarantia: false,
      tipoGarantia: null,
      garantiaHasta: null,
    }),
  ));
});

test('Factura US carga el producto por code y calcula 25 por ciento adicional', async () => {
  const invoiceEntry = {
    ...entry,
    producto: { ...entry.producto, id: 266, valor: { valorProducto: 100, fechaCompra: '2026-06-10' } },
    ficha: { serial: 'SN123', imei: '111111111111111', imei2: '222222222222222' },
  };
  api.get.mockImplementation((path) => {
    if (path === '/inventario') return Promise.resolve([entry]);
    if (path === '/inventario/producto/266') return Promise.resolve(invoiceEntry);
    return Promise.resolve({});
  });
  render(<Inventario setVista={jest.fn()} />);

  fireEvent.click(await screen.findByRole('button', { name: 'Factura US' }));
  fireEvent.change(await screen.findByPlaceholderText('MS-123'), { target: { value: 'MS-266' } });
  fireEvent.click(screen.getByRole('button', { name: 'Cargar producto' }));

  await waitFor(() => expect(screen.getByLabelText('Valor DEC (USD)')).toHaveValue(125));
  expect(api.get).toHaveBeenCalledWith('/inventario/producto/266');
  expect(screen.getByLabelText('Item name')).toHaveValue('iPhone 15 Pro');
  expect(screen.getByLabelText('SN')).toHaveValue('SN123');
  expect(screen.getByLabelText('Imei 1')).toHaveValue('111111111111111');
  expect(screen.getByLabelText('Imei 2')).toHaveValue('222222222222222');
});

// Respuesta de /ocr/vision con el contrato del reconocedor del backend (candidatos tipados + campos antiguos).
const ocrCandidate = (kind, value, slot = null) => ({
  id: `${kind}:${value}:${slot || ''}:`, kind, value, rawValue: value, label: slot === 'imei2' ? 'IMEI 2' : slot ? 'IMEI 1' : 'SERIAL NUMBER',
  slot, component: null, labelEvidence: 'same_line', confidence: 0.95, confidenceSource: 'heuristic',
  validation: { status: 'valid', rule: kind === 'imei' ? 'luhn' : 'apple_serial' }, warnings: [], sourcePass: 'full', sourcePasses: ['full'],
  boundingBox: null, corrections: [], autofill: true,
});
const visionResult = (overrides = {}) => ({
  text: 'Serial Number: C02ABCDE1234\nIMEI 1: 490154203237518\nIMEI 2: 356938035643809',
  candidates: [ocrCandidate('serial', 'C02ABCDE1234'), ocrCandidate('imei', '490154203237518', 'imei1'), ocrCandidate('imei', '356938035643809', 'imei2')],
  conflicts: [],
  serial: 'C02ABCDE1234', imei1: '490154203237518', imei2: '356938035643809',
  serials: ['C02ABCDE1234'], imeis: ['490154203237518', '356938035643809'],
  calls: 1,
  ...overrides,
});
const openScanner = async () => {
  fireEvent.click(await screen.findByRole('button', { name: 'Completar ficha' }));
  const scanFile = new File(['imagen temporal'], 'identificadores.jpg', { type: 'image/jpeg' });
  fireEvent.change(screen.getByLabelText('Imagen temporal para escanear'), { target: { files: [scanFile] } });
};

test('Inventario: una respuesta OCR que llega después de quitar la imagen no rellena la ficha', async () => {
  api.get.mockResolvedValue([entry]);
  let resolve;
  api.post.mockImplementation((path, body) => new Promise((r) => { resolve = () => r(visionResult({ requestToken: body.requestToken })); }));
  render(<Inventario setVista={jest.fn()} />);
  await openScanner();
  await waitFor(() => expect(api.post).toHaveBeenCalledWith('/ocr/vision', expect.objectContaining({ requestToken: expect.any(String) }), expect.objectContaining({ signal: expect.any(Object) })));
  const { signal } = api.post.mock.calls[0][2];
  fireEvent.click(screen.getByRole('button', { name: 'Quitar imagen temporal' }));
  expect(signal.aborted).toBe(true);
  await act(async () => { resolve(); await Promise.resolve(); });
  expect(screen.getByLabelText('IMEI 1')).toHaveValue('');
  expect(screen.queryByText('490154203237518')).not.toBeInTheDocument();
});

test('Inventario: en un Mac los IMEI detectados no se asignan y el serial sí', async () => {
  const rule = (visible) => ({ visible, requiredForComplete: false });
  const mac = {
    producto: { ...entry.producto, id: 43, tipo: 'macbook', detalle: { gama: 'Air', procesador: 'M2' } },
    ficha: null,
    reglas: { tipo: 'macbook', resolution: 'exact', serial: rule(true), imei: rule(false), imei2: rule(false), saludBateria: rule(false), ciclosBateria: rule(false), color: { ...rule(true), options: [], status: 'unknown' } },
  };
  api.get.mockResolvedValue([mac]);
  api.post.mockImplementation((path, body) => Promise.resolve(visionResult({ requestToken: body.requestToken })));
  render(<Inventario setVista={jest.fn()} />);
  await openScanner();
  expect(await screen.findByText(/este modelo no admite IMEI/)).toBeInTheDocument();
  expect(screen.queryByLabelText('IMEI 1')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /Usar como IMEI/ })).not.toBeInTheDocument();
  expect(screen.getByPlaceholderText('Número de serie')).toHaveValue('C02ABCDE1234');
});

test.each(['seleccionar', 'arrastrar'])('detecta automáticamente al %s una imagen y mantiene la lupa', async (action) => {
  api.get.mockResolvedValue([entry]);
  api.post.mockImplementation((path, body) => Promise.resolve(visionResult({ requestToken: body.requestToken })));
  render(<Inventario setVista={jest.fn()} />);

  fireEvent.click(await screen.findByRole('button', { name: 'Completar ficha' }));
  const scanFile = new File(['imagen temporal'], 'identificadores.jpg', { type: 'image/jpeg' });
  const input = screen.getByLabelText('Imagen temporal para escanear');
  if (action === 'arrastrar') fireEvent.drop(input.closest('label'), { dataTransfer: { files: [scanFile] } });
  else fireEvent.change(input, { target: { files: [scanFile] } });

  expect(await screen.findByText('490154203237518')).toBeInTheDocument();
  expect(screen.getByText('356938035643809')).toBeInTheDocument();
  expect(screen.getByLabelText('IMEI 1')).toHaveValue('490154203237518');
  expect(screen.getByLabelText('IMEI 2')).toHaveValue('356938035643809');
  expect(api.post).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: 'Ampliar foto' }));
  expect(screen.getByText('Lupa · 150%')).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('IMEI 1'), { target: { value: '490154203237519' } });
  expect(screen.getByText('Lupa · 150%')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Quitar imagen temporal' }));
  expect(screen.queryByRole('img', { name: 'Revisión ampliada para SN e IMEI' })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Volver a detectar SN / IMEI' })).toBeDisabled();
});

test('no mezcla stock del mismo accesorio comprado por personas distintas', () => {
  const rows = ['Gonzalo', 'Renato', 'ambos'].map((vendedor, index) => ({ producto: { id: index + 1, codigoInventario: 1, tipo: 'accesorios', vendedor, stockInicial: 3, stockActual: 2 } }));
  const groups = groupInventoryEntries(rows);
  expect(groups).toHaveLength(3);
  expect(groups.map(row => row.producto.stockActual)).toEqual([2, 2, 2]);
});

test('precarga el catálogo al entrar en accesorios y conserva los datos al cerrar y reabrir', async () => {
  const prototype = HTMLDialogElement.prototype;
  const showModal = Object.getOwnPropertyDescriptor(prototype, 'showModal');
  const close = Object.getOwnPropertyDescriptor(prototype, 'close');
  Object.defineProperty(prototype, 'showModal', { configurable: true, value() { this.setAttribute('open', ''); } });
  Object.defineProperty(prototype, 'close', { configurable: true, value() { this.removeAttribute('open'); } });
  localStorage.setItem('token', 'test');
  localStorage.setItem('user', JSON.stringify({ role: 'admin' }));
  const accessory = { producto: { id: 800, tipo: 'accesorios', estado: 'nuevo', soloInventario: true, stockInicial: 2, stockActual: 2, detalle: { modelo: 'Cable USB-C' } }, ficha: { enAlmacen: true } };
  api.get.mockImplementation(async (path) => path === '/accesorios/catalogo'
    ? [{ key: 'lot-800', nombre: 'Cable USB-C', comprador: 'Gonzalo', productoId: 800, referenciaId: null, codigos: [800], disponible: 2, seleccionado: false, faltantes: [] }]
    : [accessory]);
  const view = render(<Inventario setVista={jest.fn()} />);
  try {
    fireEvent.click(await screen.findByRole('button', { name: 'Accesorios' }));
    expect(screen.queryByRole('region', { name: 'Accesorios en catálogo' })).not.toBeInTheDocument();
    await waitFor(() => expect(api.get).toHaveBeenCalledWith('/accesorios/catalogo'));
    const catalogRequests = () => api.get.mock.calls.filter(([path]) => path === '/accesorios/catalogo').length;
    const preloadRequests = catalogRequests();
    const trigger = screen.getByRole('button', { name: 'Catálogo de accesorios' });
    fireEvent.click(trigger);
    expect(catalogRequests()).toBe(preloadRequests);
    const dialog = await screen.findByRole('dialog', { name: 'Catálogo de accesorios' });
    await waitFor(() => expect(api.get).toHaveBeenCalledWith('/accesorios/catalogo'));
    expect(within(dialog).getByLabelText('Buscar en catálogo')).toBeVisible();
    expect(within(dialog).getByRole('button', { name: /^Pendientes de enviar/ })).toHaveAttribute('aria-expanded', 'false');
    expect(within(dialog).getByRole('button', { name: /^Enviados al catálogo/ })).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(within(dialog).getByRole('button', { name: /^Pendientes de enviar/ }));
    expect(document.body.style.overflow).toBe('hidden');
    fireEvent.change(within(dialog).getByLabelText('Buscar en catálogo'), { target: { value: 'Cable' } });
    fireEvent.click(within(dialog).getByLabelText(/Seleccionar Cable USB-C · ACC-/));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Completar ficha' }));
    const editor = await screen.findByRole('dialog', { name: 'Completar ficha de inventario' });
    expect(dialog).toHaveAttribute('open');
    expect(dialog).toContainElement(editor);
    fireEvent.click(within(editor).getByRole('button', { name: 'Cerrar' }));
    expect(screen.queryByRole('dialog', { name: 'Completar ficha de inventario' })).not.toBeInTheDocument();
    expect(dialog).toHaveAttribute('open');
    expect(within(dialog).getByLabelText('Buscar en catálogo')).toHaveValue('Cable');
    expect(within(dialog).getByLabelText(/Seleccionar Cable USB-C · ACC-/)).toBeChecked();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Completar ficha' }));
    await screen.findByRole('dialog', { name: 'Completar ficha de inventario' });
    fireEvent(dialog, new Event('cancel', { bubbles: false, cancelable: true }));
    expect(screen.queryByRole('dialog', { name: 'Completar ficha de inventario' })).not.toBeInTheDocument();
    expect(dialog).toHaveAttribute('open');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cerrar catálogo de accesorios' }));
    expect(screen.queryByRole('dialog', { name: 'Catálogo de accesorios' })).not.toBeInTheDocument();
    expect(document.body.style.overflow).not.toBe('hidden');
    expect(screen.getByRole('button', { name: 'Catálogo de accesorios' })).toBeVisible();
    fireEvent.click(trigger);
    expect(catalogRequests()).toBe(preloadRequests);
    expect(within(dialog).getByRole('button', { name: /^Pendientes de enviar/ })).toHaveAttribute('aria-expanded', 'false');
    expect(within(dialog).getByRole('button', { name: /^Enviados al catálogo/ })).toHaveAttribute('aria-expanded', 'false');
    fireEvent(screen.getByRole('dialog', { name: 'Catálogo de accesorios' }), new Event('cancel', { bubbles: false, cancelable: true }));
    expect(screen.queryByRole('dialog', { name: 'Catálogo de accesorios' })).not.toBeInTheDocument();
  } finally {
    view.unmount(); localStorage.clear();
    if (showModal) Object.defineProperty(prototype, 'showModal', showModal); else delete prototype.showModal;
    if (close) Object.defineProperty(prototype, 'close', close); else delete prototype.close;
  }
});


test.each(['admin','user'])('el alta por referencias no aparece en Inventario para %s', async (role) => {
 localStorage.setItem('token','test');localStorage.setItem('user',JSON.stringify({role}));api.get.mockResolvedValue([entry]);
 render(<Inventario setVista={jest.fn()} />);fireEvent.click(await screen.findByRole('button',{name:'Accesorios'}));
 expect(screen.queryByText('Revisar sin referencia')).toBeNull(); expect(screen.queryByText('Ingresar accesorios')).toBeNull(); expect(screen.queryByText('Sin referencia')).toBeNull();expect(screen.getByRole('button',{name:'Agregar accesorio simple'})).toBeVisible();localStorage.clear();
});

test('el editor registra cambio informativo por separado sin guardar costo ni ficha',async()=>{
 localStorage.setItem('token','test');localStorage.setItem('user',JSON.stringify({role:'admin'}));
 const accessory={producto:{id:800,tipo:'accesorios',estado:'nuevo',soloInventario:true,stockInicial:2,stockActual:2,detalle:{modelo:'Cable'},valor:{monedaCompra:'USD',valorProducto:20,valorSoles:74,tipoCambioCompra:null}},ficha:{enAlmacen:true}};
 api.get.mockImplementation(async path=>path==='/accesorios/operativo'?[]:[accessory]);api.patch.mockResolvedValue({tipoCambioCompra:4});
 render(<Inventario setVista={jest.fn()} />);fireEvent.click(await screen.findByRole('button',{name:'Accesorios'}));fireEvent.click(await screen.findByText('Editar stock'));
 fireEvent.change(screen.getByLabelText('Tipo de cambio de compra informativo'),{target:{value:'4'}});fireEvent.click(screen.getByText('Registrar cambio informativo'));
 await waitFor(()=>expect(api.patch).toHaveBeenCalledWith('/accesorios/lotes/800/tipo-cambio-informativo',{tipoCambioCompra:4}));expect(api.patch).toHaveBeenCalledTimes(1);expect(await screen.findByText(/registrado: 4.000000/)).toBeVisible();localStorage.clear();
});

test('completa solo la compatibilidad de un accesorio Apple y respeta los cambios manuales', async () => {
  const oficiales = { 'Apple Pencil Pro': ['iPad Pro 11″ (M4)', 'iPad Pro 13″ (M4)'], 'Apple Pencil 2': ['iPad mini (6.ª generación)'] };
  api.get.mockImplementation(async (path) => {
    if (path.startsWith('/apple-catalog/accessory-suggestion')) return { modelos: oficiales[decodeURIComponent(path.split('nombre=')[1])] || [] };
    return path === '/apple-catalog/accessory-compatibility' ? [] : [entry];
  });
  render(<Inventario setVista={jest.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Accesorios' }));
  fireEvent.click(screen.getByRole('button', { name: 'Agregar accesorio simple' }));
  const dialog = within(screen.getByRole('dialog', { name: 'Agregar accesorio simple' }));
  const nombre = dialog.getByLabelText('Nombre / título del accesorio *');
  fireEvent.change(nombre, { target: { value: 'Apple Pencil 2' } });
  expect(await dialog.findByRole('button', { name: /Quitar iPad mini/ })).toBeVisible();
  expect(dialog.getByLabelText('Familia compatible')).toHaveValue('ipad');

  fireEvent.change(nombre, { target: { value: 'Apple Pencil Pro' } });
  expect(await dialog.findByRole('button', { name: /Quitar iPad Pro 13″/ })).toBeVisible();
  expect(dialog.queryByRole('button', { name: /Quitar iPad mini/ })).not.toBeInTheDocument();

  fireEvent.click(dialog.getByRole('button', { name: /Quitar iPad Pro 13″/ }));
  fireEvent.change(nombre, { target: { value: 'Apple Pencil 2' } });
  const usar = await dialog.findByRole('button', { name: /Usar compatibilidad oficial de Apple \(1 modelos\)/ });
  expect(dialog.getByRole('button', { name: /Quitar iPad Pro 11″/ })).toBeVisible();
  fireEvent.click(usar);
  expect(dialog.getByRole('button', { name: /Quitar iPad mini/ })).toBeVisible();

  fireEvent.change(nombre, { target: { value: 'Cargador 20W' } });
  await waitFor(() => expect(dialog.queryByRole('button', { name: /Quitar iPad/ })).not.toBeInTheDocument());
});

test('al marcar una casilla muestra el avance, ignora clics repetidos y no libera otra ficha', async () => {
  const otro = { ...entry, producto: { ...entry.producto, id: 43 } };
  api.get.mockResolvedValue([entry, otro]);
  const fin = {};
  api.patch.mockImplementation((path) => new Promise((resolve) => { fin[path] = resolve; }));
  render(<Inventario setVista={jest.fn()} />);
  await waitFor(() => expect(screen.getAllByRole('checkbox', { name: 'Fotos' })).toHaveLength(2));
  const fotos = () => screen.getAllByRole('checkbox', { name: 'Fotos' });
  fireEvent.click(fotos()[0]);
  fireEvent.click(fotos()[0]);
  fireEvent.click(fotos()[1]);
  expect(api.patch).toHaveBeenCalledTimes(2);
  expect(fotos()[0]).toBeDisabled();
  expect(fotos()[0].closest('label')).toHaveAttribute('aria-busy', 'true');
  expect(screen.getAllByRole('checkbox', { name: 'Almacén' })[0].closest('label')).toHaveAttribute('aria-busy', 'false');
  const [primera] = api.patch.mock.calls[0];
  await act(async () => { fin[primera]({ fotosTomadas: true }); });
  expect(screen.getAllByRole('checkbox', { name: 'Fotos' }).filter((box) => box.disabled)).toHaveLength(1);
});
