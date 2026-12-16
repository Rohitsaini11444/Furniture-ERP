import { Palette, Shield, Gem, Scissors, Layers } from 'lucide-react';

/**
 * Finish categories configuration shared across Sample list, detail, and form views.
 */
export const FINISH_CATEGORIES_CONFIG = {
  wood: { id: 'wood', label: 'Wood Finish', shortLabel: 'Wood', icon: Palette, color: '#9a5323', bg: '#fff2e2', border: '#e6ded3', placeholder: '-- Select Wood Finish --' },
  metal: { id: 'metal', label: 'Metal Finish', shortLabel: 'Metal', icon: Shield, color: '#334155', bg: '#f1f5f9', border: '#cbd5e1', placeholder: '-- Select Metal Finish --' },
  marble: { id: 'marble', label: 'Marble Finish', shortLabel: 'Marble', icon: Gem, color: '#047857', bg: '#ecfdf5', border: '#a7f3d0', placeholder: '-- Select Marble Finish --' },
  fabric: { id: 'fabric', label: 'Fabric Type', shortLabel: 'Fabric', icon: Scissors, color: '#7c3aed', bg: '#f5f3ff', border: '#ddd6fe', placeholder: '-- Select Fabric Type --' },
  plastic: { id: 'plastic', label: 'Plastic Type', shortLabel: 'Plastic', icon: Layers, color: '#0284c7', bg: '#f0f9ff', border: '#bae6fd', placeholder: '-- Select Plastic Type --' },
};

/**
 * Infer a finish category from catalog metadata or common finish keywords.
 */
export const detectFinishCategory = (finishName, options = []) => {
  if (!finishName) return 'wood';
  const trimmed = String(finishName).trim();
  const match = options.find(o =>
    (o.name && o.name.toLowerCase() === trimmed.toLowerCase()) ||
    o.id === trimmed ||
    (o.finish_code && o.finish_code.toLowerCase() === trimmed.toLowerCase())
  );
  if (match && match.category) return match.category;

  const lower = trimmed.toLowerCase();
  if (lower.includes('iron') || lower.includes('steel') || lower.includes('brass') || lower.includes('metal') || lower.includes('copper') || lower.includes('coating') || lower.includes('powder') || lower.includes('black')) return 'metal';
  if (lower.includes('marble') || lower.includes('stone') || lower.includes('granite') || lower.includes('travertine') || lower.includes('carrara')) return 'marble';
  if (lower.includes('fabric') || lower.includes('velvet') || lower.includes('linen') || lower.includes('cotton') || lower.includes('leatherette') || lower.includes('boucle') || lower.includes('chenille')) return 'fabric';
  if (lower.includes('plastic') || lower.includes('poly') || lower.includes('acrylic') || lower.includes('abs') || lower.includes('pvc') || lower.includes('hdpe') || lower.includes('nylon')) return 'plastic';
  return 'wood';
};

/**
 * Format category-specific finish attributes into a concise subtitle string.
 */
export const formatFinishMeta = (finish) => {
  if (!finish) return '';
  let detailAttr = finish.wood_type;
  if (finish.category === 'metal') detailAttr = [finish.metal_type, finish.coating_type].filter(Boolean).join(' · ');
  else if (finish.category === 'marble') detailAttr = [finish.marble_type, finish.surface_treatment].filter(Boolean).join(' · ');
  else if (finish.category === 'fabric') detailAttr = [finish.material_type, finish.pattern].filter(Boolean).join(' · ');
  else if (finish.category === 'plastic') detailAttr = [finish.plastic_type, finish.plastic_finish].filter(Boolean).join(' · ');
  return [finish.color, detailAttr].filter(Boolean).join(' · ');
};

export const formatCbm = (val) => {
  if (val === null || val === undefined || val === '') return '—';
  const n = parseFloat(val);
  return isNaN(n) ? String(val) : n.toFixed(4);
};

export const formatUsd = (val) => {
  if (val === null || val === undefined || val === '' || Number(val) === 0) return '—';
  const n = parseFloat(val);
  return isNaN(n) ? `$${val}` : `$${n.toFixed(2)}`;
};

export const formatDimVal = (val) => {
  if (val === null || val === undefined || val === '') return null;
  const n = parseFloat(val);
  if (isNaN(n) || n === 0) return null;
  return n.toFixed(2);
};

export const getSizeInchValues = (s) => {
  if (!s) return { length: null, breadth: null, height: null };

  const resolveInch = (inchVal, cmVal) => {
    const formattedInch = formatDimVal(inchVal);
    if (formattedInch) return formattedInch;
    if (cmVal !== null && cmVal !== undefined && cmVal !== '') {
      const n = parseFloat(cmVal) / 2.54;
      if (!isNaN(n) && n > 0) return n.toFixed(2);
    }
    return null;
  };

  return {
    length: resolveInch(s.size_length_inch, s.size_length),
    breadth: resolveInch(s.size_breadth_inch, s.size_breadth),
    height: resolveInch(s.size_height_inch, s.size_height),
  };
};

export const formatSizeCm = (s) => {
  if (!s) return '—';
  const l = formatDimVal(s.size_length);
  const b = formatDimVal(s.size_breadth);
  const h = formatDimVal(s.size_height);
  const dims = [l, b, h].filter(Boolean);
  if (dims.length === 0) return '—';
  return dims.join(' × ');
};

export const formatSizeInch = (s) => {
  if (!s) return '—';
  const { length, breadth, height } = getSizeInchValues(s);
  const dims = [length, breadth, height].filter(Boolean);
  if (dims.length === 0) return '—';
  return dims.join(' × ');
};

/**
 * Extract categorized finish pills from a Sample record and resolve stale pre-rename labels when needed.
 */
export const extractSampleFinishPills = (s, finishesOptions = []) => {
  if (!s) return [];
  const pills = [];

  const addCatValues = (catKey, valString) => {
    if (!valString) return;
    const parts = String(valString).split(/\s*[/,]\s*/).map(p => p.trim()).filter(Boolean);
    parts.forEach(part => {
      const cfg = FINISH_CATEGORIES_CONFIG[catKey] || FINISH_CATEGORIES_CONFIG.wood;
      pills.push({
        cat: catKey,
        label: cfg.shortLabel || catKey,
        fullLabel: part,
      });
    });
  };

  addCatValues('wood', s.wood_finish);
  addCatValues('metal', s.metal_finish);
  addCatValues('marble', s.marble_finish);
  addCatValues('fabric', s.fabric_type);
  addCatValues('plastic', s.plastic_type);

  if (pills.length === 0 && s.finish_color) {
    const parts = String(s.finish_color).split(/\s*[/,]\s*/).map(p => p.trim()).filter(Boolean);
    parts.forEach(part => {
      const cat = detectFinishCategory(part, finishesOptions);
      const cfg = FINISH_CATEGORIES_CONFIG[cat] || FINISH_CATEGORIES_CONFIG.wood;
      pills.push({
        cat,
        label: cfg.shortLabel || cat,
        fullLabel: part,
      });
    });
  }

  if (pills.length === 0 && s.finish_detail) {
    const cat = s.finish_detail.category || detectFinishCategory(s.finish_detail.name, finishesOptions);
    const cfg = FINISH_CATEGORIES_CONFIG[cat] || FINISH_CATEGORIES_CONFIG.wood;
    pills.push({
      cat,
      label: cfg.shortLabel || cat,
      fullLabel: s.finish_detail.name,
      code: s.finish_detail.finish_code,
    });
  } else if (s.finish_detail?.name && finishesOptions.length > 0) {
    const finCat = (s.finish_detail.category || 'wood').toLowerCase();
    const catPills = pills.filter(p => p.cat === finCat);
    if (catPills.length === 1) {
      const targetPill = catPills[0];
      const matchesCatalog = finishesOptions.some(
        f => f.name && f.name.toLowerCase() === targetPill.fullLabel.toLowerCase()
      );
      const alreadyHasLiveName = pills.some(
        p => p.fullLabel.toLowerCase() === s.finish_detail.name.toLowerCase()
      );
      if (!matchesCatalog && !alreadyHasLiveName) {
        targetPill.fullLabel = s.finish_detail.name;
        targetPill.code = s.finish_detail.finish_code;
      }
    }
  }

  if (pills.length === 0 && s.finish) {
    const cat = detectFinishCategory(s.finish, finishesOptions);
    const cfg = FINISH_CATEGORIES_CONFIG[cat] || FINISH_CATEGORIES_CONFIG.wood;
    pills.push({
      cat,
      label: cfg.shortLabel || cat,
      fullLabel: s.finish,
    });
  }

  return pills;
};

/**
 * Resolve a finish pill back to its catalog Finish record (for swatch/code metadata on detail view).
 */
export const resolveCatalogFinish = (pill, finishesOptions = [], finishDetail = null) => {
  if (!pill) return null;
  const labelLower = (pill.fullLabel || '').trim().toLowerCase();
  const codeLower = (pill.code || '').trim().toLowerCase();

  const fromOptions = finishesOptions.find(f =>
    (f.name && f.name.trim().toLowerCase() === labelLower) ||
    (codeLower && f.finish_code && f.finish_code.trim().toLowerCase() === codeLower)
  );
  if (fromOptions) return fromOptions;

  if (finishDetail && (
    (finishDetail.name && finishDetail.name.trim().toLowerCase() === labelLower) ||
    (codeLower && finishDetail.finish_code && finishDetail.finish_code.trim().toLowerCase() === codeLower)
  )) {
    return finishDetail;
  }

  return null;
};
