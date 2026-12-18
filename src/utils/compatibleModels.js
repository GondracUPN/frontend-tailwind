// Solo presentación: los datos guardados conservan cada modelo completo.
const shortVariant = (variant) => variant.replace(/generación/i, 'gen.');
const rank = (variant) => (/gen/i.test(variant) ? 0 : /^A\d/.test(variant) ? 1 : 2);

/** Agrupa modelos que solo cambian en el paréntesis: iPad Air 11″ (M2) + (M3) → iPad Air 11″ (M2, M3). */
export const groupCompatibleModels = (models) => {
  const groups = new Map();
  for (const raw of Array.isArray(models) ? models : []) {
    const model = String(raw).trim();
    if (!model) continue;
    const [, base, variant] = model.match(/^(.+?)\s*\(([^(),]+)\)$/) || [null, model, ''];
    const key = variant ? base : `=${model}`;
    if (!groups.has(key)) groups.set(key, { base, items: [] });
    groups.get(key).items.push({ model: raw, variant: shortVariant(variant) });
  }
  return [...groups.values()].map(({ base, items }) => {
    const sorted = [...items].sort((a, b) => rank(a.variant) - rank(b.variant)
      || a.variant.localeCompare(b.variant, 'es', { numeric: true }));
    const variants = sorted.map((item) => item.variant).filter(Boolean);
    return { base, items: sorted, label: variants.length ? `${base} (${variants.join(', ')})` : base };
  });
};

/** Acepta la lista o el texto unido por comas que entrega el backend. */
export const summarizeCompatibleModels = (models) => groupCompatibleModels(Array.isArray(models)
  ? models : String(models || '').split(/,\s*(?=(?:iPad|iPhone|MacBook)\b)/)).map((group) => group.label).join(' · ');
