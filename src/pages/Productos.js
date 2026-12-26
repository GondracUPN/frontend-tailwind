import { getProductos, subscribeProductos } from '../services/productosStore';
import { recargarAlEstarVisible } from '../utils/vistaActiva';
import { setStoredValue, removeStoredValue, subscribeStorage } from '../utils/storageEvents';
// src/pages/Productos.js
import useAccionEnCurso from '../hooks/useAccionEnCurso';
import React, { Suspense, lazy, useState, useEffect, useCallback, useRef } from 'react';
import { ActionButton, PageHeader, StatCard, Disclosure, LoadingState, ErrorState, formatDisplayMoney } from '../components/ui/VisualUI';
import api from '../api';  // cliente fetch centralizado
import { notifySalesChanged } from '../utils/salesSync';
import { enqueueOperation } from '../services/backgroundOps';
import { subscribeEshopexProgress } from '../services/eshopexProgress';
import { showsRam } from '../utils/commercialSpecs';
import { notifyGastosChanged } from '../utils/gastosSync';
import ResumenCasilleros from '../components/ResumenCasilleros';
import ProductToolbar from '../components/productos/ProductToolbar';
import { FiEdit2, FiTrash2 } from 'react-icons/fi';
import { formatAppleWatchName, formatProductModel } from '../utils/productName';
import { accessoryCategoryForModel } from '../utils/accessoryModels';
import { costoNetoProducto, reembolsoUsd } from '../utils/costoProducto';
import CatalogSalesPending from '../components/CatalogSalesPending';
import EntregaControl from '../components/EntregaControl';
import { cuerpoEntrega, entregaValida } from '../utils/entrega';

const ModalProducto = lazy(() => import('../components/ModalProducto'));
const DetallesProductoModal = lazy(() => import('../components/DetallesProductoModal'));
const ModalCostos = lazy(() => import('../components/ModalCostos'));
const ModalTracking = lazy(() => import('../components/ModalTracking'));
const ModalCasillero = lazy(() => import('../components/ModalCasillero'));
const ModalVenta = lazy(() => import('../components/ModalVenta'));
const ConstanciaReclamo = lazy(() => import('../components/ConstanciaReclamo'));
const ModalFotos = lazy(() => import('../components/ModalFotos'));
const ModalFotosManual = lazy(() => import('../components/ModalFotosManual'));
const ModalMarcaAgua = lazy(() => import('../components/ModalMarcaAgua'));
const ModalSnImeiScanner = lazy(() => import('../components/ModalSnImeiScanner'));
const ModalCalculadora = lazy(() => import('../components/ModalCalculadora'));
const ModalDec = lazy(() => import('../components/ModalDec'));
const ModalFacu = lazy(() => import('../components/ModalFacu'));
const ModalAdelantarTipo = lazy(() => import('../components/ModalAdelantarTipo'));
const ModalAdelantoCreate = lazy(() => import('../components/ModalAdelantoCreate'));
const ModalAdelantoDetalle = lazy(() => import('../components/ModalAdelantoDetalle'));
const ModalAdelantoCompletar = lazy(() => import('../components/ModalAdelantoCompletar'));
const ModalVentaMensaje = lazy(() => import('../components/ModalVentaMensaje'));

const CACHE_KEY = 'productos:cache:v3';
export const isLegacySimpleAccessory = (product) => {
  if (String(product?.tipo || '').toLowerCase() !== 'accesorios' || product?.vendedor || product?.envioGrupoId) return false;
  if (product?.valor?.valorDec == null || product?.valor?.peso == null) return false;
  if (Number(product?.valor?.valorDec) !== 0 || Number(product?.valor?.peso) !== 0) return false;
  const tracking = Array.isArray(product?.tracking) ? product.tracking : [];
  return tracking.length === 1
    && tracking[0]?.estado === 'comprado_sin_tracking'
    && !tracking[0]?.trackingUsa
    && !tracking[0]?.trackingEshop
    && !tracking[0]?.casillero;
};
export const purchaseYear = (product) => {
  const raw = product?.valor?.fechaCompra || product?.valor?.fecha_compra || product?.fechaCompra || '';
  const match = String(raw).match(/^(\d{4})/);
  return match ? match[1] : null;
};

export const onlyProducts = (items) => (Array.isArray(items) ? items : [])
  .filter((product) => !product?.soloInventario && !isLegacySimpleAccessory(product));
export const esPerdidoReembolso = product => ['perdido', 'cancelado', 'no_comercializable'].includes(product?.cierreMotivo);
const CACHE_TTL_MS = 2 * 60 * 1000; // 2 minutos para revalidar
const ESHOPEX_BG_TRIGGER_KEY = 'eshopex-carga-trigger-ts';
const ESHOPEX_BG_REQUESTED_KEY = 'eshopex-carga-requested';
const ESHOPEX_BG_OPEN_MODAL_KEY = 'eshopex-carga-open-modal';
const ESHOPEX_BG_COUNT_KEY = 'eshopex-carga-pendientes-count';
const INVENTARIO_RECOJO_DIAS = 7;
const PRODUCT_TYPE_OPTIONS = ['macbook', 'macmini', 'imac', 'airpods', 'watch', 'accesorios', 'ipad', 'iphone', 'otro'];
const PRODUCT_TYPE_LABELS = {
  macbook: 'MacBook',
  macmini: 'Mac mini',
  imac: 'iMac',
  airpods: 'AirPods',
  watch: 'Apple Watch',
  accesorios: 'Accesorios',
  ipad: 'iPad',
  iphone: 'iPhone',
  otro: 'Otros',
};
const PRODUCT_STATE_LABELS = {
  nuevo: 'Nuevo',
  usado: 'Usado',
  open_box: 'Box',
};
const PERSONAL_SHIPPING_RATES = [
  { maxKg: 0.5, price: 31.79 }, { maxKg: 1, price: 56.19 },
  { maxKg: 1.5, price: 75.86 }, { maxKg: 2, price: 91.86 },
  { maxKg: 2.5, price: 112.53 }, { maxKg: 3, price: 122.53 },
  { maxKg: 3.5, price: 133.20 }, { maxKg: 4, price: 143.20 },
  { maxKg: 4.5, price: 153.87 }, { maxKg: 5, price: 163.87 },
  { maxKg: 5.5, price: 174.54 }, { maxKg: 6, price: 184.54 },
  { maxKg: 6.5, price: 195.21 }, { maxKg: 7, price: 205.21 },
  { maxKg: 7.5, price: 215.88 }, { maxKg: 8, price: 225.88 },
  { maxKg: 8.5, price: 236.55 }, { maxKg: 9, price: 246.55 },
  { maxKg: 9.5, price: 257.22 }, { maxKg: 10, price: 267.22 },
];
export const calculatePersonalShipping = (rawWeight, rawDec = 0) => {
  const weight = Number(String(rawWeight ?? '').replace(',', '.'));
  if (!Number.isFinite(weight) || weight <= 0) return 0;
  const hundredths = Math.round(weight * 100);
  const tenths = Math.floor(hundredths / 10);
  const roundedWeight = (hundredths - tenths * 10 <= 5 ? tenths : tenths + 1) / 10;
  const rate = PERSONAL_SHIPPING_RATES.find(({ maxKg }) => roundedWeight <= maxKg);
  const gross = rate
    ? rate.price
    : PERSONAL_SHIPPING_RATES[PERSONAL_SHIPPING_RATES.length - 1].price
      + Math.ceil((roundedWeight - 10) / 0.5) * 10.52;
  const promoBaseWeight = Math.min(roundedWeight, 3);
  const promoRate = PERSONAL_SHIPPING_RATES.find(({ maxKg }) => promoBaseWeight <= maxKg)?.price || 0;
  const discount = Math.min(Number((promoRate * 0.35).toFixed(2)), 41.99);
  const minimum = Number((PERSONAL_SHIPPING_RATES[0].price * 0.65).toFixed(2));
  const dec = Number(rawDec) || 0;
  const fees = dec <= 100 ? 23.50 : dec <= 200 ? 28.80 : dec <= 1000 ? 39.76 : 60.16;
  const insurance = dec <= 100 ? 8.86 : dec <= 200 ? 15.98 : 21.10;
  return Number((Math.max(minimum, gross - discount) + fees + insurance).toFixed(2));
};
const normalizeProductType = (value) => {
  const raw = String(value || '').trim().toLowerCase();
  const compact = raw.replace(/[\s_-]+/g, '');
  if (compact === 'applewatch' || compact === 'watch') return 'watch';
  if (compact === 'macmini') return 'macmini';
  if (compact === 'imac') return 'imac';
  if (compact === 'airpod' || compact === 'airpods') return 'airpods';
  return raw;
};
const mainAccessoryLabels = (values) => {
  const found = new Set();
  for (const value of Array.isArray(values) ? values : []) {
    const label = String(value || '').trim().toLowerCase();
    if (label === 'caja') found.add('Caja');
    else if (label.includes('cubo')) found.add('Cubo');
    else if (label.includes('cable')) found.add('Cable');
  }
  return ['Caja', 'Cubo', 'Cable'].filter((label) => found.has(label));
};
const accessoryTypeLabel = (product) => {
  const shortCategory = (value) => {
    const category = String(value || '').trim();
    if (category.toLowerCase() === 'apple pencil') return 'Pencil';
    if (category.toLowerCase() === 'magic keyboard') return 'MKeyboard';
    return category;
  };
  const category = String(product?.detalle?.gama || '').trim();
  if (category) return shortCategory(category);
  const model = String(product?.detalle?.modelo || '').trim();
  if (model) return shortCategory(accessoryCategoryForModel(model) || model);
  const detail = String(product?.detalle?.descripcionOtro || '').trim();
  return detail.split(/[-,(/]/)[0]?.trim() || 'Accesorio';
};
const displayProductCode = (product) => String(product?.tipo || '').toLowerCase() === 'accesorios'
  ? (product?.codigoInventario || product?.id)
  : product?.id;
export const filterProductsByCodeOrTracking = (products, query) => {
  const list = Array.isArray(products) ? products : [];
  const q = String(query || '').trim().toLowerCase();
  if (!q) return list;

  const compactQuery = q.replace(/[\s_-]+/g, '');
  const codeMatch = compactQuery.match(/^(?:ms(?:code)?|code)?(\d+)$/i);
  const requestedCode = codeMatch ? Number(codeMatch[1]) : null;
  const explicitCodeQuery = /^(?:ms(?:code)?|code)/i.test(compactQuery);
  const exactCodeExists = requestedCode != null
    && list.some((product) => Number(displayProductCode(product)) === requestedCode);

  // Un código existente tiene prioridad absoluta. Así "293" o "MS 293"
  // no coinciden también con números contenidos en los tracking.
  if (requestedCode != null && (explicitCodeQuery || exactCodeExists)) {
    return list.filter((product) => Number(displayProductCode(product)) === requestedCode);
  }

  // Con pocas cifras (p. ej. el "9" de una serie) cualquier tracking coincidiría: se exigen al menos 5.
  const digitsOnly = q.replace(/\D+/g, '');
  const qDigits = digitsOnly.length >= 5 ? digitsOnly : '';
  return list.filter((product) => {
    const tracking = product.tracking?.[0] || {};
    const usa = String(tracking.trackingUsa || '').trim().toLowerCase();
    const eshopex = String(tracking.trackingEshop || '').trim().toLowerCase();
    const usaDigits = usa.replace(/\D+/g, '');
    const eshopexDigits = eshopex.replace(/\D+/g, '');
    return Boolean(
      (usa && (usa.includes(q) || q.includes(usa)))
      || (eshopex && (eshopex.includes(q) || q.includes(eshopex)))
      || (qDigits && usaDigits && (usaDigits.includes(qDigits) || qDigits.includes(usaDigits)))
      || (qDigits && eshopexDigits && (eshopexDigits.includes(qDigits) || qDigits.includes(eshopexDigits)))
    );
  });
};
const isPickedUpTracking = (tracking) => (
  String(tracking?.estado || '').toLowerCase() === 'recogido' || Boolean(tracking?.fechaRecogido)
);
export const getRecojoPackageShippingCost = (pkg) => {
  const products = Array.isArray(pkg?.productos) && pkg.productos.length
    ? pkg.productos
    : (pkg?.product ? [pkg.product] : []);
  const seen = new Set();
  return Number(products.reduce((sum, product, index) => {
    const key = String(product?.id ?? `index-${index}`);
    if (seen.has(key)) return sum;
    seen.add(key);
    const value = product?.valor || {};
    const shipping = Number(value?.costoEnvioProrrateado ?? value?.costoEnvio ?? 0);
    return sum + (Number.isFinite(shipping) ? shipping : 0);
  }, 0).toFixed(2));
};
export const isEshopexAtBranch = (status) => (
  /EN\s*SUCURSAL/i.test(String(status || ''))
);
export const canPayEshopexPickup = ({ status, account }) => (
  Boolean(String(account || '').trim()) && isEshopexAtBranch(status)
);
const getEshopexGuideKeys = (value) => {
  const raw = String(value || '').trim();
  if (!raw) return [];
  const normalized = raw.toLowerCase().replace(/\s+/g, '');
  const digits = raw.replace(/\D+/g, '');
  return Array.from(new Set([raw, normalized, digits.length >= 6 ? digits : ''].filter(Boolean)));
};
const EMPTY_ESH_PROGRESS = {
  status: 'idle',
  total: 0,
  completed: 0,
  remaining: 0,
  currentAccount: '',
  currentCasillero: '',
  message: '',
  error: null,
};

const normalizeEshopexProgress = (raw) => {
  const total = Number(raw?.total || 0);
  const completed = Number(raw?.completed || 0);
  const remainingRaw = Number(raw?.remaining);
  const remaining = Number.isFinite(remainingRaw)
    ? Math.max(0, remainingRaw)
    : Math.max(0, total - completed);
  return {
    status: String(raw?.status || 'idle').toLowerCase(),
    total: Number.isFinite(total) ? Math.max(0, total) : 0,
    completed: Number.isFinite(completed) ? Math.max(0, completed) : 0,
    remaining,
    currentAccount: String(raw?.currentAccount || '').trim(),
    currentCasillero: String(raw?.currentCasillero || '').trim(),
    message: String(raw?.message || '').trim(),
    error: raw?.error ? String(raw.error) : null,
  };
};

const getEshopexReceptionSortTs = (value) => {
  const raw = String(value || '').trim();
  if (!raw || /^null$/i.test(raw)) return 0;
  const monthMap = {
    jan: 1, ene: 1,
    feb: 2,
    mar: 3,
    apr: 4, abr: 4,
    may: 5,
    jun: 6,
    jul: 7,
    aug: 8, ago: 8,
    sep: 9, set: 9,
    oct: 10,
    nov: 11,
    dec: 12, dic: 12,
  };
  const monMatch = raw.match(/([A-Za-z]{3,})\s*[-/ ]?\s*(\d{1,2})\s*[-/ ]?\s*(\d{2,4})/);
  if (monMatch) {
    const month = monthMap[monMatch[1].slice(0, 3).toLowerCase()];
    const day = Number(monMatch[2]);
    const year = Number(monMatch[3].length === 2 ? `20${monMatch[3]}` : monMatch[3]);
    if (month && day && year) return Date.UTC(year, month - 1, day);
  }
  const parts = raw.match(/\d+/g) || [];
  if (parts.length >= 3) {
    let year;
    let month;
    let day;
    if (parts[0].length === 4) {
      year = Number(parts[0]);
      month = Number(parts[1]);
      day = Number(parts[2]);
    } else {
      day = Number(parts[0]);
      month = Number(parts[1]);
      year = Number(parts[2].length === 2 ? `20${parts[2]}` : parts[2]);
    }
    if (year && month && day) return Date.UTC(year, month - 1, day);
  }
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) ? parsed : 0;
};

const readCache = () => {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
  if (!raw) return null;
  const parsed = JSON.parse(raw);
  if (!parsed?.ts) return null;
  return {
    productos: onlyProducts(parsed.productos),
    ventasMap: parsed.ventasMap && typeof parsed.ventasMap === 'object' ? parsed.ventasMap : {},
    adelantosMap: parsed.adelantosMap && typeof parsed.adelantosMap === 'object' ? parsed.adelantosMap : {},
    resumen: parsed.resumen || null,
    ts: parsed.ts,
  };
  } catch {
    return null;
  }
};

// "Deuda J": inicial del cliente para reconocer de quién es la deuda.
const etiquetaDeuda = (venta) => {
  const inicial = String(venta?.clienteNombre || '').trim().charAt(0).toUpperCase();
  return inicial ? `Deuda ${inicial}` : 'Deuda';
};

const writeCache = (productos, ventasMap, resumen, adelantosMap) => {
  try {
    setStoredValue(
      CACHE_KEY,
      JSON.stringify({
        productos: onlyProducts(productos),
        ventasMap,
        adelantosMap,
        resumen,
        ts: Date.now(),
      }),
    );
  } catch {
    /* ignore cache errors */
  }
};

const isPedidoSeller = (value) => /^gonzalo\s*\([^)]+\)$/i.test(String(value || '').trim());
const shouldSyncVentaSeller = (value) => {
  const raw = String(value || '').trim().toLowerCase();
  return !raw || raw === 'gonzalo' || raw === 'renato' || raw === 'ambos';
};
export const displaySellerForProduct = (product, sale) => {
  const productSeller = String(product?.vendedor || '').trim();
  const saleSeller = String(sale?.vendedor || '').trim();
  if (isPedidoSeller(saleSeller)) return saleSeller;
  if (isPedidoSeller(productSeller)) return productSeller;
  return productSeller || saleSeller || '-';
};
export const sellerDisplayParts = (value) => {
  const label = String(value || '-').trim() || '-';
  const match = label.match(/^([^()]+?)\s*\(([^)]+)\)$/);
  return match
    ? { primary: match[1].trim(), secondary: `(${match[2].trim()})` }
    : { primary: label, secondary: '' };
};

export default function Productos({ setVista, setAnalisisBack }) {
  const [cached] = useState(() => readCache());
  const [productos, setProductos] = useState(() => cached?.productos || []);
  useEffect(() => subscribeProductos((list) => setProductos(onlyProducts(list))), []);
  const [resumen, setResumen] = useState(() => cached?.resumen || null);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState(null);
  const [modalModo, setModalModo] = useState(null); // 'crear'|'detalle'|'costos'|'track'|'fotosManual'|'marca'
  const [productoSeleccionado, setProductoSeleccionado] = useState(null);
  // Mapa: productoId -> fltima venta (o null)
  const [ventasMap, setVentasMap] = useState(() => cached?.ventasMap || {});
  const [adelantosMap, setAdelantosMap] = useState(() => cached?.adelantosMap || {});
  const ventasRef = useRef(ventasMap);
  useEffect(() => { ventasRef.current = ventasMap; }, [ventasMap]);
  const adelantosRef = useRef(adelantosMap);
  useEffect(() => { adelantosRef.current = adelantosMap; }, [adelantosMap]);
  const productosRef = useRef(productos);
  useEffect(() => { productosRef.current = productos; }, [productos]);
  const resumenRef = useRef(resumen);
  useEffect(() => { resumenRef.current = resumen; }, [resumen]);
  const didInitRef = useRef(false);
  const ventasPrefetchRef = useRef(null);

  useEffect(() => {
    const handleExternalProductUpdate = (event) => {
      const updated = event?.detail?.producto;
      const deletedId = Number(event?.detail?.deletedId || 0);
      const group = event?.detail?.productos;
      if (!updated?.id && !deletedId) return;
      setProductos((current) => {
        if (Array.isArray(group) && group.length) {
          const changed = new Map(group.map((product) => [product.id, product]));
          const next = current.map((item) => changed.get(item.id) || item).filter((item) => !item.soloInventario);
          writeCache(next, ventasRef.current, resumenRef.current, adelantosRef.current);
          return next;
        }
        const exists = updated?.id && current.some((item) => item.id === updated.id);
        const next = deletedId || updated?.soloInventario
          ? current.filter((item) => item.id !== (deletedId || updated.id))
          : (exists ? current.map((item) => (item.id === updated.id ? updated : item)) : [updated, ...current]);
        writeCache(next, ventasRef.current, resumenRef.current, adelantosRef.current);
        return next;
      });
    };
    window.addEventListener('productos-updated', handleExternalProductUpdate);
    return () => window.removeEventListener('productos-updated', handleExternalProductUpdate);
  }, []);

  useEffect(() => {
    const handleSalesUpdated = (event) => {
      const venta = event?.detail?.venta;
      const productoId = Number(venta?.productoId || event?.detail?.productoId || 0);
      if (productoId && event?.detail?.anulada) {
        // Venta anulada: el producto vuelve a estar disponible y sin reserva vinculada.
        const nextVentas = { ...ventasRef.current };
        delete nextVentas[productoId];
        const nextAdelantos = { ...adelantosRef.current, [productoId]: null };
        ventasRef.current = nextVentas;
        adelantosRef.current = nextAdelantos;
        setVentasMap(nextVentas);
        setAdelantosMap(nextAdelantos);
        writeCache(productosRef.current, nextVentas, resumenRef.current, nextAdelantos);
        return;
      }
      if (!productoId || !venta) return;
      setVentasMap((current) => {
        const next = { ...current, [productoId]: venta };
        ventasRef.current = next;
        writeCache(productosRef.current, next, resumenRef.current, adelantosRef.current);
        return next;
      });
    };
    window.addEventListener('ventas-updated', handleSalesUpdated);
    return () => window.removeEventListener('ventas-updated', handleSalesUpdated);
  }, []);

  // Abre modal de venta (creacifn o lectura)
  const abrirVenta = (p) => { setProductoSeleccionado(p); setModalModo('venta'); };
  const abrirCalculadora = (p) => { setProductoSeleccionado(p); setModalModo('calc'); };

  const abrirFotos = (p) => {
    // Log de depuracifn al abrir el modal de fotos
    const fecha = p?.valor?.fechaCompra || '';
    const trackingEshop = (p?.tracking || []).map(t => t?.trackingEshop).find(v => v && String(v).trim()) || '';
    console.log('[Productos] Ver foto ->', { id: p?.id, fechaCompra: fecha, trackingEshop });
    setProductoSeleccionado(p);
    setModalModo('fotos');
  };
  const abrirMarcaAgua = () => { setModalModo('marca'); };
  // Cuando se guarda una venta, refrescamos sflo ese producto en el mapa
  const handleVentaSaved = (ventaGuardada) => {
    if (!ventaGuardada?.productoId) return;
    const pid = ventaGuardada.productoId;
    const nextVentas = { ...ventasRef.current, [pid]: ventaGuardada };
    const nextAdelantos = { ...adelantosRef.current, [pid]: null };
    // Actualizar refs antes que los estados evita que una escritura atrasada pise la venta.
    ventasRef.current = nextVentas;
    adelantosRef.current = nextAdelantos;
    setVentasMap(nextVentas);
    setAdelantosMap(nextAdelantos);
    const soldProduct = productosRef.current.find((item) => item.id === pid);
    if (String(soldProduct?.tipo).toLowerCase() === 'accesorios') {
      const nextProducts = productosRef.current.map((item) => item.id === pid ? { ...item, stockActual: Math.max(0, Number(item.stockActual || 0) - Number(ventaGuardada.cantidad || 1)) } : item);
      productosRef.current = nextProducts;
      setProductos(nextProducts);
    }
    writeCache(productosRef.current, nextVentas, resumenRef.current, nextAdelantos);
    fetchResumen({ refresh: true });
    // No cerrar aquí: la venta termina en segundo plano y el usuario puede tener otro modal abierto.
    // ModalVenta ya se cerró al enviar.
  };

  // El evento ventas-updated (notifySalesChanged) ya quitó la venta y refresca stock y resumen.
  const handleVentaAnulada = () => cerrarModal();

  const handleAdelantoSaved = (adelanto) => {
    if (!adelanto?.productoId) return;
    setAdelantosMap(prev => {
      const next = { ...prev, [adelanto.productoId]: adelanto };
      writeCache(productosRef.current, ventasRef.current, resumenRef.current, next);
      return next;
    });
    setAdelantoActivo(adelanto);
    setAdelantoModo('detail');
    notifyGastosChanged({ action: 'advance-create', productoId: adelanto.productoId });
  };

  const handleAdelantoCuotaSaved = async (adelanto) => {
    if (!adelanto?.productoId) return;
    const active = !adelanto.ventaId && !adelanto.canceladoAt;
    setAdelantosMap(prev => {
      const next = { ...prev, [adelanto.productoId]: active ? adelanto : null };
      writeCache(productosRef.current, ventasRef.current, resumenRef.current, next);
      return next;
    });
    if (adelanto.ventaId) {
      const venta = await api.get('/ventas/' + adelanto.ventaId);
      setVentasMap(prev => ({ ...prev, [adelanto.productoId]: venta }));
    }
    setAdelantoActivo(adelanto);
    fetchResumen({ refresh: true });
  };

  const handleAdelantoCancelado = async () => {
    if (!adelantoActivo?.id || !window.confirm('¿Cancelar esta venta con adelanto? Se eliminarán los adelantos y sus ingresos registrados.')) return;
    try {
      await api.del(`/ventas/adelanto/${adelantoActivo.id}`);
      const next = { ...adelantosRef.current, [adelantoActivo.productoId]: null };
      adelantosRef.current = next;
      setAdelantosMap(next);
      writeCache(productosRef.current, ventasRef.current, resumenRef.current, next);
      notifyGastosChanged({ action: 'sale-advance-cancelled', productoId: adelantoActivo.productoId });
      fetchResumen({ refresh: true });
      cerrarAdelanto();
    } catch (error) {
      alert(error?.message || 'No se pudo cancelar la venta con adelanto.');
    }
  };

  const handleAdelantoCompleto = (ventaGuardada, productoId) => {
    if (ventaGuardada?.productoId == null && productoId == null) return;
    const pid = ventaGuardada?.productoId ?? productoId;
    setVentasMap(prev => {
      const next = { ...prev, [pid]: ventaGuardada || prev[pid] || null };
      writeCache(productosRef.current, next, resumenRef.current, adelantosRef.current);
      return next;
    });
    setAdelantosMap(prev => {
      const next = { ...prev, [pid]: null };
      writeCache(productosRef.current, ventasRef.current, resumenRef.current, next);
      return next;
    });
    fetchResumen({ refresh: true });
    cerrarAdelanto();
  };

  const fmtSoles = (v) => (v != null ? `S/ ${parseFloat(v).toFixed(2)}` : '-');

  // === Seleccifn (Importar recojo / Recojo masivo) ===
  const [selectMode, setSelectMode] = useState(false);
  const [selectAction, setSelectAction] = useState(null); // 'whatsapp' | 'pickup' | 'adelantar'
  const [selectedIds, setSelectedIds] = useState(new Set());
  const [pickupDate, setPickupDate] = useState(''); // YYYY-MM-DD
  const [recojoOpen, setRecojoOpen] = useState(false);
  const [recojoSelected, setRecojoSelected] = useState(new Set());
  const [recojoDate, setRecojoDate] = useState('');
  const [recojoEntrega, setRecojoEntrega] = useState({});
  const [recojoCostEdit, setRecojoCostEdit] = useState(null);
  const [recojoCostValue, setRecojoCostValue] = useState('');
  const [recojoCostSaving, setRecojoCostSaving] = useState(false);
  const [recojoCostError, setRecojoCostError] = useState('');
  const [inventarioOpen, setInventarioOpen] = useState(false);
  const [inventarioSelected, setInventarioSelected] = useState(new Set());
  const [inventarioSaving, setInventarioSaving] = useState(false);
  const [recojoStatusMap, setRecojoStatusMap] = useState({});
  const recojoStatusRef = useRef({});
  useEffect(() => {
    recojoStatusRef.current = recojoStatusMap;
  }, [recojoStatusMap]);
  const [eshopexCargaOpen, setEshopexCargaOpen] = useState(false);
  const [eshopexCargaRows, setEshopexCargaRows] = useState([]);
  const [eshopexCargaLoading, setEshopexCargaLoading] = useState(false);
  const [eshopexCargaError, setEshopexCargaError] = useState(null);
  const [eshopexCargaProgress, setEshopexCargaProgress] = useState(() => ({ ...EMPTY_ESH_PROGRESS }));
  const [eshopexPagoLoading, setEshopexPagoLoading] = useState(() => new Set());
  const [eshopexVincularLoading, setEshopexVincularLoading] = useState(() => new Set());
  const [casilleroDespachoLoading, setCasilleroDespachoLoading] = useState(() => new Set());
  const [eshopexVincularOpen, setEshopexVincularOpen] = useState(false);
  const [eshopexVincularRow, setEshopexVincularRow] = useState(null);
  const [personalOpen, setPersonalOpen] = useState(false);
  const [personalEshopex, setPersonalEshopex] = useState([]);
  const [personalRecojoDate, setPersonalRecojoDate] = useState('');
  const [personalSelected, setPersonalSelected] = useState(new Set());
  const [personalRecogidoLoading, setPersonalRecogidoLoading] = useState(() => new Set());
  const [personalFechaEdit, setPersonalFechaEdit] = useState(null);
  const [personalFechaSaving, setPersonalFechaSaving] = useState(false);
  const [soloDisponibles, setSoloDisponibles] = useState(false);
  const [soloVendidos, setSoloVendidos] = useState(false);
  const [soloPerdidosRe, setSoloPerdidosRe] = useState(false);
  const [soloAdelanto, setSoloAdelanto] = useState(false);
  const [soloEnCamino, setSoloEnCamino] = useState(false);
  const [soloEnEshopex, setSoloEnEshopex] = useState(false);
  const [ventaMsgOpen, setVentaMsgOpen] = useState(false);
  const [sellerAssignOpen, setSellerAssignOpen] = useState(false);
  const [sellerAssignDrafts, setSellerAssignDrafts] = useState({});
  const [sellerAssignSelected, setSellerAssignSelected] = useState(() => new Set());
  const [sellerAssignSaving, setSellerAssignSaving] = useState(false);
  const [selectedCasillero, setSelectedCasillero] = useState(null);
  const [productoEnCasillero, setProductoEnCasillero] = useState(null);
  const [fotosManualSeed, setFotosManualSeed] = useState({ trackingEshop: '', fechaRecepcion: '' });
  const [snImeiScannerOpen, setSnImeiScannerOpen] = useState(false);
  const { ejecutar, ocupado } = useAccionEnCurso();
  const [savingProductos, setSavingProductos] = useState(() => new Set());
  const [adelantoModo, setAdelantoModo] = useState(null); // 'select' | 'create' | 'detail' | 'complete'
  const [adelantoProducto, setAdelantoProducto] = useState(null);
  const [adelantoActivo, setAdelantoActivo] = useState(null);
  // Filtros adicionales
  const [filtroEstado, setFiltroEstado] = useState('todos');
  const [filtroTipo, setFiltroTipo] = useState('todos'); // 'todos' | 'macbook' | 'ipad' | 'iphone' | 'pantalla' | 'otro'
  const [filtroProc, setFiltroProc] = useState('todos'); // procesador o pantalla (texto libre)
  const [filtroTam, setFiltroTam] = useState('todos');   // tamano adicional para macbook/ipad
  const [trackingQuery, setTrackingQuery] = useState('');
  const [identificadorIds, setIdentificadorIds] = useState(() => new Set());
  useEffect(() => {
    const identificador = String(trackingQuery || '').replace(/[^A-Za-z0-9]/g, '');
    if (identificador.length < 4 || !/\d/.test(identificador)) { setIdentificadorIds((current) => (current.size ? new Set() : current)); return undefined; }
    let activo = true;
    setIdentificadorIds((current) => (current.size ? new Set() : current));
    const timer = setTimeout(() => {
      api.get(`/inventario/buscar?q=${encodeURIComponent(identificador)}`)
        .then((rows) => { if (activo) setIdentificadorIds(new Set((Array.isArray(rows) ? rows : []).map((row) => row?.producto?.id).filter(Boolean))); })
        .catch(() => { if (activo) setIdentificadorIds(new Set()); });
    }, 350);
    return () => { activo = false; clearTimeout(timer); };
  }, [trackingQuery]);
  const [filtroGama, setFiltroGama] = useState('todos'); // gama (Pro, Air, etc)
  const [filtroAnio, setFiltroAnio] = useState('todos'); // anio de compra: 'todos' | '2026' | 'sin-fecha'
  const setMostrarFiltro = (key, checked) => {
    setSoloPerdidosRe(key === 'perdidosRe' && checked);
    setSoloVendidos(key === 'vendidos' && checked);
    setSoloAdelanto(key === 'adelanto' && checked);
    setSoloDisponibles(key === 'disponibles' && checked);
    setSoloEnCamino(key === 'enCamino' && checked);
    setSoloEnEshopex(key === 'enEshopex' && checked);
  };

  const fmtFechaTabla = (value) => {
    if (!value) return '-';
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime())
      ? '-'
      : parsed.toLocaleDateString('es-PE', { timeZone: 'UTC' });
  };
  const fmtFechaCompacta = (value) => {
    if (!value) return '-';
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime())
      ? '-'
      : parsed.toLocaleDateString('es-PE', {
          day: '2-digit',
          month: '2-digit',
          year: '2-digit',
          timeZone: 'UTC',
        });
  };
  const getFechaCompra = (p) =>
    p?.valor?.fechaCompra || p?.valor?.fecha_compra || p?.fechaCompra || null;
  const getFechaRecojo = (p) => {
    const trackings = Array.isArray(p?.tracking) ? p.tracking : [];
    let picked = null;
    let pickedTs = 0;
    for (const trk of trackings) {
      const value = trk?.fechaRecogido || trk?.fecha_recogido || null;
      if (!value) continue;
      const ts = Date.parse(value);
      if (!Number.isFinite(ts)) continue;
      if (!picked || ts > pickedTs) {
        picked = value;
        pickedTs = ts;
      }
    }
    return picked;
  };
  const getFechaVenta = useCallback((p) => {
    const venta = ventasMap[p?.id] || null;
    return (
      venta?.fechaVenta ||
      venta?.fecha_venta ||
      venta?.fecha ||
      venta?.createdAt ||
      venta?.updatedAt ||
      null
    );
  }, [ventasMap]);
  const keyTamano = 'tama\u00f1o';
  // Helper: lee tamano desde detalle (normaliza a 'tamano' ASCII) y ajusta a enteros para macbooks
  const getTam = (d) => {
    if (!d) return '';
    const raw = (d.tamano ?? d.tamanio ?? d[keyTamano] ?? d['tamao'] ?? '').toString().trim();
    if (!raw) return '';
    // Normaliza tamanos decimales de MacBook (13.6 -> 13, 15.3 -> 15)
    const n = Number(raw.replace(',', '.'));
    if (!Number.isNaN(n)) {
      if (n >= 15 && n < 15.6) return '15';
      if (n >= 13 && n < 13.7) return '13';
    }
    return raw;
  };

  // Una sola lista ya cargada alimenta el filtro: no hace solicitudes adicionales.
  // Los tipos se ordenan por unidades compradas y "Otros" siempre queda al final.
  const tiposDisponibles = React.useMemo(() => {
    const counts = Object.fromEntries(PRODUCT_TYPE_OPTIONS.map((type) => [type, 0]));
    for (const p of productos || []) {
      const normalized = normalizeProductType(p.tipo);
      const type = PRODUCT_TYPE_OPTIONS.includes(normalized) ? normalized : 'otro';
      const units = type === 'accesorios'
        ? Math.max(1, Number(p.stockInicial || 1))
        : 1;
      counts[type] += units;
    }
    const ordered = PRODUCT_TYPE_OPTIONS
      .filter((type) => type !== 'otro')
      .sort((a, b) => counts[b] - counts[a] || PRODUCT_TYPE_OPTIONS.indexOf(a) - PRODUCT_TYPE_OPTIONS.indexOf(b));
    return [...ordered, 'otro'].map((type) => ({ type, count: counts[type] }));
  }, [productos]);
  const tiposDisponiblesKeys = React.useMemo(() => tiposDisponibles.map((item) => item.type), [tiposDisponibles]);
  const estadosDisponibles = React.useMemo(() => {
    const values = new Map();
    for (const p of productos || []) {
      const estado = String(p?.estado || '').trim();
      if (!estado) continue;
      const key = estado.toLowerCase();
      if (!values.has(key)) values.set(key, estado);
    }
    return Array.from(values.entries())
      .sort((a, b) => a[1].localeCompare(b[1], 'es'))
      .map(([value, label]) => ({ value, label }));
  }, [productos]);

  // Opciones disponibles de procesador (macbook/ipad) o tamano (pantalla)
  const opcionesProc = React.useMemo(() => {
    const tipo = String(filtroTipo || '').toLowerCase();
    const gamaSel = String(filtroGama || '').toLowerCase();
    const tamSel = String(filtroTam || '').toLowerCase();
    const set = new Set();
    if (tipo === 'macbook' || tipo === 'ipad') {
      for (const p of productos || []) {
        if (String(p.tipo || '').toLowerCase() !== tipo) continue;
        const gama = String(p.detalle?.gama || p.gama || '').toLowerCase();
        if (gamaSel !== 'todos' && gama !== gamaSel) continue;
        const tam = String(getTam(p.detalle || {})).toLowerCase();
        if (tamSel !== 'todos' && tam !== tamSel) continue;
        const val = String(p.detalle?.procesador || '').trim();
        if (val) set.add(val);
      }
    } else if (tipo === 'pantalla') {
      for (const p of productos || []) {
        if (String(p.tipo || '').toLowerCase() !== tipo) continue;
        const val = getTam(p.detalle || {});
        if (val) set.add(val);
      }
    }
    return Array.from(set);
  }, [productos, filtroTipo, filtroGama, filtroTam]);

  // Opciones de tamano para macbook/ipad y numero para iphone
  const opcionesTam = React.useMemo(() => {
    const tipo = String(filtroTipo || '').toLowerCase();
    const proc = String(filtroProc || '').toLowerCase();
    const gamaSel = String(filtroGama || '').toLowerCase();
    const set = new Set();
    if (tipo === 'macbook' || tipo === 'ipad') {
      for (const p of productos || []) {
        if (String(p.tipo || '').toLowerCase() !== tipo) continue;
        const procP = String(p.detalle?.procesador || '').toLowerCase();
        if (proc !== 'todos' && procP !== proc) continue;
        const gama = String(p.detalle?.gama || p.gama || '').toLowerCase();
        if (gamaSel !== 'todos' && gama !== gamaSel) continue;
        const val = getTam(p.detalle || {});
        if (val) set.add(val);
      }
    } else if (tipo === 'iphone') {
      for (const p of productos || []) {
        if (String(p.tipo || '').toLowerCase() !== tipo) continue;
        const val = String(p.detalle?.numero || '').trim();
        if (val) set.add(val);
      }
    }
    return Array.from(set);
  }, [productos, filtroTipo, filtroProc, filtroGama]);

  // Opciones de gama (por tipo)
  const opcionesGama = React.useMemo(() => {
    const tipo = String(filtroTipo || '').toLowerCase();
    const numeroSel = String(filtroTam || '').toLowerCase();
    const set = new Set();
    if (tipo !== 'todos') {
      for (const p of productos || []) {
        if (String(p.tipo || '').toLowerCase() !== tipo) continue;
        if (tipo === 'iphone' && numeroSel !== 'todos') {
          const numero = String(p.detalle?.numero || '').toLowerCase();
          if (numero !== numeroSel) continue;
        }
        const val = tipo === 'iphone'
          ? String(p.detalle?.modelo || '').trim()
          : String(p.detalle?.gama || p.gama || '').trim();
        if (val) set.add(val);
      }
    }
    return Array.from(set);
  }, [productos, filtroTipo, filtroTam]);

  // Si el tipo seleccionado ya no existe, resetea a 'todos'
  React.useEffect(() => {
    if (filtroTipo !== 'todos' && !tiposDisponiblesKeys.includes(filtroTipo)) {
      setFiltroTipo('todos');
      setFiltroProc('todos');
      setFiltroGama('todos');
      setFiltroTam('todos');
    }
  }, [tiposDisponiblesKeys, filtroTipo]);

  // Reemplaza ambos startImport() / startMassPickup() por:
  const startRecojo = () => {
    setRecojoOpen(true);
    setRecojoSelected(new Set());
    setRecojoDate('');
    setRecojoEntrega({});
  };
  const triggerEshopexCarga = () => {
    setEshopexCargaLoading(true);
    setEshopexCargaError(null);
    setEshopexCargaProgress((prev) => ({
      ...prev,
      status: 'running',
      message: 'Iniciando busqueda...',
      error: null,
    }));
    try {
      setStoredValue(ESHOPEX_BG_REQUESTED_KEY, '1');
      setStoredValue(ESHOPEX_BG_TRIGGER_KEY, String(Date.now()));
      setStoredValue('eshopex-carga-bg-loading', '1');
    } catch {
      /* ignore */
    }
  };


  const startAdelantarVenta = () => {
    setSelectMode(true);
    setSelectAction('adelantar');
    setSelectedIds(new Set());
    setPickupDate('');
  };

  const cancelSelect = () => {
    setSelectMode(false);
    setSelectAction(null);
    setSelectedIds(new Set());
    setPickupDate('');
  };

  const toggleSelect = (id) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const fetchResumen = useCallback(async ({ refresh = false } = {}) => {
    try {
      const data = await api.get(`/productos/resumen${refresh ? '?refresh=true' : ''}`);
      if (data) {
        setResumen(data);
        writeCache(productosRef.current, ventasRef.current, data, adelantosRef.current);
      }
    } catch (e) {
      console.error('No se pudo cargar resumen de productos', e);
    }
  }, []);

  // Resumen del año elegido; se vuelve a pedir cuando cambia el resumen general (altas, ventas, etc.).
  const [resumenAnio, setResumenAnio] = useState(null); // { anio, data }
  useEffect(() => {
    if (filtroAnio === 'todos') return undefined;
    let cancelled = false;
    api.get(`/productos/resumen?refresh=true&anio=${encodeURIComponent(filtroAnio)}`)
      .then((data) => { if (!cancelled && data) setResumenAnio({ anio: filtroAnio, data }); })
      .catch((e) => console.error('No se pudo cargar el resumen del año', e));
    return () => { cancelled = true; };
  }, [filtroAnio, resumen]);
  const resumenVista = filtroAnio === 'todos'
    ? resumen
    : (resumenAnio?.anio === filtroAnio ? resumenAnio.data : null);
  const cargandoResumenAnio = filtroAnio !== 'todos' && !resumenVista;

  const cargarPersonalEshopex = useCallback(async () => {
    try {
      const data = await api.get('/productos/personal-eshopex');
      const list = Array.isArray(data) ? data : [];
      setPersonalEshopex(list);
      return list;
    } catch (err) {
      console.error('No se pudo cargar Personal Eshopex', err);
      return [];
    }
  }, []);

  useEffect(() => {
    cargarPersonalEshopex();
    const handler = () => { cargarPersonalEshopex(); };
    window.addEventListener('personal-eshopex-updated', handler);
    return () => window.removeEventListener('personal-eshopex-updated', handler);
  }, [cargarPersonalEshopex]);

  useEffect(() => {
    if (!personalOpen) return undefined;
    let alive = true;
    (async () => {
      const list = await cargarPersonalEshopex();
      const pending = list.filter((item) => !item?.recogido && String(item?.trackingEshop || item?.guia || '').trim());
      let nextIndex = 0;
      const worker = async () => {
        while (alive && nextIndex < pending.length) {
          const item = pending[nextIndex++];
          const code = String(item?.trackingEshop || item?.guia || '').trim();
          try {
            const statusData = await api.get(`/tracking/eshopex-status/${encodeURIComponent(code)}`);
            if (!alive) return;
            const status = String(statusData?.status || '').trim();
            setRecojoStatusMap((current) => ({ ...current, [code]: { ...statusData, loading: false } }));
            if (status) {
              setPersonalEshopex((current) => current.map((row) => (
                String(row?.id || '') === String(item?.id || '') ? { ...row, estatusEsho: status } : row
              )));
            }
          } catch {
            // Conserva el ultimo estado conocido cuando una guia no responde.
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(4, pending.length) }, worker));
    })();
    return () => { alive = false; };
  }, [personalOpen, cargarPersonalEshopex]);

  // Nombre del producto para el texto (iPad, Air, M2, 11) o "Otros" con descripcion
  const buildNombreProducto = (p) => {
    if (!p) return '';
    if (p.__personal) return String(p.descripcion || p.detalle?.descripcionOtro || 'Personal').trim() || 'Personal';
    if (p.tipo === 'otro') return (p.detalle?.descripcionOtro || '').trim() || 'Otros';
    if (String(p.tipo || '').toLowerCase() === 'accesorios') {
      return [p.detalle?.modelo, p.detalle?.descripcionOtro].map((value) => String(value || '').trim()).filter(Boolean).join(' - ') || 'Accesorio';
    }
    if (String(p.tipo || '').toLowerCase() === 'iphone') {
      const numero = String(p.detalle?.numero || '').trim();
      const modelo = String(p.detalle?.modelo || '').trim();
      return ['iPhone', numero, modelo].filter(Boolean).join(' ');
    }
    if (String(p.tipo || '').toLowerCase() === 'airpods') {
      return p.detalle?.modelo || 'AirPods';
    }
    if (String(p.tipo || '').toLowerCase() === 'watch') {
      return formatAppleWatchName(p.detalle);
    }
    return formatProductModel(p.tipo, p.detalle);
  };

  const personalProductos = React.useMemo(() => {
    return (personalEshopex || []).map((item) => {
      const id = item.id || item.trackingEshop || item.guia;
      return {
        __personal: true,
        id: `personal:${id}`,
        personalId: id,
        tipo: 'personal',
        descripcion: item.descripcion || 'Personal',
        detalle: { descripcionOtro: item.descripcion || 'Personal' },
        valor: {
          peso: Number(item.peso || 0) || 0,
          costoEnvio: Number(item.costoEnvio || 0) || 0,
        },
        despacho: Boolean(item.despacho),
        recogido: Boolean(item.recogido),
        tracking: [{
          estado: item.recogido ? 'recogido' : 'en_eshopex',
          trackingEshop: item.trackingEshop || item.guia || '',
          estatusEsho: item.estatusEsho || '',
          fechaRecepcion: item.fechaRecepcion || '',
          fechaRecogido: item.fechaRecogido || '',
          casillero: item.casillero || '',
          account: item.account || '',
        }],
      };
    });
  }, [personalEshopex]);

  // Perdidos/reembolsados solo se ven en Perdidos/Re: no ocupan casilleros, recojo ni "en camino".
  const productosActivos = React.useMemo(
    () => (productos || []).filter((p) => !esPerdidoReembolso(p)),
    [productos],
  );
  const productosConPersonal = React.useMemo(
    () => [...productosActivos, ...personalProductos],
    [productosActivos, personalProductos],
  );

  // Accion ACEPTAR (flujo unico: marcar recogidos + WhatsApp)
  const normalizeEstado = (estado) => String(estado || '').toLowerCase().trim();
  const labelFromEstado = (estado) => {
    switch (normalizeEstado(estado)) {
      case 'comprado_sin_tracking': return 'Sin Tracking';
      case 'comprado_en_camino': return 'En Camino';
      case 'en_eshopex': return 'Eshopex';
      case 'recogido': return 'Recogido';
      default: return '-';
    }
  };

const confirmAction = async () => {
    const items = productos.filter(p => selectedIds.has(p.id));
    if (items.length === 0) { alert('Selecciona al menos un producto.'); return; }

    if (selectAction === 'adelantar') {
      const itemsSel = productos.filter(p => selectedIds.has(p.id));
      if (itemsSel.length !== 1) { alert('Selecciona exactamente un producto.'); return; }
      const p = itemsSel[0];
      if (String(p.tipo).toLowerCase() === 'accesorios') {
        setProductoSeleccionado(p);
        setModalModo('venta');
        cancelSelect();
        return;
      }
      setProductoSeleccionado(p);
      abrirAdelantoSelect(p);
      cancelSelect();
      return;
    }
  };

  const getLastTracking = useCallback((p) => {
    const trk = Array.isArray(p?.tracking) ? [...p.tracking] : [];
    if (!trk.length) return null;
    trk.sort((a, b) => {
      if (a.createdAt && b.createdAt) return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      return (b.id || 0) - (a.id || 0);
    });
    return trk[0] || null;
  }, []);

  const productosVentaMensaje = React.useMemo(() => {
    return (productos || [])
      .filter((p) => {
        if (esPerdidoReembolso(p)) return false;
        const t = getLastTracking(p);
        const venta = ventasMap[p?.id] || null;
        const adelanto = adelantosMap[p?.id] || null;
        const accessoryAvailable = String(p?.tipo).toLowerCase() === 'accesorios'
          && Number(p.stockActual || 0) > 0
          && isPickedUpTracking(t);
        return (accessoryAvailable || isPickedUpTracking(t)) && (accessoryAvailable || !venta) && !adelanto;
      })
      .map((p) => ({
        id: p.id,
        label: buildNombreProducto(p) || String(p.tipo || 'Producto'),
      }))
      .sort((a, b) => String(a.label).localeCompare(String(b.label)));
  }, [productos, ventasMap, adelantosMap, getLastTracking]);

  const recojoList = React.useMemo(() => {
    return productosActivos.filter((p) => {
      const t = getLastTracking(p);
      const estado = String(t?.estado || '').toLowerCase();
      return estado === 'en_eshopex';
    }).sort((a, b) => {
      const fa = getLastTracking(a)?.fechaRecepcion || '';
      const fb = getLastTracking(b)?.fechaRecepcion || '';
      const ta = fa ? Date.parse(fa) : 0;
      const tb = fb ? Date.parse(fb) : 0;
      if (ta && tb) return ta - tb;
      return ta - tb;
    });
  }, [productosActivos, getLastTracking]);

  const recojoPackages = React.useMemo(() => {
    const map = new Map();
    for (const p of recojoList || []) {
      const t = getLastTracking(p) || {};
      const esh = String(t?.trackingEshop || '').trim();
      const key = esh ? `esh:${esh}` : `prod:${p.id}`;
      if (!map.has(key)) {
        map.set(key, {
          id: key,
          product: p,
          productos: [],
          tracking: t,
          trackingEshop: esh,
          casillero: String(t?.casillero || '').trim(),
          fechaRecepcion: t?.fechaRecepcion || '',
        });
      }
      map.get(key).productos.push(p);
    }
    return Array.from(map.values()).sort((a, b) => {
      const ta = a.fechaRecepcion ? Date.parse(a.fechaRecepcion) : 0;
      const tb = b.fechaRecepcion ? Date.parse(b.fechaRecepcion) : 0;
      if (ta && tb) return ta - tb;
      return ta - tb;
    });
  }, [recojoList, getLastTracking]);

  const recojoCasilleroGroups = React.useMemo(() => {
    const map = new Map();
    for (const pkg of recojoPackages || []) {
      const label = String(pkg.casillero || '').trim() || 'Sin casillero';
      const key = label.toLowerCase();
      if (!map.has(key)) map.set(key, { key, label, packages: [] });
      map.get(key).packages.push(pkg);
    }
    return Array.from(map.values())
      .map((group) => ({
        ...group,
        packages: group.packages.sort((a, b) => {
          const ta = a.fechaRecepcion ? Date.parse(a.fechaRecepcion) : 0;
          const tb = b.fechaRecepcion ? Date.parse(b.fechaRecepcion) : 0;
          if (ta && tb) return ta - tb;
          return ta - tb;
        }),
      }))
      .sort((a, b) => b.packages.length - a.packages.length || a.label.localeCompare(b.label));
  }, [recojoPackages]);

  const inventarioRecojoList = React.useMemo(() => {
    const hoy = new Date();
    const hoyUtc = Date.UTC(hoy.getFullYear(), hoy.getMonth(), hoy.getDate());
    const unDia = 24 * 60 * 60 * 1000;
    return (productos || [])
      .filter((p) => {
        const t = getLastTracking(p);
        if (String(t?.estado || '').toLowerCase() !== 'recogido') return false;
        if (t?.contabilizadoAt || t?.contabilizado_at) return false;
        const raw = String(t?.fechaRecogido || t?.fecha_recogido || '').slice(0, 10);
        const match = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
        if (!match) return false;
        const fechaUtc = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
        const dias = Math.floor((hoyUtc - fechaUtc) / unDia);
        return dias >= 0 && dias <= INVENTARIO_RECOJO_DIAS;
      })
      .sort((a, b) => {
        const fa = String(getLastTracking(a)?.fechaRecogido || '');
        const fb = String(getLastTracking(b)?.fechaRecogido || '');
        return fb.localeCompare(fa) || Number(b.id || 0) - Number(a.id || 0);
      });
  }, [productos, getLastTracking]);

  const getEshopexCode = useCallback((p) => (getLastTracking(p)?.trackingEshop || '').trim(), [getLastTracking]);
  const getUsaCode = useCallback((p) => (getLastTracking(p)?.trackingUsa || '').trim(), [getLastTracking]);
  const productosByEshopex = React.useMemo(() => {
    const map = {};
    for (const p of productos || []) {
      const code = getEshopexCode(p);
      getEshopexGuideKeys(code).forEach((key) => { map[key] = p; });
    }
    return map;
  }, [productos, getEshopexCode]);
  const personalByEshopex = React.useMemo(() => {
    const map = {};
    for (const item of personalEshopex || []) {
      const code = String(item?.trackingEshop || item?.guia || '').trim();
      getEshopexGuideKeys(code).forEach((key) => { map[key] = item; });
    }
    return map;
  }, [personalEshopex]);
  const trackingUsaEnEshopex = React.useMemo(() => {
    const set = new Set();
    for (const p of productos || []) {
      const t = getLastTracking(p);
      if (String(t?.estado || '').toLowerCase() !== 'en_eshopex') continue;
      const code = getUsaCode(p);
      const digits = code.replace(/\D+/g, '');
      if (digits) set.add(digits);
    }
    return set;
  }, [productos, getLastTracking, getUsaCode]);
  const casillerosEnCamino = React.useMemo(() => {
    const set = new Set();
    for (const p of productosActivos) {
      const t = getLastTracking(p);
      if (String(t?.estado || '').toLowerCase() !== 'comprado_en_camino') continue;
      const cas = String(t?.casillero || '').trim().toLowerCase();
      if (cas) set.add(cas);
    }
    return set;
  }, [productosActivos, getLastTracking]);
  const normalizeEshopexStatus = (status) => {
    const s = String(status || '').toUpperCase();
    if (s.includes('CONFIRMACION DE EMBARQUE CONSOLIDADO')) return { key: 'confirmacion', label: 'Confirmacion consolidado' };
    if (s.includes('EN RUTA')) return { key: 'en_ruta', label: 'En ruta' };
    if (s.includes('ENTREGADO A CLIENTE FINAL')) return { key: 'entregado', label: 'Entregado' };
    if (!s) return { key: 'none', label: 'No hay informacion' };
    return { key: 'otro', label: s };
  };
  const readEshopexCache = useCallback(() => {
    try {
      const raw = localStorage.getItem('eshopex-status-cache');
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }, []);
  const eshopexCargaByGuia = React.useMemo(() => {
    const map = {};
    for (const row of eshopexCargaRows || []) {
      const guia = String(row?.guia || '').trim();
      getEshopexGuideKeys(guia).forEach((key) => { map[key] = row; });
    }
    return map;
  }, [eshopexCargaRows]);
  const getEshopexCargaRow = useCallback((guia) => {
    for (const key of getEshopexGuideKeys(guia)) {
      if (eshopexCargaByGuia[key]) return eshopexCargaByGuia[key];
    }
    return null;
  }, [eshopexCargaByGuia]);
  const personalEshopexSorted = React.useMemo(() => (
    [...(personalEshopex || [])].sort((a, b) => {
      const rowA = getEshopexCargaRow(a?.trackingEshop || a?.guia || '');
      const rowB = getEshopexCargaRow(b?.trackingEshop || b?.guia || '');
      const dateA = a?.fechaRecepcion || a?.fechaRecepcionRaw || rowA?.fechaRecepcion || '';
      const dateB = b?.fechaRecepcion || b?.fechaRecepcionRaw || rowB?.fechaRecepcion || '';
      return getEshopexReceptionSortTs(dateB) - getEshopexReceptionSortTs(dateA)
        || Number(b?.id || 0) - Number(a?.id || 0);
    })
  ), [personalEshopex, getEshopexCargaRow]);
  const normalizeCargaStatus = (status) => String(status || '').trim();
  const isEnSucursal = isEshopexAtBranch;
  const isEntregado = (status) => /ENTREGADO/i.test(String(status || ''));
  const isPagado = (status) => /PAGADO/i.test(String(status || ''));
  const isRecojoReady = (p) => {
    if (p?.__personal && p?.despacho) return true;
    const code = getEshopexCode(p);
    if (!code) return false;
    const row = getEshopexCargaRow(code);
    const status = getLastTracking(p)?.estatusEsho || row?.estado || '';
    return isEnSucursal(status) || isPagado(status) || isEntregado(status);
  };

  const ESHOPEX_CARGA_CACHE_KEY = 'eshopex-carga-cache';
  const readEshopexCargaCache = useCallback(() => {
    try {
      const raw = localStorage.getItem(ESHOPEX_CARGA_CACHE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed?.ts || !Array.isArray(parsed.rows)) return null;
      return parsed.rows;
    } catch {
      return null;
    }
  }, [ESHOPEX_CARGA_CACHE_KEY]);
  // Esta vista solo consume el resultado persistido. La unica consulta externa
  // se inicia desde el boton Buscar/Actualizar y la ejecuta el worker global.
  useEffect(() => {
    let alive = true;
    let lastRaw = '';
    const syncPersistedResult = () => {
      try {
        const raw = localStorage.getItem(ESHOPEX_CARGA_CACHE_KEY) || '';
        if (raw !== lastRaw) {
          lastRaw = raw;
          const rows = readEshopexCargaCache();
          if (alive && rows) setEshopexCargaRows(rows);
        }
        const loading = localStorage.getItem('eshopex-carga-bg-loading') === '1';
        const error = localStorage.getItem('eshopex-carga-bg-error') || null;
        if (alive) {
          setEshopexCargaLoading(loading);
          setEshopexCargaError(error);
        }
      } catch {
        /* conserva el ultimo resultado visible */
      }
    };
    syncPersistedResult();
    const unsubscribe = subscribeStorage(syncPersistedResult);
    return () => { alive = false; unsubscribe(); };
  }, [readEshopexCargaCache]);

  useEffect(() => {
    if (!eshopexCargaLoading) return () => {};
    // Comparte el sondeo con App: una sola petición de progreso a la vez.
    return subscribeEshopexProgress((data) => setEshopexCargaProgress(normalizeEshopexProgress(data)));
  }, [eshopexCargaLoading]);

  const eshopexCargaProgressLabel = React.useMemo(() => {
    if (!eshopexCargaLoading) return '';
    const target = eshopexCargaProgress.currentCasillero || eshopexCargaProgress.currentAccount;
    const remaining = Number(eshopexCargaProgress.remaining || 0);
    const completed = Number(eshopexCargaProgress.completed || 0);
    const total = Number(eshopexCargaProgress.total || 0);
    const base = target ? `Va por: ${target}.` : 'Buscando en casilleros...';
    const detail = total > 0
      ? ` Completados: ${Math.min(completed, total)}/${total}. Faltan: ${remaining}.`
      : ` Faltan: ${remaining}.`;
    const msg = String(eshopexCargaProgress.message || '').trim();
    if (msg) return `${msg} ${detail.trim()}`.trim();
    return `${base}${detail}`;
  }, [eshopexCargaLoading, eshopexCargaProgress]);

  const casilleroByAccount = React.useMemo(() => ({
    'gongarc2001@gmail.com': 'Walter',
    'renato1carbajal@gmail.com': 'Renato',
    'limonimofelip@gmail.com': 'Christian',
    'dracgonic12@gmail.com': 'Alex',
    'renato1carbajal@outlook.com': 'MamaRen',
    'goneba2526@gmail.com': 'Jorge',
    'gondrac10@gmail.com': 'Kenny',
    'macsominus@gmail.com': 'Sebastian',
  }), []);
  const accountByCasillero = React.useMemo(() => {
    const map = {};
    Object.entries(casilleroByAccount).forEach(([account, cas]) => {
      const key = String(cas || '').trim().toLowerCase();
      if (key) map[key] = account;
    });
    return map;
  }, [casilleroByAccount]);

  useEffect(() => {
    if (!recojoOpen && !personalOpen) return;
    const cached = readEshopexCache();
    if (cached && typeof cached === 'object') {
      setRecojoStatusMap((prev) => {
        const merged = { ...cached, ...prev };
        recojoStatusRef.current = merged;
        return merged;
      });
    }
  }, [recojoOpen, personalOpen, readEshopexCache]);

  const eshopexPendientes = React.useMemo(() => {
    const filtered = (eshopexCargaRows || []).filter((row) => {
      const estado = String(row?.estado || '').trim().toUpperCase();
      const guiaRaw = String(row?.guia || '').trim();
      const guiaDigits = guiaRaw.replace(/\D+/g, '');
      const isIngresoMiami = /EN\s+MIAMI|SIN\s+FACTURA|PROCESANDO\s+FACTURA|PROCESADO\s+FACTURA/.test(estado);
      if (guiaDigits.length < 6) return false;
      // Lo que ya llego a sucursal se gestiona en Recojo Eshopex, no en pendientes.
      if (isEshopexAtBranch(estado)) return false;
      if (getEshopexGuideKeys(guiaRaw).some((key) => productosByEshopex[key])) return false;
      if (getEshopexGuideKeys(guiaRaw).some((key) => personalByEshopex[key])) return false;
      if (guiaDigits && trackingUsaEnEshopex.has(guiaDigits)) return false;
      if (isIngresoMiami) return true;
      if (estado.includes('PAGADO')) return false;
      return estado !== 'ENTREGADO';
    });
    return filtered
      .map((row, idx) => ({ row, idx }))
      .sort((a, b) => {
        const dateA = getEshopexReceptionSortTs(a.row?.fechaRecepcion);
        const dateB = getEshopexReceptionSortTs(b.row?.fechaRecepcion);
        if (dateA !== dateB) return dateB - dateA;
        const accountA = String(a.row?.account || '').trim().toLowerCase();
        const accountB = String(b.row?.account || '').trim().toLowerCase();
        const casA = String(casilleroByAccount[accountA] || '').trim().toLowerCase();
        const casB = String(casilleroByAccount[accountB] || '').trim().toLowerCase();
        const priA = casA && casillerosEnCamino.has(casA) ? 0 : 1;
        const priB = casB && casillerosEnCamino.has(casB) ? 0 : 1;
        if (priA !== priB) return priA - priB;
        return a.idx - b.idx;
      })
      .map((item) => item.row);
  }, [eshopexCargaRows, productosByEshopex, personalByEshopex, trackingUsaEnEshopex, casilleroByAccount, casillerosEnCamino]);
  const eshopexPendientesCount = eshopexPendientes.length;
  useEffect(() => {
    try {
      setStoredValue(ESHOPEX_BG_COUNT_KEY, String(eshopexPendientesCount));
    } catch {
      /* ignore */
    }
  }, [eshopexPendientesCount]);

  const eshopexOpenSignalSeenRef = useRef(0);
  useEffect(() => {
    const checkOpenSignal = () => {
      try {
        const signal = Number(localStorage.getItem(ESHOPEX_BG_OPEN_MODAL_KEY) || 0);
        if (!Number.isFinite(signal) || signal <= 0) return;
        if (signal <= eshopexOpenSignalSeenRef.current) return;
        eshopexOpenSignalSeenRef.current = signal;
        setEshopexCargaOpen(true);
        removeStoredValue(ESHOPEX_BG_OPEN_MODAL_KEY);
      } catch {
        /* ignore */
      }
    };
    checkOpenSignal();
    return subscribeStorage(checkOpenSignal);
  }, []);

  const toggleRecojoSelect = (id) => {
    setRecojoSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const buildRecojoCodigosText = (items = []) => {
    const grupos = new Map();
    items.forEach((pkg) => {
      const casillero = String(pkg?.casillero || '').trim() || 'Sin casillero';
      const codigo = String(pkg?.trackingEshop || '').trim();
      if (!grupos.has(casillero)) grupos.set(casillero, []);
      if (codigo && !grupos.get(casillero).includes(codigo)) grupos.get(casillero).push(codigo);
    });
    const lineas = ['Casilleros'];
    Array.from(grupos.entries())
      .sort(([a], [b]) => String(a).localeCompare(String(b)))
      .forEach(([casillero, codigos]) => {
        lineas.push('', casillero);
        codigos.forEach((codigo) => lineas.push(codigo));
      });
    return lineas.join('\n');
  };

  const handleCopyRecojoCodigos = async () => {
    const items = recojoPackages.filter((pkg) => recojoSelected.has(pkg.id));
    if (!items.length) { alert('Selecciona al menos un paquete.'); return; }
    const text = buildRecojoCodigosText(items);
    try {
      await navigator.clipboard.writeText(text);
      alert('Casilleros y códigos seleccionados copiados para Roberto.');
    } catch {
      alert('No se pudieron copiar los códigos. Revisa los permisos del portapapeles.');
    }
  };

  const handleRecojoWhatsapp = async () => {
    const items = recojoPackages.filter((pkg) => recojoSelected.has(pkg.id) && isRecojoReady(pkg.product));
    if (!items.length) { alert('Selecciona al menos un producto.'); return; }
    if (!recojoDate) { alert('Elige una fecha de recojo.'); return; }
    if (!entregaValida(recojoEntrega)) { alert('Ingresa cuánto costó el taxi del recojo.'); return; }
    try {
      const productosById = new Map();
      items.forEach((pkg) => {
        (pkg.productos || []).forEach((p) => {
          if (!p?.__personal && p?.id != null) productosById.set(String(p.id), p);
        });
      });
      const productosItems = Array.from(productosById.values());
      const results = await Promise.allSettled(productosItems.map(async (p) => {
        const res = await api.put(`/tracking/producto/${p.id}`, {
          estado: 'recogido',
          fechaRecogido: recojoDate,
          contabilizadoAt: null,
        });
        return { productoId: p.id, tracking: res?.data ?? res };
      }));
      const updated = results
        .filter((r) => r.status === 'fulfilled')
        .map((r) => r.value);
      updated.forEach(({ productoId, tracking }) => {
        applyTrackingUpdate(productoId, tracking);
      });
      // Un solo viaje: el servidor reparte el costo entre los productos recogidos.
      let entregaFallida = false;
      if (recojoEntrega.medio && updated.length) {
        try {
          await api.patch('/productos/delivery', { productoIds: updated.map((row) => row.productoId), ...cuerpoEntrega(recojoEntrega) });
        } catch (error) {
          console.error(error);
          entregaFallida = true;
        }
      }

       const grupos = new Map();
       items.forEach((pkg) => {
         const esh = String(pkg.trackingEshop || '').trim();
         const cas = String(pkg.casillero || '').trim() || 'Sin casillero';
         const nombres = (pkg.productos || [])
           .map((p) => buildNombreProducto(p) || p?.tipo || 'Producto')
           .filter(Boolean);
         const nombre = nombres.length > 1 ? nombres.join(' + ') : (nombres[0] || 'Producto');
         if (!grupos.has(cas)) grupos.set(cas, []);
         grupos.get(cas).push([nombre, esh].filter(Boolean).join(' | '));
       });
       const lineas = [`Paquetes recojo ${recojoDate}`];
       Array.from(grupos.entries())
         .sort(([a], [b]) => String(a).localeCompare(String(b)))
         .forEach(([cas, rows]) => {
           lineas.push('', cas);
           rows.forEach((row) => lineas.push(row));
         });

       const url = `https://wa.me/+51938597478?text=${encodeURIComponent(lineas.join('\n'))}`;
       refreshProductos({ force: true, useCache: false, silent: true });
       window.open(url, '_blank', 'noopener,noreferrer');
       setRecojoOpen(false);
      setRecojoSelected(new Set());
      setRecojoDate('');
      setRecojoEntrega({});
      if (entregaFallida) alert('El recojo se guardó, pero no el costo del delivery. Agrégalo en Editar costos.');
      if (updated.length !== productosItems.length) {
        alert('Algunos productos no se pudieron marcar como recogidos.');
      }
    } catch (e) {
      console.error(e);
      alert('No se pudo completar el recojo de algunos productos.');
    }
  };

  const handleRecojoTrackingLinks = () => {
    const items = recojoPackages.filter((pkg) => recojoSelected.has(pkg.id));
    if (!items.length) { alert('Selecciona al menos un producto.'); return; }
    items.forEach((pkg) => {
      const esh = String(pkg.trackingEshop || '').trim();
      if (!esh) return;
      const href = URLS.eshopex(esh);
      window.open(href, '_blank', 'noopener,noreferrer');
    });
  };

  const openInventarioRecojo = () => {
    setInventarioSelected(new Set());
    setInventarioOpen(true);
  };

  const toggleInventarioSelect = (id) => {
    setInventarioSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleContabilizarRecojo = async () => {
    const items = inventarioRecojoList.filter((p) => inventarioSelected.has(p.id));
    if (!items.length) {
      alert('Selecciona al menos un producto para contabilizar.');
      return;
    }
    if (inventarioSaving) return;
    setInventarioSaving(true);
    try {
      const contabilizadoAt = new Date().toISOString();
      const results = await Promise.allSettled(items.map(async (p) => {
        const res = await api.put(`/tracking/producto/${p.id}`, { contabilizadoAt });
        return { productoId: p.id, tracking: res?.data ?? res };
      }));
      const updated = results
        .filter((result) => result.status === 'fulfilled')
        .map((result) => result.value);
      updated.forEach(({ productoId, tracking }) => applyTrackingUpdate(productoId, tracking));
      const completedIds = new Set(updated.map((item) => item.productoId));
      setInventarioSelected((prev) => {
        const next = new Set(prev);
        completedIds.forEach((id) => next.delete(id));
        return next;
      });
      if (updated.length !== items.length) {
        alert('Algunos productos no se pudieron contabilizar.');
      }
    } catch (err) {
      console.error(err);
      alert('No se pudo completar el cotejo de inventario.');
    } finally {
      setInventarioSaving(false);
    }
  };

  const markPagoLoading = (key, on) => {
    setEshopexPagoLoading((prev) => {
      const next = new Set(prev);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });
  };

  const markVincularLoading = (key, on) => {
    setEshopexVincularLoading((prev) => {
      const next = new Set(prev);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });
  };

  const getDespachoGroupValue = (item) =>
    String(item?.envioGrupoId ?? item?.envioGrupo ?? item?.envioGrupoID ?? '').trim();

  const getCasilleroDespachoKey = (item) => {
    if (item?.__personal) return `personal:${item.personalId || item.id || ''}`;
    const group = getDespachoGroupValue(item);
    return group ? `grupo:${group}` : `producto:${item?.id || ''}`;
  };

  const markCasilleroDespachoLoading = (key, on) => {
    setCasilleroDespachoLoading((prev) => {
      const next = new Set(prev);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });
  };

  const openEshopexVincularModal = (row) => {
    setEshopexVincularRow(row || null);
    setEshopexVincularOpen(true);
  };

  const parseEshopexFecha = (value) => {
    const raw = String(value || '').trim();
    if (!raw) return '';
    if (/^null$/i.test(raw)) return '';
    const monthMap = {
      jan: '01',
      feb: '02',
      mar: '03',
      apr: '04',
      may: '05',
      jun: '06',
      jul: '07',
      aug: '08',
      sep: '09',
      oct: '10',
      nov: '11',
      dec: '12',
    };
    const monMatch = raw.match(/([A-Za-z]{3,})\s*[-/ ]?\s*(\d{1,2})\s*[-/ ]?\s*(\d{4})/);
    if (monMatch) {
      const monToken = monMatch[1].slice(0, 3).toLowerCase();
      const mm = monthMap[monToken] || '';
      const dd = String(monMatch[2]).padStart(2, '0');
      const yyyy = monMatch[3];
      if (mm) return `${yyyy}-${mm}-${dd}`;
    }
    const parts = raw.match(/\d+/g) || [];
    if (parts.length < 3) return '';
    let year = '';
    let month = '';
    let day = '';
    if (parts[0].length === 4) {
      year = parts[0];
      month = parts[1];
      day = parts[2];
    } else if (parts[2] && parts[2].length === 4) {
      day = parts[0];
      month = parts[1];
      year = parts[2];
    } else {
      day = parts[0];
      month = parts[1];
      year = parts[2].length === 2 ? `20${parts[2]}` : parts[2];
    }
    if (!year || !month || !day) return '';
    return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  };

  const parseEshopexPeso = (value) => {
    const raw = String(value || '').trim();
    if (!raw) return null;
    if (/^null$/i.test(raw)) return null;
    const normalized = raw
      .replace(/,/g, '.')
      .replace(/[^0-9.]+/g, ' ')
      .trim();
    if (!normalized) return null;
    const token = normalized.split(/\s+/).find(Boolean) || '';
    if (!token) return null;
    const parsed = Number(token);
    if (!Number.isFinite(parsed) || parsed <= 0) return null;
    return Number(parsed.toFixed(2));
  };

  const handleEshopexPrepago = async (row) => {
    const accountKey = String(row?.account || '').trim().toLowerCase();
    const code = String(row?.guia || '').trim();
    const key = `${code}-${accountKey}`;
    if (!accountKey) {
      alert('No se encontro la cuenta de Eshopex para este registro.');
      return;
    }
    if (eshopexPagoLoading.has(key)) return;
    markPagoLoading(key, true);
    try {
      const res = await api.post('/tracking/eshopex-prepago', { account: accountKey });
      const url = res?.url || res?.confirmUrl || '';
      if (!url) throw new Error('Sin URL de confirmacion');
      window.open(url, '_blank', 'noopener,noreferrer');
    } catch (err) {
      console.error(err);
      alert('No se pudo iniciar el pago en Eshopex.');
    } finally {
      markPagoLoading(key, false);
    }
  };

  const recojoCasilleros = React.useMemo(() => {
    const map = {};
    for (const pkg of recojoPackages || []) {
      const t = pkg.tracking || {};
      const esh = String(pkg.trackingEshop || '').trim();
      const cargaRow = getEshopexCargaRow(esh);
      const estatusEsho = normalizeCargaStatus(t?.estatusEsho || cargaRow?.estado || '');
      const casRaw = String(pkg.casillero || t?.casillero || '').trim();
      const casKey = casRaw.toLowerCase();
      const accountFromCas = casKey ? accountByCasillero[casKey] : '';
      const accountKey = String(cargaRow?.account || accountFromCas || '').trim().toLowerCase();
      const casLabel = casRaw || (accountKey ? casilleroByAccount[accountKey] : '') || '';
      if (!casLabel) continue;
      const key = casLabel.toLowerCase();
      if (!map[key]) {
        map[key] = {
          casKey: key,
          casLabel,
          accountKey: accountKey || '',
          total: 0,
          ready: 0,
          payable: 0,
        };
      }
      map[key].total += 1;
      if (!map[key].accountKey && accountKey) {
        map[key].accountKey = accountKey;
      }
      if (isEshopexAtBranch(estatusEsho) || /ENTREGADO/i.test(estatusEsho)) {
        map[key].ready += 1;
      }
      // El estado guardado del tracking tambien es valido para pagar. La carga
      // externa puede llegar incompleta, pero la cuenta se puede resolver por casillero.
      if (canPayEshopexPickup({ status: estatusEsho, account: accountKey })) {
        map[key].payable += 1;
      }
    }
    return Object.values(map)
      .filter((item) => item.ready > 0)
      .sort((a, b) => b.ready - a.ready || a.casLabel.localeCompare(b.casLabel));
  }, [recojoPackages, getEshopexCargaRow, accountByCasillero, casilleroByAccount]);

  const handleEshopexVincular = async (row, producto) => {
    const code = String(row?.guia || '').trim();
    const productoId = producto?.id;
    const key = `${code}-vincular-${productoId || 'na'}`;
    if (!code) return;
    if (eshopexVincularLoading.has(key)) return;
    if (!productoId) return;
    markVincularLoading(key, true);
    try {
      const fecha = parseEshopexFecha(row?.fechaRecepcion || '');
      const peso = parseEshopexPeso(row?.peso || '');
      const payload = {
        trackingEshop: code,
        estatusEsho: normalizeCargaStatus(row?.estado || ''),
      };
      if (fecha) payload.fechaRecepcion = fecha;
      const res = await api.put(`/tracking/producto/${productoId}`, payload);
      if (peso != null && producto.valor) {
        const updated = await api.patch(`/productos/${productoId}`, { valor: { peso }, recalcularEnvio: true });
        applyProductoUpdate(updated?.data ?? updated, { closeModal: false });
      } else {
        applyTrackingUpdate(productoId, res?.data ?? res);
      }
      await refreshProductos({ force: true, useCache: false, silent: true });
      setEshopexVincularOpen(false);
    } catch (err) {
      console.error(err);
      alert('No se pudo vincular el tracking Eshopex.');
    } finally {
      markVincularLoading(key, false);
    }
  };

  const handleEshopexGuardarPersonal = async (row) => {
    const code = String(row?.guia || '').trim();
    if (!code) return;
    const accountKey = String(row?.account || '').trim().toLowerCase();
    const casillero = accountKey ? casilleroByAccount[accountKey] : '';
    const fecha = parseEshopexFecha(row?.fechaRecepcion || '');
    const peso = parseEshopexPeso(row?.peso || '');
    const valorRaw = String(row?.valor || '').replace(/,/g, '.').replace(/[^0-9.]+/g, ' ').trim();
    const valorDec = Number(valorRaw.split(/\s+/).find(Boolean) || 0);
    const item = {
      id: code,
      trackingEshop: code,
      descripcion: String(row?.descripcion || 'Personal').trim() || 'Personal',
      peso,
      valorDec: Number.isFinite(valorDec) ? valorDec : 0,
      costoEnvio: calculatePersonalShipping(peso, valorDec),
      estatusEsho: normalizeCargaStatus(row?.estado || ''),
      fechaRecepcion: fecha,
      fechaRecepcionRaw: row?.fechaRecepcion || '',
      casillero: casillero || '',
      account: row?.account || '',
      despacho: false,
      recogido: false,
      createdAt: new Date().toISOString(),
    };
    try {
      const saved = await api.post('/productos/personal-eshopex', item);
      setPersonalEshopex((prev) => {
        const list = Array.isArray(prev) ? prev : [];
        const idx = list.findIndex((x) => String(x?.trackingEshop || x?.guia || '').trim() === code);
        if (idx >= 0) {
          const next = [...list];
          next[idx] = saved;
          return next;
        }
        return [saved, ...list];
      });
      window.dispatchEvent(new Event('personal-eshopex-updated'));
      setEshopexVincularOpen(false);
    } catch (err) {
      console.error(err);
      alert('No se pudo guardar el paquete Personal.');
    }
  };

  const updatePersonalEshopex = async (personalId, patch) => {
    const saved = await api.patch(`/productos/personal-eshopex/${personalId}`, patch);
    setPersonalEshopex((prev) => (prev || []).map((item) => (
      String(item?.id || '') === String(personalId) ? saved : item
    )));
    window.dispatchEvent(new Event('personal-eshopex-updated'));
    return saved;
  };

  const startPersonalFechaEdit = (item) => {
    const current = String(item?.fechaRecepcion || '').slice(0, 10);
    setPersonalFechaEdit({
      id: String(item?.id || ''),
      value: current,
    });
  };

  const savePersonalFechaEdit = async () => {
    const id = String(personalFechaEdit?.id || '');
    const fechaRecepcion = String(personalFechaEdit?.value || '').slice(0, 10);
    if (!id || !/^\d{4}-\d{2}-\d{2}$/.test(fechaRecepcion)) {
      alert('Elige una fecha de recepcion valida.');
      return;
    }
    setPersonalFechaSaving(true);
    try {
      await updatePersonalEshopex(id, { fechaRecepcion, fechaRecepcionRaw: null });
      setPersonalFechaEdit(null);
    } catch (err) {
      console.error(err);
      alert('No se pudo cambiar la fecha de recepcion.');
    } finally {
      setPersonalFechaSaving(false);
    }
  };

  const handlePersonalDespacho = async (personalId, despacho = true) => {
    try {
      await updatePersonalEshopex(personalId, {
        despacho,
        despachoAt: despacho ? undefined : null,
      });
    } catch (err) {
      console.error(err);
      alert(despacho ? 'No se pudo marcar como despacho.' : 'No se pudo anular el despacho.');
    }
  };

  const togglePersonalSelect = (id) => {
    setPersonalSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleCopyPersonalCodigos = async () => {
    const items = (personalEshopex || [])
      .filter((item) => {
        const id = String(item?.id || item?.trackingEshop || item?.guia || '');
        return id && personalSelected.has(id) && !item?.recogido;
      })
      .map((item) => ({
        casillero: item?.casillero,
        trackingEshop: item?.trackingEshop || item?.guia,
      }));
    if (!items.length) { alert('Selecciona al menos un paquete Personal.'); return; }
    const text = buildRecojoCodigosText(items);
    try {
      await navigator.clipboard.writeText(text);
      alert('Casilleros y códigos seleccionados copiados para Roberto.');
    } catch {
      alert('No se pudieron copiar los códigos. Revisa los permisos del portapapeles.');
    }
  };

  const handlePersonalRecogidoSelected = async () => {
    const selectedItems = (personalEshopex || []).filter((item) => {
      const id = String(item?.id || item?.trackingEshop || item?.guia || '');
      return id && personalSelected.has(id) && !item?.recogido;
    });
    if (!selectedItems.length) {
      alert('Selecciona al menos un paquete Personal.');
      return;
    }
    if (!personalRecojoDate) {
      alert('Elige una fecha de recojo.');
      return;
    }
    const ids = selectedItems.map((item) => String(item?.id || item?.trackingEshop || item?.guia || ''));
    setPersonalRecogidoLoading((prev) => new Set([...prev, ...ids]));
    try {
      const results = await Promise.allSettled(
        ids.map((id) =>
          updatePersonalEshopex(id, {
            recogido: true,
            fechaRecogido: personalRecojoDate,
            despacho: false,
            despachoAt: null,
          }),
        ),
      );
      const savedIds = new Set(
        results
          .filter((result) => result.status === 'fulfilled')
          .map((result) => String(result.value?.id || ''))
          .filter(Boolean),
      );
      setPersonalSelected((prev) => {
        const next = new Set(prev);
        savedIds.forEach((id) => next.delete(id));
        return next;
      });
      if (savedIds.size) {
        const grupos = new Map();
        selectedItems
          .filter((item) => savedIds.has(String(item?.id || '')))
          .forEach((item) => {
            const cas = String(item?.casillero || 'Sin casillero').trim() || 'Sin casillero';
            const nombre = String(item?.descripcion || 'Personal').trim() || 'Personal';
            const esh = String(item?.trackingEshop || item?.guia || '').trim();
            if (!grupos.has(cas)) grupos.set(cas, []);
            grupos.get(cas).push([nombre, esh].filter(Boolean).join(' | '));
          });
        const lineas = [`Paquetes recojo ${personalRecojoDate}`];
        Array.from(grupos.entries())
          .sort(([a], [b]) => String(a).localeCompare(String(b)))
          .forEach(([cas, rows]) => {
            lineas.push('', cas);
            rows
              .sort((a, b) => String(a).localeCompare(String(b)))
              .forEach((row) => lineas.push(row));
          });
        const url = `https://wa.me/+51938597478?text=${encodeURIComponent(lineas.join('\n'))}`;
        window.open(url, '_blank', 'noopener,noreferrer');
      }
      if (savedIds.size !== ids.length) {
        alert('Algunos paquetes Personal no se pudieron marcar como recogidos.');
      }
    } catch (err) {
      console.error(err);
      alert('No se pudo marcar como recogido.');
    } finally {
      setPersonalRecogidoLoading((prev) => {
        const next = new Set(prev);
        ids.forEach((id) => next.delete(id));
        return next;
      });
    }
  };

  const handleCasilleroDespacho = async (item, despacho = true) => {
    if (!item?.__personal && !item?.id) return;
    const loadingKey = getCasilleroDespachoKey(item);
    if (!loadingKey || casilleroDespachoLoading.has(loadingKey)) return;
    markCasilleroDespachoLoading(loadingKey, true);
    if (item?.__personal) {
      await handlePersonalDespacho(item.personalId, despacho);
      markCasilleroDespachoLoading(loadingKey, false);
      return;
    }
    try {
      const group = getDespachoGroupValue(item);
      const targets = group
        ? (productosRef.current || []).filter((p) => getDespachoGroupValue(p) === group)
        : [item];
      const endpointSuffix = despacho ? 'despacho-casillero' : 'despacho-casillero/anular';
      const toUpdate = targets.filter((p) => Boolean(p?.despacho) !== despacho);
      const updatedList = await Promise.all(
        toUpdate.map((p) => api.patch(`/productos/${p.id}/${endpointSuffix}`, {})),
      );
      const updatedById = new Map(updatedList.map((p) => [Number(p.id), p]));
      const targetIds = new Set(targets.map((p) => Number(p.id)));
      setProductos((prev) => (prev || []).map((p) => {
        const updated = updatedById.get(Number(p.id));
        if (updated) return { ...p, ...updated, despacho };
        if (targetIds.has(Number(p.id))) return { ...p, despacho };
        return p;
      }));
      refreshProductos({ force: true, useCache: false, silent: true });
    } catch (err) {
      console.error(err);
      alert(despacho ? 'No se pudo marcar el producto como despacho.' : 'No se pudo anular el despacho del producto.');
    } finally {
      markCasilleroDespachoLoading(loadingKey, false);
    }
  };

  const handlePersonalRemove = async (personalId) => {
    const ok = window.confirm('Quitar este paquete de Personal?');
    if (!ok) return;
    try {
      await api.del(`/productos/personal-eshopex/${personalId}`);
      setPersonalEshopex((prev) => (prev || []).filter((item) => String(item?.id || '') !== String(personalId)));
      window.dispatchEvent(new Event('personal-eshopex-updated'));
    } catch (err) {
      console.error(err);
      alert('No se pudo quitar el paquete Personal.');
    }
  };

  // Colores Tailwind por estado
  const badgeClasses = (estado) => {
    switch (normalizeEstado(estado)) {
      case 'comprado_sin_tracking':
        return 'bg-slate-100 text-slate-700 border border-slate-300';
      case 'comprado_en_camino':
        return 'bg-[#d6effe] text-[#009eff] border border-[#90b5fe]';
      case 'en_eshopex':
        return 'bg-amber-100 text-amber-800 border border-amber-300';
      case 'recogido':
        return 'bg-emerald-100 text-emerald-800 border border-emerald-300';
      default:
        return 'bg-gray-100 text-gray-700 border border-gray-300';
    }
  };

  // Reemplaza tu helper por emojis:
  const iconFromEstado = (estado) => {
    switch (normalizeEstado(estado)) {
      case 'comprado_sin_tracking':
        return <span role="img" aria-label="Paquete" className="text-lg">{"\uD83D\uDCE6"}</span>;
      case 'comprado_en_camino':
        return <span role="img" aria-label="Camion" className="text-lg">{"\uD83D\uDE9A"}</span>;
      case 'en_eshopex':
        return <span role="img" aria-label="Pin" className="text-lg">{"\uD83D\uDCCD"}</span>;
      case 'recogido':
        return <span role="img" aria-label="Check" className="text-lg">{"\u2705"}</span>;
      default:
        return <span role="img" aria-label="Desconocido" className="text-lg">{"\u2753"}</span>;
    }
  };





  // Bases de URL por operador declarado por backend
  const URLS = {
    usps: (code) => `https://tools.usps.com/go/TrackConfirmAction?tLabels=${encodeURIComponent(code)}`,
    ups: (code) => `https://www.ups.com/track?tracknum=${encodeURIComponent(code)}`,
    fedex: (code) => `https://www.fedex.com/fedextrack/?tracknumbers=${encodeURIComponent(code)}`,
    dhl: (code) => `https://www.dhl.com/en/express/tracking.html?AWB=${encodeURIComponent(code)}&brand=DHL`,
    amazon: (code) => `https://www.amazon.com/progress-tracker/package?trackingId=${encodeURIComponent(code)}`,
    eshopex: (code) => `https://usamybox.com/internacional/tracking_box.php?nrotrack=${encodeURIComponent(code)}`,
  };

  const buildUsaTrackingLink = (t) => {
    const code = String(t?.trackingUsa || '').trim();
    const operador = String(t?.transportista || '').trim().toLowerCase();
    if (!code || !operador || !URLS[operador]) return null;
    return URLS[operador](code);
  };

  // Construye el link segun estado y datos
  const buildTrackingLink = (t) => {
    if (!t) return null;

    const trackingUsa = typeof t.trackingUsa === 'string' ? t.trackingUsa.trim() : '';
    const operadorRaw = typeof t.transportista === 'string' ? t.transportista : '';
    const operador = operadorRaw.toLowerCase();

    switch (t.estado) {
      case 'comprado_sin_tracking':
        return null;
      case 'comprado_en_camino':
        if (!trackingUsa || !operador || !URLS[operador]) return null;
        return { href: URLS[operador](trackingUsa), text: `Ver tracking ${operador.toUpperCase()}`};
      case 'en_eshopex':
        if (!trackingUsa || !operador || !URLS[operador]) return null;
        return { href: URLS[operador](trackingUsa), text: `Ver tracking ${operador.toUpperCase()}` };
      case 'recogido':
        if (trackingUsa && operador && URLS[operador]) {
          return { href: URLS[operador](trackingUsa), text: `Ver historial ${operador.toUpperCase()}` };
        }
        return null;
      default:
        return null;
    }
  };

  // SWR helpers: cache + refresh
  const [salesRevision, setSalesRevision] = useState(0);
  const productosSignature = React.useMemo(() => productos.map((item) => item.id).filter(Boolean).sort((a, b) => a - b).join(','), [productos]);
  const refreshProductos = useCallback(async ({ force = false, useCache = true, silent = false, withResumen = true } = {}) => {
    if (!silent) { setCargando(true); setError(null); }
    try {
      const data = await getProductos({ maxAgeMs: force || !useCache ? 0 : 60_000 });
      const lista = onlyProducts(data);
      setProductos(lista);
      writeCache(lista, ventasRef.current, resumenRef.current, adelantosRef.current);
      if (withResumen) fetchResumen({ refresh: false });
      return lista;
    } catch (error) {
      setError(`No se pudieron cargar los productos. ${error?.message || ''}`);
      return null;
    } finally { if (!silent) setCargando(false); }
  }, [fetchResumen]);

  // Varios guardados seguidos (cola en segundo plano) comparten una sola recarga de /productos.
  const refreshTimerRef = useRef(null);
  const scheduleProductosRefresh = useCallback(() => {
    clearTimeout(refreshTimerRef.current);
    refreshTimerRef.current = setTimeout(() => {
      refreshProductos({ force: true, useCache: false, silent: true });
    }, 600);
  }, [refreshProductos]);
  useEffect(() => () => clearTimeout(refreshTimerRef.current), []);

  useEffect(() => {
    const handleViewActivated = (event) => {
      if (event?.detail?.view === 'productos') {
        refreshProductos({ useCache: true, silent: true });
      }
    };
    const salesChanged = recargarAlEstarVisible('productos', () => {
      ventasPrefetchRef.current = null; // una venta nueva invalida la precarga
      fetchResumen({ refresh: true });
      Promise.resolve().then(() => refreshProductos({ force: true, useCache: false, silent: true }));
      setSalesRevision((value) => value + 1);
    });
    window.addEventListener('app-view-activated', handleViewActivated);
    window.addEventListener('ventas-updated', salesChanged);
    window.addEventListener('gastos:changed', salesChanged);
    return () => { salesChanged.cancelar(); window.removeEventListener('app-view-activated', handleViewActivated); window.removeEventListener('ventas-updated', salesChanged); window.removeEventListener('gastos:changed', salesChanged); };
  }, [refreshProductos, fetchResumen]);

  // Carga inicial: intenta cache, pero si no hay data hace fetch
  useEffect(() => {
    if (didInitRef.current) return;
    didInitRef.current = true;
    let mounted = true;
    // Resumen, ventas y adelantos no dependen de /productos: salen en paralelo con él
    // en vez de esperar a que llegue la lista (antes eran 2 rondas en serie).
    fetchResumen({ refresh: false });
    ventasPrefetchRef.current = Promise.all([
      api.get('/ventas/ultimas'),
      api.get('/ventas/adelantos/ultimos'),
    ]);
    ventasPrefetchRef.current.catch(() => {});
    (async () => {
      if (!mounted) return;
      await refreshProductos({ useCache: true, force: productos.length === 0, withResumen: false });
    })();
    return () => { mounted = false; };
  }, [fetchResumen, refreshProductos, productos.length]);
  useEffect(() => {
    let mounted = true;
    (async () => {
      if (!productosSignature) return;
      const cache = readCache();
      const cacheFresh = cache && cache.ts && Date.now() - cache.ts <= CACHE_TTL_MS;
      const cacheHasVentas = cacheFresh && cache?.ventasMap && Object.keys(cache.ventasMap).length > 0;
      const cacheHasAdelantos = cacheFresh && cache?.adelantosMap && Object.keys(cache.adelantosMap).length > 0;
      if (cacheHasVentas) {
        setVentasMap(cache.ventasMap || {});
      }
      if (cacheHasAdelantos) {
        setAdelantosMap(cache.adelantosMap || {});
      }
      // El cache se muestra de inmediato, pero siempre se confirma contra el servidor.
      try {
        const ids = productosSignature.split(',').map(Number);

        // La primera vez reutiliza la petición lanzada al montar.
        const prefetch = ventasPrefetchRef.current;
        ventasPrefetchRef.current = null;
        const [ventasData, adelantosData] = await (prefetch || Promise.all([
          api.get('/ventas/ultimas'),
          api.get('/ventas/adelantos/ultimos'),
        ]));
        const ventasArr = Array.isArray(ventasData)
          ? ventasData
          : (Array.isArray(ventasData?.items) ? ventasData.items
            : (Array.isArray(ventasData?.data) ? ventasData.data : []));
        const adelantosArr = Array.isArray(adelantosData)
          ? adelantosData
          : (Array.isArray(adelantosData?.items) ? adelantosData.items
            : (Array.isArray(adelantosData?.data) ? adelantosData.data : []));
        const map = {};
        const adelantos = {};
        ventasArr.forEach((v) => {
          if (v && v.productoId != null) map[v.productoId] = v;
        });
        adelantosArr.forEach((a) => {
          if (a && a.productoId != null) adelantos[a.productoId] = a;
        });
        ids.forEach((id) => {
          if (map[id] === undefined) map[id] = null;
          if (adelantos[id] === undefined) adelantos[id] = null;
        });
        if (!mounted) return;
        setVentasMap(map);
        setAdelantosMap(adelantos);
        writeCache(productosRef.current, map, resumenRef.current, adelantos);
      } catch (e) {
        console.error('Error cargando ventas:', e);
      }
    })();
    return () => { mounted = false; };
  }, [productosSignature, salesRevision]);

  const displayedProductos = React.useMemo(() => {

    const ts = (p) => {
      const fc = getFechaCompra(p);
      const t = fc ? Date.parse(fc) : 0;
      return Number.isFinite(t) ? t : 0;
    };
    const pickupTs = (p) => {
      const fr = getFechaRecojo(p);
      const t = fr ? Date.parse(fr) : 0;
      return Number.isFinite(t) ? t : 0;
    };
    const saleTs = (p) => {
      const fv = getFechaVenta(p);
      const t = fv ? Date.parse(fv) : 0;
      return Number.isFinite(t) ? t : 0;
    };

    let list = (Array.isArray(productos) ? productos : []).filter(p => esPerdidoReembolso(p) === soloPerdidosRe);
    // --- Filtro por tracking (USA / Eshopex) ---
    const porCodigoOTracking = filterProductsByCodeOrTracking(list, trackingQuery);
    // La serie y el IMEI están en la ficha de inventario: el servidor devuelve qué productos coinciden.
    // Una serie o IMEI exacto manda: solo se muestra su producto.
    list = identificadorIds.size
      ? list.filter((p) => identificadorIds.has(p.id))
      : porCodigoOTracking;

    if (filtroAnio !== 'todos') {
      list = list.filter((p) => (purchaseYear(p) || 'sin-fecha') === filtroAnio);
    }


    if (soloEnCamino) {
      list = list.filter((p) => {
        const estado = String(getLastTracking(p)?.estado || '').toLowerCase();
        return estado === 'comprado_en_camino';
      });
    }
    if (soloEnEshopex) {
      list = list.filter((p) => String(getLastTracking(p)?.estado || '').toLowerCase() === 'en_eshopex');
    }
    if (soloDisponibles) {
      list = list.filter((p) => {
        const t = getLastTracking(p);
        const venta = ventasMap[p.id] || null;
        const adelanto = adelantosMap[p.id] || null;
        const accessoryAvailable = String(p?.tipo).toLowerCase() === 'accesorios'
          && Number(p.stockActual || 0) > 0
          && isPickedUpTracking(t);
        return (accessoryAvailable || isPickedUpTracking(t)) && (accessoryAvailable || !venta) && !adelanto;
      });
    }
    if (soloVendidos) {
      list = list.filter((p) => Boolean(ventasMap[p.id]));
    }
    if (soloAdelanto) {
      list = list.filter((p) => Boolean(adelantosMap[p.id]));
    }

    if (filtroEstado !== 'todos') {
      list = list.filter((p) => String(p?.estado || '').trim().toLowerCase() === filtroEstado);
    }

    // Filtro por tipo ("otro" = todo lo que NO es macbook ni ipad)
    if (filtroTipo !== 'todos') {
      const matchTipo = (tipo) => {
        const t = normalizeProductType(tipo);
        if (filtroTipo === 'otro') {
          return t === 'otro' || !PRODUCT_TYPE_OPTIONS.includes(t);
        }
        return t === filtroTipo;
      };
      list = list.filter((p) => matchTipo(p.tipo));
    }

    // Subfiltros por procesador y tamano (segun tipo)
    if (filtroTipo !== 'todos') {
      const procTerm = String(filtroProc || '').toLowerCase();
      const tamTerm = String(filtroTam || '').toLowerCase();
      const gamaTerm = String(filtroGama || '').toLowerCase();

      list = list.filter((p) => {
        const tipo = normalizeProductType(p.tipo);
        const d = p.detalle || {};
        const gamaP = String(d.gama || p.gama || '').toLowerCase();

        if (tipo === 'macbook' || tipo === 'ipad') {
          // Filtro por procesador (si aplica)
          if (procTerm !== 'todos') {
            const proc = String(d.procesador || '').toLowerCase();
            if (proc !== procTerm) return false;
          }
          if (gamaTerm !== 'todos' && gamaP !== gamaTerm) return false;
          // Filtro por tamano (si aplica)
          if (tamTerm !== 'todos') {
            const tam = String(getTam(d) || '').toLowerCase();
            if (tam !== tamTerm) return false;
          }
          return true;
        }

        if (tipo === 'iphone') {
          if (tamTerm !== 'todos') {
            const numero = String(d.numero || '').toLowerCase();
            if (numero !== tamTerm) return false;
          }
          if (gamaTerm !== 'todos') {
            const modelo = String(d.modelo || '').toLowerCase();
            return modelo === gamaTerm;
          }
          return true;
        }

        if (tipo === 'pantalla') {
          // Para Pantalla, el selector "Procesador" es en realidad el tamano
          if (procTerm !== 'todos') {
            const tam = String(getTam(d) || '').toLowerCase();
            return tam === procTerm;
          }
          return true;
        }

        if (gamaTerm !== 'todos') {
          return gamaP === gamaTerm;
        }

        // Otros tipos no tienen subfiltros
        return true;
      });
    }


    if (soloVendidos) {
      list.sort((a, b) => saleTs(b) - saleTs(a)); // ventas mas recientes arriba
    } else if (soloDisponibles) {
      list.sort((a, b) => pickupTs(b) - pickupTs(a)); // recojos mas recientes arriba
    } else {
      list.sort((a, b) => ts(b) - ts(a)); // mas nuevos arriba (fecha compra)
    }
    return list;
  }, [productos, ventasMap, adelantosMap, soloDisponibles, soloVendidos, soloPerdidosRe, soloAdelanto, soloEnCamino, soloEnEshopex, filtroEstado, filtroTipo, filtroProc, filtroTam, filtroGama, filtroAnio, trackingQuery, identificadorIds, getFechaVenta, getLastTracking]);

  const paquetesSinVendedor = React.useMemo(() => {
    return (productos || []).filter((p) => !String(p?.vendedor || '').trim());
  }, [productos]);
  const showSellerAssignButton = paquetesSinVendedor.length > 5;

  useEffect(() => {
    if (!sellerAssignOpen) return;
    const nextDrafts = {};
    paquetesSinVendedor.forEach((p) => {
      nextDrafts[p.id] = String(p?.vendedor || '').trim();
    });
    setSellerAssignDrafts(nextDrafts);
    setSellerAssignSelected(new Set());
  }, [sellerAssignOpen, paquetesSinVendedor]);





  const abrirCrear = () => { setProductoSeleccionado(null); setModalModo('crear'); };
  const abrirDetalle = (p) => { setProductoSeleccionado(p); setModalModo('detalle'); };
  const abrirCostos = (p) => { setProductoSeleccionado(p); setModalModo('costos'); };
  const abrirTrack = (p) => { setProductoSeleccionado(p); setModalModo('track'); };
  const abrirDec = (p) => { setProductoSeleccionado(p); setModalModo('dec'); };
  const abrirFacu = () => { setProductoSeleccionado(null); setModalModo('facu'); };
  const abrirSellerAssign = () => { setSellerAssignOpen(true); };
  const cerrarSellerAssign = () => {
    if (sellerAssignSaving) return;
    setSellerAssignOpen(false);
  };
  const abrirFotosManual = (seed = null) => {
    if (seed) {
      setFotosManualSeed({
        trackingEshop: seed.trackingEshop || '',
        fechaRecepcion: seed.fechaRecepcion || '',
      });
    } else {
      setFotosManualSeed({ trackingEshop: '', fechaRecepcion: '' });
    }
    setModalModo('fotosManual');
  };
  const abrirSnImeiScanner = () => setSnImeiScannerOpen(true);
  const cerrarModal = () => { setModalModo(null); setProductoSeleccionado(null); setProductoEnCasillero(null); };
  const abrirCasillero = (cas) => { setSelectedCasillero(cas); setModalModo('casillero'); };
  const abrirAdelantoSelect = (p) => {
    setAdelantoProducto(p || null);
    setAdelantoActivo(null);
    setAdelantoModo('select');
  };
  const abrirAdelantoCreate = (p) => {
    setAdelantoProducto(p || null);
    setAdelantoActivo(null);
    setAdelantoModo('create');
  };
  const abrirAdelantoDetalle = (p, adelanto) => {
    setAdelantoProducto(p || null);
    setAdelantoActivo(adelanto || null);
    setAdelantoModo('detail');
  };
  const abrirAdelantoCompletar = (p, adelanto) => {
    setAdelantoProducto(p || null);
    setAdelantoActivo(adelanto || null);
    setAdelantoModo('complete');
  };
  const cerrarAdelanto = () => {
    setAdelantoModo(null);
    setAdelantoProducto(null);
    setAdelantoActivo(null);
  };

  const applyProductoUpdate = (updated, { isNuevo = false, closeModal = true } = {}) => {
    setProductos(list => {
      const next = isNuevo
        ? [updated, ...list]
        : list.map(p => (p.id === updated.id ? updated : p));
      writeCache(next, ventasRef.current, resumenRef.current, adelantosRef.current);
      return next;
    });
    window.dispatchEvent(new CustomEvent('productos-updated', { detail: { producto: updated } }));
    if (closeModal) cerrarModal();
  };

  const openRecojoCostEdit = (pkg) => {
    setRecojoCostEdit(pkg || null);
    setRecojoCostValue(String(getRecojoPackageShippingCost(pkg).toFixed(2)));
    setRecojoCostError('');
  };

  const closeRecojoCostEdit = () => {
    if (recojoCostSaving) return;
    setRecojoCostEdit(null);
    setRecojoCostValue('');
    setRecojoCostError('');
  };

  const saveRecojoCost = async (event) => {
    event?.preventDefault?.();
    if (!recojoCostEdit || recojoCostSaving) return;
    const nextTotal = Number(recojoCostValue);
    if (!Number.isFinite(nextTotal) || nextTotal < 0) {
      setRecojoCostError('Ingresa un costo válido.');
      return;
    }
    const unique = new Map();
    const source = Array.isArray(recojoCostEdit.productos) && recojoCostEdit.productos.length
      ? recojoCostEdit.productos
      : (recojoCostEdit.product ? [recojoCostEdit.product] : []);
    source.forEach((product) => {
      if (product?.id != null && product?.valor) unique.set(String(product.id), product);
    });
    const packageProducts = Array.from(unique.values());
    if (!packageProducts.length) {
      setRecojoCostError('Este paquete no tiene un producto editable.');
      return;
    }

    setRecojoCostSaving(true);
    setRecojoCostError('');
    try {
      const currentCosts = packageProducts.map((product) => {
        const value = product.valor || {};
        const cost = Number(value.costoEnvioProrrateado ?? value.costoEnvio ?? 0);
        return Number.isFinite(cost) && cost > 0 ? cost : 0;
      });
      const currentTotal = currentCosts.reduce((sum, cost) => sum + cost, 0);
      let assigned = 0;
      const updates = await Promise.all(packageProducts.map(async (product, index) => {
        const currentValue = product.valor || {};
        const isLast = index === packageProducts.length - 1;
        const weight = currentTotal > 0 ? currentCosts[index] / currentTotal : 1 / packageProducts.length;
        const allocation = isLast
          ? Number((nextTotal - assigned).toFixed(2))
          : Number((nextTotal * weight).toFixed(2));
        assigned += allocation;
        const field = product.envioGrupoId ? 'costoEnvioProrrateado' : 'costoEnvio';
        return api.patch(`/productos/${product.id}`, {
          valor: {
            valorProducto: Number(currentValue.valorProducto),
            valorDec: Number(currentValue.valorDec),
            peso: Number(currentValue.peso),
            fechaCompra: String(currentValue.fechaCompra || '').slice(0, 10),
            [field]: allocation,
          },
        });
      }));
      updates.forEach((updated) => applyProductoUpdate(updated, { isNuevo: false, closeModal: false }));
      setRecojoCostEdit(null);
      setRecojoCostValue('');
      await refreshProductos({ force: true, useCache: false, silent: true });
    } catch (error) {
      console.error('[Recojo Eshopex] costo de envío:', error);
      setRecojoCostError('No se pudo actualizar el costo.');
    } finally {
      setRecojoCostSaving(false);
    }
  };

  const applyTrackingUpdate = (productoId, tracking) => {
    if (!productoId || !tracking) return;
    setProductos(list => {
      let changedProduct = null;
      const next = list.map(p => {
        if (p.id !== productoId) return p;
        const prev = Array.isArray(p.tracking) ? p.tracking : [];
        const merged = [tracking, ...prev.filter(t => t && t.id !== tracking.id)];
        changedProduct = { ...p, tracking: merged };
        return changedProduct;
      });
      writeCache(next, ventasMap, resumenRef.current, adelantosRef.current);
      if (changedProduct) window.dispatchEvent(new CustomEvent('productos-updated', { detail: { producto: changedProduct } }));
      return next;
    });
  };

  const guardarDetalleProducto = (id, payload, { extraLinks = [] } = {}) => {
    const target = (productosRef.current || []).find((item) => item.id === id);
    const markSaving = (on) => setSavingProductos((prev) => {
      if (on === prev.has(id)) return prev;
      const next = new Set(prev);
      if (on) next.add(id); else next.delete(id);
      return next;
    });
    markSaving(true);
    // Cola global: el modal ya se cerró; varias ediciones del mismo producto se aplican en orden.
    enqueueOperation({
      label: `Editar MS-${target ? (displayProductCode(target) ?? id) : id}`,
      lockKey: `producto:${id}`,
      run: async (state) => {
        if (!state.updated) {
          const res = await api.patch('/productos/' + id, payload);
          state.updated = res?.data ?? res;
        }
        if (extraLinks.length && !state.linksDone) {
          await Promise.allSettled(extraLinks.map((linkId) => api.patch(`/productos/${linkId}`, { vincularCon: id })));
          state.linksDone = true;
        }
        return state.updated;
      },
      onSuccess: (updated) => {
        markSaving(false);
        applyProductoUpdate(updated, { isNuevo: false, closeModal: false });
        const nextSeller = String(updated?.vendedor || payload?.vendedor || '').trim();
        if (isPedidoSeller(nextSeller)) {
          setVentasMap((prev) => {
            const current = prev?.[id];
            if (!current || !shouldSyncVentaSeller(current.vendedor)) return prev;
            const next = { ...prev, [id]: { ...current, vendedor: nextSeller } };
            writeCache(productosRef.current, next, resumenRef.current, adelantosRef.current);
            return next;
          });
        }
        if (extraLinks.length || (payload.valor && (target?.envioGrupoId || updated?.envioGrupoId))) scheduleProductosRefresh();
      },
      onError: () => markSaving(false),
    });
  };

  const handleSaved = (updated, trackingUpdate) => {
    const currentList = productosRef.current || [];
    const isNuevo = updated?.id ? !currentList.some((p) => p.id === updated.id) : modalModo === 'crear';
    applyProductoUpdate(updated, { isNuevo, closeModal: false });
    const nextSeller = String(updated?.vendedor || '').trim();
    if (updated?.id && isPedidoSeller(nextSeller)) {
      setVentasMap((prev) => {
        const current = prev?.[updated.id];
        if (!current || !shouldSyncVentaSeller(current.vendedor)) return prev;
        const next = { ...prev, [updated.id]: { ...current, vendedor: nextSeller } };
        writeCache(productosRef.current, next, resumenRef.current, adelantosRef.current);
        return next;
      });
    }
    if (trackingUpdate && updated?.id) {
      applyTrackingUpdate(updated.id, trackingUpdate);
    }
    scheduleProductosRefresh();
  };

  const handleSavedBatch = (created) => {
    const items = Array.isArray(created) ? created : [];
    if (!items.length) return;
    setProductos((list) => {
      const next = [...items, ...list];
      writeCache(next, ventasRef.current, resumenRef.current, adelantosRef.current);
      return next;
    });
    scheduleProductosRefresh();
  };

  const handleSavedEnCasillero = (updated) => {
    applyProductoUpdate(updated, { isNuevo: false, closeModal: false });
    setProductoEnCasillero(null);
  };

  const handleDelete = async (id) => {
    const target = productos.find((item) => item.id === id);
    const code = target ? `MS-${displayProductCode(target) ?? id}` : 'este producto';
    const vendido = Boolean(ventasRef.current[id] || adelantosRef.current[id]);
    // Varios lotes de accesorio comparten código: se indica cuál se borra.
    const lote = String(target?.tipo || '').toLowerCase() === 'accesorios'
      ? ` (lote #${id}, ${Number(target.stockActual || 0)} de ${Number(target.stockInicial || 0)} unidades)` : '';
    if (!window.confirm(`¿Eliminar definitivamente ${code}${lote}?${vendido ? ' Tiene venta o reserva registrada.' : ''}
`
      + 'Se borrarán de la base de datos el producto y sus registros asociados: ventas, reservas, cobros, ingresos en Gastos y reembolsos. '
      + 'Esta acción no se puede deshacer.')) return;
    try {
      await api.del(`/productos/${id}`);
      const nextVentas = { ...ventasRef.current };
      delete nextVentas[id];
      const nextAdelantos = { ...adelantosRef.current, [id]: null };
      ventasRef.current = nextVentas;
      adelantosRef.current = nextAdelantos;
      setVentasMap(nextVentas);
      setAdelantosMap(nextAdelantos);
      setProductos(list => {
        const next = list.filter(p => p.id !== id);
        productosRef.current = next;
        writeCache(next, nextVentas, resumenRef.current, nextAdelantos);
        return next;
      });
      window.dispatchEvent(new CustomEvent('productos-updated', { detail: { deletedId: id } }));
      // Refresca Gastos, Ganancias, Inventario y sus cachés; Productos lo trata como venta retirada.
      notifySalesChanged({ action: 'delete-product', anulada: true, productoId: id });
    } catch (e) {
      console.error(e);
      alert(e.message || 'Error al eliminar.');
    }
  };

  const guardarAsignacionVendedores = async () => {
    const entries = Object.entries(sellerAssignDrafts)
      .map(([id, vendedor]) => ({ id: Number(id), vendedor: String(vendedor || '').trim() }))
      .filter((row) => Number.isFinite(row.id) && row.id > 0 && row.vendedor);

    if (!entries.length) {
      alert('Selecciona al menos un vendedor.');
      return;
    }

    try {
      setSellerAssignSaving(true);
      const responses = await Promise.all(
        entries.map((row) => api.patch(`/productos/${row.id}`, { vendedor: row.vendedor })),
      );
      const updatedMap = new Map(
        responses
          .map((res) => res?.data ?? res)
          .filter((item) => item?.id != null)
          .map((item) => [item.id, item]),
      );

      setProductos((list) => {
        const next = list.map((p) => updatedMap.get(p.id) || p);
        writeCache(next, ventasRef.current, resumenRef.current, adelantosRef.current);
        return next;
      });

      setSellerAssignOpen(false);
      await refreshProductos({ force: true, useCache: false, silent: true });
    } catch (e) {
      console.error('[Productos] Error asignando vendedores', e);
      alert('No se pudo guardar la asignacion de vendedores.');
    } finally {
      setSellerAssignSaving(false);
    }
  };

  const toggleSellerAssignSelected = (productoId) => {
    setSellerAssignSelected((prev) => {
      const next = new Set(prev);
      if (next.has(productoId)) next.delete(productoId);
      else next.add(productoId);
      return next;
    });
  };

  const setSellerForSelected = (vendedor) => {
    if (!sellerAssignSelected.size) {
      alert('Selecciona al menos un producto.');
      return;
    }
    setSellerAssignDrafts((prev) => {
      const next = { ...prev };
      sellerAssignSelected.forEach((id) => {
        next[id] = vendedor;
      });
      return next;
    });
  };

  const toggleAllSellerAssign = () => {
    setSellerAssignSelected((prev) => {
      if (prev.size === paquetesSinVendedor.length) return new Set();
      return new Set(paquetesSinVendedor.map((p) => p.id));
    });
  };

  // === CONTADORES ===
  const stats = React.useMemo(() => {
    if (resumenVista) {
      return {
        total: resumenVista.total ?? 0,
        sinTracking: resumenVista.sinTracking ?? 0,
        enCamino: resumenVista.enCamino ?? 0,
        enEshopex: resumenVista.enEshopex ?? 0,
        disponible: resumenVista.disponible ?? 0,
        vendido: resumenVista.vendido ?? 0,
      };
    }

    const total = productos.filter(p => !esPerdidoReembolso(p)).length;
    let sinTracking = 0;
    let enCamino = 0;
    let enEshopex = 0;
    let disponible = 0;
    let vendido = 0;

    for (const p of productos) {
      if (esPerdidoReembolso(p)) continue;
      const t = p.tracking?.[0];
      const estado = t?.estado || null;
      const venta = ventasMap[p.id] || null;
      const adelanto = adelantosMap[p.id] || null;

      if (!t || estado === 'comprado_sin_tracking') sinTracking++;
      if (estado === 'comprado_en_camino') enCamino++;
      if (estado === 'en_eshopex') enEshopex++;

      if (venta) {
        vendido++;
      } else if (estado === 'recogido' && !adelanto) {
        disponible++;
      }
    }

    return { total, sinTracking, enCamino, enEshopex, disponible, vendido };
  }, [productos, ventasMap, adelantosMap, resumenVista]);

  const adelantosActivos = React.useMemo(
    () => {
      const year = new Map(productos.map((p) => [String(p.id), purchaseYear(p) || 'sin-fecha']));
      return Object.entries(adelantosMap || {})
        .filter(([pid, a]) => a && !ventasMap[pid] && (filtroAnio === 'todos' || year.get(pid) === filtroAnio))
        .length;
    },
    [adelantosMap, ventasMap, productos, filtroAnio],
  );

  const aniosDisponibles = React.useMemo(() => {
    const counts = new Map();
    for (const p of productos) {
      const year = purchaseYear(p) || 'sin-fecha';
      counts.set(year, (counts.get(year) || 0) + 1);
    }
    return [...counts.entries()]
      .sort(([a], [b]) => (a === 'sin-fecha') - (b === 'sin-fecha') || b.localeCompare(a))
      .map(([value, count]) => ({ value, count, label: value === 'sin-fecha' ? 'Sin fecha' : value }));
  }, [productos]);

  const estadoChips = [
    { key: 'todos', label: 'Todos', count: stats.total, active: !soloDisponibles && !soloEnCamino && !soloEnEshopex && !soloAdelanto && !soloVendidos && !soloPerdidosRe },
    { key: 'disponibles', label: 'Disponibles', count: stats.disponible, active: soloDisponibles },
    { key: 'enCamino', label: 'En camino', count: stats.enCamino, active: soloEnCamino },
    { key: 'enEshopex', label: 'En Eshopex', count: stats.enEshopex, active: soloEnEshopex },
    { key: 'adelanto', label: 'Con adelanto', count: adelantosActivos, active: soloAdelanto },
    { key: 'vendidos', label: 'Vendidos', count: stats.vendido, active: soloVendidos },
    { key: 'perdidosRe', label: 'Perdidos/Re', count: productos.filter(p => esPerdidoReembolso(p) && (filtroAnio === 'todos' || (purchaseYear(p) || 'sin-fecha') === filtroAnio)).length, active: soloPerdidosRe },
  ];

  const hayFiltrosActivos = !estadoChips[0].active
    || Boolean(trackingQuery.trim())
    || [filtroEstado, filtroTipo, filtroProc, filtroTam, filtroGama, filtroAnio].some((value) => value !== 'todos');

  const limpiarFiltros = () => {
    setMostrarFiltro('todos', false);
    setTrackingQuery('');
    setFiltroEstado('todos');
    setFiltroTipo('todos');
    setFiltroProc('todos');
    setFiltroTam('todos');
    setFiltroGama('todos');
    setFiltroAnio('todos');
  };

  // Convierte "S/ 1,234.50" o "$ 99" a nfmero seguro
  const toNumber = useCallback((x) => {
    if (x == null || x === '') return 0;
    if (typeof x === 'number') return x;
    if (typeof x === 'string') {
      const clean = x.replace(/[^\d.-]/g, ''); // quita S/, $, comas, espacios
      const n = Number(clean);
      return isNaN(n) ? 0 : n;
    }
    return 0;
  }, []);

  // El worker global termina la consulta aunque esta vista siga abierta. Aplicamos
  // su resultado inmediatamente para que no sea necesario recargar la pagina.
  useEffect(() => {
    const handleEshopexStatusesUpdated = (event) => {
      const nextProducts = event?.detail?.productos;
      const nextPersonal = event?.detail?.personal;
      if (Array.isArray(nextProducts)) {
        productosRef.current = nextProducts;
        setProductos(nextProducts);
      } else {
        refreshProductos({ force: true, useCache: false, silent: true });
      }
      if (Array.isArray(nextPersonal)) setPersonalEshopex(nextPersonal);
      else cargarPersonalEshopex();
    };
    window.addEventListener('eshopex-statuses-updated', handleEshopexStatusesUpdated);
    return () => window.removeEventListener('eshopex-statuses-updated', handleEshopexStatusesUpdated);
  }, [refreshProductos, cargarPersonalEshopex]);
  // Lee el monto de la venta en S/ sin importar el nombre/caso/anidacifn
  const getMontoVentaSoles = useCallback((venta) => {
    if (!venta) return 0;

    // posibles claves planas
    const claves = [
      'montoVentaSoles',
      'montoVenta',
      'monto_soles',
      'precioVentaSoles',
      'precioSoles',
      'totalSoles',
      'monto',
      'precioVenta',
      'importeSoles',
      'montoTotalSoles'
    ];

    for (const k of claves) {
      const n = toNumber(venta[k]);
      if (n) return n;
    }

    // si viniera anidado (p.ej. venta.detalle.montoSoles)
    if (venta.detalle && typeof venta.detalle === 'object') {
      const clavesDet = ['montoVentaSoles', 'montoSoles', 'precioSoles', 'totalSoles'];
      for (const k of clavesDet) {
        const n = toNumber(venta.detalle[k]);
        if (n) return n;
      }
    }

    return 0;
  }, [toNumber]);



  // === TOTALES DE MONTOS ===
  // Suma global de valorProducto ($), costoEnvio (S/), costoTotal (S/), total vendido (S/), y ganancia (S/)
  const totals = React.useMemo(() => {
    if (resumenVista) {
      const fmtS = (n) => formatDisplayMoney(n);
      const fmtU = (n) => formatDisplayMoney(n, 'USD');
      const toNum = (v) => Number(v ?? 0) || 0;
      return {
        totalGastadoUSD: fmtU(toNum(resumenVista.totalGastadoUsd)),
        totalEnvioSoles: fmtS(toNum(resumenVista.totalEnvioPen)),
        totalDecUSD: fmtU(toNum(resumenVista.totalDecUsd)),
        totalCostoSoles: fmtS(toNum(resumenVista.totalCostoPen)),
        totalVentaSoles: fmtS(toNum(resumenVista.totalVentaPen)),
        gananciaSoles: fmtS(toNum(resumenVista.gananciaPen)),
      };
    }

    let totalGastadoUSD = 0;   // suma de valorProducto ($)
    let totalEnvioSoles = 0;   // suma de costoEnvio (S/)
    let totalDecUSD = 0;
    let totalCostoSoles = 0;   // suma de costoTotal (S/)
    let totalVentaSoles = 0;   // suma de venta (S/) sflo si existe registro de venta
    let gananciaSoles = 0;     // totalVentaSoles - totalCostoSoles (por producto vendido)

    for (const p of productos) {
      const v = p.valor || {};
      const venta = ventasMap[p.id] || null;

      // Costos
      if (v.monedaCompra !== 'PEN' && v.valorProducto != null && v.valorProducto !== '') {
        totalGastadoUSD += costoNetoProducto(p).usd;
      }
      if (v.valorDec != null && v.valorDec !== '') {
        totalDecUSD += Number(v.valorDec) || 0;
      }
      if (v.costoEnvio != null && v.costoEnvio !== '') {
        totalEnvioSoles += Number(v.costoEnvio) || 0;
      }
      if (v.costoTotal != null && v.costoTotal !== '') {
        totalCostoSoles += costoNetoProducto(p).total;
      }

      // Ventas y ganancia (si existe venta)
      if (venta) {
        // Soporta distintos nombres y formateos
        const montoVenta = getMontoVentaSoles(venta);


        totalVentaSoles += montoVenta;

        const costoProducto = costoNetoProducto(p).total;
        gananciaSoles += (montoVenta - costoProducto);
      }

    }

    // Helpers de formato
    const fmtSoles = (n) => formatDisplayMoney(n);
    const fmtUSD = (n) => formatDisplayMoney(n, 'USD');

    return {
      totalGastadoUSD: fmtUSD(totalGastadoUSD),
      totalEnvioSoles: fmtSoles(totalEnvioSoles),
      totalDecUSD: fmtUSD(totalDecUSD),
      totalCostoSoles: fmtSoles(totalCostoSoles),
      totalVentaSoles: fmtSoles(totalVentaSoles),
      gananciaSoles: fmtSoles(gananciaSoles),
    };
  }, [productos, ventasMap, resumenVista, getMontoVentaSoles]);



  return (
    <div className="productos-modals-uniformes ux-page min-h-screen bg-macGray text-macDark">
      <PageHeader title="Productos" eyebrow="Operaciones" description="Compras, disponibilidad y seguimiento de tus equipos."
        actions={<>
          <ActionButton onClick={() => setVista('home')}>← Inicio</ActionButton>
          <a className="ux-button" href="#product-context">Resumen económico</a>
          <ActionButton variant="primary" onClick={abrirCrear} disabled={selectMode}>+ Agregar producto</ActionButton>
        </>} />
      {filtroAnio !== 'todos' && (
        <div className="ux-year-banner" role="status">
          <span>Mostrando solo compras de <strong>{filtroAnio === 'sin-fecha' ? 'productos sin fecha' : filtroAnio}</strong>: tarjetas, tabla y resumen económico.</span>
          <button type="button" className="ux-link-button" onClick={() => setFiltroAnio('todos')}>Ver todos los años</button>
        </div>
      )}
      <div className="ux-stats ux-stats--productos" aria-label="Resumen de productos">
        {[
          ['Total', stats.total, 'neutral'], ['Disponibles', stats.disponible, 'positive'],
          ['En camino US', stats.enCamino, 'neutral'], ['En Eshopex', stats.enEshopex, 'attention'],
          ['Sin tracking', stats.sinTracking, 'attention'], ['Vendidos', stats.vendido, 'neutral'],
        ].map(([title, value, tone]) => <StatCard key={title} title={title} value={value} tone={tone} loading={(cargando && !productos.length) || cargandoResumenAnio} />)}
        <button type="button" className="text-left" aria-pressed={soloPerdidosRe} onClick={() => setMostrarFiltro('perdidosRe', !soloPerdidosRe)}>
          <StatCard title="Perdidos/Re" value={estadoChips.find(c => c.key === 'perdidosRe').count} tone="attention" loading={cargando && !productos.length} />
        </button>
      </div>

      {!selectMode && (
            <ProductToolbar
              onRecojo={startRecojo}
              onAdelantar={startAdelantarVenta}
              onMensajeVenta={() => setVentaMsgOpen(true)}
              onPersonal={() => {
                setPersonalRecojoDate('');
                setPersonalSelected(new Set());
                setPersonalOpen(true);
              }}
              onAnalisis={() => { setAnalisisBack('productos'); setVista('analisis'); }}
              onFotos={abrirFotosManual}
              onScanner={abrirSnImeiScanner}
              onMarcaAgua={abrirMarcaAgua}
              onDec={abrirDec}
              onFacu={abrirFacu}
              sellerAssign={showSellerAssignButton ? { count: paquetesSinVendedor.length, onClick: abrirSellerAssign } : null}
            />
      )}

      <ResumenCasilleros productos={productosConPersonal} loading={cargando && !productos.length} onCasilleroClick={abrirCasillero} />

      {/* Busqueda y filtros */}
      <div className="ux-product-filterbar">
        {!selectMode ? (
          <>
            <div className="ux-product-filters" role="group" aria-label="Buscar y filtrar productos">
              <label className="ux-product-search"><span>Buscar por código, tracking, serie o IMEI</span>
              <input
                type="text"
                aria-label="Buscar por código, tracking, serie o IMEI"
                placeholder="Code, tracking, serie o IMEI (MS-123, 123, C02XK…)"
                value={trackingQuery}
                onChange={(e) => setTrackingQuery(e.target.value)}
              />
              </label>

              <div className="ux-product-chips" role="group" aria-label="Mostrar">
                {estadoChips.map(({ key, label, count, active }) => (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={active}
                    className={`ux-chip ${active ? 'ux-chip--active' : ''}`}
                    onClick={() => setMostrarFiltro(key, key !== 'todos')}
                  >
                    {label}
                    {count != null && <span className="ux-chip-count">{count}</span>}
                  </button>
                ))}
                {hayFiltrosActivos && (
                  <button type="button" className="ux-chip ux-chip--clear" onClick={limpiarFiltros}>
                    Limpiar filtros
                  </button>
                )}
              </div>

              {aniosDisponibles.length > 0 && (
                <div className="ux-product-chips ux-product-years" role="group" aria-label="Año de compra">
                  <span className="ux-chips-label">Año de compra</span>
                  {[{ value: 'todos', label: 'Todos', count: null }, ...aniosDisponibles].map(({ value, label, count }) => (
                    <button
                      key={value}
                      type="button"
                      aria-pressed={filtroAnio === value}
                      className={`ux-chip ${filtroAnio === value ? 'ux-chip--active' : ''}`}
                      onClick={() => setFiltroAnio(value)}
                    >
                      {label}
                      {count != null && <span className="ux-chip-count">{count}</span>}
                    </button>
                  ))}
                </div>
              )}


              <label className="text-sm inline-flex items-center gap-2 w-full sm:w-auto">
                <span>Estado</span>
                <select
                  className="border rounded px-2 py-1 w-full sm:w-auto"
                  value={filtroEstado}
                  onChange={(e) => setFiltroEstado(e.target.value)}
                >
                  <option value="todos">Todos</option>
                  {estadosDisponibles.map(({ value, label }) => (
                    <option key={value} value={value}>
                      {PRODUCT_STATE_LABELS[value] || label}
                    </option>
                  ))}
                </select>
              </label>

              <label className="text-sm inline-flex items-center gap-2 w-full sm:w-auto">
                <span>Tipo</span>
                <select
                  className="border rounded px-2 py-1 w-full sm:w-auto"
                  value={filtroTipo}
                  onChange={(e) => { setFiltroTipo(e.target.value); setFiltroProc('todos'); setFiltroGama('todos'); setFiltroTam('todos'); }}
                >
                  <option value="todos">Todos</option>
                  {tiposDisponibles.map(({ type, count }) => (
                    <option key={type} value={type}>{PRODUCT_TYPE_LABELS[type]} ({count})</option>
                  ))}
                </select>
              </label>

              {(filtroTipo === 'iphone' && opcionesTam.length > 0) && (
                <label className="text-sm inline-flex items-center gap-2 w-full sm:w-auto">
                  <span>Numero</span>
                  <select
                    className="border rounded px-2 py-1 w-full sm:w-auto"
                    value={filtroTam}
                    onChange={(e) => { setFiltroTam(e.target.value); setFiltroGama('todos'); }}
                  >
                    <option value="todos">Todos</option>
                    {opcionesTam.map((opt) => (
                      <option key={opt} value={String(opt).toLowerCase()}>{opt}</option>
                    ))}
                  </select>
                </label>
              )}

              {(filtroTipo !== 'todos' && opcionesGama.length > 0) && (
                <label className="text-sm inline-flex items-center gap-2 w-full sm:w-auto">
                  <span>{filtroTipo === 'iphone' ? 'Modelo' : 'Gama'}</span>
                  <select
                    className="border rounded px-2 py-1 w-full sm:w-auto"
                    value={filtroGama}
                    onChange={(e) => {
                      setFiltroGama(e.target.value);
                      if (filtroTipo === 'macbook' || filtroTipo === 'ipad') {
                        setFiltroProc('todos');
                        setFiltroTam('todos');
                      }
                    }}
                  >
                    <option value="todos">{filtroTipo === 'iphone' ? 'Todos' : 'Todas'}</option>
                    {opcionesGama.map((opt) => (
                      <option key={opt} value={String(opt).toLowerCase()}>{opt}</option>
                    ))}
                  </select>
                </label>
              )}

              {(filtroTipo === 'macbook' || filtroTipo === 'ipad' || filtroTipo === 'pantalla') && (
                <label className="text-sm inline-flex items-center gap-2 w-full sm:w-auto">
                  <span>{filtroTipo === 'pantalla' ? 'Pantalla' : 'Procesador'}</span>
                  <select
                    className="border rounded px-2 py-1 w-full sm:w-auto"
                    value={filtroProc}
                    onChange={(e) => { setFiltroProc(e.target.value); setFiltroTam('todos'); }}






                  >
                    <option value="todos">Todos</option>
                    {opcionesProc.map((opt) => (
                      <option key={opt} value={opt.toLowerCase()}>{opt}</option>
                    ))}
                  </select>
                </label>
              )}

              {(filtroTipo === 'macbook' || filtroTipo === 'ipad') && (
                <label className="text-sm inline-flex items-center gap-2 w-full sm:w-auto">
                  <span>{'Tama\u00f1o'}</span>
                  <select
                    className="border rounded px-2 py-1 w-full sm:w-auto"
                    value={filtroTam}
                    onChange={(e) => setFiltroTam(e.target.value)}
                  >
                    <option value="todos">Todos</option>
                    {opcionesTam.map((opt) => (
                      <option key={opt} value={String(opt).toLowerCase()}>{opt}</option>
                    ))}
                  </select>
                </label>
              )}
            </div>

          </>
        ) : (
          // ??? tu bloque existente de seleccifn (pickup/whatsapp) se mantiene igual
          <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3 w-full">
            <div className="flex-1">
              {selectAction === 'recojo' && (
                <div>
                  <label className="block text-sm font-medium mb-1">Fecha de recojo</label>
                  <input
                    type="date"
                    className="border rounded px-3 py-2 w-full sm:w-60"
                    value={pickupDate}
                    onChange={(e) => setPickupDate(e.target.value)}
                  />
                  <p className="text-xs text-gray-500 mt-1">
                    Al aceptar: marcarf como <b>Recogido</b> y abrirf WhatsApp con el listado.
                  </p>
                </div>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2 justify-start sm:justify-end w-full">
              <span className="text-sm font-semibold text-slate-700" role="status">
                {selectedIds.size === 1 ? '1 seleccionado' : `${selectedIds.size} seleccionados`}
              </span>
              <button
                onClick={confirmAction}
                className="bg-indigo-600 text-white px-5 py-2 rounded hover:bg-indigo-700 disabled:opacity-50"
                disabled={(selectAction === 'recojo' && !pickupDate) || (selectAction === 'adelantar' ? selectedIds.size !== 1 : selectedIds.size === 0)}
              >
                Aceptar
              </button>
              <button
                onClick={cancelSelect}
                className="bg-gray-300 text-gray-800 px-5 py-2 rounded hover:bg-gray-400"
              >
                Cancelar
              </button>
            </div>
          </div>
        )}
      </div>







      {/* Cargando / Error */}
      {cargando && <LoadingState>Cargando productos…</LoadingState>}
      {error && <ErrorState>{error}</ErrorState>}

      {/* Tabla */}
      {!cargando && !error && (
        displayedProductos.length > 0 ? (
          <div className="ux-table-wrap ux-product-table-region" tabIndex={0} role="region" aria-label="Listado de productos; desplaza horizontalmente para ver todas las columnas">
            <table className="min-w-[1080px] w-full text-left border text-xs sm:text-sm">
              <thead className="bg-gray-100">
                <tr>
                  {selectMode && <th className="p-2">Sel.</th>}
                  <th className={`p-2 ${selectMode ? '' : 'ux-sticky-left'}`}>Code</th>
                  <th className="p-2">Producto y características</th>
                  <th className="p-2">Estado</th>
                  <th className="p-2 text-center">Accesorios</th>
                  <th className="p-2 ux-money" title="Costo total en soles. Debajo: precio en dólares, en soles y envío">Costo</th>
                  <th className="p-2">Precio de venta</th>
                  <th className="p-2">Vendedor</th>
                  <th className="p-2 whitespace-nowrap" title="C = Compra · R = Recojo · V = Venta">Fechas (C/R/V)</th>
                  <th className="w-56 min-w-56 p-2">Tracking</th>
                  <th className="p-2">Fotos Eshopex</th>
                  <th className="p-2 ux-sticky-right ux-sticky-right--venta">Venta</th>
                  <th className="p-2 ux-sticky-right">Acciones</th>
                </tr>
              </thead>
              <tbody>
                {displayedProductos.map((p) => {
                  const v = p.valor || {};
                  const mainAccessories = mainAccessoryLabels(p.accesorios);
                  const t = getLastTracking(p); // Ultimo tracking (si existe)
                  const label = labelFromEstado(t?.estado);
                  const link = buildTrackingLink(t);
                  const estado = t?.estado || '';
                  const venta = ventasMap[p.id] || null;
                  const adelanto = adelantosMap[p.id] || null;
                  const accessoryAvailable = String(p.tipo).toLowerCase() === 'accesorios'
                    && Number(p.stockActual || 0) > 0
                    && isPickedUpTracking(t);

                  // Solo seleccionable en Recojo si estf en Eshopex
                  const canSelectRecojo = selectAction === 'recojo' ? estado === 'en_eshopex' : true;

                  // En adelantar, tu regla de 1 y no vendido; en recojo, bloquear si no es Eshopex
                  const disabledSel = selectAction === 'adelantar'
                    ? ((!accessoryAvailable && !!venta) || !!adelanto || (selectedIds.size >= 1 && !selectedIds.has(p.id)))
                    : !canSelectRecojo;

                  const isSelected = selectedIds.has(p.id);
                  const guardando = savingProductos.has(p.id);
                  const borrando = ocupado(`borrar:${p.id}`);



                  // Seleccifn deshabilitada solo para 'adelantar' (ya vendido o ya hay otro marcado)

                  return (
                    <tr
                      key={p.id}
                      style={{ contentVisibility: 'auto', containIntrinsicSize: '52px' }}
                      className={`h-24 border-t hover:bg-gray-50 ${borrando ? 'opacity-50' : ''} ${selectMode ? 'cursor-pointer' : ''} ${isSelected ? 'bg-indigo-50' : ''} ${(selectMode && disabledSel) ? 'opacity-60 cursor-not-allowed' : ''}`}
                      onClick={() => {
                        if (!selectMode) return;
                        if (disabledSel) return;
                        toggleSelect(p.id);
                      }}
                    >

                    {selectMode && (
                      <td className="p-2">
                        <input
                          type="checkbox"
                          disabled={disabledSel}
                          title={
                            disabledSel
                              ? (selectAction === 'recojo'
                                ? 'Solo se pueden seleccionar productos en Eshopex'
                                : 'No disponible para adelantar')
                              : ''
                          }
                          checked={isSelected}
                          onClick={(e) => e.stopPropagation()}
                          onChange={() => toggleSelect(p.id)}
                        />
                      </td>
                    )}



                    <td className={`p-2 font-mono font-semibold text-gray-800 select-all whitespace-nowrap ${selectMode ? '' : 'ux-sticky-left'}`}>
                      MS-{displayProductCode(p) ?? '-'}
                    </td>
                    <td className="p-2">
                      <button
                        onClick={(e) => { e.stopPropagation(); if (!guardando) abrirDetalle(p); }}
                        className={`ux-product-name ${guardando ? 'opacity-60 cursor-not-allowed' : ''}`}
                        disabled={guardando}
                      >
                        {guardando ? 'Guardando…' : buildNombreProducto(p)}
                        <small>{[p.detalle?.almacenamiento, p.detalle?.ram && showsRam(p.tipo) ? p.detalle.ram + ' RAM' : ''].filter(Boolean).join(' · ')}</small>
                        {String(p.tipo).toLowerCase() === 'accesorios' && <small>{accessoryTypeLabel(p)} · {Number(p.stockActual || 0)} unidades</small>}
                      </button>

                    </td>
                    <td className="p-2"><span className="inline-flex rounded-full border border-slate-200 bg-slate-50 px-2 py-1 text-xs text-slate-700">{PRODUCT_STATE_LABELS[p.estado] || p.estado}</span></td>
                    <td className="w-32 max-w-32 p-2 text-center align-middle">
                      {mainAccessories.length ? (
                        <div className="flex min-h-10 flex-wrap items-center justify-center gap-1.5 leading-4">
                          {mainAccessories.map((accessory) => (
                            <span key={accessory} className="inline-flex min-w-14 items-center justify-center rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-xs font-medium text-slate-700">
                              {accessory}
                            </span>
                          ))}
                        </div>
                      ) : '-'}
                    </td>
                    <td className="p-2 ux-money">
                      <div className="text-sm font-semibold text-slate-900">{v.costoTotal == null ? '—' : formatDisplayMoney(costoNetoProducto(p).total)}</div>
                      <div className="mt-1 text-[11px] leading-4 text-slate-500">
                        {v.monedaCompra !== 'PEN' && <div title="Precio del producto en dólares">{v.valorProducto != null ? formatDisplayMoney(costoNetoProducto(p).usd, 'USD') : '—'}</div>}
                        {reembolsoUsd(p) > 0 && <div className="font-medium text-emerald-700" title={`Precio de compra ${formatDisplayMoney(v.valorProducto, 'USD')} menos el reembolso`}>Reembolso −{formatDisplayMoney(reembolsoUsd(p), 'USD')}</div>}
                        <div title="Precio del producto en soles">{v.valorSoles == null ? '—' : formatDisplayMoney(costoNetoProducto(p).soles)}</div>
                        <div title="Costo de envío">Envío {v.costoEnvio == null ? '—' : formatDisplayMoney(v.costoEnvio)}</div>
                        {p.entregaCosto != null && <div title="Lo que costó traer la compra. No entra en el costo total.">Delivery {formatDisplayMoney(p.entregaCosto)}</div>}
                      </div>
                    </td>
                    <td className="p-2">
                      <button
                        onClick={(e) => { e.stopPropagation(); abrirCalculadora(p); }}
                        className="ux-button"
                        title="Calcular a cuánto vender este producto"
                      >
                        Calcular
                      </button>

                    </td>
                    <td className="p-2">
                      {(() => {
                        const seller = sellerDisplayParts(displaySellerForProduct(p, venta));
                        return (
                          <div className="min-w-20 leading-tight">
                            <span className="block whitespace-nowrap">{seller.primary}</span>
                            {seller.secondary && <span className="mt-0.5 block whitespace-nowrap text-[11px] text-gray-500">{seller.secondary}</span>}
                          </div>
                        );
                      })()}
                    </td>
                    <td className="p-2 whitespace-nowrap font-mono text-sm leading-5 text-gray-800">
                      <div><span className="font-bold text-indigo-700">C</span> {fmtFechaCompacta(getFechaCompra(p))}</div>
                      <div><span className="font-bold text-indigo-700">R</span> {fmtFechaCompacta(getFechaRecojo(p))}</div>
                      <div><span className="font-bold text-indigo-700">V</span> {fmtFechaCompacta(getFechaVenta(p))}</div>
                    </td>
                    <td className="w-56 min-w-56 p-1.5 align-middle">
                      {/* Pill/ botfn de estado: mfs grande, negrita y ??oclickable??? */}
                      {p.origen === 'compra_lima' ? <span className="inline-flex rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-800">{label}</span> : <button
                        onClick={(e) => { e.stopPropagation(); abrirTrack(p); }}
                        className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold ${badgeClasses(t?.estado)}`}
                        title="Abrir tracking"
                      >
                        {iconFromEstado(t?.estado)}
                        {label}
                      </button>}



                      {/* Casillero mfs visible (mfs grande + negrita) */}
                      <div className="mt-0.5 whitespace-nowrap text-xs font-semibold text-gray-800">
                        {`Casillero: ${p.origen === 'compra_lima' ? 'Compra Lima' : t?.casillero || 'N/A'}`}
                      </div>

                      {/* Enlace dinfmico debajo */}
                      {link && (
                        <div className="mt-0.5 whitespace-nowrap text-xs">
                          <a
                            href={link.href}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-blue-600 underline"
                            onClick={(e) => e.stopPropagation()}
                          >
                            {link.text}
                          </a>

                        </div>
                      )}

                      {/* Transportista + tracking USA, separados para copiar ffcilmente */}
                      {(() => {
                        const carrier = (t?.transportista || '').toString().trim();
                        const trackUsa = (t?.trackingUsa || '').toString().trim();
                        if (!carrier || !trackUsa) return null;
                        return (
                          <div className="mt-0.5 flex min-w-0 gap-1 font-mono text-xs text-gray-700">
                            <span className="select-none">{carrier.toLowerCase()}:</span>
                            <span
                              className="inline-block max-w-[22ch] select-all overflow-hidden text-ellipsis whitespace-nowrap"
                              title={trackUsa}
                            >
                              {trackUsa}
                            </span>
                          </div>
                        );
                      })()}



                    </td>


                    {/* Fotos Es */}
                    <td className="p-2">
                      {(() => {
                        const puedeVer = estado === 'en_eshopex' || estado === 'recogido';
                        return (
                          <button
                            onClick={(e) => { if (!puedeVer) return; e.stopPropagation(); abrirFotos(p); }}
                            disabled={!puedeVer}
                            className={`ux-button ${puedeVer ? '' : 'opacity-50 cursor-not-allowed'}`}
                            title={puedeVer ? 'Ver fotos Eshopex' : 'Fotos no disponibles para este estado'}
                          >
                            Ver foto
                          </button>
                        );
                      })()}
                    </td>


                    {/* Venta */}
                    <td className="p-2 ux-sticky-right ux-sticky-right--venta">
                      {(() => {
                        const t = getLastTracking(p);
                        const venta = ventasMap[p.id] || null;
                        const adelanto = adelantosMap[p.id] || null;
                        const recogido = isPickedUpTracking(t);
                        const accessoryAvailable = String(p.tipo).toLowerCase() === 'accesorios'
                          && Number(p.stockActual || 0) > 0
                          && recogido;

                        if (esPerdidoReembolso(p)) return <button type="button" className="ux-button whitespace-nowrap" onClick={() => { setProductoSeleccionado(p); setModalModo('constancia'); }}>Ver constancia</button>;

                        let text = 'Aún no llega';
                        let className = 'bg-gray-100 text-gray-500 border border-gray-200 cursor-not-allowed';
                        let disabled = true;

                        if ((accessoryAvailable || recogido || isPedidoSeller(p.vendedor)) && (accessoryAvailable || !venta) && !adelanto) {
                          text = accessoryAvailable ? `Vender (${p.stockActual})` : 'Vender';
                          className = 'bg-emerald-600 text-white font-semibold hover:bg-emerald-700';
                          disabled = false;
                        }
                        if (adelanto && !venta) {
                          text = 'Adelanto';
                          className = 'bg-amber-600 text-white hover:bg-amber-700';
                          disabled = false;
                        }
                        if (venta) {
                          text = Number(venta.deudaCliente) > 0 ? etiquetaDeuda(venta) : 'Vendido';
                          className = Number(venta.deudaCliente) > 0 ? 'bg-amber-100 text-amber-800 hover:bg-amber-200' : 'bg-slate-100 text-slate-700 hover:bg-slate-200';
                          disabled = false;
                        }

                        return (
                          <button
                            onClick={() => {
                              if (disabled) return;
                              if (venta && !accessoryAvailable) {
                                abrirVenta(p);
                                return;
                              }
                              if (adelanto) {
                                abrirAdelantoDetalle(p, adelanto);
                                return;
                              }
                              abrirVenta(p);
                            }}
                            className={`${className} min-h-9 whitespace-nowrap px-3 py-1 rounded-lg text-sm`}
                            disabled={disabled}
                            title={disabled ? 'Se podr\u00e1 vender cuando el paquete se marque como recogido' : (venta ? 'Ver la venta registrada' : adelanto ? 'Ver el adelanto' : 'Registrar la venta')}
                          >
                            {text}
                          </button>
                        );
                      })()}
                    </td>


                    <td className="p-2 ux-sticky-right">
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={(e) => { e.stopPropagation(); abrirCostos(p); }}
                          disabled={borrando || guardando}
                          className="ux-button ux-button--sm whitespace-nowrap"
                          title="Editar precio, envío y otros costos"
                        >
                          <FiEdit2 aria-hidden="true" />
                          Editar costos
                        </button>
                        <button
                          type="button"
                          onClick={(e) => { e.stopPropagation(); ejecutar(`borrar:${p.id}`, () => handleDelete(p.id)); }}
                          disabled={borrando || guardando}
                          aria-busy={borrando}
                          className="ux-icon-button ux-icon-button--danger solo-icono"
                          title={`Borrar MS-${displayProductCode(p) ?? p.id}`}
                          aria-label={`Borrar MS-${displayProductCode(p) ?? p.id}`}
                        >
                          <FiTrash2 aria-hidden="true" />
                        </button>
                      </div>
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="ux-empty-state">
            <p>
              {soloDisponibles
                ? 'No hay productos disponibles para venta.'
                : soloPerdidosRe
                  ? 'No hay productos perdidos o con reembolso.'
                : soloVendidos
                  ? 'No hay productos vendidos.'
                  : soloAdelanto
                    ? 'No hay productos con adelanto.'
                    : soloEnCamino
                      ? 'No hay productos en camino.'
                      : soloEnEshopex
                        ? 'No hay productos en Eshopex.'
                        : hayFiltrosActivos
                          ? 'Ning\u00fan producto coincide con la b\u00fasqueda o los filtros.'
                          : 'No hay productos a\u00fan.'}
            </p>
            {hayFiltrosActivos && (
              <button type="button" className="ux-button" onClick={limpiarFiltros}>Ver todos los productos</button>
            )}
          </div>
        )
      )}


      <div id="product-context" className="ux-secondary-panels" style={{ scrollMarginTop: 80 }}>
        <Disclosure title="Resumen económico" description="Compras, envío, DEC, ventas y ganancia acumulada.">
          <div className="ux-financial-stats">
            {[
              ['Total comprado · USD', totals.totalGastadoUSD], ['Total envío · PEN', totals.totalEnvioSoles],
              ['Total DEC · USD', totals.totalDecUSD], ['Total costo · PEN', totals.totalCostoSoles],
              ['Total venta · PEN', totals.totalVentaSoles], ['Ganancia total · PEN', totals.gananciaSoles],
            ].map(([title, value]) => <StatCard key={title} title={title} value={value} loading={(cargando && !productos.length) || cargandoResumenAnio} />)}
          </div>
        </Disclosure>
        <Disclosure title="Ventas recibidas del catálogo" description="Revisa las operaciones antes de confirmarlas en Servicios."><CatalogSalesPending /></Disclosure>
      </div>

            {recojoOpen && (
        <div className="fixed inset-0 bg-black/40 flex items-start sm:items-center justify-center z-50 overflow-y-auto p-2 sm:p-4">
          <div className="bg-white w-full max-w-4xl rounded-xl shadow-lg p-4 sm:p-6 relative max-h-[95dvh] sm:max-h-[92dvh] overflow-hidden flex flex-col">
            <button
              className="absolute right-3 top-3 sm:right-4 sm:top-4 w-11 h-11 sm:w-10 sm:h-10 flex items-center justify-center text-2xl font-bold rounded-full border border-gray-300 bg-white shadow-sm hover:bg-gray-100 active:scale-95 z-10"
              onClick={() => setRecojoOpen(false)}
              aria-label="Cerrar"
            >
              x
            </button>

            <div className="mb-4 pr-12">
              <h2 className="text-lg sm:text-xl font-semibold">Recojo Eshopex</h2>
            </div>

            <div className="flex items-center gap-2 mb-4 flex-wrap">
              <button
                className="px-3 py-2 rounded bg-emerald-600 text-white hover:bg-emerald-700"
                onClick={() => ejecutar('recojo', handleRecojoWhatsapp)}
                disabled={ocupado('recojo')}
                aria-busy={ocupado('recojo')}
              >
                {ocupado('recojo') ? 'Guardando…' : 'Marcar recogido'}
              </button>
              <button
                type="button"
                className="px-3 py-2 rounded bg-sky-600 text-white hover:bg-sky-700"
                onClick={handleCopyRecojoCodigos}
                title="Copiar casilleros y códigos Eshopex seleccionados"
              >
                Roberto
              </button>
              <button
                className="px-3 py-2 rounded border border-indigo-200 text-indigo-700 hover:bg-indigo-50"
                onClick={handleRecojoTrackingLinks}
              >
                Abrir tracking
              </button>
              <button
                className="px-3 py-2 rounded border border-amber-300 text-amber-800 hover:bg-amber-50"
                onClick={openInventarioRecojo}
              >
                Cotejo inventario
              </button>
            </div>

            <div className="pr-0.5 flex-1 min-h-0 flex flex-col">
            <div className="grid grid-cols-1 gap-3 mb-4">
              <div className="flex flex-col sm:flex-row sm:items-end gap-2">
                <button
                  type="button"
                  className="px-3 py-2 rounded border border-gray-300 text-gray-700 hover:bg-gray-100 w-full sm:w-auto"
                  onClick={() => {
                    const allIds = recojoPackages.filter((pkg) => isRecojoReady(pkg.product)).map((pkg) => pkg.id);
                    const allSelected = recojoSelected.size === allIds.length && allIds.length > 0;
                    setRecojoSelected(allSelected ? new Set() : new Set(allIds));
                  }}
                >
                  {recojoSelected.size === recojoPackages.filter((pkg) => isRecojoReady(pkg.product)).length && recojoPackages.some((pkg) => isRecojoReady(pkg.product))
                    ? 'Deseleccionar'
                    : 'Seleccionar todos'}
                </button>
                <div className="w-full sm:w-auto">
                  <label className="block text-sm font-medium mb-1">Fecha de recojo</label>
                  <input
                    type="date"
                    className="border rounded px-3 py-2 w-full sm:w-auto"
                    value={recojoDate}
                    onChange={(e) => setRecojoDate(e.target.value)}
                  />
                </div>
                <div className="w-full sm:w-auto">
                  <p className="block text-sm font-medium mb-1" title="Costo del viaje completo; se reparte entre los productos seleccionados">Delivery del viaje completo</p>
                  <EntregaControl etiqueta="el recojo" value={recojoEntrega} onChange={setRecojoEntrega} disabled={ocupado('recojo')} />
                </div>
              </div>

              <div className="text-sm text-gray-500">
                Paquetes en Eshopex: {recojoPackages.length}
              </div>

            </div>

            {recojoPackages.length === 0 ? (
              <div className="text-sm text-gray-500">No hay productos en Eshopex.</div>
            ) : (
              <div className="flex-1 min-h-0 overflow-y-auto space-y-4 pr-1">
                {recojoCasilleroGroups.map((group) => {
                  const casInfo = recojoCasilleros.find((c) => c.casKey === group.key);
                  const accountKey = String(casInfo?.accountKey || '').trim().toLowerCase();
                  const pagoKey = `cas-${group.key}-${accountKey}`;
                  const pagoLoading = eshopexPagoLoading.has(pagoKey);
                  const canPay = Number(casInfo?.payable || 0) > 0 && accountKey;
                  const groupSucursalTotal = group.packages.reduce((sum, pkg) => {
                    const tracking = pkg.tracking || {};
                    const code = String(pkg.trackingEshop || tracking?.trackingEshop || '').trim();
                    const status = tracking?.estatusEsho || getEshopexCargaRow(code)?.estado || '';
                    return isEnSucursal(status) ? sum + getRecojoPackageShippingCost(pkg) : sum;
                  }, 0);
                  return (
                  <div key={group.key} className="rounded-xl border border-gray-200 shadow-sm overflow-hidden bg-white">
                    <div className="flex items-center justify-between gap-3 bg-gray-100 border-b border-gray-200 px-3 py-2">
                      <div className="font-semibold text-gray-800">{group.label}</div>
                      <div className="flex items-center gap-2">
                        <div className="text-sm text-gray-500 flex flex-wrap items-center justify-end gap-x-2">
                          <span>{group.packages.length} paquete{group.packages.length === 1 ? '' : 's'}</span>
                          <span className="text-gray-300">|</span>
                          <span>A pagar: <strong className="text-emerald-700">{fmtSoles(groupSucursalTotal)}</strong></span>
                        </div>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            if (!canPay) return;
                            handleEshopexPrepago({ account: accountKey, guia: `cas-${group.key}` });
                          }}
                          disabled={!canPay || pagoLoading}
                          className={`${(!canPay || pagoLoading) ? 'bg-gray-300 text-gray-600 cursor-not-allowed' : 'bg-emerald-600 text-white hover:bg-emerald-700'} px-3 py-1.5 rounded text-sm whitespace-nowrap`}
                          title={!canPay ? 'Sin paquetes disponibles para pagar' : `Pagar casillero ${group.label}`}
                        >
                          {pagoLoading ? 'Procesando...' : 'Pagar'}
                        </button>
                      </div>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="min-w-[1020px] w-full text-sm">
                        <thead className="bg-gray-50">
                          <tr>
                            <th className="p-2 text-left">Sel.</th>
                            <th className="p-2 text-left">Producto</th>
                            <th className="p-2 text-left">Estatus</th>
                            <th className="p-2 text-left">Tracking Eshopex</th>
                            <th className="p-2 text-left">EstatusEsho</th>
                            <th className="p-2 text-left">Precio envío</th>
                            <th className="p-2 text-left">Fecha recepcion</th>
                            <th className="p-2 text-left">Casillero</th>
                          </tr>
                        </thead>
                        <tbody>
                          {group.packages.map((pkg) => {
                            const p = pkg.product;
                            const t = pkg.tracking || getLastTracking(p);
                            const esh = String(pkg.trackingEshop || t?.trackingEshop || '').trim();
                            const fecha = pkg.fechaRecepcion
                              ? new Date(pkg.fechaRecepcion).toLocaleDateString('es-PE', { timeZone: 'UTC' })
                              : '-';
                            const cargaRow = getEshopexCargaRow(esh);
                            const estatusEsho = normalizeCargaStatus(t?.estatusEsho || cargaRow?.estado || '');
                            const cas = String(pkg.casillero || t?.casillero || '').trim();
                            const isReady = isRecojoReady(p);
                            const checked = recojoSelected.has(pkg.id);
                            const nombres = (pkg.productos || [])
                              .map((producto) => buildNombreProducto(producto) || producto?.tipo || 'Producto')
                              .filter(Boolean);
                            const nombre = nombres.length > 1 ? nombres.join(' + ') : (nombres[0] || buildNombreProducto(p) || p.tipo);
                            const isDispatched = (pkg.productos || [p]).length > 0
                              && (pkg.productos || [p]).every((producto) => Boolean(producto?.despacho));
                            return (
                              <tr key={pkg.id} className="border-t">
                                <td className="p-2">
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    disabled={!isReady}
                                    title={isReady ? '' : 'Solo disponible cuando esta Pagado o En Sucursal'}
                                    onChange={() => toggleRecojoSelect(pkg.id)}
                                  />
                                </td>
                                <td className="p-2">
                                  <div>{nombre}</div>
                                  {(pkg.productos || []).length > 1 && (
                                    <div className="text-xs text-gray-500">Mismo tracking: {(pkg.productos || []).length} productos</div>
                                  )}
                                </td>
                                <td className="p-2">
                                  <div className={`text-sm font-semibold ${isDispatched ? 'text-emerald-700' : 'text-gray-500'}`}>
                                    {isDispatched ? 'Despachado' : 'No hay informacion'}
                                  </div>
                                </td>
                                <td className="p-2">
                                  {esh ? (
                                    <a
                                      href={URLS.eshopex(esh)}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="text-blue-600 underline"
                                      onClick={(e) => e.stopPropagation()}
                                    >
                                      Ver tracking
                                    </a>
                                  ) : (
                                    <span className="text-gray-500">-</span>
                                  )}
                                  <div className="text-sm">{esh || '-'}</div>
                                </td>
                                <td className="p-2">
                                  <div className="text-sm font-medium">
                                    {estatusEsho || 'No hay informacion'}
                                  </div>
                                </td>
                                <td className="p-2">
                                  <div className="text-sm font-semibold text-gray-800">{fmtSoles(getRecojoPackageShippingCost(pkg))}</div>
                                  <button
                                    type="button"
                                    className="text-xs font-medium text-indigo-600 underline decoration-dotted underline-offset-2 hover:text-indigo-800"
                                    onClick={() => openRecojoCostEdit(pkg)}
                                    title="Cambiar rápidamente el costo de envío"
                                  >
                                    Calculado
                                  </button>
                                </td>
                                <td className="p-2">
                                  <div className="text-sm">{fecha}</div>
                                  {isReady && (
                                    <div className="text-xs text-emerald-600 font-semibold">Listo para Recoger</div>
                                  )}
                                </td>
                                <td className="p-2">
                                  <div className="text-sm">{cas || '-'}</div>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                  );
                })}
              </div>
            )}
            </div>
          </div>
        </div>
      )}
      {recojoCostEdit && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50 p-4" onClick={(event) => { if (event.target === event.currentTarget) closeRecojoCostEdit(); }}>
          <form className="relative w-full max-w-sm rounded-xl bg-white p-5 shadow-xl" onSubmit={saveRecojoCost}>
            <button
              type="button"
              className="absolute right-3 top-3 flex h-9 w-9 items-center justify-center rounded-full border border-gray-300 text-xl font-bold hover:bg-gray-100"
              onClick={closeRecojoCostEdit}
              aria-label="Cerrar"
            >
              ×
            </button>
            <h3 className="pr-10 text-lg font-semibold text-gray-900">Cambiar costo de envío</h3>
            <div className="mt-1 text-sm text-gray-500">
              Tracking: {recojoCostEdit.trackingEshop || recojoCostEdit.tracking?.trackingEshop || '-'}
            </div>
            <label className="mt-4 block text-sm font-medium text-gray-700" htmlFor="recojo-costo-envio">
              Costo de envío del paquete (S/)
            </label>
            <input
              id="recojo-costo-envio"
              type="number"
              min="0"
              step="0.01"
              autoFocus
              className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-lg outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
              value={recojoCostValue}
              onChange={(event) => setRecojoCostValue(event.target.value)}
              disabled={recojoCostSaving}
            />
            {recojoCostError && <div className="mt-2 text-sm text-red-600">{recojoCostError}</div>}
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" className="rounded-lg border border-gray-300 px-4 py-2 text-gray-700 hover:bg-gray-50" onClick={closeRecojoCostEdit} disabled={recojoCostSaving}>
                Cancelar
              </button>
              <button type="submit" className="rounded-lg bg-indigo-600 px-4 py-2 font-semibold text-white hover:bg-indigo-700 disabled:opacity-60" aria-busy={recojoCostSaving} disabled={recojoCostSaving}>
                {recojoCostSaving ? 'Guardando...' : 'Guardar'}
              </button>
            </div>
          </form>
        </div>
      )}
      {inventarioOpen && (
        <div className="fixed inset-0 bg-black/50 flex items-start sm:items-center justify-center z-[60] overflow-y-auto p-2 sm:p-4">
          <div className="bg-white w-full max-w-5xl rounded-xl shadow-lg p-4 sm:p-6 relative max-h-[95dvh] sm:max-h-[92dvh] overflow-hidden flex flex-col">
            <button
              className="absolute right-3 top-3 sm:right-4 sm:top-4 w-11 h-11 sm:w-10 sm:h-10 flex items-center justify-center text-2xl font-bold rounded-full border border-gray-300 bg-white shadow-sm hover:bg-gray-100 z-10"
              onClick={() => setInventarioOpen(false)}
              aria-label="Cerrar cotejo de inventario"
            >
              x
            </button>

            <div className="mb-4 pr-12">
              <h2 className="text-lg sm:text-xl font-semibold">Cotejo de inventario</h2>
              <p className="text-sm text-gray-500 mt-1">
                Productos recogidos durante los ultimos {INVENTARIO_RECOJO_DIAS} dias y aun no contabilizados.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 mb-4">
              <button
                type="button"
                className="px-3 py-2 rounded border border-gray-300 text-gray-700 hover:bg-gray-100"
                onClick={() => {
                  const allIds = inventarioRecojoList.map((p) => p.id);
                  const allSelected = allIds.length > 0 && allIds.every((id) => inventarioSelected.has(id));
                  setInventarioSelected(allSelected ? new Set() : new Set(allIds));
                }}
                disabled={inventarioSaving || inventarioRecojoList.length === 0}
              >
                {inventarioRecojoList.length > 0 && inventarioRecojoList.every((p) => inventarioSelected.has(p.id))
                  ? 'Deseleccionar todos'
                  : 'Seleccionar todos'}
              </button>
              <button
                type="button"
                className="px-4 py-2 rounded bg-amber-600 text-white hover:bg-amber-700 disabled:opacity-50 disabled:cursor-not-allowed"
                onClick={handleContabilizarRecojo}
                aria-busy={inventarioSaving} disabled={inventarioSaving || inventarioSelected.size === 0}
              >
                {inventarioSaving ? 'Contabilizando...' : `Contabilizar (${inventarioSelected.size})`}
              </button>
              <span className="text-sm text-gray-500">
                Pendientes: {inventarioRecojoList.length}
              </span>
            </div>

            {inventarioRecojoList.length === 0 ? (
              <div className="rounded-lg border border-dashed border-gray-300 p-6 text-center text-sm text-gray-500">
                No hay productos pendientes de cotejo en los ultimos {INVENTARIO_RECOJO_DIAS} dias.
              </div>
            ) : (
              <div className="overflow-auto rounded-xl ring-1 ring-gray-200 shadow-sm flex-1 min-h-0">
                <table className="min-w-[900px] w-full text-sm">
                  <thead className="bg-gray-50 sticky top-0">
                    <tr>
                      <th className="p-2 text-left">Sel.</th>
                      <th className="p-2 text-left">Producto</th>
                      <th className="p-2 text-left">Tracking Eshopex</th>
                      <th className="p-2 text-left">Tracking envio USA</th>
                      <th className="p-2 text-left">Casillero</th>
                      <th className="p-2 text-left">Fecha recojo</th>
                    </tr>
                  </thead>
                  <tbody>
                    {inventarioRecojoList.map((p) => {
                      const t = getLastTracking(p);
                      const esh = String(t?.trackingEshop || '').trim();
                      const usa = String(t?.trackingUsa || '').trim();
                      const usaLink = buildUsaTrackingLink(t);
                      const fecha = fmtFechaTabla(t?.fechaRecogido || t?.fecha_recogido);
                      return (
                        <tr
                          key={p.id}
                          className={`border-t cursor-pointer hover:bg-amber-50 ${inventarioSelected.has(p.id) ? 'bg-amber-50' : ''}`}
                          onClick={() => {
                            if (!inventarioSaving) toggleInventarioSelect(p.id);
                          }}
                        >
                          <td className="p-2">
                            <input
                              type="checkbox"
                              checked={inventarioSelected.has(p.id)}
                              disabled={inventarioSaving}
                              onChange={() => toggleInventarioSelect(p.id)}
                              onClick={(e) => e.stopPropagation()}
                            />
                          </td>
                          <td className="p-2 font-medium">{buildNombreProducto(p) || p.tipo || '-'}</td>
                          <td className="p-2">
                            {esh ? (
                              <a
                                href={URLS.eshopex(esh)}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-blue-600 underline"
                                onClick={(e) => e.stopPropagation()}
                              >
                                {esh}
                              </a>
                            ) : '-'}
                          </td>
                          <td className="p-2">
                            {usaLink ? (
                              <a
                                href={usaLink}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-blue-600 underline"
                                onClick={(e) => e.stopPropagation()}
                              >
                                {usa}
                              </a>
                            ) : (usa || '-')}
                          </td>
                          <td className="p-2">{t?.casillero || '-'}</td>
                          <td className="p-2">{fecha}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
      {personalOpen && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50">
          <div className="bg-white w-full max-w-5xl rounded-xl shadow-lg p-6 relative mx-4 max-h-[90vh] overflow-hidden flex flex-col">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-lg font-semibold">Personal</h2>
              <button
                className="w-9 h-9 flex items-center justify-center text-xl font-bold rounded-full hover:bg-gray-100"
                onClick={() => setPersonalOpen(false)}
                aria-label="Cerrar"
              >
                x
              </button>
            </div>
            <div className="flex flex-col sm:flex-row sm:items-end gap-2 mb-4">
              <button
                type="button"
                className="px-3 py-2 rounded bg-emerald-600 text-white hover:bg-emerald-700 disabled:bg-gray-300 disabled:text-gray-600 disabled:cursor-not-allowed"
                disabled={!personalRecojoDate || personalSelected.size === 0 || ocupado('recojo-personal')}
                aria-busy={ocupado('recojo-personal')}
                onClick={() => ejecutar('recojo-personal', handlePersonalRecogidoSelected)}
                title={!personalRecojoDate ? 'Elige una fecha de recojo' : ''}
              >
                {ocupado('recojo-personal') ? 'Guardando…' : 'Marcar recogido'}
              </button>
              <button
                type="button"
                className="px-3 py-2 rounded bg-sky-600 text-white hover:bg-sky-700 disabled:bg-gray-300 disabled:text-gray-600 disabled:cursor-not-allowed"
                disabled={personalSelected.size === 0}
                onClick={handleCopyPersonalCodigos}
                title="Copiar casilleros y códigos Eshopex seleccionados"
              >
                Roberto
              </button>
              <button
                type="button"
                className="px-3 py-2 rounded border border-gray-300 text-gray-700 hover:bg-gray-100"
                onClick={() => {
                  const selectableIds = (personalEshopex || [])
                    .filter((item) => !item?.recogido)
                    .map((item) => String(item?.id || item?.trackingEshop || item?.guia || ''))
                    .filter(Boolean);
                  const allSelected = selectableIds.length > 0 && selectableIds.every((id) => personalSelected.has(id));
                  setPersonalSelected(allSelected ? new Set() : new Set(selectableIds));
                }}
              >
                {(personalEshopex || [])
                  .filter((item) => !item?.recogido)
                  .map((item) => String(item?.id || item?.trackingEshop || item?.guia || ''))
                  .filter(Boolean)
                  .every((id) => personalSelected.has(id)) && personalSelected.size > 0
                  ? 'Deseleccionar'
                  : 'Seleccionar todos'}
              </button>
              <div className="w-full sm:w-auto">
                <label className="block text-sm font-medium mb-1">Fecha de recojo</label>
                <input
                  type="date"
                  className="border rounded px-3 py-2 w-full sm:w-auto"
                  value={personalRecojoDate}
                  onChange={(e) => setPersonalRecojoDate(e.target.value)}
                />
              </div>
            </div>
            {!personalEshopex.length ? (
              <div className="text-sm text-gray-500">No hay paquetes personales guardados.</div>
            ) : (
              <div className="overflow-x-auto rounded-xl ring-1 ring-gray-200 shadow-sm overflow-y-auto">
                <table className="min-w-[1150px] w-full text-sm">
                  <thead className="bg-gray-50">
                    <tr>
                      <th className="p-2 text-left">Sel.</th>
                      <th className="w-56 p-2 text-left">Descripcion</th>
                      <th className="p-2 text-left">Tracking Eshopex</th>
                      <th className="p-2 text-left">Casillero</th>
                      <th className="p-2 text-left">EstatusEsho</th>
                      <th className="p-2 text-left">Fecha recepcion</th>
                      <th className="p-2 text-left">Peso</th>
                      <th className="p-2 text-left">Costo envio</th>
                      <th className="p-2 text-left">Estado</th>
                      <th className="p-2 text-left">Fecha entrega</th>
                      <th className="p-2 text-left">Acciones</th>
                    </tr>
                  </thead>
                  <tbody>
                    {personalEshopexSorted.map((item) => {
                      const id = String(item?.id || item?.trackingEshop || item?.guia || '');
                      const trackingEshop = String(item?.trackingEshop || item?.guia || '').trim();
                      const cargaRow = getEshopexCargaRow(trackingEshop);
                      const statusInfo = recojoStatusMap[trackingEshop] || {};
                      const statusNorm = normalizeEshopexStatus(statusInfo.status);
                      const estatusEsho = statusInfo.loading && !cargaRow?.estado
                        ? 'Cargando'
                        : normalizeCargaStatus(item?.estatusEsho || statusInfo.status || cargaRow?.estado || '');
                      const fechaRecepcionCarga = cargaRow?.fechaRecepcion || '';
                      const accountKey = String(item?.account || '').trim().toLowerCase();
                      const pagoKey = `${item?.trackingEshop || id}-${accountKey}`;
                      const pagoLoading = eshopexPagoLoading.has(pagoKey);
                      const recogidoLoading = personalRecogidoLoading.has(id);
                      const checked = personalSelected.has(id);
                      return (
                        <tr key={id} className="border-t">
                          <td className="p-2">
                            <input
                              type="checkbox"
                              checked={checked}
                              disabled={item?.recogido || recogidoLoading}
                              onChange={() => togglePersonalSelect(id)}
                              title={item?.recogido ? 'Ya esta recogido' : ''}
                            />
                          </td>
                          <td className="w-56 p-2">
                            <div
                              className="h-10 overflow-hidden leading-5"
                              title={item?.descripcion || 'Personal'}
                              style={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' }}
                            >
                              {item?.descripcion || 'Personal'}
                            </div>
                          </td>
                          <td className="p-2">{trackingEshop || '-'}</td>
                          <td className="p-2">{item?.casillero || '-'}</td>
                          <td className="p-2">{estatusEsho || statusNorm.label || '-'}</td>
                          <td className="p-2">
                            {personalFechaEdit?.id === id ? (
                              <div className="flex min-w-[170px] flex-col gap-1">
                                <input
                                  type="date"
                                  className="rounded border px-2 py-1"
                                  value={personalFechaEdit.value}
                                  onChange={(e) => setPersonalFechaEdit((prev) => ({ ...prev, value: e.target.value }))}
                                  disabled={personalFechaSaving}
                                  autoFocus
                                />
                                <div className="flex gap-1">
                                  <button
                                    type="button"
                                    className="rounded bg-emerald-600 px-2 py-1 text-xs text-white hover:bg-emerald-700 disabled:opacity-60"
                                    onClick={() => ejecutar('fecha-personal', savePersonalFechaEdit)}
                                    aria-busy={personalFechaSaving} disabled={personalFechaSaving}
                                  >
                                    {personalFechaSaving ? 'Guardando...' : 'Guardar'}
                                  </button>
                                  <button
                                    type="button"
                                    className="rounded border px-2 py-1 text-xs hover:bg-gray-50"
                                    onClick={() => setPersonalFechaEdit(null)}
                                    disabled={personalFechaSaving}
                                  >
                                    Cancelar
                                  </button>
                                </div>
                              </div>
                            ) : (
                              item?.fechaRecepcion || item?.fechaRecepcionRaw || fechaRecepcionCarga || '-'
                            )}
                          </td>
                          <td className="p-2 whitespace-nowrap">{item?.peso ? `${Number(item.peso).toFixed(2)} kg` : '-'}</td>
                          <td className="p-2 whitespace-nowrap">
                            {Number(item?.costoEnvio) > 0 || Number(item?.peso) > 0
                              ? `S/ ${Number(item?.costoEnvio || calculatePersonalShipping(item?.peso)).toFixed(2)}`
                              : '-'}
                          </td>
                          <td className="p-2">
                            {item?.recogido ? 'Recogido' : item?.despacho ? 'Despacho' : 'En casillero'}
                          </td>
                          <td className="p-2">{fmtFechaTabla(item?.fechaRecogido)}</td>
                          <td className="p-2">
                            <div className="flex flex-wrap gap-2">
                              <button
                                type="button"
                                className="px-2 py-1 rounded bg-indigo-600 text-white hover:bg-indigo-700"
                                onClick={() => abrirFotosManual({ trackingEshop: item?.trackingEshop || '', fechaRecepcion: item?.fechaRecepcion || item?.fechaRecepcionRaw || fechaRecepcionCarga || '' })}
                              >
                                Foto
                              </button>
                              <button
                                type="button"
                                className="px-2 py-1 rounded border border-blue-300 text-blue-700 hover:bg-blue-50"
                                onClick={() => startPersonalFechaEdit(item)}
                                disabled={personalFechaSaving}
                                title="Editar solamente la fecha de recepcion"
                              >
                                Editar
                              </button>
                              {!item?.despacho && !item?.recogido ? (
                                <button
                                  type="button"
                                  className={`${!accountKey || pagoLoading ? 'bg-gray-300 text-gray-600 cursor-not-allowed' : 'bg-emerald-600 text-white hover:bg-emerald-700'} px-2 py-1 rounded`}
                                  disabled={!accountKey || pagoLoading}
                                  onClick={() => handleEshopexPrepago({ account: item?.account || '', guia: item?.trackingEshop || id })}
                                >
                                  {pagoLoading ? 'Procesando...' : 'Pagar'}
                                </button>
                              ) : null}
                              {!item?.despacho && !item?.recogido ? (
                                <button
                                  type="button"
                                  className="px-2 py-1 rounded bg-amber-600 text-white hover:bg-amber-700"
                                  onClick={() => ejecutar(`personal:${id}`, () => handlePersonalDespacho(id))}
                                  disabled={ocupado(`personal:${id}`)}
                                  aria-busy={ocupado(`personal:${id}`)}
                                >
                                  Despacho
                                </button>
                              ) : null}
                              <button
                                type="button"
                                className="px-2 py-1 rounded bg-red-600 text-white hover:bg-red-700"
                                onClick={() => ejecutar(`personal:${id}`, () => handlePersonalRemove(id))}
                                disabled={ocupado(`personal:${id}`)}
                                aria-busy={ocupado(`personal:${id}`)}
                              >
                                Quitar
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
      {eshopexCargaOpen && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50">
          <div className="bg-white w-full max-w-5xl rounded-xl shadow-lg p-6 relative mx-4">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-lg font-semibold">Pendientes Eshopex</h2>
              <div className="flex items-center gap-2">
                <button
                  className="px-3 py-2 rounded border border-indigo-200 text-indigo-700 hover:bg-indigo-50"
                  onClick={triggerEshopexCarga}
                  disabled={eshopexCargaLoading}
                  title="Actualizar pendientes"
                >
                  Actualizar
                </button>
                {eshopexCargaLoading && (
                  <button
                    className="px-3 py-2 rounded border border-gray-200 text-gray-700 hover:bg-gray-50"
                    onClick={() => setEshopexCargaOpen(false)}
                    title="Seguir trabajando mientras carga"
                  >
                    Seguir trabajando
                  </button>
                )}
                <button
                  className="w-9 h-9 flex items-center justify-center text-xl font-bold rounded-full hover:bg-gray-100"
                  onClick={() => {
                    setEshopexCargaOpen(false);
                  }}
                  aria-label="Cerrar"
                >
                  x
                </button>
              </div>
            </div>
            {eshopexCargaLoading && (
              <div className="text-xs text-gray-500 mb-2">
                Puedes cerrar y seguir trabajando. Seguimos cargando en segundo plano.
              </div>
            )}
            {eshopexCargaLoading && (
              <div className="text-sm text-gray-700">{eshopexCargaProgressLabel || 'Cargando...'}</div>
            )}
            {eshopexCargaError && (
              <div className="text-sm text-red-600">{eshopexCargaError}</div>
            )}
            {!eshopexCargaLoading && !eshopexCargaError && (
              eshopexPendientes.length === 0 ? (
                <div className="text-sm text-gray-500">No hay cargas pendientes.</div>
              ) : (
                <div className="overflow-x-auto rounded-xl ring-1 ring-gray-200 shadow-sm max-h-[60vh] overflow-y-auto">
                  <table className="min-w-[1100px] w-full text-sm">
                    <thead className="bg-gray-50">
                      <tr>
                        <th className="p-2 text-left">Producto</th>
                        <th className="p-2 text-left">Tracking Eshopex</th>
                        <th className="p-2 text-left">Descripcion</th>
                        <th className="p-2 text-left">Peso</th>
                        <th className="p-2 text-left">Valor DEC</th>
                        <th className="p-2 text-left">EstatusEsho</th>
                        <th className="p-2 text-left">Fecha recepcion MIAMI</th>
                        <th className="p-2 text-left">Ver foto</th>
                        <th className="p-2 text-left">Casillero</th>
                        <th className="p-2 text-left">Vincular</th>
                        <th className="p-2 text-left">Pago</th>
                      </tr>
                    </thead>
                    <tbody>
                      {eshopexPendientes.map((row) => {
                        const code = String(row?.guia || '').trim();
                        const producto = productosByEshopex[code];
                        const t = producto ? getLastTracking(producto) : null;
                        const accountKey = String(row?.account || '').trim().toLowerCase();
                        const pagoKey = `${code}-${accountKey}`;
                        const pagoLoading = eshopexPagoLoading.has(pagoKey);
                        const casilleroFromAccount = accountKey ? casilleroByAccount[accountKey] : '';
                        const cas = t?.casillero || casilleroFromAccount || '-';
                        const estadoProducto = String(t?.estado || '').toLowerCase();
                        const puedeVer = producto
                          ? (estadoProducto === 'en_eshopex' || estadoProducto === 'recogido')
                          : Boolean(code && row?.fechaRecepcion);
                        return (
                          <tr key={`${code}-${row?.account || ''}`} className="border-t">
                            <td className="p-2">{producto ? (buildNombreProducto(producto) || producto.tipo) : '-'}</td>
                            <td className="p-2">{code || '-'}</td>
                            <td className="p-2">{row?.descripcion || '-'}</td>
                            <td className="p-2">{row?.peso || '-'}</td>
                            <td className="p-2">{row?.valor || '-'}</td>
                            <td className="p-2">{normalizeCargaStatus(row?.estado) || '-'}</td>
                            <td className="p-2">{row?.fechaRecepcion || '-'}</td>
                            <td className="p-2">
                              <button
                                onClick={(e) => {
                                  if (!puedeVer) return;
                                  e.stopPropagation();
                                  if (producto) {
                                    abrirFotos(producto);
                                  } else {
                                    abrirFotosManual({ trackingEshop: code, fechaRecepcion: row?.fechaRecepcion || '' });
                                  }
                                }}
                                disabled={!puedeVer}
                                className={`${puedeVer ? 'bg-indigo-600 text-white hover:bg-indigo-700' : 'bg-gray-300 text-gray-600 cursor-not-allowed'} px-2 py-1 rounded`}
                                title={puedeVer ? 'Ver fotos Eshopex' : 'Fotos no disponibles para este estado'}
                              >
                                Ver foto
                              </button>
                            </td>
                            <td className="p-2">{cas}</td>
                            <td className="p-2">
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openEshopexVincularModal(row);
                                }}
                                className="bg-blue-600 text-white hover:bg-blue-700 px-2 py-1 rounded"
                              >
                                Vincular
                              </button>
                            </td>
                            <td className="p-2">
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleEshopexPrepago(row);
                                }}
                                disabled={!accountKey || pagoLoading}
                                className={`${!accountKey || pagoLoading ? 'bg-gray-300 text-gray-600 cursor-not-allowed' : 'bg-emerald-600 text-white hover:bg-emerald-700'} px-2 py-1 rounded`}
                              >
                                {pagoLoading ? 'Procesando...' : 'Pagar'}
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )
            )}
          </div>
        </div>
      )}
      {eshopexVincularOpen && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50">
          <div className="bg-white w-full max-w-5xl rounded-xl shadow-lg p-6 relative mx-4">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-lg font-semibold">Vincular con producto</h2>
              <div className="flex items-center gap-2">
                <button
                  className="w-9 h-9 flex items-center justify-center text-xl font-bold rounded-full hover:bg-gray-100"
                  onClick={() => setEshopexVincularOpen(false)}
                  aria-label="Cerrar"
                >
                  x
                </button>
              </div>
            </div>
            <div className="mb-4 rounded-xl border border-violet-200 bg-violet-50 p-3">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <div className="text-sm font-semibold text-violet-950">Guardar este pendiente como Personal</div>
                  <div className="text-xs text-violet-800">
                    Tracking: {String(eshopexVincularRow?.guia || '').trim() || '-'} · Casillero: {casilleroByAccount[String(eshopexVincularRow?.account || '').trim().toLowerCase()] || '-'}
                  </div>
                </div>
                <button
                  type="button"
                  className="w-full sm:w-auto px-3 py-2 rounded bg-violet-700 text-white hover:bg-violet-800"
                  onClick={() => ejecutar('agregar-personal', () => handleEshopexGuardarPersonal(eshopexVincularRow || {}))}
                  disabled={ocupado('agregar-personal')}
                  aria-busy={ocupado('agregar-personal')}
                >
                  {ocupado('agregar-personal') ? 'Guardando…' : 'Agregar a Personal'}
                </button>
              </div>
            </div>
            {(() => {
              const row = eshopexVincularRow || {};
              const accountKey = String(row?.account || '').trim().toLowerCase();
              const cas = String(casilleroByAccount[accountKey] || '').trim().toLowerCase();
              const candidates = productosActivos.filter((p) => {
                const t = getLastTracking(p);
                if (String(t?.estado || '').toLowerCase() !== 'comprado_en_camino') return false;
                if (!cas) return false;
                return String(t?.casillero || '').trim().toLowerCase() === cas;
              });
              if (!candidates.length) {
                return (
                  <div className="rounded-xl ring-1 ring-gray-200 shadow-sm overflow-hidden">
                    <div className="p-3 text-sm text-gray-500">
                      No hay productos en camino para ese casillero.
                    </div>
                  </div>
                );
              }
              return (
                <div className="overflow-x-auto rounded-xl ring-1 ring-gray-200 shadow-sm max-h-[60vh] overflow-y-auto">
                  <table className="min-w-[900px] w-full text-sm">
                    <thead className="bg-gray-50">
                      <tr>
                        <th className="p-2 text-left">Producto</th>
                        <th className="p-2 text-left">Tracking USA</th>
                        <th className="p-2 text-left">Casillero</th>
                        <th className="p-2 text-left">Accion</th>
                      </tr>
                    </thead>
                    <tbody>
                      {candidates.map((p) => {
                        const t = getLastTracking(p);
                        const key = `${row?.guia || ''}-vincular-${p.id}`;
                        const loading = eshopexVincularLoading.has(key);
                        return (
                          <tr key={p.id} className="border-t">
                            <td className="p-2">
                              <button
                                className="px-2 py-1 rounded bg-gray-100 hover:bg-gray-200 border"
                                onClick={() => {
                                  abrirDetalle(p);
                                }}
                                title="Ver detalles del producto"
                              >
                                {p?.tipo || 'Producto'}
                              </button>
                            </td>
                            <td className="p-2">{(t?.trackingUsa || '').trim() || '-'}</td>
                            <td className="p-2">{t?.casillero || '-'}</td>
                            <td className="p-2">
                              <button
                                onClick={() => handleEshopexVincular(row, p)}
                                disabled={loading}
                                className={`${loading ? 'bg-gray-300 text-gray-600 cursor-not-allowed' : 'bg-emerald-600 text-white hover:bg-emerald-700'} px-2 py-1 rounded`}
                              >
                                {loading ? 'Vinculando...' : 'Vincular'}
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              );
            })()}
          </div>
        </div>
      )}
      {/* Modales */}
      <Suspense fallback={null}>
        {modalModo === 'crear' && (
          <ModalProducto
            onClose={cerrarModal}
            onSaved={handleSaved}
            onSavedBatch={handleSavedBatch}
          />
        )}
        {modalModo === 'detalle' && (
          <DetallesProductoModal
            producto={(productos || []).find((p) => p.id === productoSeleccionado?.id) || productoSeleccionado}
            venta={ventasMap[productoSeleccionado?.id] || null}
            productosAll={productos}
            onClose={cerrarModal}
            onSaved={handleSaved}
            onReembolsoChanged={() => refreshProductos({ force: true, useCache: false, silent: true })}
            onSaveOutside={guardarDetalleProducto}
          />
        )}
        {modalModo === 'fotos' && (<ModalFotos producto={productoSeleccionado} onClose={cerrarModal} />)}
        {modalModo === 'marca' && (<ModalMarcaAgua onClose={cerrarModal} />)}
        {modalModo === 'fotosManual' && (
          <ModalFotosManual
            onClose={cerrarModal}
            initialTrackingEshop={fotosManualSeed.trackingEshop}
            initialFechaRecepcion={fotosManualSeed.fechaRecepcion}
          />
        )}
        {snImeiScannerOpen && (
          <ModalSnImeiScanner onClose={() => setSnImeiScannerOpen(false)} />
        )}
        {modalModo === 'costos' && <ModalCostos producto={productoSeleccionado} onClose={cerrarModal} onSaved={handleSaved} />}
        {modalModo === 'track' && (
          <ModalTracking
            producto={productoSeleccionado}
            onClose={cerrarModal}
            onSaved={(savedTracking) => {
              applyTrackingUpdate(productoSeleccionado?.id, savedTracking);
              refreshProductos({ force: true, useCache: false, silent: true });
            }}
          />
        )}
        {modalModo === 'casillero' && (
          <ModalCasillero
            casillero={selectedCasillero}
            productos={productosConPersonal}
            onClose={() => { setSelectedCasillero(null); cerrarModal(); }}
            onOpenProducto={(p) => { setProductoEnCasillero(p); setProductoSeleccionado(p); }}
            onDespachoItem={handleCasilleroDespacho}
            despachoLoadingKeys={casilleroDespachoLoading}
          />
        )}
        {modalModo === 'venta' && (
          <ModalVenta
            producto={(productos || []).find((p) => p.id === productoSeleccionado?.id) || productoSeleccionado}
            venta={String(productoSeleccionado?.tipo).toLowerCase() === 'accesorios' ? null : (ventasMap[productoSeleccionado?.id] || null)}
            onClose={cerrarModal}
            onSaved={handleVentaSaved}
            onAnulada={handleVentaAnulada}
          />
        )}
        {modalModo === 'constancia' && <ConstanciaReclamo producto={productoSeleccionado} onClose={cerrarModal} onChanged={() => {
          cerrarModal();
          refreshProductos({ force: true, useCache: false, silent: true });
        }} />}
        {adelantoModo === 'select' && (
          <ModalAdelantarTipo
            producto={adelantoProducto}
            onClose={cerrarAdelanto}
            onVentaCompleta={() => {
              cerrarAdelanto();
              setModalModo('venta');
            }}
            onAdelanto={() => abrirAdelantoCreate(adelantoProducto)}
          />
        )}
        {adelantoModo === 'create' && (
          <ModalAdelantoCreate
            producto={adelantoProducto}
            onClose={cerrarAdelanto}
            onSaved={handleAdelantoSaved}
          />
        )}
        {adelantoModo === 'detail' && (
          <ModalAdelantoDetalle
            producto={adelantoProducto}
            adelanto={adelantoActivo}
            onClose={cerrarAdelanto}
            onSaved={handleAdelantoCuotaSaved}
            onCancelar={handleAdelantoCancelado}
            onCompletar={() => abrirAdelantoCompletar(adelantoProducto, adelantoActivo)}
          />
        )}
        {adelantoModo === 'complete' && (
          <ModalAdelantoCompletar
            producto={adelantoProducto}
            adelanto={adelantoActivo}
            onClose={cerrarAdelanto}
            onSaved={(venta) => handleAdelantoCompleto(venta, adelantoProducto?.id)}
            onCancelar={handleAdelantoCancelado}
          />
        )}
        {modalModo === 'calc' && (
          <ModalCalculadora
            producto={productoSeleccionado}
            onClose={cerrarModal}
          />
        )}
        {modalModo === 'casillero' && productoEnCasillero && (
          <DetallesProductoModal
            producto={(productos || []).find((p) => p.id === productoEnCasillero?.id) || productoEnCasillero}
            venta={ventasMap[productoEnCasillero?.id] || null}
            productosAll={productos}
            onClose={() => setProductoEnCasillero(null)}
            onSaved={handleSavedEnCasillero}
            onReembolsoChanged={() => refreshProductos({ force: true, useCache: false, silent: true })}
            onSaveOutside={guardarDetalleProducto}
          />
        )}
        {modalModo === 'dec' && (
          <ModalDec
            onClose={cerrarModal}
            productos={productos}   // ?o. le pasas lo que ya cargaste arriba
            loading={cargando}      // ?o. estado de carga del padre
          />
        )}
        {modalModo === 'facu' && (
          <ModalFacu onClose={cerrarModal} codeSearch />
        )}
      </Suspense>
      {sellerAssignOpen && (
        <div className="fixed inset-0 z-40 bg-black/45 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-5xl max-h-[88vh] overflow-hidden">
            <div className="flex items-center justify-between gap-3 px-5 py-4 border-b">
              <div>
                <h2 className="text-lg font-semibold">Asignar vendedor</h2>
                <p className="text-sm text-gray-600">
                  Temporal. Aparece solo cuando hay mas de 5 paquetes sin vendedor asignado.
                </p>
              </div>
              <button
                type="button"
                onClick={cerrarSellerAssign}
                disabled={sellerAssignSaving}
                className="px-3 py-1.5 rounded border border-gray-300 hover:bg-gray-50 disabled:opacity-60"
              >
                Cerrar
              </button>
            </div>

            <div className="px-5 py-4 border-b bg-gray-50 text-sm text-gray-700 space-y-3">
              <div>
                Paquetes sin vendedor: <span className="font-semibold">{paquetesSinVendedor.length}</span>
                {' '}| Seleccionados: <span className="font-semibold">{sellerAssignSelected.size}</span>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={toggleAllSellerAssign}
                  disabled={sellerAssignSaving}
                  className="px-3 py-2 rounded border border-gray-300 hover:bg-white disabled:opacity-60"
                >
                  {sellerAssignSelected.size === paquetesSinVendedor.length ? 'Quitar seleccion' : 'Seleccionar todos'}
                </button>
                <button
                  type="button"
                  onClick={() => setSellerForSelected('Gonzalo')}
                  disabled={sellerAssignSaving}
                  className="px-3 py-2 rounded bg-sky-700 text-white hover:bg-sky-800 disabled:opacity-60"
                >
                  Gonzalo a seleccionados
                </button>
                <button
                  type="button"
                  onClick={() => setSellerForSelected('Renato')}
                  disabled={sellerAssignSaving}
                  className="px-3 py-2 rounded bg-violet-700 text-white hover:bg-violet-800 disabled:opacity-60"
                >
                  Renato a seleccionados
                </button>
                <button
                  type="button"
                  onClick={() => setSellerForSelected('ambos')}
                  disabled={sellerAssignSaving}
                  className="px-3 py-2 rounded bg-amber-600 text-white hover:bg-amber-700 disabled:opacity-60"
                >
                  Ambos a seleccionados
                </button>
              </div>
            </div>

            <div className="overflow-auto max-h-[58vh]">
              <table className="min-w-full text-sm">
                <thead className="bg-gray-100 sticky top-0">
                  <tr>
                    <th className="p-2 text-left">Sel.</th>
                    <th className="p-2 text-left">ID</th>
                    <th className="p-2 text-left">Tipo</th>
                    <th className="p-2 text-left">Fecha compra</th>
                    <th className="p-2 text-left">Venta</th>
                    <th className="p-2 text-left">Tracking</th>
                    <th className="p-2 text-left">Vendedor</th>
                  </tr>
                </thead>
                <tbody>
                  {paquetesSinVendedor.map((p) => {
                    const t = getLastTracking(p);
                    const venta = ventasMap[p.id] || null;
                    const selected = sellerAssignSelected.has(p.id);
                    const ventaNombre = String(
                      venta?.vendedor ||
                      venta?.cliente ||
                      venta?.nombreCliente ||
                      venta?.nombre ||
                      ''
                    ).trim();
                    return (
                      <tr key={p.id} className={`border-t ${selected ? 'bg-rose-50' : ''}`}>
                        <td className="p-2">
                          <input
                            type="checkbox"
                            checked={selected}
                            disabled={sellerAssignSaving}
                            onChange={() => toggleSellerAssignSelected(p.id)}
                          />
                        </td>
                        <td className="p-2 font-medium">{displayProductCode(p)}</td>
                        <td className="p-2">
                          <button
                            type="button"
                            onClick={() => abrirDetalle(p)}
                            className="px-2 py-1 rounded bg-gray-100 hover:bg-gray-200 border"
                          >
                            {p.tipo || 'Producto'}
                          </button>
                        </td>
                        <td className="p-2">{fmtFechaTabla(getFechaCompra(p))}</td>
                        <td className="p-2">
                          {venta ? (
                            <span className="inline-flex flex-wrap gap-1 items-center">
                              <span className="px-2 py-1 rounded bg-emerald-100 text-emerald-800 border border-emerald-300 text-xs">
                                {Number(venta.deudaCliente) > 0 ? etiquetaDeuda(venta) : 'Vendido'}
                              </span>
                              <span>{ventaNombre || '-'}</span>
                            </span>
                          ) : (
                            <span className="text-gray-500">No vendido</span>
                          )}
                        </td>
                        <td className="p-2">
                          <div>{(t?.trackingUsa || '').trim() || '-'}</div>
                          <div className="text-xs text-gray-500">{p.origen === 'compra_lima' ? 'Compra Lima' : t?.casillero || '-'}</div>
                        </td>
                        <td className="p-2">
                          <span className={`px-2 py-1 rounded text-xs border ${
                            sellerAssignDrafts[p.id]
                              ? 'bg-rose-100 text-rose-800 border-rose-300'
                              : 'bg-gray-100 text-gray-600 border-gray-300'
                          }`}>
                            {sellerAssignDrafts[p.id] || 'Sin elegir'}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="flex items-center justify-end gap-3 px-5 py-4 border-t bg-white">
              <button
                type="button"
                onClick={cerrarSellerAssign}
                disabled={sellerAssignSaving}
                className="px-4 py-2 rounded border border-gray-300 hover:bg-gray-50 disabled:opacity-60"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={guardarAsignacionVendedores}
                aria-busy={sellerAssignSaving} disabled={sellerAssignSaving}
                className="px-4 py-2 rounded bg-rose-700 text-white hover:bg-rose-800 disabled:opacity-60"
              >
                {sellerAssignSaving ? 'Guardando...' : 'Guardar asignacion'}
              </button>
            </div>
          </div>
        </div>
      )}
      {ventaMsgOpen && (
        <Suspense fallback={null}>
          <ModalVentaMensaje
            onClose={() => setVentaMsgOpen(false)}
            productos={productosVentaMensaje}
          />
        </Suspense>
      )}




    </div>
  );

}









































