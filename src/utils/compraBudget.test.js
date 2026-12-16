import { calcularCompraBudget, totalBolsa, totalDExtra, totalPrestamos } from './compraBudget';

const base = {
  budget: { equiposPen: 4000, accesoriosPen: 400, conAdelantoPen: 0, totalCardPen: 400, totalCardUsd: 100, bolsaPen: 800 },
  tc: '4', efectivoPen: '400', efectivoUsd: '50', dExtra: { pen: 800, usd: 10 }, prestamos: { pen: 2000, usd: 0 }, pct: '10',
};

test('suma accesorios, D.Extra y Bolsa, y resta los préstamos solo al final', () => {
  const calc = calcularCompraBudget(base);
  expect(calc.invertido.usd).toBe(1100);
  expect(calc.dExtra.usd).toBe(210);
  // 1100 + 150 efectivo + 210 D.Extra + 200 Bolsa − 200 gastado
  expect(calc.resultado.usd).toBe(1460);
  expect(calc.con20.total.usd).toBe(1680);
  expect(calc.con20.final.usd).toBe(1180);
  expect(calc.conPct.total.usd).toBe(1570);
  expect(calc.conPct.final.pen).toBe(4280);
});

test('un equipo con adelanto sale del invertido porque su saldo ya está en D.Extra', () => {
  const calc = calcularCompraBudget({ ...base, budget: { ...base.budget, conAdelantoPen: 1000 } });
  expect(calc.invertido.usd).toBe(850);
});

test('suma lo pendiente de D.Extra y las cuotas que faltan por moneda', () => {
  expect(totalDExtra([{ pending: 100 }, { pending: 50, moneda: 'USD' }, { pending: 20, moneda: 'PEN' }])).toEqual({ pen: 120, usd: 50 });
  expect(totalPrestamos([{ currency: 'PEN', upcoming: [{ amount: 100 }, { amount: 100 }] }, { currency: 'USD', upcoming: [{ amount: 30 }] }])).toEqual({ pen: 200, usd: 30 });
  expect(totalPrestamos(null)).toEqual({ pen: 0, usd: 0 });
});

test('en Bolsa el registro manual del mes reemplaza a los gastos de ese mes', () => {
  const rows = [
    { fecha: '2026-01-10', concepto: 'bolsa', metodoPago: 'debito', moneda: 'PEN', monto: 500 },
    { fecha: '2026-02-10', concepto: 'bolsa', metodoPago: 'debito', moneda: 'PEN', monto: 300 },
    { fecha: '2025-12-10', concepto: 'bolsa', metodoPago: 'debito', moneda: 'PEN', monto: 999 },
    { fecha: '2026-02-11', concepto: 'comida', metodoPago: 'debito', moneda: 'PEN', monto: 50 },
  ];
  expect(totalBolsa(rows, [{ month: '2026-02', amount: 1000 }])).toBe(1500);
});
