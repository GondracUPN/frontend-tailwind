import React from 'react';
import { FiAlertTriangle, FiCheckCircle, FiHelpCircle, FiInfo, FiXCircle } from 'react-icons/fi';

const soles = (value) => Number(value || 0).toLocaleString('es-PE', { style: 'currency', currency: 'PEN', maximumFractionDigits: 0 });
const entero = (value) => Math.round(Number(value || 0)).toLocaleString('es-PE');

// Colores por entidad: la misma serie usa el mismo color en todos los gráficos (paleta validada para daltonismo).
export const COLORES = { compras: '#4a3aa7', ventas: '#2a78d6', costo: '#eb6834', ganancia: '#1baf7a' };

const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
/** '2026-08' → 'ago 2026'; '2026-08-31' → '31 ago 2026'. Otros valores se devuelven igual. */
export const periodoLegible = (value) => {
  const match = String(value || '').match(/^(\d{4})-(\d{2})(?:-(\d{2}))?$/);
  if (!match || !MESES[Number(match[2]) - 1]) return String(value || '');
  return `${match[3] ? `${Number(match[3])} ` : ''}${MESES[Number(match[2]) - 1]} ${match[1]}`;
};
export const solesCortos = (value) => (Math.abs(value) >= 1000 ? `S/ ${(value / 1000).toLocaleString('es-PE', { maximumFractionDigits: 1 })} mil` : `S/ ${value}`);

/** Ventas contra un período comparable: el anterior equivalente o, con todo el historial, el último mes completo contra los tres previos. */
export function tendenciaVentas({ summary = {}, comparison, evolution = [], mesActual }) {
  if (comparison) {
    if (!(Number(comparison.income) > 0) || summary.income == null) return null;
    return { cambio: (summary.income / comparison.income - 1) * 100, antes: Number(comparison.income), contra: comparison.range ? `del ${periodoLegible(comparison.range.from)} al ${periodoLegible(comparison.range.to)}` : 'en el período anterior' };
  }
  const meses = evolution.filter((row) => /^\d{4}-\d{2}$/.test(row.period) && row.period < mesActual);
  if (meses.length < 4) return null;
  const base = meses.slice(-4, -1).reduce((sum, row) => sum + Number(row.income || 0), 0) / 3;
  if (base <= 0) return null;
  return { cambio: (Number(meses[meses.length - 1].income || 0) / base - 1) * 100, antes: base, contra: 'al mes, en promedio, los 3 meses anteriores' };
}

const CAMBIO_MINIMO = 5; // menos de 5% se considera igual
const STOCK_PARADO = 50; // % de lo comprado en el mes y el anterior que sigue sin vender y ya merece atención

const mesAnterior = (mes) => {
  const [anio, numero] = mes.split('-').map(Number);
  return numero === 1 ? `${anio - 1}-12` : `${anio}-${String(numero - 1).padStart(2, '0')}`;
};

/**
 * Stock medido sobre lo comprado en el mes evaluado y el anterior (o todo el rango, si es más largo).
 * Lo que quedó de compras más viejas va aparte, para que no tape cómo se vende lo reciente.
 */
export function stockDelPeriodo({ capitalByMonth, inventory = {} }, hasta, desde) {
  if (!capitalByMonth) return null;
  const inicio = desde && desde < mesAnterior(hasta) ? desde : mesAnterior(hasta);
  const suma = (filas, campo) => (filas.some((fila) => fila[campo] == null) ? null : filas.reduce((total, fila) => total + Number(fila[campo]), 0));
  const filas = capitalByMonth.filter((fila) => fila.period >= inicio && fila.period <= hasta);
  const mesCompra = (fila) => String(fila.purchaseDate || '').slice(0, 7);
  return {
    nombre: `${periodoLegible(inicio)} ${mesAnterior(hasta) === inicio ? 'y' : 'a'} ${periodoLegible(hasta)}`,
    comprado: suma(filas, 'invested'),
    sinVender: suma(filas, 'unsold'),
    retenido: suma(capitalByMonth.filter((fila) => fila.period && fila.period < inicio), 'unsold'),
    records: (inventory.records || []).filter((fila) => mesCompra(fila) >= inicio && mesCompra(fila) <= hasta),
    anteriores: (inventory.records || []).filter((fila) => mesCompra(fila) && mesCompra(fila) < inicio),
  };
}

/**
 * Responde si el negocio va bien con cifras ya calculadas por el backend.
 * Con todo el historial mira el último mes completo, para que el pasado no tape cómo va ahora.
 * Un período ya terminado sin ventas es un resultado (S/ 0), no falta de datos.
 */
export function evaluarNegocio(data, mesActual, conRango, rango = {}) {
  const { summary = {}, comparison = null, capitalByMonth, evolution = [], inventory = {}, projection } = data || {};
  const meses = capitalByMonth
    ? capitalByMonth.map((row) => ({ period: row.period, income: row.salesIncome, cost: row.salesCost, grossProfit: row.salesCost == null ? null : row.salesIncome - row.salesCost }))
    : evolution;
  const completos = meses.filter((row) => /^\d{4}-\d{2}$/.test(row.period) && row.period < mesActual);
  const actual = conRango ? summary : completos[completos.length - 1] || summary;
  const cuando = conRango ? 'En este período' : completos.length ? `En ${periodoLegible(actual.period)}, tu último mes completo,` : 'Hasta hoy';
  const vendio = Number(actual.income) > 0;
  const ganancia = actual.grossProfit;
  const cerroSinVentas = !vendio && (conRango ? !!rango.terminado : completos.length > 0);

  const gana = !vendio
    ? { tono: cerroSinVentas ? 'atencion' : 'dato', respuesta: 'No hubo ventas', texto: cerroSinVentas ? `${cuando} no vendiste nada: cerró en S/ 0.` : `${cuando} no hay ventas registradas.` }
    : ganancia == null
      ? { tono: 'dato', respuesta: 'Falta información', texto: 'Hay ventas sin el costo del producto, así que no se puede saber cuánto ganaste.' }
      : {
        tono: ganancia > 0 ? 'bien' : 'mal',
        respuesta: ganancia > 0 ? `Sí, ${soles(ganancia)}` : ganancia < 0 ? `No, pierdes ${soles(-ganancia)}` : 'No, quedaste igual',
        texto: `${cuando} vendiste ${soles(actual.income)} y esos productos te costaron ${soles(actual.cost)}.${ganancia > 0 ? ` De cada S/ 100 vendidos te quedan S/ ${entero(ganancia / actual.income * 100)}.` : ''}`,
      };

  // Si el negocio empezó a registrar ventas a mitad del período anterior, compararlos exageraría la subida.
  const primeraVenta = meses.filter((row) => /^\d{4}-\d{2}$/.test(row.period) && Number(row.income) > 0).map((row) => row.period).sort()[0];
  const anteriorIncompleto = !!(conRango && capitalByMonth && primeraVenta && comparison?.range?.from && primeraVenta > comparison.range.from.slice(0, 7));
  const tendencia = (vendio || cerroSinVentas) && !anteriorIncompleto ? tendenciaVentas({ summary, comparison: conRango ? comparison : null, evolution: conRango ? [] : meses, mesActual }) : null;
  const igual = !!tendencia && Math.abs(tendencia.cambio) < CAMBIO_MINIMO;
  const baja = !!tendencia && !igual && tendencia.cambio < 0;
  const vende = !tendencia
    ? { tono: 'dato', respuesta: 'Aún no se puede comparar', texto: anteriorIncompleto ? `Tus ventas registradas empiezan en ${periodoLegible(primeraVenta)}: no hay un período anterior completo.` : 'No hay un período anterior con ventas para comparar.' }
    : {
      tono: baja ? 'atencion' : 'bien',
      respuesta: igual ? 'Casi igual' : baja ? `No, ${entero(-tendencia.cambio)}% menos` : `Sí, ${entero(tendencia.cambio)}% más`,
      texto: `Vendiste ${soles(actual.income)}. Antes vendías ${soles(tendencia.antes)} (${tendencia.contra}).`,
    };

  const hastaRango = (rango.to || '').slice(0, 7);
  const mesStock = conRango && hastaRango ? (hastaRango < mesActual ? hastaRango : mesActual) : actual.period || mesActual;
  const periodoStock = stockDelPeriodo({ capitalByMonth, inventory }, mesStock, (rango.from || '').slice(0, 7));
  const parte = periodoStock?.comprado > 0 && periodoStock.sinVender != null ? periodoStock.sinVender / periodoStock.comprado * 100 : null;
  const parado = parte != null && parte >= STOCK_PARADO;
  const retenido = periodoStock?.retenido > 0 ? ` De compras anteriores siguen retenidos ${soles(periodoStock.retenido)}.` : '';
  const mueve = parte == null
    ? periodoStock?.comprado === 0
      ? { tono: 'dato', respuesta: 'No hubo compras', texto: `No compraste productos en ${periodoStock.nombre}.${retenido}` }
      : { tono: 'dato', respuesta: 'Falta información', texto: `Hay productos sin su costo o sin fecha de compra.${retenido}` }
    : {
      tono: parado ? 'atencion' : 'bien',
      respuesta: parado ? 'No, queda mucho sin vender' : 'Sí',
      texto: `En ${periodoStock.nombre} compraste ${soles(periodoStock.comprado)}. Hoy siguen sin vender ${soles(periodoStock.sinVender)} (${entero(parte)}%).${retenido}`,
    };

  const alertas = [baja && 'vende menos que antes', parado && 'tiene sin vender buena parte de lo comprado'].filter(Boolean).join(' y ');
  const veredicto = !vendio
    ? cerroSinVentas
      ? { tono: 'atencion', titulo: conRango ? 'El período terminó sin ventas' : `No vendiste nada en ${periodoLegible(actual.period)}`, texto: 'Ya finalizó, así que el resultado es S/ 0 en ventas y S/ 0 de ganancia.' }
      : { tono: 'dato', titulo: 'No hay ventas para evaluar', texto: 'Elige otro período para ver cómo va el negocio.' }
    : ganancia == null
      ? { tono: 'dato', titulo: 'Faltan costos para saber si va bien', texto: 'Completa el costo de los productos vendidos y vuelve a mirar.' }
      : ganancia <= 0
        ? { tono: 'mal', titulo: 'El negocio no está ganando', texto: 'Lo que cobras por los productos no alcanza para ganar algo sobre lo que te costaron.' }
        : alertas
          ? { tono: 'atencion', titulo: 'El negocio gana dinero, pero necesita atención', texto: `Las ventas dejan ganancia, pero el negocio ${alertas}.` }
          : { tono: 'bien', titulo: 'El negocio va bien', texto: 'Las ventas dejan ganancia y no hay avisos importantes.' };

  const acciones = [
    vendio && ganancia != null && ganancia <= 0 && 'Revisa los precios: no vendas por debajo de lo que te costó cada producto.',
    parado && `Empieza por lo comprado en ${periodoStock.nombre} que sigue sin vender: revisa su precio y vuelve a publicarlo.`,
    baja && parado && 'Antes de comprar más, mira si puedes vender lo que ya tienes.',
    baja && !parado && 'Revisa qué productos vendías antes y ahora no, y si te falta stock de esos.',
  ].filter(Boolean);
  const mes = !conRango && projection
    ? `Este mes (${periodoLegible(mesActual)}) va en ${soles(projection.actualIncome)} vendidos y podría cerrar cerca de ${soles(projection.income)}. Es una estimación.`
    : '';
  return {
    veredicto, acciones, mes,
    listasStock: periodoStock ? [
      { boton: 'Ver sin vender', titulo: `Comprados en ${periodoStock.nombre} y sin vender`, filas: periodoStock.records },
      { boton: 'Ver los anteriores', titulo: 'Comprados antes y todavía sin vender', filas: periodoStock.anteriores },
    ].filter((lista) => lista.filas.length) : [],
    preguntas: [['¿Estamos ganando dinero?', gana], ['¿Vendemos más que antes?', vende], ['¿El stock se está vendiendo?', mueve]],
  };
}

const TONOS = {
  bien: { Icono: FiCheckCircle, caja: 'border-emerald-300 bg-emerald-50', tinta: 'text-emerald-700' },
  atencion: { Icono: FiAlertTriangle, caja: 'border-amber-300 bg-amber-50', tinta: 'text-amber-700' },
  mal: { Icono: FiXCircle, caja: 'border-red-300 bg-red-50', tinta: 'text-red-700' },
  dato: { Icono: FiInfo, caja: 'border-slate-200 bg-slate-50', tinta: 'text-slate-500' },
};

export function Veredicto({ evaluacion, onVerStock }) {
  const { veredicto, preguntas, acciones, mes, listasStock } = evaluacion;
  const { Icono, caja, tinta } = TONOS[veredicto.tono];
  return (
    <section aria-label="Cómo va el negocio" className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
      <div className={`flex items-start gap-3 rounded-xl border p-4 ${caja}`}>
        <Icono aria-hidden="true" className={`mt-0.5 h-7 w-7 shrink-0 ${tinta}`} />
        <div>
          <h2 className="text-xl font-semibold text-slate-950 sm:text-2xl">{veredicto.titulo}</h2>
          <p className="mt-1 text-base text-slate-700">{veredicto.texto}</p>
        </div>
      </div>
      <dl className="mt-5 grid gap-6 md:grid-cols-3">
        {preguntas.map(([pregunta, { tono, respuesta, texto }], indice) => {
          const { Icono: Marca, tinta: color } = TONOS[tono];
          return (
            <div key={pregunta}>
              <dt className="text-sm font-medium text-slate-600">{pregunta}</dt>
              <dd className="mt-1">
                <strong className="flex items-center gap-2 text-xl text-slate-950"><Marca aria-hidden="true" className={`h-5 w-5 shrink-0 ${color}`} />{respuesta}</strong>
                <p className="mt-1 text-sm text-slate-600">{texto}</p>
                {indice === 2 && listasStock.length > 0 && (
                  <div className="mt-3 flex flex-wrap gap-2">
                    {listasStock.map((lista) => <button key={lista.boton} type="button" onClick={() => onVerStock(lista)} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-900 hover:bg-slate-100">{lista.boton} ({lista.filas.length})</button>)}
                  </div>
                )}
              </dd>
            </div>
          );
        })}
      </dl>
      {acciones.length > 0 && (
        <div className="mt-5 border-t border-slate-200 pt-4">
          <h3 className="text-base font-semibold text-slate-950">Qué hacer ahora</h3>
          <ul className="mt-2 max-w-3xl list-disc space-y-1 pl-5 text-sm text-slate-700">{acciones.map((accion) => <li key={accion}>{accion}</li>)}</ul>
        </div>
      )}
      {mes && <p className="mt-4 text-sm text-slate-600">{mes}</p>}
      <p className="mt-4 text-xs text-slate-500">La ganancia es lo que vendiste menos lo que costaron esos productos. Todavía no resta gastos del negocio ni impuestos.</p>
    </section>
  );
}

/** Reparto de cada S/ 100 vendidos entre costo y ganancia bruta. */
export function CadaCienSoles({ margen }) {
  const gana = Number(margen);
  if (margen == null || !Number.isFinite(gana) || gana <= 0 || gana >= 100) return null;
  const costo = 100 - gana;
  const monto = (value) => `S/ ${value.toFixed(0)}`;
  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
      <h3 className="text-lg font-semibold text-slate-950">De cada S/ 100 que vendes</h3>
      <div className="mt-3 flex h-6 gap-0.5 overflow-hidden rounded-md" role="img" aria-label={`${monto(costo)} pagan el producto y ${monto(gana)} son ganancia bruta`}>
        <span style={{ width: `${costo}%`, backgroundColor: COLORES.costo }} />
        <span style={{ width: `${gana}%`, backgroundColor: COLORES.ganancia }} />
      </div>
      <div className="mt-3 flex flex-wrap gap-x-8 gap-y-2 text-sm text-slate-700">
        <span className="flex items-center gap-2"><i aria-hidden="true" className="h-3 w-3 rounded-sm" style={{ backgroundColor: COLORES.costo }} /><span><strong>{monto(costo)}</strong> pagan el producto y su envío</span></span>
        <span className="flex items-center gap-2"><i aria-hidden="true" className="h-3 w-3 rounded-sm" style={{ backgroundColor: COLORES.ganancia }} /><span><strong>{monto(gana)}</strong> te quedan, antes de gastos e impuestos</span></span>
      </div>
    </section>
  );
}

/** Barra horizontal de una sola serie con su valor escrito. */
export function BarraParte({ etiqueta, valor, parte, color = COLORES.ventas, nota }) {
  const ancho = Math.max(0, Math.min(100, Number(parte) || 0));
  return (
    <div>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm"><span className="text-slate-700">{etiqueta}</span><strong className="tabular-nums text-slate-950">{valor}</strong></div>
      <div className="mt-1.5 h-2.5 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-r" style={{ width: `${ancho}%`, backgroundColor: color }} /></div>
      {nota && <p className="mt-1 text-xs text-slate-500">{nota}</p>}
    </div>
  );
}

export const TERMINOS = {
  ganancia: ['Ganancia bruta', 'Precio de venta menos lo que te costó el producto con su envío. Todavía no resta gastos ni impuestos.'],
  margen: ['Margen', 'Qué parte de la venta es ganancia. Vendes a S/ 1,000 y ganas S/ 250: margen 25%.'],
  markup: ['Markup', 'Cuánto ganas sobre lo que pagaste. Pagas S/ 750 y ganas S/ 250: markup 33%. Siempre es mayor que el margen.'],
  rotacion: ['Rotación', 'Días desde que compras un equipo hasta que lo vendes. Menos días significa que tu dinero vuelve antes.'],
  mediana: ['Mediana', 'El valor del medio: la mitad queda por debajo y la otra mitad por encima. No se distorsiona por un caso raro.'],
  inmovilizado: ['Capital inmovilizado', 'Dinero que ya pagaste y sigue convertido en productos sin vender.'],
  recuperado: ['Capital recuperado', 'Lo que habías pagado por los productos que ya vendiste. Es tu dinero de vuelta, sin contar la ganancia.'],
  caja: ['Flujo de caja', 'Dinero que entró menos dinero que salió de tus cuentas. Puede ser negativo aunque ganes, si compraste mucho stock.'],
  dec: ['Valor DEC', 'Valor en dólares con el que se declaró cada producto al importarlo.'],
};

export function Glosario({ claves }) {
  return (
    <details className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm">
      <summary className="cursor-pointer font-medium text-slate-700"><FiHelpCircle aria-hidden="true" className="mr-1.5 inline -mt-0.5" />¿Qué significa cada palabra?</summary>
      <dl className="mt-3 grid gap-x-6 gap-y-3 sm:grid-cols-2">
        {claves.map((clave) => <div key={clave}><dt className="font-semibold text-slate-900">{TERMINOS[clave][0]}</dt><dd className="mt-0.5 text-slate-600">{TERMINOS[clave][1]}</dd></div>)}
      </dl>
    </details>
  );
}

/** Accesos a las partes de una pestaña larga (sin tocar el hash de la URL, que usa la navegación). */
export function IrA({ secciones }) {
  return (
    <nav aria-label="Partes de esta sección" className="flex flex-wrap items-center gap-2 text-sm">
      <span className="text-slate-500">Ir a:</span>
      {secciones.map(([id, nombre]) => (
        <button key={id} type="button" onClick={() => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })} className="rounded-full border border-slate-300 bg-white px-3 py-1 text-slate-700 hover:bg-slate-100">{nombre}</button>
      ))}
    </nav>
  );
}
