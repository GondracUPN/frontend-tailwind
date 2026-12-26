import React from 'react';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import VentasPedido from './VentasPedido';
import { finanzasApi } from '../services/finanzas';
import { getPedidoSalesSummary } from '../services/analytics';
import api from '../api';
jest.mock('../api', () => ({ __esModule: true, default: { get: jest.fn(), patch: jest.fn(), post: jest.fn() } }));
jest.mock('../components/finanzas/PagosVenta', () => ({ ventaId, iniciarPago }) => <div>Pagos de venta {ventaId}{iniciarPago ? ' listo' : ''}</div>);
jest.mock('../components/ventas/PanelVentaCuotas', () => ({ adelantoId }) => <div>Cuotas {adelantoId}</div>);
jest.mock('../services/finanzas', () => ({ finanzasApi: { clientes: jest.fn(), saldosCliente: jest.fn() }, sesionFinanciera: () => ({ esAdmin: true }), limpiarError: e => e.message }));
jest.mock('../services/analytics', () => ({ getPedidoSalesSummary: jest.fn(), invalidateAnalyticsCache: jest.fn() }));
test('Factura US prioriza el pago parcial y usa el precio de venta si aún no hay pago', async () => {
  finanzasApi.clientes.mockResolvedValue([]);
  const producto = { productoId: 477, codigoProducto: 'MS-477', cliente: 'Jorge', producto: 'iPhone', fecha: '2026-10-27' };
  getPedidoSalesSummary.mockResolvedValue({ rows: [
    { ...producto, id: 'venta-2', ventaId: 2, estadoPago: 'adelanto', montoVenta: 1400, montoAdelanto: 1050, saldo: 350 },
    { ...producto, id: 'venta-3', ventaId: 3, estadoPago: 'sin_pago', montoAdelanto: 0, montoVenta: 1075, saldo: 1075 },
    { ...producto, id: 'camino-4', estadoPago: 'sin_pago', montoAdelanto: 0 },
    ...[454, 455].map(id => ({ ...producto, id: `camino-${id}`, productoId: id, codigoProducto: `MS-${id}`, tieneReembolso: true })),
  ] });
  api.get.mockResolvedValue({ producto: { id: 477, tipo: 'iPhone' }, ficha: { serial: 'TEST477' } });
  render(<VentasPedido />);
  const abrir = screen.getByRole('button', { name: 'Factura US' });
  await waitFor(() => expect(abrir.disabled).toBe(false));
  fireEvent.click(abrir);
  const selector = await screen.findByLabelText(/Code del producto/);
  expect(within(selector).queryByRole('option', { name: /MS-45[45]/ })).not.toBeInTheDocument();
  const precio = screen.getByLabelText(/Valor DEC/);
  const cargar = screen.getByText('Cargar producto');
  fireEvent.change(selector, { target: { value: 'venta-2' } });
  fireEvent.click(cargar);
  const aviso = await screen.findByText(/Pagado S\/ 1050.00 ÷/);
  const descuento = Number(aviso.textContent.match(/US\$ (\d+)/)[1]);
  expect(descuento).toBeGreaterThanOrEqual(20);
  expect(descuento).toBeLessThanOrEqual(100);
  expect(precio.value).toBe((300 - descuento).toFixed(2));
  fireEvent.change(selector, { target: { value: 'venta-3' } });
  expect(precio.value).toBe('');
  fireEvent.click(cargar);
  const venta = await screen.findByText(/Venta S\/ 1075.00 ÷/);
  const descuentoVenta = Number(venta.textContent.match(/US\$ (\d+)/)[1]);
  expect(precio.value).toBe((1075 / 3.5 - descuentoVenta).toFixed(2));
  fireEvent.change(selector, { target: { value: 'camino-4' } });
  fireEvent.click(cargar);
  await screen.findByText(/No se puede sugerir/);
  expect(screen.getByText('Publicar plantilla TM').disabled).toBe(true);
});

test('conserva el contenido de Análisis: resumen, clientes, pendientes y entregados', async () => {
  finanzasApi.clientes.mockResolvedValue([]);
  getPedidoSalesSummary.mockResolvedValue({ rows: [
    { id: 'camino-1', productoId: 507, codigoProducto: 'MS-507', cliente: 'Jorge', producto: 'iPad Pro', fecha: '2026-10-28', estadoPago: 'sin_pago', estadoPedido: 'en_camino_sin_pago' },
    { id: 'venta-2', ventaId: 2, productoId: 477, codigoProducto: 'MS-477', cliente: 'Jorge', producto: 'iPhone 14 Pro', fecha: '2026-10-27', estadoPago: 'pagado', montoVenta: 1220, montoAdelanto: 1220, saldo: 0, ganancia: 220, costo: 1000 },
    { id: 'venta-3', ventaId: 3, productoId: 433, codigoProducto: 'ACC-433', cliente: 'Kenny', producto: 'Cable USB-C', fecha: '2025-11-03', estadoPago: 'pagado', cantidad: 3, montoVenta: 90, costo: 30 },
    { id: 'venta-deuda', ventaId: 99, productoId: 519, codigoProducto: 'MS-519', cliente: 'Jorge', producto: 'Equipo sin pago', estadoComercial: 'reservada', estadoPago: 'sin_pago', fecha: '2026-10-29', montoVenta: 1000, montoAdelanto: 0, saldo: 1000 },
    { id: 'camino-3', productoId: 454, codigoProducto: 'MS-454', cliente: 'Jorge', producto: 'iPad Air', estadoPago: 'sin_pago', tieneReembolso: true },
  ] });
  render(<VentasPedido />);
  expect(await screen.findByText('iPhone 14 Pro')).toBeVisible();
  expect(screen.getByRole('heading', { name: 'Clientes' })).toBeVisible();
  expect(screen.getByRole('heading', { name: 'Productos faltos de pago' })).toBeVisible();
  expect(screen.getByRole('heading', { name: 'Productos pagados' })).toBeVisible();
  expect(screen.getAllByText('Markup').length).toBeGreaterThan(0);
  expect(screen.getByText('MS-507')).toBeVisible();
  expect(screen.getByText('MS-477')).toBeVisible();
  expect(screen.getByText('ACC-433')).toBeVisible();
  expect(screen.getByText(/2 compras · 4 unidades vendidas/)).toBeVisible();
  expect(screen.getByText('S/ 1,310.00')).toBeVisible();
  expect(screen.getByText('Equipo sin pago').closest('tr')).toHaveTextContent('S/ 1,000.00');
  expect(screen.queryByText('MS-454')).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Mes'), { target: { value: '11' } });
  expect(screen.queryByText('MS-477')).not.toBeInTheDocument();
  expect(screen.getByText('ACC-433')).toBeVisible();
  fireEvent.change(screen.getByLabelText('Año'), { target: { value: '2026' } });
  expect(screen.queryByText('ACC-433')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Limpiar filtros' }));
  expect(screen.getByText(/2 compras · 4 unidades vendidas/)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Kenny' }));
  expect(screen.getByText(/Kenny · 1 compra · 3 unidades vendidas/)).toBeVisible();
  expect(screen.queryByText('MS-477')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Todos los clientes' }));
  expect(screen.getByText('MS-477')).toBeVisible();
});

test('separa lo que falta entregar, permite marcarlo sin pago y registrar pagos', async () => {
  finanzasApi.clientes.mockResolvedValue([]);
  const deuda = { id: 'venta-436', ventaId: 436, productoId: 530, codigoProducto: 'MS-530', cliente: 'Jorge', producto: 'iPad Pro M1', fecha: '2026-11-29',
    estadoPago: 'sin_pago', estadoPedido: 'recogido_sin_pago', trackingEstado: 'recogido', montoVenta: 1420, montoAdelanto: 0, saldo: 1420, entregado: false };
  const rows = [deuda,
    { ...deuda, id: 'venta-437', ventaId: 437, productoId: 531, codigoProducto: 'MS-531', estadoPedido: 'en_camino_sin_pago', trackingEstado: 'en_eshopex' },
    { id: 'venta-500', ventaId: 500, productoId: 540, codigoProducto: 'MS-540', cliente: 'Jorge', producto: 'Pagado sin entregar', fecha: '2026-12-05', estadoPago: 'pagado', estadoPedido: 'cancelado_entregado', montoVenta: 10, entregado: false },
    { id: 'venta-426', ventaId: 426, productoId: 515, codigoProducto: 'MS-515', cliente: 'Jorge', producto: 'MacBook', fecha: '2026-11-21', estadoPago: 'sin_pago', saldo: 1200, montoVenta: 1200, entregado: true },
    { id: 'adelanto-7', adelantoId: 7, productoId: 541, codigoProducto: 'MS-541', cliente: 'Kenny', producto: 'iPhone 15', fecha: '2026-12-06', estadoPago: 'adelanto', estadoPedido: 'recogido_con_adelanto', saldo: 5, montoVenta: 10, entregado: false },
    { id: 'camino-454', productoId: 454, codigoProducto: 'MS-454', cliente: 'Jorge', producto: 'iPad Air', estadoPago: 'sin_pago', trackingEstado: 'recogido', tieneReembolso: true, entregado: false }];
  getPedidoSalesSummary.mockResolvedValue({ rows });
  api.patch.mockResolvedValue({});
  render(<VentasPedido />);
  expect(await screen.findByRole('heading', { name: 'Faltan entregar al cliente (3)' })).toBeVisible();
  const porEntregar = within(screen.getByRole('table', { name: 'Pedidos por entregar' }));
  expect(porEntregar.getByText('MS-530').closest('tr')).toHaveTextContent('En Lima');
  expect(porEntregar.queryByText('MS-531')).not.toBeInTheDocument();
  expect(within(screen.getByRole('table', { name: 'Productos pendientes de pedido' })).getByText('MS-531').closest('tr')).toHaveTextContent('En Eshopex');
  expect(porEntregar.getByText('MS-540').closest('tr')).toHaveTextContent('En Lima');
  expect(porEntregar.queryByText('MS-515')).not.toBeInTheDocument();
  expect(porEntregar.queryByText('MS-454')).not.toBeInTheDocument();
  expect(within(screen.getByRole('table', { name: 'Productos pendientes de pedido' })).getByText('MS-515').closest('tr')).toHaveTextContent('Entregado al cliente');

  getPedidoSalesSummary.mockResolvedValue({ rows: rows.map(r => r === deuda ? { ...r, entregado: true } : r) });
  const cargas = getPedidoSalesSummary.mock.calls.length;
  fireEvent.click(porEntregar.getByRole('button', { name: 'Marcar entregado MS-530' }));
  await waitFor(() => expect(porEntregar.queryByText('MS-530')).not.toBeInTheDocument());
  expect(getPedidoSalesSummary).toHaveBeenCalledTimes(cargas); // solo cambia la fila
  expect(api.patch).toHaveBeenCalledWith('/ventas/a-pedido/entrega', { ventaId: 436, entregado: true });

  fireEvent.click(screen.getByRole('button', { name: 'Registrar pago MS-530' }));
  expect(screen.getByText('Pagos de venta 436 listo')).toBeVisible();
  fireEvent.keyDown(window, { key: 'Escape' });
  fireEvent.click(porEntregar.getByRole('button', { name: 'Registrar pago MS-541' }));
  expect(screen.getByText('Cuotas 7')).toBeVisible();
  expect(screen.queryByRole('button', { name: /SN|IMEI/ })).not.toBeInTheDocument();
});

test('marcar entregado muestra Guardando y no envía dos veces; si falla se puede reintentar', async () => {
  finanzasApi.clientes.mockResolvedValue([]);
  const fila = (n) => ({ id: `venta-${n}`, ventaId: n, productoId: n, codigoProducto: `MS-${n}`, cliente: 'Jorge', producto: 'iPad', fecha: '2026-11-29',
    estadoPago: 'pagado', estadoPedido: 'cancelado_entregado', montoVenta: 10, entregado: false });
  getPedidoSalesSummary.mockResolvedValue({ rows: [fila(601), fila(602)] });
  const fallar = {};
  api.patch.mockReset();
  api.patch.mockImplementation((_, { ventaId }) => new Promise((resolve, reject) => { fallar[ventaId] = reject; }));
  render(<VentasPedido />);
  const tabla = within(await screen.findByRole('table', { name: 'Pedidos por entregar' }));
  const boton = (n) => tabla.getByRole('button', { name: `Marcar entregado MS-${n}` });
  await waitFor(() => expect(boton(601)).toBeEnabled());
  fireEvent.click(boton(601));
  fireEvent.click(boton(601));
  fireEvent.click(boton(602));
  expect(api.patch).toHaveBeenCalledTimes(2);
  expect(boton(601)).toHaveTextContent('Guardando…');
  fallar[601](new Error('red'));
  await waitFor(() => expect(boton(601)).toBeEnabled());
  expect(boton(602)).toBeDisabled();
});
