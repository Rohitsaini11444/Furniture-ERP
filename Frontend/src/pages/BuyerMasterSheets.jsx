import React, { useEffect, useState, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import {
  Camera, Plus, Search, Download, CheckCircle2, Clock, Presentation,
  Layers, ChevronRight, Trash2, AlertCircle, PackageCheck, X, FileSpreadsheet, Image as ImageIcon
} from 'lucide-react';
import api from '../api/axios';
import { useAuth } from '../context/AuthContext';
import CustomSelect from '../components/CustomSelect';
import Pagination from '../components/Pagination';
import { useBuyerMasterSheetLang, VcifLangToggle } from '../utils/buyerMasterSheetI18n';

const STATUS_META = {
  draft: { label: 'In Progress', bg: '#fef3c7', color: '#b45309', border: '#fde68a' },
  submitted: { label: 'Ready for Download', bg: '#dcfce7', color: '#15803d', border: '#bbf7d0' },
  revised: { label: 'Revised — Ready', bg: '#ffedd5', color: '#c2410c', border: '#fdba74' },
  downloaded: { label: 'Downloaded', bg: '#e0f2fe', color: '#0369a1', border: '#bae6fd' },
};

function formatDate(dateStr, locale = 'en-GB') {
  if (!dateStr) return '—';
  try {
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return dateStr;
    return d.toLocaleDateString(locale, { day: '2-digit', month: 'short', year: 'numeric' });
  } catch {
    return dateStr;
  }
}

export default function BuyerMasterSheets({ embedded = false }) {
  const navigate = useNavigate();
  const { user, isDispatcher } = useAuth();
  const { lang, setLang, tr } = useBuyerMasterSheetLang();
  const dl = useCallback((key, fallback, vars) => tr(key, fallback, vars, isDispatcher), [tr, isDispatcher]);
  const getStatusLabel = useCallback((status) => {
    const meta = STATUS_META[status] || STATUS_META.draft;
    const key = status === 'submitted'
      ? 'status_submitted'
      : (status === 'revised' ? 'status_revised' : (status === 'downloaded' ? 'status_downloaded' : 'status_draft'));
    return dl(key, meta.label);
  }, [dl]);

  const [sheets, setSheets] = useState([]);
  const [loading, setLoading] = useState(true);
  const [units, setUnits] = useState([]);
  const [buyers, setBuyers] = useState([]);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [unitFilter, setUnitFilter] = useState('');
  const [buyerFilter, setBuyerFilter] = useState('');
  const [page, setPage] = useState(1);
  const [totalCount, setTotalCount] = useState(0);
  const pageSize = 20;

  const [downloadingId, setDownloadingId] = useState(null);
  const [toast, setToast] = useState(null);

  // Create Modal
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createErr, setCreateErr] = useState('');
  const [form, setForm] = useState({
    buyer: '',
    production_unit: user?.production_unit || '',
    sheet_date: new Date().toISOString().slice(0, 10),
    po_numbers: [''],
    remarks: '',
  });

  const showToast = (type, text) => {
    setToast({ type, text });
    setTimeout(() => setToast(null), 3500);
  };

  useEffect(() => {
    setForm((prev) => ({
      ...prev,
      production_unit: prev.production_unit || user?.production_unit || '',
    }));
  }, [user?.production_unit]);

  useEffect(() => {
    api.get('/production-units/', { params: { nopage: true } })
      .then((res) => setUnits(res.data.results || res.data || []))
      .catch(() => {});

    api.get('/buyers/', { params: { nopage: true } })
      .then((res) => setBuyers(res.data.results || res.data || []))
      .catch(() => {});
  }, []);

  const fetchSheets = useCallback(async () => {
    setLoading(true);
    try {
      const params = { page, page_size: pageSize };
      if (search.trim()) params.search = search.trim();
      if (statusFilter) params.status = statusFilter;
      if (unitFilter) params.production_unit = unitFilter;
      if (buyerFilter) params.buyer = buyerFilter;
      const res = await api.get('/buyer-master-sheets/', { params });
      if (res.data.results) {
        setSheets(res.data.results);
        setTotalCount(res.data.count || 0);
      } else {
        const arr = Array.isArray(res.data) ? res.data : [];
        setSheets(arr);
        setTotalCount(arr.length);
      }
    } catch (err) {
      if (err.response?.status === 404 && page > 1) {
        setPage(1);
        return;
      }
      console.error(err);
      showToast('error', dl('failed_load_sheets', 'Failed to load buyer master sheets.'));
    } finally {
      setLoading(false);
    }
  }, [page, search, statusFilter, unitFilter, buyerFilter, dl]);

  useEffect(() => {
    const timer = setTimeout(fetchSheets, 200);
    return () => clearTimeout(timer);
  }, [fetchSheets]);

  const handleOpenCreate = () => {
    setCreateErr('');
    setForm({
      buyer: '',
      production_unit: user?.production_unit || '',
      sheet_date: new Date().toISOString().slice(0, 10),
      po_numbers: [''],
      remarks: '',
    });
    setShowCreateModal(true);
  };

  const handlePoChange = (idx, value) => {
    setForm((prev) => {
      const next = [...prev.po_numbers];
      next[idx] = value;
      return { ...prev, po_numbers: next };
    });
  };

  const handleAddPoField = () => {
    setForm((prev) => ({ ...prev, po_numbers: [...prev.po_numbers, ''] }));
  };

  const handleRemovePoField = (idx) => {
    setForm((prev) => {
      if (prev.po_numbers.length <= 1) return prev;
      return { ...prev, po_numbers: prev.po_numbers.filter((_, i) => i !== idx) };
    });
  };

  const handleCreateSubmit = async (e) => {
    e.preventDefault();
    if (!form.buyer) {
      setCreateErr(dl('err_buyer', 'Please select a Buyer.'));
      return;
    }
    if (!form.production_unit) {
      setCreateErr(dl('err_unit', 'Please select Factory Unit.'));
      return;
    }
    if (!form.sheet_date) {
      setCreateErr(dl('err_date', 'Please select Date.'));
      return;
    }
    const cleanedPos = form.po_numbers.map((p) => p.trim()).filter(Boolean);
    if (cleanedPos.length === 0) {
      setCreateErr(dl('err_po', 'Please enter at least one PO number.'));
      return;
    }
    setCreating(true);
    setCreateErr('');
    try {
      const payload = {
        buyer: form.buyer,
        production_unit: form.production_unit,
        sheet_date: form.sheet_date,
        po_numbers: cleanedPos,
        remarks: form.remarks.trim() || null,
      };
      const res = await api.post('/buyer-master-sheets/', payload);
      setShowCreateModal(false);
      navigate(`/buyer-master-sheets/${res.data.id}`);
    } catch (err) {
      const msg = err.response?.data?.detail ||
        Object.values(err.response?.data || {}).flat().join(' ') ||
        dl('err_create', 'Could not create Buyer Master Sheet.');
      setCreateErr(msg);
    } finally {
      setCreating(false);
    }
  };

  const handleDownloadPpt = async (e, sheet) => {
    e.stopPropagation();
    setDownloadingId(sheet.id);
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
      fetchSheets();
    } catch (err) {
      console.error(err);
      showToast('error', 'Failed to generate Brand PPT.');
    } finally {
      setDownloadingId(null);
    }
  };

  const handleDeleteSheet = async (e, sheet) => {
    e.stopPropagation();
    if (!window.confirm(dl('delete_sheet_confirm', `Delete Buyer Master Sheet for "${sheet.buyer_name || 'Buyer'}"? All POs and uploaded photos will be removed.`, { buyer: sheet.buyer_name || 'Buyer' }))) {
      return;
    }
    try {
      await api.delete(`/buyer-master-sheets/${sheet.id}/`);
      showToast('success', dl('deleted_toast', 'Sheet deleted.'));
      fetchSheets();
    } catch (err) {
      showToast('error', err.response?.data?.detail || dl('cannot_delete_sheet', 'Cannot delete this sheet.'));
    }
  };

  const draftCount = sheets.filter((s) => s.status === 'draft').length;
  const readyCount = sheets.filter((s) => s.status === 'submitted').length;
  const revisedCount = sheets.filter((s) => s.status === 'revised').length;
  const downloadedCount = sheets.filter((s) => s.status === 'downloaded').length;
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const startItem = totalCount === 0 ? 0 : (page - 1) * pageSize + 1;
  const endItem = Math.min(totalCount, page * pageSize);

  function renderCreateModal() {
    if (!showCreateModal) return null;
    const fieldLabelStyle = {
      display: 'block',
      fontSize: '0.75rem',
      fontWeight: 700,
      color: '#334155',
      marginBottom: '3px',
    };
    const fieldInputStyle = {
      width: '100%',
      maxWidth: '100%',
      minWidth: 0,
      height: '40px',
      padding: '0 0.65rem',
      border: '1.5px solid #cbd5e1',
      borderRadius: '10px',
      fontSize: '16px',
      backgroundColor: '#ffffff',
      color: '#1e293b',
      boxSizing: 'border-box',
    };
    const dateInputStyle = {
      ...fieldInputStyle,
      WebkitAppearance: 'none',
      appearance: 'none',
      lineHeight: '38px',
      padding: '0 0.55rem',
    };

    const modalMarkup = (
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
        onClick={() => setShowCreateModal(false)}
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
          <div className="modal-header" style={{ padding: '0.75rem 1rem', flexShrink: 0 }}>
            <h2 style={{ margin: 0, fontSize: '1.02rem', display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
              <Presentation size={18} color="#4f46e5" /> {dl('new_sheet_title', 'New Buyer Master Sheet')}
            </h2>
            <button type="button" className="modal-close" style={{ padding: '0.3rem' }} onClick={() => setShowCreateModal(false)}>
              <X size={18} />
            </button>
          </div>
          <form
            onSubmit={handleCreateSubmit}
            noValidate
            style={{
              padding: '0.75rem 1rem 0.9rem',
              display: 'flex',
              flexDirection: 'column',
              gap: '0.6rem',
              overflowY: 'auto',
            }}
          >
            {createErr && (
              <div style={{
                background: '#fef2f2', border: '1px solid #fecaca', color: '#b91c1c',
                padding: '0.45rem 0.7rem', borderRadius: '10px', fontSize: '0.8rem', fontWeight: 600,
                display: 'flex', alignItems: 'center', gap: '0.4rem',
              }}>
                <AlertCircle size={15} style={{ flexShrink: 0 }} /> {createErr}
              </div>
            )}

            <div style={{ minWidth: 0 }}>
              <label style={fieldLabelStyle}>{dl('buyer_label', 'Buyer *')}</label>
              <CustomSelect
                value={form.buyer}
                onChange={(e) => setForm((p) => ({ ...p, buyer: e.target ? e.target.value : e }))}
              >
                <option value="">{dl('select_buyer', 'Select Buyer')}</option>
                {buyers.map((b) => (
                  <option key={b.id} value={b.id}>{b.code ? `${b.name} (${b.code})` : b.name}</option>
                ))}
              </CustomSelect>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: '0.55rem' }}>
              <div style={{ minWidth: 0 }}>
                <label style={fieldLabelStyle}>{dl('factory_unit_label', 'Factory Unit *')}</label>
                <CustomSelect
                  value={form.production_unit}
                  onChange={(e) => setForm((p) => ({ ...p, production_unit: e.target ? e.target.value : e }))}
                >
                  <option value="">{dl('select_unit', 'Select Unit')}</option>
                  {units.map((u) => (
                    <option key={u.id} value={u.id}>{u.name} ({u.unit_code})</option>
                  ))}
                </CustomSelect>
              </div>
              <div style={{ minWidth: 0 }}>
                <label style={fieldLabelStyle}>{dl('date_label', 'Date *')}</label>
                <input
                  type="date"
                  value={form.sheet_date}
                  onChange={(e) => setForm((p) => ({ ...p, sheet_date: e.target.value }))}
                  style={dateInputStyle}
                  required
                />
              </div>
            </div>

            <div style={{ minWidth: 0 }}>
              <label style={fieldLabelStyle}>{dl('po_numbers_label', 'PO Number(s) * (1 PO = 1 Slide)')}</label>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
                {form.po_numbers.map((poVal, idx) => (
                  <div key={idx} style={{ display: 'flex', gap: '0.4rem', alignItems: 'center' }}>
                    <input
                      type="text"
                      value={poVal}
                      onChange={(e) => handlePoChange(idx, e.target.value)}
                      placeholder={idx === 0 ? dl('po_number_ph', 'e.g. 790654') : dl('po_number_ph', 'e.g. 790669')}
                      style={{ ...fieldInputStyle, fontWeight: 700 }}
                    />
                    {form.po_numbers.length > 1 && (
                      <button
                        type="button"
                        onClick={() => handleRemovePoField(idx)}
                        style={{
                          height: '40px', width: '40px', borderRadius: '10px', border: '1px solid #fecaca',
                          background: '#fef2f2', color: '#dc2626', display: 'flex', alignItems: 'center', justifyContent: 'center',
                          cursor: 'pointer', flexShrink: 0,
                        }}
                      >
                        <Trash2 size={15} />
                      </button>
                    )}
                  </div>
                ))}
                <button
                  type="button"
                  onClick={handleAddPoField}
                  style={{
                    alignSelf: 'flex-start', padding: '0.4rem 0.75rem', borderRadius: '8px',
                    border: '1px dashed #6366f1', background: '#eef2ff', color: '#4338ca',
                    fontSize: '0.78rem', fontWeight: 700, cursor: 'pointer',
                  }}
                >
                  {dl('add_another_po', '+ Add Another PO')}
                </button>
              </div>
            </div>

            <div style={{ minWidth: 0 }}>
              <label style={fieldLabelStyle}>{dl('remarks_opt_label', 'Remarks (Optional)')}</label>
              <input
                type="text"
                value={form.remarks}
                onChange={(e) => setForm((p) => ({ ...p, remarks: e.target.value }))}
                placeholder={dl('remarks_ph', 'Any note for office team...')}
                style={fieldInputStyle}
              />
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '0.55rem', marginTop: '0.2rem' }}>
              <button
                type="button"
                className="btn-secondary"
                onClick={() => setShowCreateModal(false)}
                style={{ height: '42px', padding: '0 0.9rem', fontWeight: 600 }}
              >
                {dl('cancel', 'Cancel')}
              </button>
              <button
                type="submit"
                className="btn-primary"
                disabled={creating}
                style={{
                  height: '42px',
                  backgroundColor: '#4f46e5',
                  borderColor: '#4f46e5',
                  fontWeight: 700,
                  fontSize: '0.86rem',
                  whiteSpace: 'nowrap',
                  padding: '0 0.75rem',
                }}
              >
                {creating ? dl('creating', 'Creating...') : dl('create_and_open', 'Create & Open Photos')}
              </button>
            </div>
          </form>
        </div>
      </div>
    );

    return typeof document !== 'undefined' ? createPortal(modalMarkup, document.body) : modalMarkup;
  }

  // ═══════════════════════════════════════════════════════════════════════════════
  // MOBILE-FOCUSED DISPATCHER VIEW
  // ═══════════════════════════════════════════════════════════════════════════════
  if (isDispatcher) {
    return (
      <div style={{ maxWidth: '540px', margin: '0 auto', paddingBottom: '2.5rem' }}>
        {toast && (
          <div style={{
            position: 'fixed', bottom: '20px', left: '16px', right: '16px', zIndex: 9999,
            background: toast.type === 'error' ? '#dc2626' : '#4338ca', color: '#fff',
            padding: '0.85rem 1rem', borderRadius: '12px', fontWeight: 700, fontSize: '0.9rem',
            boxShadow: '0 10px 25px rgba(0,0,0,0.2)', textAlign: 'center',
          }}>
            {toast.text}
          </div>
        )}

        {/* Quick Mobile Panel Switcher (hidden when inside unified Presentations hub) */}
        {!embedded && (
        <div style={{
          display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.45rem',
          background: '#e2e8f0', padding: '4px', borderRadius: '14px', marginBottom: '0.9rem',
        }}>
          <button
            type="button"
            onClick={() => navigate('/presentations?tab=vcif')}
            style={{
              padding: '0.6rem 0.5rem', borderRadius: '10px', border: 'none',
              background: 'transparent', color: '#475569', fontWeight: 700, fontSize: '0.84rem',
              display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '5px', cursor: 'pointer',
            }}
          >
            <FileSpreadsheet size={16} /> {dl('tab_vcif', 'VCIF Container')}
          </button>
          <button
            type="button"
            style={{
              padding: '0.6rem 0.5rem', borderRadius: '10px', border: 'none',
              background: '#ffffff', color: '#4f46e5', fontWeight: 800, fontSize: '0.84rem',
              display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '5px', cursor: 'pointer',
              boxShadow: '0 2px 6px rgba(15,23,42,0.08)',
            }}
          >
            <Layers size={16} /> {dl('tab_buyer_master', 'Buyer Master')}
          </button>
        </div>
        )}

        {/* Dispatcher Hero + Giant Start Button */}
        <div style={{
          background: 'linear-gradient(135deg, #4338ca 0%, #6366f1 100%)',
          borderRadius: '18px',
          padding: '1.15rem 1.25rem',
          color: '#ffffff',
          marginBottom: '1rem',
          boxShadow: '0 10px 25px -8px rgba(79, 70, 229, 0.45)',
        }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', marginBottom: '0.75rem' }}>
            <span style={{ fontSize: '0.78rem', fontWeight: 700, background: 'rgba(255,255,255,0.2)', padding: '4px 12px', borderRadius: '999px' }}>
              {dl('badge', 'Buyer Master Sheet')}
            </span>
            <VcifLangToggle lang={lang} onChange={setLang} tone="teal" />
          </div>
          <h1 style={{ margin: '0 0 0.9rem 0', fontSize: '1.3rem', fontWeight: 800 }}>
            {dl('hero_title', 'Brand PPT Photos')}
          </h1>
          <button
            type="button"
            onClick={handleOpenCreate}
            style={{
              width: '100%',
              padding: '0.85rem 1rem',
              borderRadius: '14px',
              border: 'none',
              background: '#ffffff',
              color: '#4338ca',
              fontSize: '1.02rem',
              fontWeight: 800,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '0.5rem',
              cursor: 'pointer',
              boxShadow: '0 4px 12px rgba(0,0,0,0.12)',
            }}
          >
            <Plus size={20} strokeWidth={2.8} /> {dl('start_new_sheet', 'Start')}
          </button>
        </div>

        {/* Search + Filter Pills */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem', marginBottom: '1rem' }}>
          <div style={{ position: 'relative' }}>
            <Search size={17} color="#64748b" style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)' }} />
            <input
              type="text"
              value={search}
              onChange={(e) => { setSearch(e.target.value); setPage(1); }}
              placeholder={dl('search_placeholder', 'Search Buyer or PO Number...')}
              style={{
                width: '100%', padding: '0.75rem 0.9rem 0.75rem 2.4rem', borderRadius: '12px',
                border: '1px solid #cbd5e1', fontSize: '0.95rem', background: '#fff', boxSizing: 'border-box',
              }}
            />
          </div>
          <div style={{ display: 'flex', gap: '0.4rem' }}>
            {[
              { key: '', label: dl('tab_all', 'All') },
              { key: 'draft', label: dl('tab_in_progress', 'Draft') },
              { key: 'submitted', label: dl('tab_submitted', 'Ready') },
              { key: 'revised', label: dl('tab_revised', 'Revised') },
            ].map((tab) => (
              <button
                key={tab.key}
                type="button"
                onClick={() => { setStatusFilter(tab.key); setPage(1); }}
                style={{
                  flex: 1,
                  padding: '0.52rem 0.3rem',
                  borderRadius: '10px',
                  border: statusFilter === tab.key ? (tab.key === 'revised' ? '2px solid #ea580c' : '2px solid #4f46e5') : '1px solid #e2e8f0',
                  background: statusFilter === tab.key ? (tab.key === 'revised' ? '#fff7ed' : '#eef2ff') : '#ffffff',
                  color: statusFilter === tab.key ? (tab.key === 'revised' ? '#c2410c' : '#4338ca') : '#475569',
                  fontWeight: 700,
                  fontSize: '0.8rem',
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                }}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {/* Cards List */}
        {loading ? (
          <div style={{ textAlign: 'center', padding: '2.5rem', color: '#64748b' }}>{dl('loading_sheets', 'Loading buyer master sheets...')}</div>
        ) : sheets.length === 0 ? (
          <div style={{
            background: '#ffffff', border: '1px dashed #cbd5e1', borderRadius: '16px',
            padding: '2.25rem 1.25rem', textAlign: 'center', color: '#64748b',
          }}>
            <Presentation size={36} color="#94a3b8" style={{ marginBottom: '0.5rem' }} />
            <div style={{ fontWeight: 700, color: '#334155', marginBottom: '0.25rem' }}>{dl('no_sheets_title', 'No buyer master sheets yet')}</div>
            <div style={{ fontSize: '0.84rem' }}>{dl('no_sheets_subtitle', 'Tap "+ Start" above to begin uploading photos.')}</div>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
            {sheets.map((s) => {
              const st = STATUS_META[s.status] || STATUS_META.draft;
              return (
                <div
                  key={s.id}
                  onClick={() => navigate(`/buyer-master-sheets/${s.id}`)}
                  style={{
                    background: '#ffffff',
                    border: '1px solid #e2e8f0',
                    borderRadius: '16px',
                    padding: '1rem',
                    cursor: 'pointer',
                    boxShadow: '0 2px 8px rgba(15, 23, 42, 0.04)',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '0.5rem' }}>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap' }}>
                        <span style={{ fontSize: '1.05rem', fontWeight: 800, color: '#0f172a' }}>
                          {s.buyer_name || 'Buyer'}
                        </span>
                        {(s.revision_number || 0) > 0 && (
                          <span style={{
                            background: '#fff7ed', color: '#c2410c', border: '1px solid #fdba74',
                            padding: '1px 7px', borderRadius: '999px', fontSize: '0.68rem', fontWeight: 800,
                          }}>
                            Rev #{s.revision_number}
                          </span>
                        )}
                      </div>
                      <div style={{ fontSize: '0.8rem', color: '#64748b', marginTop: '2px' }}>
                        {s.unit_name || dl('no_unit', 'No Unit')} • {formatDate(s.sheet_date, lang === 'hi' ? 'hi-IN' : 'en-GB')}
                      </div>
                    </div>
                    <span style={{
                      background: st.bg, color: st.color, border: `1px solid ${st.border}`,
                      padding: '4px 10px', borderRadius: '999px', fontSize: '0.74rem', fontWeight: 700, whiteSpace: 'nowrap',
                    }}>
                      {s.status === 'draft' && (s.download_count || 0) > 0
                        ? dl('editing_rev_short', `Editing Rev #${(s.revision_number || 0) + 1}`, { num: (s.revision_number || 0) + 1 })
                        : getStatusLabel(s.status)}
                    </span>
                  </div>
                  {s.revision_note && (
                    <div style={{
                      marginTop: '0.5rem', padding: '0.35rem 0.6rem', borderRadius: '8px',
                      background: '#fff7ed', border: '1px solid #fed7aa', color: '#9a3412', fontSize: '0.74rem',
                    }}>
                      {s.revision_note}
                    </div>
                  )}

                  {/* PO Pills */}
                  {s.po_numbers && s.po_numbers.length > 0 && (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem', marginTop: '0.7rem' }}>
                      {s.po_numbers.map((po, i) => (
                        <span key={i} style={{
                          background: '#eef2ff', color: '#4338ca', border: '1px solid #c7d2fe',
                          padding: '2px 9px', borderRadius: '999px', fontSize: '0.75rem', fontWeight: 700,
                        }}>
                          PO # {po}
                        </span>
                      ))}
                    </div>
                  )}

                  <div style={{ display: 'flex', gap: '0.85rem', marginTop: '0.7rem', fontSize: '0.79rem', color: '#334155', fontWeight: 700 }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                      <ImageIcon size={14} color="#4f46e5" /> {dl('photos_label', `${s.photo_count || 0} photos`, { count: s.photo_count || 0 })}
                    </span>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                      <Presentation size={14} color="#6366f1" /> {dl('po_slides_label', `${(s.item_count || s.po_count || 0) + 1} slides`, { count: (s.item_count || s.po_count || 0) + 1 })}
                    </span>
                  </div>

                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '0.8rem', paddingTop: '0.65rem', borderTop: '1px solid #f1f5f9' }}>
                    <span style={{ fontSize: '0.82rem', fontWeight: 700, color: '#4f46e5', display: 'flex', alignItems: 'center', gap: '4px' }}>
                      <Camera size={15} /> {s.status === 'draft' ? dl('continue_photos', 'Continue Taking Photos') : dl('view_edit_photos', 'View / Edit Photos')}
                    </span>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                      {s.status === 'draft' && (
                        <button
                          type="button"
                          onClick={(e) => handleDeleteSheet(e, s)}
                          style={{ background: '#fef2f2', border: '1px solid #fecaca', borderRadius: '8px', padding: '5px 8px', color: '#dc2626', cursor: 'pointer' }}
                          title={dl('delete_draft', 'Delete draft')}
                        >
                          <Trash2 size={15} />
                        </button>
                      )}
                      <ChevronRight size={20} color="#64748b" />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <div style={{ marginTop: '1rem' }}>
          <Pagination
            currentPage={page}
            totalPages={totalPages}
            onPageChange={setPage}
            showWhenSinglePage={true}
            containerStyle={{ marginTop: 0 }}
            pageLabel={dl('page_of', `Page ${page} of ${totalPages}`, { current: page, total: totalPages })}
            prevTitle={dl('prev_page', 'Previous Page')}
            nextTitle={dl('next_page', 'Next Page')}
          />
        </div>

        {renderCreateModal()}
      </div>
    );
  }

  // ═══════════════════════════════════════════════════════════════════════════════
  // OFFICE ERP LISTING VIEW (Admin / Supervisor / Merchant)
  // ═══════════════════════════════════════════════════════════════════════════════
  return (
    <div style={{ maxWidth: '1360px', margin: '0 auto', padding: '1rem 0 2.5rem 0' }}>
      {toast && (
        <div style={{
          position: 'fixed', bottom: '24px', right: '24px', zIndex: 9999,
          background: toast.type === 'error' ? '#dc2626' : '#4338ca', color: '#fff',
          padding: '0.85rem 1.25rem', borderRadius: '12px', fontWeight: 700, fontSize: '0.9rem',
          boxShadow: '0 10px 25px rgba(0,0,0,0.2)',
        }}>
          {toast.text}
        </div>
      )}

      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1rem', marginBottom: '1.25rem' }}>
        <div>
          <h1 style={{ margin: 0, fontSize: '1.45rem', fontWeight: 800, display: 'flex', alignItems: 'center', gap: '0.55rem', color: '#0f172a' }}>
            <Presentation size={26} color="#4f46e5" /> Buyer Master Sheets (Brand PPT)
          </h1>
          <p style={{ margin: '0.25rem 0 0 0', fontSize: '0.86rem', color: '#64748b' }}>
            Factory floor product, tag, green seal & carton photos — review order and download exact Brand PPT presentations
          </p>
        </div>
        <button
          type="button"
          className="btn-primary"
          onClick={handleOpenCreate}
          style={{ backgroundColor: '#4f46e5', borderColor: '#4f46e5', display: 'flex', alignItems: 'center', gap: '0.45rem', fontWeight: 700 }}
        >
          <Plus size={18} /> New Buyer Master Sheet
        </button>
      </div>

      {/* KPI Cards */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))', gap: '0.85rem', marginBottom: '1.25rem' }}>
        {[
          { label: 'Total Shown', val: totalCount, color: '#4f46e5', icon: <Layers size={18} /> },
          { label: 'In Progress (Factory)', val: draftCount, color: '#d97706', icon: <Clock size={18} /> },
          { label: 'Ready for Download', val: readyCount, color: '#16a34a', icon: <CheckCircle2 size={18} /> },
          { label: 'Revised (Changes)', val: revisedCount, color: '#ea580c', icon: <AlertCircle size={18} /> },
          { label: 'Brand PPT Downloaded', val: downloadedCount, color: '#0284c7', icon: <PackageCheck size={18} /> },
        ].map((k) => (
          <div key={k.label} style={{
            background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '14px', padding: '0.9rem 1.1rem',
            display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          }}>
            <div>
              <div style={{ fontSize: '0.76rem', color: '#64748b', fontWeight: 600 }}>{k.label}</div>
              <div style={{ fontSize: '1.45rem', fontWeight: 800, color: '#0f172a' }}>{k.val}</div>
            </div>
            <div style={{ width: '38px', height: '38px', borderRadius: '10px', background: `${k.color}18`, color: k.color, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              {k.icon}
            </div>
          </div>
        ))}
      </div>

      {/* Filter Bar */}
      <div style={{
        background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '14px', padding: '0.85rem 1rem',
        display: 'flex', flexWrap: 'wrap', gap: '0.75rem', alignItems: 'center', marginBottom: '1rem',
      }}>
        <div style={{ position: 'relative', flex: '1 1 240px' }}>
          <Search size={16} color="#64748b" style={{ position: 'absolute', left: '11px', top: '50%', transform: 'translateY(-50%)' }} />
          <input
            type="text"
            value={search}
            onChange={(e) => { setSearch(e.target.value); setPage(1); }}
            placeholder="Search Buyer, PO #, Factory Unit, Dispatcher..."
            className="form-input"
            style={{ paddingLeft: '2.2rem' }}
          />
        </div>

        <div style={{ minWidth: '180px' }}>
          <CustomSelect
            value={buyerFilter}
            onChange={(e) => { setBuyerFilter(e.target ? e.target.value : e); setPage(1); }}
          >
            <option value="">All Buyers</option>
            {buyers.map((b) => (
              <option key={b.id} value={b.id}>{b.name}</option>
            ))}
          </CustomSelect>
        </div>

        <div style={{ minWidth: '170px' }}>
          <CustomSelect
            value={unitFilter}
            onChange={(e) => { setUnitFilter(e.target ? e.target.value : e); setPage(1); }}
          >
            <option value="">All Factory Units</option>
            {units.map((u) => (
              <option key={u.id} value={u.id}>{u.name} ({u.unit_code})</option>
            ))}
          </CustomSelect>
        </div>

        <div style={{ minWidth: '170px' }}>
          <CustomSelect
            value={statusFilter}
            onChange={(e) => { setStatusFilter(e.target ? e.target.value : e); setPage(1); }}
          >
            <option value="">All Statuses</option>
            <option value="draft">In Progress</option>
            <option value="submitted">Ready for Download</option>
            <option value="revised">Revised — Ready</option>
            <option value="downloaded">Downloaded</option>
          </CustomSelect>
        </div>
      </div>

      {/* Table */}
      <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '16px', overflow: 'hidden' }}>
        {loading ? (
          <div style={{ textAlign: 'center', padding: '3rem', color: '#64748b' }}>Loading Buyer Master Sheets...</div>
        ) : sheets.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '3.25rem 1.5rem', color: '#64748b' }}>
            <Presentation size={42} color="#94a3b8" style={{ marginBottom: '0.75rem' }} />
            <div style={{ fontWeight: 700, fontSize: '1.05rem', color: '#334155' }}>No Buyer Master Sheets Found</div>
            <div style={{ fontSize: '0.85rem', marginTop: '0.25rem' }}>Sheets created by dispatchers on the factory floor will appear here automatically.</div>
          </div>
        ) : (
          <div className="table-container" style={{ border: 'none', borderRadius: 0 }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Buyer</th>
                  <th>PO Number(s)</th>
                  <th>Factory Unit</th>
                  <th>Date</th>
                  <th>Photos / Slides</th>
                  <th>Status</th>
                  <th>Created By</th>
                  <th style={{ textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {sheets.map((s) => {
                  const st = STATUS_META[s.status] || STATUS_META.draft;
                  return (
                    <tr
                      key={s.id}
                      onClick={() => navigate(`/buyer-master-sheets/${s.id}`)}
                      style={{ cursor: 'pointer' }}
                    >
                      <td>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
                          <div style={{
                            width: '44px', height: '36px', borderRadius: '8px', overflow: 'hidden',
                            background: '#eef2ff', border: '1px solid #c7d2fe', flexShrink: 0,
                            display: 'flex', alignItems: 'center', justifyContent: 'center',
                          }}>
                            {s.preview_image ? (
                              <img src={s.preview_image} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                            ) : (
                              <Presentation size={16} color="#6366f1" />
                            )}
                          </div>
                          <div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', flexWrap: 'wrap' }}>
                              <span style={{ fontWeight: 800, color: '#0f172a' }}>{s.buyer_name || '—'}</span>
                              {(s.revision_number || 0) > 0 && (
                                <span style={{
                                  background: '#fff7ed', color: '#c2410c', border: '1px solid #fdba74',
                                  padding: '1px 6px', borderRadius: '999px', fontSize: '0.67rem', fontWeight: 800,
                                }}>
                                  Rev #{s.revision_number}
                                </span>
                              )}
                            </div>
                            {s.buyer_code && <div style={{ fontSize: '0.73rem', color: '#64748b' }}>{s.buyer_code}</div>}
                            {s.revision_note && (
                              <div style={{ fontSize: '0.71rem', color: '#9a3412', maxWidth: '220px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={s.revision_note}>
                                {s.revision_note}
                              </div>
                            )}
                          </div>
                        </div>
                      </td>
                      <td>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.3rem', maxWidth: '240px' }}>
                          {(s.po_numbers || []).length > 0 ? s.po_numbers.map((po, i) => (
                            <span key={i} style={{
                              background: '#eef2ff', color: '#4338ca', border: '1px solid #c7d2fe',
                              padding: '2px 8px', borderRadius: '999px', fontSize: '0.74rem', fontWeight: 700,
                            }}>
                              {po}
                            </span>
                          )) : '—'}
                        </div>
                      </td>
                      <td>{s.unit_name || '—'}</td>
                      <td style={{ whiteSpace: 'nowrap' }}>{formatDate(s.sheet_date)}</td>
                      <td>
                        <span style={{ fontWeight: 800, color: '#0f172a' }}>{s.photo_count || 0}</span>
                        <span style={{ color: '#64748b', fontSize: '0.78rem' }}> photos • {(s.item_count || s.po_count || 0) + 1} slides</span>
                      </td>
                      <td>
                        <span style={{
                          background: s.status === 'draft' && (s.download_count || 0) > 0 ? '#fff7ed' : st.bg,
                          color: s.status === 'draft' && (s.download_count || 0) > 0 ? '#c2410c' : st.color,
                          border: `1px solid ${s.status === 'draft' && (s.download_count || 0) > 0 ? '#fdba74' : st.border}`,
                          padding: '4px 10px', borderRadius: '999px', fontSize: '0.74rem', fontWeight: 700, whiteSpace: 'nowrap',
                        }}>
                          {s.status === 'draft' && (s.download_count || 0) > 0
                            ? `Revising Rev #${(s.revision_number || 0) + 1}`
                            : st.label}
                        </span>
                      </td>
                      <td>
                        <div style={{ fontSize: '0.84rem', fontWeight: 600 }}>{s.created_by_name || '—'}</div>
                        {s.download_count > 0 && (
                          <div style={{ fontSize: '0.72rem', color: '#0284c7' }}>Downloaded {s.download_count}×</div>
                        )}
                      </td>
                      <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }} onClick={(e) => e.stopPropagation()}>
                        <div style={{ display: 'inline-flex', gap: '0.4rem', alignItems: 'center' }}>
                          <button
                            type="button"
                            className="btn-secondary"
                            onClick={() => navigate(`/buyer-master-sheets/${s.id}`)}
                            style={{ padding: '0.35rem 0.65rem', fontSize: '0.78rem', fontWeight: 700 }}
                          >
                            Open
                          </button>
                          <button
                            type="button"
                            onClick={(e) => handleDownloadPpt(e, s)}
                            disabled={downloadingId === s.id || (s.photo_count || 0) === 0}
                            style={{
                              padding: '0.38rem 0.7rem', borderRadius: '8px', border: 'none',
                              background: (s.photo_count || 0) === 0 ? '#e2e8f0' : '#4f46e5',
                              color: (s.photo_count || 0) === 0 ? '#94a3b8' : '#ffffff',
                              fontSize: '0.78rem', fontWeight: 700,
                              cursor: (s.photo_count || 0) === 0 ? 'not-allowed' : 'pointer',
                              display: 'inline-flex', alignItems: 'center', gap: '4px',
                            }}
                          >
                            <Download size={13} /> {downloadingId === s.id ? '...' : 'PPTX'}
                          </button>
                          <button
                            type="button"
                            onClick={(e) => handleDeleteSheet(e, s)}
                            style={{
                              padding: '0.38rem 0.5rem', borderRadius: '8px', border: '1px solid #fecaca',
                              background: '#fef2f2', color: '#dc2626', cursor: 'pointer',
                              display: 'inline-flex', alignItems: 'center',
                            }}
                            title="Delete sheet"
                          >
                            <Trash2 size={14} />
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

      {/* Pagination Footer */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem', marginTop: '1rem' }}>
        <span style={{ fontSize: '0.82rem', color: '#64748b' }}>
          Showing {startItem}–{endItem} of {totalCount}
        </span>
        <Pagination
          currentPage={page}
          totalPages={totalPages}
          onPageChange={setPage}
          containerStyle={{ marginTop: 0 }}
        />
      </div>

      {renderCreateModal()}
    </div>
  );
}
