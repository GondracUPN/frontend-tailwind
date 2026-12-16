import React, { useEffect, useMemo, useState } from 'react';
import { BarraParte, COLORES, periodoLegible } from './guia';

const CAMPOS = ['invested', 'recovered', 'unsold', 'salesIncome', 'salesCost'];
const VISTAS = [['total', 'Todo'], ['anio', 'Por año'], ['mes', 'Por mes']];
const soles = (value) => value == null ? 'No disponible' : Number(value).toLocaleString('es-PE', { style: 'currency', currency: 'PEN' });
const parteDe = (value, total) => value == null || !(total > 0) ? null : value / total * 100;
const conParte = (value, total) => {
  const parte = parteDe(value, total);
  return parte == null ? soles(value) : `${soles(value)} (${Math.round(parte)}%)`;
};

/** Suma los meses; si a uno le falta un costo, ese total queda sin dato en vez de salir incompleto. */
export const sumarCapital = (filas, period = '') => CAMPOS.reduce((total, campo) => ({
  ...total,
  [campo]: filas.some((fila) => fila[campo] == null) ? null : filas.reduce((suma, fila) => suma + Number(fila[campo]), 0),
}), { period });

export const capitalPorAnio = (meses) => [...new Set(meses.map((fila) => fila.period.slice(0, 4)).filter(Boolean))]
  .map((anio) => sumarCapital(meses.filter((fila) => fila.period.startsWith(anio)), anio));

/** La vista inicial sigue al período elegido en la página. */
export const vistaDelRango = (from, to) => {
  if (!from || !to) return { vista: 'total', periodo: '' };
  if (from.slice(0, 7) === to.slice(0, 7)) return { vista: 'mes', periodo: from.slice(0, 7) };
  if (from.slice(0, 4) === to.slice(0, 4)) return { vista: 'anio', periodo: from.slice(0, 4) };
  return { vista: 'total', periodo: '' };
};

function Movimiento({ fila, nombre }) {
  const ganancia = fila.salesCost == null ? null : fila.salesIncome - fila.salesCost;
  const diferencia = fila.salesCost == null || fila.invested == null ? null : fila.invested - fila.salesCost;
  return (
    <div className="mt-5 rounded-xl bg-slate-50 p-4">
      <h4 className="text-sm font-semibold text-slate-900">Lo que vendiste en {nombre}, sin importar cuándo lo compraste</h4>
      <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-3">
        {[['Vendiste', fila.salesIncome], ['Recuperaste lo que costaron', fila.salesCost], ['Ganancia', ganancia]].map(([titulo, valor]) => (
          <div key={titulo}><dt className="text-slate-600">{titulo}</dt><dd className="text-base font-semibold tabular-nums text-slate-950">{soles(valor)}</dd></div>
        ))}
      </dl>
      {diferencia != null && Math.abs(diferencia) >= 1 && (
        <p className="mt-3 text-sm text-slate-700">
          {diferencia > 0
            ? <>Compraste <strong>{soles(diferencia)}</strong> más de lo que recuperaste: ahora tienes más dinero puesto en productos.</>
            : <>Recuperaste <strong>{soles(-diferencia)}</strong> más de lo que compraste: ahora tienes menos dinero puesto en productos.</>}
        </p>
      )}
    </div>
  );
}

export default function CapitalPorPeriodo({ meses, from, to }) {
  const [vista, setVista] = useState(() => vistaDelRango(from, to).vista);
  const [periodo, setPeriodo] = useState(() => vistaDelRango(from, to).periodo);
  useEffect(() => {
    const inicial = vistaDelRango(from, to);
    setVista(inicial.vista);
    setPeriodo(inicial.periodo);
  }, [from, to]);
  const conFecha = useMemo(() => (meses || []).filter((fila) => fila.period), [meses]);
  const anios = useMemo(() => capitalPorAnio(conFecha), [conFecha]);
  if (!conFecha.length) return null;

  const opciones = vista === 'anio' ? anios : conFecha;
  const ultimo = opciones[opciones.length - 1].period;
  const elegido = vista === 'total' ? '' : periodo || ultimo;
  const fila = vista === 'total'
    ? sumarCapital(meses)
    : opciones.find((opcion) => opcion.period === elegido) || sumarCapital([], elegido);
  const anio = elegido.slice(0, 4);
  const lista = vista === 'anio' ? anios : vista === 'mes' ? conFecha.filter((opcion) => opcion.period.startsWith(anio)) : [];
  const nombre = periodoLegible(elegido);
  const cambiarVista = (siguiente) => {
    setVista(siguiente);
    const meses = conFecha.filter((opcion) => opcion.period.startsWith(anio));
    setPeriodo(siguiente === 'anio' ? anio : siguiente === 'mes' ? (elegido.length === 7 ? elegido : meses[meses.length - 1]?.period || '') : '');
  };
  const resto = fila.invested == null || fila.recovered == null || fila.unsold == null ? 0 : fila.invested - fila.recovered - fila.unsold;

  return (
    <section id="eco-capital" aria-label="Dónde está el dinero que invertiste" className="scroll-mt-20 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h3 className="text-lg font-semibold text-slate-950">¿Dónde está el dinero que invertiste?</h3>
        <div className="flex flex-wrap gap-2">
          <div role="group" aria-label="Ver capital" className="flex rounded-lg border border-slate-300 p-0.5 text-sm">
            {VISTAS.map(([id, titulo]) => (
              <button key={id} type="button" aria-pressed={vista === id} onClick={() => cambiarVista(id)} className={`rounded-md px-3 py-1.5 ${vista === id ? 'bg-slate-900 font-semibold text-white' : 'text-slate-700 hover:bg-slate-50'}`}>{titulo}</button>
            ))}
          </div>
          {vista !== 'total' && (
            <select aria-label={vista === 'anio' ? 'Año del capital' : 'Mes del capital'} value={elegido} onChange={(event) => setPeriodo(event.target.value)} className="rounded-lg border border-slate-300 bg-white p-2 text-sm text-slate-900">
              {!opciones.some((opcion) => opcion.period === elegido) && <option value={elegido}>{nombre}</option>}
              {[...opciones].reverse().map((opcion) => <option key={opcion.period} value={opcion.period}>{periodoLegible(opcion.period)}</option>)}
            </select>
          )}
        </div>
      </div>
      <p className="mt-1 max-w-3xl text-sm text-slate-500">
        {vista === 'total'
          ? `De los ${soles(fila.invested)} que pagaste por todos tus productos.`
          : fila.invested === 0 ? `No compraste productos en ${nombre}.` : `De los ${soles(fila.invested)} que pagaste por lo que compraste en ${nombre}, esto es lo que pasó hasta hoy.`}
      </p>
      {fila.invested !== 0 && (
        <div className="mt-4 grid gap-5 sm:grid-cols-2">
          <BarraParte etiqueta="Ya volvió al vender" valor={conParte(fila.recovered, fila.invested)} parte={parteDe(fila.recovered, fila.invested)} color={COLORES.ganancia} />
          <BarraParte etiqueta="Sigue en productos sin vender" valor={conParte(fila.unsold, fila.invested)} parte={parteDe(fila.unsold, fila.invested)} color={COLORES.compras} />
        </div>
      )}
      {fila.invested > 0 && Math.abs(resto) / fila.invested >= 0.005 && (
        <p className="mt-3 text-sm text-slate-500">Las dos partes no suman 100%: hay {soles(Math.abs(resto))} de diferencia, que puede venir de productos perdidos, dados de baja, devoluciones o datos incompletos.</p>
      )}
      {vista !== 'total' && <Movimiento fila={fila} nombre={nombre} />}
      {lista.length > 0 && (
        <div className="mt-5">
          <h4 className="text-sm font-semibold text-slate-900">{vista === 'anio' ? 'Compara tus años' : `Compara los meses de ${anio}`}</h4>
          <p className="mt-1 text-sm text-slate-500">Cuánto de lo comprado en cada {vista === 'anio' ? 'año' : 'mes'} ya volvió. Es normal que lo más reciente tenga menos: todavía se está vendiendo. Toca uno para verlo.</p>
          <div className="mt-2 flex flex-wrap gap-4 text-sm text-slate-600">
            {[['Ya volvió', COLORES.ganancia], ['Sin vender', COLORES.compras]].map(([titulo, color]) => <span key={titulo} className="flex items-center gap-2"><i aria-hidden="true" className="h-3 w-3 rounded-sm" style={{ backgroundColor: color }} />{titulo}</span>)}
          </div>
          <div className="mt-2 grid gap-x-8 lg:grid-cols-2">
            {[...lista].reverse().map((opcion) => {
              const volvio = parteDe(opcion.recovered, opcion.invested);
              const queda = parteDe(opcion.unsold, opcion.invested);
              const escala = Math.max(100, (volvio || 0) + (queda || 0)) / 100;
              return (
                <button key={opcion.period} type="button" aria-pressed={opcion.period === elegido} onClick={() => setPeriodo(opcion.period)} className={`rounded-lg p-2 text-left text-sm ${opcion.period === elegido ? 'bg-slate-100' : 'hover:bg-slate-50'}`}>
                  <span className="flex flex-wrap items-baseline justify-between gap-x-3"><strong className="text-slate-900">{periodoLegible(opcion.period)}</strong><span className="tabular-nums text-slate-600">{opcion.invested === 0 ? 'Sin compras' : <>Compraste {soles(opcion.invested)}{volvio != null && <> · <strong className="text-slate-900">volvió {Math.round(volvio)}%</strong></>}</>}</span></span>
                  <span aria-hidden="true" className="mt-1.5 flex h-2.5 gap-0.5 overflow-hidden rounded-full bg-slate-100">
                    <span style={{ width: `${(volvio || 0) / escala}%`, backgroundColor: COLORES.ganancia }} />
                    <span style={{ width: `${(queda || 0) / escala}%`, backgroundColor: COLORES.compras }} />
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}
