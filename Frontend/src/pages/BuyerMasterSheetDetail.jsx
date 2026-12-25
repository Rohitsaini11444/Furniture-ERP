import React, { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useParams, useNavigate } from 'react-router-dom';
import {
  ArrowLeft, Camera, Check, X, Trash2, Download, Plus, Edit3, Building2, Calendar,
  Image as ImageIcon, ChevronRight, ChevronLeft, ZoomIn, Send, RotateCcw,
  CheckCircle2, AlertTriangle, Presentation
} from 'lucide-react';
import api from '../api/axios';
import { useAuth } from '../context/AuthContext';
import CustomSelect from '../components/CustomSelect';
import { useBuyerMasterSheetLang, VcifLangToggle } from '../utils/buyerMasterSheetI18n';
import { compressImageFile } from '../utils/safeImageCompress';

const STATUS_META = {
  draft: { label: 'In Progress', bg: '#fef3c7', color: '#b45309', border: '#fde68a' },
  submitted: { label: 'Ready for Download', bg: '#dcfce7', color: '#15803d', border: '#bbf7d0' },
  revised: { label: 'Revised — Ready', bg: '#ffedd5', color: '#c2410c', border: '#fdba74' },
  downloaded: { label: 'Downloaded', bg: '#e0f2fe', color: '#0369a1', border: '#bae6fd' },
};

const DEFAULT_CATEGORIES = [
  {
    key: 'whole_item',
    order: 1,
    short_title: '1. Whole Item',
    title: 'Whole Item Image',
    instruction: 'Take a clear photo of the full product / item first.',
    required: true,
  },
  {
    key: 'tags_stickers',
    order: 2,
    short_title: '2. Tags & Stickers',
    title: 'Tags & Stickers on Item',
    instruction: 'Capture hang tags (front & back), warning tags, care/law labels, fabric stickers, pouches, and felt pads.',
    required: true,
  },
  {
    key: 'green_seal',
    order: 3,
    short_title: '3. Green Seal',
    title: 'Green Seal Images',
    instruction: 'Capture clear front and back photos of the green seal tag.',
    required: true,
  },
  {
    key: 'carton_stickers',
    order: 4,
    short_title: '4. Carton & Stickers',
    title: 'Carton & Its Stickers',
    instruction: 'Capture polybag sticker, master carton, price/barcode sticker, and carton shipping mark label.',
    required: true,
  },
];

function formatPoLine(poNumbers) {
  const cleaned = (poNumbers || []).map((p) => String(p || '').trim()).filter(Boolean);
  if (cleaned.length === 0) return 'PO # -';
  if (cleaned.length === 1) return `PO # ${cleaned[0]}`;
  if (cleaned.length === 2) return `PO # ${cleaned[0]} & ${cleaned[1]}`;
  return `PO # ${cleaned.slice(0, -1).join(', ')} & ${cleaned[cleaned.length - 1]}`;
}

/**
 * Mirrors backend buyer_master_sheet_exporter._compute_row_layout so the Office
 * 16:9 Slide Preview matches the exported PowerPoint (.pptx) layout closely.
 */
function computeSlideRows(photos, aspectMap) {
  const n = photos.length;
  if (n === 0) return [];
  const SLIDE_W = 13.333;
  const SLIDE_H = 7.5;
  const MARGIN_X = 0.20;
  const MARGIN_Y = 0.14;
  const GAP_X = 0.10;
  const GAP_Y = 0.10;
  const usableW = SLIDE_W - 2 * MARGIN_X;
  const usableH = SLIDE_H - 2 * MARGIN_Y;
  const ars = photos.map((p) => aspectMap[p.id] || 1.0);

  if (n === 1) {
    const ar = ars[0];
    const h = Math.min(usableH, usableW / ar);
    const w = h * ar;
    return [[{ photo: photos[0], left: (MARGIN_X + (usableW - w) / 2) / SLIDE_W, top: (MARGIN_Y + (usableH - h) / 2) / SLIDE_H, width: w / SLIDE_W, height: h / SLIDE_H }]];
  }

  const pack = (targetH) => {
    const rows = [];
    let cur = [];
    let curW = 0;
    const maxRowW = usableW * 1.05;
    ars.forEach((ar, idx) => {
      const w = ar * targetH;
      const nextW = curW + (cur.length ? GAP_X : 0) + w;
      if (cur.length && nextW > maxRowW) {
        rows.push(cur);
        cur = [idx];
        curW = w;
      } else {
        cur.push(idx);
        curW = nextW;
      }
    });
    if (cur.length) rows.push(cur);
    return rows;
  };

  const evalLayout = (targetH) => {
    const rows = pack(targetH);
    const heights = rows.map((row, rIdx) => {
      const sumAr = row.reduce((acc, i) => acc + ars[i], 0);
      const rowGaps = GAP_X * (row.length - 1);
      const fitH = sumAr > 0 ? (usableW - rowGaps) / sumAr : targetH;
      const isLast = rIdx === rows.length - 1;
      if (rows.length > 1 && isLast && fitH > targetH * 1.15) return Math.max(0.2, targetH * 0.96);
      return Math.max(0.2, Math.min(fitH, targetH * 1.12));
    });
    const totalH = heights.reduce((a, b) => a + b, 0) + GAP_Y * (rows.length - 1);
    return { rows, heights, totalH };
  };

  let lo = 0.25;
  let hi = usableH;
  let best = evalLayout(lo);
  for (let iter = 0; iter < 28; iter += 1) {
    const mid = (lo + hi) / 2;
    const cand = evalLayout(mid);
    if (cand.totalH <= usableH) {
      best = cand;
      lo = mid;
    } else {
      hi = mid;
    }
  }

  const totalGapsY = GAP_Y * (best.rows.length - 1);
  const availH = Math.max(0.2, usableH - totalGapsY);
  const sumH = best.heights.reduce((a, b) => a + b, 0);
  if (sumH > availH && sumH > 0) {
    const sc = availH / sumH;
    best.heights = best.heights.map((h) => h * sc);
    best.totalH = availH + totalGapsY;
  }

  const placements = [];
  let curTop = MARGIN_Y + Math.max(0, (usableH - best.totalH) / 2);
  best.rows.forEach((row, rIdx) => {
    const rowH = best.heights[rIdx];
    const sumAr = row.reduce((acc, i) => acc + ars[i], 0);
    const rowGaps = GAP_X * (row.length - 1);
    let effH = rowH;
    let natW = sumAr * effH + rowGaps;
    if (natW > usableW && sumAr > 0) {
      effH = Math.max(0.15, (usableW - rowGaps) / sumAr);
      natW = sumAr * effH + rowGaps;
    }
    let curLeft = MARGIN_X + Math.max(0, (usableW - natW) / 2);
    const rowTop = curTop + (rowH - effH) / 2;
    const items = row.map((idx) => {
      const w = ars[idx] * effH;
      const item = {
        photo: photos[idx],
        left: curLeft / SLIDE_W,
        top: rowTop / SLIDE_H,
        width: w / SLIDE_W,
        height: effH / SLIDE_H,
      };
      curLeft += w + GAP_X;
      return item;
    });
    placements.push(items);
    curTop += rowH + GAP_Y;
  });

  return placements;
}

export default function BuyerMasterSheetDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { isDispatcher } = useAuth();

  const [sheet, setSheet] = useState(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [toast, setToast] = useState(null);

  const [activePoIdx, setActivePoIdx] = useState(0);
  const [activeItemIdx, setActiveItemIdx] = useState(0);
  const [activeCatIdx, setActiveCatIdx] = useState(0);
  const [viewMode, setViewMode] = useState(() => (isDispatcher ? 'mobile' : (window.innerWidth < 768 ? 'mobile' : 'preview')));
  const isMobileMode = viewMode === 'mobile';

  const { lang, setLang, tr } = useBuyerMasterSheetLang();
  const ml = useCallback((key, fallback, vars) => tr(key, fallback, vars, isMobileMode), [tr, isMobileMode]);
  const getStatusLabel = useCallback((status) => {
    const meta = STATUS_META[status] || STATUS_META.draft;
    const key = status === 'submitted'
      ? 'status_submitted'
      : (status === 'revised' ? 'status_revised' : (status === 'downloaded' ? 'status_downloaded' : 'status_draft'));
    return ml(key, meta.label);
  }, [ml]);

  // Camera capture review overlay (for single camera shots)
  const [pendingCapture, setPendingCapture] = useState(null); // { poId, category, file, previewUrl }
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState('');
  const [missingReport, setMissingReport] = useState(null); // { detail, missing: [...] }
  const [showRevisionModal, setShowRevisionModal] = useState(false);
  const [revisionNote, setRevisionNote] = useState('');

  // Lightbox
  const [lightboxPhoto, setLightboxPhoto] = useState(null);

  // Aspect ratios measured in browser for live 16:9 PPT preview
  const [aspectMap, setAspectMap] = useState({});

  // Action states
  const [submitting, setSubmitting] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);
  const [editForm, setEditForm] = useState({});
  const [editErr, setEditErr] = useState('');
  const [savingMeta, setSavingMeta] = useState(false);
  const [units, setUnits] = useState([]);
  const [buyers, setBuyers] = useState([]);

  // PO Modal (Add / Edit PO)
  const [poModal, setPoModal] = useState(null); // { mode: 'add'|'edit', poId?, value: '' }
  const [savingPo, setSavingPo] = useState(false);

  // Item Modal (Add / Edit Item within a PO)
  const [itemModal, setItemModal] = useState(null); // { mode: 'add'|'edit', poId?, itemId?, value: '' }
  const [savingItem, setSavingItem] = useState(false);

  const cameraInputRef = useRef(null);
  const uploadTargetRef = useRef({ poId: null, itemId: null, category: null });

  const showToast = (type, text) => {
    setToast({ type, text });
    setTimeout(() => setToast(null), type === 'error' ? 5500 : 3200);
  };

  const fetchSheet = useCallback(async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const res = await api.get(`/buyer-master-sheets/${id}/`);
      setSheet(res.data);
    } catch (err) {
      setErrorMsg(err.response?.data?.detail || 'Could not load Buyer Master Sheet.');
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    fetchSheet();
  }, [fetchSheet]);

  useEffect(() => {
    if (!showEditModal) return;
    api.get('/production-units/', { params: { nopage: true } }).then((r) => setUnits(r.data.results || r.data || [])).catch(() => {});
    api.get('/buyers/', { params: { nopage: true } }).then((r) => setBuyers(r.data.results || r.data || [])).catch(() => {});
  }, [showEditModal]);

  useEffect(() => {
    return () => {
      if (pendingCapture?.previewUrl && pendingCapture.previewUrl.startsWith('blob:')) {
        URL.revokeObjectURL(pendingCapture.previewUrl);
      }
    };
  }, [pendingCapture]);

  const categories = useMemo(() => sheet?.categories_schema || DEFAULT_CATEGORIES, [sheet]);
  const pos = useMemo(() => sheet?.pos || [], [sheet]);

  useEffect(() => {
    if (pos.length > 0 && activePoIdx >= pos.length) {
      setActivePoIdx(pos.length - 1);
    }
  }, [pos.length, activePoIdx]);

  const activePo = pos[activePoIdx] || pos[0] || null;
  const activeItems = useMemo(() => activePo?.items || [], [activePo]);

  useEffect(() => {
    if (activeItems.length > 0 && activeItemIdx >= activeItems.length) {
      setActiveItemIdx(activeItems.length - 1);
    }
  }, [activeItems.length, activeItemIdx]);

  const activeItem = activeItems[activeItemIdx] || activeItems[0] || null;
  const activeCategory = categories[activeCatIdx] || categories[0];

  const totalItemsCount = useMemo(
    () => pos.reduce((acc, po) => acc + Math.max(1, (po.items || []).length), 0),
    [pos]
  );

  const getSlideNumberFor = useCallback((poIdx, itemIdx) => {
    let slide = 2; // Slide 1 is Cover
    for (let i = 0; i < poIdx; i += 1) {
      slide += Math.max(1, (pos[i]?.items || []).length);
    }
    return slide + itemIdx;
  }, [pos]);

  const activeSlideNumber = activePo ? getSlideNumberFor(activePoIdx, activeItemIdx) : 2;
  const activeSlidePhotos = useMemo(
    () => (activeItem ? (activeItem.photos || []) : (activePo?.photos || [])),
    [activeItem, activePo]
  );

  // Track natural aspect ratios of all loaded images for faithful Office PPT preview
  useEffect(() => {
    const allPhotos = pos.flatMap((po) => po.photos || []);
    allPhotos.forEach((p) => {
      if (aspectMap[p.id] || !p.image) return;
      const img = new Image();
      img.onload = () => {
        if (img.naturalWidth > 0 && img.naturalHeight > 0) {
          setAspectMap((prev) => (prev[p.id] ? prev : { ...prev, [p.id]: img.naturalWidth / img.naturalHeight }));
        }
      };
      img.src = p.image;
    });
  }, [pos, aspectMap]);

  const activePoPhotosByCategory = useMemo(() => {
    const grouped = {};
    categories.forEach((c) => { grouped[c.key] = []; });
    activeSlidePhotos.forEach((p) => {
      if (!grouped[p.category]) grouped[p.category] = [];
      grouped[p.category].push(p);
    });
    return grouped;
  }, [activeSlidePhotos, categories]);

  const triggerCamera = (poId, itemId, category) => {
    uploadTargetRef.current = { poId, itemId, category };
    if (cameraInputRef.current) {
      cameraInputRef.current.value = '';
      cameraInputRef.current.click();
    }
  };

  const handleCameraPicked = (e) => {
    const file = e.target.files?.[0];
    const { poId, itemId, category } = uploadTargetRef.current;
    if (!file || !poId || !category) return;
    const previewUrl = URL.createObjectURL(file);
    setPendingCapture({ poId, itemId, category, file, previewUrl, usedDataUrl: false, previewFailed: false });
    e.target.value = '';
  };

  const handlePreviewImageError = () => {
    setPendingCapture((prev) => {
      if (!prev) return prev;
      if (prev.usedDataUrl) {
        return { ...prev, previewFailed: true };
      }
      // Fallback from blob: URL to base64 data: URL for OEM Android WebViews
      const reader = new FileReader();
      reader.onload = () => {
        setPendingCapture((cur) => {
          if (!cur || cur.file !== prev.file) return cur;
          if (cur.previewUrl && cur.previewUrl.startsWith('blob:')) {
            URL.revokeObjectURL(cur.previewUrl);
          }
          return { ...cur, previewUrl: String(reader.result || ''), usedDataUrl: true, previewFailed: !reader.result };
        });
      };
      reader.onerror = () => {
        setPendingCapture((cur) => (cur && cur.file === prev.file ? { ...cur, usedDataUrl: true, previewFailed: true } : cur));
      };
      reader.readAsDataURL(prev.file);
      return { ...prev, usedDataUrl: true };
    });
  };

  const clearMissingFor = (poId, itemId, category) => {
    setMissingReport((prev) => {
      if (!prev?.missing?.length) return null;
      const nextMissing = prev.missing
        .map((m) => {
          const matchesTarget = itemId
            ? String(m.item_id) === String(itemId)
            : String(m.po_id) === String(poId);
          return matchesTarget
            ? { ...m, categories: m.categories.filter((c) => c.key !== category) }
            : m;
        })
        .filter((m) => m.categories.length > 0);
      return nextMissing.length ? { ...prev, missing: nextMissing } : null;
    });
  };

  const uploadFilesDirect = async (poId, itemId, category, fileList) => {
    const files = Array.from(fileList || []);
    if (!files.length || !poId || !category) return;
    setUploading(true);
    setUploadProgress(
      files.length > 1
        ? ml('uploading_progress', `Uploading ${files.length} photos...`, { done: 0, total: files.length })
        : ml('saving_photo', 'Uploading photo...')
    );
    try {
      const fd = new FormData();
      fd.append('po_id', poId);
      if (itemId) fd.append('item_id', itemId);
      fd.append('category', category);
      for (let i = 0; i < files.length; i += 1) {
        if (files.length > 1) {
          setUploadProgress(
            ml('uploading_progress', `Preparing ${i + 1} / ${files.length}...`, { done: i + 1, total: files.length })
          );
        }
        const compressed = await compressImageFile(files[i]);
        fd.append('images', compressed, compressed.name || `photo_${i + 1}.jpg`);
      }
      const res = await api.post(`/buyer-master-sheets/${id}/upload-photo/`, fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      setSheet(res.data.sheet);
      clearMissingFor(poId, itemId, category);
      showToast('success', ml('upload_success_toast', `${files.length} photo(s) saved!`, { count: files.length }));
    } catch (err) {
      showToast('error', err.response?.data?.detail || ml('upload_failed', 'Upload failed. Please try again.'));
    } finally {
      setUploading(false);
      setUploadProgress('');
    }
  };

  const handleGalleryPickedFor = (poId, itemId, category) => async (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (!files.length || !poId || !category) return;
    await uploadFilesDirect(poId, itemId, category, files);
  };

  const handleRejectCapture = () => {
    const target = pendingCapture;
    if (pendingCapture?.previewUrl) URL.revokeObjectURL(pendingCapture.previewUrl);
    setPendingCapture(null);
    if (target) triggerCamera(target.poId, target.itemId, target.category);
  };

  const handleCancelCapture = () => {
    if (pendingCapture?.previewUrl) URL.revokeObjectURL(pendingCapture.previewUrl);
    setPendingCapture(null);
  };

  const handleConfirmCapture = async () => {
    if (!pendingCapture || uploading) return;
    const { poId, itemId, category, file, previewUrl } = pendingCapture;
    setUploading(true);
    try {
      const compressed = await compressImageFile(file);
      const fd = new FormData();
      fd.append('po_id', poId);
      if (itemId) fd.append('item_id', itemId);
      fd.append('category', category);
      fd.append('images', compressed, compressed.name || 'photo.jpg');
      const res = await api.post(`/buyer-master-sheets/${id}/upload-photo/`, fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      setSheet(res.data.sheet);
      clearMissingFor(poId, itemId, category);
      if (previewUrl && previewUrl.startsWith('blob:')) {
        URL.revokeObjectURL(previewUrl);
      }
      setPendingCapture(null);
      showToast('success', ml('upload_success_toast', '1 photo saved!', { count: 1 }));
    } catch (err) {
      showToast('error', err.response?.data?.detail || ml('upload_failed', 'Upload failed. Please try again.'));
    } finally {
      setUploading(false);
    }
  };

  const handleDeletePhoto = async (photo) => {
    if (!window.confirm(ml('delete_photo_confirm', 'Delete this photo?'))) return;
    const prevStatus = sheet?.status;
    try {
      const res = await api.delete(`/buyer-master-sheets/${id}/delete-photo/`, {
        params: { photo_id: photo.id },
      });
      const updated = res.data.sheet;
      setSheet(updated);
      if (lightboxPhoto?.id === photo.id) setLightboxPhoto(null);
      if (prevStatus !== 'draft' && updated.status === 'draft' && (updated.download_count || 0) > 0) {
        showToast('success', ml('reopen_revise_toast', 'Changed! Tap Submit Rev when finished.'));
      } else {
        showToast('success', ml('deleted_photo_toast', 'Photo removed.'));
      }
    } catch (err) {
      showToast('error', err.response?.data?.detail || 'Could not remove photo.');
    }
  };

  const handleMovePhoto = async (photoId, payload) => {
    try {
      const res = await api.post(`/buyer-master-sheets/${id}/move-photo/`, {
        photo_id: photoId,
        ...payload,
      });
      setSheet(res.data.sheet);
    } catch (err) {
      showToast('error', err.response?.data?.detail || 'Could not move photo.');
    }
  };

  const handleSavePoModal = async (e) => {
    e.preventDefault();
    const val = (poModal?.value || '').trim();
    if (!val) return;
    setSavingPo(true);
    try {
      if (poModal.mode === 'add') {
        const res = await api.post(`/buyer-master-sheets/${id}/add-po/`, { po_number: val });
        setSheet(res.data.sheet);
        setActivePoIdx((res.data.sheet.pos || []).length - 1);
        setActiveItemIdx(0);
        setActiveCatIdx(0);
      } else {
        const res = await api.patch(`/buyer-master-sheets/${id}/update-po/`, {
          po_id: poModal.poId,
          po_number: val,
        });
        setSheet(res.data.sheet);
      }
      setPoModal(null);
    } catch (err) {
      showToast('error', err.response?.data?.detail || 'Could not save PO.');
    } finally {
      setSavingPo(false);
    }
  };

  const handleDeletePo = async (po) => {
    if (pos.length <= 1) {
      showToast('error', ml('cannot_delete_last_po', 'A sheet must keep at least one PO.'));
      return;
    }
    if (!window.confirm(ml('delete_po_confirm', `Delete PO # ${po.po_number} and all its photos?`, { po: po.po_number }))) {
      return;
    }
    try {
      const res = await api.delete(`/buyer-master-sheets/${id}/delete-po/`, {
        params: { po_id: po.id },
      });
      setSheet(res.data.sheet);
      setActivePoIdx(0);
      setActiveItemIdx(0);
    } catch (err) {
      showToast('error', err.response?.data?.detail || 'Could not delete PO.');
    }
  };

  const handleSaveItemModal = async (e) => {
    e.preventDefault();
    const val = (itemModal?.value || '').trim();
    if (!val) return;
    setSavingItem(true);
    try {
      if (itemModal.mode === 'add') {
        const res = await api.post(`/buyer-master-sheets/${id}/add-item/`, {
          po_id: itemModal.poId,
          item_name: val,
        });
        setSheet(res.data.sheet);
        const updatedPo = (res.data.sheet.pos || []).find((p) => String(p.id) === String(itemModal.poId));
        if (updatedPo) {
          setActiveItemIdx(Math.max(0, (updatedPo.items || []).length - 1));
          setActiveCatIdx(0);
        }
      } else {
        const res = await api.patch(`/buyer-master-sheets/${id}/update-item/`, {
          item_id: itemModal.itemId,
          item_name: val,
        });
        setSheet(res.data.sheet);
      }
      setItemModal(null);
    } catch (err) {
      showToast('error', err.response?.data?.detail || 'Could not save item.');
    } finally {
      setSavingItem(false);
    }
  };

  const handleDeleteItem = async (po, item) => {
    if ((po.items || []).length <= 1) {
      showToast('error', ml('cannot_delete_last_item', 'A PO must keep at least one item.'));
      return;
    }
    if (!window.confirm(ml('delete_item_confirm', `Delete "${item.item_name}" from PO # ${po.po_number} and all its photos?`, { item: item.item_name, po: po.po_number }))) {
      return;
    }
    try {
      const res = await api.delete(`/buyer-master-sheets/${id}/delete-item/`, {
        params: { item_id: item.id },
      });
      setSheet(res.data.sheet);
      setActiveItemIdx(0);
    } catch (err) {
      showToast('error', err.response?.data?.detail || 'Could not delete item.');
    }
  };

  const handleSaveDraft = () => {
    showToast('success', ml('draft_saved_toast', 'Saved as Draft — you can add remaining photos later.'));
    setTimeout(() => navigate('/presentations?tab=buyer-master'), 600);
  };

  const handleJumpToMissing = (poId, itemId, catKey) => {
    const poIdx = pos.findIndex((p) => String(p.id) === String(poId));
    if (poIdx >= 0) {
      setActivePoIdx(poIdx);
      const poItems = pos[poIdx]?.items || [];
      const itIdx = itemId ? poItems.findIndex((it) => String(it.id) === String(itemId)) : 0;
      setActiveItemIdx(itIdx >= 0 ? itIdx : 0);
    }
    const catIdx = categories.findIndex((c) => c.key === catKey);
    if (catIdx >= 0) setActiveCatIdx(catIdx);
    setMissingReport(null);
  };

  const computeLocalMissing = () => {
    const list = [];
    pos.forEach((po) => {
      const poItems = po.items || [];
      if (poItems.length === 0) {
        const counts = po.category_counts || {};
        const missingCats = categories
          .filter((cat) => !(counts[cat.key] > 0))
          .map((cat) => ({ key: cat.key, title: cat.title, short_title: cat.short_title }));
        if (missingCats.length > 0) {
          list.push({ po_id: String(po.id), po_number: po.po_number, item_id: null, item_name: 'Item 1', categories: missingCats });
        }
        return;
      }
      poItems.forEach((it) => {
        const counts = it.category_counts || {};
        const missingCats = categories
          .filter((cat) => !(counts[cat.key] > 0))
          .map((cat) => ({ key: cat.key, title: cat.title, short_title: cat.short_title }));
        if (missingCats.length > 0) {
          list.push({
            po_id: String(po.id),
            po_number: po.po_number,
            item_id: String(it.id),
            item_name: it.item_name,
            categories: missingCats,
          });
        }
      });
    });
    return list;
  };

  const executeSubmit = async (noteText = '') => {
    if (!sheet || submitting) return;
    setSubmitting(true);
    try {
      const payload = noteText.trim() ? { revision_note: noteText.trim() } : {};
      const res = await api.post(`/buyer-master-sheets/${id}/submit/`, payload);
      const updated = res.data.sheet;
      setSheet(updated);
      setMissingReport(null);
      setShowRevisionModal(false);
      setRevisionNote('');
      if (updated.status === 'revised') {
        showToast('success', ml('revised_toast', `Revision #${updated.revision_number} submitted! Office notified.`, { num: updated.revision_number }));
      } else {
        showToast('success', ml('submitted_toast', 'Submitted! Office ERP can now download the Brand PPT.'));
      }
    } catch (err) {
      const data = err.response?.data;
      setShowRevisionModal(false);
      if (err.response?.status === 400 && (data?.missing?.length || data?.detail)) {
        setMissingReport({
          detail: data.detail || 'Please add missing photos in all 4 sections before submitting.',
          missing: Array.isArray(data.missing) ? data.missing : [],
        });
      } else {
        showToast('error', data?.detail || 'Failed to submit sheet.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmitSheet = async () => {
    if (!sheet || submitting) return;
    const missing = computeLocalMissing();
    if (missing.length > 0) {
      setMissingReport({
        detail: 'Please add missing photos in all 4 sections before submitting.',
        missing,
      });
      return;
    }
    if ((sheet.download_count || 0) > 0) {
      setRevisionNote('');
      setShowRevisionModal(true);
      return;
    }
    await executeSubmit('');
  };

  const handleReopenSheet = async () => {
    const wasDownloaded = sheet?.status === 'downloaded' || (sheet?.download_count || 0) > 0;
    try {
      const res = await api.post(`/buyer-master-sheets/${id}/reopen/`);
      setSheet(res.data.sheet);
      showToast(
        'success',
        wasDownloaded
          ? ml('reopen_revise_toast', 'Reopened for revision — make changes and tap Submit Rev.')
          : ml('reopened_toast', 'Sheet reopened for photo edits.')
      );
    } catch (err) {
      showToast('error', err.response?.data?.detail || 'Could not reopen sheet.');
    }
  };

  const handleDownloadPpt = async () => {
    if (!sheet) return;
    setDownloading(true);
    try {
      const res = await api.get(`/buyer-master-sheets/${sheet.id}/export-pptx/`, {
        responseType: 'blob',
      });
      const safeBuyer = (sheet.buyer_name || 'Buyer').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '');
      const safePos = (sheet.po_numbers || []).map((p) => String(p).replace(/[^A-Za-z0-9]+/g, '')).filter(Boolean).join('_').slice(0, 40);
      const revSuffix = (sheet.revision_number || 0) > 0 ? `_Rev${sheet.revision_number}` : '';
      const filename = safePos ? `Brand_PPT_${safeBuyer || 'Buyer'}_PO_${safePos}${revSuffix}.pptx` : `Brand_PPT_${safeBuyer || 'Buyer'}${revSuffix}.pptx`;
      const url = window.URL.createObjectURL(
        new Blob([res.data], { type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' })
      );
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', filename);
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
      showToast('success', `Downloaded ${filename}`);
      fetchSheet();
    } catch {
      showToast('error', 'Failed to export Brand PPT.');
    } finally {
      setDownloading(false);
    }
  };

  const openEditModal = () => {
    setEditErr('');
    setEditForm({
      buyer: sheet.buyer || '',
      production_unit: sheet.production_unit || '',
      sheet_date: sheet.sheet_date || '',
      remarks: sheet.remarks || '',
    });
    setShowEditModal(true);
  };

  const handleSaveMetadata = async (e) => {
    e.preventDefault();
    if (!editForm.buyer) {
      setEditErr(ml('err_buyer', 'Please select a Buyer.'));
      return;
    }
    if (!editForm.production_unit) {
      setEditErr(ml('err_unit', 'Please select Factory Unit.'));
      return;
    }
    if (!editForm.sheet_date) {
      setEditErr(ml('err_date', 'Please select Date.'));
      return;
    }
    setSavingMeta(true);
    setEditErr('');
    try {
      const res = await api.patch(`/buyer-master-sheets/${id}/`, {
        buyer: editForm.buyer,
        production_unit: editForm.production_unit,
        sheet_date: editForm.sheet_date,
        remarks: (editForm.remarks || '').trim() || null,
      });
      setSheet(res.data);
      setShowEditModal(false);
      showToast('success', ml('details_updated_toast', 'Details updated.'));
    } catch (err) {
      const msg = err.response?.data?.detail ||
        Object.values(err.response?.data || {}).flat().join(' ') ||
        ml('err_update', 'Failed to update details.');
      setEditErr(msg);
    } finally {
      setSavingMeta(false);
    }
  };

  if (loading) {
    return <div style={{ textAlign: 'center', padding: '3rem', color: '#64748b' }}>{ml('loading_sheet', 'Loading Buyer Master Sheet...')}</div>;
  }

  if (errorMsg || !sheet) {
    return (
      <div style={{ maxWidth: '480px', margin: '2rem auto', textAlign: 'center', padding: '2rem', background: '#fff', borderRadius: '16px', border: '1px solid #e2e8f0' }}>
        <AlertTriangle size={36} color="#dc2626" style={{ marginBottom: '0.5rem' }} />
        <h3 style={{ margin: '0 0 0.5rem 0' }}>{ml('cannot_open_title', 'Cannot Open Buyer Master Sheet')}</h3>
        <p style={{ color: '#64748b', fontSize: '0.9rem' }}>{errorMsg || ml('cannot_open_default', 'Could not load sheet.')}</p>
        <button className="btn-secondary" onClick={() => navigate('/presentations?tab=buyer-master')}>{ml('back_to_list', 'Back to List')}</button>
      </div>
    );
  }

  const st = STATUS_META[sheet.status] || STATUS_META.draft;
  const totalPhotos = sheet.photo_count || 0;
  const activeStepPhotos = activeCategory ? (activePoPhotosByCategory[activeCategory.key] || []) : [];
  const MOBILE_SHORT_LABELS = {
    whole_item: ml('m_cat_whole', '1. Item'),
    tags_stickers: ml('m_cat_tags', '2. Tags'),
    green_seal: ml('m_cat_seal', '3. Seal'),
    carton_stickers: ml('m_cat_carton', '4. Carton'),
  };
  const MOBILE_SHORT_HINTS = {
    whole_item: ml('m_hint_whole', 'Full product photo'),
    tags_stickers: ml('m_hint_tags', 'Hang tags, labels, pouches & felt pads'),
    green_seal: ml('m_hint_seal', 'Green seal front & back'),
    carton_stickers: ml('m_hint_carton', 'Polybag, carton, barcode & shipping mark'),
  };

  return (
    <div style={{ maxWidth: isMobileMode ? '560px' : '1360px', margin: '0 auto', paddingBottom: isMobileMode ? '4.75rem' : '2.5rem' }}>
      {/* Hidden Camera input */}
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={handleCameraPicked}
        style={{ display: 'none' }}
      />

      {toast && (
        <div style={{
          position: 'fixed', bottom: isMobileMode ? '64px' : '24px', left: '50%', transform: 'translateX(-50%)', zIndex: 10002,
          background: toast.type === 'error' ? '#dc2626' : '#4338ca', color: '#fff',
          padding: '0.55rem 1rem', borderRadius: '999px', fontWeight: 700, fontSize: '0.82rem',
          boxShadow: '0 8px 20px rgba(0,0,0,0.2)', maxWidth: '92vw', textAlign: 'center',
        }}>
          {toast.text}
        </div>
      )}

      {/* ── Top Header Card ── */}
      {isMobileMode ? (
        <div style={{
          background: '#ffffff',
          border: '1px solid #e2e8f0',
          borderRadius: '14px',
          padding: '0.6rem 0.7rem',
          marginBottom: '0.5rem',
          display: 'flex',
          alignItems: 'center',
          gap: '0.55rem',
          boxShadow: '0 1px 4px rgba(15,23,42,0.04)',
        }}>
          <button
            type="button"
            onClick={() => navigate('/presentations?tab=buyer-master')}
            style={{
              width: '32px', height: '32px', borderRadius: '9px', border: '1px solid #e2e8f0',
              background: '#f8fafc', display: 'flex', alignItems: 'center', justifyContent: 'center',
              cursor: 'pointer', flexShrink: 0,
            }}
            title={ml('back_to_list', 'Back')}
          >
            <ArrowLeft size={16} color="#334155" />
          </button>

          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', minWidth: 0 }}>
              <h1 style={{
                margin: 0, fontSize: '0.98rem', fontWeight: 800, color: '#0f172a',
                whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
              }}>
                {sheet.buyer_name || 'Buyer'}
              </h1>
              <span style={{
                background: st.bg, color: st.color, border: `1px solid ${st.border}`,
                padding: '1px 7px', borderRadius: '999px', fontSize: '0.66rem', fontWeight: 700,
                whiteSpace: 'nowrap', flexShrink: 0,
              }}>
                {getStatusLabel(sheet.status)}
              </span>
              {(sheet.revision_number || 0) > 0 && (
                <span style={{
                  background: '#fff7ed', color: '#c2410c', border: '1px solid #fdba74',
                  padding: '1px 6px', borderRadius: '999px', fontSize: '0.64rem', fontWeight: 800,
                  whiteSpace: 'nowrap', flexShrink: 0,
                }}>
                  Rev #{sheet.revision_number}
                </span>
              )}
            </div>
            <div style={{ fontSize: '0.72rem', color: '#64748b', marginTop: '1px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {sheet.unit_name || ml('no_unit', 'No Unit')} • {sheet.sheet_date}
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '0.3rem', flexShrink: 0 }}>
            <VcifLangToggle lang={lang} onChange={setLang} tone="light" />
            <button
              type="button"
              onClick={openEditModal}
              style={{
                width: '30px', height: '30px', borderRadius: '8px', border: '1px solid #e2e8f0',
                background: '#f8fafc', display: 'flex', alignItems: 'center', justifyContent: 'center',
                cursor: 'pointer', color: '#334155',
              }}
              title={ml('details_btn', 'Edit Details')}
            >
              <Edit3 size={14} />
            </button>
          </div>
        </div>
      ) : (
        <div style={{
          background: '#ffffff',
          border: '1px solid #e2e8f0',
          borderRadius: '16px',
          padding: '1.15rem 1.35rem',
          marginBottom: '0.9rem',
          boxShadow: '0 2px 8px rgba(15,23,42,0.04)',
        }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '0.75rem' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.7rem' }}>
              <button
                type="button"
                onClick={() => navigate('/presentations?tab=buyer-master')}
                style={{
                  width: '38px', height: '38px', borderRadius: '10px', border: '1px solid #e2e8f0',
                  background: '#f8fafc', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer',
                }}
                title="Back to list"
              >
                <ArrowLeft size={19} color="#334155" />
              </button>
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                  <h1 style={{ margin: 0, fontSize: '1.35rem', fontWeight: 800, color: '#0f172a' }}>
                    {sheet.buyer_name || 'Buyer'}
                  </h1>
                  <span style={{
                    background: st.bg, color: st.color, border: `1px solid ${st.border}`,
                    padding: '2px 10px', borderRadius: '999px', fontSize: '0.73rem', fontWeight: 700,
                  }}>
                    {st.label}
                  </span>
                  {(sheet.revision_number || 0) > 0 && (
                    <span style={{
                      background: '#fff7ed', color: '#c2410c', border: '1px solid #fdba74',
                      padding: '2px 9px', borderRadius: '999px', fontSize: '0.72rem', fontWeight: 800,
                    }}>
                      Rev #{sheet.revision_number}
                    </span>
                  )}
                </div>
                <div style={{ fontSize: '0.78rem', color: '#64748b', marginTop: '3px', display: 'flex', flexWrap: 'wrap', gap: '0.6rem' }}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                    <Building2 size={13} /> {sheet.unit_name || 'No Unit'}
                  </span>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                    <Calendar size={13} /> {sheet.sheet_date}
                  </span>
                  <span>{formatPoLine(sheet.po_numbers)}</span>
                  <span>• <strong>{totalPhotos}</strong> photos • <strong>{totalItemsCount + 1}</strong> slides</span>
                </div>
              </div>
            </div>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center' }}>
              <button
                type="button"
                className="btn-secondary"
                onClick={openEditModal}
                style={{ padding: '0.45rem 0.75rem', fontSize: '0.8rem', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
              >
                <Edit3 size={14} /> Details
              </button>
              {!isDispatcher && (
                <>
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => setViewMode((m) => (m === 'preview' ? 'mobile' : 'preview'))}
                    style={{ padding: '0.45rem 0.75rem', fontSize: '0.8rem' }}
                  >
                    {viewMode === 'preview' ? 'Step Capture View' : 'Slide Preview & Arrange'}
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadPpt}
                    disabled={downloading || totalPhotos === 0}
                    style={{
                      padding: '0.5rem 0.95rem', borderRadius: '10px', border: 'none',
                      background: totalPhotos === 0 ? '#e2e8f0' : '#4f46e5',
                      color: totalPhotos === 0 ? '#94a3b8' : '#ffffff',
                      fontWeight: 700, fontSize: '0.84rem', cursor: totalPhotos === 0 ? 'not-allowed' : 'pointer',
                      display: 'inline-flex', alignItems: 'center', gap: '0.4rem',
                    }}
                  >
                    <Download size={15} /> {downloading ? 'Generating PPT...' : 'Download Brand PPT'}
                  </button>
                </>
              )}
              {sheet.status !== 'draft' && (
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={handleReopenSheet}
                  style={{ padding: '0.45rem 0.75rem', fontSize: '0.8rem', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                >
                  <RotateCcw size={14} /> {sheet.status === 'downloaded' ? 'Reopen to Revise' : 'Reopen'}
                </button>
              )}
            </div>
          </div>
          {sheet.status === 'draft' && (sheet.download_count || 0) > 0 && (
            <div style={{
              marginTop: '0.7rem', padding: '0.5rem 0.8rem', borderRadius: '10px',
              background: '#fff7ed', border: '1px solid #fdba74', color: '#9a3412', fontSize: '0.8rem', fontWeight: 700,
            }}>
              Editing Revision #{(sheet.revision_number || 0) + 1} (previously downloaded {sheet.download_count}×). Re-submit when finished so status becomes Revised — Ready.
            </div>
          )}
          {sheet.status !== 'draft' && sheet.revision_note && (
            <div style={{
              marginTop: '0.65rem', padding: '0.45rem 0.8rem', borderRadius: '10px',
              background: '#fff7ed', border: '1px solid #fed7aa', color: '#9a3412', fontSize: '0.8rem',
            }}>
              <strong>Rev #{sheet.revision_number} Note:</strong> {sheet.revision_note}
            </div>
          )}
        </div>
      )}

      {/* ── Mobile Revision Context Strip (only when revising or showing latest rev note) ── */}
      {isMobileMode && sheet.status === 'draft' && (sheet.download_count || 0) > 0 && (
        <div style={{
          marginBottom: '0.45rem', padding: '0.35rem 0.65rem', borderRadius: '9px',
          background: '#fff7ed', border: '1px solid #fdba74', color: '#9a3412',
          fontSize: '0.72rem', fontWeight: 700, textAlign: 'center',
        }}>
          {ml('revision_editing_banner', `Editing Rev #${(sheet.revision_number || 0) + 1} — tap Submit Rev when done.`, { num: (sheet.revision_number || 0) + 1 })}
        </div>
      )}
      {isMobileMode && sheet.status === 'revised' && sheet.revision_note && (
        <div style={{
          marginBottom: '0.45rem', padding: '0.35rem 0.65rem', borderRadius: '9px',
          background: '#fff7ed', border: '1px solid #fed7aa', color: '#9a3412',
          fontSize: '0.72rem', textAlign: 'center',
        }}>
          <strong>Rev #{sheet.revision_number}:</strong> {sheet.revision_note}
        </div>
      )}

      {/* ── PO & Item Selector Strip (1 Item = 1 Slide) ── */}
      {isMobileMode ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.38rem', marginBottom: '0.5rem' }}>
          {/* Row 1: PO Pills */}
          <div style={{
            display: 'flex', alignItems: 'center', gap: '0.38rem', overflowX: 'auto',
            scrollbarWidth: 'none', paddingBottom: '1px',
          }}>
            {pos.map((po, idx) => {
              const isActive = idx === activePoIdx;
              const poItems = po.items || [];
              const hasMissing = poItems.length > 0
                ? poItems.some((it) => categories.some((c) => !((it.category_counts || {})[c.key] > 0)))
                : categories.some((c) => !((po.category_counts || {})[c.key] > 0));
              return (
                <button
                  key={po.id}
                  type="button"
                  onClick={() => { setActivePoIdx(idx); setActiveItemIdx(0); }}
                  style={{
                    flexShrink: 0,
                    display: 'inline-flex', alignItems: 'center', gap: '0.32rem',
                    padding: '0.4rem 0.72rem', borderRadius: '999px', cursor: 'pointer',
                    border: isActive ? 'none' : '1px solid #cbd5e1',
                    background: isActive ? '#4f46e5' : '#ffffff',
                    color: isActive ? '#ffffff' : '#334155',
                    fontWeight: 700, fontSize: '0.79rem',
                  }}
                >
                  {hasMissing && (
                    <span style={{
                      width: '6px', height: '6px', borderRadius: '50%',
                      background: isActive ? '#fde047' : '#ef4444', flexShrink: 0,
                    }} />
                  )}
                  <span>PO {po.po_number}</span>
                  <span style={{
                    fontSize: '0.68rem', padding: '0 6px', borderRadius: '999px',
                    background: isActive ? 'rgba(255,255,255,0.24)' : '#f1f5f9',
                    color: isActive ? '#ffffff' : '#475569',
                  }}>
                    {po.photo_count || 0}
                  </span>
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => setPoModal({ mode: 'add', value: '' })}
              style={{
                flexShrink: 0,
                padding: '0.4rem 0.68rem', borderRadius: '999px',
                border: '1px solid #c7d2fe', background: '#eef2ff', color: '#4338ca',
                fontSize: '0.77rem', fontWeight: 800, cursor: 'pointer',
                display: 'inline-flex', alignItems: 'center', gap: '2px',
              }}
            >
              <Plus size={13} /> PO
            </button>
          </div>

          {/* Row 2: Item Pills for Active PO */}
          {activePo && (
            <div style={{
              display: 'flex', alignItems: 'center', gap: '0.35rem', overflowX: 'auto',
              scrollbarWidth: 'none', paddingBottom: '1px',
            }}>
              {activeItems.map((it, itIdx) => {
                const isActive = itIdx === activeItemIdx;
                const itMissing = categories.some((c) => !((it.category_counts || {})[c.key] > 0));
                return (
                  <button
                    key={it.id}
                    type="button"
                    onClick={() => setActiveItemIdx(itIdx)}
                    style={{
                      flexShrink: 0,
                      display: 'inline-flex', alignItems: 'center', gap: '0.3rem',
                      padding: '0.3rem 0.65rem', borderRadius: '999px', cursor: 'pointer',
                      border: isActive ? '1.5px solid #0f766e' : '1px solid #cbd5e1',
                      background: isActive ? '#f0fdfa' : '#f8fafc',
                      color: isActive ? '#0f766e' : '#475569',
                      fontWeight: 700, fontSize: '0.74rem',
                    }}
                  >
                    {itMissing && (
                      <span style={{
                        width: '5px', height: '5px', borderRadius: '50%',
                        background: '#ef4444', flexShrink: 0,
                      }} />
                    )}
                    <span>{it.item_name}</span>
                    <span style={{
                      fontSize: '0.66rem', padding: '0 5px', borderRadius: '999px',
                      background: isActive ? '#ccfbf1' : '#e2e8f0',
                      color: isActive ? '#0f766e' : '#475569',
                    }}>
                      {it.photo_count || 0}
                    </span>
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() => setItemModal({ mode: 'add', poId: activePo.id, value: `Item ${activeItems.length + 1}` })}
                style={{
                  flexShrink: 0,
                  padding: '0.3rem 0.62rem', borderRadius: '999px',
                  border: '1px dashed #0f766e', background: '#f0fdfa', color: '#0f766e',
                  fontSize: '0.73rem', fontWeight: 800, cursor: 'pointer',
                  display: 'inline-flex', alignItems: 'center', gap: '2px',
                }}
              >
                <Plus size={12} /> {ml('item_word', 'Item')}
              </button>
            </div>
          )}
        </div>
      ) : (
        <div style={{
          background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '14px',
          padding: '0.75rem 0.9rem', marginBottom: '0.9rem',
        }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap', marginBottom: '0.55rem' }}>
            <span style={{ fontSize: '0.78rem', fontWeight: 700, color: '#475569' }}>
              Slide 1: Cover &nbsp;→&nbsp; {pos.length} PO{pos.length !== 1 ? 's' : ''} • {totalItemsCount} Item Slide{totalItemsCount !== 1 ? 's' : ''}
            </span>
            <button
              type="button"
              onClick={() => setPoModal({ mode: 'add', value: '' })}
              style={{
                padding: '0.35rem 0.75rem', borderRadius: '999px', border: '1px dashed #4f46e5',
                background: '#eef2ff', color: '#4338ca', fontSize: '0.78rem', fontWeight: 800,
                cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '3px',
              }}
            >
              <Plus size={14} /> Add PO
            </button>
          </div>

          <div style={{ display: 'flex', gap: '0.5rem', overflowX: 'auto', paddingBottom: '0.45rem' }}>
            {pos.map((po, idx) => {
              const isActive = idx === activePoIdx;
              return (
                <div
                  key={po.id}
                  onClick={() => { setActivePoIdx(idx); setActiveItemIdx(0); }}
                  style={{
                    flexShrink: 0,
                    display: 'flex', alignItems: 'center', gap: '0.45rem',
                    padding: '0.5rem 0.85rem', borderRadius: '12px', cursor: 'pointer',
                    border: isActive ? '2px solid #4f46e5' : '1px solid #e2e8f0',
                    background: isActive ? '#eef2ff' : '#f8fafc',
                    color: isActive ? '#3730a3' : '#334155',
                    fontWeight: 700, fontSize: '0.83rem',
                  }}
                >
                  <span>PO # {po.po_number}</span>
                  <span style={{
                    fontSize: '0.72rem', padding: '1px 6px', borderRadius: '999px',
                    background: isActive ? '#c7d2fe' : '#e2e8f0',
                  }}>
                    {(po.items || []).length || 1} item{((po.items || []).length || 1) !== 1 ? 's' : ''}
                  </span>
                  {isActive && (
                    <div style={{ display: 'inline-flex', gap: '2px', marginLeft: '2px' }} onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        onClick={() => setPoModal({ mode: 'edit', poId: po.id, value: po.po_number })}
                        style={{ border: 'none', background: 'transparent', color: '#4338ca', cursor: 'pointer', padding: '2px' }}
                        title="Edit PO number"
                      >
                        <Edit3 size={13} />
                      </button>
                      {pos.length > 1 && (
                        <button
                          type="button"
                          onClick={() => handleDeletePo(po)}
                          style={{ border: 'none', background: 'transparent', color: '#dc2626', cursor: 'pointer', padding: '2px' }}
                          title="Delete PO"
                        >
                          <Trash2 size={13} />
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Desktop Item Slides Strip for Active PO */}
          {activePo && (
            <div style={{
              display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap',
              borderTop: '1px solid #f1f5f9', paddingTop: '0.55rem',
            }}>
              <span style={{ fontSize: '0.75rem', fontWeight: 700, color: '#64748b', marginRight: '0.2rem' }}>
                Items in PO # {activePo.po_number}:
              </span>
              {activeItems.map((it, itIdx) => {
                const isActive = itIdx === activeItemIdx;
                const slideNo = getSlideNumberFor(activePoIdx, itIdx);
                return (
                  <div
                    key={it.id}
                    onClick={() => setActiveItemIdx(itIdx)}
                    style={{
                      display: 'inline-flex', alignItems: 'center', gap: '0.38rem',
                      padding: '0.36rem 0.72rem', borderRadius: '999px', cursor: 'pointer',
                      border: isActive ? '2px solid #0f766e' : '1px solid #cbd5e1',
                      background: isActive ? '#f0fdfa' : '#f8fafc',
                      color: isActive ? '#0f766e' : '#334155',
                      fontWeight: 700, fontSize: '0.79rem',
                    }}
                  >
                    <span style={{ fontSize: '0.68rem', fontWeight: 800, opacity: 0.75 }}>S{slideNo}</span>
                    <span>{it.item_name}</span>
                    <span style={{
                      fontSize: '0.7rem', padding: '0 6px', borderRadius: '999px',
                      background: isActive ? '#ccfbf1' : '#e2e8f0',
                    }}>
                      {it.photo_count || 0}
                    </span>
                    {isActive && (
                      <div style={{ display: 'inline-flex', gap: '2px' }} onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          onClick={() => setItemModal({ mode: 'edit', itemId: it.id, value: it.item_name })}
                          style={{ border: 'none', background: 'transparent', color: '#0f766e', cursor: 'pointer', padding: '1px' }}
                          title="Rename item"
                        >
                          <Edit3 size={12} />
                        </button>
                        {activeItems.length > 1 && (
                          <button
                            type="button"
                            onClick={() => handleDeleteItem(activePo, it)}
                            style={{ border: 'none', background: 'transparent', color: '#dc2626', cursor: 'pointer', padding: '1px' }}
                            title="Delete item"
                          >
                            <Trash2 size={12} />
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
              <button
                type="button"
                onClick={() => setItemModal({ mode: 'add', poId: activePo.id, value: `Item ${activeItems.length + 1}` })}
                style={{
                  padding: '0.32rem 0.68rem', borderRadius: '999px',
                  border: '1px dashed #0f766e', background: '#f0fdfa', color: '#0f766e',
                  fontSize: '0.76rem', fontWeight: 800, cursor: 'pointer',
                  display: 'inline-flex', alignItems: 'center', gap: '2px',
                }}
              >
                <Plus size={13} /> Add Item
              </button>
            </div>
          )}
        </div>
      )}

      {/* ══════════════════════════════════════════════════════════════════════════
          MOBILE STEP-BY-STEP CAPTURE MODE
      ══════════════════════════════════════════════════════════════════════════ */}
      {viewMode === 'mobile' && activePo && activeCategory && (
        <>
          {/* Compact 4-Step Sequence Tabs */}
          <div style={{
            display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: '0.32rem',
            marginBottom: '0.45rem',
          }}>
            {categories.map((cat, idx) => {
              const cnt = (activePoPhotosByCategory[cat.key] || []).length;
              const isActive = idx === activeCatIdx;
              return (
                <button
                  key={cat.key}
                  type="button"
                  onClick={() => setActiveCatIdx(idx)}
                  style={{
                    padding: '0.42rem 0.18rem',
                    borderRadius: '10px',
                    border: isActive ? '1.5px solid #4f46e5' : '1px solid #e2e8f0',
                    background: isActive ? '#eef2ff' : (cnt > 0 ? '#f0fdf4' : '#ffffff'),
                    color: isActive ? '#3730a3' : (cnt > 0 ? '#15803d' : '#475569'),
                    fontWeight: 700,
                    fontSize: '0.71rem',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '3px',
                    cursor: 'pointer',
                    minWidth: 0,
                    whiteSpace: 'nowrap',
                  }}
                >
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {MOBILE_SHORT_LABELS[cat.key] || cat.short_title}
                  </span>
                  <span style={{
                    fontSize: '0.67rem', padding: '0 4px', borderRadius: '999px',
                    background: cnt > 0 ? '#bbf7d0' : '#f1f5f9',
                    color: cnt > 0 ? '#15803d' : '#64748b',
                    flexShrink: 0,
                  }}>
                    {cnt}
                  </span>
                </button>
              );
            })}
          </div>

          {/* One-line subtle hint */}
          <div style={{
            fontSize: '0.73rem', color: '#475569', fontWeight: 500,
            padding: '0.2rem 0.25rem 0.45rem', textAlign: 'center',
          }}>
            {MOBILE_SHORT_HINTS[activeCategory.key] || activeCategory.instruction}
          </div>

          {/* Capture Action Buttons */}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.5rem', marginBottom: '0.6rem' }}>
            <button
              type="button"
              disabled={uploading}
              onClick={() => triggerCamera(activePo.id, activeItem?.id, activeCategory.key)}
              style={{
                padding: '0.68rem 0.6rem', borderRadius: '11px', border: 'none',
                background: '#4f46e5', color: '#ffffff', fontWeight: 800, fontSize: '0.86rem',
                display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.4rem',
                cursor: uploading ? 'wait' : 'pointer', boxShadow: '0 3px 10px rgba(79,70,229,0.22)',
              }}
            >
              <Camera size={17} /> {ml('take_photo', 'Take Photo')}
            </button>
            <label
              style={{
                position: 'relative', overflow: 'hidden',
                padding: '0.68rem 0.6rem', borderRadius: '11px', border: '1.5px solid #c7d2fe',
                background: '#eef2ff', color: '#3730a3', fontWeight: 800, fontSize: '0.84rem',
                display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.35rem',
                cursor: uploading ? 'wait' : 'pointer', opacity: uploading ? 0.65 : 1,
                userSelect: 'none',
              }}
            >
              <ImageIcon size={16} /> {ml('pick_gallery_short', 'Gallery')}
              <input
                type="file"
                accept="image/*"
                multiple
                disabled={uploading}
                onChange={handleGalleryPickedFor(activePo.id, activeItem?.id, activeCategory.key)}
                style={{
                  position: 'absolute', inset: 0, width: '100%', height: '100%',
                  opacity: 0, cursor: uploading ? 'wait' : 'pointer',
                }}
              />
            </label>
          </div>

          {uploading && (
            <div style={{
              background: '#eef2ff', color: '#3730a3', padding: '0.45rem 0.75rem', borderRadius: '9px',
              textAlign: 'center', fontWeight: 700, fontSize: '0.8rem', marginBottom: '0.5rem',
            }}>
              {uploadProgress || ml('saving_photo', 'Uploading...')}
            </div>
          )}

          {/* Uploaded Photos Grid */}
          {activeStepPhotos.length === 0 ? (
            <div style={{
              background: '#ffffff', border: '1.5px dashed #cbd5e1', borderRadius: '14px',
              padding: '1.75rem 1rem', textAlign: 'center', color: '#64748b',
            }}>
              <Camera size={28} color="#94a3b8" style={{ marginBottom: '0.35rem' }} />
              <div style={{ fontWeight: 700, color: '#475569', fontSize: '0.85rem' }}>
                {ml('no_photos_step', 'No photos yet')}
              </div>
            </div>
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '0.5rem' }}>
              {activeStepPhotos.map((photo, idx) => (
                <div
                  key={photo.id}
                  style={{
                    background: '#ffffff', border: '1px solid #cbd5e1', borderRadius: '12px',
                    overflow: 'hidden', display: 'flex', flexDirection: 'column',
                  }}
                >
                  <div style={{ position: 'relative', aspectRatio: '4 / 3', background: '#0f172a' }}>
                    <img
                      src={photo.image}
                      alt={`${activeCategory.title} #${idx + 1}`}
                      onClick={() => setLightboxPhoto(photo)}
                      style={{ width: '100%', height: '100%', objectFit: 'cover', cursor: 'pointer' }}
                    />
                    <span style={{
                      position: 'absolute', top: '5px', left: '5px',
                      background: 'rgba(15,23,42,0.75)', color: '#fff',
                      fontSize: '0.68rem', fontWeight: 800, padding: '1px 6px', borderRadius: '999px',
                    }}>
                      {idx + 1}
                    </span>
                  </div>
                  <div style={{
                    padding: '0.28rem 0.38rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '3px',
                  }}>
                    <div style={{ display: 'flex', gap: '3px' }}>
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => handleMovePhoto(photo.id, { direction: 'left' })}
                        style={{
                          width: '28px', height: '26px', borderRadius: '6px', border: '1px solid #e2e8f0',
                          background: idx === 0 ? '#f8fafc' : '#fff', color: idx === 0 ? '#cbd5e1' : '#334155',
                          display: 'flex', alignItems: 'center', justifyContent: 'center',
                          cursor: idx === 0 ? 'default' : 'pointer', padding: 0,
                        }}
                      >
                        <ChevronLeft size={13} />
                      </button>
                      <button
                        type="button"
                        disabled={idx === activeStepPhotos.length - 1}
                        onClick={() => handleMovePhoto(photo.id, { direction: 'right' })}
                        style={{
                          width: '28px', height: '26px', borderRadius: '6px', border: '1px solid #e2e8f0',
                          background: idx === activeStepPhotos.length - 1 ? '#f8fafc' : '#fff',
                          color: idx === activeStepPhotos.length - 1 ? '#cbd5e1' : '#334155',
                          display: 'flex', alignItems: 'center', justifyContent: 'center',
                          cursor: idx === activeStepPhotos.length - 1 ? 'default' : 'pointer', padding: 0,
                        }}
                      >
                        <ChevronRight size={13} />
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleDeletePhoto(photo)}
                      style={{
                        width: '28px', height: '26px', borderRadius: '6px', border: '1px solid #fecaca',
                        background: '#fef2f2', color: '#dc2626', cursor: 'pointer',
                        display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 0,
                      }}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Compact Step Prev / Next */}
          {(activeCatIdx > 0 || activeCatIdx < categories.length - 1 || activeItemIdx < activeItems.length - 1 || activePoIdx < pos.length - 1) && (
            <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.65rem' }}>
              {activeCatIdx > 0 && (
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => setActiveCatIdx((i) => i - 1)}
                  style={{ flex: 1, padding: '0.55rem', borderRadius: '10px', fontWeight: 700, fontSize: '0.82rem' }}
                >
                  {ml('prev_step_short', '← Back')}
                </button>
              )}
              {activeCatIdx < categories.length - 1 ? (
                <button
                  type="button"
                  onClick={() => setActiveCatIdx((i) => i + 1)}
                  style={{
                    flex: 1, padding: '0.55rem', borderRadius: '10px', border: '1px solid #4f46e5',
                    background: '#eef2ff', color: '#3730a3', fontWeight: 800, fontSize: '0.82rem', cursor: 'pointer',
                    display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '3px',
                  }}
                >
                  {ml('next_step_short', 'Next')} <ChevronRight size={15} />
                </button>
              ) : activeItemIdx < activeItems.length - 1 ? (
                <button
                  type="button"
                  onClick={() => { setActiveItemIdx((i) => i + 1); setActiveCatIdx(0); }}
                  style={{
                    flex: 1, padding: '0.55rem', borderRadius: '10px', border: '1px solid #0f766e',
                    background: '#f0fdfa', color: '#0f766e', fontWeight: 800, fontSize: '0.82rem', cursor: 'pointer',
                    display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '3px',
                  }}
                >
                  {ml('next_item_short', 'Next Item →')}
                </button>
              ) : activePoIdx < pos.length - 1 ? (
                <button
                  type="button"
                  onClick={() => { setActivePoIdx((i) => i + 1); setActiveItemIdx(0); setActiveCatIdx(0); }}
                  style={{
                    flex: 1, padding: '0.55rem', borderRadius: '10px', border: '1px solid #16a34a',
                    background: '#f0fdf4', color: '#15803d', fontWeight: 800, fontSize: '0.82rem', cursor: 'pointer',
                    display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '3px',
                  }}
                >
                  {ml('next_po_short', 'Next PO →')}
                </button>
              ) : null}
            </div>
          )}

          {/* Slim Sticky Bottom Bar */}
          <div style={{
            position: 'fixed', bottom: 0, left: 0, right: 0, zIndex: 900,
            background: '#ffffff', borderTop: '1px solid #e2e8f0',
            padding: '0.55rem 0.85rem', boxShadow: '0 -4px 16px rgba(15,23,42,0.07)',
          }}>
            <div style={{ maxWidth: '560px', margin: '0 auto', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem' }}>
              <div style={{ fontSize: '0.8rem', color: '#475569', whiteSpace: 'nowrap' }}>
                <strong style={{ color: '#0f172a' }}>{totalPhotos}</strong> {ml('photos_word', 'photos')}
              </div>
              {sheet.status === 'draft' ? (
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
                  <button
                    type="button"
                    onClick={handleSaveDraft}
                    disabled={submitting || uploading}
                    style={{
                      padding: '0.58rem 0.85rem', borderRadius: '10px',
                      border: '1.5px solid #c7d2fe', background: '#eef2ff',
                      color: '#3730a3', fontWeight: 800, fontSize: '0.82rem',
                      cursor: 'pointer', whiteSpace: 'nowrap',
                    }}
                  >
                    {ml('save_draft', 'Save Draft')}
                  </button>
                  <button
                    type="button"
                    onClick={handleSubmitSheet}
                    disabled={submitting}
                    style={{
                      padding: '0.6rem 1rem', borderRadius: '10px', border: 'none',
                      background: submitting ? '#94a3b8' : ((sheet.download_count || 0) > 0 ? '#ea580c' : '#16a34a'),
                      color: '#ffffff', fontWeight: 800, fontSize: '0.84rem',
                      cursor: submitting ? 'wait' : 'pointer',
                      display: 'inline-flex', alignItems: 'center', gap: '0.35rem',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    <Send size={14} /> {submitting ? ml('submitting', 'Sending...') : ((sheet.download_count || 0) > 0 ? ml('submit_revision', 'Submit Rev') : ml('submit_short', 'Submit'))}
                  </button>
                </div>
              ) : (
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                  <span style={{
                    padding: '0.42rem 0.7rem', borderRadius: '9px',
                    background: sheet.status === 'revised' ? '#ffedd5' : (sheet.status === 'downloaded' ? '#e0f2fe' : '#dcfce7'),
                    color: sheet.status === 'revised' ? '#c2410c' : (sheet.status === 'downloaded' ? '#0369a1' : '#15803d'),
                    fontWeight: 800, fontSize: '0.78rem', display: 'inline-flex', alignItems: 'center', gap: '4px',
                  }}>
                    <CheckCircle2 size={14} /> {getStatusLabel(sheet.status)}
                  </span>
                  <button
                    type="button"
                    onClick={handleReopenSheet}
                    style={{
                      padding: '0.42rem 0.7rem', borderRadius: '9px', border: '1px solid #cbd5e1',
                      background: '#f8fafc', color: '#334155', fontWeight: 700, fontSize: '0.78rem',
                      display: 'inline-flex', alignItems: 'center', gap: '4px', cursor: 'pointer',
                    }}
                  >
                    <RotateCcw size={13} /> {sheet.status === 'downloaded' ? ml('revise_btn', 'Revise') : ml('reopen_btn', 'Reopen')}
                  </button>
                </div>
              )}
            </div>
          </div>
        </>
      )}

      {/* ══════════════════════════════════════════════════════════════════════════
          OFFICE DESKTOP LIVE PPT SLIDE PREVIEW & ARRANGE MODE
      ══════════════════════════════════════════════════════════════════════════ */}
      {viewMode === 'preview' && activePo && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
          {/* Side-by-side Live Miniature Cover + Active PO Slide Preview */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(360px, 1fr))', gap: '1rem' }}>
            {/* Slide 1 Cover Preview */}
            <div style={{ background: '#ffffff', border: '1px solid #cbd5e1', borderRadius: '14px', padding: '0.9rem' }}>
              <div style={{ fontSize: '0.78rem', fontWeight: 800, color: '#475569', marginBottom: '0.5rem', display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                <Presentation size={14} color="#4f46e5" /> SLIDE 1 PREVIEW — COVER (Exact Export Design)
              </div>
              <div style={{
                position: 'relative', width: '100%', aspectRatio: '16 / 9',
                background: '#ffffff', border: '1px solid #e2e8f0', boxShadow: '0 4px 16px rgba(15,23,42,0.06)',
                display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
                padding: '8% 10%', textAlign: 'center', color: '#000000', fontFamily: 'Calibri, "Segoe UI", sans-serif',
              }}>
                <div style={{ fontSize: 'clamp(1rem, 2.3vw, 1.85rem)', lineHeight: 1.18 }}>
                  Buyer – {sheet.buyer_name || 'Buyer'}
                </div>
                <div style={{ fontSize: 'clamp(1rem, 2.3vw, 1.85rem)', lineHeight: 1.25, marginTop: '0.2rem' }}>
                  {formatPoLine(sheet.po_numbers)}
                </div>
                <div style={{ fontSize: 'clamp(1rem, 2.3vw, 1.85rem)', lineHeight: 1.2, marginTop: '1.35rem' }}>
                  Brand PPT
                </div>
              </div>
            </div>

            {/* Active PO Item Collage Slide Preview */}
            <div style={{ background: '#ffffff', border: '1px solid #cbd5e1', borderRadius: '14px', padding: '0.9rem' }}>
              <div style={{ fontSize: '0.78rem', fontWeight: 800, color: '#475569', marginBottom: '0.5rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span>SLIDE {activeSlideNumber} PREVIEW — PO # {activePo.po_number}{activeItem ? ` · ${activeItem.item_name}` : ''} ({activeSlidePhotos.length} photos)</span>
              </div>
              <div style={{
                position: 'relative', width: '100%', aspectRatio: '16 / 9',
                background: '#ffffff', border: '1px solid #e2e8f0', boxShadow: '0 4px 16px rgba(15,23,42,0.06)',
                overflow: 'hidden',
              }}>
                {activeSlidePhotos.length === 0 ? (
                  <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#94a3b8', fontSize: '0.9rem' }}>
                    Upload photos below to preview PO # {activePo.po_number}{activeItem ? ` · ${activeItem.item_name}` : ''} slide
                  </div>
                ) : (
                  computeSlideRows(activeSlidePhotos, aspectMap).flat().map((item) => (
                    <img
                      key={item.photo.id}
                      src={item.photo.image}
                      alt=""
                      onClick={() => setLightboxPhoto(item.photo)}
                      style={{
                        position: 'absolute',
                        left: `${item.left * 100}%`,
                        top: `${item.top * 100}%`,
                        width: `${item.width * 100}%`,
                        height: `${item.height * 100}%`,
                        objectFit: 'contain',
                        cursor: 'pointer',
                      }}
                    />
                  ))
                )}
              </div>
            </div>
          </div>

          {/* 4 Ordered Category Buckets */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
            {categories.map((cat) => {
              const photos = activePoPhotosByCategory[cat.key] || [];
              return (
                <div
                  key={cat.key}
                  style={{
                    background: '#ffffff', border: '1px solid #cbd5e1', borderRadius: '14px', overflow: 'hidden',
                  }}
                >
                  <div style={{
                    background: '#eef2ff', borderBottom: '1px solid #c7d2fe', padding: '0.75rem 1rem',
                    display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem',
                  }}>
                    <div>
                      <div style={{ fontWeight: 800, color: '#1e1b4b', fontSize: '0.96rem' }}>
                        {cat.short_title} — {cat.title} ({photos.length})
                      </div>
                      <div style={{ fontSize: '0.77rem', color: '#475569' }}>{cat.instruction}</div>
                    </div>
                    <div style={{ display: 'flex', gap: '0.45rem' }}>
                      <label
                        style={{
                          position: 'relative', overflow: 'hidden',
                          padding: '0.42rem 0.85rem', borderRadius: '8px', border: 'none',
                          background: '#4f46e5', color: '#ffffff', fontWeight: 700, fontSize: '0.8rem',
                          display: 'inline-flex', alignItems: 'center', gap: '4px',
                          cursor: uploading ? 'wait' : 'pointer', opacity: uploading ? 0.65 : 1,
                        }}
                      >
                        <Plus size={14} /> Add Photos
                        <input
                          type="file"
                          accept="image/*"
                          multiple
                          disabled={uploading}
                          onChange={handleGalleryPickedFor(activePo.id, activeItem?.id, cat.key)}
                          style={{
                            position: 'absolute', inset: 0, width: '100%', height: '100%',
                            opacity: 0, cursor: uploading ? 'wait' : 'pointer',
                          }}
                        />
                      </label>
                    </div>
                  </div>

                  {photos.length === 0 ? (
                    <div style={{ padding: '1.5rem', textAlign: 'center', color: '#94a3b8', fontSize: '0.85rem' }}>
                      No photos in "{cat.title}" for PO # {activePo.po_number}{activeItem ? ` · ${activeItem.item_name}` : ''}.
                    </div>
                  ) : (
                    <div style={{
                      padding: '1rem', display: 'grid',
                      gridTemplateColumns: 'repeat(auto-fill, minmax(175px, 1fr))', gap: '0.85rem',
                    }}>
                      {photos.map((photo, idx) => (
                        <div
                          key={photo.id}
                          style={{
                            border: '1px solid #e2e8f0', borderRadius: '12px', overflow: 'hidden',
                            background: '#ffffff', display: 'flex', flexDirection: 'column',
                          }}
                        >
                          <div style={{ position: 'relative', aspectRatio: '4 / 3', background: '#f8fafc' }}>
                            <img
                              src={photo.image}
                              alt=""
                              onClick={() => setLightboxPhoto(photo)}
                              style={{ width: '100%', height: '100%', objectFit: 'contain', cursor: 'pointer' }}
                            />
                            <span style={{
                              position: 'absolute', top: '6px', left: '6px',
                              background: 'rgba(15,23,42,0.78)', color: '#fff',
                              fontSize: '0.7rem', fontWeight: 800, padding: '2px 7px', borderRadius: '999px',
                            }}>
                              #{idx + 1}
                            </span>
                            <button
                              type="button"
                              onClick={() => setLightboxPhoto(photo)}
                              style={{
                                position: 'absolute', top: '6px', right: '6px',
                                background: 'rgba(255,255,255,0.9)', border: 'none', borderRadius: '6px',
                                padding: '3px', cursor: 'pointer', display: 'flex',
                              }}
                              title="Zoom"
                            >
                              <ZoomIn size={13} color="#334155" />
                            </button>
                          </div>

                          <div style={{ padding: '0.45rem', display: 'flex', flexDirection: 'column', gap: '0.35rem', borderTop: '1px solid #f1f5f9' }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '4px' }}>
                              <div style={{ display: 'flex', gap: '3px' }}>
                                <button
                                  type="button"
                                  disabled={idx === 0}
                                  onClick={() => handleMovePhoto(photo.id, { direction: 'left' })}
                                  style={{
                                    padding: '3px 6px', borderRadius: '6px', border: '1px solid #cbd5e1',
                                    background: idx === 0 ? '#f1f5f9' : '#fff', cursor: idx === 0 ? 'default' : 'pointer',
                                  }}
                                  title="Move earlier"
                                >
                                  <ChevronLeft size={13} />
                                </button>
                                <button
                                  type="button"
                                  disabled={idx === photos.length - 1}
                                  onClick={() => handleMovePhoto(photo.id, { direction: 'right' })}
                                  style={{
                                    padding: '3px 6px', borderRadius: '6px', border: '1px solid #cbd5e1',
                                    background: idx === photos.length - 1 ? '#f1f5f9' : '#fff',
                                    cursor: idx === photos.length - 1 ? 'default' : 'pointer',
                                  }}
                                  title="Move later"
                                >
                                  <ChevronRight size={13} />
                                </button>
                              </div>
                              <button
                                type="button"
                                onClick={() => handleDeletePhoto(photo)}
                                style={{
                                  padding: '3px 6px', borderRadius: '6px', border: '1px solid #fecaca',
                                  background: '#fef2f2', color: '#dc2626', cursor: 'pointer',
                                }}
                                title="Delete photo"
                              >
                                <Trash2 size={13} />
                              </button>
                            </div>

                            <select
                              value={photo.category}
                              onChange={(e) => handleMovePhoto(photo.id, { target_category: e.target.value })}
                              style={{
                                width: '100%', padding: '3px 5px', borderRadius: '6px',
                                border: '1px solid #cbd5e1', fontSize: '0.72rem', color: '#334155', background: '#f8fafc',
                              }}
                              title="Move to another sequence step"
                            >
                              {categories.map((opt) => (
                                <option key={opt.key} value={opt.key}>
                                  {opt.short_title}
                                </option>
                              ))}
                            </select>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ── Submit Revision Modal (optional note when resubmitting after download) ── */}
      {showRevisionModal && createPortal(
        <div
          className="modal-overlay"
          style={{ zIndex: 1000002, position: 'fixed', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem' }}
          onClick={() => setShowRevisionModal(false)}
        >
          <div
            className="modal-content"
            style={{ maxWidth: '400px', width: '100%', borderRadius: '16px', overflow: 'hidden' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header" style={{ padding: '0.8rem 1rem', background: '#fff7ed', borderBottom: '1px solid #fdba74' }}>
              <h2 style={{ margin: 0, fontSize: '1rem', color: '#9a3412' }}>
                {ml('revision_modal_title', `Submit Revision (Rev #${(sheet.revision_number || 0) + 1})`, { num: (sheet.revision_number || 0) + 1 })}
              </h2>
              <button type="button" className="modal-close" onClick={() => setShowRevisionModal(false)}><X size={18} /></button>
            </div>
            <form
              onSubmit={(e) => { e.preventDefault(); executeSubmit(revisionNote); }}
              style={{ padding: '0.9rem 1rem', display: 'flex', flexDirection: 'column', gap: '0.7rem' }}
            >
              <div>
                <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>
                  {ml('revision_note_label', 'What changed? (Optional)')}
                </label>
                <textarea
                  rows={3}
                  value={revisionNote}
                  onChange={(e) => setRevisionNote(e.target.value)}
                  placeholder={ml('revision_note_ph', 'e.g. Updated green seal & carton barcode per QC')}
                  style={{
                    width: '100%', padding: '0.55rem 0.7rem', borderRadius: '10px',
                    border: '1.5px solid #cbd5e1', fontSize: '15px', fontFamily: 'inherit',
                    resize: 'vertical', boxSizing: 'border-box',
                  }}
                />
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem' }}>
                <button type="button" className="btn-secondary" onClick={() => setShowRevisionModal(false)}>
                  {ml('cancel', 'Cancel')}
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  style={{
                    padding: '0.55rem 1rem', borderRadius: '10px', border: 'none',
                    background: '#ea580c', color: '#ffffff', fontWeight: 800, fontSize: '0.86rem',
                    cursor: submitting ? 'wait' : 'pointer',
                  }}
                >
                  {submitting ? ml('submitting', 'Sending...') : ml('submit_revision', 'Submit Rev')}
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

      {/* ── Missing Required Photos Modal (jumps straight to missing PO/section) ── */}
      {missingReport && createPortal(
        <div
          className="modal-overlay"
          style={{ zIndex: 1000002, position: 'fixed', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem' }}
          onClick={() => setMissingReport(null)}
        >
          <div
            className="modal-content"
            style={{ maxWidth: '420px', width: '100%', borderRadius: '16px', overflow: 'hidden' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header" style={{ padding: '0.8rem 1rem', background: '#fef2f2', borderBottom: '1px solid #fecaca' }}>
              <h2 style={{ margin: 0, fontSize: '1rem', color: '#991b1b', display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
                <AlertTriangle size={18} color="#dc2626" /> {ml('missing_photos_title', 'Missing Required Photos')}
              </h2>
              <button type="button" className="modal-close" onClick={() => setMissingReport(null)}><X size={18} /></button>
            </div>
            <div style={{ padding: '0.9rem 1rem', display: 'flex', flexDirection: 'column', gap: '0.7rem', maxHeight: '65dvh', overflowY: 'auto' }}>
              <div style={{ fontSize: '0.84rem', color: '#334155', lineHeight: 1.4 }}>
                {missingReport.missing.length > 0
                  ? ml('missing_photos_hint', 'Each PO needs at least 1 photo in all 4 sections before submitting. Tap a section below to add it:')
                  : missingReport.detail}
              </div>

              {missingReport.missing.map((item) => (
                <div
                  key={`${item.po_id}_${item.item_id || 'default'}`}
                  style={{
                    background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '12px',
                    padding: '0.65rem 0.75rem',
                  }}
                >
                  <div style={{ fontSize: '0.84rem', fontWeight: 800, color: '#0f172a', marginBottom: '0.45rem' }}>
                    PO # {item.po_number}{item.item_name ? ` — ${item.item_name}` : ''}
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem' }}>
                    {item.categories.map((cat) => (
                      <button
                        key={cat.key}
                        type="button"
                        onClick={() => handleJumpToMissing(item.po_id, item.item_id, cat.key)}
                        style={{
                          padding: '0.36rem 0.7rem', borderRadius: '999px',
                          border: '1px solid #fca5a5', background: '#fef2f2', color: '#b91c1c',
                          fontSize: '0.78rem', fontWeight: 700, cursor: 'pointer',
                        }}
                      >
                        + {MOBILE_SHORT_LABELS[cat.key] || cat.short_title || cat.title}
                      </button>
                    ))}
                  </div>
                </div>
              ))}

              <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '0.2rem' }}>
                <button
                  type="button"
                  className="btn-primary"
                  onClick={() => setMissingReport(null)}
                  style={{ backgroundColor: '#4f46e5', borderColor: '#4f46e5', fontWeight: 700, padding: '0.5rem 1.1rem' }}
                >
                  {ml('close_short', 'OK')}
                </button>
              </div>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* ── Pending Camera Capture Review Overlay (Click -> Reject / Confirm) ── */}
      {pendingCapture && createPortal(
        <div style={{
          position: 'fixed', inset: 0, zIndex: 1000000, background: '#0f172a',
          display: 'flex', flexDirection: 'column',
        }}>
          <div style={{
            padding: '0.85rem 1rem', color: '#fff', display: 'flex', justifyContent: 'space-between', alignItems: 'center',
            background: 'rgba(15,23,42,0.9)',
          }}>
            <span style={{ fontWeight: 800, fontSize: '1rem' }}>{ml('review_photo', 'Review Photo')}</span>
            <button type="button" onClick={handleCancelCapture} style={{ background: 'none', border: 'none', color: '#fff', cursor: 'pointer' }}>
              <X size={24} />
            </button>
          </div>
          <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem', overflow: 'hidden' }}>
            {pendingCapture.previewFailed ? (
              <div style={{
                background: 'rgba(255,255,255,0.08)', border: '1px solid rgba(255,255,255,0.2)',
                borderRadius: '14px', padding: '1.25rem', textAlign: 'center', color: '#e2e8f0', maxWidth: '320px',
              }}>
                <ImageIcon size={34} color="#94a3b8" style={{ marginBottom: '0.5rem' }} />
                <div style={{ fontWeight: 700, fontSize: '0.92rem', marginBottom: '0.35rem' }}>
                  Preview unavailable in this browser
                </div>
                <div style={{ fontSize: '0.78rem', color: '#cbd5e1', lineHeight: 1.4 }}>
                  Tap <strong>Save Photo</strong> to upload directly, or open this link in <strong>Google Chrome</strong>.
                </div>
              </div>
            ) : (
              <img
                src={pendingCapture.previewUrl}
                alt=""
                onError={handlePreviewImageError}
                style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain', borderRadius: '10px' }}
              />
            )}
          </div>
          <div style={{ padding: '1rem', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem', background: 'rgba(15,23,42,0.95)' }}>
            <button
              type="button"
              onClick={handleRejectCapture}
              disabled={uploading}
              style={{
                padding: '0.9rem', borderRadius: '12px', border: 'none',
                background: '#dc2626', color: '#fff', fontWeight: 800, fontSize: '0.95rem',
                display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px', cursor: 'pointer',
              }}
            >
              <X size={19} /> {ml('delete_retake', 'Retake')}
            </button>
            <button
              type="button"
              onClick={handleConfirmCapture}
              disabled={uploading}
              style={{
                padding: '0.9rem', borderRadius: '12px', border: 'none',
                background: '#16a34a', color: '#fff', fontWeight: 800, fontSize: '0.95rem',
                display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px', cursor: 'pointer',
              }}
            >
              <Check size={19} /> {uploading ? ml('saving_photo', 'Saving...') : ml('save_photo', 'Save Photo')}
            </button>
          </div>
        </div>,
        document.body
      )}

      {/* ── Lightbox Modal ── */}
      {lightboxPhoto && createPortal(
        <div
          onClick={() => setLightboxPhoto(null)}
          style={{
            position: 'fixed', inset: 0, zIndex: 1000001, background: 'rgba(15,23,42,0.92)',
            display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '1rem',
          }}
        >
          <button
            type="button"
            onClick={() => setLightboxPhoto(null)}
            style={{
              position: 'fixed', top: '16px', right: '16px', width: '40px', height: '40px',
              borderRadius: '50%', border: 'none', background: '#ffffff', color: '#0f172a',
              display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer',
            }}
          >
            <X size={22} />
          </button>
          <img
            src={lightboxPhoto.image}
            alt=""
            onClick={(e) => e.stopPropagation()}
            style={{ maxWidth: '94vw', maxHeight: '84vh', objectFit: 'contain', borderRadius: '10px' }}
          />
          <div style={{ color: '#e2e8f0', fontSize: '0.85rem', marginTop: '0.6rem', fontWeight: 600 }}>
            {lightboxPhoto.category_display} {lightboxPhoto.uploaded_by_name ? `• ${lightboxPhoto.uploaded_by_name}` : ''}
          </div>
        </div>,
        document.body
      )}

      {/* ── Add / Edit PO Modal ── */}
      {poModal && createPortal(
        <div
          className="modal-overlay"
          style={{ zIndex: 999999, position: 'fixed', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem' }}
          onClick={() => setPoModal(null)}
        >
          <div className="modal-content" style={{ maxWidth: '380px', width: '100%', borderRadius: '16px' }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header" style={{ padding: '0.8rem 1rem' }}>
              <h2 style={{ margin: 0, fontSize: '1rem' }}>
                {poModal.mode === 'add' ? ml('add_po_title', 'Add New PO (New Slide)') : ml('edit_po_title', 'Edit PO Number')}
              </h2>
              <button type="button" className="modal-close" onClick={() => setPoModal(null)}><X size={18} /></button>
            </div>
            <form onSubmit={handleSavePoModal} style={{ padding: '0.9rem 1rem', display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
              <div>
                <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, marginBottom: '4px' }}>
                  {ml('po_input_prompt', 'PO Number *')}
                </label>
                <input
                  type="text"
                  value={poModal.value}
                  onChange={(e) => setPoModal((p) => ({ ...p, value: e.target.value }))}
                  placeholder="e.g. 790669"
                  autoFocus
                  required
                  style={{
                    width: '100%', height: '42px', padding: '0 0.75rem', borderRadius: '10px',
                    border: '1.5px solid #cbd5e1', fontSize: '16px', fontWeight: 700, boxSizing: 'border-box',
                  }}
                />
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem' }}>
                <button type="button" className="btn-secondary" onClick={() => setPoModal(null)}>{ml('cancel', 'Cancel')}</button>
                <button
                  type="submit"
                  className="btn-primary"
                  disabled={savingPo}
                  style={{ backgroundColor: '#4f46e5', borderColor: '#4f46e5', fontWeight: 700 }}
                >
                  {savingPo ? ml('saving', 'Saving...') : ml('save_changes', 'Save')}
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

      {/* ── Add / Edit Item Modal ── */}
      {itemModal && createPortal(
        <div
          className="modal-overlay"
          style={{ zIndex: 999999, position: 'fixed', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem' }}
          onClick={() => setItemModal(null)}
        >
          <div className="modal-content" style={{ maxWidth: '380px', width: '100%', borderRadius: '16px' }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header" style={{ padding: '0.8rem 1rem' }}>
              <h2 style={{ margin: 0, fontSize: '1rem' }}>
                {itemModal.mode === 'add' ? ml('add_item_title', 'Add Item (New Slide)') : ml('edit_item_title', 'Rename Item')}
              </h2>
              <button type="button" className="modal-close" onClick={() => setItemModal(null)}><X size={18} /></button>
            </div>
            <form onSubmit={handleSaveItemModal} style={{ padding: '0.9rem 1rem', display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
              <div>
                <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, marginBottom: '4px' }}>
                  {ml('item_name_label', 'Item Name / Label *')}
                </label>
                <input
                  type="text"
                  value={itemModal.value}
                  onChange={(e) => setItemModal((p) => ({ ...p, value: e.target.value }))}
                  placeholder="e.g. Item 2 / Bench"
                  autoFocus
                  required
                  style={{
                    width: '100%', height: '42px', padding: '0 0.75rem', borderRadius: '10px',
                    border: '1.5px solid #cbd5e1', fontSize: '16px', fontWeight: 700, boxSizing: 'border-box',
                  }}
                />
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem' }}>
                <button type="button" className="btn-secondary" onClick={() => setItemModal(null)}>{ml('cancel', 'Cancel')}</button>
                <button
                  type="submit"
                  className="btn-primary"
                  disabled={savingItem}
                  style={{ backgroundColor: '#0f766e', borderColor: '#0f766e', fontWeight: 700 }}
                >
                  {savingItem ? ml('saving', 'Saving...') : ml('save_changes', 'Save')}
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

      {/* ── Edit Metadata Modal ── */}
      {showEditModal && createPortal(
        <div
          className="modal-overlay"
          style={{ zIndex: 999999, position: 'fixed', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem' }}
          onClick={() => setShowEditModal(false)}
        >
          <div className="modal-content" style={{ maxWidth: '440px', width: '100%', borderRadius: '16px' }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header" style={{ padding: '0.8rem 1rem' }}>
              <h2 style={{ margin: 0, fontSize: '1rem' }}>{ml('edit_sheet_title', 'Edit Sheet Details')}</h2>
              <button type="button" className="modal-close" onClick={() => setShowEditModal(false)}><X size={18} /></button>
            </div>
            <form onSubmit={handleSaveMetadata} noValidate style={{ padding: '0.9rem 1rem', display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
              {editErr && (
                <div style={{ background: '#fef2f2', border: '1px solid #fecaca', color: '#b91c1c', padding: '0.45rem 0.7rem', borderRadius: '10px', fontSize: '0.8rem', fontWeight: 600 }}>
                  {editErr}
                </div>
              )}
              <div>
                <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, marginBottom: '3px' }}>{ml('buyer_label', 'Buyer *')}</label>
                <CustomSelect
                  value={editForm.buyer}
                  onChange={(e) => setEditForm((p) => ({ ...p, buyer: e.target ? e.target.value : e }))}
                >
                  <option value="">{ml('select_buyer', 'Select Buyer')}</option>
                  {buyers.map((b) => (
                    <option key={b.id} value={b.id}>{b.code ? `${b.name} (${b.code})` : b.name}</option>
                  ))}
                </CustomSelect>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.55rem' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, marginBottom: '3px' }}>{ml('factory_unit_label', 'Factory Unit *')}</label>
                  <CustomSelect
                    value={editForm.production_unit}
                    onChange={(e) => setEditForm((p) => ({ ...p, production_unit: e.target ? e.target.value : e }))}
                  >
                    <option value="">{ml('select_unit', 'Select Unit')}</option>
                    {units.map((u) => (
                      <option key={u.id} value={u.id}>{u.name} ({u.unit_code})</option>
                    ))}
                  </CustomSelect>
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, marginBottom: '3px' }}>{ml('date_label', 'Date *')}</label>
                  <input
                    type="date"
                    value={editForm.sheet_date}
                    onChange={(e) => setEditForm((p) => ({ ...p, sheet_date: e.target.value }))}
                    style={{ width: '100%', height: '40px', padding: '0 0.55rem', borderRadius: '10px', border: '1.5px solid #cbd5e1', fontSize: '16px', boxSizing: 'border-box' }}
                  />
                </div>
              </div>
              <div>
                <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, marginBottom: '3px' }}>{ml('remarks_opt_label', 'Remarks (Optional)')}</label>
                <input
                  type="text"
                  value={editForm.remarks}
                  onChange={(e) => setEditForm((p) => ({ ...p, remarks: e.target.value }))}
                  style={{ width: '100%', height: '40px', padding: '0 0.65rem', borderRadius: '10px', border: '1.5px solid #cbd5e1', fontSize: '16px', boxSizing: 'border-box' }}
                />
              </div>
              {pos.length > 0 && (
                <div style={{ borderTop: '1px solid #f1f5f9', paddingTop: '0.6rem' }}>
                  <div style={{ fontSize: '0.75rem', fontWeight: 700, marginBottom: '0.35rem', color: '#334155' }}>
                    POs ({pos.length})
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
                    {pos.map((po) => (
                      <div
                        key={po.id}
                        style={{
                          display: 'flex', flexDirection: 'column', gap: '0.3rem',
                          padding: '0.45rem 0.6rem', borderRadius: '9px', background: '#f8fafc', border: '1px solid #e2e8f0',
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                          <span style={{ fontSize: '0.84rem', fontWeight: 700, color: '#0f172a' }}>
                            PO # {po.po_number} <span style={{ color: '#64748b', fontWeight: 500, fontSize: '0.75rem' }}>({po.photo_count || 0})</span>
                          </span>
                          <div style={{ display: 'flex', gap: '4px' }}>
                            <button
                              type="button"
                              onClick={() => { setShowEditModal(false); setPoModal({ mode: 'edit', poId: po.id, value: po.po_number }); }}
                              style={{ padding: '4px 6px', borderRadius: '6px', border: '1px solid #cbd5e1', background: '#fff', color: '#4338ca', cursor: 'pointer', display: 'flex' }}
                              title={ml('edit_po_title', 'Edit PO')}
                            >
                              <Edit3 size={13} />
                            </button>
                            {pos.length > 1 && (
                              <button
                                type="button"
                                onClick={() => handleDeletePo(po)}
                                style={{ padding: '4px 6px', borderRadius: '6px', border: '1px solid #fecaca', background: '#fef2f2', color: '#dc2626', cursor: 'pointer', display: 'flex' }}
                                title="Delete PO"
                              >
                                <Trash2 size={13} />
                              </button>
                            )}
                          </div>
                        </div>
                        {(po.items || []).length > 0 && (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem', paddingLeft: '0.55rem', borderLeft: '2px solid #cbd5e1' }}>
                            {(po.items || []).map((it) => (
                              <div key={it.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: '0.78rem' }}>
                                <span style={{ color: '#334155', fontWeight: 600 }}>
                                  {it.item_name} <span style={{ color: '#64748b', fontWeight: 400 }}>({it.photo_count || 0})</span>
                                </span>
                                <div style={{ display: 'flex', gap: '3px' }}>
                                  <button
                                    type="button"
                                    onClick={() => { setShowEditModal(false); setItemModal({ mode: 'edit', itemId: it.id, value: it.item_name }); }}
                                    style={{ padding: '2px 5px', borderRadius: '5px', border: '1px solid #cbd5e1', background: '#fff', color: '#0f766e', cursor: 'pointer', display: 'flex' }}
                                    title={ml('edit_item_title', 'Rename item')}
                                  >
                                    <Edit3 size={11} />
                                  </button>
                                  {(po.items || []).length > 1 && (
                                    <button
                                      type="button"
                                      onClick={() => handleDeleteItem(po, it)}
                                      style={{ padding: '2px 5px', borderRadius: '5px', border: '1px solid #fecaca', background: '#fef2f2', color: '#dc2626', cursor: 'pointer', display: 'flex' }}
                                      title="Delete item"
                                    >
                                      <Trash2 size={11} />
                                    </button>
                                  )}
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem', marginTop: '0.2rem' }}>
                <button type="button" className="btn-secondary" onClick={() => setShowEditModal(false)}>{ml('cancel', 'Cancel')}</button>
                <button type="submit" className="btn-primary" disabled={savingMeta} style={{ backgroundColor: '#4f46e5', borderColor: '#4f46e5', fontWeight: 700 }}>
                  {savingMeta ? ml('saving', 'Saving...') : ml('save_changes', 'Save Changes')}
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}
