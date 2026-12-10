import React, { useEffect, useState, useCallback, useRef, useMemo } from 'react';
import { useParams, useNavigate, useLocation } from 'react-router-dom';
import api from '../api/axios';
import { X, Search, Upload, ImageIcon, Filter, ArrowLeft, ChevronRight, Package, FileSpreadsheet, Download, AlertCircle, CheckCircle, Trash2, FileText, FileEdit, Palette, Shield, Gem, Scissors, Layers } from 'lucide-react';
import Pagination from '../components/Pagination';
import { TableSkeleton, CardSkeleton } from '../components/TableSkeleton';
import { OrderBySelect, ORDER_OPTIONS_DATE_PRODUCT } from '../components/OrderBySelect';
import CustomSelect from '../components/CustomSelect';
import { useAuth } from '../context/AuthContext';
import { useLastVisitedItem } from '../hooks/useLastVisitedItem';
import useUnsavedChanges from '../hooks/useUnsavedChanges';
import UnsavedChangesModal from '../components/UnsavedChangesModal';
import { useDrafts } from '../context/DraftsContext';



// ─── Finish Categories Configuration for Samples ──────────────────────────────
const FINISH_CATEGORIES_CONFIG = {
  wood: { id: 'wood', label: 'Wood Finish', shortLabel: 'Wood', icon: Palette, color: '#9a5323', bg: '#fff2e2', border: '#e6ded3', placeholder: '-- Select Wood Finish --' },
  metal: { id: 'metal', label: 'Metal Finish', shortLabel: 'Metal', icon: Shield, color: '#334155', bg: '#f1f5f9', border: '#cbd5e1', placeholder: '-- Select Metal Finish --' },
  marble: { id: 'marble', label: 'Marble Finish', shortLabel: 'Marble', icon: Gem, color: '#047857', bg: '#ecfdf5', border: '#a7f3d0', placeholder: '-- Select Marble Finish --' },
  fabric: { id: 'fabric', label: 'Fabric Type', shortLabel: 'Fabric', icon: Scissors, color: '#7c3aed', bg: '#f5f3ff', border: '#ddd6fe', placeholder: '-- Select Fabric Type --' },
  plastic: { id: 'plastic', label: 'Plastic Type', shortLabel: 'Plastic', icon: Layers, color: '#0284c7', bg: '#f0f9ff', border: '#bae6fd', placeholder: '-- Select Plastic Type --' },
};

const detectFinishCategory = (finishName, options = []) => {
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

const emptyForm = {
  sample_id: '',
  style_no: '',
  buyer: '',
  finish: '',
  product_name: '',
  material: '',
  finish_color: '',
  wood_finish: '',
  metal_finish: '',
  marble_finish: '',
  fabric_type: '',
  plastic_type: '',
  description: '',
  remark: '',
  cbm: '',
  usd: '',
  vendor_name: '',
  size_length: '',
  size_breadth: '',
  size_height: '',
};

// ─── Formatters & Finish Extractor for Compact Table ──────────────────────────
const formatCbm = (val) => {
  if (val === null || val === undefined || val === '') return '—';
  const n = parseFloat(val);
  return isNaN(n) ? String(val) : n.toFixed(4);
};

const formatUsd = (val) => {
  if (val === null || val === undefined || val === '' || Number(val) === 0) return '—';
  const n = parseFloat(val);
  return isNaN(n) ? `$${val}` : `$${n.toFixed(2)}`;
};

const formatDimVal = (val) => {
  if (val === null || val === undefined || val === '') return null;
  const n = parseFloat(val);
  if (isNaN(n) || n === 0) return null;
  return n.toFixed(2);
};

const formatSizeCm = (s) => {
  const l = formatDimVal(s.size_length);
  const b = formatDimVal(s.size_breadth);
  const h = formatDimVal(s.size_height);
  const dims = [l, b, h].filter(Boolean);
  if (dims.length === 0) return '—';
  return dims.join(' × ');
};

const formatSizeInch = (s) => {
  let l = formatDimVal(s.size_length_inch);
  if (!l && s.size_length) {
    const n = parseFloat(s.size_length) / 2.54;
    if (!isNaN(n) && n > 0) l = n.toFixed(2);
  }

  let b = formatDimVal(s.size_breadth_inch);
  if (!b && s.size_breadth) {
    const n = parseFloat(s.size_breadth) / 2.54;
    if (!isNaN(n) && n > 0) b = n.toFixed(2);
  }

  let h = formatDimVal(s.size_height_inch);
  if (!h && s.size_height) {
    const n = parseFloat(s.size_height) / 2.54;
    if (!isNaN(n) && n > 0) h = n.toFixed(2);
  }

  const dims = [l, b, h].filter(Boolean);
  if (dims.length === 0) return '—';
  return dims.join(' × ');
};

const extractSampleFinishPills = (s, finishesOptions = []) => {
  const pills = [];

  const addCatValues = (catKey, valString) => {
    if (!valString) return;
    const parts = String(valString).split(/\s*[\/,]\s*/).map(p => p.trim()).filter(Boolean);
    parts.forEach(part => {
      const cfg = FINISH_CATEGORIES_CONFIG[catKey] || FINISH_CATEGORIES_CONFIG.wood;
      pills.push({
        cat: catKey,
        label: cfg.shortLabel || catKey,
        fullLabel: part
      });
    });
  };

  addCatValues('wood', s.wood_finish);
  addCatValues('metal', s.metal_finish);
  addCatValues('marble', s.marble_finish);
  addCatValues('fabric', s.fabric_type);
  addCatValues('plastic', s.plastic_type);

  if (pills.length === 0 && s.finish_color) {
    const parts = String(s.finish_color).split(/\s*[\/,]\s*/).map(p => p.trim()).filter(Boolean);
    parts.forEach(part => {
      const cat = detectFinishCategory(part, finishesOptions);
      const cfg = FINISH_CATEGORIES_CONFIG[cat] || FINISH_CATEGORIES_CONFIG.wood;
      pills.push({
        cat,
        label: cfg.shortLabel || cat,
        fullLabel: part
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
      code: s.finish_detail.finish_code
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
      fullLabel: s.finish
    });
  }

  return pills;
};

// ─── Sub-components ───────────────────────────────────────────────────────────

function SizeGroup({ label, prefix, values, onChange, errors = {} }) {
  return (
    <div className="size-group">
      <label className="form-label">{label}</label>
      <div className="size-inputs">
        {['length', 'breadth', 'height'].map(dim => {
          const fieldKey = `${prefix}_${dim}`;
          const err = errors[fieldKey];
          return (
            <div key={dim} className="size-field" style={{ display: 'flex', flexDirection: 'column' }}>
              <div style={{ display: 'flex', alignItems: 'center', width: '100%' }}>
                <span className="size-dim-label">{dim[0].toUpperCase()}</span>
                <input
                  type="number"
                  min="0"
                  max="99999"
                  step="0.01"
                  className="form-input"
                  placeholder={`${dim.charAt(0).toUpperCase() + dim.slice(1)} cm`}
                  value={values[fieldKey] || ''}
                  onChange={e => onChange(fieldKey, e.target.value)}
                  style={{
                    borderColor: err ? '#dc2626' : undefined,
                    backgroundColor: err ? '#fff5f5' : undefined
                  }}
                />
              </div>
              {err && (
                <span style={{ color: '#dc2626', fontSize: '0.75rem', marginTop: '3px', display: 'flex', alignItems: 'center', gap: '3px' }}>
                  <AlertCircle size={12} style={{ flexShrink: 0 }} /> {err}
                </span>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function ImageGrid({ images, onRemove, onPreview }) {
  if (!images.length) return null;
  return (
    <div className="image-grid">
      {images.map((img, idx) => (
        <div key={img.id ?? idx} className="image-thumb-wrap">
          <img
            src={img.preview ?? img.image_url}
            alt={`img-${idx}`}
            className="image-thumb image-thumb-clickable"
            onClick={() => onPreview(idx)}
            title="Click to view full image"
          />
          <button
            type="button"
            className="image-remove-btn"
            onClick={() => onRemove(img)}
            title="Remove image"
          >
            <X size={12} />
          </button>
        </div>
      ))}
    </div>
  );
}

// ─── Lightbox ─────────────────────────────────────────────────────────────────

function Lightbox({ images, startIndex = 0, onClose, title }) {
  const [current, setCurrent] = React.useState(startIndex);

  React.useEffect(() => {
    setCurrent(startIndex || 0);
  }, [startIndex]);

  React.useEffect(() => {
    const handleKey = (e) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowRight') setCurrent(i => Math.min(i + 1, images.length - 1));
      if (e.key === 'ArrowLeft')  setCurrent(i => Math.max(i - 1, 0));
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [images?.length, onClose]);

  if (!images || images.length === 0) return null;

  const currentItem = images[current];
  const src = currentItem?.preview ?? currentItem?.image_url ?? (typeof currentItem === 'string' ? currentItem : currentItem?.image || '');

  return (
    <div className="lightbox-overlay" onClick={onClose}>
      <div className="lightbox-box" onClick={e => e.stopPropagation()}>
        <button type="button" className="lightbox-close" onClick={onClose} title="Close (Esc)">
          <X size={22} />
        </button>

        {title && (
          <div className="lightbox-title-badge">
            {title}
          </div>
        )}

        {images.length > 1 && (
          <button
            type="button"
            className="lightbox-arrow lightbox-arrow-left"
            onClick={() => setCurrent(i => Math.max(i - 1, 0))}
            disabled={current === 0}
            title="Previous image (←)"
          >&#8592;</button>
        )}

        <img src={src} alt={title || `preview-${current}`} className="lightbox-img" />

        {images.length > 1 && (
          <button
            type="button"
            className="lightbox-arrow lightbox-arrow-right"
            onClick={() => setCurrent(i => Math.min(i + 1, images.length - 1))}
            disabled={current === images.length - 1}
            title="Next image (→)"
          >&#8594;</button>
        )}

        {images.length > 1 && (
          <div className="lightbox-counter">{current + 1} / {images.length}</div>
        )}
      </div>
    </div>
  );
}

function Samples() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user, isAdmin } = useAuth();
  const { drafts, deleteDraft } = useDrafts();

  const [samples, setSamples] = useState([]);
  const [buyers, setBuyers] = useState([]);
  const location = useLocation();

  const {
    isDirty,
    setIsDirty,
    showExitModal,
    confirmExit,
    handleSaveAndExit,
    handleSaveDraft,
    handleDiscardAndExit,
    handleCancelExit,
    currentDraftId,
    setCurrentDraftId,
    clearDraft
  } = useUnsavedChanges({
    formType: 'sample',
    formLabel: 'Sample',
    getFormTitle: (data) => {
      return `Sample ${data?.formData?.style_no || 'New'} - ${data?.formData?.product_name || 'Draft'}`;
    },
    getFormData: () => ({ formData, materialsList, finishesList }),
    targetPath: '/samples/new',
    onSaveForm: async () => {
      const formEl = document.getElementById('sample-form');
      if (formEl) {
        formEl.requestSubmit();
        return true;
      }
      return false;
    }
  });

  const [loading, setLoading] = useState(true);
  const [editingId, setEditingId] = useState(null);
  const [formData, setFormData] = useState(emptyForm);
  const [finishesOptions, setFinishesOptions] = useState([]);

  const [formErrors, setFormErrors] = useState({});
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Multi-item materials and finishes
  const [materialsList, setMaterialsList] = useState(['']);
  const [finishesList, setFinishesList] = useState([
    { id: 'init-1', category: 'wood', value: '' }
  ]);
  const [loadedFinishDetail, setLoadedFinishDetail] = useState(null);

  const parseSlashList = (str) => {
    if (!str || typeof str !== 'string') return [''];
    const parts = str.split(/\s*\/\s*/).map(p => p.trim()).filter(Boolean);
    return parts.length > 0 ? parts : [''];
  };

  // Images: [{id, image_url, preview, file, isNew}]
  const [images, setImages] = useState([]);
  const [lightboxIndex, setLightboxIndex] = useState(null);
  const [previewLightbox, setPreviewLightbox] = useState(null);

  // Filters
  const [filterSearch, setFilterSearch] = useState('');
  const [filterBuyer, setFilterBuyer] = useState('');
  const [filterMaterial, setFilterMaterial] = useState('');
  const [filtered, setFiltered] = useState([]);

  // Pagination & Ordering
  const [currentPage, setCurrentPage] = useState(() => {
    try {
      const hasVisitedItem = sessionStorage.getItem('last_visited_samples');
      const savedPage = sessionStorage.getItem('last_visited_page_samples');
      if (hasVisitedItem && savedPage) return Number(savedPage);
    } catch (e) {}
    return 1;
  });
  const [totalPages, setTotalPages] = useState(1);
  const [ordering, setOrdering] = useState('-created_at');

  // Order & Draft Options
  const orderOptions = useMemo(() => {
    const draftCount = drafts.filter(d => d.formType === 'sample').length;
    return [
      ...ORDER_OPTIONS_DATE_PRODUCT,
      {
        value: 'draft',
        label: 'Drafts',
        badge: draftCount > 0 ? draftCount : null,
        icon: FileEdit,
        isDividerBefore: true
      }
    ];
  }, [drafts]);

  const buyerOptions = useMemo(() => [
    { value: '', label: 'All Buyers' },
    ...buyers.map(b => ({ value: b.id, label: b.name }))
  ], [buyers]);

  const materialOptions = useMemo(() => {
    const set = new Set();
    samples.forEach(s => {
      if (s.material && typeof s.material === 'string') {
        s.material.split(/[\/,]/).forEach(m => {
          const trimmed = m.trim();
          if (trimmed) set.add(trimmed);
        });
      }
    });
    return [
      { value: '', label: 'All Materials' },
      ...Array.from(set).sort().map(m => ({ value: m, label: m }))
    ];
  }, [samples]);

  const { lastVisitedId, setHighlightRef } = useLastVisitedItem('samples', id, currentPage);

  // Excel Import state
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [importFile, setImportFile] = useState(null);
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState('');
  const [importErrorType, setImportErrorType] = useState('');
  const [importSuccess, setImportSuccess] = useState('');

  const handleDownloadTemplate = async () => {
    try {
      const response = await api.get('/samples/download-template/', { responseType: 'blob' });
      const blob = new Blob([response.data], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      });
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', 'Samples_Import_Template.xlsx');
      document.body.appendChild(link);
      link.click();
      setTimeout(() => {
        if (link.parentNode) link.parentNode.removeChild(link);
        window.URL.revokeObjectURL(url);
      }, 200);
    } catch (err) {
      console.error('Template download error:', err);
    }
  };

  const handleImportSubmit = async (e) => {
    e.preventDefault();
    if (!importFile) return;
    setImporting(true);
    setImportError('');
    setImportSuccess('');

    const formData = new FormData();
    formData.append('file', importFile);

    try {
      const res = await api.post('/samples/import-excel/', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      setImportSuccess(res.data.detail || 'Samples imported successfully!');
      setImportFile(null);
      fetchSamples();
    } catch (err) {
      console.error('Import error:', err);
      const errData = err.response?.data;
      const errMsg = errData?.detail || 'Invalid file format or missing required column headers. Please download expected template below.';
      const errType = errData?.error_type || 'Format Error';
      setImportError(errMsg);
      setImportErrorType(errType);
    } finally {
      setImporting(false);
    }
  };

  // ── Fetch ──────────────────────────────────────────────────────────────────

  const fetchBuyers = () => {
    api.get('/buyers/', { params: { nopage: true } })
      .then(res => setBuyers(res.data))
      .catch(err => console.error(err));
  };

  const fetchFinishesOptions = () => {
    api.get('/finishes/', { params: { nopage: true } })
      .then(res => {
        const list = res.data.results || res.data || [];
        const sorted = [...list].sort((a, b) => (a.name || '').localeCompare(b.name || ''));
        setFinishesOptions(sorted);
      })
      .catch(err => console.error('Failed to load finish options', err));
  };

  const finishSelectOptions = useMemo(() => {
    const opts = [
      { value: '', label: '-- Select Finish from Catalog --' }
    ];
    finishesOptions.forEach(f => {
      const codeStr = f.finish_code ? `[${f.finish_code}] ` : '';
      let detailAttr = f.wood_type;
      if (f.category === 'metal') detailAttr = [f.metal_type, f.coating_type].filter(Boolean).join(' · ');
      else if (f.category === 'marble') detailAttr = [f.marble_type, f.surface_treatment].filter(Boolean).join(' · ');
      else if (f.category === 'fabric') detailAttr = [f.material_type, f.pattern].filter(Boolean).join(' · ');
      else if (f.category === 'plastic') detailAttr = [f.plastic_type, f.plastic_finish].filter(Boolean).join(' · ');

      const subStr = [f.color, detailAttr].filter(Boolean).join(' · ');
      const catObj = FINISH_CATEGORIES_CONFIG[f.category] || FINISH_CATEGORIES_CONFIG.wood;
      opts.push({
        value: f.name,
        label: `${codeStr}${f.name}${subStr ? ` (${subStr})` : ''}`,
        badge: f.finish_code || catObj.shortLabel,
        sublabel: subStr ? `[${catObj.shortLabel}] · ${subStr}` : `[${catObj.shortLabel}]`,
        image: f.image || null,
        finishId: f.id,
        category: f.category || 'wood'
      });
    });
    return opts;
  }, [finishesOptions]);

  const getOptionsForCategory = useCallback((catKey) => {
    if (catKey === 'all') {
      return finishSelectOptions;
    }
    const catConfig = FINISH_CATEGORIES_CONFIG[catKey] || FINISH_CATEGORIES_CONFIG.wood;
    const catLabel = catConfig.label;
    const opts = [
      { value: '', label: `-- Select ${catLabel} from Catalog --` }
    ];
    const filtered = finishesOptions.filter(f => (f.category || 'wood') === catKey);
    filtered.forEach(f => {
      const codeStr = f.finish_code ? `[${f.finish_code}] ` : '';
      let detailAttr = f.wood_type;
      if (catKey === 'metal') detailAttr = [f.metal_type, f.coating_type].filter(Boolean).join(' · ');
      else if (catKey === 'marble') detailAttr = [f.marble_type, f.surface_treatment].filter(Boolean).join(' · ');
      else if (catKey === 'fabric') detailAttr = [f.material_type, f.pattern].filter(Boolean).join(' · ');
      else if (catKey === 'plastic') detailAttr = [f.plastic_type, f.plastic_finish].filter(Boolean).join(' · ');

      const subStr = [f.color, detailAttr].filter(Boolean).join(' · ');
      opts.push({
        value: f.name,
        label: `${codeStr}${f.name}${subStr ? ` (${subStr})` : ''}`,
        badge: f.finish_code || null,
        sublabel: subStr || null,
        image: f.image || null,
        finishId: f.id,
      });
    });
    return opts;
  }, [finishesOptions]);

  const [debouncedSearch, setDebouncedSearch] = useState(filterSearch);
  useEffect(() => {
    const handler = setTimeout(() => {
      setDebouncedSearch(filterSearch);
    }, 300);
    return () => clearTimeout(handler);
  }, [filterSearch]);

  const fetchSamples = useCallback(() => {
    if (ordering === 'draft') {
      setLoading(true);
      const currentDrafts = drafts.filter(d => d.formType === 'sample');
      const mapped = currentDrafts.map(d => {
        const fd = d.data?.formData || {};
        const mats = d.data?.materialsList || [];
        const fins = d.data?.finishesList || [];
        const buyerId = fd.buyer;
        const buyerObj = buyers.find(b => String(b.id) === String(buyerId));

        const lenInch = fd.size_length ? (parseFloat(fd.size_length) / 2.54).toFixed(2) : '';
        const brdInch = fd.size_breadth ? (parseFloat(fd.size_breadth) / 2.54).toFixed(2) : '';
        const hgtInch = fd.size_height ? (parseFloat(fd.size_height) / 2.54).toFixed(2) : '';

        return {
          id: d.id,
          sample_id: fd.sample_id || 'Draft',
          style_no: fd.style_no || 'Draft',
          product_name: fd.product_name || 'Draft Sample',
          buyer: buyerId,
          buyer_detail: buyerObj || (buyerId ? { name: String(buyerId) } : null),
          material: mats.filter(Boolean).join('/') || fd.material || '',
          finish_color: fins.map(f => (typeof f === 'string' ? f : f?.value || '')).filter(Boolean).join(' / ') || fd.finish_color || '',
          cbm: fd.cbm || '',
          usd: fd.usd || '',
          vendor_name: fd.vendor_name || '',
          size_length: fd.size_length || '',
          size_breadth: fd.size_breadth || '',
          size_height: fd.size_height || '',
          size_length_inch: lenInch,
          size_breadth_inch: brdInch,
          size_height_inch: hgtInch,
          images: [],
          isDraft: true,
          rawDraft: d,
          updatedAt: d.updatedAt
        };
      });

      let resList = mapped;
      if (debouncedSearch) {
        const q = debouncedSearch.toLowerCase();
        resList = resList.filter(s =>
          (s.style_no && s.style_no.toLowerCase().includes(q)) ||
          (s.product_name && s.product_name.toLowerCase().includes(q)) ||
          (s.vendor_name && s.vendor_name.toLowerCase().includes(q)) ||
          (s.sample_id && s.sample_id.toLowerCase().includes(q))
        );
      }
      if (filterBuyer) {
        resList = resList.filter(s => String(s.buyer) === String(filterBuyer));
      }
      if (filterMaterial) {
        const m = filterMaterial.toLowerCase();
        resList = resList.filter(s => s.material && s.material.toLowerCase().includes(m));
      }

      resList.sort((a, b) => new Date(b.updatedAt || 0) - new Date(a.updatedAt || 0));

      setSamples(resList);
      const paginated = resList.slice((currentPage - 1) * 50, currentPage * 50);
      setFiltered(paginated);
      setTotalPages(Math.max(1, Math.ceil(resList.length / 50)));
      setLoading(false);
      return;
    }

    setLoading(true);
    const params = { page: currentPage, page_size: 50, ordering: ordering };
    if (debouncedSearch) params.search = debouncedSearch;
    if (filterBuyer) params.buyer = filterBuyer;
    if (filterMaterial) params.material = filterMaterial;
    api.get('/samples/', { params })
      .then(res => {
        const data = res.data.results || res.data || [];
        const mapped = data.map(item => ({ ...item, isDraft: false }));
        setSamples(mapped);
        setFiltered(mapped);
        if (res.data.count !== undefined) {
          setTotalPages(Math.ceil(res.data.count / 50) || 1);
        } else {
          setTotalPages(1);
        }
      })
      .catch(err => console.error(err))
      .finally(() => setLoading(false));
  }, [debouncedSearch, filterBuyer, filterMaterial, currentPage, ordering, drafts, buyers]);

  useEffect(() => {
    fetchBuyers();
    fetchFinishesOptions();
  }, []);

  useEffect(() => { fetchSamples(); }, [fetchSamples]);

  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedRowIds, setSelectedRowIds] = useState(new Set());
  const [exportingExcel, setExportingExcel] = useState(false);
  const [showBulkDeleteConfirm, setShowBulkDeleteConfirm] = useState(false);
  const [deletingSelected, setDeletingSelected] = useState(false);

  const enterSelectionMode = () => setSelectionMode(true);
  const exitSelectionMode = () => {
    setSelectionMode(false);
    setSelectedRowIds(new Set());
  };

  const toggleSelectRow = (rowId, e) => {
    if (e) e.stopPropagation();
    setSelectedRowIds(prev => {
      const next = new Set(prev);
      if (next.has(rowId)) next.delete(rowId);
      else next.add(rowId);
      return next;
    });
  };

  const toggleSelectAll = (e) => {
    if (e.target.checked) {
      setSelectedRowIds(new Set(filtered.map(s => s.id)));
    } else {
      setSelectedRowIds(new Set());
    }
  };

  const handleBulkDeleteSamples = async () => {
    if (selectedRowIds.size === 0) return;
    if (ordering === 'draft') {
      selectedRowIds.forEach(draftId => deleteDraft(draftId));
      setShowBulkDeleteConfirm(false);
      exitSelectionMode();
      return;
    }
    setDeletingSelected(true);
    try {
      await api.post('/samples/bulk-delete/', { sample_ids: Array.from(selectedRowIds) });
      setShowBulkDeleteConfirm(false);
      exitSelectionMode();
      fetchSamples();
    } catch (err) {
      console.error('Bulk delete error:', err);
      alert(err.response?.data?.error || 'Failed to delete selected samples.');
    } finally {
      setDeletingSelected(false);
    }
  };

  const handleExportSelectedExcel = async () => {
    if (ordering === 'draft') {
      alert('Excel export is not supported for drafts.');
      return;
    }
    setExportingExcel(true);
    try {
      const payload = {
        sample_ids: Array.from(selectedRowIds),
        q: debouncedSearch,
        buyer_id: filterBuyer
      };
      const response = await api.post('/samples/export-excel/', payload, {
        responseType: 'blob'
      });
      const url = window.URL.createObjectURL(new Blob([response.data]));
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', selectedRowIds.size > 0 ? `Samples_Selected_${selectedRowIds.size}.xlsx` : 'Samples_Catalog.xlsx');
      document.body.appendChild(link);
      link.click();
      if (link.parentNode) link.parentNode.removeChild(link);
      window.URL.revokeObjectURL(url);
    } catch (err) {
      console.error('Export error:', err);
      alert('Failed to export samples to Excel.');
    } finally {
      setExportingExcel(false);
    }
  };

  // Reset page when filters change (skip initial mount)
  const isFirstRender = useRef(true);
  useEffect(() => {
    if (isFirstRender.current) {
      isFirstRender.current = false;
      return;
    }
    setCurrentPage(1);
    setSelectedRowIds(new Set());
  }, [debouncedSearch, filterBuyer, filterMaterial, ordering]);

  // Load sample on id change (routing edit) or restore draft
  useEffect(() => {
    if (id && id !== 'new') {
      api.get(`/samples/${id}/`)
        .then(res => {
          const sample = res.data;
          setFormData({
            sample_id: sample.sample_id ?? '',
            style_no: sample.style_no ?? '',
            buyer: sample.buyer ?? '',
            finish: sample.finish ?? (sample.finish_detail?.id ?? ''),
            product_name: sample.product_name ?? '',
            material: sample.material ?? '',
            finish_color: sample.finish_color ?? '',
            wood_finish: sample.wood_finish ?? '',
            metal_finish: sample.metal_finish ?? '',
            marble_finish: sample.marble_finish ?? '',
            fabric_type: sample.fabric_type ?? '',
            plastic_type: sample.plastic_type ?? '',
            description: sample.description ?? '',
            remark: sample.remark ?? '',
            cbm: sample.cbm ?? '',
            usd: sample.usd ?? '',
            vendor_name: sample.vendor_name ?? '',
            size_length: sample.size_length ?? '',
            size_breadth: sample.size_breadth ?? '',
            size_height: sample.size_height ?? '',
          });
          setMaterialsList(parseSlashList(sample.material));
          
          // Reconstruct categorized finishes list
          const items = [];
          if (sample.wood_finish) {
            parseSlashList(sample.wood_finish).forEach(v => items.push({ id: Math.random().toString(36).slice(2, 9), category: 'wood', value: v }));
          }
          if (sample.metal_finish) {
            parseSlashList(sample.metal_finish).forEach(v => items.push({ id: Math.random().toString(36).slice(2, 9), category: 'metal', value: v }));
          }
          if (sample.marble_finish) {
            parseSlashList(sample.marble_finish).forEach(v => items.push({ id: Math.random().toString(36).slice(2, 9), category: 'marble', value: v }));
          }
          if (sample.fabric_type) {
            parseSlashList(sample.fabric_type).forEach(v => items.push({ id: Math.random().toString(36).slice(2, 9), category: 'fabric', value: v }));
          }
          if (sample.plastic_type) {
            parseSlashList(sample.plastic_type).forEach(v => items.push({ id: Math.random().toString(36).slice(2, 9), category: 'plastic', value: v }));
          }

          if (items.length === 0) {
            let parsedFinishes = parseSlashList(sample.finish_color);
            if ((!parsedFinishes.length || !parsedFinishes[0]) && sample.finish_detail?.name) {
              parsedFinishes = [sample.finish_detail.name];
            }
            parsedFinishes.forEach(fin => {
              if (fin) {
                const cat = detectFinishCategory(fin, finishesOptions);
                items.push({ id: Math.random().toString(36).slice(2, 9), category: cat, value: fin });
              }
            });
          }

          if (items.length === 0) {
            items.push({ id: 'init-1', category: 'wood', value: '' });
          }
          setFinishesList(items);
          setLoadedFinishDetail(sample.finish_detail || null);

          const existingImgs = (sample.images || []).map(img => ({
            id: img.id,
            image_url: img.image_url,
            preview: null,
            file: null,
            isNew: false,
          }));
          setImages(existingImgs);
          setEditingId(sample.id);
        })
        .catch(err => console.error(err));
    } else {
      if (location.state?.draftData) {
        if (location.state.draftData.formData) setFormData(location.state.draftData.formData);
        if (location.state.draftData.materialsList) setMaterialsList(location.state.draftData.materialsList);
        if (location.state.draftData.finishesList) {
          const rawFins = location.state.draftData.finishesList;
          const normalized = rawFins.map(item => {
            if (typeof item === 'string') {
              return { id: Math.random().toString(36).slice(2, 9), category: detectFinishCategory(item, finishesOptions), value: item };
            }
            return {
              id: item.id || Math.random().toString(36).slice(2, 9),
              category: item.category || 'wood',
              value: item.value || ''
            };
          });
          setFinishesList(normalized);
        }
        setIsDirty(true);
        if (location.state.draftId) {
          setCurrentDraftId(location.state.draftId);
        }
      } else {
        setFormData(emptyForm);
        setMaterialsList(['']);
        setFinishesList([{ id: 'init-1', category: 'wood', value: '' }]);
        setLoadedFinishDetail(null);
        setImages([]);
        setEditingId(null);
      }
    }
  }, [id, location.state]);

  const buildFinishCategoryFields = (list) => {
    const valOf = (item) => (typeof item === 'string' ? item : item?.value || '').trim();
    const byCat = (cat) => list.filter(i => (i.category || 'wood') === cat).map(valOf).filter(Boolean).join(' / ');
    return {
      finish_color: list.map(valOf).filter(Boolean).join(' / '),
      wood_finish: byCat('wood'),
      metal_finish: byCat('metal'),
      marble_finish: byCat('marble'),
      fabric_type: byCat('fabric'),
      plastic_type: byCat('plastic'),
    };
  };

  // Auto-resolve stale pre-rename finish text when sample.finish_detail points to an active Finish record
  useEffect(() => {
    if (!loadedFinishDetail?.id || finishesOptions.length === 0) return;
    const catalogFin = finishesOptions.find(f => String(f.id) === String(loadedFinishDetail.id)) || loadedFinishDetail;
    const targetName = (catalogFin.name || '').trim();
    const targetCat = (catalogFin.category || 'wood').toLowerCase();
    if (!targetName) return;

    setFinishesList(prev => {
      if (prev.some(item => (item.value || '').trim().toLowerCase() === targetName.toLowerCase())) {
        return prev;
      }
      const catItems = prev.filter(item => (item.category || 'wood') === targetCat && (item.value || '').trim());
      if (catItems.length !== 1) return prev;
      const staleVal = catItems[0].value.trim();
      const existsInCatalog = finishesOptions.some(
        f => (f.name && f.name.toLowerCase() === staleVal.toLowerCase()) || String(f.id) === staleVal
      );
      if (existsInCatalog) return prev;

      const updated = prev.map(item =>
        item.id === catItems[0].id ? { ...item, value: targetName } : item
      );
      setFormData(fPrev => ({
        ...fPrev,
        finish: catalogFin.id,
        ...buildFinishCategoryFields(updated),
      }));
      return updated;
    });
  }, [loadedFinishDetail, finishesOptions]);

  // ── Form helpers ───────────────────────────────────────────────────────────

  const handleChange = (e) => {
    setIsDirty(true);
    const { name, value } = e.target;
    setFormData(prev => ({ ...prev, [name]: value }));
    if (formErrors[name] || formErrors.general) {
      setFormErrors(prev => {
        const next = { ...prev };
        delete next[name];
        delete next.general;
        return next;
      });
    }
  };

  const handleMaterialItemChange = (idx, value) => {
    setIsDirty(true);
    const next = [...materialsList];
    next[idx] = value;
    setMaterialsList(next);
    if (formErrors.material || formErrors.general) {
      setFormErrors(prev => {
        const nextErr = { ...prev };
        delete nextErr.material;
        delete nextErr.general;
        return nextErr;
      });
    }
  };
  const addMaterialField = () => setMaterialsList(prev => [...prev, '']);
  const removeMaterialField = (idx) => setMaterialsList(prev => prev.filter((_, i) => i !== idx));

  const handleFinishCategoryChange = (idx, newCategory) => {
    setIsDirty(true);
    setFinishesList(prev => {
      const next = [...prev];
      next[idx] = { ...next[idx], category: newCategory };
      return next;
    });
  };

  const handleFinishItemChange = (idx, value) => {
    setIsDirty(true);
    setFinishesList(prev => {
      const next = [...prev];
      next[idx] = { ...next[idx], value };

      const validItems = next.filter(item => item.value && item.value.trim());
      const primaryItem = validItems[0];
      const primaryVal = primaryItem ? primaryItem.value.trim() : '';
      const matched = primaryVal
        ? finishesOptions.find(f => f.name === primaryVal || f.id === primaryVal || (f.name && f.name.toLowerCase() === primaryVal.toLowerCase()))
        : null;

      setFormData(fPrev => ({
        ...fPrev,
        finish: matched ? matched.id : (finishesOptions.length > 0 ? '' : (idx === 0 ? '' : fPrev.finish)),
        ...buildFinishCategoryFields(next),
      }));

      return next;
    });

    if (formErrors.finish_color || formErrors.finish || formErrors.general) {
      setFormErrors(prev => {
        const nextErr = { ...prev };
        delete nextErr.finish_color;
        delete nextErr.finish;
        if (Object.keys(nextErr).length === 1 && nextErr.general) {
          delete nextErr.general;
        }
        return nextErr;
      });
    }
  };

  const addFinishField = (category = 'wood') => {
    setIsDirty(true);
    setFinishesList(prev => [
      ...prev,
      { id: Math.random().toString(36).slice(2, 9), category, value: '' }
    ]);
  };

  const removeFinishField = (idx) => {
    setIsDirty(true);
    setFinishesList(prev => {
      const next = prev.filter((_, i) => i !== idx);
      const updated = next.length > 0 ? next : [{ id: Math.random().toString(36).slice(2, 9), category: 'wood', value: '' }];

      const validItems = updated.filter(item => item.value && item.value.trim());
      const primaryItem = validItems[0];
      const matched = primaryItem ? finishesOptions.find(f => f.name === primaryItem.value || f.id === primaryItem.value) : null;

      setFormData(fPrev => ({
        ...fPrev,
        finish: matched ? matched.id : '',
        ...buildFinishCategoryFields(updated),
      }));

      return updated;
    });
  };

  const handleDimChange = (key, val) => {
    setIsDirty(true);
    setFormData(prev => ({ ...prev, [key]: val }));
    if (formErrors[key] || formErrors.general) {
      setFormErrors(prev => {
        const nextErr = { ...prev };
        delete nextErr[key];
        delete nextErr.general;
        return nextErr;
      });
    }
  };

  const handleImageAdd = (e) => {
    const files = Array.from(e.target.files || []);
    const newImgs = files.map(file => ({
      id: null,
      file,
      preview: URL.createObjectURL(file),
      image_url: null,
      isNew: true,
    }));
    setImages(prev => [...prev, ...newImgs]);
    e.target.value = '';
  };

  const handleImageRemove = async (img) => {
    if (img.id) {
      try {
        await api.delete(`/sample-images/${img.id}/`);
      } catch (err) {
        console.error('Failed to delete image', err);
      }
    }
    setImages(prev => prev.filter(i => i !== img));
  };

  const confirmDelete = async () => {
    if (!editingId) return;
    setSubmitting(true);
    try {
      await api.delete(`/samples/${editingId}/`);
      setShowDeleteConfirm(false);
      closeModal();
      fetchSamples();
    } catch (err) {
      console.error('Failed to delete sample:', err);
    } finally {
      setSubmitting(false);
    }
  };

  // ── Modal open/close ───────────────────────────────────────────────────────
  // (Now mapping to routing paths)

  const openCreateModal = () => {
    setFormErrors({});
    navigate('/samples/new');
  };

  const openEditModal = (sample) => {
    setFormErrors({});
    navigate(`/samples/${sample.id}`);
  };

  const closeModal = () => {
    setFormErrors({});
    setShowDeleteConfirm(false);
    navigate('/samples');
  };

  // ── Validation ─────────────────────────────────────────────────────────────

  const validateForm = () => {
    const errors = {};
    const hasRepeating = (str) => /(.)\1{3,}/i.test(str);
    const hasLongWord = (str) => /[^\s]{31,}/.test(str);

    // style_no
    const styleNo = (formData.style_no || '').trim();
    if (!styleNo) {
      errors.style_no = 'Style number is required.';
    } else if (styleNo.length < 2) {
      errors.style_no = 'Style number must be at least 2 characters.';
    } else if (styleNo.length > 50) {
      errors.style_no = 'Style number cannot exceed 50 characters.';
    } else if (!/^[A-Za-z0-9\-_/ ]+$/.test(styleNo)) {
      errors.style_no = 'Style number can only contain letters, numbers, hyphens, underscores, slashes, and spaces.';
    } else if (hasRepeating(styleNo)) {
      errors.style_no = 'Style number contains excessive repetitive characters.';
    } else {
      const duplicate = samples.find(s =>
        s.style_no &&
        s.style_no.trim().toLowerCase() === styleNo.toLowerCase() &&
        String(s.id) !== String(editingId || '')
      );
      if (duplicate) {
        errors.style_no = `Style No. '${styleNo}' already exists in Samples Catalog.`;
      }
    }

    // product_name
    const productName = (formData.product_name || '').trim();
    if (!productName) {
      errors.product_name = 'Product name is required.';
    } else if (productName.length < 2) {
      errors.product_name = 'Product name must be at least 2 characters.';
    } else if (productName.length > 100) {
      errors.product_name = 'Product name cannot exceed 100 characters.';
    } else if ((productName.match(/[A-Za-z]/g) || []).length < 2) {
      errors.product_name = 'Product name must contain at least 2 alphabetic characters.';
    } else if (hasRepeating(productName)) {
      errors.product_name = 'Product name contains excessive repetitive characters.';
    } else if (hasLongWord(productName)) {
      errors.product_name = 'Product name contains an excessively long word or gibberish.';
    }

    // material
    const materialJoined = materialsList.map(m => m.trim()).filter(Boolean).join('/');
    if (!materialJoined) {
      errors.material = 'At least one material is required.';
    } else if (materialJoined.length < 2) {
      errors.material = 'Material must be at least 2 characters.';
    } else if (materialJoined.length > 255) {
      errors.material = 'Material cannot exceed 255 characters.';
    } else if (hasRepeating(materialJoined)) {
      errors.material = 'Material contains excessive repetitive characters.';
    } else if (hasLongWord(materialJoined)) {
      errors.material = 'Material contains an excessively long word or gibberish.';
    }

    // finish_color
    const finishJoined = finishesList.map(f => (typeof f === 'string' ? f : f?.value || '').trim()).filter(Boolean).join(' / ');
    if (!finishJoined) {
      errors.finish_color = 'Please select a finish from the Finish Catalog.';
    } else if (finishJoined.length > 255) {
      errors.finish_color = 'Finish / Color cannot exceed 255 characters.';
    } else if (hasRepeating(finishJoined)) {
      errors.finish_color = 'Finish / Color contains excessive repetitive characters.';
    } else if (hasLongWord(finishJoined)) {
      errors.finish_color = 'Finish / Color contains an excessively long word or gibberish.';
    }

    // vendor_name
    const vendorName = (formData.vendor_name || '').trim();
    if (vendorName) {
      if (vendorName.length > 100) {
        errors.vendor_name = 'Vendor name cannot exceed 100 characters.';
      } else if (hasRepeating(vendorName)) {
        errors.vendor_name = 'Vendor name contains excessive repetitive characters.';
      } else if (hasLongWord(vendorName)) {
        errors.vendor_name = 'Vendor name contains an excessively long word or gibberish.';
      }
    }

    // cbm
    if (formData.cbm !== '' && formData.cbm !== null && formData.cbm !== undefined) {
      const cbmVal = parseFloat(formData.cbm);
      if (isNaN(cbmVal) || cbmVal <= 0) {
        errors.cbm = 'CBM must be a positive number greater than 0.';
      } else if (cbmVal > 100) {
        errors.cbm = 'CBM must be a realistic value between 0.0001 and 100.0000 m³.';
      } else if (String(formData.cbm).replace('.', '').length > 10) {
        errors.cbm = 'Ensure that there are no more than 10 digits in total.';
      }
    }

    // usd
    if (formData.usd !== '' && formData.usd !== null && formData.usd !== undefined) {
      const usdVal = parseFloat(formData.usd);
      if (isNaN(usdVal) || usdVal < 0) {
        errors.usd = 'Price (USD) must be a non-negative number.';
      } else if (usdVal > 999999.99) {
        errors.usd = 'Price (USD) must be a realistic amount up to $999,999.99.';
      } else if (String(formData.usd).replace('.', '').length > 12) {
        errors.usd = 'Ensure that there are no more than 12 digits in total.';
      }
    }

    // dimensions
    ['size_length', 'size_breadth', 'size_height'].forEach(dimKey => {
      const val = formData[dimKey];
      const dimLabel = dimKey.replace('size_', '');
      if (val !== '' && val !== null && val !== undefined) {
        const num = parseFloat(val);
        if (isNaN(num) || num <= 0) {
          errors[dimKey] = `${dimLabel} must be greater than 0.`;
        } else if (num < 0.1 || num > 9999.99) {
          errors[dimKey] = `${dimLabel} must be between 0.1 and 9999.9 cm.`;
        } else if (String(val).replace('.', '').length > 10) {
          errors[dimKey] = 'Ensure that there are no more than 10 digits in total.';
        }
      }
    });

    if (Object.keys(errors).length > 0) {
      errors.general = 'Please correct the highlighted errors below.';
      setFormErrors(errors);
      return false;
    }

    setFormErrors({});
    return true;
  };

  // ── Submit ─────────────────────────────────────────────────────────────────

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!validateForm()) {
      return;
    }

    setSubmitting(true);
    try {
      const materialJoined = materialsList.map(m => m.trim()).filter(Boolean).join('/');

      // Primary finish foreign key linking to Finish model
      const primaryFinishName = finishesList.map(f => (typeof f === 'string' ? f : f?.value || '').trim()).filter(Boolean)[0] || '';
      const matchedFinish = primaryFinishName
        ? finishesOptions.find(f => f.name === primaryFinishName || f.id === primaryFinishName || (f.name && f.name.toLowerCase() === primaryFinishName.toLowerCase()))
        : null;
      const finishId = matchedFinish ? matchedFinish.id : (finishesOptions.length > 0 ? '' : (formData.finish || ''));

      const updatedFormData = {
        ...formData,
        sample_id: formData.style_no || formData.sample_id || `SMP-${Date.now()}`,
        material: materialJoined,
        finish: finishId,
        ...buildFinishCategoryFields(finishesList),
      };

      const submitData = new FormData();
      Object.entries(updatedFormData).forEach(([k, v]) => {
        if ((k === 'buyer' || k === 'finish') && (v === '' || v === null)) {
          submitData.append(k, '');
        } else if (v !== '' && v !== null && v !== undefined) {
          submitData.append(k, v);
        }
      });

      let sampleId = editingId;
      if (editingId) {
        await api.patch(`/samples/${editingId}/`, submitData, {
          headers: { 'Content-Type': 'multipart/form-data' },
        });
      } else {
        const res = await api.post('/samples/', submitData, {
          headers: { 'Content-Type': 'multipart/form-data' },
        });
        sampleId = res.data.id;
      }

      // Upload any new images
      const newImages = images.filter(i => i.isNew && i.file);
      for (const img of newImages) {
        const imgData = new FormData();
        imgData.append('sample', sampleId);
        imgData.append('image', img.file);
        await api.post('/sample-images/', imgData, {
          headers: { 'Content-Type': 'multipart/form-data' },
        });
      }

      if (currentDraftId) clearDraft(currentDraftId);
      setIsDirty(false);
      closeModal();
      fetchSamples();
    } catch (err) {
      console.error('Submit error', err);
      const data = err.response?.data;
      if (data && typeof data === 'object') {
        const newErrors = {};
        Object.entries(data).forEach(([key, val]) => {
          if (Array.isArray(val)) {
            newErrors[key] = val.join(' ');
          } else if (typeof val === 'string') {
            newErrors[key] = val;
          }
        });
        if (data.detail) {
          newErrors.general = data.detail;
        } else if (data.non_field_errors) {
          newErrors.general = Array.isArray(data.non_field_errors) ? data.non_field_errors.join(' ') : data.non_field_errors;
        } else if (Object.keys(newErrors).length > 0) {
          newErrors.general = 'Please correct the highlighted errors below.';
        } else {
          newErrors.general = 'Failed to save sample. Please check your inputs.';
        }
        setFormErrors(newErrors);
      } else {
        setFormErrors({ general: 'Failed to save sample. Please check your inputs.' });
      }
    } finally {
      setSubmitting(false);
    }
  };

  // ── Render ─────────────────────────────────────────────────────────────────

  return (
    <div>
      {id ? (
        <div style={{ padding: '1rem', backgroundColor: '#f8fafc', minHeight: 'calc(100vh - 64px)' }}>
          <style>{`
            @media (max-width: 768px) {
              .sample-action-btns {
                flex-direction: column-reverse !important;
                width: 100% !important;
              }
              .sample-action-btns button {
                width: 100% !important;
                justify-content: center !important;
                padding: 0.8rem 1rem !important;
              }
            }
          `}</style>
          {/* Header with Back Button and Title (Daily Issue style) */}
          <div style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            marginBottom: '1.5rem',
            flexWrap: 'wrap',
            gap: '1rem'
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.85rem' }}>
              <button
                type="button"
                onClick={() => {
                  if (confirmExit('/samples')) closeModal();
                }}
                style={{
                  width: '38px',
                  height: '38px',
                  borderRadius: '10px',
                  border: '1px solid #cbd5e1',
                  backgroundColor: '#ffffff',
                  color: '#334155',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  cursor: 'pointer',
                  transition: 'all 0.15s ease'
                }}
                title="Back to Samples Catalog"
              >
                <ArrowLeft size={20} />
              </button>
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                  <span style={{ fontSize: '0.8rem', fontWeight: 700, color: '#8b5a2b', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                    Samples Catalog
                  </span>
                </div>
                <h1 style={{ margin: 0, fontSize: '1.6rem', fontWeight: 800, color: '#0f172a' }}>
                  {editingId ? `Edit Sample (${formData.style_no || 'Draft'})` : 'Create New Sample'}
                </h1>
              </div>
            </div>
          </div>

          {/* Form Container (Full Width across desktop) */}
          <div style={{
            backgroundColor: '#ffffff',
            borderRadius: '16px',
            border: '1px solid #e2e8f0',
            boxShadow: '0 1px 3px rgba(0,0,0,0.05)',
            padding: '1.75rem',
            width: '100%',
            boxSizing: 'border-box'
          }}>
            <form id="sample-form" onSubmit={handleSubmit} noValidate style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
              {formErrors.general && (
                <div style={{
                  backgroundColor: '#fef2f2',
                  border: '1.5px solid #fca5a5',
                  borderRadius: '12px',
                  padding: '0.85rem 1.15rem',
                  color: '#991b1b',
                  fontSize: '0.9rem',
                  fontWeight: 600,
                  display: 'flex',
                  alignItems: 'center',
                  gap: '0.6rem'
                }}>
                  <AlertCircle size={20} color="#dc2626" style={{ flexShrink: 0 }} />
                  <span>{formErrors.general}</span>
                </div>
              )}

              {/* Row 1: Core Identifiers (3-columns across desktop) */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '1.25rem' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 700, color: formErrors.style_no ? '#dc2626' : '#334155', marginBottom: '6px' }}>
                    Style No. *
                  </label>
                  <input
                    required
                    type="text"
                    name="style_no"
                    className="form-input"
                    value={formData.style_no}
                    onChange={handleChange}
                    placeholder="e.g. STY-204"
                    style={{
                      width: '100%',
                      padding: '0.65rem 0.85rem',
                      borderRadius: '8px',
                      border: formErrors.style_no ? '1.5px solid #dc2626' : '1px solid #cbd5e1',
                      backgroundColor: formErrors.style_no ? '#fff5f5' : '#ffffff',
                      fontWeight: 700,
                      boxSizing: 'border-box'
                    }}
                  />
                  {formErrors.style_no && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#dc2626', fontSize: '0.78rem', marginTop: '4px' }}>
                      <AlertCircle size={14} style={{ flexShrink: 0 }} />
                      <span>{formErrors.style_no}</span>
                    </div>
                  )}
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 700, color: formErrors.product_name ? '#dc2626' : '#334155', marginBottom: '6px' }}>
                    Product Name *
                  </label>
                  <input
                    required
                    type="text"
                    name="product_name"
                    className="form-input"
                    value={formData.product_name}
                    onChange={handleChange}
                    placeholder="e.g. Walnut Dining Table"
                    style={{
                      width: '100%',
                      padding: '0.65rem 0.85rem',
                      borderRadius: '8px',
                      border: formErrors.product_name ? '1.5px solid #dc2626' : '1px solid #cbd5e1',
                      backgroundColor: formErrors.product_name ? '#fff5f5' : '#ffffff',
                      boxSizing: 'border-box'
                    }}
                  />
                  {formErrors.product_name && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#dc2626', fontSize: '0.78rem', marginTop: '4px' }}>
                      <AlertCircle size={14} style={{ flexShrink: 0 }} />
                      <span>{formErrors.product_name}</span>
                    </div>
                  )}
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 700, color: formErrors.buyer ? '#dc2626' : '#334155', marginBottom: '6px' }}>
                    Buyer
                  </label>
                  <CustomSelect
                    name="buyer"
                    value={formData.buyer}
                    onChange={handleChange}
                    searchable={true}
                    searchPlaceholder="Search buyer..."
                    options={[
                      { value: '', label: 'Select Buyer...' },
                      ...buyers.map(b => ({ value: b.id, label: b.code ? `${b.name} (${b.code})` : b.name }))
                    ]}
                    placeholder="Select Buyer..."
                  />
                  {formErrors.buyer && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#dc2626', fontSize: '0.78rem', marginTop: '4px' }}>
                      <AlertCircle size={14} style={{ flexShrink: 0 }} />
                      <span>{formErrors.buyer}</span>
                    </div>
                  )}
                </div>
              </div>

              {/* Product Description */}
              <div style={{ marginTop: '0.85rem' }}>
                <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 700, color: '#334155', marginBottom: '6px' }}>
                  Product Description
                </label>
                <textarea
                  name="description"
                  className="form-input"
                  rows={2}
                  value={formData.description || ''}
                  onChange={handleChange}
                  placeholder="Detailed product description, design characteristics, wood grain or joinery notes..."
                  style={{
                    width: '100%',
                    padding: '0.65rem 0.85rem',
                    borderRadius: '8px',
                    border: '1px solid #cbd5e1',
                    backgroundColor: '#ffffff',
                    boxSizing: 'border-box',
                    resize: 'vertical',
                    fontFamily: 'inherit'
                  }}
                />
              </div>

              {/* Row 2: Commercial & Logistics (4-columns across desktop) */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '1.25rem' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 700, color: formErrors.usd ? '#dc2626' : '#334155', marginBottom: '6px' }}>
                    Price (USD)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    name="usd"
                    className="form-input"
                    value={formData.usd}
                    onChange={handleChange}
                    placeholder="0.00"
                    style={{
                      width: '100%',
                      padding: '0.65rem 0.85rem',
                      borderRadius: '8px',
                      border: formErrors.usd ? '1.5px solid #dc2626' : '1px solid #cbd5e1',
                      backgroundColor: formErrors.usd ? '#fff5f5' : '#ffffff',
                      boxSizing: 'border-box'
                    }}
                  />
                  {formErrors.usd && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#dc2626', fontSize: '0.78rem', marginTop: '4px' }}>
                      <AlertCircle size={14} style={{ flexShrink: 0 }} />
                      <span>{formErrors.usd}</span>
                    </div>
                  )}
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 700, color: formErrors.cbm ? '#dc2626' : '#334155', marginBottom: '6px' }}>
                    CBM
                  </label>
                  <input
                    type="number"
                    step="0.0001"
                    name="cbm"
                    className="form-input"
                    value={formData.cbm}
                    onChange={handleChange}
                    placeholder="0.0000"
                    style={{
                      width: '100%',
                      padding: '0.65rem 0.85rem',
                      borderRadius: '8px',
                      border: formErrors.cbm ? '1.5px solid #dc2626' : '1px solid #cbd5e1',
                      backgroundColor: formErrors.cbm ? '#fff5f5' : '#ffffff',
                      boxSizing: 'border-box'
                    }}
                  />
                  {formErrors.cbm && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#dc2626', fontSize: '0.78rem', marginTop: '4px' }}>
                      <AlertCircle size={14} style={{ flexShrink: 0 }} />
                      <span>{formErrors.cbm}</span>
                    </div>
                  )}
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 700, color: formErrors.vendor_name ? '#dc2626' : '#334155', marginBottom: '6px' }}>
                    Vendor Name
                  </label>
                  <input
                    type="text"
                    name="vendor_name"
                    className="form-input"
                    value={formData.vendor_name}
                    onChange={handleChange}
                    placeholder="e.g. Raj Artisans"
                    style={{
                      width: '100%',
                      padding: '0.65rem 0.85rem',
                      borderRadius: '8px',
                      border: formErrors.vendor_name ? '1.5px solid #dc2626' : '1px solid #cbd5e1',
                      backgroundColor: formErrors.vendor_name ? '#fff5f5' : '#ffffff',
                      boxSizing: 'border-box'
                    }}
                  />
                  {formErrors.vendor_name && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#dc2626', fontSize: '0.78rem', marginTop: '4px' }}>
                      <AlertCircle size={14} style={{ flexShrink: 0 }} />
                      <span>{formErrors.vendor_name}</span>
                    </div>
                  )}
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 700, color: '#334155', marginBottom: '6px' }}>
                    Remark / Production Note
                  </label>
                  <input
                    type="text"
                    name="remark"
                    className="form-input"
                    value={formData.remark}
                    onChange={handleChange}
                    placeholder="Any special remarks or specifications..."
                    style={{
                      width: '100%',
                      padding: '0.65rem 0.85rem',
                      borderRadius: '8px',
                      border: '1px solid #cbd5e1',
                      backgroundColor: '#ffffff',
                      boxSizing: 'border-box'
                    }}
                  />
                </div>
              </div>

              {/* Row 3: Dynamic Multi-Value Attributes (Side by Side 2-Columns) */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: '1.25rem' }}>
                {/* Col 1: Material(s) */}
                <div style={{
                  padding: '1rem 1.15rem',
                  borderRadius: '12px',
                  border: formErrors.material ? '1.5px solid #dc2626' : '1px solid #e2e8f0',
                  backgroundColor: formErrors.material ? '#fff5f5' : '#fafaf9'
                }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.65rem' }}>
                    <label style={{ fontSize: '0.85rem', fontWeight: 700, color: '#334155', margin: 0 }}>
                      Material(s) *
                    </label>
                    <button
                      type="button"
                      onClick={addMaterialField}
                      style={{
                        padding: '0.3rem 0.65rem',
                        fontSize: '0.78rem',
                        fontWeight: 600,
                        borderRadius: '6px',
                        border: '1px solid #cbd5e1',
                        backgroundColor: '#ffffff',
                        color: '#8b5a2b',
                        cursor: 'pointer'
                      }}
                    >
                      + Add Material
                    </button>
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                    {materialsList.map((mat, idx) => (
                      <div key={idx} style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                        <input
                          required={idx === 0}
                          type="text"
                          className="form-input"
                          value={mat}
                          onChange={e => handleMaterialItemChange(idx, e.target.value)}
                          placeholder={`Material ${idx + 1} (e.g. ${idx === 0 ? 'Mango' : 'Silk'})`}
                          style={{
                            width: '100%',
                            padding: '0.6rem 0.8rem',
                            borderRadius: '6px',
                            border: formErrors.material ? '1.5px solid #dc2626' : '1px solid #cbd5e1',
                            backgroundColor: '#ffffff',
                            boxSizing: 'border-box'
                          }}
                        />
                        {materialsList.length > 1 && (
                          <button
                            type="button"
                            onClick={() => removeMaterialField(idx)}
                            style={{ background: 'none', border: 'none', color: '#ef4444', cursor: 'pointer', padding: '0.2rem' }}
                            title="Remove Material"
                          >
                            <X size={18} />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                  {formErrors.material && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#dc2626', fontSize: '0.78rem', marginTop: '6px' }}>
                      <AlertCircle size={14} style={{ flexShrink: 0 }} />
                      <span>{formErrors.material}</span>
                    </div>
                  )}
                </div>

                {/* Col 2: Finishes & Coatings Catalog */}
                <div style={{
                  padding: '1.1rem 1.25rem',
                  borderRadius: '12px',
                  border: formErrors.finish_color ? '1.5px solid #dc2626' : '1px solid #e2e8f0',
                  backgroundColor: formErrors.finish_color ? '#fff5f5' : '#fafaf9'
                }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.65rem', flexWrap: 'wrap', gap: '8px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                      <label style={{ fontSize: '0.85rem', fontWeight: 700, color: '#334155', margin: 0 }}>
                        Finishes & Coatings Catalog *
                      </label>
                      <a
                        href="/finishing"
                        target="_blank"
                        rel="noopener noreferrer"
                        style={{
                          fontSize: '0.73rem',
                          color: '#8b5a2b',
                          textDecoration: 'none',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '3px',
                          fontWeight: 600,
                          backgroundColor: '#fdf8f5',
                          padding: '2px 8px',
                          borderRadius: '6px',
                          border: '1px solid #ebd8c8'
                        }}
                        title="Open Finish Section in new tab to add or manage finishes in class Finish(models.Model)"
                      >
                        <span>Finishing Section ↗</span>
                      </a>
                    </div>
                    <span style={{ fontSize: '0.75rem', color: '#64748b' }}>
                      Add finish types applicable to this sample:
                    </span>
                  </div>

                  {/* Add Finish Category Buttons Bar */}
                  <div style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '0.45rem',
                    flexWrap: 'wrap',
                    padding: '0.55rem 0.65rem',
                    backgroundColor: '#ffffff',
                    borderRadius: '8px',
                    border: '1px solid #e2e8f0',
                    marginBottom: '0.85rem'
                  }}>
                    <span style={{ fontSize: '0.75rem', fontWeight: 750, color: '#64748b', marginRight: '3px' }}>
                      + Add:
                    </span>
                    {Object.values(FINISH_CATEGORIES_CONFIG).map(cat => {
                      const Icon = cat.icon;
                      return (
                        <button
                          key={cat.id}
                          type="button"
                          onClick={() => addFinishField(cat.id)}
                          style={{
                            padding: '4px 9px',
                            fontSize: '0.75rem',
                            fontWeight: 700,
                            borderRadius: '6px',
                            border: `1px solid ${cat.border}`,
                            backgroundColor: cat.bg,
                            color: cat.color,
                            cursor: 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '4px',
                            transition: 'all 0.15s ease'
                          }}
                          onMouseEnter={e => e.currentTarget.style.filter = 'brightness(0.96)'}
                          onMouseLeave={e => e.currentTarget.style.filter = 'none'}
                          title={`Add ${cat.label} field to sample`}
                        >
                          <Icon size={13} />
                          <span>+ {cat.label}</span>
                        </button>
                      );
                    })}
                  </div>

                  {finishesOptions.length === 0 && (
                    <div style={{ padding: '8px 12px', background: '#fffbeb', border: '1px solid #fef3c7', borderRadius: '8px', fontSize: '0.78rem', color: '#92400e', marginBottom: '8px' }}>
                      No registered finishes found in Finish Catalog. Please add finishes in the <a href="/finishing" target="_blank" rel="noopener noreferrer" style={{ color: '#8b5a2b', fontWeight: 700 }}>Finishing Section</a>.
                    </div>
                  )}

                  {/* Finishes Input List */}
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '0.55rem' }}>
                    {finishesList.map((finItem, idx) => {
                      const currentVal = typeof finItem === 'string' ? finItem : (finItem?.value || '');
                      const currentCat = typeof finItem === 'string' ? detectFinishCategory(currentVal, finishesOptions) : (finItem?.category || 'wood');
                      const catConfig = FINISH_CATEGORIES_CONFIG[currentCat] || FINISH_CATEGORIES_CONFIG.wood;
                      const CatIcon = catConfig.icon;

                      const catOptions = getOptionsForCategory(currentCat);
                      const isCustomOrLegacy = currentVal && !finishesOptions.some(f => f.name === currentVal || f.id === currentVal);
                      const optionsForField = isCustomOrLegacy
                        ? [
                            catOptions[0],
                            { value: currentVal, label: `${currentVal} (Unregistered / Custom)`, badge: 'Custom' },
                            ...catOptions.slice(1)
                          ]
                        : catOptions;

                      return (
                        <div
                          key={finItem?.id || idx}
                          style={{
                            display: 'flex',
                            gap: '0.5rem',
                            alignItems: 'center',
                            backgroundColor: '#ffffff',
                            padding: '6px 8px',
                            borderRadius: '8px',
                            border: '1px solid #e5e7eb'
                          }}
                        >
                          {/* Category Badge & Switcher */}
                          <div style={{ position: 'relative', flexShrink: 0 }}>
                            <select
                              value={currentCat}
                              onChange={e => handleFinishCategoryChange(idx, e.target.value)}
                              style={{
                                appearance: 'none',
                                WebkitAppearance: 'none',
                                padding: '5px 22px 5px 22px',
                                fontSize: '0.74rem',
                                fontWeight: 750,
                                borderRadius: '6px',
                                border: `1.5px solid ${catConfig.border}`,
                                backgroundColor: catConfig.bg,
                                color: catConfig.color,
                                cursor: 'pointer',
                                outline: 'none',
                                lineHeight: 1.2
                              }}
                              title="Click to switch finish category (Wood, Metal, Marble, Fabric, Plastic)"
                            >
                              {Object.values(FINISH_CATEGORIES_CONFIG).map(c => (
                                <option key={c.id} value={c.id}>
                                  {c.shortLabel}
                                </option>
                              ))}
                              <option value="all">All</option>
                            </select>
                            <span style={{
                              position: 'absolute',
                              left: '6px',
                              top: '50%',
                              transform: 'translateY(-50%)',
                              pointerEvents: 'none',
                              display: 'flex',
                              alignItems: 'center',
                              color: catConfig.color
                            }}>
                              <CatIcon size={12} />
                            </span>
                            <span style={{
                              position: 'absolute',
                              right: '6px',
                              top: '50%',
                              transform: 'translateY(-50%)',
                              pointerEvents: 'none',
                              fontSize: '0.62rem',
                              color: catConfig.color
                            }}>
                              
                            </span>
                          </div>

                          {/* Catalog Dropdown */}
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <CustomSelect
                              value={currentVal}
                              onChange={(e, val) => handleFinishItemChange(idx, val !== undefined ? val : (e?.target ? e.target.value : e))}
                              options={optionsForField}
                              placeholder={catConfig.placeholder}
                              searchable={true}
                              searchPlaceholder={`Search ${catConfig.label.toLowerCase()}...`}
                            />
                          </div>

                          {/* Remove button */}
                          {finishesList.length > 1 && (
                            <button
                              type="button"
                              onClick={() => removeFinishField(idx)}
                              style={{
                                background: '#fee2e2',
                                border: '1px solid #fecaca',
                                color: '#dc2626',
                                cursor: 'pointer',
                                padding: '5px',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                borderRadius: '6px',
                                flexShrink: 0
                              }}
                              title={`Remove this ${catConfig.label}`}
                            >
                              <X size={15} />
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {formErrors.finish_color && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#dc2626', fontSize: '0.78rem', marginTop: '6px' }}>
                      <AlertCircle size={14} style={{ flexShrink: 0 }} />
                      <span>{formErrors.finish_color}</span>
                    </div>
                  )}
                </div>
              </div>

              {/* Row 4: Dimensions (cm inputs + auto-calculated inches side by side) */}
              <div style={{
                border: '1px solid #e2e8f0',
                borderRadius: '12px',
                padding: '1rem 1.25rem',
                backgroundColor: '#fafaf9'
              }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.65rem' }}>
                  <label style={{ fontSize: '0.85rem', fontWeight: 700, color: '#334155', margin: 0 }}>
                    📐 Dimensions
                  </label>
                  <span style={{ fontSize: '0.75rem', color: '#64748b' }}>Enter in centimeters (cm); auto-converts to inches</span>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '1.25rem', alignItems: 'center' }}>
                  <SizeGroup
                    label="Size (cm)"
                    prefix="size"
                    values={formData}
                    onChange={handleDimChange}
                    errors={formErrors}
                  />
                  <div style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(3, 1fr)',
                    gap: '0.75rem',
                    backgroundColor: '#ffffff',
                    border: '1px solid #e2e8f0',
                    padding: '0.65rem 1rem',
                    borderRadius: '8px'
                  }}>
                    <div>
                      <span style={{ color: '#64748b', display: 'block', fontSize: '0.72rem', fontWeight: 600 }}>Length (in)</span>
                      <strong style={{ color: '#0f172a', fontSize: '0.92rem' }}>
                        {formData.size_length ? (parseFloat(formData.size_length) / 2.54).toFixed(2) + ' in' : '—'}
                      </strong>
                    </div>
                    <div style={{ borderLeft: '1px solid #f1f5f9', paddingLeft: '0.75rem' }}>
                      <span style={{ color: '#64748b', display: 'block', fontSize: '0.72rem', fontWeight: 600 }}>Breadth (in)</span>
                      <strong style={{ color: '#0f172a', fontSize: '0.92rem' }}>
                        {formData.size_breadth ? (parseFloat(formData.size_breadth) / 2.54).toFixed(2) + ' in' : '—'}
                      </strong>
                    </div>
                    <div style={{ borderLeft: '1px solid #f1f5f9', paddingLeft: '0.75rem' }}>
                      <span style={{ color: '#64748b', display: 'block', fontSize: '0.72rem', fontWeight: 600 }}>Height (in)</span>
                      <strong style={{ color: '#0f172a', fontSize: '0.92rem' }}>
                        {formData.size_height ? (parseFloat(formData.size_height) / 2.54).toFixed(2) + ' in' : '—'}
                      </strong>
                    </div>
                  </div>
                </div>
              </div>

              {/* Row 5: Product Images (Compact Inline Row) */}
              <div style={{
                border: '1px solid #e2e8f0',
                borderRadius: '12px',
                padding: '1rem 1.25rem',
                backgroundColor: '#fafaf9'
              }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.65rem' }}>
                  <label style={{ fontSize: '0.85rem', fontWeight: 700, color: '#334155', display: 'flex', alignItems: 'center', gap: '0.4rem', margin: 0 }}>
                    <ImageIcon size={16} color="#8b5a2b" />
                    <span>Product Images ({images.length})</span>
                  </label>
                  <span style={{ fontSize: '0.75rem', color: '#64748b' }}>Upload sample photos or sketches</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '1rem', flexWrap: 'wrap' }}>
                  <label
                    className="image-upload-zone"
                    style={{
                      margin: 0,
                      padding: '0.65rem 1.25rem',
                      minHeight: '76px',
                      height: '76px',
                      boxSizing: 'border-box',
                      borderRadius: '10px',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      cursor: 'pointer'
                    }}
                  >
                    <Upload size={18} />
                    <span style={{ fontWeight: 600, fontSize: '0.82rem' }}>Click or drag to add images</span>
                    <input
                      type="file"
                      accept="image/*"
                      multiple
                      style={{ display: 'none' }}
                      onChange={handleImageAdd}
                    />
                  </label>
                  {images.length > 0 && (
                    <ImageGrid
                      images={images}
                      onRemove={handleImageRemove}
                      onPreview={(idx) => setLightboxIndex(idx)}
                    />
                  )}
                </div>
              </div>

              {/* Bottom Action Buttons (like Daily Issue Entry) */}
              <div style={{
                marginTop: '0.5rem',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                paddingTop: '1.25rem',
                borderTop: '1px solid #f1f5f9',
                flexWrap: 'wrap',
                gap: '1rem'
              }}>
                <div>
                  {editingId && isAdmin && (
                    <button
                      type="button"
                      onClick={() => setShowDeleteConfirm(true)}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '0.4rem',
                        backgroundColor: '#fef2f2',
                        color: '#ef4444',
                        border: '1px solid #fca5a5',
                        padding: '0.65rem 1.2rem',
                        borderRadius: '8px',
                        fontWeight: 600,
                        fontSize: '0.88rem',
                        cursor: 'pointer'
                      }}
                    >
                      <Trash2 size={16} /> Delete Sample
                    </button>
                  )}
                </div>

                <div className="sample-action-btns" style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    onClick={() => {
                      if (confirmExit('/samples')) closeModal();
                    }}
                    style={{
                      padding: '0.65rem 1.25rem',
                      borderRadius: '8px',
                      border: '1px solid #cbd5e1',
                      backgroundColor: '#ffffff',
                      color: '#475569',
                      fontWeight: 600,
                      fontSize: '0.88rem',
                      cursor: 'pointer'
                    }}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSaveDraft()}
                    style={{
                      padding: '0.65rem 1.25rem',
                      borderRadius: '8px',
                      border: '1px solid #8b5a2b',
                      backgroundColor: '#ffffff',
                      color: '#8b5a2b',
                      fontWeight: 700,
                      fontSize: '0.88rem',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '0.4rem',
                      cursor: 'pointer'
                    }}
                  >
                    <FileText size={16} /> Save as Draft
                  </button>
                  <button
                    type="submit"
                    disabled={submitting}
                    style={{
                      padding: '0.65rem 1.6rem',
                      borderRadius: '8px',
                      border: 'none',
                      backgroundColor: '#8b5a2b',
                      color: '#ffffff',
                      fontWeight: 700,
                      fontSize: '0.88rem',
                      cursor: submitting ? 'not-allowed' : 'pointer',
                      opacity: submitting ? 0.7 : 1,
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '0.5rem',
                      boxShadow: '0 2px 4px rgba(139, 90, 43, 0.2)'
                    }}
                  >
                    <span>{submitting ? 'Saving Sample...' : (editingId ? 'Save Sample Changes' : 'Confirm & Create Sample')}</span>
                  </button>
                </div>
              </div>
            </form>
          </div>

          {/* Delete Confirmation Modal */}
          {showDeleteConfirm && (
            <div style={{
              position: 'fixed',
              top: 0, left: 0, right: 0, bottom: 0,
              backgroundColor: 'rgba(0,0,0,0.5)',
              zIndex: 99999,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '1rem'
            }}>
              <div style={{
                backgroundColor: '#ffffff',
                borderRadius: '20px',
                padding: '1.75rem',
                maxWidth: '420px',
                width: '100%',
                boxShadow: '0 20px 40px rgba(0,0,0,0.2)',
                textAlign: 'center'
              }}>
                <div style={{
                  width: '56px', height: '56px', borderRadius: '50%',
                  backgroundColor: '#fee2e2', color: '#dc2626',
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  margin: '0 auto 1.25rem auto'
                }}>
                  <Trash2 size={26} />
                </div>
                <h3 style={{ margin: '0 0 0.5rem 0', fontSize: '1.25rem', fontWeight: 700, color: '#1c1917' }}>Delete Sample?</h3>
                <p style={{ margin: '0 0 1.5rem 0', fontSize: '0.9rem', color: '#78716c', lineHeight: 1.5 }}>
                  Are you sure you want to delete <strong>{formData.style_no || formData.product_name}</strong>? This action cannot be undone.
                </p>
                <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'center' }}>
                  <button
                    type="button"
                    onClick={() => setShowDeleteConfirm(false)}
                    className="btn-secondary"
                    style={{ flex: 1, padding: '0.65rem 1rem' }}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={confirmDelete}
                    style={{
                      flex: 1,
                      backgroundColor: '#dc2626',
                      color: '#ffffff',
                      border: 'none',
                      borderRadius: '10px',
                      padding: '0.65rem 1rem',
                      fontWeight: 700,
                      cursor: 'pointer'
                    }}
                  >
                    {submitting ? 'Deleting...' : 'Yes, Delete'}
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Lightbox for previewing sample images */}
          {lightboxIndex !== null && (
            <Lightbox
              images={images}
              startIndex={lightboxIndex}
              onClose={() => setLightboxIndex(null)}
            />
          )}
        </div>
      ) : (
        <>
          <style>{`
            @media (max-width: 768px) {
              .samples-header-actions {
                width: 100% !important;
                display: flex !important;
                gap: 0.5rem !important;
              }

              .samples-header-actions button {
                flex: 1 !important;
                justify-content: center !important;
              }

              .samples-filter-bar-inner {
                flex-direction: column !important;
                align-items: stretch !important;
                gap: 0.5rem !important;
              }

              .samples-filter-search-wrap {
                max-width: 100% !important;
                width: 100% !important;
                height: 42px !important;
                max-height: 42px !important;
                flex: none !important;
                box-sizing: border-box !important;
              }

              .samples-filter-dropdowns-wrap {
                width: 100% !important;
                display: flex !important;
                gap: 0.5rem !important;
              }

              .samples-filter-dropdowns-wrap select,
              .samples-filter-dropdowns-wrap input {
                flex: 1 !important;
                min-width: 0 !important;
                width: 100% !important;
              }

              .samples-orderby-wrap {
                width: 100% !important;
                margin-left: 0 !important;
              }

              .samples-orderby-wrap > div {
                width: 100% !important;
              }
            }
          `}</style>

          {/* Page Header (animated: both always in DOM, height via grid-template-rows) */}

          {/* Selection Toolbar — collapses to 0 height when not in selectionMode */}
          <div style={{
            display: 'grid',
            gridTemplateRows: selectionMode ? '1fr' : '0fr',
            transition: 'grid-template-rows 220ms cubic-bezier(0.22, 1, 0.36, 1)',
          }}>
            <div style={{ overflow: 'hidden' }}>
              <div style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '0.75rem 1.25rem',
                borderRadius: '16px',
                backgroundColor: '#0f172a',
                marginBottom: '1rem',
                gap: '1rem',
                flexWrap: 'wrap',
                opacity: selectionMode ? 1 : 0,
                transform: selectionMode ? 'translateY(0)' : 'translateY(-14px)',
                transition: 'opacity 200ms cubic-bezier(0.22, 1, 0.36, 1), transform 220ms cubic-bezier(0.22, 1, 0.36, 1)',
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '1rem' }}>
                  {/* Close button — immediate */}
                  <button
                    type="button"
                    onClick={exitSelectionMode}
                    style={{
                      background: 'rgba(255,255,255,0.12)',
                      border: 'none',
                      borderRadius: '50%',
                      width: '36px',
                      height: '36px',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      cursor: 'pointer',
                      color: '#ffffff',
                      flexShrink: 0,
                      opacity: selectionMode ? 1 : 0,
                      transition: 'opacity 160ms cubic-bezier(0.22, 1, 0.36, 1)',
                      transitionDelay: selectionMode ? '0ms' : '0ms',
                    }}
                  >
                    <X size={18} />
                  </button>
                  {/* Count label */}
                  <span style={{
                    color: '#ffffff',
                    fontWeight: 800,
                    fontSize: '1.05rem',
                    opacity: selectionMode ? 1 : 0,
                    transition: 'opacity 160ms cubic-bezier(0.22, 1, 0.36, 1)',
                    transitionDelay: selectionMode ? '20ms' : '0ms',
                  }}>
                    {selectedRowIds.size > 0 ? `${selectedRowIds.size} selected` : 'Select samples'}
                  </span>
                </div>
                <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center' }}>
                  {/* Select All — stagger 50ms */}
                  <button
                    type="button"
                    onClick={() => setSelectedRowIds(
                      selectedRowIds.size === filtered.length && filtered.length > 0
                        ? new Set()
                        : new Set(filtered.map(s => s.id))
                    )}
                    style={{
                      background: 'rgba(255,255,255,0.12)',
                      border: '1px solid rgba(255,255,255,0.2)',
                      borderRadius: '10px',
                      padding: '0.45rem 1rem',
                      color: '#ffffff',
                      fontWeight: 700,
                      fontSize: '0.85rem',
                      cursor: 'pointer',
                      opacity: selectionMode ? 1 : 0,
                      transform: selectionMode ? 'translateY(0)' : 'translateY(-6px)',
                      transition: 'opacity 160ms cubic-bezier(0.22, 1, 0.36, 1), transform 160ms cubic-bezier(0.22, 1, 0.36, 1)',
                      transitionDelay: selectionMode ? '50ms' : '0ms',
                    }}
                  >
                    {selectedRowIds.size === filtered.length && filtered.length > 0 ? 'Deselect All' : 'Select All'}
                  </button>
                  {/* Export — stagger 100ms */}
                  <button
                    type="button"
                    onClick={handleExportSelectedExcel}
                    disabled={selectedRowIds.size === 0 || exportingExcel}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '0.5rem',
                      background: selectedRowIds.size > 0 ? '#2563eb' : 'rgba(255,255,255,0.08)',
                      border: 'none',
                      borderRadius: '10px',
                      padding: '0.45rem 1.1rem',
                      color: '#ffffff',
                      fontWeight: 700,
                      fontSize: '0.85rem',
                      cursor: selectedRowIds.size > 0 ? 'pointer' : 'not-allowed',
                      opacity: selectionMode ? (selectedRowIds.size === 0 ? 0.5 : 1) : 0,
                      transform: selectionMode ? 'translateY(0)' : 'translateY(-6px)',
                      transition: 'opacity 160ms cubic-bezier(0.22, 1, 0.36, 1), transform 160ms cubic-bezier(0.22, 1, 0.36, 1), background 150ms ease',
                      transitionDelay: selectionMode ? '100ms' : '0ms',
                    }}
                  >
                    <Download size={15} />
                    {exportingExcel ? 'Exporting...' : 'Export Excel'}
                  </button>
                  {/* Delete — stagger 150ms, only when items selected */}
                  {isAdmin && (
                    <button
                      type="button"
                      onClick={() => setShowBulkDeleteConfirm(true)}
                      disabled={selectedRowIds.size === 0}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '0.5rem',
                        background: selectedRowIds.size > 0 ? 'rgba(239,68,68,0.18)' : 'rgba(255,255,255,0.05)',
                        border: selectedRowIds.size > 0 ? '1px solid rgba(239,68,68,0.5)' : '1px solid rgba(255,255,255,0.1)',
                        borderRadius: '10px',
                        padding: '0.45rem 1.1rem',
                        color: selectedRowIds.size > 0 ? '#fca5a5' : 'rgba(255,255,255,0.3)',
                        fontWeight: 700,
                        fontSize: '0.85rem',
                        cursor: selectedRowIds.size > 0 ? 'pointer' : 'not-allowed',
                        opacity: selectionMode ? 1 : 0,
                        transform: selectionMode ? 'translateY(0)' : 'translateY(-6px)',
                        transition: 'opacity 160ms cubic-bezier(0.22, 1, 0.36, 1), transform 160ms cubic-bezier(0.22, 1, 0.36, 1), background 150ms ease',
                        transitionDelay: selectionMode ? '150ms' : '0ms',
                      }}
                    >
                      <Trash2 size={15} />
                      Delete
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Normal Header — collapses to 0 height when selectionMode is active */}
          <div style={{
            display: 'grid',
            gridTemplateRows: selectionMode ? '0fr' : '1fr',
            transition: 'grid-template-rows 220ms cubic-bezier(0.22, 1, 0.36, 1)',
          }}>
            <div style={{ overflow: 'hidden' }}>
              <div className="page-header" style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: '0.75rem',
                padding: '0 0.5rem 1rem',
                opacity: selectionMode ? 0 : 1,
                transform: selectionMode ? 'translateY(-10px)' : 'translateY(0)',
                transition: 'opacity 180ms cubic-bezier(0.22, 1, 0.36, 1), transform 220ms cubic-bezier(0.22, 1, 0.36, 1)',
              }}>
                <h2 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: '0.6rem', fontSize: '1.45rem', fontWeight: 700, color: '#0f172a' }}>
                  <Package size={26} color="#dc2626" style={{ flexShrink: 0 }} /> Samples Catalog
                </h2>
                <div className="samples-header-actions" style={{ display: 'flex', gap: '0.65rem', alignItems: 'center', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    onClick={enterSelectionMode}
                    className="btn-secondary"
                    style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', fontWeight: 600, fontSize: '0.85rem', cursor: 'pointer', borderRadius: '8px', backgroundColor: '#ffffff', borderColor: '#cbd5e1', color: '#1e293b', height: '36px', padding: '0 0.9rem' }}
                  >
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="3" width="18" height="18" rx="3"/><path d="M8 12l3 3 5-5"/></svg>
                    Select Samples
                  </button>
                  <button
                    type="button"
                    onClick={(e) => { e.preventDefault(); e.stopPropagation(); setIsImportModalOpen(true); setImportError(''); setImportSuccess(''); setImportFile(null); }}
                    style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', backgroundColor: '#fdf4e7', border: '1px solid #ebdccb', color: '#8b5a2b', fontWeight: 600, fontSize: '0.85rem', cursor: 'pointer', borderRadius: '8px', height: '36px', padding: '0 0.9rem' }}
                  >
                    <FileSpreadsheet size={15} color="#8b5a2b" /> Import Excel
                  </button>
                  <button
                    onClick={openCreateModal}
                    style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', backgroundColor: '#8c532b', border: 'none', color: '#ffffff', fontWeight: 600, fontSize: '0.85rem', cursor: 'pointer', borderRadius: '8px', height: '36px', padding: '0 1rem' }}
                  >
                    + Create New
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Filter Bar */}
          <div className="filter-bar">
            <div className="filter-bar-inner samples-filter-bar-inner" style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', flexWrap: 'wrap' }}>
              {/* Search input */}
              <div className="samples-filter-search-wrap" style={{ display: 'flex', alignItems: 'center', border: '1px solid #e2e8f0', borderRadius: '8px', padding: '0 0.75rem', backgroundColor: '#ffffff', flex: '1 1 240px', maxWidth: '340px', height: '38px', boxSizing: 'border-box' }}>
                <Search size={15} style={{ color: '#94a3b8', marginRight: '0.45rem', flexShrink: 0 }} />
                <input
                  type="text"
                  style={{ border: 'none', outline: 'none', background: 'transparent', width: '100%', fontSize: '0.84rem', color: '#1e293b' }}
                  placeholder="Search by style no. or product name..."
                  value={filterSearch}
                  onChange={e => { setFilterSearch(e.target.value); setCurrentPage(1); }}
                />
              </div>

              <div className="samples-filter-dropdowns-wrap" style={{ display: 'flex', alignItems: 'center', gap: '0.55rem', flexWrap: 'wrap' }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem', color: '#64748b', fontSize: '0.75rem', fontWeight: 700, letterSpacing: '0.05em', textTransform: 'uppercase' }}>
                  <Filter size={15} style={{ color: '#64748b' }} /> FILTER
                </span>
                <CustomSelect
                  value={filterBuyer}
                  onChange={e => {
                    const val = e.target ? e.target.value : e;
                    setFilterBuyer(val);
                    setCurrentPage(1);
                  }}
                  options={buyerOptions}
                  placeholder="All Buyers"
                  style={{ minWidth: '150px' }}
                />
                <CustomSelect
                  value={filterMaterial}
                  onChange={e => {
                    const val = e.target ? e.target.value : e;
                    setFilterMaterial(val);
                    setCurrentPage(1);
                  }}
                  options={materialOptions}
                  placeholder="All Materials"
                  style={{ minWidth: '150px' }}
                />
                {(filterBuyer || filterMaterial || filterSearch) && (
                  <button
                    className="filter-clear-btn"
                    onClick={() => { setFilterBuyer(''); setFilterMaterial(''); setFilterSearch(''); setCurrentPage(1); }}
                  >
                    <X size={14} /> Clear
                  </button>
                )}
              </div>
              
              <div className="samples-orderby-wrap" style={{ marginLeft: 'auto', flexShrink: 0 }}>
                <OrderBySelect
                  options={orderOptions}
                  value={ordering}
                  onChange={setOrdering}
                  width="190px"
                />
              </div>
            </div>
          </div>

          {/* Table (Desktop) */}
          <div className="table-container desktop-only">
            <table className="data-table samples-catalog-table table-fade-slide-up">
              <thead>
                <tr>
                  {selectionMode && (
                    <th style={{ width: '40px', textAlign: 'center' }}>
                      <input
                        type="checkbox"
                        checked={filtered.length > 0 && selectedRowIds.size === filtered.length}
                        onChange={toggleSelectAll}
                        style={{ cursor: 'pointer', width: '15px', height: '15px', accentColor: '#2563eb' }}
                      />
                    </th>
                  )}
                  <th style={{ width: '56px' }}>IMG</th>
                  <th>STYLE NO.</th>
                  <th>PRODUCT NAME</th>
                  <th>STATUS</th>
                  <th>BUYER</th>
                  <th>MATERIAL</th>
                  <th>FINISH/COLOR</th>
                  <th>CBM</th>
                  <th>USD ($)</th>
                  <th>SIZE (CM)</th>
                  <th>SIZE (IN)</th>
                  {ordering === 'draft' && <th style={{ width: '60px', textAlign: 'center' }}>ACTION</th>}
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <TableSkeleton rows={8} cols={selectionMode ? (ordering === 'draft' ? 13 : 12) : (ordering === 'draft' ? 12 : 11)} hasImage={true} compact={true} />
                ) : filtered.length === 0 ? (
                  <tr>
                    <td colSpan={selectionMode ? (ordering === 'draft' ? 13 : 12) : (ordering === 'draft' ? 12 : 11)} style={{ textAlign: 'center', padding: '2.5rem', color: 'var(--text-muted)' }}>
                      {ordering === 'draft'
                        ? 'No draft samples found. When you save a sample as draft, it will appear here.'
                        : 'No samples found.'}
                    </td>
                  </tr>
                ) : (
                  filtered.map((s, idx) => {
                    const isRecentlyVisited = String(s.id) === String(lastVisitedId);
                    const primaryImg = (s.images && s.images.length > 0) ? s.images[0].image_url : null;
                    const pills = extractSampleFinishPills(s, finishesOptions);
                    const maxVisible = 3;
                    const visiblePills = pills.slice(0, maxVisible);
                    const hiddenPills = pills.slice(maxVisible);
                    const remainingCount = hiddenPills.length;
                    const remainingTooltip = hiddenPills.map(p => p.fullLabel || p.label).join(', ');

                    return (
                      <tr
                        key={s.id}
                        ref={isRecentlyVisited ? setHighlightRef : null}
                        onClick={() => {
                          if (selectionMode) {
                            toggleSelectRow(s.id);
                          } else if (s.isDraft) {
                            navigate('/samples/new', { state: { draftId: s.rawDraft.id, draftData: s.rawDraft.data } });
                          } else {
                            openEditModal(s);
                          }
                        }}
                        style={{
                          cursor: 'pointer',
                          backgroundColor: selectedRowIds.has(s.id) ? '#eff6ff' : undefined,
                          transition: 'background 0.15s',
                          animationDelay: `${Math.min(idx * 30, 300)}ms`
                        }}
                        className={`samples-catalog-row table-row-stagger table-fade-slide-up ${isRecentlyVisited ? 'row-recently-visited' : ''}`}
                      >
                        {selectionMode && (
                          <td style={{ textAlign: 'center' }} onClick={e => e.stopPropagation()}>
                            <input
                              type="checkbox"
                              checked={selectedRowIds.has(s.id)}
                              onChange={e => toggleSelectRow(s.id, e)}
                              style={{ cursor: 'pointer', width: '15px', height: '15px', accentColor: '#2563eb' }}
                            />
                          </td>
                        )}

                        {/* IMG */}
                        <td
                          style={{ width: '56px' }}
                          onClick={(e) => {
                            if (primaryImg) {
                              e.stopPropagation();
                              const sampleImages = (s.images && s.images.length > 0)
                                ? s.images
                                : [{ image_url: primaryImg }];
                              setPreviewLightbox({
                                images: sampleImages,
                                startIndex: 0,
                                title: [s.style_no, s.product_name].filter(Boolean).join(' — ')
                              });
                            }
                          }}
                        >
                          <div
                            className={`sample-img-container ${primaryImg ? 'sample-img-clickable' : ''}`}
                            title={primaryImg ? "Click to enlarge image" : ""}
                            onClick={(e) => {
                              if (primaryImg) {
                                e.stopPropagation();
                                const sampleImages = (s.images && s.images.length > 0)
                                  ? s.images
                                  : [{ image_url: primaryImg }];
                                setPreviewLightbox({
                                  images: sampleImages,
                                  startIndex: 0,
                                  title: [s.style_no, s.product_name].filter(Boolean).join(' — ')
                                });
                              }
                            }}
                          >
                            {primaryImg ? (
                              <>
                                <img
                                  src={primaryImg}
                                  alt={s.product_name || s.style_no}
                                  className="sample-thumb-img"
                                  loading="lazy"
                                />
                                {s.images && s.images.length > 1 && (
                                  <span style={{
                                    position: 'absolute',
                                    bottom: '1px',
                                    right: '1px',
                                    backgroundColor: 'rgba(0,0,0,0.65)',
                                    color: '#ffffff',
                                    fontSize: '0.55rem',
                                    fontWeight: 750,
                                    lineHeight: 1,
                                    padding: '1px 3px',
                                    borderRadius: '3px',
                                    pointerEvents: 'none'
                                  }}>
                                    +{s.images.length}
                                  </span>
                                )}
                              </>
                            ) : (
                              <div className="sample-thumb-placeholder">
                                <ImageIcon size={16} />
                              </div>
                            )}
                          </div>
                        </td>

                        {/* STYLE NO. */}
                        <td>
                          <span className="sample-cell-style-no">{s.style_no || s.id}</span>
                        </td>

                        {/* PRODUCT NAME */}
                        <td>
                          <span className="sample-cell-product-name">{s.product_name || '—'}</span>
                        </td>

                        {/* STATUS */}
                        <td>
                          {s.isDraft ? (
                            <span className="sample-status-pill sample-status-draft">
                              <span className="sample-status-dot sample-status-dot-draft" />
                              Draft
                            </span>
                          ) : (
                            <span className="sample-status-pill sample-status-saved">
                              <span className="sample-status-dot sample-status-dot-saved" />
                              Saved
                            </span>
                          )}
                        </td>

                        {/* BUYER */}
                        <td>
                          <span className="sample-cell-text">{s.buyer_detail?.name || s.buyer_name || s.buyer || '—'}</span>
                        </td>

                        {/* MATERIAL */}
                        <td>
                          <span className="sample-cell-text">{s.material || '—'}</span>
                        </td>

                        {/* FINISH/COLOR */}
                        <td>
                          {pills.length === 0 ? (
                            <span style={{ color: 'var(--text-muted)' }}>—</span>
                          ) : (
                            <div className="sample-finish-chips-wrap">
                              {visiblePills.map((pill, pIdx) => {
                                const cfg = FINISH_CATEGORIES_CONFIG[pill.cat] || FINISH_CATEGORIES_CONFIG.wood;
                                const Icon = cfg.icon;
                                return (
                                  <span
                                    key={pIdx}
                                    className={`sample-finish-chip sample-finish-chip-${pill.cat}`}
                                    title={pill.fullLabel ? `${cfg.shortLabel}: ${pill.fullLabel}` : cfg.shortLabel}
                                  >
                                    <Icon size={10} className="sample-finish-chip-icon" />
                                    <span>{cfg.shortLabel}</span>
                                  </span>
                                );
                              })}
                              {remainingCount > 0 && (
                                <span
                                  className="sample-finish-more-badge"
                                  title={`Additional finishes: ${remainingTooltip}`}
                                >
                                  +{remainingCount}
                                </span>
                              )}
                            </div>
                          )}
                        </td>

                        {/* CBM */}
                        <td>
                          <span className="sample-cell-text">{formatCbm(s.cbm)}</span>
                        </td>

                        {/* USD ($) */}
                        <td>
                          <span className="sample-cell-text">{formatUsd(s.usd)}</span>
                        </td>

                        {/* SIZE (CM) */}
                        <td>
                          <span className="sample-cell-text sample-cell-dims">{formatSizeCm(s)}</span>
                        </td>

                        {/* SIZE (IN) */}
                        <td>
                          <span className="sample-cell-text sample-cell-dims">{formatSizeInch(s)}</span>
                        </td>

                        {ordering === 'draft' && (
                          <td style={{ textAlign: 'center' }} onClick={e => e.stopPropagation()}>
                            <button
                              type="button"
                              title="Discard Draft"
                              onClick={(e) => {
                                e.stopPropagation();
                                if (window.confirm(`Discard draft for "${s.product_name || s.style_no}"?`)) {
                                  deleteDraft(s.id);
                                }
                              }}
                              className="sample-action-discard-btn"
                            >
                              <Trash2 size={15} />
                            </button>
                          </td>
                        )}
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Mobile Card List */}
          <div className="mobile-only mobile-card-list">
            {loading ? (
              <CardSkeleton count={5} />
            ) : filtered.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '2rem', color: 'var(--text-muted)' }}>
                {ordering === 'draft'
                  ? 'No draft samples found. When you save a sample as draft, it will appear here.'
                  : 'No samples found.'}
              </div>
            ) : (
              filtered.map(s => {
                const isRecentlyVisited = String(s.id) === String(lastVisitedId);
                const mobileCardImg = (s.images && s.images.length > 0) ? s.images[0].image_url : null;
                return (
                  <div 
                    className={`mobile-card smooth-fade-in ${isRecentlyVisited ? 'card-recently-visited' : ''}`}
                    key={s.id} 
                    ref={isRecentlyVisited ? setHighlightRef : null}
                    onClick={() => {
                      if (selectionMode) {
                        toggleSelectRow(s.id);
                      } else if (s.isDraft) {
                        navigate('/samples/new', { state: { draftId: s.rawDraft.id, draftData: s.rawDraft.data } });
                      } else {
                        openEditModal(s);
                      }
                    }}
                    style={{ backgroundColor: selectedRowIds.has(s.id) ? '#f0fdf4' : undefined }}
                  >
                    <div onClick={e => e.stopPropagation()} className="mobile-card-checkbox">
                      <input
                        type="checkbox"
                        checked={selectedRowIds.has(s.id)}
                        onChange={e => toggleSelectRow(s.id, e)}
                        style={{ width: '18px', height: '18px', cursor: 'pointer', accentColor: '#16a34a' }}
                      />
                    </div>
                    
                    <div
                      className={`mobile-card-img ${mobileCardImg ? 'mobile-card-img-clickable' : ''}`}
                      onClick={(e) => {
                        if (mobileCardImg) {
                          e.stopPropagation();
                          const sampleImages = (s.images && s.images.length > 0)
                            ? s.images
                            : [{ image_url: mobileCardImg }];
                          setPreviewLightbox({
                            images: sampleImages,
                            startIndex: 0,
                            title: [s.style_no, s.product_name].filter(Boolean).join(' — ')
                          });
                        }
                      }}
                      title={mobileCardImg ? "Click to enlarge image" : ""}
                      style={{ position: 'relative' }}
                    >
                      {mobileCardImg ? (
                        <>
                          <img src={mobileCardImg} alt={s.product_name || "sample"} />
                          {s.images && s.images.length > 1 && (
                            <span style={{
                              position: 'absolute',
                              bottom: '3px',
                              right: '3px',
                              backgroundColor: 'rgba(0,0,0,0.65)',
                              color: '#ffffff',
                              fontSize: '0.62rem',
                              fontWeight: 750,
                              lineHeight: 1,
                              padding: '2px 4px',
                              borderRadius: '4px',
                              pointerEvents: 'none'
                            }}>
                              +{s.images.length}
                            </span>
                          )}
                        </>
                      ) : (
                        <div className="mobile-card-no-img"><ImageIcon size={20} color="#a8a29e" /></div>
                      )}
                    </div>
                    
                    <div className="mobile-card-content">
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '3px', flexWrap: 'wrap' }}>
                        <span className="mobile-card-title">{s.sample_id}</span>
                        {s.isDraft ? (
                          <span style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '4px',
                            padding: '2px 7px',
                            borderRadius: '10px',
                            fontSize: '0.68rem',
                            fontWeight: 700,
                            backgroundColor: '#fef3c7',
                            color: '#92400e',
                            border: '1px solid #fde68a'
                          }}>
                            <span style={{ width: '5px', height: '5px', borderRadius: '50%', backgroundColor: '#f59e0b' }} />
                            Draft
                          </span>
                        ) : (
                          <span style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '4px',
                            padding: '2px 7px',
                            borderRadius: '10px',
                            fontSize: '0.68rem',
                            fontWeight: 700,
                            backgroundColor: '#ecfdf5',
                            color: '#065f46',
                            border: '1px solid #a7f3d0'
                          }}>
                            <span style={{ width: '5px', height: '5px', borderRadius: '50%', backgroundColor: '#10b981' }} />
                            Saved
                          </span>
                        )}
                      </div>
                      <div className="mobile-card-subtitle">{s.style_no || 'No Style No'} — {s.product_name}</div>
                    </div>

                    {s.isDraft && (
                      <div
                        onClick={e => {
                          e.stopPropagation();
                          if (window.confirm(`Discard draft for "${s.product_name || s.style_no}"?`)) {
                            deleteDraft(s.id);
                          }
                        }}
                        style={{
                          padding: '6px',
                          color: '#ef4444',
                          cursor: 'pointer',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          marginRight: '4px'
                        }}
                        title="Discard Draft"
                      >
                        <Trash2 size={18} />
                      </div>
                    )}

                    <div className="mobile-card-arrow">
                      <ChevronRight size={20} color="#94a3b8" />
                    </div>
                  </div>
                );
              })
            )}
          </div>
          
          <Pagination 
            currentPage={currentPage} 
            totalPages={totalPages} 
            onPageChange={setCurrentPage} 
          />
        </>
      )}

      {/* Lightbox for catalog list preview */}
      {previewLightbox && (
        <Lightbox
          images={previewLightbox.images}
          startIndex={previewLightbox.startIndex || 0}
          title={previewLightbox.title}
          onClose={() => setPreviewLightbox(null)}
        />
      )}

      {/* Lightbox for form preview */}
      {lightboxIndex !== null && (
        <Lightbox
          images={images}
          startIndex={lightboxIndex}
          onClose={() => setLightboxIndex(null)}
        />
      )}
      {/* ── Excel Import Modal ── */}
      {isImportModalOpen && (
        <div 
          className="modal-overlay" 
          onClick={() => setIsImportModalOpen(false)}
          style={{
            position: 'fixed',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            backgroundColor: 'rgba(0, 0, 0, 0.55)',
            backdropFilter: 'blur(4px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 10000,
            padding: '1rem'
          }}
        >
          <div 
            className="modal-content" 
            onClick={e => e.stopPropagation()} 
            style={{ 
              maxWidth: '540px', 
              width: '95vw',
              backgroundColor: '#ffffff', 
              borderRadius: '16px',
              padding: '1.25rem 1rem',
              boxShadow: '0 20px 25px -5px rgba(0,0,0,0.1), 0 10px 10px -5px rgba(0,0,0,0.04)',
              maxHeight: '90vh',
              overflowY: 'auto'
            }}
          >
            <div className="modal-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingBottom: '1rem', borderBottom: '1px solid #e2e8f0', flexWrap: 'wrap', gap: '0.5rem' }}>
              <h3 style={{ margin: 0, fontSize: '1.15rem', fontWeight: 700, display: 'flex', alignItems: 'center', gap: '0.5rem', color: '#1e293b' }}>
                <FileSpreadsheet size={22} color="#8b5a2b" /> Import Samples via Excel
              </h3>
              <button onClick={() => setIsImportModalOpen(false)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#64748b' }}>
                <X size={20} />
              </button>
            </div>

            <div className="modal-body" style={{ paddingTop: '1.25rem' }}>
              <style>{`
                @keyframes errorShakeSlide {
                  0% { opacity: 0; transform: translateY(-12px) scale(0.97); }
                  30% { opacity: 1; transform: translateY(0) scale(1); }
                  45% { transform: translateX(-6px); }
                  60% { transform: translateX(6px); }
                  75% { transform: translateX(-3px); }
                  90% { transform: translateX(3px); }
                  100% { transform: translateX(0); }
                }
              `}</style>

              {/* Template Download Alert (ONLY shown when there is NO error) */}
              {!importError && !importSuccess && (
                <div style={{ backgroundColor: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '10px', padding: '0.9rem 1rem', marginBottom: '1.25rem', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.75rem', flexWrap: 'wrap' }}>
                  <div>
                    <div style={{ fontWeight: 700, fontSize: '0.88rem', color: '#334155' }}>Need the expected Excel format?</div>
                    <div style={{ fontSize: '0.8rem', color: '#64748b', marginTop: '2px' }}>Download pre-formatted template with headers & examples.</div>
                  </div>
                  <button
                    type="button"
                    onClick={handleDownloadTemplate}
                    className="btn-secondary"
                    style={{ fontSize: '0.82rem', padding: '0.4rem 0.85rem', display: 'flex', alignItems: 'center', gap: '0.4rem', flexShrink: 0, whiteSpace: 'nowrap' }}
                  >
                    <Download size={14} /> Download Template
                  </button>
                </div>
              )}

              {/* Error Alert Box with Motion & Shake Animation */}
              {importError && (
                <div style={{
                  backgroundColor: '#fef2f2',
                  border: '1.5px solid #fca5a5',
                  borderRadius: '12px',
                  padding: '1.1rem 1.25rem',
                  marginBottom: '1.25rem',
                  animation: 'errorShakeSlide 0.45s ease-in-out forwards',
                  boxShadow: '0 4px 14px rgba(239, 68, 68, 0.14)'
                }}>
                  <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'flex-start' }}>
                    <AlertCircle size={22} color="#dc2626" style={{ flexShrink: 0, marginTop: '2px' }} />
                    <div style={{ flex: 1 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                        <span style={{ fontWeight: 800, color: '#991b1b', fontSize: '0.95rem' }}>Invalid File or Format</span>
                        <span style={{
                          fontSize: '0.7rem',
                          fontWeight: 700,
                          backgroundColor: '#fee2e2',
                          color: '#dc2626',
                          padding: '2px 8px',
                          borderRadius: '999px',
                          textTransform: 'uppercase',
                          letterSpacing: '0.04em'
                        }}>
                          {importErrorType || 'Schema Error'}
                        </span>
                      </div>
                      <div style={{ color: '#7f1d1d', fontSize: '0.85rem', marginTop: '6px', lineHeight: 1.45, fontWeight: 500 }}>
                        {importError}
                      </div>
                      <div style={{ marginTop: '0.9rem' }}>
                        <button
                          type="button"
                          onClick={handleDownloadTemplate}
                          style={{
                            backgroundColor: '#dc2626',
                            color: '#ffffff',
                            border: 'none',
                            borderRadius: '8px',
                            padding: '0.5rem 1rem',
                            fontSize: '0.84rem',
                            fontWeight: 700,
                            cursor: 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '0.45rem',
                            boxShadow: '0 2px 6px rgba(220, 38, 38, 0.25)',
                            transition: 'all 0.15s ease'
                          }}
                          onMouseEnter={e => e.currentTarget.style.backgroundColor = '#b91c1c'}
                          onMouseLeave={e => e.currentTarget.style.backgroundColor = '#dc2626'}
                        >
                          <Download size={15} /> Download Expected Excel Template
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* Success Alert Box */}
              {importSuccess && (
                <div style={{ backgroundColor: '#f0fdf4', border: '1px solid #86efac', borderRadius: '10px', padding: '0.9rem 1rem', marginBottom: '1.25rem', color: '#166534', fontSize: '0.88rem', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                  <CheckCircle size={18} color="#16a34a" /> {importSuccess}
                </div>
              )}

              {/* Upload Form */}
              <form onSubmit={handleImportSubmit}>
                <div style={{ border: '2px dashed #cbd5e1', borderRadius: '12px', padding: '1.75rem 1rem', textAlign: 'center', backgroundColor: '#faf6f0', cursor: 'pointer' }}
                  onClick={() => document.getElementById('excelFileInput').click()}
                >
                  <FileSpreadsheet size={36} color="#8b5a2b" style={{ margin: '0 auto 0.5rem' }} />
                  <div style={{ fontWeight: 700, color: '#1e293b', fontSize: '0.95rem' }}>
                    {importFile ? importFile.name : 'Click to upload or drag & drop Excel file (.xlsx)'}
                  </div>
                  <div style={{ fontSize: '0.78rem', color: '#64748b', marginTop: '4px' }}>
                    Includes automatic high-quality cell image extraction
                  </div>
                  <input
                    id="excelFileInput"
                    type="file"
                    accept=".xlsx, application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                    style={{ display: 'none' }}
                    onChange={e => {
                      if (e.target.files?.[0]) {
                        setImportFile(e.target.files[0]);
                        setImportError('');
                        setImportSuccess('');
                      }
                    }}
                  />
                </div>

                <div style={{ marginTop: '1.5rem', display: 'flex', justifyContent: 'flex-end', gap: '0.75rem' }}>
                  <button type="button" className="btn-secondary" onClick={() => setIsImportModalOpen(false)}>Close</button>
                  <button
                    type="button"
                    className="btn-primary"
                    onClick={(e) => {
                      if (!importFile) {
                        document.getElementById('excelFileInput')?.click();
                      } else {
                        handleImportSubmit(e);
                      }
                    }}
                    disabled={importing}
                  >
                    {importing ? 'Processing & Extracting Images...' : importFile ? 'Upload & Import Data' : 'Select & Upload File'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* ── Bulk Delete Confirmation Modal ── */}
      {showBulkDeleteConfirm && (
        <div style={{
          position: 'fixed', inset: 0,
          backgroundColor: 'rgba(15, 23, 42, 0.65)',
          backdropFilter: 'blur(4px)',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          zIndex: 99999, padding: '1rem'
        }}>
          <div style={{
            backgroundColor: '#ffffff',
            borderRadius: '20px',
            padding: '2rem',
            maxWidth: '420px',
            width: '100%',
            boxShadow: '0 24px 48px rgba(0,0,0,0.2)',
            textAlign: 'center',
            animation: 'fadeInScale 200ms cubic-bezier(0.22,1,0.36,1) both',
          }}>
            <div style={{
              width: '56px', height: '56px', borderRadius: '50%',
              backgroundColor: '#fef2f2', display: 'flex',
              alignItems: 'center', justifyContent: 'center', margin: '0 auto 1rem'
            }}>
              <Trash2 size={26} color="#ef4444" />
            </div>
            <h3 style={{ margin: '0 0 0.5rem', fontSize: '1.2rem', fontWeight: 800, color: '#1c1917' }}>
              Delete {selectedRowIds.size} Sample{selectedRowIds.size !== 1 ? 's' : ''}?
            </h3>
            <p style={{ margin: '0 0 1.75rem', color: '#78716c', fontSize: '0.9rem', lineHeight: 1.6 }}>
              Do you really want to delete{' '}
              <strong style={{ color: '#dc2626' }}>{selectedRowIds.size} sample{selectedRowIds.size !== 1 ? 's' : ''}</strong>?
              {' '}This action <strong>cannot be undone</strong> and will permanently remove all associated images and data.
            </p>
            <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'center' }}>
              <button
                type="button"
                onClick={() => setShowBulkDeleteConfirm(false)}
                disabled={deletingSelected}
                className="btn-secondary"
                style={{ flex: 1, padding: '0.65rem 1.25rem', borderRadius: '12px', fontWeight: 700 }}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleBulkDeleteSamples}
                disabled={deletingSelected}
                style={{
                  flex: 1, padding: '0.65rem 1.25rem', borderRadius: '12px',
                  fontWeight: 700, fontSize: '0.9rem',
                  backgroundColor: deletingSelected ? '#fca5a5' : '#ef4444',
                  color: '#ffffff', border: 'none', cursor: deletingSelected ? 'not-allowed' : 'pointer',
                  transition: 'background 0.2s'
                }}
              >
                {deletingSelected ? 'Deleting...' : `Yes, Delete ${selectedRowIds.size}`}
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Unsaved Changes Exit Guard Modal */}
      <UnsavedChangesModal
        isOpen={showExitModal}
        title="Unsaved Sample Form Changes"
        message="You have unsaved changes in this Sample form. Would you like to save your Sample or store it as a draft before leaving?"
        onSave={handleSaveAndExit}
        onSaveDraft={handleSaveDraft}
        onDiscard={handleDiscardAndExit}
        onCancel={handleCancelExit}
      />
    </div>
  );
}

export default Samples;
