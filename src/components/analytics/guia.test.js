import { evaluarNegocio, periodoLegible, tendenciaVentas } from './guia';

const mes = (period, salesIncome, unsold = 20, salesCost = salesIncome * 0.7) => ({ period, salesIncome, salesCost, invested: 100, recovered: 100 - unsold, unsold });
const stock = () => ({ summary: { inventoryCapital: 200 }, inventory: { records: [{ id: 1, purchaseDate: '2026-11-05' }, { id: 2, purchaseDate: '2026-05-05' }] } });
const estables = [mes('2026-08', 100), mes('2026-09', 100), mes('2026-10', 100), mes('2026-11', 100), mes('2026-12', 1)];

test('va bien cuando gana, vende igual o más y el stock rota', () => {
  const { veredicto, acciones, preguntas } = evaluarNegocio({ ...stock(), capitalByMonth: estables }, '2026-12', false);
  expect(veredicto.titulo).toBe('El negocio va bien');
  expect(acciones).toEqual([]);
  expect(preguntas[0][1].texto).toContain('nov 2026'); // el mes en curso no cuenta
});

test('pide atención si bajan las ventas o hay mucho stock parado', () => {
  const resultado = evaluarNegocio({ ...stock(), capitalByMonth: [...estables.slice(0, 3), mes('2026-11', 50, 90)] }, '2026-12', false);
  expect(resultado.veredicto.tono).toBe('atencion');
  expect(resultado.preguntas.map(([, r]) => r.tono)).toEqual(['bien', 'atencion', 'atencion']);
  expect(resultado.preguntas[1][1].respuesta).toBe('No, 50% menos');
  expect(resultado.listasStock[0].filas).toHaveLength(1);
});

test('avisa cuando pierde y no opina si faltan costos o ventas', () => {
  const veredicto = (summary) => evaluarNegocio({ summary }, '2026-12', true).veredicto;
  expect(veredicto({ income: 100, cost: 120, grossProfit: -20 }).tono).toBe('mal');
  expect(veredicto({ income: 100, cost: null, grossProfit: null }).tono).toBe('dato');
  expect(veredicto({ income: 0, cost: 0, grossProfit: 0 }).titulo).toBe('No hay ventas para evaluar');
});

test('con período compara con el anterior y no inventa tendencia si no hubo ventas antes', () => {
  const comparison = { income: 100, range: { from: '2026-10-01', to: '2026-10-31' } };
  const resultado = tendenciaVentas({ summary: { income: 120 }, comparison, mesActual: '2026-12' });
  expect(resultado.cambio).toBeCloseTo(20);
  expect(resultado.contra).toContain('31 oct 2026');
  expect(tendenciaVentas({ summary: { income: 120 }, comparison: { income: 0 }, mesActual: '2026-12' })).toBeNull();
});

test('no compara si las ventas registradas empiezan a mitad del período anterior', () => {
  const data = {
    summary: { income: 500, cost: 400, grossProfit: 100 }, capitalByMonth: estables,
    comparison: { income: 50, range: { from: '2026-01-01', to: '2026-10-31' } },
  };
  const [, [, vende]] = evaluarNegocio(data, '2026-12', true).preguntas;
  expect(vende.tono).toBe('dato');
  expect(vende.texto).toContain('ago 2026');
});

test('escribe los períodos en palabras', () => {
  expect(periodoLegible('2026-08')).toBe('ago 2026');
  expect(periodoLegible('2026-08-31')).toBe('31 ago 2026');
  expect(periodoLegible('2026')).toBe('2026');
});

test('un mes terminado sin ventas se informa como S/ 0 y no salta al mes anterior', () => {
  const general = evaluarNegocio({ ...stock(), capitalByMonth: [...estables.slice(0, 3), mes('2026-11', 0)] }, '2026-12', false);
  expect(general.veredicto.titulo).toBe('No vendiste nada en nov 2026');
  expect(general.preguntas[1][1].respuesta).toBe('No, 100% menos');
  const vacio = { summary: { income: 0, cost: 0, grossProfit: 0 } };
  expect(evaluarNegocio(vacio, '2026-12', true, { terminado: true }).veredicto.titulo).toBe('El período terminó sin ventas');
});

test('el stock se mide con lo comprado en el mes y el anterior; lo más viejo va aparte', () => {
  const data = { ...stock(), summary: { income: 100, cost: 70, grossProfit: 30 }, capitalByMonth: [mes('2026-08', 100, 40), mes('2026-09', 100, 30), mes('2026-10', 100, 60), mes('2026-11', 100, 80), mes('2026-12', 1, 100)] };
  const noviembre = evaluarNegocio(data, '2026-12', true, { from: '2026-11-01', to: '2026-11-30', terminado: true });
  const texto = noviembre.preguntas[2][1].texto;
  expect(texto).toContain('oct 2026 y nov 2026');
  expect(texto).toContain('(70%)');
  expect(texto).toMatch(/anteriores siguen retenidos S\/\s?70/);
  expect(noviembre.listasStock.map((lista) => lista.filas.map((fila) => fila.id))).toEqual([[1], [2]]);
  const septiembre = evaluarNegocio(data, '2026-12', true, { from: '2026-09-01', to: '2026-09-30', terminado: true });
  expect(septiembre.preguntas[2][1].tono).toBe('bien');
});
