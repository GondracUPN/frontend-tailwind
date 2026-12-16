import React, { useEffect, useState } from 'react';
import { getRegimenes } from '../../services/analytics';

const soles = (value) => Number(value || 0).toLocaleString('es-PE', { style: 'currency', currency: 'PEN', maximumFractionDigits: 0 });
const NOMBRES = {
  rer: ['Especial (RER)', '1.5% de lo vendido sin IGV, cada mes'],
  rmt: ['MYPE Tributario (RMT)', '10% de la utilidad hasta 15 UIT al año y 29.5% del resto'],
  general: ['General', '29.5% de toda la utilidad'],
};
const CASOS = [['declarado', 'Con lo declarado hoy (DEC)'], ['completo', 'Declarando lo que pagaste']];
const queda = (value) => (value < 0 ? `perderías ${soles(-value)}` : `te quedarían ${soles(value)}`);

export default function RegimenesSunat({ from, to, vendedor, periodo }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [caso, setCaso] = useState('declarado');
  const [intento, setIntento] = useState(0);
  useEffect(() => {
    let activo = true;
    setData(null);
    setError('');
    getRegimenes({ from, to, vendedor })
      .then((res) => { if (activo) setData(res); })
      .catch((e) => { if (activo) setError(e?.message || 'No se pudo calcular.'); });
    return () => { activo = false; };
  }, [from, to, vendedor, intento]);

  const escenario = data?.escenarios?.[caso];
  const mejor = escenario?.regimenes.find((row) => row.id === escenario.mejor);
  const otro = data?.escenarios?.[caso === 'declarado' ? 'completo' : 'declarado'];
  const mejorOtro = otro?.regimenes.find((row) => row.id === otro.mejor);
  const sinUit = (data?.uit || []).filter((row) => row.estimada).map((row) => row.anio);

  return (
    <section aria-label="Comparar regímenes" className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
      <h2 className="text-lg font-semibold text-slate-950">¿Cuánto pagarías en cada régimen?</h2>
      <p className="mt-1 max-w-3xl text-sm text-slate-500">Estimación con IGV incluido para lo que vendiste. Período: {periodo}. Cambia el mes, el año o el vendedor arriba.</p>
      {error && <p role="alert" className="mt-3 text-sm text-red-700">{error} <button type="button" className="underline" onClick={() => setIntento((value) => value + 1)}>Reintentar</button></p>}
      {!data && !error && <p className="mt-3 text-sm text-slate-500">Calculando…</p>}
      {data && !data.ventas && <p className="mt-3 text-sm text-slate-500">No hay ventas con costo en este período.</p>}
      {data?.ventas > 0 && escenario && (
        <>
          <div role="group" aria-label="Valor de las compras" className="mt-4 inline-flex flex-wrap rounded-lg border border-slate-300 p-0.5 text-sm">
            {CASOS.map(([id, nombre]) => <button key={id} type="button" aria-pressed={caso === id} onClick={() => setCaso(id)} className={`rounded-md px-3 py-1.5 ${caso === id ? 'bg-slate-900 font-semibold text-white' : 'text-slate-700 hover:bg-slate-50'}`}>{nombre}</button>)}
          </div>
          {mejor && (
            <div className={`mt-4 max-w-3xl rounded-xl border p-4 ${mejor.ganancia < 0 ? 'border-red-300 bg-red-50' : 'border-emerald-300 bg-emerald-50'}`}>
              <p className="text-base text-slate-900">De los regímenes que te corresponden, el que más te deja es <strong>{NOMBRES[mejor.id][0]}</strong>: pagarías {soles(mejor.total)} y {queda(mejor.ganancia)}.</p>
              <p className="mt-1 text-sm text-slate-700">Antes de impuestos ganaste {soles(data.gananciaBruta)}.{mejorOtro ? ` ${caso === 'declarado' ? 'Declarando lo que pagaste' : 'Con lo declarado hoy'}, ${queda(mejorOtro.ganancia)}.` : ''}</p>
            </div>
          )}
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-sm">
              <thead><tr className="border-b border-slate-200 text-slate-500"><th className="p-2 font-medium">Régimen</th><th className="p-2 text-right font-medium">IGV y aduana</th><th className="p-2 text-right font-medium">Impuesto a la renta</th><th className="p-2 text-right font-medium">Total a SUNAT</th><th className="p-2 text-right font-medium">Te quedaría</th></tr></thead>
              <tbody>
                <tr className="border-b border-slate-100 align-top text-slate-500">
                  <td className="p-2"><div className="font-medium">Nuevo RUS</div><div className="text-xs">No te corresponde: no permite importar{data.nuevoRus.superaLimite ? ' y vendes más de S/ 8,000 al mes' : ''}.</div></td>
                  <td className="p-2 text-right" colSpan={4}>No aplica</td>
                </tr>
                {escenario.regimenes.map((row) => (
                  <tr key={row.id} className={`border-b border-slate-100 align-top ${row.id === escenario.mejor ? 'bg-emerald-50' : ''} ${row.corresponde ? 'text-slate-900' : 'text-slate-500'}`}>
                    <td className="p-2"><div className="font-medium">{NOMBRES[row.id][0]}</div><div className="text-xs text-slate-500">{NOMBRES[row.id][1]}</div>{row.motivos.map((motivo) => <div key={motivo} className="mt-1 max-w-sm text-xs text-amber-800">No te corresponde. {motivo}</div>)}</td>
                    <td className="p-2 text-right tabular-nums">{soles(row.total - row.renta)}</td>
                    <td className="p-2 text-right tabular-nums">{soles(row.renta)}</td>
                    <td className="p-2 text-right font-semibold tabular-nums">{soles(row.total)}</td>
                    <td className={`p-2 text-right font-semibold tabular-nums ${row.ganancia < 0 ? 'text-red-700' : ''}`}>{soles(row.ganancia)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <details className="mt-4 max-w-3xl text-sm">
            <summary className="cursor-pointer font-medium text-slate-700">Ver la cuenta del IGV y de la utilidad</summary>
            <dl className="mt-2 divide-y divide-slate-100">
              {[
                ['Vendiste, con IGV incluido en el precio', data.ventas],
                ['IGV dentro de tus ventas (18%)', escenario.igvVentas],
                ['Arancel de importación (4%)', escenario.arancel],
                ['IGV pagado en aduana al importar', escenario.igvImportacion],
                ['IGV de tus compras que descuentas', -escenario.igvCredito],
                ['IGV que faltaría pagar por tus ventas', escenario.igvPorPagar],
                ...(escenario.saldoAFavor ? [['IGV a favor para el mes siguiente', escenario.saldoAFavor]] : []),
                ['Costo que podrías sustentar', escenario.costoSustentado],
                ['Utilidad para SUNAT', escenario.utilidadFiscal],
                ...escenario.regimenes.filter((row) => row.adelantoMensual != null).map((row) => [`Adelantos mensuales de renta en ${NOMBRES[row.id][0]}`, row.adelantoMensual]),
              ].map(([nombre, valor]) => <div key={nombre} className="flex justify-between gap-4 py-1.5"><dt className="text-slate-600">{nombre}</dt><dd className="tabular-nums text-slate-950">{soles(valor)}</dd></div>)}
            </dl>
            <p className="mt-2 text-xs text-slate-500">Los adelantos se descuentan del impuesto a la renta del año; no son un pago adicional.</p>
          </details>
          {data.ventasSinCosto > 0 && <p className="mt-3 text-sm text-amber-800">Ventas sin costo que no entran en la cuenta: {data.ventasSinCosto}.</p>}
          {sinUit.length > 0 && <p className="mt-3 text-sm text-amber-800">Todavía no está cargada la UIT de {sinUit.join(', ')}; se usó la última conocida.</p>}
          <ul className="mt-4 max-w-3xl list-disc space-y-1 pl-5 text-xs text-slate-500">
            <li>Supone que tu precio ya incluye el IGV, que emites comprobante por todo y que las importaciones y envíos están a nombre de tu RUC.</li>
            <li>El valor declarado debe ser lo que realmente pagaste. Lo que no está declarado no se puede descontar, por eso la utilidad para SUNAT sale más alta.</li>
            <li>Cuenta el IGV y el costo de lo vendido en el período. En la declaración mensual se descuentan las compras de ese mes, así que el pago de cada mes puede variar.</li>
            <li>No resta otros gastos del negocio ni percepciones de aduana. En un solo mes reparte el tramo del 10% entre 12. Confírmalo con tu contador.</li>
          </ul>
        </>
      )}
    </section>
  );
}
