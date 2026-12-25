import React, { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useParams, useNavigate } from 'react-router-dom';
import {
  ArrowLeft, Camera, Check, X, Trash2, Download, Upload, RefreshCw,
  ArrowLeftRight, CheckCircle2, AlertTriangle, Edit3, Building2, Calendar,
  Image as ImageIcon, ChevronRight, ZoomIn, Send, RotateCcw
} from 'lucide-react';
import api from '../api/axios';
import { useAuth } from '../context/AuthContext';
import CustomSelect from '../components/CustomSelect';
import { useVcifLang, VcifLangToggle } from '../utils/vcifI18n';
import { compressImageFile } from '../utils/safeImageCompress';

const STATUS_META = {
  draft: { label: 'In Progress', bg: '#fef3c7', color: '#b45309', border: '#fde68a' },
  submitted: { label: 'Ready for Download', bg: '#dcfce7', color: '#15803d', border: '#bbf7d0' },
  downloaded: { label: 'Downloaded', bg: '#e0f2fe', color: '#0369a1', border: '#bae6fd' },
};

export default function ContainerSheetDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { isDispatcher } = useAuth();

  const [sheet, setSheet] = useState(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [toast, setToast] = useState(null);

  // Active section tab (used in focused phone capture mode)
  const [activeSectionIdx, setActiveSectionIdx] = useState(0);
  const [viewMode, setViewMode] = useState(() => (isDispatcher ? 'mobile' : (window.innerWidth < 768 ? 'mobile' : 'grid')));
  const isMobileMode = viewMode === 'mobile';
  const { lang, setLang, tr, trSection, trSlot } = useVcifLang();
  const ml = useCallback((key, fallback, vars) => tr(key, fallback, vars, isMobileMode), [tr, isMobileMode]);
  const getStatusLabel = useCallback((status) => {
    const meta = STATUS_META[status] || STATUS_META.draft;
    const key = status === 'submitted' ? 'status_submitted' : (status === 'downloaded' ? 'status_downloaded' : 'status_draft');
    return ml(key, meta.label);
  }, [ml]);

  // Pending photo review overlay (Click -> Preview -> Cross Reject / Green Confirm)
  const [pendingCapture, setPendingCapture] = useState(null); // { slot, file, previewUrl }
  const [uploading, setUploading] = useState(false);
  const [justSavedNextSlot, setJustSavedNextSlot] = useState(null); // { slot, sectionIdx }

  // Office swap/move photo mode
  const [swapSourceSlot, setSwapSourceSlot] = useState(null);

  // Lightbox
  const [lightboxPhoto, setLightboxPhoto] = useState(null);

  // Submit / Export / Edit states
  const [submitting, setSubmitting] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);
  const [editForm, setEditForm] = useState({});
  const [editErr, setEditErr] = useState('');
  const [units, setUnits] = useState([]);
  const [buyers, setBuyers] = useState([]);
  const [buyerPIs, setBuyerPIs] = useState([]);
  const [savingMeta, setSavingMeta] = useState(false);

  const cameraInputRef = useRef(null);
  const galleryInputRef = useRef(null);
  const activeSlotForInputRef = useRef(null);

  const showToast = (type, text) => {
    setToast({ type, text });
    setTimeout(() => setToast(null), 3200);
  };

  const fetchSheet = useCallback(async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const res = await api.get(`/container-sheets/${id}/`);
      setSheet(res.data);
    } catch (err) {
      setErrorMsg(err.response?.data?.detail || 'Could not load container sheet.');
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
    if (!isDispatcher) {
      api.get('/buyers/', { params: { nopage: true } }).then((r) => setBuyers(r.data.results || r.data || [])).catch(() => {});
      api.get('/buyer-pis/', { params: { nopage: true } }).then((r) => setBuyerPIs(r.data.results || r.data || [])).catch(() => {});
    }
  }, [showEditModal, isDispatcher]);

  // Clean up object URLs on unmount
  useEffect(() => {
    return () => {
      if (pendingCapture?.previewUrl) {
        URL.revokeObjectURL(pendingCapture.previewUrl);
      }
    };
  }, [pendingCapture]);

  const sections = useMemo(() => sheet?.sections_schema || [], [sheet]);

  const photosBySlot = useMemo(() => {
    const map = {};
    (sheet?.photos || []).forEach((p) => {
      map[p.slot_key] = p;
    });
    return map;
  }, [sheet]);

  const allSlots = useMemo(() => {
    const list = [];
    sections.forEach((sec, secIdx) => {
      sec.slots.forEach((slot) => {
        list.push({ ...slot, sectionIdx: secIdx, sectionTitle: sec.short_title });
      });
    });
    return list;
  }, [sections]);

  const findNextEmptySlot = useCallback((currentSlotKey, currentPhotosMap) => {
    if (!allSlots.length) return null;
    const curIdx = allSlots.findIndex((s) => s.key === currentSlotKey);
    // Search forward from current slot (required slots first, then any empty slot)
    for (let offset = 1; offset <= allSlots.length; offset++) {
      const candidate = allSlots[(curIdx + offset) % allSlots.length];
      if (candidate.required && !currentPhotosMap[candidate.key]) {
        return candidate;
      }
    }
    return null;
  }, [allSlots]);

  const triggerCameraForSlot = (slot, useGallery = false) => {
    setJustSavedNextSlot(null);
    activeSlotForInputRef.current = slot;
    if (useGallery) {
      if (galleryInputRef.current) {
        galleryInputRef.current.value = '';
        galleryInputRef.current.click();
      }
    } else {
      if (cameraInputRef.current) {
        cameraInputRef.current.value = '';
        cameraInputRef.current.click();
      }
    }
  };

  const handleFilePicked = (e) => {
    const file = e.target.files?.[0];
    const slot = activeSlotForInputRef.current;
    if (!file || !slot) return;
    const previewUrl = URL.createObjectURL(file);
    setPendingCapture({ slot, file, previewUrl, usedDataUrl: false, previewFailed: false });
    e.target.value = '';
  };

  const handlePreviewImageError = () => {
    setPendingCapture((prev) => {
      if (!prev) return prev;
      if (prev.usedDataUrl) {
        return { ...prev, previewFailed: true };
      }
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

  const handleRejectCapture = () => {
    const slot = pendingCapture?.slot;
    if (pendingCapture?.previewUrl && pendingCapture.previewUrl.startsWith('blob:')) {
      URL.revokeObjectURL(pendingCapture.previewUrl);
    }
    setPendingCapture(null);
    // Call synchronously inside click handler so iOS Safari / mobile Chrome treats camera reopen as a direct user gesture
    if (slot) {
      triggerCameraForSlot(slot, false);
    }
  };

  const handleCancelPreviewOnly = () => {
    if (pendingCapture?.previewUrl && pendingCapture.previewUrl.startsWith('blob:')) {
      URL.revokeObjectURL(pendingCapture.previewUrl);
    }
    setPendingCapture(null);
  };

  const handleConfirmAndSave = async () => {
    if (!pendingCapture || uploading) return;
    setUploading(true);
    try {
      const compressed = await compressImageFile(pendingCapture.file, 1400, 0.84, 'inspection.jpg');
      const fd = new FormData();
      fd.append('slot_key', pendingCapture.slot.key);
      fd.append('image', compressed, 'inspection.jpg');

      const res = await api.post(`/container-sheets/${id}/upload-photo/`, fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });

      const updatedSheet = res.data.sheet;
      setSheet(updatedSheet);

      // Build updated map to find next empty slot
      const nextMap = {};
      (updatedSheet.photos || []).forEach((p) => {
        nextMap[p.slot_key] = p;
      });
      const nextEmpty = findNextEmptySlot(pendingCapture.slot.key, nextMap);

      if (pendingCapture.previewUrl && pendingCapture.previewUrl.startsWith('blob:')) {
        URL.revokeObjectURL(pendingCapture.previewUrl);
      }
      const savedLabel = trSlot(pendingCapture.slot, isMobileMode);
      setPendingCapture(null);

      if (nextEmpty) {
        setActiveSectionIdx(nextEmpty.sectionIdx);
        setJustSavedNextSlot(nextEmpty);
      } else {
        setJustSavedNextSlot(null);
        showToast('success', ml('all_required_done_toast', `${savedLabel} saved! All required photos complete.`, { label: savedLabel }));
      }
    } catch (err) {
      showToast('error', err.response?.data?.detail || ml('upload_failed', 'Upload failed. Please try again.'));
    } finally {
      setUploading(false);
    }
  };

  const handleDeleteSlotPhoto = async (slot) => {
    const slotLabel = trSlot(slot, isMobileMode);
    if (!window.confirm(ml('delete_photo_confirm', `Delete photo for "${slotLabel}"?`, { label: slotLabel }))) return;
    try {
      const res = await api.delete(`/container-sheets/${id}/delete-photo/`, {
        params: { slot_key: slot.key },
      });
      setSheet(res.data.sheet);
      showToast('success', ml('removed_toast', `Removed ${slotLabel}`, { label: slotLabel }));
    } catch (err) {
      showToast('error', err.response?.data?.detail || ml('could_not_remove_photo', 'Could not remove photo.'));
    }
  };

  const handleSlotSwapClick = async (slotKey) => {
    if (!swapSourceSlot) {
      if (!photosBySlot[slotKey]) {
        showToast('error', 'Select a filled photo first to move or swap.');
        return;
      }
      setSwapSourceSlot(slotKey);
      return;
    }

    if (swapSourceSlot === slotKey) {
      setSwapSourceSlot(null);
      return;
    }

    try {
      const res = await api.post(`/container-sheets/${id}/swap-photos/`, {
        from_slot_key: swapSourceSlot,
        to_slot_key: slotKey,
      });
      setSheet(res.data.sheet);
      setSwapSourceSlot(null);
      showToast('success', 'Photos arranged!');
    } catch (err) {
      showToast('error', err.response?.data?.detail || 'Failed to move photo.');
      setSwapSourceSlot(null);
    }
  };

  const handleSubmitSheet = async () => {
    if (!sheet) return;
    const reqDone = sheet.required_photo_count || 0;
    const reqTotal = sheet.total_required_slots || 24;
    if (reqDone < reqTotal) {
      const ok = window.confirm(
        ml(
          'submit_incomplete_confirm',
          `${reqDone} of ${reqTotal} required photos are uploaded. Are you sure you want to submit this container sheet to the office?`,
          { done: reqDone, total: reqTotal }
        )
      );
      if (!ok) return;
    }
    setSubmitting(true);
    try {
      const res = await api.post(`/container-sheets/${id}/submit/`);
      setSheet(res.data.sheet);
      setJustSavedNextSlot(null);
      showToast('success', ml('submitted_toast', 'Submitted! Office ERP can now download the VCIF Excel.'));
    } catch (err) {
      showToast('error', err.response?.data?.detail || ml('failed_submit', 'Failed to submit sheet.'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleReopenSheet = async () => {
    try {
      const res = await api.post(`/container-sheets/${id}/reopen/`);
      setSheet(res.data.sheet);
      showToast('success', ml('reopened_toast', 'Sheet reopened for photo edits.'));
    } catch (err) {
      showToast('error', err.response?.data?.detail || ml('failed_reopen', 'Could not reopen sheet.'));
    }
  };

  const handleDownloadExcel = async () => {
    if (!sheet) return;
    setDownloading(true);
    try {
      const res = await api.get(`/container-sheets/${sheet.id}/export-excel/`, {
        responseType: 'blob',
      });
      const safeNo = (sheet.container_no || 'Container').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '');
      const filename = `VCIF_Container_#_${safeNo || 'Container'}.xlsx`;
      const url = window.URL.createObjectURL(
        new Blob([res.data], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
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
      showToast('error', 'Failed to export Excel workbook.');
    } finally {
      setDownloading(false);
    }
  };

  const openEditModal = () => {
    setEditErr('');
    setEditForm({
      container_no: sheet.container_no || '',
      seal_no: sheet.seal_no || '',
      po_no: sheet.po_no || '',
      vehicle_no: sheet.vehicle_no || '',
      production_unit: sheet.production_unit || '',
      buyer: sheet.buyer || '',
      buyer_pi: sheet.buyer_pi || '',
      inspection_date: sheet.inspection_date || '',
      remarks: sheet.remarks || '',
    });
    setShowEditModal(true);
  };

  const handleSaveMetadata = async (e) => {
    e.preventDefault();
    if (!(editForm.container_no || '').trim()) {
      setEditErr(ml('err_container_no', 'Please enter Container Number.'));
      return;
    }
    if (!editForm.production_unit) {
      setEditErr(ml('err_unit', 'Please select Factory Unit.'));
      return;
    }
    if (!editForm.inspection_date) {
      setEditErr(ml('err_date', 'Please select Date.'));
      return;
    }
    if (!(editForm.seal_no || '').trim()) {
      setEditErr(ml('err_seal_no', 'Please enter Seal No.'));
      return;
    }
    if (!(editForm.po_no || '').trim()) {
      setEditErr(ml('err_po_no', 'Please enter PO No.'));
      return;
    }
    if (!(editForm.vehicle_no || '').trim()) {
      setEditErr(ml('err_vehicle_no', 'Please enter Vehicle / Truck No.'));
      return;
    }
    setEditErr('');
    setSavingMeta(true);
    try {
      const payload = {
        container_no: (editForm.container_no || '').trim().toUpperCase(),
        seal_no: (editForm.seal_no || '').trim().toUpperCase(),
        po_no: (editForm.po_no || '').trim(),
        vehicle_no: (editForm.vehicle_no || '').trim().toUpperCase(),
        production_unit: editForm.production_unit,
        buyer: editForm.buyer || null,
        buyer_pi: editForm.buyer_pi || null,
        inspection_date: editForm.inspection_date,
        remarks: (editForm.remarks || '').trim() || null,
      };
      const res = await api.patch(`/container-sheets/${id}/`, payload);
      setSheet(res.data);
      setShowEditModal(false);
      showToast('success', ml('details_updated_toast', 'Container details updated.'));
    } catch (err) {
      const msg = err.response?.data?.detail ||
        Object.values(err.response?.data || {}).flat().join(' ') ||
        ml('err_update_details', 'Failed to update details.');
      setEditErr(msg);
      showToast('error', msg);
    } finally {
      setSavingMeta(false);
    }
  };

  if (loading) {
    return <div style={{ textAlign: 'center', padding: '3rem', color: '#64748b' }}>{ml('loading_sheet', 'Loading container sheet...')}</div>;
  }

  if (errorMsg || !sheet) {
    return (
      <div style={{ maxWidth: '480px', margin: '2rem auto', textAlign: 'center', padding: '2rem', background: '#fff', borderRadius: '16px', border: '1px solid #e2e8f0' }}>
        <AlertTriangle size={36} color="#dc2626" style={{ marginBottom: '0.5rem' }} />
        <h3 style={{ margin: '0 0 0.5rem 0' }}>{ml('cannot_open_title', 'Cannot Open Container Sheet')}</h3>
        <p style={{ color: '#64748b', fontSize: '0.9rem' }}>{errorMsg || ml('cannot_open_default', 'Could not load container sheet.')}</p>
        <button className="btn-secondary" onClick={() => navigate('/presentations?tab=vcif')}>{ml('back_to_list', 'Back to List')}</button>
      </div>
    );
  }

  const st = STATUS_META[sheet.status] || STATUS_META.draft;
  const reqDone = sheet.required_photo_count || 0;
  const reqTotal = sheet.total_required_slots || 24;
  const pct = Math.min(100, Math.round((reqDone / reqTotal) * 100));
  const currentSection = sections[activeSectionIdx] || sections[0];

  return (
    <div style={{ maxWidth: viewMode === 'mobile' ? '560px' : '1360px', margin: '0 auto', paddingBottom: viewMode === 'mobile' ? '6.5rem' : '2.5rem' }}>
      {/* Hidden Camera & Gallery inputs */}
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={handleFilePicked}
        style={{ display: 'none' }}
      />
      <input
        ref={galleryInputRef}
        type="file"
        accept="image/*"
        onChange={handleFilePicked}
        style={{ display: 'none' }}
      />

      {toast && (
        <div style={{
          position: 'fixed', top: '72px', left: '50%', transform: 'translateX(-50%)', zIndex: 10002,
          background: toast.type === 'error' ? '#dc2626' : '#0f766e', color: '#fff',
          padding: '0.75rem 1.2rem', borderRadius: '999px', fontWeight: 700, fontSize: '0.88rem',
          boxShadow: '0 10px 25px rgba(0,0,0,0.22)', maxWidth: '92vw', textAlign: 'center',
        }}>
          {toast.text}
        </div>
      )}

      {/* ── Top Header Card ── */}
      <div style={{
        background: '#ffffff',
        border: '1px solid #e2e8f0',
        borderRadius: '16px',
        padding: viewMode === 'mobile' ? '0.9rem 1rem' : '1.15rem 1.35rem',
        marginBottom: '0.9rem',
        boxShadow: '0 2px 8px rgba(15,23,42,0.04)',
      }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '0.75rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.7rem' }}>
            <button
              type="button"
              onClick={() => navigate('/presentations?tab=vcif')}
              style={{
                width: '38px', height: '38px', borderRadius: '10px', border: '1px solid #e2e8f0',
                background: '#f8fafc', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer',
              }}
              title={ml('back_to_list', 'Back to list')}
            >
              <ArrowLeft size={19} color="#334155" />
            </button>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                <h1 style={{ margin: 0, fontSize: viewMode === 'mobile' ? '1.15rem' : '1.35rem', fontWeight: 800, color: '#0f172a' }}>
                  {sheet.container_no}
                </h1>
                <span style={{
                  background: st.bg, color: st.color, border: `1px solid ${st.border}`,
                  padding: '2px 10px', borderRadius: '999px', fontSize: '0.73rem', fontWeight: 700,
                }}>
                  {getStatusLabel(sheet.status)}
                </span>
              </div>
              <div style={{ fontSize: '0.78rem', color: '#64748b', marginTop: '3px', display: 'flex', flexWrap: 'wrap', gap: '0.6rem' }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                  <Building2 size={13} /> {sheet.unit_name || ml('no_unit', 'No Unit')}
                </span>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                  <Calendar size={13} /> {sheet.inspection_date}
                </span>
                {sheet.seal_no && <span>{ml('seal_short', 'Seal:')} <strong>{sheet.seal_no}</strong></span>}
                {sheet.po_no && <span>{ml('po_short', 'PO:')} <strong>{sheet.po_no}</strong></span>}
                {sheet.buyer_pi_no && <span>{ml('pi_short', 'PI:')} <strong>{sheet.buyer_pi_no}</strong></span>}
              </div>
            </div>
          </div>

          {/* Action Buttons */}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center' }}>
            {isMobileMode && (
              <VcifLangToggle lang={lang} onChange={setLang} tone="light" />
            )}
            <button
              type="button"
              className="btn-secondary"
              onClick={openEditModal}
              style={{ padding: '0.45rem 0.75rem', fontSize: '0.8rem', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
            >
              <Edit3 size={14} /> {ml('details_btn', 'Details')}
            </button>

            {!isDispatcher && (
              <>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => setViewMode((m) => (m === 'grid' ? 'mobile' : 'grid'))}
                  style={{ padding: '0.45rem 0.75rem', fontSize: '0.8rem' }}
                >
                  {viewMode === 'grid' ? 'Step View' : 'Full Excel Grid'}
                </button>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => { setSwapSourceSlot(null); }}
                  style={{
                    padding: '0.45rem 0.75rem', fontSize: '0.8rem',
                    display: swapSourceSlot ? 'inline-flex' : 'none', alignItems: 'center', gap: '4px',
                    borderColor: '#f59e0b', color: '#b45309', background: '#fffbeb',
                  }}
                >
                  <X size={14} /> Cancel Swap
                </button>
                <button
                  type="button"
                  onClick={handleDownloadExcel}
                  disabled={downloading || sheet.photo_count === 0}
                  style={{
                    padding: '0.5rem 0.95rem', borderRadius: '10px', border: 'none',
                    background: sheet.photo_count === 0 ? '#e2e8f0' : '#15803d',
                    color: sheet.photo_count === 0 ? '#94a3b8' : '#ffffff',
                    fontWeight: 700, fontSize: '0.84rem', cursor: sheet.photo_count === 0 ? 'not-allowed' : 'pointer',
                    display: 'inline-flex', alignItems: 'center', gap: '0.4rem',
                  }}
                >
                  <Download size={15} /> {downloading ? 'Generating...' : 'Download VCIF Excel'}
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
                <RotateCcw size={14} /> {ml('reopen_btn', 'Reopen')}
              </button>
            )}
          </div>
        </div>

        {/* Overall Progress Bar */}
        <div style={{ marginTop: '0.85rem' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.8rem', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>
            <span>{ml('inspection_progress', 'Inspection Progress')}</span>
            <span style={{ color: reqDone >= reqTotal ? '#16a34a' : '#0f766e' }}>
              {ml('required_photos_progress', `${reqDone} / ${reqTotal} Required Photos`, { done: reqDone, total: reqTotal })}
            </span>
          </div>
          <div style={{ height: '9px', background: '#f1f5f9', borderRadius: '999px', overflow: 'hidden' }}>
            <div style={{
              width: `${pct}%`,
              height: '100%',
              background: reqDone >= reqTotal ? '#16a34a' : '#0d9488',
              transition: 'width 0.3s ease',
            }} />
          </div>
        </div>
      </div>

      {/* ══════════════════════════════════════════════════════════════════════════
          FOCUSED MOBILE STEP-BY-STEP CAMERA MODE
      ══════════════════════════════════════════════════════════════════════════ */}
      {viewMode === 'mobile' && currentSection && (
        <>
          {/* Next-Photo Quick Banner right after saving a photo */}
          {justSavedNextSlot && (
            <div style={{
              background: '#ecfdf5', border: '2px solid #16a34a', borderRadius: '16px',
              padding: '0.9rem 1rem', marginBottom: '0.9rem',
              display: 'flex', flexDirection: 'column', gap: '0.6rem',
            }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span style={{ fontSize: '0.84rem', fontWeight: 800, color: '#15803d', display: 'flex', alignItems: 'center', gap: '5px' }}>
                  <CheckCircle2 size={17} /> {ml('photo_saved_next', 'Photo Saved! Next Slot:')}
                </span>
                <button
                  type="button"
                  onClick={() => setJustSavedNextSlot(null)}
                  style={{ background: 'none', border: 'none', color: '#64748b', cursor: 'pointer', padding: '2px' }}
                >
                  <X size={16} />
                </button>
              </div>
              <button
                type="button"
                onClick={() => triggerCameraForSlot(justSavedNextSlot, false)}
                style={{
                  width: '100%', padding: '0.85rem 1rem', borderRadius: '12px', border: 'none',
                  background: '#16a34a', color: '#ffffff', fontWeight: 800, fontSize: '0.96rem',
                  display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.5rem',
                  cursor: 'pointer', boxShadow: '0 4px 12px rgba(22,163,74,0.3)',
                }}
              >
                <Camera size={20} /> {ml('click_next_prefix', `Click: ${justSavedNextSlot.label}`, { label: trSlot(justSavedNextSlot, isMobileMode) })}
              </button>
            </div>
          )}

          {/* Horizontal Scrollable Section Pills */}
          <div style={{
            display: 'flex', gap: '0.5rem', overflowX: 'auto', paddingBottom: '0.4rem',
            marginBottom: '0.75rem', scrollbarWidth: 'none',
          }}>
            {sections.map((sec, idx) => {
              const reqSlots = sec.slots.filter((s) => s.required);
              const doneInSec = reqSlots.filter((s) => !!photosBySlot[s.key]).length;
              const isDone = doneInSec === reqSlots.length;
              const isActive = idx === activeSectionIdx;
              return (
                <button
                  key={sec.key}
                  type="button"
                  onClick={() => { setActiveSectionIdx(idx); setJustSavedNextSlot(null); }}
                  style={{
                    flexShrink: 0,
                    padding: '0.6rem 0.85rem',
                    borderRadius: '12px',
                    border: isActive ? '2px solid #0d9488' : '1px solid #e2e8f0',
                    background: isActive ? '#f0fdfa' : (isDone ? '#f0fdf4' : '#ffffff'),
                    color: isActive ? '#0f766e' : (isDone ? '#15803d' : '#475569'),
                    fontWeight: 700,
                    fontSize: '0.82rem',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '0.4rem',
                    cursor: 'pointer',
                  }}
                >
                  {isDone && <CheckCircle2 size={14} color="#16a34a" />}
                  <span>{trSection(sec, 'short_title', isMobileMode)}</span>
                  <span style={{
                    fontSize: '0.72rem',
                    padding: '1px 6px',
                    borderRadius: '999px',
                    background: isDone ? '#bbf7d0' : '#f1f5f9',
                    color: isDone ? '#15803d' : '#475569',
                  }}>
                    {doneInSec}/{reqSlots.length}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Section Instruction */}
          <div style={{
            background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: '12px',
            padding: '0.75rem 0.9rem', marginBottom: '0.85rem', fontSize: '0.82rem', color: '#1e40af', fontWeight: 600,
          }}>
            {trSection(currentSection, 'instruction', isMobileMode)}
          </div>

          {/* Photo Slot Cards (2-col on phone) */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '0.75rem' }}>
            {currentSection.slots.map((slot) => {
              const photo = photosBySlot[slot.key];
              const isHighlighted = justSavedNextSlot?.key === slot.key;
              const slotLabel = trSlot(slot, isMobileMode);
              return (
                <div
                  key={slot.key}
                  style={{
                    background: '#ffffff',
                    border: isHighlighted ? '2px solid #16a34a' : (photo ? '1.5px solid #86efac' : '1.5px dashed #cbd5e1'),
                    borderRadius: '16px',
                    overflow: 'hidden',
                    display: 'flex',
                    flexDirection: 'column',
                    boxShadow: isHighlighted ? '0 0 0 4px rgba(22,163,74,0.12)' : 'none',
                  }}
                >
                  {/* Card Header */}
                  <div style={{
                    padding: '0.55rem 0.65rem',
                    background: photo ? '#f0fdf4' : '#f8fafc',
                    borderBottom: '1px solid #e2e8f0',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '4px',
                  }}>
                    <span style={{ fontSize: '0.77rem', fontWeight: 800, color: '#1e293b', lineHeight: 1.2 }}>
                      {slotLabel}
                    </span>
                    {photo ? (
                      <CheckCircle2 size={15} color="#16a34a" style={{ flexShrink: 0 }} />
                    ) : !slot.required ? (
                      <span style={{ fontSize: '0.65rem', color: '#64748b', fontWeight: 600 }}>{ml('opt_badge', 'Opt')}</span>
                    ) : null}
                  </div>

                  {/* Photo Area */}
                  {photo ? (
                    <div style={{ position: 'relative', aspectRatio: '4 / 3', background: '#0f172a' }}>
                      <img
                        src={photo.image}
                        alt={slotLabel}
                        onClick={() => setLightboxPhoto({ ...photo, slotLabel })}
                        style={{ width: '100%', height: '100%', objectFit: 'cover', cursor: 'pointer' }}
                      />
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => triggerCameraForSlot(slot, false)}
                      style={{
                        aspectRatio: '4 / 3',
                        border: 'none',
                        background: '#ffffff',
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '0.4rem',
                        cursor: 'pointer',
                        padding: '0.75rem',
                      }}
                    >
                      <div style={{
                        width: '48px', height: '48px', borderRadius: '50%',
                        background: '#f0fdfa', border: '2px solid #0d9488', color: '#0d9488',
                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                        fontSize: '1.5rem', fontWeight: 800,
                      }}>
                        +
                      </div>
                      <span style={{ fontSize: '0.78rem', fontWeight: 700, color: '#0f766e' }}>{ml('tap_to_click', 'Tap to Click')}</span>
                    </button>
                  )}

                  {/* Footer Actions */}
                  <div style={{
                    padding: '0.45rem 0.55rem',
                    borderTop: '1px solid #f1f5f9',
                    display: 'flex',
                    gap: '0.35rem',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    background: '#ffffff',
                  }}>
                    {photo ? (
                      <>
                        <button
                          type="button"
                          onClick={() => triggerCameraForSlot(slot, false)}
                          style={{
                            flex: 1, padding: '0.42rem 0.35rem', borderRadius: '8px', border: '1px solid #cbd5e1',
                            background: '#f8fafc', color: '#0f172a', fontSize: '0.74rem', fontWeight: 700,
                            display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '4px', cursor: 'pointer',
                          }}
                        >
                          <RefreshCw size={12} /> {ml('retake', 'Retake')}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteSlotPhoto(slot)}
                          style={{
                            padding: '0.42rem 0.5rem', borderRadius: '8px', border: '1px solid #fecaca',
                            background: '#fef2f2', color: '#dc2626', cursor: 'pointer',
                            display: 'flex', alignItems: 'center', justifyContent: 'center',
                          }}
                          title={ml('delete_photo_title', 'Delete photo')}
                        >
                          <Trash2 size={13} />
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => triggerCameraForSlot(slot, true)}
                        style={{
                          width: '100%', padding: '0.35rem', borderRadius: '8px', border: 'none',
                          background: '#f8fafc', color: '#64748b', fontSize: '0.72rem', fontWeight: 600,
                          display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '4px', cursor: 'pointer',
                        }}
                      >
                        <ImageIcon size={12} /> {ml('pick_from_gallery', 'Pick from Gallery')}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Section Prev / Next buttons */}
          <div style={{ display: 'flex', gap: '0.65rem', marginTop: '1rem' }}>
            {activeSectionIdx > 0 && (
              <button
                type="button"
                className="btn-secondary"
                onClick={() => setActiveSectionIdx((i) => i - 1)}
                style={{ flex: 1, padding: '0.75rem', borderRadius: '12px', fontWeight: 700 }}
              >
                {ml('prev_step', '← Previous Step')}
              </button>
            )}
            {activeSectionIdx < sections.length - 1 && (
              <button
                type="button"
                onClick={() => setActiveSectionIdx((i) => i + 1)}
                style={{
                  flex: 1, padding: '0.75rem', borderRadius: '12px', border: '1px solid #0d9488',
                  background: '#f0fdfa', color: '#0f766e', fontWeight: 800, cursor: 'pointer',
                  display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '4px',
                }}
              >
                {ml('next_step', 'Next Step')} <ChevronRight size={17} />
              </button>
            )}
          </div>

          {/* Sticky Bottom Submit Bar */}
          <div style={{
            position: 'fixed', bottom: 0, left: 0, right: 0, zIndex: 900,
            background: '#ffffff', borderTop: '1px solid #e2e8f0',
            padding: '0.75rem 1rem', boxShadow: '0 -6px 20px rgba(15,23,42,0.08)',
          }}>
            <div style={{ maxWidth: '560px', margin: '0 auto', display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
              <div style={{ flex: 1 }}>
                <div style={{ fontSize: '0.82rem', fontWeight: 800, color: '#0f172a' }}>
                  {reqDone >= reqTotal
                    ? ml('all_required_done_bar', `All ${reqTotal} Required Photos Done!`, { total: reqTotal })
                    : ml('required_photos_progress', `${reqDone} / ${reqTotal} Required Photos`, { done: reqDone, total: reqTotal })}
                </div>
                <div style={{ fontSize: '0.72rem', color: '#64748b' }}>
                  {sheet.status === 'draft'
                    ? ml('saved_auto_erp', 'Saved automatically to ERP')
                    : ml('submitted_to_office', 'Submitted to office ERP')}
                </div>
              </div>
              {sheet.status === 'draft' ? (
                <button
                  type="button"
                  onClick={handleSubmitSheet}
                  disabled={submitting || sheet.photo_count === 0}
                  style={{
                    padding: '0.8rem 1.2rem', borderRadius: '12px', border: 'none',
                    background: sheet.photo_count === 0 ? '#cbd5e1' : '#16a34a',
                    color: '#ffffff', fontWeight: 800, fontSize: '0.92rem',
                    cursor: sheet.photo_count === 0 ? 'not-allowed' : 'pointer',
                    display: 'flex', alignItems: 'center', gap: '0.4rem',
                  }}
                >
                  <Send size={16} /> {submitting ? ml('submitting', 'Submitting...') : ml('done_and_submit', 'Done & Submit')}
                </button>
              ) : (
                <span style={{
                  padding: '0.6rem 0.9rem', borderRadius: '10px', background: '#dcfce7', color: '#15803d',
                  fontWeight: 800, fontSize: '0.84rem', display: 'inline-flex', alignItems: 'center', gap: '4px',
                }}>
                  <CheckCircle2 size={16} /> {ml('submitted_badge', 'Submitted')}
                </span>
              )}
            </div>
          </div>
        </>
      )}

      {/* ══════════════════════════════════════════════════════════════════════════
          OFFICE DESKTOP FULL EXCEL PREVIEW & ARRANGE GRID
      ══════════════════════════════════════════════════════════════════════════ */}
      {viewMode === 'grid' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.1rem' }}>
          {swapSourceSlot && (
            <div style={{
              background: '#fffbeb', border: '1.5px solid #f59e0b', borderRadius: '12px',
              padding: '0.75rem 1rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center',
            }}>
              <span style={{ fontWeight: 700, color: '#92400e', fontSize: '0.88rem' }}>
                Swap Mode: Click any destination slot below to swap/move the selected photo into it.
              </span>
              <button type="button" className="btn-secondary" onClick={() => setSwapSourceSlot(null)} style={{ padding: '0.3rem 0.7rem', fontSize: '0.78rem' }}>
                Cancel
              </button>
            </div>
          )}

          {sections.map((sec) => (
            <div
              key={sec.key}
              style={{
                background: '#ffffff',
                border: '1.5px solid #cbd5e1',
                borderRadius: '14px',
                overflow: 'hidden',
              }}
            >
              {/* Light Blue Excel Section Header */}
              <div style={{
                background: '#DDEBF7',
                borderBottom: '1.5px solid #94a3b8',
                padding: '0.75rem 1rem',
                fontWeight: 800,
                fontSize: '0.96rem',
                color: '#0f172a',
                textAlign: 'center',
              }}>
                {sec.excel_title}
              </div>

              {/* 4-column Excel Photo Grid */}
              <div style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))',
                gap: '0',
              }}>
                {sec.slots.map((slot) => {
                  const photo = photosBySlot[slot.key];
                  const isSwapSource = swapSourceSlot === slot.key;
                  const isSwapTarget = Boolean(swapSourceSlot && swapSourceSlot !== slot.key);
                  return (
                    <div
                      key={slot.key}
                      onClick={() => (isSwapTarget ? handleSlotSwapClick(slot.key) : null)}
                      style={{
                        borderRight: '1px solid #e2e8f0',
                        borderBottom: '1px solid #e2e8f0',
                        display: 'flex',
                        flexDirection: 'column',
                        outline: isSwapSource ? '3px solid #f59e0b' : (isSwapTarget ? '2px dashed #0d9488' : 'none'),
                        outlineOffset: '-3px',
                        cursor: isSwapTarget ? 'pointer' : 'default',
                        background: isSwapTarget ? '#f0fdfa' : '#ffffff',
                      }}
                    >
                      {/* Light Gray Slot Header */}
                      <div style={{
                        background: '#F2F2F2',
                        borderBottom: '1px solid #cbd5e1',
                        padding: '0.5rem 0.7rem',
                        textAlign: 'center',
                        fontWeight: 700,
                        fontSize: '0.84rem',
                        color: '#1e293b',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                      }}>
                        <span>{slot.label}</span>
                        {!slot.required && <span style={{ fontSize: '0.68rem', color: '#64748b' }}>Optional</span>}
                      </div>

                      {/* Image Box */}
                      <div style={{ padding: '0.65rem', flex: 1, display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                        {photo ? (
                          <div style={{ position: 'relative', height: '210px', background: '#f8fafc', borderRadius: '8px', overflow: 'hidden', border: '1px solid #e2e8f0' }}>
                            <img
                              src={photo.image}
                              alt={slot.label}
                              onClick={(e) => {
                                if (isSwapTarget) return;
                                e.stopPropagation();
                                setLightboxPhoto({ ...photo, slotLabel: slot.label });
                              }}
                              style={{ width: '100%', height: '100%', objectFit: 'contain', cursor: 'pointer' }}
                            />
                            <button
                              type="button"
                              onClick={(e) => { e.stopPropagation(); setLightboxPhoto({ ...photo, slotLabel: slot.label }); }}
                              style={{
                                position: 'absolute', top: '6px', right: '6px',
                                background: 'rgba(15,23,42,0.7)', color: '#fff', border: 'none',
                                borderRadius: '6px', padding: '4px 6px', cursor: 'pointer', display: 'flex',
                              }}
                              title="Zoom image"
                            >
                              <ZoomIn size={14} />
                            </button>
                          </div>
                        ) : (
                          <div
                            onClick={() => (!isSwapTarget ? triggerCameraForSlot(slot, true) : null)}
                            style={{
                              height: '210px', borderRadius: '8px', border: '1.5px dashed #cbd5e1',
                              display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
                              color: '#94a3b8', cursor: 'pointer', gap: '0.4rem',
                            }}
                          >
                            <Upload size={22} />
                            <span style={{ fontSize: '0.78rem', fontWeight: 600 }}>
                              {isSwapTarget ? 'Click to move photo here' : 'Upload / Replace Photo'}
                            </span>
                          </div>
                        )}

                        {/* Office Slot Controls */}
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.35rem' }} onClick={(e) => e.stopPropagation()}>
                          <button
                            type="button"
                            className="btn-secondary"
                            onClick={() => triggerCameraForSlot(slot, true)}
                            style={{ flex: 1, padding: '0.35rem 0.5rem', fontSize: '0.74rem', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '4px' }}
                          >
                            <Upload size={12} /> {photo ? 'Replace' : 'Upload'}
                          </button>
                          {photo && (
                            <>
                              <button
                                type="button"
                                className="btn-secondary"
                                onClick={() => handleSlotSwapClick(slot.key)}
                                style={{
                                  padding: '0.35rem 0.55rem', fontSize: '0.74rem',
                                  display: 'inline-flex', alignItems: 'center', gap: '3px',
                                  borderColor: isSwapSource ? '#f59e0b' : undefined,
                                  color: isSwapSource ? '#b45309' : undefined,
                                }}
                                title="Swap with another slot"
                              >
                                <ArrowLeftRight size={12} /> Swap
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteSlotPhoto(slot)}
                                style={{
                                  padding: '0.35rem 0.5rem', borderRadius: '8px', border: '1px solid #fecaca',
                                  background: '#fef2f2', color: '#dc2626', cursor: 'pointer',
                                }}
                                title="Delete photo"
                              >
                                <Trash2 size={13} />
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* ══════════════════════════════════════════════════════════════════════════
          FULL-SCREEN CAPTURE REVIEW OVERLAY (❌ REJECT / ✅ CONFIRM & SAVE)
      ══════════════════════════════════════════════════════════════════════════ */}
      {pendingCapture && (
        <div style={{
          position: 'fixed', inset: 0, zIndex: 10050,
          background: '#0f172a', color: '#ffffff',
          display: 'flex', flexDirection: 'column',
        }}>
          {/* Top Bar */}
          <div style={{
            padding: '0.85rem 1rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center',
            borderBottom: '1px solid rgba(255,255,255,0.12)',
          }}>
            <div>
              <div style={{ fontSize: '0.72rem', color: '#94a3b8', fontWeight: 700, textTransform: 'uppercase' }}>
                {ml('review_photo', 'Review Photo')}
              </div>
              <div style={{ fontSize: '1rem', fontWeight: 800 }}>
                {trSlot(pendingCapture.slot, isMobileMode)}
              </div>
            </div>
            <button
              type="button"
              onClick={handleCancelPreviewOnly}
              disabled={uploading}
              style={{
                background: 'rgba(255,255,255,0.1)', border: 'none', color: '#fff',
                width: '36px', height: '36px', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer',
              }}
            >
              <X size={20} />
            </button>
          </div>

          {/* Large Preview Image */}
          <div style={{
            flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center',
            padding: '0.75rem', overflow: 'hidden',
          }}>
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
                  Tap <strong>Save &amp; Next</strong> to upload directly, or open this link in <strong>Google Chrome</strong>.
                </div>
              </div>
            ) : (
              <img
                src={pendingCapture.previewUrl}
                alt=""
                onError={handlePreviewImageError}
                style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain', borderRadius: '12px' }}
              />
            )}
          </div>

          {/* Bottom Giant ❌ & ✅ Buttons */}
          <div style={{
            padding: '1rem 1.25rem 1.5rem 1.25rem',
            display: 'grid',
            gridTemplateColumns: '1fr 1.35fr',
            gap: '0.85rem',
            background: 'rgba(15, 23, 42, 0.95)',
            borderTop: '1px solid rgba(255,255,255,0.12)',
          }}>
            <button
              type="button"
              onClick={handleRejectCapture}
              disabled={uploading}
              style={{
                padding: '1rem',
                borderRadius: '16px',
                border: '2px solid #ef4444',
                background: '#7f1d1d',
                color: '#ffffff',
                fontWeight: 800,
                fontSize: '1rem',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '0.5rem',
                cursor: 'pointer',
              }}
            >
              <X size={24} strokeWidth={3} /> {ml('delete_retake', 'Delete / Retake')}
            </button>

            <button
              type="button"
              onClick={handleConfirmAndSave}
              disabled={uploading}
              style={{
                padding: '1rem',
                borderRadius: '16px',
                border: 'none',
                background: '#16a34a',
                color: '#ffffff',
                fontWeight: 800,
                fontSize: '1rem',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '0.5rem',
                cursor: uploading ? 'wait' : 'pointer',
                opacity: uploading ? 0.8 : 1,
                boxShadow: '0 6px 20px rgba(22, 163, 74, 0.45)',
              }}
            >
              <Check size={24} strokeWidth={3} /> {uploading ? ml('saving_photo', 'Saving Photo...') : ml('save_and_next', 'Save & Next')}
            </button>
          </div>
        </div>
      )}

      {/* ── Lightbox Modal ── */}
      {lightboxPhoto && (
        <div
          onClick={() => setLightboxPhoto(null)}
          style={{
            position: 'fixed', inset: 0, zIndex: 10060, background: 'rgba(15, 23, 42, 0.92)',
            display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '1rem',
          }}
        >
          <div style={{ width: '100%', maxWidth: '960px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', color: '#fff', marginBottom: '0.75rem' }}>
            <span style={{ fontWeight: 700 }}>{lightboxPhoto.slotLabel}</span>
            <button type="button" onClick={() => setLightboxPhoto(null)} style={{ background: 'rgba(255,255,255,0.15)', border: 'none', color: '#fff', borderRadius: '8px', padding: '6px 10px', cursor: 'pointer' }}>
              {ml('close', 'Close')}
            </button>
          </div>
          <img
            src={lightboxPhoto.image}
            alt={lightboxPhoto.slotLabel}
            onClick={(e) => e.stopPropagation()}
            style={{ maxWidth: '100%', maxHeight: '84vh', objectFit: 'contain', borderRadius: '10px' }}
          />
        </div>
      )}

      {/* ── Edit Metadata Modal ── */}
      {showEditModal && createPortal(
        <div
          className="modal-overlay"
          style={{
            zIndex: 999999,
            position: 'fixed',
            inset: 0,
            width: '100%',
            height: '100dvh',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '0.75rem',
            overflowY: 'auto',
          }}
          onClick={() => setShowEditModal(false)}
        >
          <div
            className="modal-content"
            style={{
              maxWidth: '460px',
              width: '100%',
              borderRadius: '16px',
              overflow: 'hidden',
              margin: 'auto',
              maxHeight: 'calc(100dvh - 1.5rem)',
              display: 'flex',
              flexDirection: 'column',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header" style={{ padding: '0.7rem 1rem', flexShrink: 0 }}>
              <h2 style={{ margin: 0, fontSize: '1.02rem' }}>{ml('edit_sheet_title', 'Edit Container Details')}</h2>
              <button type="button" className="modal-close" style={{ padding: '0.3rem' }} onClick={() => setShowEditModal(false)}><X size={18} /></button>
            </div>
            <form
              onSubmit={handleSaveMetadata}
              noValidate
              style={{
                padding: '0.7rem 1rem 0.85rem',
                display: 'flex',
                flexDirection: 'column',
                gap: '0.5rem',
                overflowY: 'auto',
              }}
            >
              {editErr && (
                <div style={{
                  background: '#fef2f2', border: '1px solid #fecaca', color: '#b91c1c',
                  padding: '0.45rem 0.7rem', borderRadius: '10px', fontSize: '0.8rem', fontWeight: 600,
                }}>
                  {editErr}
                </div>
              )}
              {(() => {
                const lblStyle = { display: 'block', fontSize: '0.75rem', fontWeight: 700, color: '#334155', marginBottom: '3px' };
                const inpStyle = {
                  width: '100%', maxWidth: '100%', minWidth: 0, height: '40px', padding: '0 0.65rem',
                  border: '1.5px solid #d6c7b2', borderRadius: '10px', fontSize: '16px',
                  backgroundColor: '#ffffff', color: '#1e293b', boxSizing: 'border-box',
                };
                const dateStyle = { ...inpStyle, WebkitAppearance: 'none', appearance: 'none', lineHeight: '38px', padding: '0 0.55rem' };
                return (
                  <>
                    <div style={{ minWidth: 0 }}>
                      <label style={lblStyle}>{ml('container_number_label', 'Container Number *')}</label>
                      <input
                        type="text"
                        value={editForm.container_no || ''}
                        onChange={(e) => setEditForm((p) => ({ ...p, container_no: e.target.value.toUpperCase() }))}
                        style={{ ...inpStyle, fontWeight: 700, textTransform: 'uppercase' }}
                        required
                      />
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: '0.55rem' }}>
                      <div style={{ minWidth: 0 }}>
                        <label style={lblStyle}>{ml('factory_unit_label', 'Factory Unit *')}</label>
                        <CustomSelect
                          value={editForm.production_unit || ''}
                          onChange={(e) => setEditForm((p) => ({ ...p, production_unit: e.target.value }))}
                        >
                          <option value="">{ml('select_unit', 'Select Unit')}</option>
                          {units.map((u) => <option key={u.id} value={u.id}>{u.name} ({u.unit_code})</option>)}
                        </CustomSelect>
                      </div>
                      <div style={{ minWidth: 0 }}>
                        <label style={lblStyle}>{ml('date_label', 'Date *')}</label>
                        <input
                          type="date"
                          value={editForm.inspection_date || ''}
                          onChange={(e) => setEditForm((p) => ({ ...p, inspection_date: e.target.value }))}
                          style={dateStyle}
                          required
                        />
                      </div>
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: '0.55rem' }}>
                      <div style={{ minWidth: 0 }}>
                        <label style={lblStyle}>{ml('seal_no_label', 'Seal No. *')}</label>
                        <input
                          type="text"
                          value={editForm.seal_no || ''}
                          onChange={(e) => setEditForm((p) => ({ ...p, seal_no: e.target.value.toUpperCase() }))}
                          placeholder={ml('seal_no_ph', 'e.g. KLIK 21516184')}
                          style={inpStyle}
                          required
                        />
                      </div>
                      <div style={{ minWidth: 0 }}>
                        <label style={lblStyle}>{ml('po_no_label', 'PO No. *')}</label>
                        <input
                          type="text"
                          value={editForm.po_no || ''}
                          onChange={(e) => setEditForm((p) => ({ ...p, po_no: e.target.value }))}
                          placeholder={ml('po_no_ph', 'e.g. 204269')}
                          style={inpStyle}
                          required
                        />
                      </div>
                    </div>
                    <div style={{ minWidth: 0 }}>
                      <label style={lblStyle}>{ml('vehicle_no_label', 'Vehicle / Truck No. *')}</label>
                      <input
                        type="text"
                        value={editForm.vehicle_no || ''}
                        onChange={(e) => setEditForm((p) => ({ ...p, vehicle_no: e.target.value.toUpperCase() }))}
                        placeholder={ml('vehicle_no_ph', 'e.g. RJ14 GB 1234')}
                        style={inpStyle}
                        required
                      />
                    </div>
                    {!isDispatcher && (
                      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: '0.55rem' }}>
                        <div style={{ minWidth: 0 }}>
                          <label style={lblStyle}>Buyer</label>
                          <CustomSelect
                            value={editForm.buyer || ''}
                            onChange={(e) => setEditForm((p) => ({ ...p, buyer: e.target.value }))}
                          >
                            <option value="">Select Buyer</option>
                            {buyers.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                          </CustomSelect>
                        </div>
                        <div style={{ minWidth: 0 }}>
                          <label style={lblStyle}>Buyer PI</label>
                          <CustomSelect
                            value={editForm.buyer_pi || ''}
                            onChange={(e) => setEditForm((p) => ({ ...p, buyer_pi: e.target.value }))}
                          >
                            <option value="">Select PI</option>
                            {buyerPIs.map((pi) => <option key={pi.id} value={pi.id}>{pi.pi_no}</option>)}
                          </CustomSelect>
                        </div>
                      </div>
                    )}
                    <div style={{ minWidth: 0 }}>
                      <label style={lblStyle}>{ml('remarks_label', 'Remarks')}</label>
                      <input
                        type="text"
                        value={editForm.remarks || ''}
                        onChange={(e) => setEditForm((p) => ({ ...p, remarks: e.target.value }))}
                        placeholder={ml('remarks_ph', 'Any container damage/rust or loading note...')}
                        style={inpStyle}
                      />
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '0.55rem', marginTop: '0.2rem' }}>
                      <button type="button" className="btn-secondary" onClick={() => setShowEditModal(false)} style={{ height: '42px', padding: '0 1rem' }}>{ml('cancel', 'Cancel')}</button>
                      <button type="submit" className="btn-primary" disabled={savingMeta} style={{ height: '42px', backgroundColor: '#0d9488', borderColor: '#0d9488', fontWeight: 700 }}>
                        {savingMeta ? ml('saving', 'Saving...') : ml('save_changes', 'Save Changes')}
                      </button>
                    </div>
                  </>
                );
              })()}
            </form>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}
