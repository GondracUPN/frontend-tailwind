import { render, screen, waitFor, within } from '@testing-library/react';
import api from '../api';
import Productos from './Productos';
import { invalidate } from '../services/productosStore';

jest.mock('../api', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn(), patch: jest.fn(), del: jest.fn() } }));

const DELAY_MS = 100;

beforeEach(() => { invalidate(); localStorage.clear(); jest.clearAllMocks(); });

// Mide la carga inicial con una API simulada de latencia fija: cuántas peticiones
// salen y cuántas "rondas" en serie hacen falta antes de tener ventas y resumen.
test('la carga inicial pide productos, ventas, adelantos y resumen en paralelo', async () => {
  const started = [];
  const t0 = Date.now();
  api.get.mockImplementation((url) => {
    started.push({ url, at: Date.now() - t0 });
    return new Promise((resolve) => setTimeout(() => {
      if (url === '/productos') resolve([{ id: 7, tipo: 'iphone', tracking: [], valor: {}, detalle: {} }]);
      else if (url.startsWith('/productos/resumen')) resolve({ total: 1 });
      else resolve([]);
    }, DELAY_MS));
  });
  render(<Productos />);
  await waitFor(() => expect(started.some((r) => r.url === '/ventas/ultimas')).toBe(true));
  await waitFor(() => expect(started.some((r) => r.url.startsWith('/productos/resumen'))).toBe(true));
  await new Promise((resolve) => setTimeout(resolve, DELAY_MS * 3));
  const firstStart = (prefix) => Math.min(...started.filter((r) => r.url.startsWith(prefix)).map((r) => r.at));
  const report = {
    requests: started.length,
    productos: firstStart('/productos'),
    resumen: firstStart('/productos/resumen'),
    ventas: firstStart('/ventas/ultimas'),
    adelantos: firstStart('/ventas/adelantos/ultimos'),
    urls: started.map((r) => `${r.at}ms ${r.url}`),
  };
  // eslint-disable-next-line no-console
  console.log('[carga inicial Productos]', JSON.stringify(report, null, 1));
  // Ninguna espera a que llegue /productos (antes empezaban tras ~1 ronda).
  expect(report.ventas - report.productos).toBeLessThan(DELAY_MS / 2);
  expect(report.adelantos - report.productos).toBeLessThan(DELAY_MS / 2);
  expect(report.resumen - report.productos).toBeLessThan(DELAY_MS / 2);
  expect(started.filter((r) => r.url === '/ventas/ultimas')).toHaveLength(1);
  expect(started.filter((r) => r.url === '/productos/resumen')).toHaveLength(1);
});

test('muestra Compra Lima en Casillero y el precio del producto en soles', async () => {
  api.get.mockImplementation(async (url) => url === '/productos' ? [
    { id: 44, tipo: 'iphone', origen: 'compra_lima', tracking: [{ estado: 'recogido' }], detalle: {},
      valor: { monedaCompra: 'PEN', valorProducto: 250, valorSoles: 250, costoTotal: 250, costoEnvio: 0 } },
  ] : []);
  render(<Productos />);
  const casillero = await screen.findByText('Casillero: Compra Lima');
  const row = within(casillero.closest('tr'));
  expect(row.getByTitle('Precio del producto en soles')).toHaveTextContent(/S\/\s*250/);
  expect(row.queryByTitle('Precio del producto en dólares')).not.toBeInTheDocument();
  expect(row.queryByTitle('Abrir tracking')).not.toBeInTheDocument();
});

test('resta el reembolso en dólares antes del tipo de cambio y solo lo muestra en el equipo reembolsado', async () => {
  const valor = { monedaCompra: 'USD', valorProducto: 1329, valorSoles: 4917.3, costoTotal: 5040.87, costoEnvio: 123.57 };
  api.get.mockImplementation(async (url) => url === '/productos' ? [
    { id: 45, tipo: 'macbook', tracking: [], detalle: {}, valor, reembolsoParcial: { usd: 100 } },
    // Vendido: el TC de la venta (3.5) ya reescribió valorSoles y costoTotal.
    { id: 47, tipo: 'macbook', tracking: [], detalle: {}, valor: { ...valor, valorSoles: 4651.5, costoTotal: 4775.07 }, reembolsoParcial: { usd: 100 } },
    { id: 46, tipo: 'macbook', tracking: [], detalle: {}, valor, reembolsoParcial: null },
  ] : []);
  render(<Productos />);
  const [reembolso, vendido] = await screen.findAllByText(/^Reembolso −/);
  expect(reembolso).toHaveTextContent(/100\.00/);
  expect(vendido.closest('td')).toHaveTextContent(/S\/\s*4,425\.07.*1,229\.00.*S\/\s*4,301\.50/);
  const celda = reembolso.closest('td');
  expect(celda).toHaveTextContent(/S\/\s*4,670\.87/);
  expect(celda).toHaveTextContent(/1,229\.00.*S\/\s*4,547\.30/);
  expect(screen.getAllByText(/S\/\s*5,040\.87/).length).toBeGreaterThan(0);
});
