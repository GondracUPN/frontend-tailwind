const clean = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();

const canonicalWatchLine = (value) => {
  const raw = clean(value).replace(/^apple\s+watch\s*/i, '').trim();
  if (/^normal$/i.test(raw)) return 'Series';
  if (/^series(?:\s|$)/i.test(raw)) return raw.replace(/^series/i, 'Series');
  if (/^se(?:\s|$)/i.test(raw)) return raw.replace(/^se/i, 'SE');
  if (/^ultra(?:\s|$)/i.test(raw)) return raw.replace(/^ultra/i, 'Ultra');
  return raw;
};

export const formatAppleWatchModel = (detalle = {}) => {
  const rawLine = detalle.gama || detalle.linea || detalle.tipoWatch || detalle.modelo;
  const line = canonicalWatchLine(rawLine);
  const generation = canonicalWatchLine(detalle.generacion || detalle.serie);

  if (/^(Series|SE|Ultra)(?:\s|$)/i.test(generation)) return generation;
  if (line && generation && line.toLowerCase().endsWith(` ${generation.toLowerCase()}`)) return line;
  if (line) return generation ? `${line} ${generation}` : line;
  if (generation) return /^\d+$/.test(generation) ? `Series ${generation}` : generation;
  return '';
};

export const formatAppleWatchName = (detalle = {}) => {
  const model = formatAppleWatchModel(detalle);

  const rawSize = clean(detalle.tamano ?? detalle.tamanio ?? detalle['tama\u00f1o']);
  // Todos los Ultra son de 49 mm.
  const size = /^\d+(?:[.,]\d+)?$/.test(rawSize) ? `${rawSize} mm` : rawSize || (/^Ultra/i.test(model) ? '49 mm' : '');
  const connection = clean(detalle.conexion ?? detalle.conectividad);

  return ['Apple Watch', model, size, connection].map(clean).filter(Boolean).join(' ');
};

/** Generación legible: "11" -> "Gen 11"; "Gen 4" se conserva. */
const generationLabel = (value) => {
  const raw = clean(value);
  return /^\d+$/.test(raw) ? `Gen ${raw}` : raw;
};

/** Pantalla de los iPad que solo se fabricaron en un tamaño, para cuando no quedó registrada. */
export const ipadScreen = (detail) => {
  const raw = clean(detail.tamano ?? detail.tamanio ?? detail['tama\u00f1o']);
  if (raw) return raw;
  const line = clean(detail.gama).toLowerCase() || 'normal';
  const chip = clean(detail.procesador).toLowerCase();
  const generation = clean(detail.generacion).match(/\d+/)?.[0] || '';
  if (line === 'air') return chip === 'm1' || (!chip && ['4', '5'].includes(generation)) ? '10.9' : '';
  if (line === 'mini') return ['6', '7'].includes(generation) ? '8.3' : '';
  if (line === 'normal') return ({ 7: '10.2', 8: '10.2', 9: '10.2', 10: '10.9', 11: '11' })[generation] || '';
  return '';
};

const screenLabel = (detail) => {
  const raw = clean(detail.tamano ?? detail.tamanio ?? detail['tama\u00f1o']);
  return /^\d+(?:[.,]\d+)?$/.test(raw) ? `${raw}"` : raw;
};

const TYPE_LABELS = { macbook: 'MacBook', imac: 'iMac', macmini: 'Mac mini' };

/**
 * Nombre comercial del modelo, sin memoria ni conexión. En iPhone el número va en `numero` y la versión
 * en `modelo`; el iPad se identifica por chip (Air/Pro) o por generación (Normal/Mini).
 * Mantener igual en backend/src/common/product-name.util.ts y frontend-tailwind/src/utils/productName.js.
 */
export const formatProductModel = (tipo, detalle) => {
  const detail = detalle || {};
  const type = clean(tipo).toLowerCase().replace(/\s+/g, '');
  const join = (...parts) => parts.map(clean).filter(Boolean).join(' ');
  const line = /^normal$/i.test(clean(detail.gama)) ? '' : clean(detail.gama);

  if (type === 'iphone') return join('iPhone', detail.numero, detail.modelo);
  if (type === 'ipad') {
    const byGeneration = !line || /^mini$/i.test(line) || !clean(detail.procesador);
    return join('iPad', line, byGeneration ? generationLabel(detail.generacion) : '', detail.procesador, screenLabel({ tamano: ipadScreen(detail) }));
  }
  if (type.includes('watch')) return formatAppleWatchName({ ...detail, conexion: '', conectividad: '' });
  if (type === 'airpods') return clean(detail.modelo || detail.descripcionOtro) || 'AirPods';
  if (type === 'accesorios') return [detail.modelo, detail.descripcionOtro].map(clean).filter(Boolean).join(' - ') || 'Accesorio';
  if (type === 'otro' || type === 'otros') return clean(detail.descripcionOtro) || 'Otros';
  if (TYPE_LABELS[type]) return join(TYPE_LABELS[type], detail.gama, detail.procesador, type === 'macmini' ? '' : screenLabel(detail));
  return join(tipo, detail.gama, detail.modelo, detail.procesador, screenLabel(detail)) || 'Producto';
};

const shortText = (value, maxLength = 56) => {
  const firstPart = clean(value).split(',')[0].replace(/\s+/g, ' ');
  if (firstPart.length <= maxLength) return firstPart;
  const words = firstPart.slice(0, maxLength + 1).split(' ');
  if (words.length > 1) words.pop();
  return words.join(' ') || firstPart.slice(0, maxLength);
};

export const formatProfitProductName = (product = {}) => {
  const detail = product.detalle || {};
  const type = clean(product.tipo);
  const typeKey = type.toLowerCase().replace(/\s+/g, '');

  if (typeKey.includes('applewatch') || typeKey === 'watch') {
    const model = formatAppleWatchModel(detail);
    const size = clean(detail.tamano ?? detail.tamanio ?? detail['tama\u00f1o']).replace(/\s*mm$/i, 'mm');
    const sizeLabel = /^\d+(?:[.,]\d+)?$/.test(size) ? `${size}mm` : size || (/^Ultra/i.test(model) ? '49mm' : '');
    const connection = clean(detail.conexion ?? detail.conectividad).replace(/\s*\+\s*/g, '+');
    return ['A Watch', model, sizeLabel, connection].filter(Boolean).join(' ');
  }

  if (typeKey.includes('airpods')) {
    const model = clean(detail.modelo || detail.descripcionOtro || type);
    // Conserva la edición del catálogo (con/sin ANC, USB-C, estuche) para que todas las vistas usen el mismo nombre.
    const match = model.match(/\bAirPods(?:\s+(?:Pro|Max))?(?:\s+\d+)?(?:\s+(?:con ANC|sin ANC|USB-C|con estuche inalámbrico))?(?=[\s,]|$)/i);
    return match ? `Apple ${match[0]}` : shortText(model);
  }

  if (typeKey === 'ipad') {
    return shortText([formatProductModel(type, detail), clean(detail.conexion ?? detail.conectividad)].filter(Boolean).join(' '));
  }

  if (typeKey === 'otro' || typeKey === 'otros' || typeKey === 'accesorios') {
    return shortText(detail.descripcionOtro || detail.modelo || type);
  }

  return shortText(formatProductModel(type, detail));
};
