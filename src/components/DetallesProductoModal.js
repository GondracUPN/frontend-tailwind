// src/components/DetallesProductoModal.js
import React, { useState, useEffect } from 'react';
import FormProductoMacbook from './formParts/FormProductoMacbook';
import FormProductoIpad from './formParts/FormProductoIpad';
import FormProductoIphone from './formParts/FormProductoIphone';
import FormProductoWatch from './formParts/FormProductoWatch';
import FormProductoMacDesktop from './formParts/FormProductoMacDesktop';
import FormProductoAirpods from './formParts/FormProductoAirpods';
import { commercialSpecs } from '../utils/commercialSpecs';
import { formatAppleWatchName, formatProductModel } from '../utils/productName';
import FormProductoOtro from './formParts/FormProductoOtro';
import FormProductoAccessory from './formParts/FormProductoAccessory';
import { summarizeCompatibleModels } from '../utils/compatibleModels';
import api from '../api';
import { getProductos } from '../services/productosStore';
import { enqueueOperation } from '../services/backgroundOps';
import IncludedAccessories, { normalizeIncludedAccessories } from './IncludedAccessories';
import PagosVenta from './finanzas/PagosVenta';
import ReembolsosProducto from './finanzas/ReembolsosProducto';
import { sesionFinanciera } from '../services/finanzas';
import AnularVentaButton from './AnularVentaButton';

const PEDIDO_CLIENTS = ['Jorge', 'Rodrigo', 'Miguel', 'Carlos', 'Kenny', 'Sebastian', 'Williams'];
const OTHER_PEDIDO_SELLER = '__otro_nombre_pedido__';
const titleCaseName = (value) =>
  String(value || '')
    .trim()
    .replace(/\s+/g, ' ')
    .split(' ')
    .map((part) => (part ? part.charAt(0).toUpperCase() + part.slice(1).toLowerCase() : ''))
    .join(' ');
const pedidoSeller = (client) => {
  const name = titleCaseName(client);
  return name ? `Gonzalo (${name})` : '';
};
const pedidoClientFromSeller = (seller) => {
  const match = String(seller || '').trim().match(/^gonzalo\s*\(([^)]+)\)$/i);
  return match?.[1] ? match[1].trim() : '';
};

export default function DetallesProductoModal({ producto, venta, productosAll = [], onClose, onSaved, onSaveOutside, onVentaAnulada, onReembolsoChanged }) {
  // ----- 1. Estado e inicializacion -----
  const [isEditing, setIsEditing] = useState(false);
  const [form, setForm] = useState({
    tipo: '',
    estado: '',
    vendedor: '',
    pedidoCliente: '',
    accesorios: [],        // ['Caja','Cubo','Cable'] o ['Todos']
    cantidad: 1,
    detalle: {},           // dinamico segun tipo
  });
  const [linkerOpen, setLinkerOpen] = useState(false);
  const [loadingLinker, setLoadingLinker] = useState(false);
  const [linkables, setLinkables] = useState([]);
  const [pendingLinkIds, setPendingLinkIds] = useState([]);
  const [vincularConList, setVincularConList] = useState([]);
  const [desvincularEnvio, setDesvincularEnvio] = useState(false);
  const [vinculados, setVinculados] = useState([]);

  // ----- 2. Cargar datos al montar / cambiar producto -----
  useEffect(() => {
    if (!producto) return;
    const productSeller = String(producto.vendedor || '').trim();
    const saleSeller = String(venta?.vendedor || '').trim();
    const effectiveSeller =
      pedidoClientFromSeller(saleSeller) && !pedidoClientFromSeller(productSeller)
        ? saleSeller
        : productSeller;
    const detalle = { ...(producto.detalle || {}) };
    if (detalle.tamanio && !detalle.tamano) {
      detalle.tamano = detalle.tamanio;
      delete detalle.tamanio;
    }
    if (!detalle.descripcionOtro) {
      detalle.descripcionOtro = detalle.descripcion || producto.descripcion || '';
    }
    setForm({
      tipo: producto.tipo,
      estado: producto.estado,
      vendedor: effectiveSeller,
      pedidoCliente: pedidoClientFromSeller(effectiveSeller),
      accesorios: Array.isArray(producto.accesorios) ? producto.accesorios : [],
      cantidad: producto.stockInicial || 1,
      detalle, // viene con 'id' -> se filtrar en handleSave
    });
    setIsEditing(false);
    setVincularConList([]);
    setPendingLinkIds([]);
    setDesvincularEnvio(false);
    setLinkerOpen(false);
    // Construir lista de vinculados con los datos mas frescos disponibles
    const base = Array.isArray(productosAll)
      ? productosAll.filter((p) => p.envioGrupoId && p.envioGrupoId === producto.envioGrupoId && p.id !== producto.id)
      : [];
    setVinculados(base);
    // Si no tenemos otros datos y hay grupo, intentar refrescar
    if ((!base.length || base.length === 1) && producto.envioGrupoId) {
      // Usa la lista compartida (caché + petición en curso) en vez de otra descarga completa.
      getProductos().then((res) => {
        const data = res?.data || res || [];
        if (Array.isArray(data)) {
          const newer = data.filter((p) => p.envioGrupoId && p.envioGrupoId === producto.envioGrupoId && p.id !== producto.id);
          if (newer.length) setVinculados(newer);
        }
      }).catch(() => {});
    }
  }, [producto, productosAll, venta?.vendedor]);

  // ----- 3. Handlers genericos -----
  const handleMainChange = (field, value) =>
    setForm(f => ({ ...f, [field]: value }));
  const handleSellerChange = (value) => {
    if (value === OTHER_PEDIDO_SELLER) {
      setForm((f) => ({
        ...f,
        vendedor: f.pedidoCliente?.trim() ? pedidoSeller(f.pedidoCliente) : OTHER_PEDIDO_SELLER,
      }));
      return;
    }
    setForm((f) => ({
      ...f,
      vendedor: value,
      pedidoCliente: pedidoClientFromSeller(value),
    }));
  };
  const handlePedidoClientChange = (value) => {
    setForm((f) => ({
      ...f,
      pedidoCliente: value,
      vendedor: value.trim() ? pedidoSeller(value) : OTHER_PEDIDO_SELLER,
    }));
  };

  const handleDetalleChange = (field, value) =>
    setForm(f => ({ ...f, detalle: { ...f.detalle, [field]: value } }));

  const sellerOptions = [
    { value: '', label: 'Selecciona' },
    { value: 'Gonzalo', label: 'Gonzalo' },
    { value: 'Renato', label: 'Renato' },
    { value: 'ambos', label: 'Ambos' },
    ...PEDIDO_CLIENTS.map((client) => ({
      value: pedidoSeller(client),
      label: pedidoSeller(client),
    })),
    { value: OTHER_PEDIDO_SELLER, label: 'Otro nombre' },
  ];
  const currentSeller = String(form.vendedor || '').trim();
  const currentPedidoClient = pedidoClientFromSeller(currentSeller);
  const isKnownSeller = sellerOptions.some((opt) => opt.value === currentSeller);
  const sellerSelectValue = currentSeller && isKnownSeller
    ? currentSeller
    : currentPedidoClient
      ? OTHER_PEDIDO_SELLER
      : currentSeller;
  const showOtherPedidoInput = sellerSelectValue === OTHER_PEDIDO_SELLER;

  // ----- 4. Guardar cambios (PATCH) -----
  const handleSave = async () => {
    if (form.tipo === 'accesorios' && !String(form.detalle?.modelo || '').trim()) {
      alert('Selecciona el modelo del accesorio.');
      return;
    }
    if (form.tipo === 'accesorios' && (!Number.isInteger(Number(form.cantidad)) || Number(form.cantidad) < 1)) {
      alert('La cantidad comprada debe ser un número entero mayor o igual a 1.');
      return;
    }
    // Normaliza accesorios para backend
    const accesorios = normalizeIncludedAccessories(form.tipo, form.accesorios, form.detalle?.modelo, form.estado);

    // Lista blanca de campos permitidos en 'detalle' (sin 'id')
    const cleanDetalle = Object.fromEntries(
      Object.entries(form.detalle || {}).filter(([k]) =>
        k !== 'id' && (k !== 'modelosCompatibles' || form.tipo === 'accesorios'))
    );
    // payload completo con todos los campos editables (sin 'detalle.id')
    const pedidoNombre = String(form.pedidoCliente || '').trim();
    const vendedorPayload = pedidoNombre
      ? pedidoSeller(pedidoNombre)
      : (form.vendedor === OTHER_PEDIDO_SELLER ? null : form.vendedor?.trim() || null);
    const payload = { tipo: form.tipo, estado: form.estado, vendedor: vendedorPayload, accesorios, detalle: cleanDetalle };
    if (form.tipo === 'accesorios') payload.cantidad = Number(form.cantidad);
    const primaryLink = Array.isArray(vincularConList) ? vincularConList[0] : null;
    const extraLinks = Array.isArray(vincularConList) ? vincularConList.slice(1) : [];
    if (primaryLink) payload.vincularCon = Number(primaryLink);
    if (desvincularEnvio) payload.desvincularEnvio = true;

    if (onSaveOutside) {
      // El padre encola el guardado (PATCH + vínculos extra) y el modal se cierra al instante.
      onSaveOutside(producto.id, payload, { extraLinks });
      onClose?.();
      return;
    }

    const productoId = producto.id;
    enqueueOperation({
      label: `Editar MS-${producto.codigoInventario || productoId}`,
      lockKey: `producto:${productoId}`,
      run: async (state) => {
        if (!state.updated) {
          const res = await api.patch('/productos/' + productoId, payload);
          state.updated = res?.data ?? res;
        }
        const baseId = state.updated?.id || productoId;
        if (extraLinks.length) await Promise.allSettled(extraLinks.map((id) => api.patch(`/productos/${id}`, { vincularCon: baseId })));
        return state.updated;
      },
      onSuccess: (updated) => {
        onSaved?.(updated);
        window.dispatchEvent(new CustomEvent('productos-updated', { detail: { producto: updated, source: 'background-save' } }));
      },
    });
    setIsEditing(false);
  };

  // ----- 5. Renderizado -----
  if (!producto) return null;
  const getLastTrackingEstado = (p) => {
    const trk = Array.isArray(p?.tracking) ? [...p.tracking] : [];
    if (!trk.length) return '';
    trk.sort((a, b) => {
      if (a.createdAt && b.createdAt) {
        return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      }
      return (b.id || 0) - (a.id || 0);
    });
    return String(trk[0]?.estado || '').toLowerCase();
  };

  const getCasilleroActual = () => {
    const trk = Array.isArray(producto?.tracking) ? [...producto.tracking] : [];
    if (!trk.length) return '';
    trk.sort((a, b) => {
      if (a.createdAt && b.createdAt) {
        return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      }
      return (b.id || 0) - (a.id || 0);
    });
    return trk[0]?.casillero || '';
  };
  const accessoryCode = Number(producto.codigoInventario || producto.id);
  const accessoryLots = String(producto.tipo || '').toLowerCase() === 'accesorios'
    ? (productosAll || []).filter((item) =>
        String(item?.tipo || '').toLowerCase() === 'accesorios'
        && Number(item.codigoInventario || item.id) === accessoryCode)
    : [];
  const accessoryPurchasedUnits = Math.max(1, accessoryLots.reduce(
    (sum, item) => sum + Math.max(0, Number(item.stockInicial || 0)),
    0,
  ));
  const accessoryGroupCost = accessoryLots.reduce(
    (sum, item) => sum + Number(item.valor?.costoTotalProrrateado ?? item.valor?.costoTotal ?? 0),
    0,
  );

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50">
      <div className="bg-white w-full sm:max-w-3xl rounded-xl shadow-lg p-6 relative mx-4 max-h-[90vh] overflow-y-auto">
        {/* Cerrar modal */}
        <button className="absolute top-3 right-3 w-10 h-10 flex items-center justify-center text-2xl font-bold text-gray-600 hover:text-gray-900 rounded-full hover:bg-gray-100" onClick={onClose} aria-label="Cerrar">&times;</button>

        {!isEditing ? (
          <>
            {/* --- Vista solo lectura --- */}
            <h2 className="text-2xl font-semibold mb-4">
              {String(producto.tipo || '').toLowerCase() === 'watch'
                ? formatAppleWatchName(producto.detalle)
                : producto.tipo}
            </h2>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mb-6">
              <section>
                <h3 className="font-medium mb-2">Especificaciones</h3>
                <ul className="list-disc list-inside text-gray-700 space-y-1">
                  {Object.entries(producto.detalle || {})
                    .filter(([k, v]) => k !== 'id'
                      && (k !== 'modelosCompatibles' || String(producto.tipo || '').toLowerCase() === 'accesorios')
                      && (Array.isArray(v) ? v.length > 0 : Boolean(v)))
                    .map(([k, v]) => (
                      <li key={k}>
                        <span className="capitalize">
                          {k.replace(/([A-Z])/g, ' $1')}:
                        </span>{' '}
                        {k === 'modelosCompatibles' ? summarizeCompatibleModels(v) : Array.isArray(v) ? v.join(', ') : v}
                      </li>
                    ))}
                </ul>
                {String(producto.tipo || '').toLowerCase() === 'accesorios' && (
                  <div className="mt-4 rounded-lg border border-indigo-200 bg-indigo-50 p-3 text-sm">
                    <div><strong>{producto.stockActual ?? 0}</strong> unidades disponibles</div>
                    <div className="mt-1 text-gray-600">Compra registrada: {producto.stockInicial ?? 1} unidades</div>
                    <div className="mt-1 text-gray-600">
                      Costo promedio del código MS-{accessoryCode}: <strong>S/ {(
                        accessoryGroupCost / accessoryPurchasedUnits
                      ).toFixed(2)}</strong> por unidad
                    </div>
                  </div>
                )}
              </section>

              <section className="md:border-l md:pl-4">
                <h3 className="font-medium mb-2">Envio compartido</h3>
                <p className="text-sm text-gray-700 mb-2">
                  Vendedor: <span className="font-medium">{form.vendedor && form.vendedor !== OTHER_PEDIDO_SELLER ? form.vendedor : (producto.vendedor || 'Sin asignar')}</span>
                </p>
                {producto.envioGrupoId ? (
                  <>
                    <p className="text-sm text-gray-700">En grupo con {vinculados.length} producto(s)</p>
                    {vinculados.length > 0 ? (
                      <ul className="list-disc list-inside text-gray-700 space-y-2 mt-2">
                        {vinculados.map((v) => {
                          const d = v.detalle || {};
                          const accesorios = Array.isArray(v.accesorios) ? v.accesorios.join(', ') : 'N/A';
                          const specs = commercialSpecs(v.tipo, d).join(' | ');
                          return (
                            <li key={v.id}>
                              <div className="text-sm font-medium">#{v.id} - {formatProductModel(v.tipo, d)}</div>
                              <div className="text-xs text-gray-600">{specs || 'Sin especificaciones'}</div>
                              <div className="text-xs text-gray-600">Accesorios: {accesorios || 'N/A'}</div>
                            </li>
                          );
                        })}
                      </ul>
                    ) : (
                      <p className="text-sm text-gray-500 mt-1">Solo este producto esta en el grupo.</p>
                    )}
                  </>
                ) : (
                  <p className="text-sm text-gray-500">Sin grupo de envio.</p>
                )}
              </section>
            </div>

            {sesionFinanciera().esAdmin && (
              <div className="mb-6 space-y-3">
                {venta?.id && (
                  <details open className="rounded-xl border border-slate-200 p-3">
                    <summary className="cursor-pointer text-sm font-semibold text-slate-900">Pagos y cobros de la venta</summary>
                    <div className="mt-3"><PagosVenta ventaId={venta.id} compact /></div>
                    <div className="mt-3 flex justify-end">
                      <AnularVentaButton venta={venta} onAnulada={(anulada) => { onVentaAnulada?.(anulada); onClose?.(); }} />
                    </div>
                  </details>
                )}
                <details className="rounded-xl border border-slate-200 p-3" open={Boolean(producto.cierreMotivo)}>
                  <summary className="cursor-pointer text-sm font-semibold text-slate-900">Reclamos</summary>
                  <div className="mt-3"><ReembolsosProducto producto={producto} onChanged={onReembolsoChanged}
                    clientePedido={venta?.id ? (pedidoClientFromSeller(venta?.vendedor) || pedidoClientFromSeller(producto.vendedor)) : ''} /></div>
                </details>
              </div>
            )}

            <div className="flex justify-end space-x-2">
              <button
                className="bg-blue-600 text-white px-4 py-2 rounded hover:bg-blue-700"
                onClick={() => setIsEditing(true)}
              >
                Editar
              </button>
              <button
                className="bg-gray-300 text-gray-800 px-4 py-2 rounded hover:bg-gray-400"
                onClick={onClose}
              >
                Cerrar
              </button>
            </div>
          </>
        ) : (
          <>
            {/* --- Vista edicion --- */}
            <h2 className="text-2xl font-semibold mb-4">Editar Producto</h2>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {/* Columna 1: tipo, detalle, estado, accesorios */}
              <div className="space-y-4">
                <div>
                  <label className="block font-medium">Tipo</label>
                  <select
                    className="w-full border p-2 rounded focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
                    value={form.tipo}
                    onChange={e => handleMainChange('tipo', e.target.value)}
                  >
                    <option value="">Selecciona</option>
                    <option value="macbook">Macbook</option>
                    <option value="ipad">iPad</option>
                    <option value="iphone">iPhone</option>
                    <option value="watch">Apple Watch</option>
                    <option value="macmini">Mac mini</option>
                    <option value="imac">iMac</option>
                    <option value="airpods">AirPods</option>
                    <option value="accesorios">Accesorios</option>
                    <option value="otro">Otro</option>
                  </select>
                </div>

                {form.tipo === 'macbook' && (
                  <FormProductoMacbook detalle={form.detalle} onChange={handleDetalleChange} />
                )}
                {form.tipo === 'ipad' && (
                  <FormProductoIpad detalle={form.detalle} onChange={handleDetalleChange} />
                )}
                {form.tipo === 'iphone' && (
                  <FormProductoIphone detalle={form.detalle} onChange={handleDetalleChange} />
                )}
                {form.tipo === 'watch' && (
                  <FormProductoWatch detalle={form.detalle} onChange={handleDetalleChange} />
                )}
                {form.tipo === 'otro' && (
                  <FormProductoOtro
                    value={form.detalle?.descripcionOtro || ''}
                    onChange={v => handleDetalleChange('descripcionOtro', v)}
                  />
                )}
                {form.tipo === 'macmini' && <FormProductoMacDesktop tipo="macmini" detalle={form.detalle} onChange={handleDetalleChange} />}
                {form.tipo === 'imac' && <FormProductoMacDesktop tipo="imac" detalle={form.detalle} onChange={handleDetalleChange} />}
                {form.tipo === 'airpods' && <FormProductoAirpods detalle={form.detalle} onChange={handleDetalleChange} />}
                {form.tipo === 'accesorios' && <FormProductoAccessory detalle={form.detalle} cantidad={form.cantidad} onDetalleChange={handleDetalleChange} onCantidadChange={(value) => handleMainChange('cantidad', value)} currentStock={{ initial: producto.stockInicial, current: producto.stockActual }} />}

                <div className={form.tipo === 'iphone' ? 'grid grid-cols-1 sm:grid-cols-2 gap-3' : ''}>
                  <div>
                    <label className="block font-medium">Estado</label>
                    <select
                      className="w-full border p-2 rounded focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
                      value={form.estado}
                      onChange={e => handleMainChange('estado', e.target.value)}
                    >
                      <option value="">Selecciona</option>
                      <option value="nuevo">Nuevo</option>
                      <option value="open_box">Open Box</option>
                      <option value="usado">Usado</option>
                      <option value="reacondicionado">Reacondicionado</option>
                      <option value="roto">Roto</option>
                    </select>
                  </div>
                  {form.tipo === 'iphone' && (
                    <div>
                      <label className="block font-medium">eSIM</label>
                      <select
                        className="w-full border p-2 rounded focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
                        value={form.detalle?.esim || ''}
                        onChange={e => handleDetalleChange('esim', e.target.value)}
                      >
                        <option value="">Selecciona</option>
                        <option value="Si">Si</option>
                        <option value="No">No</option>
                      </select>
                    </div>
                  )}
                </div>

                <IncludedAccessories type={form.tipo} model={form.detalle?.modelo} state={form.estado} value={form.accesorios} onChange={(accesorios) => setForm((current) => ({ ...current, accesorios }))} />
              </div>

              {/* Columna 2: Vinculacion */}
              <div className="space-y-4">
                <div className="border rounded-lg p-3 bg-gray-50/70 space-y-2">
                  <div className="flex items-center justify-between">
                    <div className="flex flex-col">
                      <span className="font-medium">Vincular envio (mismo casillero)</span>
                      {producto?.envioGrupoId && (
                        <span className="text-xs text-gray-600">Grupo: {producto.envioGrupoId}</span>
                      )}
                      {vinculados.length > 0 && (
                        <span className="text-xs text-gray-600">
                          Vinculado con: {vinculados.map((v) => `#${v.id}`).join(', ')}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      className="px-3 py-2 rounded border text-sm bg-white hover:bg-gray-100"
                      onClick={async () => {
                        if (!linkerOpen) {
                          try {
                            setLoadingLinker(true);
                            const res = await api.get('/productos');
                            const data = res?.data || res || [];
                            const allowed = new Set(['comprado_sin_tracking','comprado_en_camino','en_eshopex']);
                            const casActual = getCasilleroActual();
                            const filtered = (Array.isArray(data) ? data : []).filter((p) => {
                              if (!allowed.has(getLastTrackingEstado(p))) return false;
                              const casP = Array.isArray(p?.tracking) && p.tracking[0]?.casillero ? p.tracking[0].casillero : '';
                              if (casActual && casP && casActual !== casP) return false;
                              if (p.id === producto.id) return false;
                              return true;
                            });
                            setLinkables(filtered);
                          } catch (err) {
                            console.error('No se pudieron cargar productos para vincular', err);
                            alert('No se pudieron cargar productos elegibles para vincular.');
                          } finally {
                            setLoadingLinker(false);
                          }
                        }
                        setLinkerOpen((v) => !v);
                      }}
                    >
                      {linkerOpen ? 'Cerrar lista' : (producto?.envioGrupoId ? 'Agregar vinculo' : 'Vincular producto')}
                    </button>
                    {producto?.envioGrupoId && (
                      <button
                        type="button"
                        className="px-3 py-2 rounded border text-sm bg-white hover:bg-gray-100 text-red-600 border-red-200"
                        onClick={() => {
                          setDesvincularEnvio(true);
                          setVincularConList([]);
                          setPendingLinkIds([]);
                          setLinkerOpen(false);
                        }}
                      >
                        Desvincular
                      </button>
                    )}
                    {Array.isArray(vincularConList) && vincularConList.length > 0 && !desvincularEnvio && (
                      <div className="flex flex-wrap gap-1">
                        {vincularConList.map((id) => (
                          <span key={id} className="text-xs bg-indigo-50 border border-indigo-200 text-indigo-700 px-2 py-1 rounded">
                            Seleccionado: #{id}
                          </span>
                        ))}
                      </div>
                    )}
                    {desvincularEnvio && (
                      <span className="text-sm text-amber-600">Se desvinculara al guardar.</span>
                    )}
                  </div>
                  {linkerOpen && (
                    <div className="mt-2 space-y-2">
                      <div className="border rounded bg-white p-2 space-y-2 max-h-56 overflow-auto">
                        {loadingLinker && <div className="text-sm text-gray-500">Cargando opciones </div>}
                        {!loadingLinker && linkables.length === 0 && (
                          <div className="text-sm text-gray-500">No hay productos elegibles.</div>
                        )}
                        {!loadingLinker && linkables.map((p) => {
                          const d = p.detalle || {};
                          const checked = pendingLinkIds.includes(p.id);
                          const locked = producto?.envioGrupoId ? (p.envioGrupoId && p.envioGrupoId !== producto.envioGrupoId) : false;
                          const inCurrentGroup = producto?.envioGrupoId && p.envioGrupoId === producto.envioGrupoId;
                          const disabled = locked || inCurrentGroup;
                          return (
                            <label
                              key={`link-${p.id}`}
                              className={`flex flex-col gap-0.5 border rounded p-2 cursor-pointer ${checked ? 'border-indigo-500 bg-indigo-50' : 'border-gray-200 hover:border-indigo-200'} ${disabled ? 'opacity-50 cursor-not-allowed bg-gray-50' : ''}`}
                            >
                              <div className="flex items-center justify-between">
                                <div className="font-medium text-sm">#{p.id}   {formatProductModel(p.tipo, d)}</div>
                                <input
                                  type="checkbox"
                                  name="link-product"
                                  checked={checked}
                                  disabled={disabled}
                                  onChange={() => {
                                    if (disabled) return;
                                    setPendingLinkIds((prev) =>
                                      prev.includes(p.id) ? prev.filter((id) => id !== p.id) : [...prev, p.id]
                                    );
                                  }}
                                />
                              </div>
                              <div className="text-xs text-gray-600">
                                {[d.almacenamiento, d.conexion, p.estado].filter(Boolean).join('   ')}
                              </div>
                              <div className="text-xs text-gray-500">
                                Casillero: {p.tracking?.[0]?.casillero || 'N/A'}   Tracking: {getLastTrackingEstado(p) || 'N/A'}
                                {inCurrentGroup && <span className="ml-1 text-gray-600">(Vinculado actual)</span>}{locked && <span className="ml-1 text-amber-600">(Ya en grupo)</span>}
                              </div>
                            </label>
                          );
                        })}
                      </div>
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          className="px-3 py-1.5 rounded border text-sm bg-white hover:bg-gray-100"
                          onClick={() => { setLinkerOpen(false); setPendingLinkIds([]); }}
                        >
                          Cancelar
                        </button>
                        <button
                          type="button"
                          className="px-3 py-1.5 rounded text-sm text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50"
                          disabled={!pendingLinkIds.length}
                          onClick={() => {
                            setVincularConList(pendingLinkIds);
                            setDesvincularEnvio(false);
                            setLinkerOpen(false);
                          }}
                        >
                          Aceptar
                        </button>
                      </div>
                    </div>
                  )}
                </div>
                <div>
                  <label className="block font-medium">Vendedor</label>
                  <select
                    className="w-full border p-2 rounded focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
                    value={sellerSelectValue}
                    onChange={e => handleSellerChange(e.target.value)}
                  >
                    {sellerOptions.map((opt) => (
                      <option key={opt.label} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                  {showOtherPedidoInput && (
                    <>
                      <label className="block text-sm font-medium mt-3 mb-1">Nombre del cliente</label>
                      <input
                        type="text"
                        className="w-full border p-2 rounded focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
                        value={form.pedidoCliente || ''}
                        onChange={e => handlePedidoClientChange(e.target.value)}
                        placeholder="Escribe el nombre"
                      />
                    </>
                  )}
                </div>
              </div>
            </div>

            <div className="text-right mt-6 space-x-2">
              <button
                className="bg-blue-600 text-white px-6 py-2 rounded hover:bg-blue-700"
                onClick={handleSave}
              >
                Guardar cambios
              </button>
              <button
                className="bg-gray-300 text-gray-800 px-6 py-2 rounded hover:bg-gray-400"
                onClick={() => setIsEditing(false)}
              >
                Cancelar
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}












