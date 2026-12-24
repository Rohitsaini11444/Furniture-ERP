import React, { useEffect, useState, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import {
  Camera, Plus, Search, Download, CheckCircle2, Clock, FileSpreadsheet,
  Truck, Building2, Calendar, ChevronRight, Trash2, AlertCircle, PackageCheck, X, Layers
} from 'lucide-react';
import api from '../api/axios';
import { useAuth } from '../context/AuthContext';
import CustomSelect from '../components/CustomSelect';
import Pagination from '../components/Pagination';
import { useVcifLang, VcifLangToggle } from '../utils/vcifI18n';

const STATUS_META = {
  draft: { label: 'In Progress', bg: '#fef3c7', color: '#b45309', border: '#fde68a' },
  submitted: { label: 'Ready for Download', bg: '#dcfce7', color: '#15803d', border: '#bbf7d0' },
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

export default function ContainerSheets({ embedded = false }) {
  const navigate = useNavigate();
  const { user, isDispatcher, isAdmin } = useAuth();
  const { lang, setLang, tr } = useVcifLang();
  const dl = useCallback((key, fallback, vars) => tr(key, fallback, vars, isDispatcher), [tr, isDispatcher]);
  const getStatusLabel = useCallback((status) => {
    const meta = STATUS_META[status] || STATUS_META.draft;
    const key = status === 'submitted' ? 'status_submitted' : (status === 'downloaded' ? 'status_downloaded' : 'status_draft');
    return dl(key, meta.label);
  }, [dl]);

  const [sheets, setSheets] = useState([]);
  const [loading, setLoading] = useState(true);
  const [units, setUnits] = useState([]);
  const [buyers, setBuyers] = useState([]);
  const [buyerPIs, setBuyerPIs] = useState([]);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState(isDispatcher ? '' : '');
  const [unitFilter, setUnitFilter] = useState('');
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
    container_no: '',
    seal_no: '',
    po_no: '',
    vehicle_no: '',
    production_unit: user?.production_unit || '',
    buyer: '',
    buyer_pi: '',
    inspection_date: new Date().toISOString().slice(0, 10),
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

    if (!isDispatcher) {
      api.get('/buyers/', { params: { nopage: true } })
        .then((res) => setBuyers(res.data.results || res.data || []))
        .catch(() => {});
      api.get('/buyer-pis/', { params: { nopage: true } })
        .then((res) => setBuyerPIs(res.data.results || res.data || []))
        .catch(() => {});
    }
  }, [isDispatcher]);

  const fetchSheets = useCallback(async () => {
    setLoading(true);
    try {
      const params = { page, page_size: pageSize };
      if (search.trim()) params.search = search.trim();
      if (statusFilter) params.status = statusFilter;
      if (unitFilter) params.production_unit = unitFilter;
      const res = await api.get('/container-sheets/', { params });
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
      showToast('error', dl('failed_load_sheets', 'Failed to load container sheets.'));
    } finally {
      setLoading(false);
    }
  }, [page, search, statusFilter, unitFilter, dl]);

  useEffect(() => {
    const timer = setTimeout(fetchSheets, 200);
    return () => clearTimeout(timer);
  }, [fetchSheets]);

  const handleOpenCreate = () => {
    setCreateErr('');
    setForm({
      container_no: '',
      seal_no: '',
      po_no: '',
      vehicle_no: '',
      production_unit: user?.production_unit || '',
      buyer: '',
      buyer_pi: '',
      inspection_date: new Date().toISOString().slice(0, 10),
      remarks: '',
    });
    setShowCreateModal(true);
  };

  const handleCreateSubmit = async (e) => {
    e.preventDefault();
    if (!form.container_no.trim()) {
      setCreateErr(dl('err_container_no', 'Please enter Container Number.'));
      return;
    }
    if (!form.production_unit) {
      setCreateErr(dl('err_unit', 'Please select Factory Unit.'));
      return;
    }
    if (!form.inspection_date) {
      setCreateErr(dl('err_date', 'Please select Date.'));
      return;
    }
    if (!form.seal_no.trim()) {
      setCreateErr(dl('err_seal_no', 'Please enter Seal No.'));
      return;
    }
    if (!form.po_no.trim()) {
      setCreateErr(dl('err_po_no', 'Please enter PO No.'));
      return;
    }
    if (!form.vehicle_no.trim()) {
      setCreateErr(dl('err_vehicle_no', 'Please enter Vehicle / Truck No.'));
      return;
    }
    setCreating(true);
    setCreateErr('');
    try {
      const payload = {
        container_no: form.container_no.trim().toUpperCase(),
        seal_no: form.seal_no.trim().toUpperCase(),
        po_no: form.po_no.trim(),
        vehicle_no: form.vehicle_no.trim().toUpperCase(),
        production_unit: form.production_unit,
        buyer: form.buyer || null,
        buyer_pi: form.buyer_pi || null,
        inspection_date: form.inspection_date,
        remarks: form.remarks.trim() || null,
      };
      const res = await api.post('/container-sheets/', payload);
      setShowCreateModal(false);
      navigate(`/container-sheets/${res.data.id}`);
    } catch (err) {
      const msg = err.response?.data?.detail ||
        Object.values(err.response?.data || {}).flat().join(' ') ||
        dl('err_create_sheet', 'Could not create container sheet.');
      setCreateErr(msg);
    } finally {
      setCreating(false);
    }
  };

  const handleDownloadExcel = async (e, sheet) => {
    e.stopPropagation();
    setDownloadingId(sheet.id);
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
      fetchSheets();
    } catch (err) {
      console.error(err);
      showToast('error', 'Failed to generate VCIF Excel.');
    } finally {
      setDownloadingId(null);
    }
  };

  const handleDeleteSheet = async (e, sheet) => {
    e.stopPropagation();
    if (!window.confirm(dl('delete_sheet_confirm', `Delete VCIF sheet for Container # ${sheet.container_no}? All uploaded photos will be removed.`, { containerNo: sheet.container_no }))) {
      return;
    }
    try {
      await api.delete(`/container-sheets/${sheet.id}/`);
      showToast('success', dl('deleted_toast', `Deleted ${sheet.container_no}`, { containerNo: sheet.container_no }));
      fetchSheets();
    } catch (err) {
      showToast('error', err.response?.data?.detail || dl('cannot_delete_sheet', 'Cannot delete this sheet.'));
    }
  };

  const draftCount = sheets.filter((s) => s.status === 'draft').length;
  const readyCount = sheets.filter((s) => s.status === 'submitted').length;
  const downloadedCount = sheets.filter((s) => s.status === 'downloaded').length;
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const startItem = totalCount === 0 ? 0 : (page - 1) * pageSize + 1;
  const endItem = Math.min(totalCount, page * pageSize);

  // ═══════════════════════════════════════════════════════════════════════════════
  // MOBILE-FOCUSED DISPATCHER VIEW
  // ═══════════════════════════════════════════════════════════════════════════════
  if (isDispatcher) {
    return (
      <div style={{ maxWidth: '540px', margin: '0 auto', paddingBottom: '2.5rem' }}>
        {toast && (
          <div style={{
            position: 'fixed', bottom: '20px', left: '16px', right: '16px', zIndex: 9999,
            background: toast.type === 'error' ? '#dc2626' : '#0f766e', color: '#fff',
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
            style={{
              padding: '0.6rem 0.5rem', borderRadius: '10px', border: 'none',
              background: '#ffffff', color: '#0f766e', fontWeight: 800, fontSize: '0.84rem',
              display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '5px', cursor: 'pointer',
              boxShadow: '0 2px 6px rgba(15,23,42,0.08)',
            }}
          >
            <FileSpreadsheet size={16} /> {dl('tab_vcif', 'VCIF Container')}
          </button>
          <button
            type="button"
            onClick={() => navigate('/presentations?tab=buyer-master')}
            style={{
              padding: '0.6rem 0.5rem', borderRadius: '10px', border: 'none',
              background: 'transparent', color: '#475569', fontWeight: 700, fontSize: '0.84rem',
              display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '5px', cursor: 'pointer',
            }}
          >
            <Layers size={16} /> {dl('tab_buyer_master', 'Buyer Master')}
          </button>
        </div>
        )}

        {/* Dispatcher Hero + Giant Start Button */}
        <div style={{
          background: 'linear-gradient(135deg, #0f766e 0%, #0d9488 100%)',
          borderRadius: '18px',
          padding: '1.15rem 1.25rem',
          color: '#ffffff',
          marginBottom: '1rem',
          boxShadow: '0 10px 25px -8px rgba(13, 148, 136, 0.45)',
        }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', marginBottom: '0.75rem' }}>
            <span style={{ fontSize: '0.78rem', fontWeight: 700, background: 'rgba(255,255,255,0.2)', padding: '4px 12px', borderRadius: '999px' }}>
              {dl('vcif_badge', 'VCIF Inspection')}
            </span>
            <VcifLangToggle lang={lang} onChange={setLang} tone="teal" />
          </div>
          <h1 style={{ margin: '0 0 0.9rem 0', fontSize: '1.3rem', fontWeight: 800 }}>
            {dl('hero_title', 'Container Loading Photos')}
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
              color: '#0f766e',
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
              placeholder={dl('search_placeholder', 'Search Container No. (e.g. ECMU...)')}
              style={{
                width: '100%', padding: '0.75rem 0.9rem 0.75rem 2.4rem', borderRadius: '12px',
                border: '1px solid #cbd5e1', fontSize: '0.95rem', background: '#fff', boxSizing: 'border-box',
              }}
            />
          </div>
          <div style={{ display: 'flex', gap: '0.45rem' }}>
            {[
              { key: '', label: dl('tab_all', 'All') },
              { key: 'draft', label: dl('tab_in_progress', 'In Progress') },
              { key: 'submitted', label: dl('tab_submitted', 'Submitted') },
            ].map((tab) => (
              <button
                key={tab.key}
                type="button"
                onClick={() => { setStatusFilter(tab.key); setPage(1); }}
                style={{
                  flex: 1,
                  padding: '0.6rem 0.5rem',
                  borderRadius: '10px',
                  border: statusFilter === tab.key ? '2px solid #0d9488' : '1px solid #e2e8f0',
                  background: statusFilter === tab.key ? '#f0fdfa' : '#ffffff',
                  color: statusFilter === tab.key ? '#0f766e' : '#475569',
                  fontWeight: 700,
                  fontSize: '0.84rem',
                  cursor: 'pointer',
                }}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {/* Cards List */}
        {loading ? (
          <div style={{ textAlign: 'center', padding: '2.5rem', color: '#64748b' }}>{dl('loading_containers', 'Loading containers...')}</div>
        ) : sheets.length === 0 ? (
          <div style={{
            background: '#ffffff', border: '1px dashed #cbd5e1', borderRadius: '16px',
            padding: '2.25rem 1.25rem', textAlign: 'center', color: '#64748b',
          }}>
            <Camera size={36} color="#94a3b8" style={{ marginBottom: '0.5rem' }} />
            <div style={{ fontWeight: 700, color: '#334155', marginBottom: '0.25rem' }}>{dl('no_sheets_title', 'No container sheets yet')}</div>
            <div style={{ fontSize: '0.84rem' }}>{dl('no_sheets_subtitle', 'Tap "+ Start" above to begin taking photos.')}</div>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
            {sheets.map((s) => {
              const st = STATUS_META[s.status] || STATUS_META.draft;
              const pct = Math.min(100, Math.round(((s.required_photo_count || 0) / (s.total_required_slots || 24)) * 100));
              return (
                <div
                  key={s.id}
                  onClick={() => navigate(`/container-sheets/${s.id}`)}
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
                    <div>
                      <div style={{ fontSize: '1.08rem', fontWeight: 800, color: '#0f172a', letterSpacing: '0.01em' }}>
                        {s.container_no}
                      </div>
                      <div style={{ fontSize: '0.8rem', color: '#64748b', marginTop: '2px' }}>
                        {s.unit_name || dl('no_unit', 'No Unit')} • {formatDate(s.inspection_date, lang === 'hi' ? 'hi-IN' : 'en-GB')}
                        {s.po_no ? ` • PO: ${s.po_no}` : ''}
                      </div>
                    </div>
                    <span style={{
                      background: st.bg, color: st.color, border: `1px solid ${st.border}`,
                      padding: '4px 10px', borderRadius: '999px', fontSize: '0.74rem', fontWeight: 700, whiteSpace: 'nowrap',
                    }}>
                      {getStatusLabel(s.status)}
                    </span>
                  </div>

                  {/* Progress bar */}
                  <div style={{ marginTop: '0.85rem' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.78rem', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>
                      <span>{dl('photos_captured', 'Photos Captured')}</span>
                      <span>{dl('required_count', '{done} / {total} required', { done: s.required_photo_count || 0, total: s.total_required_slots || 24 })}</span>
                    </div>
                    <div style={{ height: '8px', background: '#f1f5f9', borderRadius: '999px', overflow: 'hidden' }}>
                      <div style={{
                        width: `${pct}%`,
                        height: '100%',
                        background: pct >= 100 ? '#16a34a' : '#0d9488',
                        transition: 'width 0.3s ease',
                      }} />
                    </div>
                  </div>

                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '0.85rem', paddingTop: '0.65rem', borderTop: '1px solid #f1f5f9' }}>
                    <span style={{ fontSize: '0.82rem', fontWeight: 700, color: '#0f766e', display: 'flex', alignItems: 'center', gap: '4px' }}>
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
  function renderCreateModal() {
    if (!showCreateModal) return null;
    const isDesktopViewport = typeof window !== 'undefined' && window.innerWidth >= 768;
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
      border: '1.5px solid #d6c7b2',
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
          <div className="modal-header" style={{ padding: '0.7rem 1rem', flexShrink: 0 }}>
            <h2 style={{ margin: 0, fontSize: '1.02rem', display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
              <Camera size={18} color="#0d9488" /> {dl('new_sheet_title', 'New VCIF Container Sheet')}
            </h2>
            <button type="button" className="modal-close" style={{ padding: '0.3rem' }} onClick={() => setShowCreateModal(false)}>
              <X size={18} />
            </button>
          </div>
          <form
            onSubmit={handleCreateSubmit}
            noValidate
            style={{
              padding: '0.7rem 1rem 0.85rem',
              display: 'flex',
              flexDirection: 'column',
              gap: '0.5rem',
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
              <label style={fieldLabelStyle}>{dl('container_number_label', 'Container Number *')}</label>
              <input
                type="text"
                value={form.container_no}
                onChange={(e) => setForm((p) => ({ ...p, container_no: e.target.value.toUpperCase() }))}
                placeholder={dl('container_number_ph', 'e.g. ECMU 749554 7')}
                style={{ ...fieldInputStyle, fontWeight: 700, textTransform: 'uppercase' }}
                required
                autoFocus={isDesktopViewport}
              />
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: '0.55rem' }}>
              <div style={{ minWidth: 0 }}>
                <label style={fieldLabelStyle}>{dl('factory_unit_label', 'Factory Unit *')}</label>
                <CustomSelect
                  value={form.production_unit}
                  onChange={(e) => setForm((p) => ({ ...p, production_unit: e.target.value }))}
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
                  value={form.inspection_date}
                  onChange={(e) => setForm((p) => ({ ...p, inspection_date: e.target.value }))}
                  style={dateInputStyle}
                  required
                />
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: '0.55rem' }}>
              <div style={{ minWidth: 0 }}>
                <label style={fieldLabelStyle}>{dl('seal_no_label', 'Seal No. *')}</label>
                <input
                  type="text"
                  value={form.seal_no}
                  onChange={(e) => setForm((p) => ({ ...p, seal_no: e.target.value.toUpperCase() }))}
                  placeholder={dl('seal_no_ph', 'e.g. KLIK 21516184')}
                  style={fieldInputStyle}
                  required
                />
              </div>
              <div style={{ minWidth: 0 }}>
                <label style={fieldLabelStyle}>{dl('po_no_label', 'PO No. *')}</label>
                <input
                  type="text"
                  value={form.po_no}
                  onChange={(e) => setForm((p) => ({ ...p, po_no: e.target.value }))}
                  placeholder={dl('po_no_ph', 'e.g. 204269')}
                  style={fieldInputStyle}
                  required
                />
              </div>
            </div>

            <div style={{ minWidth: 0 }}>
              <label style={fieldLabelStyle}>{dl('vehicle_no_label', 'Vehicle / Truck No. *')}</label>
              <input
                type="text"
                value={form.vehicle_no}
                onChange={(e) => setForm((p) => ({ ...p, vehicle_no: e.target.value.toUpperCase() }))}
                placeholder={dl('vehicle_no_ph', 'e.g. RJ14 GB 1234')}
                style={fieldInputStyle}
                required
              />
            </div>

            {!isDispatcher && (
              <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: '0.55rem' }}>
                <div style={{ minWidth: 0 }}>
                  <label style={fieldLabelStyle}>Buyer (Optional)</label>
                  <CustomSelect
                    value={form.buyer}
                    onChange={(e) => setForm((p) => ({ ...p, buyer: e.target.value }))}
                  >
                    <option value="">Select Buyer</option>
                    {buyers.map((b) => (
                      <option key={b.id} value={b.id}>{b.name}</option>
                    ))}
                  </CustomSelect>
                </div>
                <div style={{ minWidth: 0 }}>
                  <label style={fieldLabelStyle}>Buyer PI (Optional)</label>
                  <CustomSelect
                    value={form.buyer_pi}
                    onChange={(e) => setForm((p) => ({ ...p, buyer_pi: e.target.value }))}
                  >
                    <option value="">Select PI</option>
                    {buyerPIs.map((pi) => (
                      <option key={pi.id} value={pi.id}>{pi.pi_no}</option>
                    ))}
                  </CustomSelect>
                </div>
              </div>
            )}

            <div style={{ minWidth: 0 }}>
              <label style={fieldLabelStyle}>{dl('remarks_opt_label', 'Remarks / Damage Note (Optional)')}</label>
              <input
                type="text"
                value={form.remarks}
                onChange={(e) => setForm((p) => ({ ...p, remarks: e.target.value }))}
                placeholder={dl('remarks_ph', 'Any container damage/rust or loading note...')}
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
                  backgroundColor: '#0d9488',
                  borderColor: '#0d9488',
                  fontWeight: 700,
                  fontSize: '0.86rem',
                  whiteSpace: 'nowrap',
                  padding: '0 0.75rem',
                }}
              >
                {creating ? dl('creating', 'Creating...') : dl('create_and_open', 'Create & Open Camera Form')}
              </button>
            </div>
          </form>
        </div>
      </div>
    );

    return typeof document !== 'undefined' ? createPortal(modalMarkup, document.body) : modalMarkup;
  }

  return (
    <div style={{ maxWidth: '1360px', margin: '0 auto', padding: '1rem 0 2.5rem 0' }}>
      {toast && (
        <div style={{
          position: 'fixed', bottom: '24px', right: '24px', zIndex: 9999,
          background: toast.type === 'error' ? '#dc2626' : '#0f766e', color: '#fff',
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
            <FileSpreadsheet size={26} color="#0d9488" /> VCIF Container Inspection Sheets
          </h1>
          <p style={{ margin: '0.25rem 0 0 0', fontSize: '0.86rem', color: '#64748b' }}>
            Factory loading photos captured by Dispatchers across all units — inspect, arrange, and download formatted VCIF Excel sheets
          </p>
        </div>
        <button
          type="button"
          className="btn-primary"
          onClick={handleOpenCreate}
          style={{ backgroundColor: '#0d9488', borderColor: '#0d9488', display: 'flex', alignItems: 'center', gap: '0.45rem', fontWeight: 700 }}
        >
          <Plus size={18} /> New Container Sheet
        </button>
      </div>

      {/* KPI Cards */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: '0.85rem', marginBottom: '1.25rem' }}>
        {[
          { label: 'Total Shown', val: totalCount, color: '#8b5a2b', icon: <Truck size={18} /> },
          { label: 'In Progress (Factory)', val: draftCount, color: '#d97706', icon: <Clock size={18} /> },
          { label: 'Ready for Download', val: readyCount, color: '#16a34a', icon: <CheckCircle2 size={18} /> },
          { label: 'Excel Downloaded', val: downloadedCount, color: '#0284c7', icon: <PackageCheck size={18} /> },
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
        <div style={{ position: 'relative', flex: '1 1 260px' }}>
          <Search size={16} color="#64748b" style={{ position: 'absolute', left: '11px', top: '50%', transform: 'translateY(-50%)' }} />
          <input
            type="text"
            value={search}
            onChange={(e) => { setSearch(e.target.value); setPage(1); }}
            placeholder="Search Container #, Seal #, PI #, Buyer, Dispatcher..."
            className="form-input"
            style={{ paddingLeft: '2.2rem' }}
          />
        </div>

        <div style={{ minWidth: '180px' }}>
          <CustomSelect
            value={unitFilter}
            onChange={(e) => { setUnitFilter(e.target.value); setPage(1); }}
          >
            <option value="">All Factory Units</option>
            {units.map((u) => (
              <option key={u.id} value={u.id}>{u.name} ({u.unit_code})</option>
            ))}
          </CustomSelect>
        </div>

        <div style={{ minWidth: '180px' }}>
          <CustomSelect
            value={statusFilter}
            onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }}
          >
            <option value="">All Statuses</option>
            <option value="draft">In Progress</option>
            <option value="submitted">Ready for Download</option>
            <option value="downloaded">Downloaded</option>
          </CustomSelect>
        </div>
      </div>

      {/* Listing Table */}
      <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '14px', overflow: 'hidden' }}>
        {loading ? (
          <div style={{ padding: '2.5rem', textAlign: 'center', color: '#64748b' }}>Loading VCIF container sheets...</div>
        ) : sheets.length === 0 ? (
          <div style={{ padding: '3rem', textAlign: 'center', color: '#64748b' }}>
            <FileSpreadsheet size={40} color="#94a3b8" style={{ marginBottom: '0.5rem' }} />
            <div style={{ fontWeight: 700, fontSize: '1rem', color: '#334155' }}>No VCIF Container Sheets found</div>
            <div style={{ fontSize: '0.85rem', marginTop: '0.25rem' }}>Sheets created by dispatchers on the factory floor will appear here automatically.</div>
          </div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table className="data-table" style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead>
                <tr>
                  <th>Container #</th>
                  <th>Factory Unit</th>
                  <th>Buyer / PI</th>
                  <th>Inspection Date</th>
                  <th>Photos</th>
                  <th>Status</th>
                  <th>Dispatcher</th>
                  <th style={{ textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {sheets.map((s) => {
                  const st = STATUS_META[s.status] || STATUS_META.draft;
                  const reqDone = s.required_photo_count || 0;
                  const reqTotal = s.total_required_slots || 24;
                  return (
                    <tr
                      key={s.id}
                      onClick={() => navigate(`/container-sheets/${s.id}`)}
                      style={{ cursor: 'pointer' }}
                    >
                      <td>
                        <div style={{ fontWeight: 800, color: '#0f172a' }}>{s.container_no}</div>
                        {(s.seal_no || s.po_no || s.vehicle_no) && (
                          <div style={{ fontSize: '0.75rem', color: '#64748b' }}>
                            {[s.seal_no ? `Seal: ${s.seal_no}` : null, s.po_no ? `PO: ${s.po_no}` : null, s.vehicle_no || null].filter(Boolean).join(' • ')}
                          </div>
                        )}
                      </td>
                      <td>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '0.84rem', fontWeight: 600 }}>
                          <Building2 size={14} color="#64748b" /> {s.unit_name || '—'}
                        </span>
                      </td>
                      <td>
                        <div style={{ fontSize: '0.84rem', fontWeight: 600, color: '#1e293b' }}>{s.buyer_name || '—'}</div>
                        {s.buyer_pi_no && <div style={{ fontSize: '0.74rem', color: '#64748b' }}>PI: {s.buyer_pi_no}</div>}
                      </td>
                      <td>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '0.84rem' }}>
                          <Calendar size={14} color="#64748b" /> {formatDate(s.inspection_date)}
                        </span>
                      </td>
                      <td>
                        <span style={{
                          fontWeight: 700, fontSize: '0.82rem',
                          color: reqDone >= reqTotal ? '#16a34a' : '#d97706',
                        }}>
                          {reqDone}/{reqTotal}
                        </span>
                        {s.photo_count > reqDone && (
                          <span style={{ fontSize: '0.74rem', color: '#64748b' }}> (+{s.photo_count - reqDone})</span>
                        )}
                      </td>
                      <td>
                        <span style={{
                          background: st.bg, color: st.color, border: `1px solid ${st.border}`,
                          padding: '3px 10px', borderRadius: '999px', fontSize: '0.75rem', fontWeight: 700, whiteSpace: 'nowrap',
                        }}>
                          {st.label}
                        </span>
                        {s.download_count > 0 && (
                          <div style={{ fontSize: '0.7rem', color: '#64748b', marginTop: '2px' }}>
                            {s.download_count}x downloaded
                          </div>
                        )}
                      </td>
                      <td style={{ fontSize: '0.84rem' }}>{s.submitted_by_name || s.created_by_name || '—'}</td>
                      <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }} onClick={(e) => e.stopPropagation()}>
                        <div style={{ display: 'inline-flex', gap: '0.45rem', alignItems: 'center' }}>
                          <button
                            type="button"
                            className="btn-secondary"
                            onClick={() => navigate(`/container-sheets/${s.id}`)}
                            style={{ padding: '0.4rem 0.7rem', fontSize: '0.8rem' }}
                          >
                            Preview
                          </button>
                          <button
                            type="button"
                            onClick={(e) => handleDownloadExcel(e, s)}
                            disabled={downloadingId === s.id || s.photo_count === 0}
                            style={{
                              padding: '0.42rem 0.75rem',
                              borderRadius: '8px',
                              border: 'none',
                              background: s.photo_count === 0 ? '#e2e8f0' : '#15803d',
                              color: s.photo_count === 0 ? '#94a3b8' : '#ffffff',
                              fontWeight: 700,
                              fontSize: '0.8rem',
                              cursor: s.photo_count === 0 ? 'not-allowed' : 'pointer',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '4px',
                            }}
                            title="Download VCIF Excel (.xlsx)"
                          >
                            <Download size={14} />
                            {downloadingId === s.id ? 'Generating...' : 'Excel'}
                          </button>
                          {isAdmin && (
                            <button
                              type="button"
                              onClick={(e) => handleDeleteSheet(e, s)}
                              style={{
                                padding: '0.42rem 0.55rem', borderRadius: '8px', border: '1px solid #fecaca',
                                background: '#fef2f2', color: '#dc2626', cursor: 'pointer',
                              }}
                              title="Delete container sheet"
                            >
                              <Trash2 size={14} />
                            </button>
                          )}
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

      <div style={{ marginTop: '1.25rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem' }}>
        <span style={{ fontSize: '0.84rem', color: '#64748b', fontWeight: 500 }}>
          {totalCount > 0 ? `Showing ${startItem}–${endItem} of ${totalCount} (20 per page)` : 'Showing 0 records'}
        </span>
        <Pagination
          currentPage={page}
          totalPages={totalPages}
          onPageChange={setPage}
          showWhenSinglePage={true}
          containerStyle={{ marginTop: 0 }}
        />
      </div>

      {renderCreateModal()}
    </div>
  );
}
