import { accessoryUnitCost, accessoryPurchaseSummary, isSimpleAccessory, accessoryPurchaseTotal, updateAccessoryPurchase } from '../utils/accessoryCost';
import { recargarAlEstarVisible } from '../utils/vistaActiva';
import useAccionEnCurso from '../hooks/useAccionEnCurso';
import AccessoryInformativeRate from '../components/AccessoryInformativeRate';
import AccessoryCompatibility from '../components/AccessoryCompatibility';
import { groupCompatibleModels, summarizeCompatibleModels } from '../utils/compatibleModels';
import AccessoryCatalogModal from '../components/AccessoryCatalogModal';
import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  FiArchive,
  FiArrowLeft,
  FiCamera,
  FiCheck,
  FiCopy,
  FiDownload,
  FiDollarSign,
  FiEdit3,
  FiEye,
  FiEyeOff,
  FiFileText,
  FiHome,
  FiHash,
  FiImage,
  FiPlus,
  FiRefreshCw,
  FiSearch,
  FiShoppingBag,
  FiTrash2,
  FiUploadCloud,
  FiUser,
  FiX,
  FiZoomIn,
  FiZoomOut,
} from 'react-icons/fi';
import api, { API_URL } from '../api';
import parseSnImeiIds, { OCR_REQUEST_TIMEOUT_MS, createScanSession, planAutofill } from '../utils/snImeiOcr';
import OcrCandidateReview from '../components/OcrCandidateReview';
import OcrCropSelector from '../components/OcrCropSelector';
import IncludedAccessories, { normalizeIncludedAccessories } from '../components/IncludedAccessories';
import AccesoriosStockInventario from '../components/AccesoriosStockInventario';
import HistorialVentasAccesorio from '../components/HistorialVentasAccesorio';
import FusionAccesorios from '../components/FusionAccesorios';
import { accessoryCodeQuery, accessoryInventoryDates, accessoryPackaging, compareAccessoryDates, matchesAccessoryQuery } from '../utils/accessoryInventory';
import { formatAppleWatchName, formatProductModel } from '../utils/productName';
import { showsRam } from '../utils/commercialSpecs';
import { sesionFinanciera } from '../services/finanzas';

const ModalFacu = lazy(() => import('../components/ModalFacu'));
const ModalCalculadora = lazy(() => import('../components/ModalCalculadora'));
const ModalVenta = lazy(() => import('../components/ModalVenta'));
const ModalVentaMensaje = lazy(() => import('../components/ModalVentaMensaje'));
const VentaRapidaModal = lazy(() => import('../components/finanzas/VentaRapidaModal'));

const INVENTARIO_TIPO_CAMBIO = 3.7;
const roundUp10 = (value) => Math.ceil(Number(value || 0) / 10) * 10;
const roundUp50 = (value) => Math.ceil(Number(value || 0) / 50) * 50;
const formatInventorySoles = (value) => `S/ ${Number(value || 0).toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const formatInventoryUsd = (value) => `$ ${Number(value || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const EMPTY_SIMPLE_ACCESSORY = {
  comprador: '',
  nombre: '',
  precioCompra: '',
  monedaCompra: 'PEN',
  tieneEnvio: false,
  costoEnvio: '',
  precioVenta: '',
  cantidad: 1,
  esMica: false,
  estado: 'nuevo',
  empaqueAccesorio: '',
  modelosCompatibles: [],
};

// Descuenta stock de un accesorio vendido: primero el lote inicial y luego los lotes fusionados (por id).
export const discountAccessoryStock = (entries, producto, loteInicialId, cantidad) => {
  const fusionId = producto?.fusionAccesorioId;
  const group = entries.filter((entry) => entry.producto?.id === producto?.id
    || (fusionId && entry.producto?.fusionAccesorioId === fusionId))
    .map((entry) => entry.producto)
    .sort((a, b) => (a.id === Number(loteInicialId) ? -1 : b.id === Number(loteInicialId) ? 1 : a.id - b.id));
  let pending = Math.max(0, Number(cantidad) || 0);
  const updates = new Map();
  group.forEach((lot) => {
    const available = Math.max(0, Number(lot.stockActual || 0));
    const take = Math.min(available, pending);
    if (take > 0) { updates.set(lot.id, available - take); pending -= take; }
  });
  if (!updates.size) return entries;
  return entries.map((entry) => updates.has(entry.producto?.id)
    ? { ...entry, producto: { ...entry.producto, stockActual: updates.get(entry.producto.id) } } : entry);
};

// Ventas confirmadas que aún no terminan en segundo plano: se aplican sobre cada recarga.
const pendingInventorySales = new Map();
const applyPendingSales = (entries) => [...pendingInventorySales.values()].reduce((current, sale) => {
  const sold = current.find((entry) => entry.producto?.id === sale.productoId);
  if (!sold) return current;
  if (text(sold.producto.tipo).toLowerCase() !== 'accesorios') return current.filter((entry) => entry.producto?.id !== sale.productoId);
  return discountAccessoryStock(current, sold.producto, sale.loteInicialId, sale.cantidad);
}, entries);

// Las micas se marcan con detalle.gama = 'Mica' y no usan estado ni empaque.
export const isMicaAccessory = (producto) => /^micas?$/i.test(text(producto?.detalle?.gama));
const ACCESSORY_STATES = [['nuevo', 'Nuevo'], ['usado', 'Usado']];

const EMPTY_FORM = {
  enAlmacen: false,
  color: '',
  ciclosBateria: '',
  saludBateria: '',
  tieneGarantia: false,
  tipoGarantia: '',
  garantiaHasta: '',
  serial: '',
  imei: '',
  imei2: '',
  accesorios: [],
  cantidadStock: 1,
  empaqueAccesorio: '',
  observaciones: '',
  fotosTomadas: false,
  marketplaceSubido: false,
  primerPrecioSoles: '',
  ultimoPrecioSoles: '',
  nombreAccesorio: '',
  compradorAccesorio: '',
  precioCompra: '',
  monedaCompra: 'USD',
  costoEnvioAccesorio: '',
  modelosCompatibles: [],
};

const text = (value) => String(value ?? '').trim();
const isNewProduct = (producto) => text(producto?.estado).toLowerCase() === 'nuevo';
// Visibilidad por modelo/variante calculada en el backend (catálogo Apple). Sin reglas se mantiene el comportamiento previo.
export const fieldVisible = (reglas, key, fallback = true) => (reglas ? Boolean(reglas[key]?.visible) : fallback);
// Reconoce los colores guardados antes en español sin modificar la ficha al consultarla.
export const inventoryColor = (value, reglas) => {
  const color = text(value);
  const match = (reglas?.color?.options || []).find((option) =>
    [option.value, option.label, ...(option.aliases || [])].some((alias) => text(alias).toLowerCase() === color.toLowerCase()));
  return match?.value || color;
};
const fieldRequired = (reglas, key) => Boolean(reglas?.[key]?.requiredForComplete);
const EMPTY_OCR = parseSnImeiIds(null);
const FIELD_LABELS = { serial: 'Serial', imei: 'IMEI 1', imei2: 'IMEI 2', color: 'Color', saludBateria: 'Salud de batería', ciclosBateria: 'Ciclos de batería' };
const formatSoles = (value) => {
  if (value === null || value === undefined || value === '') return null;
  const amount = Number(value);
  if (!Number.isFinite(amount)) return null;
  return amount.toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
};

const withCompletitud = (reglas, ficha) => (reglas && ficha?.completitud ? { ...reglas, completitud: ficha.completitud } : reglas);

const buildNombre = (producto) => {
  const detalle = producto?.detalle || {};
  const tipo = text(producto?.tipo).toLowerCase();
  if (tipo === 'accesorios') {
    return [detalle.modelo, detalle.descripcionOtro].map(text).filter(Boolean).join(' - ') || 'Accesorio';
  }
  if (tipo === 'otro') return text(detalle.descripcionOtro) || 'Otro producto';
  if (tipo === 'watch') {
    return formatAppleWatchName(detalle);
  }
  return formatProductModel(producto?.tipo, detalle);
};

const buildSpecs = (producto) => {
  const d = producto?.detalle || {};
  return [d.almacenamiento, d.ram && showsRam(producto?.tipo) ? `${d.ram} RAM` : '', d.conexion, producto?.estado]
    .map(text)
    .filter(Boolean)
    .join(' · ');
};

const formatCapacity = (value, { ssd = false } = {}) => {
  const raw = text(value).toUpperCase();
  if (!raw) return '';
  const amount = raw.match(/\d+(?:[.,]\d+)?/)?.[0]?.replace(',', '.');
  if (!amount) return '';
  const unit = raw.includes('TB') ? 'TB' : 'GB';
  return `${amount} ${unit}${ssd ? ' SSD' : ''}`;
};

const formatRam = (value) => {
  const raw = text(value).toUpperCase();
  if (!raw) return '';
  const amount = raw.match(/\d+(?:[.,]\d+)?/)?.[0]?.replace(',', '.');
  return amount ? `${amount} GB RAM` : '';
};

const formatConnection = (value) => {
  const raw = text(value).toLowerCase();
  if (!raw) return '';
  const cellular = /\b(cel|cellular|lte|5g)\b/.test(raw);
  if (raw.includes('gps')) return cellular ? 'GPS Celular' : 'GPS';
  if (raw.includes('wifi') || raw.includes('wi-fi')) return cellular ? 'Wifi Celular' : 'Wifi';
  return cellular ? 'Celular' : text(value);
};

const buildClipboardText = (producto, precio) => {
  const detalle = producto?.detalle || {};
  const tipo = text(producto?.tipo).toLowerCase();
  const nombre = buildNombre(producto);
  const mac = tipo.includes('mac') || /\b(macbook|mac\s*mini|macmini|imac)\b/i.test(nombre);
  const tamano = text(detalle.tamano || detalle.tamanio);
  const tamanoSinComillas = tamano.replace(/["”″]+$/, '');
  const nombreConTamano = (mac || tipo === 'ipad') && tamano && nombre.endsWith(tamano)
    ? `${nombre.slice(0, -tamano.length)}${tamanoSinComillas}"`
    : nombre;
  const capacidad = formatCapacity(detalle.almacenamiento, { ssd: mac });
  const conexion = formatConnection(detalle.conexion);
  const conexionTitulo = ['Wifi Celular', 'Wifi', 'GPS Celular', 'GPS'].includes(conexion) ? conexion : '';
  const titulo = [nombreConTamano, showsRam(tipo) ? formatRam(detalle.ram) : '', conexionTitulo].filter(Boolean).join(' ');
  const precioNumero = Number(precio);
  const precioSoles = precio !== '' && precio !== null && precio !== undefined && Number.isFinite(precioNumero)
    ? String(precioNumero)
    : '';
  return [
    titulo,
    capacidad,
    precioSoles ? `S/ ${precioSoles}` : '',
  ].filter(Boolean).join('\n');
};

const copyToClipboard = async (value) => {
  if (navigator?.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(value);
      return;
    } catch {
      // Algunos navegadores bloquean la API moderna; se intenta el método compatible.
    }
  }
  const textarea = document.createElement('textarea');
  textarea.value = value;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  textarea.select();
  const copied = document.execCommand('copy');
  document.body.removeChild(textarea);
  if (!copied) throw new Error('El navegador rechazó el acceso al portapapeles.');
};

const lastPickupDate = (producto) => {
  const rows = Array.isArray(producto?.tracking) ? [...producto.tracking] : [];
  rows.sort((a, b) => (b.id || 0) - (a.id || 0));
  return rows.find((row) => row?.fechaRecogido)?.fechaRecogido || '';
};

const formatWarrantyDate = (value) => {
  const raw = text(value);
  if (!raw) return '';
  const parts = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!parts) return raw;
  const date = new Date(Number(parts[1]), Number(parts[2]) - 1, Number(parts[3]));
  if (Number.isNaN(date.getTime())) return raw;
  return date.toLocaleDateString('es-PE', { day: 'numeric', month: 'long', year: 'numeric' });
};

const warrantySummary = (producto, ficha) => {
  if (isNewProduct(producto)) return '';
  const hasWarranty = Boolean(
    ficha?.tieneGarantia || ficha?.tipoGarantia || ficha?.garantiaHasta || ficha?.garantiaDetalle,
  );
  if (!hasWarranty) return 'Sin garantía';
  const date = formatWarrantyDate(ficha?.garantiaHasta);
  const appleCare = ficha?.tipoGarantia === 'applecare' || /apple\s*care/i.test(ficha?.garantiaDetalle || '');
  if (appleCare) return date ? `AppleCare hasta ${date}` : 'AppleCare (sin fecha)';
  return date ? `Hasta ${date}` : 'Garantía activa (sin fecha)';
};

const toForm = (entry) => {
  const ficha = entry?.ficha || {};
  const sourceAccessories = Array.isArray(entry?.producto?.accesorios)
    ? entry.producto.accesorios
    : [];
  return {
    ...EMPTY_FORM,
    ...ficha,
    color: inventoryColor(ficha.color, entry?.reglas),
    ciclosBateria: ficha.ciclosBateria ?? '',
    saludBateria: ficha.saludBateria ?? '',
    tieneGarantia: Boolean(ficha.tieneGarantia || ficha.tipoGarantia || ficha.garantiaHasta || ficha.garantiaDetalle),
    tipoGarantia: ficha.tipoGarantia || (/apple\s*care/i.test(ficha.garantiaDetalle || '') ? 'applecare' : (ficha.garantiaHasta ? 'limitada' : '')),
    garantiaHasta: ficha.garantiaHasta || '',
    serial: ficha.serial || '',
    imei: ficha.imei || '',
    imei2: ficha.imei2 || '',
    observaciones: ficha.observaciones || '',
    accesorios: ficha.accesorios?.length ? ficha.accesorios : sourceAccessories,
    cantidadStock: entry?.producto?.stockInicial ?? 1,
    empaqueAccesorio: entry?.producto?.empaqueAccesorio || '',
    esMica: isMicaAccessory(entry?.producto),
    estadoAccesorio: text(entry?.producto?.estado).toLowerCase() || 'nuevo',
    primerPrecioSoles: ficha.primerPrecioSoles ?? '',
    ultimoPrecioSoles: ficha.ultimoPrecioSoles ?? '',
    nombreAccesorio: entry?.producto?.detalle?.modelo || '',
    compradorAccesorio: entry?.producto?.vendedor || '',
    precioCompra: entry?.producto?.valor?.valorProducto == null ? '' : Number(entry.producto.valor.valorProducto) / Math.max(1, Number(entry.producto.stockInicial || 1)),
    monedaCompra: entry?.producto?.valor?.monedaCompra || 'USD',
    costoEnvioAccesorio: entry?.producto?.valor?.costoEnvio ?? '',
    modelosCompatibles: Array.isArray(entry?.producto?.detalle?.modelosCompatibles) ? entry.producto.detalle.modelosCompatibles : [],
  };
};

export const groupInventoryEntries = (rawEntries) => {
  const result = [];
  const accessoryGroups = new Map();
  (Array.isArray(rawEntries) ? rawEntries : []).forEach((entry) => {
    const producto = entry?.producto;
    if (!producto?.id) return;
    if (text(producto.tipo).toLowerCase() !== 'accesorios') {
      result.push(entry);
      return;
    }
    if (producto.archivadoAt || producto.cierreMotivo) return;
    const photo = text(entry.ficha?.fotoUrl);
    const identity = producto.fusionAccesorioId ? ['fusion', producto.fusionAccesorioId]
      : producto.empaqueAccesorio ? ['lot', producto.id]
      : producto.referenciaId ? ['ref', producto.referenciaId]
      : ['code', Number(producto.codigoInventario || producto.id), photo ? ['photo', photo] : ['lot', producto.id]];
    const key = JSON.stringify([identity, text(producto.vendedor).toLowerCase()]);
    accessoryGroups.set(key, [...(accessoryGroups.get(key) || []), entry]);
  });

  accessoryGroups.forEach((group) => {
    const ranked = [...group].sort((a, b) => {
      const photoDiff = Number(Boolean(b?.ficha?.fotoUrl)) - Number(Boolean(a?.ficha?.fotoUrl));
      if (photoDiff) return photoDiff;
      const stockDiff = Number(b?.producto?.stockActual || 0) - Number(a?.producto?.stockActual || 0);
      return stockDiff || Number(a?.producto?.id || 0) - Number(b?.producto?.id || 0);
    });
    const representative = ranked[0];
    const fichas = group.map((item) => item?.ficha).filter(Boolean);
    const baseFicha = representative?.ficha || fichas[0] || null;
    const fechas = group.map(accessoryInventoryDates);
    const fechaReciente = [...fechas].sort((a, b) => compareAccessoryDates(a.date, b.date))[0];
    result.push({
      ...representative,
      accessoryDates: fechaReciente,
      ficha: baseFicha ? {
        ...baseFicha,
        enAlmacen: fichas.some((item) => item?.enAlmacen),
        fotosTomadas: fichas.some((item) => item?.fotosTomadas),
        marketplaceSubido: fichas.some((item) => item?.marketplaceSubido),
      } : null,
      producto: {
        ...representative.producto,
        codigoInventario: Number(representative.producto.codigoInventario || representative.producto.id),
        stockInicial: group.reduce((sum, item) => sum + Math.max(0, Number(item?.producto?.stockInicial || 0)), 0),
        stockActual: group.reduce((sum, item) => sum + Math.max(0, Number(item?.producto?.stockActual || 0)), 0),
        __inventoryGroup: group.length > 1,
        __lotIds: group.map((item) => item.producto.id),
        __lots: group.map((item) => item.producto),
        __codigos: [...new Set(group.map(({ producto }) => Number(producto.codigoInventario || producto.id)))],
      },
    });
  });
  return result;
};

const Pill = ({ children, tone = 'slate' }) => {
  const tones = {
    slate: 'bg-slate-100 text-slate-700',
    green: 'bg-emerald-100 text-emerald-800',
    amber: 'bg-amber-100 text-amber-800',
    blue: 'bg-blue-100 text-blue-800',
  };
  return <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-medium ${tones[tone]}`}>{children}</span>;
};

const INVENTARIO_CACHE_KEY = 'inventario:cache:v2';
const INVENTARIO_CACHE_TTL_MS = 2 * 60 * 1000;
let inventarioMemoryCache = null;
let inventarioRequest = null;

const readInventarioCache = () => {
  if (process.env.NODE_ENV === 'test') return null;
  if (inventarioMemoryCache) {
    inventarioMemoryCache = {
      ...inventarioMemoryCache,
      entries: (inventarioMemoryCache.entries || []).filter((entry) => entry?.producto?.id),
    };
    return inventarioMemoryCache;
  }
  try {
    const parsed = JSON.parse(localStorage.getItem(INVENTARIO_CACHE_KEY) || 'null');
    if (!parsed?.ts || !Array.isArray(parsed.entries)) return null;
    const cleanEntries = parsed.entries.filter((entry) => entry?.producto?.id);
    inventarioMemoryCache = { ...parsed, entries: cleanEntries };
    return inventarioMemoryCache;
  } catch {
    return null;
  }
};

const writeInventarioCache = (entries) => {
  const cleanEntries = (Array.isArray(entries) ? entries : []).filter((entry) => entry?.producto?.id);
  const next = { entries: cleanEntries, ts: Date.now() };
  inventarioMemoryCache = next;
  try {
    localStorage.setItem(INVENTARIO_CACHE_KEY, JSON.stringify(next));
  } catch {
    /* ignore cache errors */
  }
};

export default function Inventario({ setVista }) {
  const initialCache = readInventarioCache();
  const [entries, setEntries] = useState(() => initialCache?.entries || []);
  const [loading, setLoading] = useState(() => !initialCache?.entries?.length);
  const [error, setError] = useState('');
  const [ventaRapidaOpen, setVentaRapidaOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('todos');
  const [accessoryCatalogOpen, setAccessoryCatalogOpen] = useState(false);
  const [accessoryCatalogReady, setAccessoryCatalogReady] = useState(false);
  const accessoryCatalogEditorHost = useRef(null);
  useEffect(() => {
    if (filter === 'accesorios') setAccessoryCatalogReady(true);
  }, [filter]);
  const [sortOrder, setSortOrder] = useState('newest');
  const [empaqueFiltro, setEmpaqueFiltro] = useState('');
  const [fusionando, setFusionando] = useState(null);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const savedEditorForm = useRef(EMPTY_FORM);
  const editorFormElement = useRef(null);
  const [photoData, setPhotoData] = useState('');
  const [saving, setSaving] = useState(false);
  const { ejecutar, ocupado } = useAccionEnCurso();
  const [notice, setNotice] = useState('');
  const [viewingPhoto, setViewingPhoto] = useState(null);
  const [viewerZoom, setViewerZoom] = useState(1);
  const [facuOpen, setFacuOpen] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [photoZoom, setPhotoZoom] = useState(1);
  const [ocrLoading, setOcrLoading] = useState(false);
  const [ocrError, setOcrError] = useState('');
  const [ocrCandidates, setOcrCandidates] = useState(EMPTY_OCR);
  const [ocrNotice, setOcrNotice] = useState('');
  const ocrSessionRef = useRef(null);
  const formRef = useRef(form);
  formRef.current = form;
  if (!ocrSessionRef.current) ocrSessionRef.current = createScanSession();
  const [scanImageData, setScanImageData] = useState('');
  const [scanImageName, setScanImageName] = useState('');
  const [scanDragActive, setScanDragActive] = useState(false);
  const [isLandscape, setIsLandscape] = useState(() => (
    typeof window !== 'undefined' ? window.innerWidth > window.innerHeight : false
  ));
  const [isTablet, setIsTablet] = useState(() => (
    typeof window !== 'undefined' ? Math.min(window.innerWidth, window.innerHeight) >= 600 : false
  ));
  const [uncheckConfirm, setUncheckConfirm] = useState(null);
  const [copied, setCopied] = useState(false);
  const [downloadingPhotos, setDownloadingPhotos] = useState(false);
  const [showInventoryCosts, setShowInventoryCosts] = useState(false);
  const [selling, setSelling] = useState(null);
  const [accessoryHistoryOpen, setAccessoryHistoryOpen] = useState(false);
  const [simpleAccessoryOpen, setSimpleAccessoryOpen] = useState(false);
  const [simpleAccessory, setSimpleAccessory] = useState(EMPTY_SIMPLE_ACCESSORY);
  const [simpleAccessoryPhoto, setSimpleAccessoryPhoto] = useState('');
  const [simpleAccessoryError, setSimpleAccessoryError] = useState('');
  const [simpleAccessorySaving, setSimpleAccessorySaving] = useState(false);

  const load = useCallback(async ({ silent = false, force = false } = {}) => {
    if (!silent) setLoading(true);
    setError('');
    try {
      // force: tras una venta no se reutiliza una petición iniciada antes (traería stock viejo).
      if (!inventarioRequest || force) {
        const request = api.get('/inventario').finally(() => { if (inventarioRequest === request) inventarioRequest = null; });
        inventarioRequest = request;
      }
      const request = inventarioRequest;
      const data = await request;
      // Si mientras tanto empezó una petición más nueva, esta respuesta es vieja: se descarta.
      if (inventarioRequest && inventarioRequest !== request) return;
      const next = applyPendingSales((Array.isArray(data) ? data : []).filter((entry) => entry?.producto?.id));
      setEntries(next);
      writeInventarioCache(next);
    } catch (err) {
      setError(err?.message || 'No se pudo cargar el inventario.');
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const cache = readInventarioCache();
    const fresh = cache?.ts && Date.now() - cache.ts <= INVENTARIO_CACHE_TTL_MS;
    if (!fresh || !cache?.entries?.length) load({ silent: Boolean(cache?.entries?.length) });
  }, [load]);

  useEffect(() => {
    const handleSaleUpdated = recargarAlEstarVisible('inventario',
      ({ cambio }) => load({ silent: true, force: cambio }), { alAbrir: true });
    window.addEventListener('ventas-updated', handleSaleUpdated);
    return () => {
      handleSaleUpdated.cancelar();
      window.removeEventListener('ventas-updated', handleSaleUpdated);
    };
  }, [load]);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const updateView = () => {
      setIsLandscape(window.innerWidth > window.innerHeight);
      setIsTablet(Math.min(window.innerWidth, window.innerHeight) >= 600);
    };
    updateView();
    window.addEventListener('resize', updateView);
    window.addEventListener('orientationchange', updateView);
    return () => {
      window.removeEventListener('resize', updateView);
      window.removeEventListener('orientationchange', updateView);
    };
  }, []);

  const replaceFicha = (productoId, ficha, productoPatch = null) => {
    setEntries((current) => {
      const next = current.filter((entry) => entry?.producto?.id).map((entry) => (
        entry?.producto?.id === productoId ? { ...entry, ficha, reglas: withCompletitud(entry.reglas, ficha), producto: productoPatch ? { ...entry.producto, ...productoPatch } : entry.producto } : entry
      ));
      writeInventarioCache(next);
      return next;
    });
    setEditing((current) => (
      current?.producto?.id === productoId ? { ...current, ficha, reglas: withCompletitud(current.reglas, ficha), producto: productoPatch ? { ...current.producto, ...productoPatch } : current.producto } : current
    ));
    // Una lista pedida antes de este guardado traería la ficha anterior.
    if (inventarioRequest) load({ silent: true, force: true });
  };

  useEffect(() => {
    const handleProductUpdated = (event) => {
      const updated = event?.detail?.producto;
      const deletedId = Number(event?.detail?.deletedId || 0);
      if (!updated?.id && !deletedId) return;
      setEntries((current) => {
        const next = deletedId
          ? current.filter((entry) => entry?.producto?.id && entry.producto.id !== deletedId)
          : current.filter((entry) => entry?.producto?.id).map((entry) => (
            entry?.producto?.id === updated.id ? { ...entry, producto: { ...entry.producto, ...updated } } : entry
          ));
        writeInventarioCache(next);
        return next;
      });
    };
    window.addEventListener('productos-updated', handleProductUpdated);
    return () => window.removeEventListener('productos-updated', handleProductUpdated);
  }, []);

  const quickPatch = async (entry, patch) => {
    const id = entry?.producto?.id;
    if (!id) return;
    // La clave del producto bloquea toda su ficha; la de la casilla indica cuál se guarda.
    await ejecutar([id, ...Object.keys(patch).map((key) => `${id}:${key}`)], async () => {
      setError('');
      try {
        const ficha = await api.patch(`/inventario/${id}`, patch);
        replaceFicha(id, ficha);
      } catch (err) {
        setError(err?.message || 'No se pudo actualizar el cotejo.');
      }
    });
  };

  const requestQuickCheck = (entry, key, checked) => {
    const apply = () => quickPatch(entry, { [key]: !checked });
    if (key === 'enAlmacen' && checked) {
      setUncheckConfirm({
        message: 'Este producto está confirmado en almacén. ¿Estás seguro de quitar el cotejo?',
        onConfirm: apply,
      });
      return;
    }
    apply();
  };

  const requestFormCheck = (key, nextChecked) => {
    const apply = () => setForm((current) => ({ ...current, [key]: nextChecked }));
    if (key === 'enAlmacen' && !nextChecked && form.enAlmacen) {
      setUncheckConfirm({
        message: 'Este producto está confirmado en almacén. ¿Estás seguro de quitar el cotejo?',
        onConfirm: apply,
      });
      return;
    }
    apply();
  };

  const confirmStorageUncheck = () => {
    const action = uncheckConfirm?.onConfirm;
    setUncheckConfirm(null);
    action?.();
  };

  const openEditor = (entry) => {
    setAccessoryHistoryOpen(false);
    const lots = entry.producto?.__lots;
    const selected = lots?.length ? (entries.find((item) => item.producto.id === entry.producto.id) || entry) : entry;
    setEditing({ ...selected, lotOptions: lots });
    const initialForm = toForm(selected);
    savedEditorForm.current = initialForm;
    setForm(initialForm);
    setPhotoData('');
    setNotice('');
    setDragActive(false);
    setReviewOpen(false);
    setPhotoZoom(1);
    setOcrLoading(false);
    setOcrError('');
    setOcrCandidates(EMPTY_OCR);
    setOcrNotice('');
    setScanImageData('');
    setScanImageName('');
    setScanDragActive(false);
    setCopied(false);
  };

  const desfusionarLotes = async () => {
    const id = editing?.producto?.fusionAccesorioId;
    if (!id || saving || !window.confirm('¿Separar todos los lotes de este accesorio?')) return;
    setSaving(true);
    setNotice('');
    try {
      await api.del(`/accesorios/fusiones/${id}`);
      setEditing(null);
      load({ silent: true, force: true });
    } catch (error) {
      setNotice(error?.message || 'No se pudieron separar los lotes.');
    } finally {
      setSaving(false);
    }
  };

  const copyProductData = async () => {
    if (!editing?.producto) return;
    try {
      await copyToClipboard(buildClipboardText(editing.producto, form.primerPrecioSoles));
      setCopied(true);
      setNotice('');
    } catch {
      setCopied(false);
      setNotice('No se pudieron copiar los datos. Revisa el permiso del portapapeles.');
    }
  };

  const openSelling = (entry) => {
    setSelling({ entry, step: 'choice' });
    setEditing(null);
  };

  const openClientSaleMessage = () => {
    setSelling((current) => (current ? { ...current, step: 'client' } : current));
  };

  const handleInventoryVentaSaved = () => {
    const soldEntry = selling?.entry;
    const accessorySale = text(soldEntry?.producto?.tipo).toLowerCase() === 'accesorios';
    if (soldEntry && !accessorySale) {
      setEntries((current) => {
        const next = current.filter((entry) => entry.producto?.id !== soldEntry.producto.id);
        writeInventarioCache(next);
        return next;
      });
    }
    // Termina en segundo plano: solo cierra si sigue abierta la misma venta.
    setSelling((current) => (current?.entry === soldEntry ? null : current));
    if (accessorySale || soldEntry?.producto?.accesoriosStock?.accesorios?.length) load({ silent: true, force: true });
  };

  // Al confirmar la venta (antes de que termine en segundo plano) descuenta el stock en pantalla.
  const handleInventoryVentaSubmitted = ({ operacionKey, productoId, cantidad, loteInicialId }) => {
    if (operacionKey) pendingInventorySales.set(operacionKey, { productoId, cantidad, loteInicialId });
    setEntries((current) => {
      const sold = current.find((entry) => entry.producto?.id === productoId);
      if (!sold) return current;
      if (text(sold.producto.tipo).toLowerCase() !== 'accesorios') {
        return current.filter((entry) => entry.producto?.id !== productoId);
      }
      const next = discountAccessoryStock(current, sold.producto, loteInicialId, cantidad);
      writeInventarioCache(next);
      return next;
    });
  };

  const guardarAccesoriosStock = async (productoIds) => {
    if (!editing || saving) return false;
    const id = editing.producto.id;
    const replaceStock = (entry, stock) => ({
      ...entry, producto: { ...entry.producto, accesoriosStock: stock },
    });
    setSaving(true);
    setNotice('');
    try {
      const stock = await api.put(`/inventario/${id}/accesorios-stock`, {
        productoIds, revision: editing.producto.accesoriosStock?.revision ?? 0,
      });
      setEditing((current) => current?.producto.id === id ? replaceStock(current, stock) : current);
      load({ silent: true, force: true });
      return true;
    } catch (error) {
      setNotice(error?.data?.message || error?.message || 'No se pudieron actualizar los accesorios incluidos.');
      if (error?.status === 409) {
        const actual = await api.get(`/inventario/producto/${id}`).catch(() => null);
        if (actual) setEditing((current) => current?.producto.id === id ? replaceStock(current, actual.producto.accesoriosStock) : current);
        await load({ silent: true });
      }
      return false;
    } finally {
      setSaving(false);
    }
  };

  const openPhotoViewer = (url, nombre) => {
    if (!url) return;
    setViewerZoom(1);
    setViewingPhoto({ url, nombre });
  };

  const closePhotoViewer = () => {
    setViewingPhoto(null);
    setViewerZoom(1);
  };

  const handlePhotoFile = (file) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setNotice('Selecciona un archivo de imagen.');
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      setNotice('La foto no puede superar 8 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setPhotoData(String(reader.result || ''));
      setNotice('');
    };
    reader.readAsDataURL(file);
  };

  const choosePhoto = (event) => handlePhotoFile(event.target.files?.[0]);

  const chooseSimpleAccessoryPhoto = (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/') || file.size > 8 * 1024 * 1024) {
      setSimpleAccessoryError('Selecciona una imagen de hasta 8 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setSimpleAccessoryPhoto(String(reader.result || ''));
      setSimpleAccessoryError('');
    };
    reader.readAsDataURL(file);
  };

  const openSimpleAccessory = () => {
    setSimpleAccessory(EMPTY_SIMPLE_ACCESSORY);
    setSimpleAccessoryPhoto('');
    setSimpleAccessoryError('');
    setSimpleAccessoryOpen(true);
  };

  const saveSimpleAccessory = async (event) => {
    event.preventDefault();
    if (simpleAccessorySaving) return;
    const nombre = text(simpleAccessory.nombre);
    const precioCompra = Number(simpleAccessory.precioCompra);
    const cantidad = Number(simpleAccessory.cantidad);
    const costoEnvio = simpleAccessory.tieneEnvio ? Number(simpleAccessory.costoEnvio) : 0;
    const precioVenta = simpleAccessory.precioVenta === '' ? null : Number(simpleAccessory.precioVenta);
    const rate = INVENTARIO_TIPO_CAMBIO;
    if (!nombre) return setSimpleAccessoryError('El nombre del producto es obligatorio.');
    if (!simpleAccessory.comprador) return setSimpleAccessoryError('Selecciona quién compró el accesorio.');
    if (simpleAccessory.precioCompra === '' || !Number.isFinite(precioCompra) || precioCompra < 0) return setSimpleAccessoryError('Ingresa un precio de compra válido.');
    if (!Number.isInteger(cantidad) || cantidad < 1) return setSimpleAccessoryError('La cantidad debe ser al menos 1.');
    if (!Number.isFinite(costoEnvio) || costoEnvio < 0) return setSimpleAccessoryError('Ingresa un costo de envío válido.');
    if (precioVenta !== null && (!Number.isFinite(precioVenta) || precioVenta < 0)) return setSimpleAccessoryError('Ingresa un precio de venta válido.');
    const esMica = Boolean(simpleAccessory.esMica);
    if (esMica && precioVenta === null) return setSimpleAccessoryError('Ingresa el precio de venta de la mica.');
    if (esMica && !simpleAccessory.modelosCompatibles.length) return setSimpleAccessoryError('Elige la familia y los modelos compatibles de la mica.');
    const estado = esMica ? 'nuevo' : (simpleAccessory.estado || 'nuevo');
    const empaqueAccesorio = esMica ? '' : estado === 'nuevo' ? 'con_caja' : simpleAccessory.empaqueAccesorio;

    setSimpleAccessorySaving(true);
    setSimpleAccessoryError('');
    try {
      const producto = await api.post('/productos', {
        tipo: 'accesorios',
        estado,
        ...(empaqueAccesorio ? { empaqueAccesorio } : {}),
        soloInventario: true,
        vendedor: simpleAccessory.comprador,
        cantidad,
        detalle: { modelo: nombre, modelosCompatibles: simpleAccessory.modelosCompatibles, ...(esMica ? { gama: 'Mica' } : {}) },
        valor: {
          valorProducto: Number(Number(accessoryPurchaseTotal(simpleAccessory, 'cantidad')).toFixed(2)),
          valorDec: 0,
          peso: 0,
          fechaCompra: new Date().toISOString().slice(0, 10),
          costoEnvio,
          monedaCompra: simpleAccessory.monedaCompra,
          ...(simpleAccessory.monedaCompra === 'USD' ? { tipoCambioCompra: rate } : {}),
        },
      });
      await api.patch(`/inventario/${producto.id}`, {
        enAlmacen: true,
        fotosTomadas: Boolean(simpleAccessoryPhoto),
        primerPrecioSoles: precioVenta,
      });
      if (simpleAccessoryPhoto) await api.post(`/inventario/${producto.id}/foto`, { dataUrl: simpleAccessoryPhoto });
      setSimpleAccessoryOpen(false);
      setFilter('accesorios');
      load({ silent: true, force: true });
    } catch (err) {
      setSimpleAccessoryError(err?.message || 'No se pudo agregar el accesorio.');
    } finally {
      setSimpleAccessorySaving(false);
    }
  };

  const dropPhoto = (event) => {
    event.preventDefault();
    setDragActive(false);
    handlePhotoFile(event.dataTransfer?.files?.[0]);
  };

  const handleScanFile = (file) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setOcrError('La imagen temporal debe ser un archivo de imagen.');
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      setOcrError('La imagen temporal no puede superar 8 MB.');
      return;
    }
    const ticket = ocrSessionRef.current.begin();
    setOcrLoading(true);
    setOcrError('');
    setOcrCandidates(EMPTY_OCR);
    setOcrNotice('');
    const reader = new FileReader();
    const onReadError = () => {
      if (!ticket.isCurrent()) return;
      setOcrLoading(false);
      setOcrError('No se pudo leer la imagen temporal.');
    };
    reader.onerror = onReadError;
    reader.onload = () => {
      if (!ticket.isCurrent()) return;
      const image = String(reader.result || '');
      if (!image) return onReadError();
      setScanImageData(image);
      setScanImageName(file.name || 'Imagen temporal');
      setPhotoZoom(1);
      void scanIdentifiers({ image, ticket });
    };
    reader.readAsDataURL(file);
  };

  const dropScanImage = (event) => {
    event.preventDefault();
    setScanDragActive(false);
    handleScanFile(event.dataTransfer?.files?.[0]);
  };

  const clearScanImage = () => {
    ocrSessionRef.current.cancel();
    setOcrLoading(false);
    setScanImageData('');
    setScanImageName('');
    setReviewOpen(false);
    setPhotoZoom(1);
    setOcrError('');
    setOcrCandidates(EMPTY_OCR);
    setOcrNotice('');
  };

  // Al salir de la ficha, invalida tanto la lectura del archivo como la respuesta del OCR.
  const editingProductId = editing?.producto?.id;
  useEffect(() => () => ocrSessionRef.current?.cancel(), [editingProductId]);

  const scanIdentifiers = async ({ image = scanImageData, crop = null, ticket = null } = {}) => {
    if (!image) {
      setOcrError('Primero selecciona o arrastra la imagen temporal del SN/IMEI.');
      return;
    }
    const request = ticket ?? ocrSessionRef.current.begin();
    const reglas = editing?.reglas;
    setReviewOpen(true);
    setOcrLoading(true);
    setOcrError('');
    setOcrNotice('');
    try {
      const mimeType = image.match(/^data:([^;]+);base64,/)?.[1] || 'image/jpeg';
      const result = await api.post(
        '/ocr/vision',
        { imageBase64: image, mimeType, requestToken: request.token, ...(crop ? { crop } : {}) },
        { signal: request.signal, timeoutMs: OCR_REQUEST_TIMEOUT_MS },
      );
      if (!request.isCurrent(result)) return;
      const parsed = parseSnImeiIds(result);
      setOcrCandidates(parsed);
      // Solo se completan campos aplicables al modelo (entry.reglas) y vacíos; lo ya escrito se conserva.
      const { kept } = planAutofill(parsed, formRef.current, reglas);
      setForm((current) => ({ ...current, ...planAutofill(parsed, current, reglas).patch }));
      if (kept.length) setOcrNotice(`Se conservaron los valores ya escritos en ${kept.map((item) => FIELD_LABELS[item.field]).join(', ')}; revisa los detectados.`);
      if (!parsed.candidates.length) {
        setOcrError(crop
          ? 'No se detectaron SN o IMEI en la zona seleccionada. Prueba con una zona más ajustada a la etiqueta.'
          : 'No se detectaron SN o IMEI claros. Selecciona la zona de la etiqueta en la lupa o corrige los campos manualmente.');
      }
    } catch (err) {
      if (!request.isCurrent()) return;
      setOcrError(err?.message || 'No se pudo analizar la foto.');
    } finally {
      if (request.isCurrent()) setOcrLoading(false);
    }
  };

  const save = async (event) => {
    event.preventDefault();
    if (!editing?.producto?.id || saving) return;
    const productoNuevo = isNewProduct(editing.producto);
    if (!productoNuevo && form.tieneGarantia && !form.tipoGarantia) {
      setNotice('Selecciona si la garantía es limitada o AppleCare.');
      return;
    }
    if (!productoNuevo && form.tieneGarantia && form.tipoGarantia === 'limitada' && !form.garantiaHasta) {
      setNotice('La garantía limitada necesita una fecha de vencimiento.');
      return;
    }
    const primerPrecioSoles = form.primerPrecioSoles === '' ? null : Number(form.primerPrecioSoles);
    if (primerPrecioSoles !== null && (!Number.isFinite(primerPrecioSoles) || primerPrecioSoles < 0)) {
      setNotice('El precio debe ser un número válido mayor o igual a 0.');
      return;
    }
    const ultimoPrecioSoles = form.ultimoPrecioSoles === '' ? null : Number(form.ultimoPrecioSoles);
    if (ultimoPrecioSoles !== null && (!Number.isFinite(ultimoPrecioSoles) || ultimoPrecioSoles < 0)) {
      setNotice('El último precio debe ser un número válido mayor o igual a 0.');
      return;
    }
    const id = editing.producto.id;
    setSaving(true);
    setNotice('');
    try {
      const payload = {
        cantidadStock: String(editing.producto.tipo).toLowerCase() === 'accesorios' && !editing.producto.__inventoryGroup
          ? Number(form.cantidadStock || 0)
          : undefined,
        enAlmacen: Boolean(form.enAlmacen),
        color: fieldVisible(editing.reglas, 'color') ? (text(form.color) || null) : undefined,
        // Flujo existente de nuevo/sellado: limpia batería. Campo no aplicable al modelo: no se envía (conserva legado).
        ciclosBateria: productoNuevo ? null : !fieldVisible(editing.reglas, 'ciclosBateria') ? undefined : (form.ciclosBateria === '' ? null : Number(form.ciclosBateria)),
        saludBateria: productoNuevo ? null : !fieldVisible(editing.reglas, 'saludBateria') ? undefined : (form.saludBateria === '' ? null : Number(form.saludBateria)),
        primerPrecioSoles,
        ...(!isSimpleAccessory(editing.producto) ? { ultimoPrecioSoles } : {}),
        tieneGarantia: productoNuevo ? false : Boolean(form.tieneGarantia),
        tipoGarantia: !productoNuevo && form.tieneGarantia ? form.tipoGarantia : null,
        garantiaHasta: !productoNuevo && form.tieneGarantia ? (form.garantiaHasta || null) : null,
        garantiaDetalle: null,
        serial: fieldVisible(editing.reglas, 'serial') ? (text(form.serial) || null) : undefined,
        imei: fieldVisible(editing.reglas, 'imei') ? (text(form.imei) || null) : undefined,
        imei2: fieldVisible(editing.reglas, 'imei2') ? (text(form.imei2) || null) : undefined,
        accesorios: normalizeIncludedAccessories(editing.producto.tipo, form.accesorios, editing.producto.detalle?.modelo, editing.producto.estado),
        observaciones: text(form.observaciones) || null,
        fotosTomadas: Boolean(form.fotosTomadas),
        marketplaceSubido: Boolean(form.marketplaceSubido),
      };
      let updatedProduct = null;
      if (String(editing.producto.tipo).toLowerCase() === 'accesorios') {
        const purchasePrice = Number(form.precioCompra);
        const shippingCost = form.costoEnvioAccesorio === '' ? 0 : Number(form.costoEnvioAccesorio);
        if (!text(form.nombreAccesorio)) throw new Error('El nombre del accesorio es obligatorio.');
        if (!Number.isFinite(purchasePrice) || purchasePrice < 0) throw new Error('El precio de compra no es válido.');
        if (!Number.isFinite(shippingCost) || shippingCost < 0) throw new Error('El costo de envío no es válido.');
        const currentValue = editing.producto.valor || {};
        const totalPurchase = isSimpleAccessory(editing.producto)
          ? Number(Number(accessoryPurchaseTotal(form, 'cantidadStock')).toFixed(2))
          : Number((purchasePrice * Number(form.cantidadStock || 1)).toFixed(2));
        const costChanged = totalPurchase !== Number(currentValue.valorProducto || 0) || shippingCost !== Number(currentValue.costoEnvio || 0) || form.monedaCompra !== (currentValue.monedaCompra || 'USD');
        const eraMica = isMicaAccessory(editing.producto);
        const esMica = Boolean(form.esMica);
        if (esMica && form.primerPrecioSoles === '') throw new Error('Ingresa el precio de venta de la mica.');
        if (esMica && !form.modelosCompatibles?.length) throw new Error('Elige la familia y los modelos compatibles de la mica.');
        const estadoAccesorio = esMica ? text(editing.producto.estado).toLowerCase() || 'nuevo' : (form.estadoAccesorio || 'nuevo');
        // Lotes fusionados y legados de catálogo (referencia sin empaque) conservan su identidad.
        const identidadFija = Boolean(editing.producto.fusionAccesorioId) || (editing.producto.referenciaId && !editing.producto.empaqueAccesorio);
        const empaqueAccesorio = esMica || identidadFija ? form.empaqueAccesorio : estadoAccesorio === 'nuevo' ? 'con_caja' : form.empaqueAccesorio;
        const productoCambio = costChanged || estadoAccesorio !== text(editing.producto.estado).toLowerCase()
          || Boolean(empaqueAccesorio && empaqueAccesorio !== editing.producto.empaqueAccesorio)
          || ['compradorAccesorio', 'nombreAccesorio', 'modelosCompatibles', 'esMica']
            .some((campo) => JSON.stringify(form[campo]) !== JSON.stringify(savedEditorForm.current?.[campo]));
        if (productoCambio) updatedProduct = await api.patch(`/productos/${id}`, {
          vendedor: form.compradorAccesorio || null,
          ...(estadoAccesorio !== text(editing.producto.estado).toLowerCase() ? { estado: estadoAccesorio } : {}),
          ...(empaqueAccesorio && empaqueAccesorio !== editing.producto.empaqueAccesorio
            ? { empaqueAccesorio } : {}),
          detalle: {
            modelo: text(form.nombreAccesorio),
            modelosCompatibles: form.modelosCompatibles,
            ...(esMica !== eraMica ? { gama: esMica ? 'Mica' : null } : {}),
          },
          ...(costChanged ? { valor: {
            valorProducto: totalPurchase,
            valorDec: Number(currentValue.valorDec || 0),
            peso: Number(currentValue.peso || 0),
            fechaCompra: String(currentValue.fechaCompra || new Date().toISOString()).slice(0, 10),
            costoEnvio: shippingCost,
            monedaCompra: form.monedaCompra,
            ...(isSimpleAccessory(editing.producto) && form.monedaCompra === 'USD' ? { tipoCambioCompra: INVENTARIO_TIPO_CAMBIO } : {}),
          } } : {}),
        });
      }
      let ficha = await api.patch(`/inventario/${id}`, payload);
      if (photoData) ficha = await api.post(`/inventario/${id}/foto`, { dataUrl: photoData });
      replaceFicha(id, ficha, updatedProduct);
      savedEditorForm.current = form;
      if (Array.isArray(ficha?.avisos) && ficha.avisos.length) {
        // Avisos de revisión (valores legados, posible reingreso): se muestran antes de cerrar.
        setNotice(`Guardado con avisos: ${ficha.avisos.join(' ')}`);
        setPhotoData('');
        return;
      }
      setEditing(null);
      setPhotoData('');
      if (String(editing.producto.tipo).toLowerCase() === 'accesorios') load({ silent: true, force: true });
    } catch (err) {
      setNotice(err?.message || 'No se pudo guardar la ficha.');
    } finally {
      setSaving(false);
    }
  };

  const closeEditor = () => {
    if (saving) return;
    if (photoData || JSON.stringify(form) !== JSON.stringify(savedEditorForm.current)) {
      editorFormElement.current?.requestSubmit();
      return;
    }
    setEditing(null);
  };

  const removePhoto = async () => {
    const id = editing?.producto?.id;
    if (saving || !id || (!editing?.ficha?.fotoUrl && !photoData)) return;
    if (photoData && !editing?.ficha?.fotoUrl) {
      setPhotoData('');
      return;
    }
    setSaving(true);
    try {
      const ficha = await api.del(`/inventario/${id}/foto`);
      replaceFicha(id, ficha);
      setPhotoData('');
    } catch (err) {
      setNotice(err?.message || 'No se pudo eliminar la foto.');
    } finally {
      setSaving(false);
    }
  };

  const displayEntries = useMemo(() => groupInventoryEntries(entries), [entries]);
  const inventoryEntries = useMemo(
    () => displayEntries.filter((entry) => String(entry?.producto?.tipo || '').toLowerCase() !== 'accesorios'),
    [displayEntries],
  );
  const stats = useMemo(() => ({
    total: inventoryEntries.length,
    almacen: inventoryEntries.filter((entry) => entry?.ficha?.enAlmacen).length,
    sinFoto: inventoryEntries.filter((entry) => entry?.ficha?.enAlmacen && !entry.ficha?.fotosTomadas).length,
    conFoto: inventoryEntries.filter((entry) => entry?.ficha?.enAlmacen && Boolean(entry.ficha?.fotosTomadas)).length,
    sinMarketplace: inventoryEntries.filter((entry) => entry?.ficha?.enAlmacen && entry.ficha?.fotosTomadas && !entry.ficha?.marketplaceSubido).length,
  }), [inventoryEntries]);

  const showingAccessories = filter === 'accesorios';
  const inventoryValues = useMemo(() => entries.reduce((totals, entry) => {
    const { producto, ficha } = entry;
    const isAccessory = text(producto?.tipo).toLowerCase() === 'accesorios';
    if (isAccessory !== showingAccessories) return totals;

    if (isAccessory) {
      const stock = Number(producto.stockActual || 0);
      if (!(stock > 0) || producto.archivadoAt || producto.cierreMotivo) return totals;
      totals.accessoryUnits += stock;
      const unitCost = accessoryUnitCost(producto);
      if (unitCost == null || !Number.isFinite(unitCost)) {
        totals.unitsWithoutCost += stock;
        totals.unitsWithoutProfit += stock;
        return totals;
      }
      totals.costSoles += unitCost * stock;
      totals.costUsd += unitCost * stock / INVENTARIO_TIPO_CAMBIO;
      const prices = [
        producto.referencia?.precioMinimoSoles ?? ficha?.ultimoPrecioSoles,
        producto.referencia?.precioPublicadoSoles ?? ficha?.primerPrecioSoles,
      ]
        .filter((price) => price != null && price !== '')
        .map(Number)
        .filter(Number.isFinite);
      if (!prices.length) {
        totals.unitsWithoutProfit += stock;
        return totals;
      }
      totals.minimumSoles += (Math.min(...prices) - unitCost) * stock;
      totals.maximumSoles += (Math.max(...prices) - unitCost) * stock;
      return totals;
    }

    const valor = entry?.producto?.valor || {};
    const fallbackCost = Number(valor.valorSoles || 0) + Number(valor.costoEnvio || 0);
    const totalPurchaseCost = Number(valor.costoTotalProrrateado ?? valor.costoTotal ?? fallbackCost) || 0;
    const costSoles = totalPurchaseCost;
    totals.costSoles += costSoles;
    totals.costUsd += costSoles / INVENTARIO_TIPO_CAMBIO;
    totals.minimumSoles += roundUp10(costSoles * 1.2);
    totals.maximumSoles += roundUp50(costSoles * 1.3);
    return totals;
  }, {
    costSoles: 0,
    costUsd: 0,
    minimumSoles: 0,
    maximumSoles: 0,
    accessoryUnits: 0,
    unitsWithoutCost: 0,
    unitsWithoutProfit: 0,
  }), [entries, showingAccessories]);
  const accessoryCostPending = inventoryValues.unitsWithoutCost > 0 && inventoryValues.unitsWithoutCost === inventoryValues.accessoryUnits;
  const accessoryProfitPending = inventoryValues.unitsWithoutProfit > 0 && inventoryValues.unitsWithoutProfit === inventoryValues.accessoryUnits;

  // Serie o IMEI de productos que ya no están disponibles (vendidos): se buscan en el servidor.
  const [fueraDeInventario, setFueraDeInventario] = useState([]);
  useEffect(() => {
    const identificador = text(query).replace(/[^A-Za-z0-9]/g, '');
    if (filter === 'accesorios' || accessoryCodeQuery(query) || identificador.length < 4 || !/\d/.test(identificador)) { setFueraDeInventario([]); return undefined; }
    let activo = true;
    const timer = setTimeout(() => {
      api.get(`/inventario/buscar?q=${encodeURIComponent(identificador)}`)
        .then((rows) => {
          if (!activo) return;
          const disponibles = new Set(entries.map((entry) => entry?.producto?.id));
          setFueraDeInventario((Array.isArray(rows) ? rows : []).filter((row) => row?.producto?.id && !disponibles.has(row.producto.id)));
        })
        .catch(() => { if (activo) setFueraDeInventario([]); });
    }, 350);
    return () => { activo = false; clearTimeout(timer); };
  }, [query, entries, filter]);

  const filtered = useMemo(() => {
    const needle = text(query).toLowerCase();
    const result = displayEntries.filter((entry) => {
      if (!entry?.producto?.id) return false;
      const { producto, ficha } = entry;
      const accessoryStock = String(producto?.tipo || '').toLowerCase() === 'accesorios';
      if (filter === 'accesorios') {
        if (!accessoryStock) return false;
        if (empaqueFiltro && (producto.empaqueAccesorio || 'sin_indicar') !== empaqueFiltro) return false;
        return matchesAccessoryQuery(query, producto.__lots || [producto], [
          buildNombre(producto), buildSpecs(producto), producto.vendedor, producto.referencia?.compatibilidad, accessoryPackaging[producto.empaqueAccesorio],
          ...(producto.detalle?.modelosCompatibles || []),
        ].join(' '));
      } else if (accessoryStock) return false;
      if (filter === 'almacen' && !ficha?.enAlmacen) return false;
      if (filter === 'pendientes' && ficha?.enAlmacen) return false;
      if (filter === 'sinFoto' && (!ficha?.enAlmacen || ficha?.fotosTomadas)) return false;
      if (filter === 'conFoto' && (!ficha?.enAlmacen || !ficha?.fotosTomadas)) return false;
      if (filter === 'sinMarketplace' && (!ficha?.enAlmacen || !ficha?.fotosTomadas || ficha?.marketplaceSubido)) return false;
      if (!needle) return true;
      const compactCodeQuery = needle.replace(/[\s_-]+/g, '');
      const codeQueryMatch = compactCodeQuery.match(/^(?:ms(?:code)?|code)?(\d+)$/i);
      if (codeQueryMatch && Number(producto.id) === Number(codeQueryMatch[1])) return true;
      const haystack = [
        producto?.id,
        buildNombre(producto),
        buildSpecs(producto),
        ficha?.color,
        ficha?.serial,
        ficha?.imei,
        ficha?.imei2,
        ...(ficha?.accesorios || []),
      ].join(' ').toLowerCase();
      return haystack.includes(needle);
    });

    return result.sort((a, b) => {
      if (sortOrder === 'codeAsc' || sortOrder === 'codeDesc') {
        const direction = sortOrder === 'codeAsc' ? 1 : -1;
        const codeOf = (entry) => String(entry?.producto?.tipo || '').toLowerCase() === 'accesorios'
          ? (entry?.producto?.codigoInventario || entry?.producto?.id)
          : entry?.producto?.id;
        return ((Number(codeOf(a)) || 0) - (Number(codeOf(b)) || 0)) * direction;
      }

      if (filter === 'accesorios') {
        return compareAccessoryDates(a.accessoryDates?.date, b.accessoryDates?.date)
          || Number(b.producto.id) - Number(a.producto.id);
      }

      const aDate = Date.parse(lastPickupDate(a.producto) || '');
      const bDate = Date.parse(lastPickupDate(b.producto) || '');
      const aHasDate = Number.isFinite(aDate);
      const bHasDate = Number.isFinite(bDate);
      if (aHasDate !== bHasDate) return aHasDate ? -1 : 1;

      const direction = sortOrder === 'oldest' ? 1 : -1;
      if (aHasDate && aDate !== bDate) return (aDate - bDate) * direction;
      return ((Number(a.producto?.id) || 0) - (Number(b.producto?.id) || 0)) * direction;
    });
  }, [displayEntries, empaqueFiltro, filter, query, sortOrder]);

  const downloadablePhotoCoverCount = useMemo(
    () => filtered.filter((entry) => entry.ficha?.fotosTomadas).length,
    [filtered],
  );

  const downloadPhotoCovers = async () => {
    const productoIds = filtered
      .filter((entry) => entry.ficha?.fotosTomadas)
      .map((entry) => entry.producto?.id)
      .filter(Boolean);
    if (!productoIds.length || downloadingPhotos) return;
    setDownloadingPhotos(true);
    setError('');
    try {
      const token = localStorage.getItem('token');
      const formData = new FormData();
      formData.append('scope', 'conFotosPortada');
      formData.append('productoIds', JSON.stringify(productoIds));
      const response = await fetch(`${API_URL}/inventario/fotos-zip`, {
        method: 'POST',
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: formData,
      });
      if (!response.ok) {
        const detail = await response.text().catch(() => '');
        let message = detail;
        try {
          const parsed = JSON.parse(detail);
          message = Array.isArray(parsed?.message) ? parsed.message.join('\n') : (parsed?.message || detail);
        } catch {
          message = detail;
        }
        throw new Error(message || `HTTP ${response.status}`);
      }
      const objectUrl = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = objectUrl;
      link.download = 'inventario-portadas.zip';
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL?.(objectUrl), 1000);
    } catch (err) {
      setError(err?.message || 'No se pudieron descargar las portadas.');
    } finally {
      setDownloadingPhotos(false);
    }
  };

  const photoPreview = photoData || editing?.ficha?.fotoUrl || '';
  const accessoryEditing = String(editing?.producto?.tipo || '').toLowerCase() === 'accesorios';
  const accessoryUnitsSold = accessoryEditing
    ? Math.max(0, Number(editing?.producto?.stockInicial || 0) - Number(editing?.producto?.stockActual || 0))
    : 0;
  const accessoryProjectedStock = accessoryEditing
    ? Math.max(0, Number(form.cantidadStock || 0) - accessoryUnitsSold)
    : 0;
  const renderInventoryEditor = (content) => accessoryCatalogOpen && accessoryCatalogEditorHost.current
    ? createPortal(content, accessoryCatalogEditorHost.current) : content;

  return (
    <div className="min-h-screen bg-slate-50 px-3 py-4 sm:px-6 sm:py-6 lg:px-8">
      <div className="mx-auto max-w-7xl">
        <header className="mb-5 flex flex-col gap-4 sm:mb-6 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="mb-1 flex items-center gap-2 text-sm font-medium text-slate-500">
              <FiArchive /> Control de almacén
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-950 sm:text-3xl">Inventario</h1>
            <p className="mt-1 max-w-2xl text-sm text-slate-600">
              Cotejo físico de productos recogidos, disponibles y sin venta ni adelanto activo.
            </p>
          </div>
          <div className="grid grid-cols-2 gap-2 sm:flex">
            <button type="button" onClick={() => setVista('home')} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50">
              <FiHome /> Inicio
            </button>
            <button type="button" onClick={load} disabled={loading} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-60">
              <FiRefreshCw className={loading ? 'animate-spin' : ''} /> Actualizar
            </button>
            {sesionFinanciera().esAdmin && (
              <button type="button" onClick={() => setVentaRapidaOpen(true)} className="col-span-2 inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 sm:col-span-1">
                Venta rápida de accesorios
              </button>
            )}
          </div>
        </header>
        {ventaRapidaOpen && (
          <Suspense fallback={null}>
            <VentaRapidaModal onClose={() => setVentaRapidaOpen(false)} onSaved={() => load({ force: true })} />
          </Suspense>
        )}

        <section className="mb-5 grid grid-cols-2 gap-2.5 sm:mb-6 sm:gap-3 lg:grid-cols-8">
          {[
            ['Total inventario', stats.total, 'text-slate-950'],
            ['Confirmados en almacén', stats.almacen, 'text-emerald-700'],
            ['Disponibles', stats.conFoto, 'text-indigo-700'],
            ['Sin foto completa', stats.sinFoto, 'text-amber-700'],
            ['Sin Marketplace', stats.sinMarketplace, 'text-blue-700'],
          ].map(([label, value, tone]) => (
            <div key={label} className="relative min-h-24 rounded-2xl border border-slate-200 bg-white p-3 text-center shadow-sm">
              <div className="relative z-10 text-[10px] font-semibold uppercase leading-3.5 tracking-wide text-slate-500 sm:text-[11px]">{label}</div>
              <div className={`absolute inset-0 flex items-center justify-center whitespace-nowrap text-4xl font-bold leading-none ${tone}`}>{value}</div>
            </div>
          ))}
          <div className="col-span-2 rounded-2xl border border-slate-200 bg-white p-3.5 shadow-sm sm:p-4 lg:col-span-3">
            <div className="flex items-start justify-between gap-2">
              <div className="text-[11px] font-medium uppercase leading-4 tracking-wide text-slate-500 sm:text-xs">Valor</div>
              <button
                type="button"
                onClick={() => setShowInventoryCosts((current) => !current)}
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-800"
                aria-label={showInventoryCosts ? 'Ocultar costos de inventario' : 'Mostrar costos de inventario'}
                title={showInventoryCosts ? 'Ocultar costos' : 'Mostrar costos'}
              >
                {showInventoryCosts ? <FiEye /> : <FiEyeOff />}
              </button>
            </div>
            <div className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4">
              <div aria-label="Costos de inventario" className={`border-b border-slate-100 pb-3 font-semibold leading-6 text-slate-950 transition sm:border-b-0 sm:border-r sm:pb-0 sm:pr-4 ${showInventoryCosts ? '' : 'select-none blur-sm'}`}>
                {accessoryCostPending ? <div className="text-sm">Costo pendiente</div> : (
                  <>
                    <div className="whitespace-nowrap text-base">{formatInventoryUsd(inventoryValues.costUsd)}</div>
                    <div className="whitespace-nowrap text-base">{formatInventorySoles(inventoryValues.costSoles)}</div>
                  </>
                )}
                {inventoryValues.unitsWithoutCost > 0 && <div className="text-xs font-normal text-slate-500">Unidades sin costo registrado ({inventoryValues.unitsWithoutCost})</div>}
              </div>
              <div className="space-y-1 text-xs leading-5">
                <div className="flex justify-between gap-3 text-emerald-700"><span>{showingAccessories ? 'Ganancia mínima' : 'Mínimo'}</span><strong className="whitespace-nowrap text-sm">{accessoryProfitPending ? 'Pendiente' : formatInventorySoles(inventoryValues.minimumSoles)}</strong></div>
                <div className="flex justify-between gap-3 text-blue-700"><span>{showingAccessories ? 'Ganancia máxima' : 'Máximo'}</span><strong className="whitespace-nowrap text-sm">{accessoryProfitPending ? 'Pendiente' : formatInventorySoles(inventoryValues.maximumSoles)}</strong></div>
                {inventoryValues.unitsWithoutProfit > 0 && <div className="text-slate-500">Unidades sin estimación de ganancia ({inventoryValues.unitsWithoutProfit})</div>}
              </div>
            </div>
          </div>
        </section>

        <label className="relative mb-3 block rounded-2xl border border-slate-200 bg-white p-3 shadow-sm">
          <FiSearch className="absolute left-6 top-1/2 -translate-y-1/2 text-slate-400" />
          <input value={query} onChange={(event) => {
            const value = event.target.value;
            setQuery(value);
            if (accessoryCodeQuery(value)) setFilter('accesorios');
          }} placeholder={filter === 'accesorios' ? 'Buscar accesorio por nombre, código ACC o comprador' : 'Buscar producto, color, serial o IMEI'} className="h-11 w-full rounded-xl border border-slate-200 pl-10 pr-3 text-sm outline-none focus:border-slate-400 focus:ring-2 focus:ring-slate-100" />
        </label>

        <section className="mb-5 rounded-2xl border border-slate-200 bg-white p-3 shadow-sm">
          <div className="flex gap-2 overflow-x-auto pb-1 md:flex-wrap md:overflow-visible md:pb-0">
            <label className="inline-flex min-h-10 shrink-0 items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 text-sm font-medium text-slate-600">
              Orden
              <select
                value={filter === 'accesorios' && sortOrder === 'oldest' ? 'newest' : sortOrder}
                onChange={(event) => setSortOrder(event.target.value)}
                className="h-10 cursor-pointer bg-transparent pr-1 text-sm font-semibold text-slate-800 outline-none"
                aria-label="Ordenar inventario"
              >
                <option value="newest">{filter === 'accesorios' ? 'Más recientes' : 'Más nuevos primero'}</option>
                {filter !== 'accesorios' && <option value="oldest">Más antiguos primero</option>}
                <option value="codeAsc">Código {filter === 'accesorios' ? 'ACC' : 'MS'}: menor a mayor</option>
                <option value="codeDesc">Código {filter === 'accesorios' ? 'ACC' : 'MS'}: mayor a menor</option>
              </select>
            </label>
            {filter === 'accesorios' && (
              <label className="inline-flex min-h-10 shrink-0 items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 text-sm font-medium text-slate-600">
                Empaque
                <select value={empaqueFiltro} onChange={(event) => setEmpaqueFiltro(event.target.value)}
                  className="h-10 cursor-pointer bg-transparent pr-1 text-sm font-semibold text-slate-800 outline-none">
                  <option value="">Todos</option>
                  {Object.entries(accessoryPackaging).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
              </label>
            )}
            <button type="button" onClick={() => setFacuOpen(true)} className="inline-flex whitespace-nowrap items-center gap-2 rounded-xl border border-blue-200 bg-blue-50 px-3 py-2 text-sm font-semibold text-blue-800 hover:bg-blue-100">
              <FiFileText /> Factura US
            </button>
            {[
              ['todos', 'Todos'], ['pendientes', 'Por cotejar'], ['almacen', 'En almacén'],
              ['sinFoto', 'Sin foto'], ['conFoto', 'Disponibles'], ['sinMarketplace', 'Sin Marketplace'],
              ['accesorios', 'Accesorios'],
            ].map(([value, label]) => (
              <button key={value} type="button" onClick={() => setFilter(value)} className={`whitespace-nowrap rounded-xl px-3 py-2 text-sm font-medium ${filter === value ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}>
                {label}
              </button>
            ))}
            {filter === 'conFoto' && (
              <button type="button" onClick={downloadPhotoCovers} disabled={downloadingPhotos || downloadablePhotoCoverCount === 0} className="inline-flex whitespace-nowrap items-center gap-2 rounded-xl bg-emerald-600 px-3 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">
                <FiDownload /> {downloadingPhotos ? 'Preparando ZIP...' : `Descargar portadas (${downloadablePhotoCoverCount})`}
              </button>
            )}
            {filter === 'accesorios' && (
              <button type="button" onClick={openSimpleAccessory} className="inline-flex whitespace-nowrap items-center gap-2 rounded-xl bg-indigo-600 px-3 py-2 text-sm font-semibold text-white hover:bg-indigo-700">
                <FiPlus /> Agregar accesorio simple
              </button>
            )}
            {filter === 'accesorios' && sesionFinanciera().esAdmin && (
              <button type="button" onClick={() => setAccessoryCatalogOpen(true)} aria-haspopup="dialog" className="inline-flex whitespace-nowrap items-center gap-2 rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-2 text-sm font-semibold text-indigo-700 hover:bg-indigo-100">
                <FiUploadCloud /> Catálogo de accesorios
              </button>
            )}
          </div>
        </section>

        {(filter === 'accesorios' || accessoryCatalogReady) && sesionFinanciera().esAdmin && <AccessoryCatalogModal open={accessoryCatalogOpen} revision={entries} editorHostRef={accessoryCatalogEditorHost} editorOpen={Boolean(editing)} onClose={() => {
          if (editing) closeEditor();
          else setAccessoryCatalogOpen(false);
        }} onEdit={async (id) => {
          try {
            const entry = entries.find((item) => item.producto.id === id) || await api.get('/inventario/producto/' + id);
            if (entry?.producto) openEditor(entry);
          } catch (err) { setError(err.message || 'No se pudo abrir la ficha.'); }
        }} />}
        {error && <div className="mb-5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}

        {loading ? (
          <div className="py-20 text-center text-sm text-slate-500">Cargando productos disponibles...</div>
        ) : filtered.length === 0 ? (
          fueraDeInventario.length ? null : <div className="rounded-2xl border border-dashed border-slate-300 bg-white py-20 text-center text-sm text-slate-500">No hay productos que coincidan con este filtro.</div>
        ) : (
          <div className={`grid gap-3 sm:gap-4 ${isTablet ? (isLandscape ? 'grid-cols-4' : 'grid-cols-3') : 'grid-cols-1 sm:grid-cols-2'}`}>
            {filtered.map((entry) => {
              const { producto, ficha } = entry;
              const accessoryStock = String(producto.tipo || '').toLowerCase() === 'accesorios';
              const simpleStock = isSimpleAccessory(producto);
              const compatibles = groupCompatibleModels(producto.detalle?.modelosCompatibles);
              const costLots = simpleStock ? [...(producto.__lots || [producto])].sort((a, b) =>
                (Date.parse(a.valor?.fechaCompra || '') || Number(a.id)) - (Date.parse(b.valor?.fechaCompra || '') || Number(b.id))) : [];
              const costLot = costLots.find((lot) => Number(lot.stockActual) > 0) || costLots[0];
              const unitCost = accessoryUnitCost(costLot);
              const fusion = producto.fusionAccesorioId && producto.__lots ? accessoryPurchaseSummary(producto.__lots) : null;
              const disabled = ocupado(producto.id);
              const guardandoCasilla = (key) => ocupado(`${producto.id}:${key}`);
              const garantiaResumen = accessoryStock ? '' : warrantySummary(producto, ficha);
              const fichaCompleta = Boolean(
                ficha?.enAlmacen && ficha?.fotosTomadas && ficha?.marketplaceSubido,
              );
              return (
                <article key={producto.id} style={{ contentVisibility: 'auto', containIntrinsicSize: '420px' }} className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm transition hover:border-slate-300 hover:shadow-md">
                  <div className="relative aspect-[16/8] bg-slate-100 sm:aspect-[16/9]">
                    {ficha?.fotoUrl ? (
                      <button type="button" onClick={() => openPhotoViewer(ficha.fotoUrl, buildNombre(producto))} className="group relative h-full w-full cursor-zoom-in bg-cover bg-center transition duration-200 hover:brightness-95" style={{ backgroundImage: `url(${ficha.fotoUrl})` }} aria-label={`Ampliar foto de ${buildNombre(producto)}`}>
                      </button>
                    ) : (
                      <div className="flex h-full flex-col items-center justify-center gap-2 text-slate-400">
                        <FiImage className="h-8 w-8" /><span className="text-xs">Sin foto de inventario</span>
                      </div>
                    )}
                    <span className="absolute left-3 top-3 rounded-lg bg-slate-950/80 px-2.5 py-1.5 font-mono text-xs font-semibold text-white shadow-sm backdrop-blur">{accessoryStock ? 'ACC' : 'MS'}-{accessoryStock ? (producto.codigoInventario || producto.id) : producto.id}</span>
                  </div>
                  <div className={isTablet && !isLandscape ? 'p-3' : 'p-4'}>
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <h2 className="text-base font-semibold leading-5 text-slate-950">{buildNombre(producto)}</h2>
                        <p className="mt-1 text-xs leading-4 text-slate-500">{buildSpecs(producto) || 'Sin especificaciones'}</p>
                        {producto.__codigos?.length > 1 && (
                          <p className="mt-1 text-xs text-slate-500">{producto.__codigos.filter((code) => code !== producto.codigoInventario).map((code) => `ACC-${code}`).join(' · ')}</p>
                        )}
                        {accessoryStock && entry.accessoryDates?.date && (
                          <p className="mt-1 text-xs text-slate-500">{entry.accessoryDates.label} {entry.accessoryDates.date}</p>
                        )}
                      </div>
                      <Pill tone={accessoryStock ? 'blue' : ficha?.fotosTomadas ? 'green' : ficha?.enAlmacen ? 'blue' : 'amber'}>
                        {accessoryStock ? 'Accesorio' : ficha?.fotosTomadas ? 'Disponible' : ficha?.enAlmacen ? 'En almacén' : 'Por cotejar'}
                      </Pill>
                    </div>

                    <div className="mt-3 flex min-h-7 flex-wrap gap-1.5">
                      {ficha?.color && <Pill>{inventoryColor(ficha.color, entry.reglas)}</Pill>}
                      {ficha?.ciclosBateria != null && fieldVisible(entry.reglas, 'ciclosBateria') && <Pill>{ficha.ciclosBateria} ciclos</Pill>}
                      {ficha?.saludBateria != null && fieldVisible(entry.reglas, 'saludBateria') && <Pill>{ficha.saludBateria}% batería</Pill>}
                      {!accessoryStock && entry.reglas?.completitud && !entry.reglas.completitud.complete && <Pill tone="amber">Falta {entry.reglas.completitud.missing.map((key) => FIELD_LABELS[key] || key).join(', ') || 'modelo'}</Pill>}
                      {(ficha?.accesorios || []).slice(0, 3).map((item) => <Pill key={item}>{item}</Pill>)}
                      {accessoryStock && <Pill>{isMicaAccessory(producto) ? 'Mica'
                        : (!producto.empaqueAccesorio || producto.empaqueAccesorio === 'sin_indicar') && text(producto.estado).toLowerCase() === 'nuevo' ? 'Con caja'
                        : accessoryPackaging[producto.empaqueAccesorio] || 'Empaque sin indicar'}</Pill>}
                      {producto.accesoriosStock?.accesorios?.map((item) => <Pill key={`stock-${item.productoId}`}>{item.nombre}</Pill>)}
                      {accessoryStock && compatibles.slice(0, 3).map(({ label }, index) => <Pill key={label}>{index === 0 ? `Compatible: ${label}` : label}</Pill>)}
                      {accessoryStock && compatibles.length > 3 && <span title={summarizeCompatibleModels(producto.detalle?.modelosCompatibles)}><Pill>+{compatibles.length - 3} más</Pill></span>}
                    </div>

                    <div aria-label="Precios del producto" className={`mt-3 flex items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2.5 whitespace-nowrap ${simpleStock ? 'flex-wrap' : ''}`}>
                      <span className="flex items-center gap-1.5 text-sm text-slate-700">
                        <span className="text-xs font-semibold">{simpleStock ? 'Venta' : 'P'}</span>
                        <strong>{formatSoles(ficha?.primerPrecioSoles) ? `S/ ${formatSoles(ficha.primerPrecioSoles)}` : '—'}</strong>
                      </span>
                      <span className="flex items-center gap-1.5 text-sm text-emerald-800">
                        <span className="text-xs font-semibold">{fusion ? 'Costo promedio' : simpleStock ? 'Costo unitario' : 'PU'}</span>
                        <strong>{fusion ? (fusion.average == null ? 'Pendiente' : formatInventorySoles(fusion.average))
                          : simpleStock ? (unitCost == null ? '—' : formatInventorySoles(unitCost)) : (formatSoles(ficha?.ultimoPrecioSoles) ? `S/ ${formatSoles(ficha.ultimoPrecioSoles)}` : '—')}</strong>
                      </span>
                    </div>
                    {fusion && <p className="mt-2 text-xs text-slate-600">
                      {producto.__lots.length} lotes · Costo total {fusion.total == null ? 'pendiente' : formatInventorySoles(fusion.total)}
                      {fusion.available > 0 && fusion.availableAverage?.toFixed(2) !== fusion.average?.toFixed(2) && (
                        <> · Promedio del stock disponible {fusion.availableAverage == null ? 'pendiente' : formatInventorySoles(fusion.availableAverage)}</>
                      )}
                    </p>}

                    {accessoryStock && <p className="mt-3 text-xs font-medium text-indigo-800">Comprado por: {text(producto.vendedor).toLowerCase() === 'ambos' ? 'Ambos (50/50)' : (producto.vendedor || 'Sin asignar')}</p>}
                    {accessoryStock ? (
                      <div className="mt-3 grid grid-cols-[1fr_1.35fr] gap-2 border-y border-slate-100 py-2">
                        <label aria-busy={guardandoCasilla('enAlmacen')} className={`flex min-h-12 ${disabled ? 'cursor-progress opacity-60' : 'cursor-pointer'} items-center justify-center gap-2 rounded-lg border px-2 text-xs font-semibold transition active:scale-[0.98] ${ficha?.enAlmacen ? 'border-emerald-200 bg-emerald-50 text-emerald-700' : 'border-slate-200 bg-slate-50 text-slate-500'}`}>
                          <input type="checkbox" className="sr-only" checked={Boolean(ficha?.enAlmacen)} disabled={disabled} onChange={() => requestQuickCheck(entry, 'enAlmacen', Boolean(ficha?.enAlmacen))} />
                          <span className="text-base">{guardandoCasilla('enAlmacen') ? <FiRefreshCw className="animate-spin" /> : ficha?.enAlmacen ? <FiCheck /> : <FiArchive />}</span>Almacén
                        </label>
                        <div className="grid min-h-12 grid-cols-[1fr_auto_1fr] items-center rounded-lg border border-indigo-200 bg-indigo-50 px-2 text-center">
                          <div className="flex min-w-0 flex-col items-center justify-center"><strong className="block text-lg leading-5 text-indigo-800">{Number(producto.stockActual || 0)}</strong><span className="text-[10px] font-semibold text-indigo-700">disponibles</span></div>
                          <div className="h-7 w-px bg-indigo-200" />
                          <div className="flex min-w-0 flex-col items-center justify-center"><strong className="block text-sm leading-5 text-slate-700">{Number(producto.stockInicial || 0)}</strong><span className="text-[10px] text-slate-500">compradas</span></div>
                        </div>
                      </div>
                    ) : (
                    <div className={`mt-4 grid grid-cols-3 border-y border-slate-100 ${isTablet && !isLandscape ? 'gap-1 py-2' : 'gap-2 py-3'}`}>
                      {[
                        ['enAlmacen', <FiArchive />, 'Almacén', Boolean(ficha?.enAlmacen)],
                        ['fotosTomadas', <FiCamera />, 'Fotos', Boolean(ficha?.fotosTomadas)],
                        ['marketplaceSubido', <FiShoppingBag />, 'Marketplace', Boolean(ficha?.marketplaceSubido)],
                      ].map(([key, icon, label, checked]) => (
                        <label key={key} aria-busy={guardandoCasilla(key)} className={`flex ${disabled ? 'cursor-progress opacity-60' : 'cursor-pointer'} flex-col items-center justify-center gap-1 rounded-xl border text-center font-semibold transition active:scale-[0.98] ${isTablet && !isLandscape ? 'min-h-14 px-1 py-2 text-[10px]' : 'min-h-16 p-2 text-[11px]'} ${checked ? 'border-emerald-200 bg-emerald-50 text-emerald-700' : 'border-slate-200 bg-slate-50 text-slate-500'}`}>
                          <input type="checkbox" className="sr-only" checked={checked} disabled={disabled} onChange={() => requestQuickCheck(entry, key, checked)} />
                          <span className="text-lg">{guardandoCasilla(key) ? <FiRefreshCw className="animate-spin" /> : checked ? <FiCheck /> : icon}</span>{label}
                        </label>
                      ))}
                    </div>
                    )}

                    <div className="mt-4 grid grid-cols-2 gap-2">
                      {!accessoryStock && (
                        <div className="col-span-2 flex flex-col gap-1 text-xs text-slate-500 sm:flex-row sm:items-center sm:justify-between">
                          <span>Recogido: {lastPickupDate(producto) || 'Sin fecha'}</span>
                          {garantiaResumen && (
                            <span aria-label="Garantía del producto" className={`font-semibold ${garantiaResumen === 'Sin garantía' ? 'text-slate-500' : 'text-indigo-700'}`}>
                              Garantía: {garantiaResumen}
                            </span>
                          )}
                        </div>
                      )}
                      <button type="button" onClick={() => openEditor(entry)} className={`inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 ${!(accessoryStock ? Number(producto.stockActual || 0) > 0 : ficha?.enAlmacen) ? 'col-span-2' : ''}`}>
                        <FiEdit3 /> {accessoryStock ? 'Editar stock' : (fichaCompleta ? 'Editar ficha' : 'Completar ficha')}
                      </button>
                      {(accessoryStock ? Number(producto.stockActual || 0) > 0 : ficha?.enAlmacen) && (
                        <button type="button" onClick={() => openSelling(entry)} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-emerald-600 px-3 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700">
                          <FiDollarSign /> Vender
                        </button>
                      )}
                      {accessoryStock && !producto.fusionAccesorioId && ['con_caja', 'sin_caja'].includes(producto.empaqueAccesorio) && sesionFinanciera().esAdmin && (
                        <button type="button" onClick={() => setFusionando(producto)}
                          className="col-span-2 min-h-10 rounded-xl border border-indigo-200 text-sm font-semibold text-indigo-700 hover:bg-indigo-50">
                          Fusionar con otro lote
                        </button>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
        {!loading && filtered.length === 0 && fueraDeInventario.length > 0 && (
          <section aria-label="Productos vendidos o fuera de inventario" className="mt-5 space-y-2">
            <h3 className="text-sm font-semibold text-slate-700">Vendidos o fuera de inventario ({fueraDeInventario.length})</h3>
            {fueraDeInventario.map(({ producto, ficha, venta }) => (
              <div key={producto.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm">
                <div className="min-w-0">
                  <p className="font-semibold text-slate-900">MS-{producto.codigoInventario || producto.id} · {buildNombre(producto)}</p>
                  <p className="text-xs text-slate-500">{[ficha?.color, ficha?.serial && `SN ${ficha.serial}`, ficha?.imei && `IMEI ${ficha.imei}`, ficha?.imei2 && `IMEI2 ${ficha.imei2}`].filter(Boolean).join(' · ')}</p>
                </div>
                <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${venta ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-600'}`}>
                  {venta ? `Vendido ${String(venta.fechaVenta || '').slice(0, 10)}${venta.vendedor ? ` · ${venta.vendedor}` : ''}` : 'No disponible'}
                </span>
              </div>
            ))}
          </section>
        )}
      </div>

      {fusionando && <FusionAccesorios producto={fusionando} entries={displayEntries} nombre={buildNombre(fusionando)}
        onClose={() => setFusionando(null)} onSaved={() => { setFusionando(null); load({ silent: true, force: true }); }} />}
      {simpleAccessoryOpen && (
        <div className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-950/55 p-3 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label="Agregar accesorio simple" onMouseDown={(event) => { if (event.target === event.currentTarget && !simpleAccessorySaving) setSimpleAccessoryOpen(false); }}>
          <form onSubmit={saveSimpleAccessory} className="max-h-[95vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white shadow-2xl">
            <div className="sticky top-0 z-10 flex items-center justify-between border-b border-slate-200 bg-white px-5 py-4">
              <div><h2 className="text-lg font-semibold text-slate-950">Agregar accesorio simple</h2><p className="text-xs text-slate-500">Se generará automáticamente un código ACC.</p></div>
              <button type="button" disabled={simpleAccessorySaving} onClick={() => setSimpleAccessoryOpen(false)} className="flex h-9 w-9 items-center justify-center rounded-full text-slate-500 hover:bg-slate-100"><FiX /></button>
            </div>
            <div className="grid gap-4 p-5 sm:grid-cols-2">
              <label className="text-sm font-medium text-slate-700 sm:col-span-2">Nombre / título del accesorio *
                <input required value={simpleAccessory.nombre} onChange={(event) => setSimpleAccessory((current) => ({ ...current, nombre: event.target.value }))} className="mt-1 h-11 w-full rounded-xl border border-slate-200 px-3" placeholder="Ej. Funda transparente marca X" />
              </label>
              <label className="text-sm font-medium text-slate-700">Comprado por *
                <select required value={simpleAccessory.comprador} onChange={(event) => setSimpleAccessory((current) => ({ ...current, comprador: event.target.value }))} className="mt-1 h-11 w-full rounded-xl border border-slate-200 bg-white px-3">
                  <option value="">Seleccionar comprador</option><option value="Gonzalo">Gonzalo</option><option value="Renato">Renato</option><option value="ambos">Ambos (50/50)</option>{['Jorge', 'Rodrigo', 'Miguel', 'Carlos', 'Kenny', 'Sebastian', 'Williams'].map((nombre) => <option key={nombre} value={`Gonzalo (${nombre})`}>Gonzalo ({nombre})</option>)}
                </select>
              </label>
              <label className="text-sm font-medium text-slate-700">Precio de compra por unidad *
                <div className="mt-1 flex"><select aria-label="Moneda de compra" value={simpleAccessory.monedaCompra} onChange={(event) => setSimpleAccessory((current) => ({ ...current, monedaCompra: event.target.value }))} className="h-11 rounded-l-xl border border-r-0 border-slate-200 bg-slate-50 px-2 font-semibold"><option value="PEN">S/</option><option value="USD">$</option></select><input aria-label="Precio de compra por unidad" required type="number" min="0" step="any" value={simpleAccessory.precioCompra} onChange={(event) => setSimpleAccessory((current) => updateAccessoryPurchase(current, 'precioCompra', event.target.value, 'cantidad'))} className="h-11 min-w-0 flex-1 rounded-r-xl border border-slate-200 px-3 outline-none focus:border-indigo-400" /></div>
              </label>
              <label className="text-sm font-medium text-slate-700">Cantidad *<input required type="number" min="1" step="1" value={simpleAccessory.cantidad} onChange={(event) => setSimpleAccessory((current) => updateAccessoryPurchase(current, 'cantidad', event.target.value, 'cantidad'))} className="mt-1 h-11 w-full rounded-xl border border-slate-200 px-3 outline-none focus:border-indigo-400" /></label>
              <label className="flex min-h-11 items-center gap-2 rounded-xl border border-slate-200 px-3 text-sm font-semibold text-slate-700 sm:col-span-2">
                <input type="checkbox" checked={Boolean(simpleAccessory.esMica)} onChange={(event) => setSimpleAccessory((current) => ({ ...current, esMica: event.target.checked }))} className="h-5 w-5" />
                Es mica <span className="font-normal text-slate-500">(solo requiere costo, precio y familia compatible)</span>
              </label>
              {!simpleAccessory.esMica && <>
                <label className="text-sm font-medium text-slate-700">Estado *
                  <select aria-label="Estado del accesorio" value={simpleAccessory.estado} onChange={(event) => setSimpleAccessory((current) => ({ ...current, estado: event.target.value }))} className="mt-1 h-11 w-full rounded-xl border border-slate-200 bg-white px-3">
                    {ACCESSORY_STATES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  </select>
                </label>
                <label className="text-sm font-medium text-slate-700">Empaque
                  <select disabled={simpleAccessory.estado === 'nuevo'} value={simpleAccessory.estado === 'nuevo' ? 'con_caja' : simpleAccessory.empaqueAccesorio} onChange={(event) => setSimpleAccessory((current) => ({ ...current, empaqueAccesorio: event.target.value }))} className="mt-1 h-11 w-full rounded-xl border border-slate-200 bg-white px-3 disabled:bg-slate-100">
                    <option value="">Sin indicar</option><option value="con_caja">Con caja</option><option value="sin_caja">Sin caja</option>
                  </select>
                  {simpleAccessory.estado === 'nuevo' && <span className="mt-1 block text-xs font-normal text-slate-500">Los accesorios nuevos siempre vienen con caja.</span>}
                </label>
              </>}
              {simpleAccessory.monedaCompra === 'USD' && <label className="text-sm font-medium text-slate-700">Tipo de cambio de compra<input required type="number" min="0.0001" step="0.000001" value={INVENTARIO_TIPO_CAMBIO} readOnly className="mt-1 h-11 w-full rounded-xl border px-3" /></label>}
              <label className="text-sm font-medium text-slate-700">Costo total del lote ({simpleAccessory.monedaCompra === 'USD' ? 'USD' : 'S/'})<input aria-label="Costo total del lote" required type="number" min="0" step="0.01" value={accessoryPurchaseTotal(simpleAccessory, 'cantidad')} onChange={(event) => setSimpleAccessory((current) => updateAccessoryPurchase(current, 'totalCompra', event.target.value, 'cantidad'))} className="mt-1 h-11 w-full rounded-xl border border-slate-200 px-3" /></label>
              <p className="rounded-xl bg-indigo-50 p-3 text-sm sm:col-span-2">Costo total del lote: {simpleAccessory.monedaCompra === 'USD' ? 'USD' : 'S/'} {(Number(simpleAccessory.precioCompra || 0) * Number(simpleAccessory.cantidad || 0)).toFixed(2)}{simpleAccessory.monedaCompra === 'USD' && <> · Compra en soles: S/ {(Number(simpleAccessory.precioCompra || 0) * Number(simpleAccessory.cantidad || 0) * INVENTARIO_TIPO_CAMBIO).toFixed(2)}</>}</p>
              <div className="rounded-xl border border-slate-200 p-3 sm:col-span-2">
                <label className="flex items-center gap-2 text-sm font-semibold text-slate-700"><input type="checkbox" checked={simpleAccessory.tieneEnvio} onChange={(event) => setSimpleAccessory((current) => ({ ...current, tieneEnvio: event.target.checked, costoEnvio: event.target.checked ? current.costoEnvio : '' }))} /> Hubo costo de envío</label>
                {simpleAccessory.tieneEnvio && <label className="mt-3 block text-sm text-slate-700">Costo de envío (S/)<input required type="number" min="0" step="0.01" value={simpleAccessory.costoEnvio} onChange={(event) => setSimpleAccessory((current) => ({ ...current, costoEnvio: event.target.value }))} className="mt-1 h-11 w-full rounded-xl border border-slate-200 px-3 outline-none focus:border-indigo-400" /></label>}
              </div>
              <label className="text-sm font-medium text-slate-700">Precio de venta {simpleAccessory.esMica ? '*' : '(opcional)'}<div className="relative mt-1"><span className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500">S/</span><input type="number" min="0" step="0.01" required={Boolean(simpleAccessory.esMica)} value={simpleAccessory.precioVenta} onChange={(event) => setSimpleAccessory((current) => ({ ...current, precioVenta: event.target.value }))} className="h-11 w-full rounded-xl border border-slate-200 pl-10 pr-3 outline-none focus:border-indigo-400" placeholder="Se puede completar después" /></div></label>
              <label className="text-sm font-medium text-slate-700">Una foto (opcional)<input type="file" accept="image/*" capture="environment" onChange={chooseSimpleAccessoryPhoto} className="mt-1 block w-full text-xs text-slate-600" />{simpleAccessoryPhoto && <img src={simpleAccessoryPhoto} alt="Vista previa" className="mt-2 h-24 w-full rounded-xl object-cover" />}</label>
              <AccessoryCompatibility nombre={simpleAccessory.nombre} value={simpleAccessory.modelosCompatibles} disabled={simpleAccessorySaving}
                onChange={(modelosCompatibles) => setSimpleAccessory((current) => ({ ...current, modelosCompatibles }))} />
              {simpleAccessoryError && <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700 sm:col-span-2">{simpleAccessoryError}</div>}
            </div>
            <div className="sticky bottom-0 flex justify-end gap-2 border-t border-slate-200 bg-white px-5 py-4"><button type="button" disabled={simpleAccessorySaving} onClick={() => setSimpleAccessoryOpen(false)} className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-700">Cancelar</button><button type="submit" disabled={simpleAccessorySaving} className="rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-60">{simpleAccessorySaving ? 'Guardando...' : 'Agregar accesorio'}</button></div>
          </form>
        </div>
      )}

      {editing && renderInventoryEditor(
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/55 p-0 backdrop-blur-sm sm:p-4 lg:p-6" role="dialog" aria-modal="true" aria-label="Completar ficha de inventario" onMouseDown={(event) => { if (event.target === event.currentTarget) closeEditor(); }}>
          <form ref={editorFormElement} onSubmit={save} className="h-[100dvh] w-full max-w-5xl overflow-y-auto bg-white shadow-2xl sm:h-auto sm:max-h-[96vh] sm:rounded-2xl">
            <div className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-slate-200 bg-white/95 px-4 py-3 backdrop-blur sm:px-5 sm:py-4">
              <div>
                <div className="text-xs font-medium text-slate-500">{String(editing.producto.tipo || '').toLowerCase() === 'accesorios' ? 'ACC' : 'MS'}-{String(editing.producto.tipo || '').toLowerCase() === 'accesorios' ? (editing.producto.codigoInventario || editing.producto.id) : editing.producto.id}</div>
                <h2 className="line-clamp-2 text-base font-semibold text-slate-950 sm:text-lg">{buildNombre(editing.producto)}</h2>
              </div>
              <button type="button" disabled={saving} onClick={closeEditor} aria-label="Cerrar ficha" className="flex h-10 w-10 items-center justify-center rounded-full text-slate-500 hover:bg-slate-100"><FiX /></button>
            </div>

            <div className="grid gap-5 p-4 sm:p-5 lg:grid-cols-[0.9fr_1.4fr] lg:gap-6">
              {accessoryEditing && (
                <div className="rounded-2xl border border-indigo-200 bg-indigo-50 p-5 lg:col-span-2">
                  <h3 className="text-base font-semibold text-slate-950">Stock del accesorio</h3>
                  {editing.producto.fusionAccesorioId && sesionFinanciera().esAdmin && (
                    <button type="button" disabled={saving} onClick={desfusionarLotes}
                      className="mt-2 rounded-lg border border-indigo-200 bg-white px-3 py-2 text-sm font-semibold text-indigo-800 hover:bg-indigo-100 disabled:opacity-50">
                      Desfusionar lotes
                    </button>
                  )}
                  {sesionFinanciera().esAdmin && <AccessoryInformativeRate key={editing.producto.id} producto={editing.producto} onSaved={(rate) => {
                    setEditing((current) => current?.producto?.id === editing.producto.id ? { ...current, producto: { ...current.producto, valor: { ...current.producto.valor, tipoCambioCompra: rate } } } : current);
                    load({ silent: true });
                  }} />}
                  <label className="block text-sm font-medium">Lote que se edita
                    <select aria-label="Lote que se edita" value={editing.producto.id} onChange={(event) => {
                      const selected = entries.find((item) => item.producto.id === Number(event.target.value));
                      if (selected) {
                        const initialForm = toForm(selected);
                        savedEditorForm.current = initialForm;
                        setEditing({ ...selected, lotOptions: editing.lotOptions });
                        setForm(initialForm);
                      }
                    }} className="mt-1 w-full rounded-xl border p-3">
                      {(editing.lotOptions || [editing.producto]).map((lot) => <option key={lot.id} value={lot.id}>Lote {lot.id} · {lot.stockInicial} compradas · {lot.stockActual} disponibles</option>)}
                    </select>
                  </label>
                  <label className="block text-sm font-medium text-slate-700">Comprado por
                    <select disabled={!!editing.producto.fusionAccesorioId} value={form.compradorAccesorio} onChange={(event) => setForm((current) => ({ ...current, compradorAccesorio: event.target.value }))} className="mt-1 h-11 w-full rounded-xl border border-slate-200 bg-white px-3">
                      <option value="">Sin asignar</option><option value="Gonzalo">Gonzalo</option><option value="Renato">Renato</option><option value="ambos">Ambos (50/50)</option>{['Jorge', 'Rodrigo', 'Miguel', 'Carlos', 'Kenny', 'Sebastian', 'Williams'].map((nombre) => <option key={nombre} value={`Gonzalo (${nombre})`}>Gonzalo ({nombre})</option>)}
                    </select>
                  </label>
                  <label className="mt-3 flex min-h-11 items-center gap-2 text-sm font-semibold text-slate-700">
                    <input type="checkbox" disabled={!!editing.producto.fusionAccesorioId} checked={Boolean(form.esMica)} onChange={(event) => setForm((current) => ({ ...current, esMica: event.target.checked }))} className="h-5 w-5" />
                    Es mica
                  </label>
                  {!form.esMica && <div className="grid gap-3 sm:grid-cols-2">
                    <label className="block text-sm font-medium text-slate-700">Estado
                      <select aria-label="Estado del accesorio" disabled={!!editing.producto.fusionAccesorioId} value={form.estadoAccesorio || 'nuevo'} onChange={(event) => setForm((current) => ({ ...current, estadoAccesorio: event.target.value }))} className="mt-1 h-11 w-full rounded-xl border border-slate-200 bg-white px-3">
                        {ACCESSORY_STATES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                        {!ACCESSORY_STATES.some(([value]) => value === form.estadoAccesorio) && form.estadoAccesorio && <option value={form.estadoAccesorio}>{form.estadoAccesorio}</option>}
                      </select>
                    </label>
                    <label className="block text-sm font-medium text-slate-700">Empaque
                      <select disabled={!!editing.producto.fusionAccesorioId || form.estadoAccesorio === 'nuevo'} value={form.estadoAccesorio === 'nuevo' ? 'con_caja' : (form.empaqueAccesorio || 'sin_indicar')} onChange={(event) => setForm((current) => ({ ...current, empaqueAccesorio: event.target.value }))} className="mt-1 h-11 w-full rounded-xl border border-slate-200 bg-white px-3 disabled:bg-slate-100">
                        {Object.entries(accessoryPackaging).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                      </select>
                    </label>
                  </div>}
                  <div className="mt-4 grid gap-3 sm:grid-cols-2">
                    <label className="flex min-h-14 items-center justify-between rounded-xl bg-white px-4 text-sm font-medium text-slate-700 ring-1 ring-slate-200">En almacén<input type="checkbox" checked={Boolean(form.enAlmacen)} onChange={(event) => setForm((current) => ({ ...current, enAlmacen: event.target.checked }))} className="h-7 w-7" /></label>
                    <label className="text-sm font-medium text-slate-700">Cantidad comprada<input type="number" min={Math.max(1, accessoryUnitsSold)} step="1" value={form.cantidadStock}  onChange={(event) => setForm((current) => isSimpleAccessory(editing.producto) ? updateAccessoryPurchase(current, 'cantidadStock', event.target.value, 'cantidadStock') : ({ ...current, cantidadStock: event.target.value }))} className="mt-1 h-11 w-full rounded-xl border border-slate-200 bg-white px-3 disabled:cursor-not-allowed disabled:bg-slate-100" /></label>
                    <label className="text-sm font-medium text-slate-700 sm:col-span-2">Nombre del accesorio<input disabled={!!editing.producto.fusionAccesorioId} value={form.nombreAccesorio} onChange={(event) => setForm((current) => ({ ...current, nombreAccesorio: event.target.value }))} className="mt-1 h-11 w-full rounded-xl border border-slate-200 bg-white px-3" /></label>
                    <div className="text-sm font-medium text-slate-700"><label htmlFor="accessory-unit-cost">Costo por unidad</label><div className="mt-1 flex"><select aria-label="Moneda de compra" value={form.monedaCompra} onChange={(event) => setForm((current) => ({ ...current, monedaCompra: event.target.value }))} className="h-11 rounded-l-xl border border-r-0 border-slate-200 bg-slate-50 px-2 font-semibold"><option value="PEN">S/</option><option value="USD">$</option></select><input id="accessory-unit-cost" type="number" min="0" step="any" value={form.precioCompra} onChange={(event) => setForm((current) => isSimpleAccessory(editing.producto) ? updateAccessoryPurchase(current, 'precioCompra', event.target.value, 'cantidadStock') : ({ ...current, precioCompra: event.target.value }))} className="h-11 min-w-0 flex-1 rounded-r-xl border border-slate-200 bg-white px-3" /></div></div>
                    <label className="text-sm font-medium text-slate-700">Costo total del lote<input aria-label="Costo total del lote" type={isSimpleAccessory(editing.producto) ? 'number' : 'text'} min="0" step="0.01" readOnly={!isSimpleAccessory(editing.producto)} value={accessoryPurchaseTotal(form, 'cantidadStock')} onChange={(event) => setForm((current) => updateAccessoryPurchase(current, 'totalCompra', event.target.value, 'cantidadStock'))} className="mt-1 h-11 w-full rounded-xl border bg-slate-50 px-3" /></label>
                    <label className="text-sm font-medium text-slate-700">Costo de envío (S/)<input type="number" min="0" step="0.01" value={form.costoEnvioAccesorio} onChange={(event) => setForm((current) => ({ ...current, costoEnvioAccesorio: event.target.value }))} className="mt-1 h-11 w-full rounded-xl border border-slate-200 bg-white px-3" placeholder="0 si no tuvo" /></label>
                    <label className="text-sm font-medium text-slate-700">Precio de venta (S/)<input type="number" min="0" step="0.01" value={form.primerPrecioSoles} onChange={(event) => setForm((current) => ({ ...current, primerPrecioSoles: event.target.value }))} className="mt-1 h-11 w-full rounded-xl border border-slate-200 bg-white px-3" placeholder="Puede quedar vacío" /></label>
                    {!isSimpleAccessory(editing.producto) && <label className="text-sm font-medium text-slate-700">Precio mínimo (S/)<input type="number" min="0" step="0.01" value={form.ultimoPrecioSoles} onChange={(event) => setForm((current) => ({ ...current, ultimoPrecioSoles: event.target.value }))} className="mt-1 h-11 w-full rounded-xl border border-slate-200 bg-white px-3" placeholder="Puede quedar vacío" /></label>}
                    <AccessoryCompatibility key={editing.producto.id} nombre={form.nombreAccesorio} value={form.modelosCompatibles} disabled={saving}
                      onChange={(modelosCompatibles) => setForm((current) => ({ ...current, modelosCompatibles }))} />
                  </div>
                  <div className="mt-3 text-sm font-medium text-indigo-800">Disponibles después de guardar: {accessoryProjectedStock}</div>
                  {editing.producto.__inventoryGroup && <div className="mt-1 text-xs text-slate-600">Stock agrupado de {editing.producto.__lotIds?.length || 1} compras. La cantidad se actualiza automáticamente con nuevas compras y ventas.</div>}
                  {accessoryUnitsSold > 0 && <div className="mt-1 text-xs text-slate-600">Hay {accessoryUnitsSold} unidades vendidas o reservadas. La compra debe cubrirlas.</div>}
                  <button type="button" aria-expanded={accessoryHistoryOpen} onClick={() => setAccessoryHistoryOpen((open) => !open)}
                    className="mt-3 inline-flex min-h-10 items-center gap-2 rounded-lg border border-indigo-200 px-3 text-sm font-semibold text-indigo-800 hover:bg-indigo-50">
                    <FiFileText aria-hidden="true" /> {accessoryHistoryOpen ? 'Ocultar historial de ventas' : 'Ver historial de ventas'}
                  </button>
                  {accessoryHistoryOpen && <div className="mt-3"><HistorialVentasAccesorio producto={editing.producto} /></div>}
                  <div className="mt-4 flex flex-col gap-3 rounded-xl border border-indigo-100 bg-white p-3 sm:flex-row sm:items-center">
                    {photoPreview ? (
                      <button type="button" onClick={() => openPhotoViewer(photoPreview, buildNombre(editing.producto))} className="h-20 w-28 shrink-0 overflow-hidden rounded-lg bg-slate-100">
                        <img src={photoPreview} alt="Foto principal del accesorio" className="h-full w-full object-cover" />
                      </button>
                    ) : (
                      <div className="flex h-20 w-28 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-400"><FiImage className="h-6 w-6" /></div>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-semibold text-slate-900">Foto principal del stock</div>
                      <p className="mt-0.5 text-xs text-slate-500">Una sola foto representa todas las unidades.</p>
                      <div className="mt-2 flex flex-wrap gap-2">
                        <label className="cursor-pointer rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800">{photoPreview ? 'Cambiar foto' : 'Subir foto'}<input type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif" onChange={choosePhoto} className="sr-only" /></label>
                        {photoPreview && <button type="button" disabled={saving} onClick={removePhoto} className="rounded-lg border border-red-200 px-3 py-2 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:cursor-progress disabled:opacity-50">Quitar foto</button>}
                      </div>
                    </div>
                  </div>
                </div>
              )}
              <div className={`${accessoryEditing ? 'hidden' : ''} self-start lg:sticky lg:top-20`}>
                <div
                  className={`rounded-2xl border-2 border-dashed p-4 transition ${dragActive ? 'border-blue-500 bg-blue-50' : 'border-slate-300 bg-slate-50'}`}
                  onDragEnter={(event) => { event.preventDefault(); setDragActive(true); }}
                  onDragOver={(event) => { event.preventDefault(); setDragActive(true); }}
                  onDragLeave={(event) => { event.preventDefault(); setDragActive(false); }}
                  onDrop={dropPhoto}
                >
                  <div className="flex items-start gap-3">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-white text-slate-500 ring-1 ring-slate-200"><FiCamera /></div>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-semibold text-slate-900">Foto del producto</div>
                      <div className="mt-0.5 text-xs text-slate-500">{photoData ? 'Nueva foto seleccionada; se subirá al guardar.' : editing?.ficha?.fotoUrl ? 'Hay una foto guardada.' : 'Todavía no hay una foto guardada.'}</div>
                    </div>
                  </div>
                  <label className="mt-4 flex cursor-pointer flex-col items-center justify-center rounded-xl border border-slate-200 bg-white px-4 py-5 text-center hover:bg-slate-50">
                    <FiUploadCloud className="h-7 w-7 text-slate-500" />
                    <span className="mt-2 text-sm font-semibold text-slate-800">Arrastra la foto aquí</span>
                    <span className="mt-1 text-xs text-slate-500">o pulsa para seleccionarla</span>
                    <input type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif" onChange={choosePhoto} className="sr-only" />
                  </label>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg bg-slate-900 px-3 py-2 text-xs font-medium text-white hover:bg-slate-800">
                      <FiCamera /> {photoPreview ? 'Cambiar foto' : 'Seleccionar foto'}
                      <input type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif" onChange={choosePhoto} className="sr-only" />
                    </label>
                    {photoPreview && <button type="button" onClick={() => openPhotoViewer(photoPreview, buildNombre(editing.producto))} className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100"><FiImage /> Ver foto</button>}
                    {photoPreview && <button type="button" disabled={saving} onClick={removePhoto} className="inline-flex items-center gap-2 rounded-lg border border-red-200 bg-white px-3 py-2 text-xs font-medium text-red-600 hover:bg-red-50 disabled:cursor-progress disabled:opacity-50"><FiTrash2 /> Eliminar</button>}
                  </div>
                </div>
                <div className="hidden overflow-hidden rounded-2xl border border-slate-200 bg-slate-100">
                  <div className="aspect-square">
                    {false ? <img src={photoPreview} alt="Vista previa" className="h-full w-full object-cover" /> : <div className="flex h-full flex-col items-center justify-center gap-3 text-slate-400"><FiCamera className="h-10 w-10" /><span className="text-sm">Agrega la foto de cotejo</span></div>}
                  </div>
                  <div className="flex gap-2 border-t border-slate-200 bg-white p-3">
                    <label className="flex flex-1 cursor-pointer items-center justify-center gap-2 rounded-xl bg-slate-900 px-3 py-2.5 text-sm font-medium text-white hover:bg-slate-800">
                      <FiCamera /> {photoPreview ? 'Cambiar foto' : 'Subir foto'}
                      <input type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif" onChange={choosePhoto} className="sr-only" />
                    </label>
                    {photoPreview && <button type="button" disabled={saving} onClick={removePhoto} className="flex h-11 w-11 items-center justify-center rounded-xl border border-red-200 text-red-600 hover:bg-red-50 disabled:cursor-progress disabled:opacity-50" title="Eliminar foto"><FiTrash2 /></button>}
                  </div>
                </div>
                <p className="mt-2 text-xs text-slate-500">JPG, PNG, WEBP o HEIC. Máximo 8 MB. Se almacena en Cloudinary.</p>

                <div className="mt-5 space-y-2 rounded-2xl border border-slate-200 p-4">
                  {[
                    ['enAlmacen', 'Confirmado físicamente en almacén'],
                    ['fotosTomadas', 'Sesión de fotos terminada'],
                    ['marketplaceSubido', 'Publicado en Marketplace'],
                  ].map(([key, label]) => (
                    <label key={key} className="flex min-h-14 cursor-pointer items-center justify-between gap-3 rounded-xl bg-slate-50 px-4 py-3 text-sm font-medium text-slate-700">
                      {label}<input type="checkbox" checked={Boolean(form[key])} onChange={(event) => requestFormCheck(key, event.target.checked)} className="h-7 w-7 shrink-0 rounded border-slate-300 text-slate-900 focus:ring-2 focus:ring-slate-500" />
                    </label>
                  ))}
                </div>

                <div className="mt-4 rounded-2xl border border-slate-200 bg-white p-4">
                  <div className="text-sm font-semibold text-slate-950">Identificar SN / IMEI por foto</div>
                  <p className="mt-1 text-xs text-slate-500">Usa una imagen independiente y temporal. No se guarda ni se sube a Cloudinary.</p>
                  <label
                    className={`mt-3 flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-4 py-5 text-center transition ${scanDragActive ? 'border-violet-500 bg-violet-50' : 'border-slate-300 bg-slate-50 hover:bg-slate-100'}`}
                    onDragEnter={(event) => { event.preventDefault(); setScanDragActive(true); }}
                    onDragOver={(event) => { event.preventDefault(); setScanDragActive(true); }}
                    onDragLeave={(event) => { event.preventDefault(); setScanDragActive(false); }}
                    onDrop={dropScanImage}
                  >
                    <FiSearch className="h-6 w-6 text-violet-600" />
                    <span className="mt-2 text-sm font-semibold text-slate-800">{scanImageData ? 'Reemplazar imagen del escáner' : 'Arrastra la imagen del SN/IMEI'}</span>
                    <span className="mt-1 max-w-xs truncate text-xs text-slate-500">{scanImageName || 'o pulsa para seleccionar una imagen temporal'}</span>
                    <input aria-label="Imagen temporal para escanear" type="file" accept="image/*" onChange={(event) => {
                      handleScanFile(event.target.files?.[0]);
                      event.target.value = '';
                    }} className="sr-only" />
                  </label>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button type="button" onClick={() => scanIdentifiers()} disabled={!scanImageData || ocrLoading} className="inline-flex items-center gap-2 rounded-lg bg-blue-700 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-50">
                      <FiSearch /> {ocrLoading ? 'Analizando...' : 'Volver a detectar SN / IMEI'}
                    </button>
                    {scanImageData && <button type="button" onClick={() => setReviewOpen((current) => !current)} className="inline-flex items-center gap-2 rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"><FiZoomIn /> {reviewOpen ? 'Ocultar lupa' : 'Revisar con lupa'}</button>}
                    {scanImageData && <button type="button" onClick={clearScanImage} className="inline-flex items-center gap-2 rounded-lg border border-red-200 px-3 py-2 text-xs font-semibold text-red-700 hover:bg-red-50"><FiTrash2 /> Quitar imagen temporal</button>}
                  </div>

                  {ocrError && <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">{ocrError}</div>}

                  {ocrNotice && <div className="mt-3 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-800">{ocrNotice}</div>}
                  <OcrCandidateReview
                    parsed={ocrCandidates}
                    values={form}
                    reglas={editing?.reglas}
                    onAssign={(field, value) => setForm((current) => ({ ...current, [field]: value }))}
                  />

                  {reviewOpen && scanImageData && (
                    <div className="mt-3 overflow-hidden rounded-xl border border-slate-300 bg-slate-950">
                      <div className="flex items-center justify-between gap-2 border-b border-white/10 bg-slate-900 px-2 py-2 text-white">
                        <span className="text-xs font-medium">Lupa · {Math.round(photoZoom * 100)}%</span>
                        <div className="flex gap-1">
                          <button type="button" aria-label="Alejar foto" onClick={() => setPhotoZoom((value) => Math.max(1, Number((value - 0.5).toFixed(1))))} disabled={photoZoom <= 1} className="flex h-8 w-8 items-center justify-center rounded bg-white/10 hover:bg-white/20 disabled:opacity-30"><FiZoomOut /></button>
                          <button type="button" onClick={() => setPhotoZoom(1)} className="rounded bg-white/10 px-2 text-[11px] font-semibold hover:bg-white/20">100%</button>
                          <button type="button" aria-label="Ampliar foto" onClick={() => setPhotoZoom((value) => Math.min(5, Number((value + 0.5).toFixed(1))))} disabled={photoZoom >= 5} className="flex h-8 w-8 items-center justify-center rounded bg-white/10 hover:bg-white/20 disabled:opacity-30"><FiZoomIn /></button>
                        </div>
                      </div>
                      <div className="max-h-[26rem] overflow-auto">
                        <OcrCropSelector
                          key={scanImageData.length + scanImageName}
                          src={scanImageData}
                          alt="Revisión ampliada para SN e IMEI"
                          imgClassName="block h-auto w-full"
                          style={{ width: `${photoZoom * 100}%`, maxWidth: 'none' }}
                          disabled={ocrLoading}
                          onCrop={(crop) => scanIdentifiers({ crop })}
                        />
                      </div>
                    </div>
                  )}
                </div>
              </div>

              <div className={`${accessoryEditing ? 'hidden' : ''} space-y-5`}>
                <section>
                  <h3 className="mb-3 text-sm font-semibold text-slate-950">Identificación y condición</h3>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <IdentificacionFields reglas={editing.reglas} ficha={editing.ficha} form={form} setForm={setForm} productoNuevo={isNewProduct(editing.producto)} />
                    <div className="text-xs font-medium text-slate-600">
                      <label htmlFor="inventario-primer-precio">Precio (S/)</label>
                      <div className="relative mt-1.5">
                        <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm font-semibold text-slate-500">S/</span>
                        <input id="inventario-primer-precio" type="number" min="0" step="0.01" inputMode="decimal" value={form.primerPrecioSoles} onChange={(e) => setForm({ ...form, primerPrecioSoles: e.target.value })} placeholder="Ingresar precio" className="h-11 w-full rounded-xl border border-slate-200 pl-10 pr-3 text-sm font-semibold outline-none focus:border-slate-400" />
                      </div>
                    </div>
                    <div className="text-xs font-medium text-slate-600">
                      <label htmlFor="inventario-ultimo-precio">Último precio (S/)</label>
                      <div className="relative mt-1.5">
                        <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm font-semibold text-slate-500">S/</span>
                        <input id="inventario-ultimo-precio" type="number" min="0" step="0.01" inputMode="decimal" value={form.ultimoPrecioSoles} onChange={(e) => setForm({ ...form, ultimoPrecioSoles: e.target.value })} placeholder="Precio mínimo final" className="h-11 w-full rounded-xl border border-slate-200 pl-10 pr-3 text-sm font-semibold outline-none focus:border-slate-400" />
                      </div>
                    </div>
                    {!isNewProduct(editing.producto) && (
                      <label className="flex min-h-14 cursor-pointer items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm font-medium text-slate-700 sm:col-span-2">
                        ¿Tiene garantía?
                        <input type="checkbox" checked={Boolean(form.tieneGarantia)} onChange={(event) => setForm((current) => ({ ...current, tieneGarantia: event.target.checked, tipoGarantia: event.target.checked ? current.tipoGarantia : '', garantiaHasta: event.target.checked ? current.garantiaHasta : '' }))} className="h-7 w-7 shrink-0 rounded border-slate-300 text-slate-900 focus:ring-2 focus:ring-slate-500" />
                      </label>
                    )}
                    {!isNewProduct(editing.producto) && form.tieneGarantia && (
                      <label className="text-xs font-medium text-slate-600">
                        Tipo de garantía
                        <select value={form.tipoGarantia} onChange={(event) => setForm((current) => ({ ...current, tipoGarantia: event.target.value, garantiaHasta: event.target.value === 'limitada' ? current.garantiaHasta : '' }))} className="mt-1.5 h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm outline-none focus:border-slate-400">
                          <option value="">Seleccionar</option>
                          <option value="limitada">Garantía limitada</option>
                          <option value="applecare">AppleCare</option>
                        </select>
                      </label>
                    )}
                    {!isNewProduct(editing.producto) && form.tieneGarantia && form.tipoGarantia && (
                      <label className="text-xs font-medium text-slate-600">
                        Garantía hasta {form.tipoGarantia === 'applecare' ? '(opcional)' : ''}
                        <input required={form.tipoGarantia === 'limitada'} type="date" value={form.garantiaHasta} onChange={(e) => setForm({ ...form, garantiaHasta: e.target.value })} className="mt-1.5 h-11 w-full rounded-xl border border-slate-200 px-3 text-sm outline-none focus:border-slate-400" />
                      </label>
                    )}
                    {!isNewProduct(editing.producto) && form.tieneGarantia && form.tipoGarantia === 'applecare' && (
                      <div className="flex items-center rounded-xl border border-blue-100 bg-blue-50 px-3 py-3 text-xs text-blue-800">La fecha de AppleCare es opcional.</div>
                    )}
                  </div>
                </section>

                <section>
                  <h3 className="mb-1 text-sm font-semibold text-slate-950">Accesorios incluidos</h3>
                  <p className="mb-3 text-xs text-slate-500">Marca exactamente lo que acompaña a este producto.</p>
                  <IncludedAccessories type={editing.producto.tipo} model={editing.producto.detalle?.modelo} state={editing.producto.estado} value={form.accesorios} onChange={(accesorios) => setForm((current) => ({ ...current, accesorios }))} />
                  <AccesoriosStockInventario key={editing.producto.id} stock={editing.producto.accesoriosStock}
                    entries={entries} buildNombre={buildNombre} onChange={guardarAccesoriosStock} saving={saving} />
                </section>

                <label className="block text-xs font-medium text-slate-600">Observaciones<textarea value={form.observaciones} onChange={(e) => setForm({ ...form, observaciones: e.target.value })} rows="4" placeholder="Golpes, rayones, pruebas realizadas, piezas faltantes u otros datos..." className="mt-1.5 w-full resize-y rounded-xl border border-slate-200 p-3 text-sm outline-none focus:border-slate-400" /></label>


              </div>
            </div>

            <div className="sticky bottom-0 grid grid-cols-2 gap-2 border-t border-slate-200 bg-white/95 px-4 py-3 backdrop-blur sm:flex sm:flex-wrap sm:justify-end sm:px-5 sm:py-4">
              {notice && <div role="alert" className="col-span-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800 sm:basis-full">{notice}</div>}
              <button type="button" onClick={copyProductData} className="col-span-2 inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-blue-200 bg-blue-50 px-4 py-2.5 text-sm font-semibold text-blue-700 hover:bg-blue-100 sm:col-span-1">
                {copied ? <><FiCheck /> Copiado</> : <><FiCopy /> Copiar datos</>}
              </button>
              <button type="button" disabled={saving} onClick={closeEditor} className="min-h-11 rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50">Cerrar</button>
              <button type="submit" disabled={saving} className="inline-flex min-h-11 min-w-36 items-center justify-center gap-2 rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-60">{saving ? <><FiRefreshCw className="animate-spin" /> Guardando...</> : <><FiCheck /> Guardar ficha</>}</button>
            </div>
          </form>
        </div>
      )}
      {facuOpen && (
        <Suspense fallback={null}>
          <ModalFacu onClose={() => setFacuOpen(false)} inventoryEntries={entries} inventoryMode />
        </Suspense>
      )}
      {selling && (
        <div className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-950/55 p-3 backdrop-blur-sm sm:p-4" role="dialog" aria-modal="true" aria-label="Opciones para vender" onMouseDown={(event) => { if (event.target === event.currentTarget) setSelling(null); }}>
          <div className={`relative flex max-h-[92dvh] w-full overflow-hidden rounded-2xl bg-white shadow-2xl transition-[max-width,border-radius] duration-300 sm:max-h-[94dvh] ${selling.step === 'choice' ? 'max-w-md' : 'sm:max-w-5xl'}`}>
            <button type="button" onClick={() => setSelling(null)} className="absolute right-3 top-3 z-30 flex h-10 w-10 items-center justify-center rounded-full bg-white/90 text-slate-500 shadow-sm ring-1 ring-slate-200 hover:bg-slate-100" aria-label="Cerrar opciones de venta"><FiX /></button>

            <aside className={`${selling.step === 'choice' ? 'flex sm:w-full sm:border-r-0' : 'hidden sm:flex sm:w-80 sm:border-r'} max-h-[92dvh] w-full shrink-0 flex-col overflow-y-auto border-slate-200 bg-white p-5 transition-all duration-300 sm:p-6`}>
              <div className="pr-10">
                <div className="text-xs font-medium text-slate-500">{String(selling.entry.producto.tipo || '').toLowerCase() === 'accesorios' ? 'ACC' : 'MS'}-{String(selling.entry.producto.tipo || '').toLowerCase() === 'accesorios' ? (selling.entry.producto.codigoInventario || selling.entry.producto.id) : selling.entry.producto.id}</div>
                <h2 className="mt-1 text-xl font-semibold text-slate-950">Vender {buildNombre(selling.entry.producto)}</h2>
                <p className="mt-2 text-sm text-slate-600">Elige una opción. En escritorio puedes cambiarla desde este panel.</p>
              </div>
              <div className="mt-6 grid gap-3">
                <button type="button" onClick={() => setSelling((current) => ({ ...current, step: 'calculator' }))} className={`flex min-h-16 items-center gap-3 rounded-xl border px-4 text-left transition ${selling.step === 'calculator' ? 'border-indigo-600 bg-indigo-600 text-white shadow-md' : 'border-indigo-200 bg-indigo-50 text-indigo-800 hover:bg-indigo-100'}`}>
                  <FiHash className="h-5 w-5 shrink-0" /><span><strong className="block">Calculadora</strong><span className={`text-xs ${selling.step === 'calculator' ? 'text-indigo-50' : ''}`}>Revisar precio sugerido, ganancia y margen.</span></span>
                </button>
                <button type="button" onClick={openClientSaleMessage} className={`flex min-h-16 items-center gap-3 rounded-xl border px-4 text-left transition ${selling.step === 'client' ? 'border-blue-500 bg-blue-600 text-white shadow-md' : 'border-blue-200 bg-blue-50 text-blue-800 hover:bg-blue-100'}`}>
                  <FiUser className="h-5 w-5 shrink-0" /><span><strong className="block">Poner cliente</strong><span className={`text-xs ${selling.step === 'client' ? 'text-blue-50' : ''}`}>Ingresar número, lugar y precio para copiar el mensaje.</span></span>
                </button>
                <button type="button" onClick={() => setSelling((current) => ({ ...current, step: 'sale' }))} className={`flex min-h-16 items-center gap-3 rounded-xl border px-4 text-left transition ${selling.step === 'sale' ? 'border-emerald-600 bg-emerald-600 text-white shadow-md' : 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'}`}>
                  <FiDollarSign className="h-5 w-5 shrink-0" /><span><strong className="block">Realizar venta</strong><span className={`text-xs ${selling.step === 'sale' ? 'text-emerald-50' : ''}`}>{selling.entry.producto.tipo === 'accesorios' ? 'Registrar fecha, comprador y precio vendido.' : 'Registrar fecha, tipo de cambio y precio vendido.'}</span></span>
                </button>
              </div>
              <button type="button" onClick={() => setSelling(null)} className="mt-4 min-h-11 w-full rounded-xl border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50 sm:hidden">
                Cancelar
              </button>
            </aside>

            {selling.step !== 'choice' && (
              <section key={selling.step} className="inventory-sale-panel-enter flex max-h-[92dvh] min-w-0 flex-1 flex-col bg-white sm:max-h-[94dvh]">
                <div className="flex min-h-14 items-center justify-between gap-2 border-b border-slate-200 px-2 pr-14 sm:hidden">
                  <button type="button" onClick={() => setSelling((current) => ({ ...current, step: 'choice' }))} className="inline-flex min-h-10 items-center gap-2 rounded-xl px-3 text-sm font-semibold text-slate-700 hover:bg-slate-100">
                    <FiArrowLeft /> Volver a elegir
                  </button>
                  <button type="button" onClick={() => setSelling(null)} className="min-h-10 rounded-xl px-3 text-sm font-semibold text-red-600 hover:bg-red-50">
                    Cerrar
                  </button>
                </div>
                <div className="min-h-0 flex-1 overflow-y-auto">
                  <Suspense fallback={<div className="p-8 text-sm text-slate-500">Cargando...</div>}>
                    {selling.step === 'calculator' && (
                      <ModalCalculadora
                        embedded
                        producto={selling.entry.producto}
                        onClose={() => setSelling(null)}
                      />
                    )}
                    {selling.step === 'client' && (
                      <ModalVentaMensaje
                        embedded
                        onClose={() => setSelling(null)}
                        productos={[{
                          id: selling.entry.producto.id,
                          label: buildNombre(selling.entry.producto),
                        }]}
                        initialProductoId={selling.entry.producto.id}
                        initialPrecio={selling.entry.ficha?.primerPrecioSoles ?? ''}
                      />
                    )}
                    {selling.step === 'sale' && (
                      <ModalVenta
                        embedded
                        producto={selling.entry.producto}
                        precioPublicado={selling.entry.ficha?.primerPrecioSoles}
                        precioMinimo={selling.entry.ficha?.ultimoPrecioSoles}
                        venta={null}
                        presetVendedor={selling.entry.producto?.vendedor || ''}
                        allowVendedorOnCreate
                        onClose={() => setSelling(null)}
                        onSaved={handleInventoryVentaSaved}
                        onSubmitted={handleInventoryVentaSubmitted}
                        onSettled={({ operacionKey } = {}) => pendingInventorySales.delete(operacionKey)}
                        onFailed={({ operacionKey } = {}) => { pendingInventorySales.delete(operacionKey); load({ silent: true, force: true }); }}
                      />
                    )}
                  </Suspense>
                </div>
              </section>
            )}
          </div>
        </div>
      )}
      {viewingPhoto && (
        <div className="fixed inset-0 z-[100] h-[100dvh] overflow-auto overscroll-contain bg-transparent backdrop-blur-[2px]" role="dialog" aria-modal="true" onMouseDown={(event) => { if (event.target === event.currentTarget) closePhotoViewer(); }}>
          <button type="button" onClick={closePhotoViewer} className="fixed right-3 top-3 z-10 flex h-12 w-12 items-center justify-center rounded-full bg-white/75 text-2xl text-slate-900 shadow-lg ring-1 ring-black/10 backdrop-blur-md hover:bg-white sm:right-5 sm:top-5" aria-label="Cerrar foto"><FiX /></button>
          <div className="flex min-h-full min-w-full items-center justify-center p-3 sm:p-6">
            <button
              type="button"
              aria-label={viewerZoom > 1 ? 'Reducir foto' : 'Ampliar foto'}
              onClick={() => setViewerZoom((value) => (value > 1 ? 1 : 2))}
              className={`flex items-center justify-center ${viewerZoom > 1 ? 'w-[200%] min-w-[200%] cursor-zoom-out' : 'h-auto w-auto max-h-full max-w-full cursor-zoom-in'}`}
              style={{ touchAction: 'pinch-zoom' }}
            >
              <img
                src={viewingPhoto.url}
                alt={viewingPhoto.nombre}
                draggable={false}
                className={viewerZoom > 1
                  ? 'block h-auto w-full max-w-none object-contain drop-shadow-2xl'
                  : 'block h-auto w-auto max-h-[calc(100dvh-1.5rem)] max-w-[calc(100vw-1.5rem)] rounded-lg object-contain drop-shadow-2xl sm:max-h-[calc(100dvh-3rem)] sm:max-w-[calc(100vw-3rem)]'}
              />
            </button>
          </div>
        </div>
      )}
      {uncheckConfirm && (
        <div className="fixed inset-0 z-[120] flex items-center justify-center bg-slate-950/35 p-4 backdrop-blur-sm" role="alertdialog" aria-modal="true" aria-labelledby="confirmar-quitar-cotejo">
          <div className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-2xl ring-1 ring-black/10">
            <div className="flex h-11 w-11 items-center justify-center rounded-full bg-amber-100 text-xl font-bold text-amber-700">!</div>
            <h2 id="confirmar-quitar-cotejo" className="mt-4 text-lg font-semibold text-slate-950">Confirmar cambio</h2>
            <p className="mt-2 text-sm leading-6 text-slate-600">{uncheckConfirm.message}</p>
            <div className="mt-5 grid grid-cols-2 gap-2">
              <button type="button" onClick={() => setUncheckConfirm(null)} className="min-h-11 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50">No, mantener</button>
              <button type="button" onClick={confirmStorageUncheck} className="min-h-11 rounded-xl bg-red-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-red-700">Sí, quitar</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export function IdentificacionFields({ reglas, ficha, form, setForm, productoNuevo }) {
  const input = 'mt-1.5 h-11 w-full rounded-xl border border-slate-200 px-3 text-sm outline-none focus:border-slate-400';
  const required = (key) => (fieldRequired(reglas, key) ? ' *' : '');
  const colorOptions = reglas?.color?.options || [];
  const selectedColor = inventoryColor(form.color, reglas);
  const legacyColor = selectedColor && colorOptions.length && !colorOptions.some((option) => option.value.toLowerCase() === selectedColor.toLowerCase());
  // Valores guardados en campos que el modelo no admite: se conservan y se muestran para revisión.
  const legacyHidden = ['serial', 'imei', 'imei2', 'saludBateria', 'ciclosBateria']
    .filter((key) => reglas && !fieldVisible(reglas, key) && ficha?.[key] !== null && ficha?.[key] !== undefined && ficha?.[key] !== '')
    .filter((key) => !(productoNuevo && ['saludBateria', 'ciclosBateria'].includes(key)));
  const batteryLabel = (key, base) => (reglas?.[key]?.source === 'manual' ? `${base} · diagnóstico manual` : base);
  return (
    <>
      {reglas?.resolution === 'ambiguous' && (
        <div className="sm:col-span-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
          Modelo ambiguo ({(reglas.candidates || []).map((c) => c.title).join(' / ')}): corrige el producto para validar la ficha.
        </div>
      )}
      {reglas?.resolution === 'unknown' && (
        <div className="sm:col-span-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
          Modelo sin coincidencia en el catálogo: se aplican las reglas generales de la familia.
        </div>
      )}
      {fieldVisible(reglas, 'color') && (colorOptions.length ? (
        <label className="text-xs font-medium text-slate-600">Color{required('color')}
          <select value={selectedColor} onChange={(e) => setForm({ ...form, color: e.target.value })} className={input}>
            <option value="">Selecciona</option>
            {colorOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
            {legacyColor && <option value={form.color}>{form.color} (valor guardado, revisar)</option>}
          </select>
        </label>
      ) : (
        <label className="text-xs font-medium text-slate-600">Color<input value={form.color} onChange={(e) => setForm({ ...form, color: e.target.value })} placeholder="Ej. Sierra Blue" className={input} /></label>
      ))}
      {fieldVisible(reglas, 'serial') && <label className="text-xs font-medium text-slate-600">Serial{required('serial')}<input value={form.serial} onChange={(e) => setForm({ ...form, serial: e.target.value })} placeholder="Número de serie" className={`${input} font-mono`} /></label>}
      {fieldVisible(reglas, 'imei') && <label className="text-xs font-medium text-slate-600">IMEI 1{required('imei')}<input value={form.imei} inputMode="numeric" onChange={(e) => setForm({ ...form, imei: e.target.value })} placeholder="15 dígitos" className={`${input} font-mono`} /></label>}
      {fieldVisible(reglas, 'imei2') && <label className="text-xs font-medium text-slate-600">IMEI 2{required('imei2')}<input value={form.imei2} inputMode="numeric" onChange={(e) => setForm({ ...form, imei2: e.target.value })} placeholder="Segundo IMEI (no es el EID)" className={`${input} font-mono`} /></label>}
      {!productoNuevo && fieldVisible(reglas, 'ciclosBateria') && <label className="text-xs font-medium text-slate-600">{batteryLabel('ciclosBateria', 'Ciclos de batería')}<input type="number" min="0" max="100000" value={form.ciclosBateria} onChange={(e) => setForm({ ...form, ciclosBateria: e.target.value })} placeholder="Ej. 145" className={input} /></label>}
      {!productoNuevo && fieldVisible(reglas, 'saludBateria') && <label className="text-xs font-medium text-slate-600">{batteryLabel('saludBateria', 'Salud de batería (%)')}<input type="number" min="0" max="100" value={form.saludBateria} onChange={(e) => setForm({ ...form, saludBateria: e.target.value })} placeholder="Ej. 92" className={input} /></label>}
      {legacyHidden.length > 0 && (
        <div className="sm:col-span-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
          Valores guardados que no aplican a este modelo (se conservan para revisión): {legacyHidden.map((key) => `${FIELD_LABELS[key]}: ${ficha[key]}`).join(' · ')}
        </div>
      )}
    </>
  );
}
