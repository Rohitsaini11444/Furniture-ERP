import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  ClipboardCheck, FileCode, RefreshCw, Search, Building2,
  XCircle, AlertTriangle, PackageCheck, Clock, ExternalLink, Send, X, ArrowRight,
} from 'lucide-react';
import api from '../api/axios';
import SearchableSelect from '../components/SearchableSelect';
import { StoreTallyWorkspace } from '../components/StoreTallyExportModal';

const URGENCY_STYLES = {
  urgent: { label: 'URGENT', bg: '#fef2f2', color: '#dc2626', border: '#fecaca' },
  high:   { label: 'HIGH',   bg: '#fffbeb', color: '#d97706', border: '#fde68a' },
  normal: { label: 'NORMAL', bg: '#f1f5f9', color: '#475569', border: '#cbd5e1' },
};

const PR_STATUS_STYLES = {
  pending_tally:    { label: 'Pending Tally PO',   bg: '#fff7ed', color: '#c2410c', border: '#fed7aa' },
  po_issued:        { label: 'PO Issued (Tally)',  bg: '#eff6ff', color: '#1d4ed8', border: '#bfdbfe' },
  partial_received: { label: 'Partially Received', bg: '#fefce8', color: '#a16207', border: '#fef08a' },
  received:         { label: 'Fully Received',     bg: '#f0fdf4', color: '#15803d', border: '#bbf7d0' },
  rejected:         { label: 'Rejected',           bg: '#fef2f2', color: '#dc2626', border: '#fecaca' },
  cancelled:        { label: 'Cancelled',          bg: '#f8fafc', color: '#64748b', border: '#e2e8f0' },
};

const LINE_STATUS_STYLES = {
  pending:          { label: 'Pending PO',  bg: '#fff7ed', color: '#c2410c' },
  po_issued:        { label: 'PO Issued',   bg: '#eff6ff', color: '#1d4ed8' },
  partial_received: { label: 'Partial',     bg: '#fefce8', color: '#a16207' },
  received:         { label: 'Received',    bg: '#f0fdf4', color: '#15803d' },
  rejected:         { label: 'Rejected',    bg: '#fef2f2', color: '#dc2626' },
};

const inferCompanyFromPOClient = (poNo) => {
  if (!poNo) return '';
  const upper = String(poNo).trim().toUpperCase();
  if (/(?:^|[/\-_\s])PEPL(?:[/\-_\s\d]|$)/.test(upper)) return 'PEPL (Str)';
  if (/(?:^|[/\-_\s])PE(?:[/\-_\s\d]|$)/.test(upper)) return 'PE (Str)';
  return '';
};

const formatDateShort = (val) => {
  if (!val) return '—';
  try {
    return new Date(val).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
  } catch {
    return val;
  }
};

export default function TallyPortal() {
  const [searchParams, setSearchParams] = useSearchParams();
  const initialTabParam = searchParams.get('tab');
  const activeTab = ['requests', 'export', 'masters'].includes(initialTabParam) ? initialTabParam : 'requests';

  const setActiveTab = (tab) => {
    setSearchParams({ tab });
  };

  // Summary KPIs
  const [summary, setSummary] = useState({
    pending_tally: 0,
    po_issued: 0,
    partial_received: 0,
    received: 0,
    rejected: 0,
    open_po_lines: 0,
  });
  const [pendingXmlCount, setPendingXmlCount] = useState(0);

  // Requests queue state
  const [requests, setRequests] = useState([]);
  const [loadingReqs, setLoadingReqs] = useState(true);
  const [statusFilter, setStatusFilter] = useState('all');
  const [urgencyFilter, setUrgencyFilter] = useState('all');
  const [companyFilter, setCompanyFilter] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [suppliers, setSuppliers] = useState([]);
  const [bannerMsg, setBannerMsg] = useState(null);

  // Assign PO Modal state
  const [assignModalPR, setAssignModalPR] = useState(null);
  const [quickPO, setQuickPO] = useState({
    supplier: '',
    tally_po_no: '',
    tally_company: '',
    po_date: new Date().toISOString().split('T')[0],
    po_due_date: '',
  });
  const [rowAssignments, setRowAssignments] = useState([]);
  const [issuingPO, setIssuingPO] = useState(false);
  const [assignError, setAssignError] = useState('');

  // Reject Modal state
  const [rejectModalPR, setRejectModalPR] = useState(null);
  const [rejectReason, setRejectReason] = useState('');
  const [rejecting, setRejecting] = useState(false);

  const fetchSummaryAndBills = useCallback(() => {
    api.get('/store/purchase-requests/summary/')
      .then((res) => setSummary(res.data || {}))
      .catch((err) => console.error('Summary fetch error:', err));

    api.get('/store/tally/bills-preview/', { params: { company: 'all', status: 'pending' } })
      .then((res) => setPendingXmlCount(res.data?.summary?.pending_count || 0))
      .catch((err) => console.error('Bills count error:', err));
  }, []);

  const fetchSuppliers = useCallback(() => {
    api.get('/suppliers/?nopage=true')
      .then((res) => setSuppliers(res.data?.results || res.data || []))
      .catch((err) => console.error('Suppliers fetch error:', err));
  }, []);

  const fetchRequests = useCallback(() => {
    setLoadingReqs(true);
    const params = { nopage: 'true' };
    if (statusFilter !== 'all') params.status = statusFilter;
    if (urgencyFilter !== 'all') params.urgency = urgencyFilter;
    if (companyFilter !== 'all') params.tally_company = companyFilter;
    if (searchQuery.trim()) params.search = searchQuery.trim();

    api.get('/store/purchase-requests/', { params })
      .then((res) => setRequests(res.data?.results || res.data || []))
      .catch((err) => console.error('Purchase requests fetch error:', err))
      .finally(() => setLoadingReqs(false));
  }, [statusFilter, urgencyFilter, companyFilter, searchQuery]);

  useEffect(() => {
    fetchSummaryAndBills();
    fetchSuppliers();
  }, [fetchSummaryAndBills, fetchSuppliers]);

  useEffect(() => {
    const t = setTimeout(() => {
      fetchRequests();
    }, 180);
    return () => clearTimeout(t);
  }, [fetchRequests]);

  const openAssignModal = (pr) => {
    const today = new Date().toISOString().split('T')[0];
    setAssignError('');
    setQuickPO({
      supplier: '',
      tally_po_no: '',
      tally_company: '',
      po_date: today,
      po_due_date: '',
    });
    const rows = (pr.items || []).map((it) => ({
      id: it.id,
      item_name: it.item_name,
      item_code: it.item_code,
      unit: it.unit,
      requested_qty: it.requested_qty,
      received_qty: it.received_qty || 0,
      current_rate: it.item_current_rate || '',
      line_status: it.line_status,
      include: it.line_status !== 'received',
      supplier: it.supplier || '',
      tally_po_no: it.tally_po_no || '',
      tally_company: it.tally_company || '',
      approved_qty: it.approved_qty ?? it.requested_qty ?? '',
      expected_rate: it.expected_rate ?? it.item_current_rate ?? '',
      po_date: it.po_date || today,
      po_due_date: it.po_due_date || '',
    }));
    setRowAssignments(rows);
    setAssignModalPR(pr);
  };

  const applyQuickPOToAll = () => {
    const inferred = quickPO.tally_company || inferCompanyFromPOClient(quickPO.tally_po_no);
    setRowAssignments((prev) =>
      prev.map((row) => {
        if (!row.include || row.line_status === 'received') return row;
        return {
          ...row,
          supplier: quickPO.supplier || row.supplier,
          tally_po_no: quickPO.tally_po_no || row.tally_po_no,
          tally_company: inferred || row.tally_company,
          po_date: quickPO.po_date || row.po_date,
          po_due_date: quickPO.po_due_date || row.po_due_date,
        };
      })
    );
  };

  const handleRowChange = (idx, field, value) => {
    setRowAssignments((prev) =>
      prev.map((row, i) => {
        if (i !== idx) return row;
        const next = { ...row, [field]: value };
        if (field === 'tally_po_no') {
          const detected = inferCompanyFromPOClient(value);
          if (detected) next.tally_company = detected;
        }
        return next;
      })
    );
  };

  const handleConfirmAssignPO = async (e) => {
    e.preventDefault();
    if (!assignModalPR) return;
    setAssignError('');

    const included = rowAssignments.filter((r) => r.include && r.line_status !== 'received');
    if (included.length === 0) {
      setAssignError('Select at least one open item row to assign a Tally PO.');
      return;
    }

    for (const row of included) {
      if (!row.supplier) {
        setAssignError(`Please select a Supplier for "${row.item_name}".`);
        return;
      }
      if (!(row.tally_po_no || '').trim()) {
        setAssignError(`Please enter a Tally PO Number for "${row.item_name}" (e.g. MPO/26-27/PEPL-02082).`);
        return;
      }
      if (!Number(row.approved_qty) || Number(row.approved_qty) <= 0) {
        setAssignError(`Please enter a valid Approved Qty > 0 for "${row.item_name}".`);
        return;
      }
    }

    setIssuingPO(true);
    try {
      await api.post(`/store/purchase-requests/${assignModalPR.id}/issue-po/`, {
        items: included.map((r) => ({
          id: r.id,
          supplier: r.supplier,
          tally_po_no: r.tally_po_no.trim(),
          tally_company: r.tally_company || inferCompanyFromPOClient(r.tally_po_no) || null,
          approved_qty: r.approved_qty,
          expected_rate: r.expected_rate !== '' ? r.expected_rate : null,
          po_date: r.po_date || null,
          po_due_date: r.po_due_date || null,
        })),
      });
      const prNo = assignModalPR.request_no;
      setAssignModalPR(null);
      setBannerMsg({
        type: 'success',
        text: `Tally PO saved for PR #${prNo}. Store Manager has been notified to receive against Open PO.`,
      });
      fetchRequests();
      fetchSummaryAndBills();
    } catch (err) {
      const firstRowErr = err.response?.data?.row_errors?.[0]?.errors;
      const rowMsg = firstRowErr ? Object.values(firstRowErr).join(' ') : '';
      setAssignError(rowMsg || err.response?.data?.detail || 'Failed to save Tally PO assignment.');
    } finally {
      setIssuingPO(false);
    }
  };

  const handleConfirmReject = async (e) => {
    e.preventDefault();
    if (!rejectModalPR) return;
    setRejecting(true);
    try {
      await api.post(`/store/purchase-requests/${rejectModalPR.id}/reject/`, {
        reason: rejectReason.trim() || 'Rejected by Tally Operator',
      });
      const prNo = rejectModalPR.request_no;
      setRejectModalPR(null);
      setRejectReason('');
      setBannerMsg({ type: 'info', text: `Purchase Request #${prNo} was marked Rejected.` });
      fetchRequests();
      fetchSummaryAndBills();
    } catch (err) {
      alert(err.response?.data?.detail || 'Failed to reject purchase request.');
    } finally {
      setRejecting(false);
    }
  };

  const supplierOptions = suppliers.map((s) => ({
    ...s,
    display_label: s.tally_short_code ? `[${s.tally_short_code}] ${s.name}` : s.name,
  }));

  const quickDetectedCompany = quickPO.tally_company || inferCompanyFromPOClient(quickPO.tally_po_no);

  return (
    <div style={{ padding: '1.25rem 1.5rem 2.5rem', maxWidth: '1380px', margin: '0 auto' }}>
      {/* Page Header Banner */}
      <div
        style={{
          background: 'linear-gradient(135deg, #0f766e 0%, #115e59 55%, #134e4a 100%)',
          borderRadius: '18px',
          padding: '1.35rem 1.6rem',
          color: '#ffffff',
          marginBottom: '1.25rem',
          boxShadow: '0 10px 25px -8px rgba(15, 118, 110, 0.35)',
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: '1rem',
        }}
      >
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', marginBottom: '0.25rem' }}>
            <ClipboardCheck size={22} />
            <h1 style={{ margin: 0, fontSize: '1.35rem', fontWeight: 850, letterSpacing: '-0.02em' }}>
              Tally Operator Portal (Method A)
            </h1>
          </div>
          <p style={{ margin: 0, fontSize: '0.84rem', color: '#ccfbf1' }}>
            Review Store Purchase Requests, record TallyPrime PO numbers, and export Item-Invoice XML bills for PEPL (Str) &amp; PE (Str).
          </p>
        </div>

        {/* Navigation Tabs */}
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: '0.45rem',
            backgroundColor: 'rgba(255, 255, 255, 0.14)',
            padding: '0.35rem',
            borderRadius: '12px',
          }}
        >
          <button
            type="button"
            onClick={() => setActiveTab('requests')}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.45rem',
              padding: '0.52rem 0.95rem',
              borderRadius: '9px',
              border: 'none',
              backgroundColor: activeTab === 'requests' ? '#ffffff' : 'transparent',
              color: activeTab === 'requests' ? '#0f766e' : '#f0fdfa',
              fontWeight: 750,
              fontSize: '0.82rem',
              cursor: 'pointer',
            }}
          >
            <Clock size={15} />
            Purchase Requests
            {summary.pending_tally > 0 && (
              <span
                style={{
                  backgroundColor: activeTab === 'requests' ? '#ea580c' : '#fbbf24',
                  color: activeTab === 'requests' ? '#ffffff' : '#0f172a',
                  borderRadius: '999px',
                  padding: '1px 7px',
                  fontSize: '0.72rem',
                  fontWeight: 800,
                }}
              >
                {summary.pending_tally}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('export')}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.45rem',
              padding: '0.52rem 0.95rem',
              borderRadius: '9px',
              border: 'none',
              backgroundColor: activeTab === 'export' ? '#ffffff' : 'transparent',
              color: activeTab === 'export' ? '#0f766e' : '#f0fdfa',
              fontWeight: 750,
              fontSize: '0.82rem',
              cursor: 'pointer',
            }}
          >
            <FileCode size={15} />
            Material In XML Export
            {pendingXmlCount > 0 && (
              <span
                style={{
                  backgroundColor: activeTab === 'export' ? '#0284c7' : '#38bdf8',
                  color: '#0f172a',
                  borderRadius: '999px',
                  padding: '1px 7px',
                  fontSize: '0.72rem',
                  fontWeight: 800,
                }}
              >
                {pendingXmlCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('masters')}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.45rem',
              padding: '0.52rem 0.95rem',
              borderRadius: '9px',
              border: 'none',
              backgroundColor: activeTab === 'masters' ? '#ffffff' : 'transparent',
              color: activeTab === 'masters' ? '#0f766e' : '#f0fdfa',
              fontWeight: 750,
              fontSize: '0.82rem',
              cursor: 'pointer',
            }}
          >
            <Building2 size={15} />
            Tally Masters &amp; Short Codes
          </button>
        </div>
      </div>

      {bannerMsg && (
        <div
          style={{
            marginBottom: '1rem',
            padding: '0.75rem 1rem',
            borderRadius: '10px',
            backgroundColor: bannerMsg.type === 'success' ? '#f0fdf4' : '#eff6ff',
            border: `1px solid ${bannerMsg.type === 'success' ? '#bbf7d0' : '#bfdbfe'}`,
            color: bannerMsg.type === 'success' ? '#166534' : '#1e40af',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            fontSize: '0.84rem',
            fontWeight: 700,
          }}
        >
          <span>{bannerMsg.text}</span>
          <button
            type="button"
            onClick={() => setBannerMsg(null)}
            style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'inherit' }}
          >
            <X size={16} />
          </button>
        </div>
      )}

      {/* TAB 1: STORE PURCHASE REQUESTS & PO ASSIGNMENT */}
      {activeTab === 'requests' && (
        <>
          {/* Summary KPI Strip */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))',
              gap: '0.75rem',
              marginBottom: '1rem',
            }}
          >
            {[
              { key: 'pending_tally',    label: 'Pending PO Entry',    val: summary.pending_tally || 0,    color: '#c2410c', bg: '#fff7ed', border: '#fed7aa' },
              { key: 'po_issued',        label: 'PO Issued (Open)',    val: summary.po_issued || 0,        color: '#1d4ed8', bg: '#eff6ff', border: '#bfdbfe' },
              { key: 'partial_received', label: 'Partially Received',  val: summary.partial_received || 0, color: '#a16207', bg: '#fefce8', border: '#fef08a' },
              { key: 'received',         label: 'Fully Received',      val: summary.received || 0,         color: '#15803d', bg: '#f0fdf4', border: '#bbf7d0' },
              { key: 'all',              label: 'Open PO Lines',       val: summary.open_po_lines || 0,    color: '#0f766e', bg: '#f0fdfa', border: '#99f6e4' },
            ].map((kpi) => {
              const active = statusFilter === kpi.key;
              return (
                <button
                  key={kpi.key}
                  type="button"
                  onClick={() => setStatusFilter(kpi.key)}
                  style={{
                    textAlign: 'left',
                    padding: '0.85rem 1rem',
                    borderRadius: '12px',
                    border: active ? `2px solid ${kpi.color}` : `1px solid ${kpi.border}`,
                    backgroundColor: kpi.bg,
                    cursor: 'pointer',
                  }}
                >
                  <div style={{ fontSize: '0.74rem', fontWeight: 700, color: kpi.color, textTransform: 'uppercase' }}>
                    {kpi.label}
                  </div>
                  <div style={{ fontSize: '1.5rem', fontWeight: 850, color: '#0f172a', marginTop: '0.15rem' }}>
                    {kpi.val}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Filters */}
          <div
            style={{
              backgroundColor: '#ffffff',
              borderRadius: '14px',
              border: '1px solid #e2e8f0',
              padding: '0.85rem 1rem',
              marginBottom: '1rem',
              display: 'flex',
              flexWrap: 'wrap',
              gap: '0.65rem',
              alignItems: 'center',
            }}
          >
            <div style={{ position: 'relative', flex: '1 1 240px' }}>
              <Search
                size={15}
                color="#94a3b8"
                style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)' }}
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search SPR #, Tally PO #, item, or supplier..."
                style={{
                  width: '100%',
                  padding: '0.46rem 0.65rem 0.46rem 2rem',
                  borderRadius: '8px',
                  border: '1px solid #cbd5e1',
                  fontSize: '0.83rem',
                  boxSizing: 'border-box',
                }}
              />
            </div>

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              style={{ padding: '0.46rem 0.65rem', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '0.82rem', fontWeight: 600 }}
            >
              <option value="all">All Statuses</option>
              <option value="active">Active (Pending + Open POs)</option>
              <option value="pending_tally">Pending Tally PO</option>
              <option value="po_issued">PO Issued</option>
              <option value="partial_received">Partially Received</option>
              <option value="received">Fully Received</option>
              <option value="rejected">Rejected</option>
            </select>

            <select
              value={urgencyFilter}
              onChange={(e) => setUrgencyFilter(e.target.value)}
              style={{ padding: '0.46rem 0.65rem', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '0.82rem', fontWeight: 600 }}
            >
              <option value="all">All Urgencies</option>
              <option value="urgent">Urgent Only</option>
              <option value="high">High Priority</option>
              <option value="normal">Normal</option>
            </select>

            <select
              value={companyFilter}
              onChange={(e) => setCompanyFilter(e.target.value)}
              style={{ padding: '0.46rem 0.65rem', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '0.82rem', fontWeight: 600 }}
            >
              <option value="all">All Tally Companies</option>
              <option value="PEPL (Str)">PEPL (Str)</option>
              <option value="PE (Str)">PE (Str)</option>
            </select>

            <button
              type="button"
              onClick={() => {
                fetchRequests();
                fetchSummaryAndBills();
              }}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '0.35rem',
                padding: '0.46rem 0.85rem',
                borderRadius: '8px',
                border: '1px solid #cbd5e1',
                backgroundColor: '#f8fafc',
                fontWeight: 700,
                fontSize: '0.8rem',
                cursor: 'pointer',
              }}
            >
              <RefreshCw size={14} /> Refresh
            </button>
          </div>

          {/* Requests List */}
          {loadingReqs ? (
            <div style={{ padding: '2.5rem', textAlign: 'center', color: '#64748b', backgroundColor: '#ffffff', borderRadius: '14px', border: '1px solid #e2e8f0' }}>
              Loading Store Purchase Requests...
            </div>
          ) : requests.length === 0 ? (
            <div style={{ padding: '2.75rem', textAlign: 'center', color: '#64748b', backgroundColor: '#ffffff', borderRadius: '14px', border: '1px solid #e2e8f0' }}>
              <PackageCheck size={36} color="#94a3b8" style={{ marginBottom: '0.5rem' }} />
              <div style={{ fontWeight: 700, color: '#334155' }}>No Store Purchase Requests match the current filter.</div>
              <div style={{ fontSize: '0.82rem', marginTop: '0.25rem' }}>
                When the Store Manager submits an indent, it appears here for Tally PO entry.
              </div>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
              {requests.map((pr) => {
                const st = PR_STATUS_STYLES[pr.status] || PR_STATUS_STYLES.pending_tally;
                const urg = URGENCY_STYLES[pr.urgency] || URGENCY_STYLES.normal;
                const hasAnyReceipt = (pr.items || []).some((it) => Number(it.received_qty || 0) > 0);
                const canAssignPO = pr.status !== 'cancelled' && pr.status !== 'received';
                const canReject = !hasAnyReceipt && !['rejected', 'cancelled', 'received'].includes(pr.status);

                return (
                  <div
                    key={pr.id}
                    style={{
                      backgroundColor: '#ffffff',
                      borderRadius: '14px',
                      border: pr.status === 'pending_tally' ? '1.5px solid #fdba74' : '1px solid #e2e8f0',
                      boxShadow: '0 2px 10px rgba(15, 23, 42, 0.04)',
                      overflow: 'hidden',
                    }}
                  >
                    {/* Card Header */}
                    <div
                      style={{
                        padding: '0.85rem 1.15rem',
                        backgroundColor: '#f8fafc',
                        borderBottom: '1px solid #e2e8f0',
                        display: 'flex',
                        flexWrap: 'wrap',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: '0.75rem',
                      }}
                    >
                      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '0.55rem' }}>
                        <span style={{ fontFamily: 'monospace', fontWeight: 850, fontSize: '0.95rem', color: '#0f172a' }}>
                          {pr.request_no}
                        </span>
                        <span
                          style={{
                            padding: '2px 9px',
                            borderRadius: '999px',
                            fontSize: '0.72rem',
                            fontWeight: 800,
                            backgroundColor: st.bg,
                            color: st.color,
                            border: `1px solid ${st.border}`,
                          }}
                        >
                          {st.label}
                        </span>
                        <span
                          style={{
                            padding: '2px 8px',
                            borderRadius: '999px',
                            fontSize: '0.7rem',
                            fontWeight: 800,
                            backgroundColor: urg.bg,
                            color: urg.color,
                            border: `1px solid ${urg.border}`,
                          }}
                        >
                          {urg.label}
                        </span>
                        {pr.production_unit_name && (
                          <span style={{ fontSize: '0.76rem', fontWeight: 700, color: '#475569' }}>
                            • {pr.production_unit_name}
                            {pr.unit_tally_godown ? ` (${pr.unit_tally_godown})` : ''}
                          </span>
                        )}
                        <span style={{ fontSize: '0.75rem', color: '#64748b' }}>
                          by <strong>{pr.requested_by_name}</strong> on {formatDateShort(pr.created_at)}
                        </span>
                      </div>

                      <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                        {canAssignPO && (
                          <button
                            type="button"
                            onClick={() => openAssignModal(pr)}
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '0.35rem',
                              padding: '0.44rem 0.9rem',
                              borderRadius: '8px',
                              border: 'none',
                              backgroundColor: pr.status === 'pending_tally' ? '#0f766e' : '#1d4ed8',
                              color: '#ffffff',
                              fontSize: '0.8rem',
                              fontWeight: 750,
                              cursor: 'pointer',
                            }}
                          >
                            <ClipboardCheck size={14} />
                            {pr.status === 'pending_tally' ? 'Assign Tally PO' : 'Update / Split PO'}
                          </button>
                        )}
                        {canReject && (
                          <button
                            type="button"
                            onClick={() => {
                              setRejectModalPR(pr);
                              setRejectReason('');
                            }}
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '0.3rem',
                              padding: '0.44rem 0.75rem',
                              borderRadius: '8px',
                              border: '1px solid #fecaca',
                              backgroundColor: '#fef2f2',
                              color: '#dc2626',
                              fontSize: '0.78rem',
                              fontWeight: 700,
                              cursor: 'pointer',
                            }}
                          >
                            <XCircle size={14} /> Reject
                          </button>
                        )}
                      </div>
                    </div>

                    {(pr.remarks || pr.rejection_reason) && (
                      <div style={{ padding: '0.5rem 1.15rem', backgroundColor: '#ffffff', borderBottom: '1px solid #f1f5f9', fontSize: '0.79rem', color: '#475569' }}>
                        {pr.remarks && (
                          <span>
                            <strong>Store Note:</strong> {pr.remarks}
                          </span>
                        )}
                        {pr.rejection_reason && (
                          <span style={{ color: '#dc2626', marginLeft: pr.remarks ? '1rem' : 0 }}>
                            <strong>Rejection Reason:</strong> {pr.rejection_reason}
                          </span>
                        )}
                      </div>
                    )}

                    {/* Line Items Table */}
                    <div style={{ overflowX: 'auto' }}>
                      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.8rem' }}>
                        <thead>
                          <tr style={{ backgroundColor: '#ffffff', color: '#64748b', textAlign: 'left', borderBottom: '1px solid #e2e8f0' }}>
                            <th style={{ padding: '0.55rem 0.9rem' }}>Store Item</th>
                            <th style={{ padding: '0.55rem 0.75rem' }}>Req Qty</th>
                            <th style={{ padding: '0.55rem 0.75rem' }}>Assigned Supplier</th>
                            <th style={{ padding: '0.55rem 0.75rem' }}>Tally PO No. &amp; Co.</th>
                            <th style={{ padding: '0.55rem 0.75rem' }}>Approved / Rate</th>
                            <th style={{ padding: '0.55rem 0.75rem' }}>Receipt Progress</th>
                            <th style={{ padding: '0.55rem 0.9rem' }}>Line Status</th>
                          </tr>
                        </thead>
                        <tbody>
                          {(pr.items || []).map((it) => {
                            const ls = LINE_STATUS_STYLES[it.line_status] || LINE_STATUS_STYLES.pending;
                            const target = Number(it.target_qty || it.requested_qty || 0);
                            const rec = Number(it.received_qty || 0);
                            const pct = target > 0 ? Math.min(100, Math.round((rec / target) * 100)) : 0;
                            return (
                              <tr key={it.id} style={{ borderTop: '1px solid #f1f5f9' }}>
                                <td style={{ padding: '0.6rem 0.9rem' }}>
                                  <div style={{ fontWeight: 700, color: '#0f172a' }}>{it.item_name}</div>
                                  <div style={{ fontSize: '0.73rem', color: '#64748b' }}>
                                    {it.item_code}
                                    {it.remark ? ` • ${it.remark}` : ''}
                                  </div>
                                </td>
                                <td style={{ padding: '0.6rem 0.75rem', fontWeight: 700 }}>
                                  {it.requested_qty} {it.unit}
                                </td>
                                <td style={{ padding: '0.6rem 0.75rem' }}>
                                  {it.supplier_name ? (
                                    <div>
                                      <span style={{ fontWeight: 700, color: '#0f172a' }}>{it.supplier_name}</span>
                                      {it.supplier_short_code ? (
                                        <span
                                          style={{
                                            marginLeft: '6px',
                                            fontSize: '0.7rem',
                                            fontWeight: 800,
                                            padding: '1px 6px',
                                            borderRadius: '5px',
                                            backgroundColor: '#dcfce7',
                                            color: '#166534',
                                          }}
                                        >
                                          {it.supplier_short_code}
                                        </span>
                                      ) : (
                                        <span
                                          style={{
                                            marginLeft: '6px',
                                            fontSize: '0.68rem',
                                            fontWeight: 700,
                                            padding: '1px 5px',
                                            borderRadius: '5px',
                                            backgroundColor: '#fef3c7',
                                            color: '#92400e',
                                          }}
                                        >
                                          No Short Code
                                        </span>
                                      )}
                                    </div>
                                  ) : (
                                    <span style={{ color: '#94a3b8' }}>Not assigned</span>
                                  )}
                                </td>
                                <td style={{ padding: '0.6rem 0.75rem' }}>
                                  {it.tally_po_no ? (
                                    <div>
                                      <div style={{ fontFamily: 'monospace', fontWeight: 800, color: '#1e293b' }}>
                                        {it.tally_po_no}
                                      </div>
                                      <div style={{ display: 'flex', gap: '0.4rem', alignItems: 'center', marginTop: '2px' }}>
                                        {it.tally_company && (
                                          <span
                                            style={{
                                              fontSize: '0.68rem',
                                              fontWeight: 800,
                                              padding: '1px 6px',
                                              borderRadius: '5px',
                                              backgroundColor: it.tally_company === 'PEPL (Str)' ? '#e0e7ff' : '#fef3c7',
                                              color: it.tally_company === 'PEPL (Str)' ? '#3730a3' : '#92400e',
                                            }}
                                          >
                                            {it.tally_company}
                                          </span>
                                        )}
                                        {it.po_due_date && (
                                          <span style={{ fontSize: '0.7rem', color: '#64748b' }}>
                                            Due: {formatDateShort(it.po_due_date)}
                                          </span>
                                        )}
                                      </div>
                                    </div>
                                  ) : (
                                    <span style={{ color: '#94a3b8' }}>Awaiting PO</span>
                                  )}
                                </td>
                                <td style={{ padding: '0.6rem 0.75rem' }}>
                                  <div>
                                    <strong>{it.approved_qty ?? it.requested_qty}</strong> {it.unit}
                                  </div>
                                  {it.expected_rate !== null && it.expected_rate !== undefined && (
                                    <div style={{ fontSize: '0.72rem', color: '#64748b' }}>₹ {it.expected_rate} / {it.unit}</div>
                                  )}
                                </td>
                                <td style={{ padding: '0.6rem 0.75rem', minWidth: '140px' }}>
                                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.72rem', fontWeight: 700 }}>
                                    <span>{rec} / {target} {it.unit}</span>
                                    <span>{pct}%</span>
                                  </div>
                                  <div style={{ height: '6px', borderRadius: '999px', backgroundColor: '#e2e8f0', overflow: 'hidden', marginTop: '4px' }}>
                                    <div
                                      style={{
                                        width: `${pct}%`,
                                        height: '100%',
                                        backgroundColor: pct >= 100 ? '#16a34a' : '#0284c7',
                                      }}
                                    />
                                  </div>
                                </td>
                                <td style={{ padding: '0.6rem 0.9rem' }}>
                                  <span
                                    style={{
                                      padding: '2px 8px',
                                      borderRadius: '999px',
                                      fontSize: '0.71rem',
                                      fontWeight: 800,
                                      backgroundColor: ls.bg,
                                      color: ls.color,
                                    }}
                                  >
                                    {ls.label}
                                  </span>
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
        </>
      )}

      {/* TAB 2: MATERIAL IN XML EXPORT */}
      {activeTab === 'export' && (
        <StoreTallyWorkspace
          embedded={true}
          initialTab="export"
          isOpen={true}
          onSynced={() => {
            fetchSummaryAndBills();
            fetchRequests();
          }}
        />
      )}

      {/* TAB 3: TALLY MASTERS & SHORT CODES */}
      {activeTab === 'masters' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
          <div
            style={{
              backgroundColor: '#ffffff',
              borderRadius: '14px',
              border: '1px solid #e2e8f0',
              padding: '0.9rem 1.2rem',
              display: 'flex',
              flexWrap: 'wrap',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: '0.75rem',
            }}
          >
            <div>
              <div style={{ fontWeight: 800, fontSize: '0.92rem', color: '#0f172a' }}>
                Supplier Short Codes (VP-001, MS-001) &amp; Ledger Names
              </div>
              <div style={{ fontSize: '0.78rem', color: '#64748b' }}>
                You can bulk-import Tally Master XML/Excel below or manage Supplier profiles directly.
              </div>
            </div>
            <Link
              to="/suppliers"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '0.4rem',
                padding: '0.48rem 0.9rem',
                borderRadius: '9px',
                backgroundColor: '#0f766e',
                color: '#ffffff',
                textDecoration: 'none',
                fontWeight: 700,
                fontSize: '0.8rem',
              }}
            >
              Open Suppliers Master <ExternalLink size={14} />
            </Link>
          </div>
          <StoreTallyWorkspace
            embedded={true}
            initialTab="masters"
            isOpen={true}
            onSynced={() => {
              fetchSuppliers();
              fetchSummaryAndBills();
            }}
          />
        </div>
      )}

      {/* ASSIGN / UPDATE TALLY PO MODAL */}
      {assignModalPR && (
        <div
          className="modal-overlay"
          onClick={() => setAssignModalPR(null)}
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(15, 23, 42, 0.65)',
            backdropFilter: 'blur(4px)',
            zIndex: 1200,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '1rem',
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              width: '96vw',
              maxWidth: '1120px',
              maxHeight: '92vh',
              backgroundColor: '#ffffff',
              borderRadius: '16px',
              boxShadow: '0 25px 50px -12px rgba(15, 23, 42, 0.35)',
              display: 'flex',
              flexDirection: 'column',
              overflow: 'hidden',
            }}
          >
            {/* Header */}
            <div
              style={{
                padding: '1.05rem 1.35rem',
                backgroundColor: '#f0fdfa',
                borderBottom: '1px solid #99f6e4',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
              }}
            >
              <div>
                <h3 style={{ margin: 0, fontSize: '1.06rem', fontWeight: 800, color: '#134e4a' }}>
                  Assign Tally PO to Request #{assignModalPR.request_no}
                </h3>
                <p style={{ margin: '2px 0 0', fontSize: '0.78rem', color: '#0f766e' }}>
                  Enter the PO generated in TallyPrime (e.g. MPO/26-27/PEPL-02082 or MPO/26-27/PE-01859).
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAssignModalPR(null)}
                style={{
                  backgroundColor: '#ffffff',
                  border: '1px solid #99f6e4',
                  borderRadius: '8px',
                  padding: '0.4rem',
                  cursor: 'pointer',
                  color: '#115e59',
                }}
              >
                <X size={18} />
              </button>
            </div>

            <form id="assign-po-form" onSubmit={handleConfirmAssignPO} style={{ display: 'flex', flexDirection: 'column', flex: 1, overflow: 'hidden' }}>
              <div style={{ padding: '1.15rem 1.35rem', overflowY: 'auto', flex: 1 }}>
                {assignError && (
                  <div
                    style={{
                      marginBottom: '0.9rem',
                      padding: '0.68rem 0.9rem',
                      borderRadius: '9px',
                      backgroundColor: '#fef2f2',
                      border: '1px solid #fecaca',
                      color: '#991b1b',
                      fontSize: '0.82rem',
                      fontWeight: 700,
                      display: 'flex',
                      alignItems: 'center',
                      gap: '0.45rem',
                    }}
                  >
                    <AlertTriangle size={16} />
                    <span>{assignError}</span>
                  </div>
                )}

                {/* Quick Fill All Rows Card */}
                <div
                  style={{
                    padding: '0.9rem 1rem',
                    borderRadius: '12px',
                    border: '1px solid #99f6e4',
                    backgroundColor: '#f0fdfa',
                    marginBottom: '1rem',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.65rem', flexWrap: 'wrap', gap: '0.5rem' }}>
                    <span style={{ fontSize: '0.8rem', fontWeight: 800, color: '#134e4a' }}>
                      Quick Fill: Apply Single Supplier &amp; Tally PO to All Eligible Rows
                    </span>
                    <button
                      type="button"
                      onClick={applyQuickPOToAll}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '0.35rem',
                        padding: '0.38rem 0.85rem',
                        borderRadius: '8px',
                        border: 'none',
                        backgroundColor: '#0f766e',
                        color: '#ffffff',
                        fontSize: '0.78rem',
                        fontWeight: 750,
                        cursor: 'pointer',
                      }}
                    >
                      Apply to All Rows <ArrowRight size={14} />
                    </button>
                  </div>

                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'minmax(210px, 1.4fr) minmax(190px, 1.2fr) minmax(140px, 0.9fr) 140px 140px',
                      gap: '0.6rem',
                      alignItems: 'start',
                    }}
                  >
                    <div>
                      <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 700, color: '#115e59', marginBottom: '0.2rem' }}>
                        Supplier
                      </label>
                      <SearchableSelect
                        options={supplierOptions}
                        value={quickPO.supplier}
                        onChange={(val) => setQuickPO((p) => ({ ...p, supplier: val }))}
                        placeholder="Select Supplier..."
                        searchPlaceholder="Search supplier or short code..."
                        idKey="id"
                        titleKey="display_label"
                        pageSize={15}
                      />
                    </div>

                    <div>
                      <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 700, color: '#115e59', marginBottom: '0.2rem' }}>
                        Tally PO Number
                      </label>
                      <input
                        type="text"
                        value={quickPO.tally_po_no}
                        onChange={(e) => setQuickPO((p) => ({ ...p, tally_po_no: e.target.value }))}
                        placeholder="MPO/26-27/PEPL-02082"
                        style={{
                          width: '100%',
                          padding: '0.45rem 0.6rem',
                          borderRadius: '8px',
                          border: '1px solid #99f6e4',
                          fontSize: '0.82rem',
                          boxSizing: 'border-box',
                          backgroundColor: '#ffffff',
                        }}
                      />
                      {quickDetectedCompany && (
                        <div style={{ fontSize: '0.69rem', fontWeight: 700, color: '#0f766e', marginTop: '2px' }}>
                          Auto-detected: {quickDetectedCompany}
                        </div>
                      )}
                    </div>

                    <div>
                      <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 700, color: '#115e59', marginBottom: '0.2rem' }}>
                        Tally Company
                      </label>
                      <select
                        value={quickPO.tally_company}
                        onChange={(e) => setQuickPO((p) => ({ ...p, tally_company: e.target.value }))}
                        style={{
                          width: '100%',
                          padding: '0.46rem 0.55rem',
                          borderRadius: '8px',
                          border: '1px solid #99f6e4',
                          fontSize: '0.8rem',
                          backgroundColor: '#ffffff',
                        }}
                      >
                        <option value="">Auto from PO #</option>
                        <option value="PEPL (Str)">PEPL (Str)</option>
                        <option value="PE (Str)">PE (Str)</option>
                      </select>
                    </div>

                    <div>
                      <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 700, color: '#115e59', marginBottom: '0.2rem' }}>
                        PO Date
                      </label>
                      <input
                        type="date"
                        value={quickPO.po_date}
                        onChange={(e) => setQuickPO((p) => ({ ...p, po_date: e.target.value }))}
                        style={{ width: '100%', padding: '0.44rem 0.5rem', borderRadius: '8px', border: '1px solid #99f6e4', fontSize: '0.8rem', boxSizing: 'border-box' }}
                      />
                    </div>

                    <div>
                      <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 700, color: '#115e59', marginBottom: '0.2rem' }}>
                        PO Due Date
                      </label>
                      <input
                        type="date"
                        value={quickPO.po_due_date}
                        onChange={(e) => setQuickPO((p) => ({ ...p, po_due_date: e.target.value }))}
                        style={{ width: '100%', padding: '0.44rem 0.5rem', borderRadius: '8px', border: '1px solid #99f6e4', fontSize: '0.8rem', boxSizing: 'border-box' }}
                      />
                    </div>
                  </div>
                </div>

                {/* Per-Item Table */}
                <div style={{ border: '1px solid #e2e8f0', borderRadius: '12px', overflowX: 'auto' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.78rem' }}>
                    <thead>
                      <tr style={{ backgroundColor: '#f8fafc', textAlign: 'left', color: '#475569' }}>
                        <th style={{ padding: '0.55rem 0.65rem', width: '36px' }}>Use</th>
                        <th style={{ padding: '0.55rem 0.65rem', minWidth: '170px' }}>Item (Requested)</th>
                        <th style={{ padding: '0.55rem 0.65rem', minWidth: '190px' }}>Supplier *</th>
                        <th style={{ padding: '0.55rem 0.65rem', minWidth: '165px' }}>Tally PO No. *</th>
                        <th style={{ padding: '0.55rem 0.65rem', minWidth: '115px' }}>Company</th>
                        <th style={{ padding: '0.55rem 0.65rem', width: '95px' }}>PO Qty *</th>
                        <th style={{ padding: '0.55rem 0.65rem', width: '90px' }}>Rate (₹)</th>
                        <th style={{ padding: '0.55rem 0.65rem', width: '130px' }}>Due Date</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rowAssignments.map((row, idx) => {
                        const isLocked = row.line_status === 'received';
                        return (
                          <tr key={row.id} style={{ borderTop: '1px solid #e2e8f0', opacity: isLocked ? 0.6 : 1 }}>
                            <td style={{ padding: '0.55rem 0.65rem', textAlign: 'center' }}>
                              <input
                                type="checkbox"
                                checked={row.include && !isLocked}
                                disabled={isLocked}
                                onChange={(e) => handleRowChange(idx, 'include', e.target.checked)}
                              />
                            </td>
                            <td style={{ padding: '0.55rem 0.65rem' }}>
                              <div style={{ fontWeight: 700, color: '#0f172a' }}>{row.item_name}</div>
                              <div style={{ fontSize: '0.7rem', color: '#64748b' }}>
                                Req: {row.requested_qty} {row.unit}
                                {Number(row.received_qty) > 0 ? ` • Rec: ${row.received_qty}` : ''}
                              </div>
                            </td>
                            <td style={{ padding: '0.55rem 0.65rem' }}>
                              <SearchableSelect
                                options={supplierOptions}
                                value={row.supplier}
                                onChange={(val) => handleRowChange(idx, 'supplier', val)}
                                placeholder="Select Supplier..."
                                searchPlaceholder="Search supplier..."
                                idKey="id"
                                titleKey="display_label"
                                pageSize={15}
                                disabled={isLocked || !row.include}
                              />
                            </td>
                            <td style={{ padding: '0.55rem 0.65rem' }}>
                              <input
                                type="text"
                                disabled={isLocked || !row.include}
                                value={row.tally_po_no}
                                onChange={(e) => handleRowChange(idx, 'tally_po_no', e.target.value)}
                                placeholder="MPO/26-27/PEPL-..."
                                style={{
                                  width: '100%',
                                  padding: '0.4rem 0.5rem',
                                  borderRadius: '6px',
                                  border: '1px solid #cbd5e1',
                                  fontFamily: 'monospace',
                                  fontSize: '0.78rem',
                                  boxSizing: 'border-box',
                                }}
                              />
                            </td>
                            <td style={{ padding: '0.55rem 0.65rem' }}>
                              <select
                                disabled={isLocked || !row.include}
                                value={row.tally_company}
                                onChange={(e) => handleRowChange(idx, 'tally_company', e.target.value)}
                                style={{
                                  width: '100%',
                                  padding: '0.4rem 0.45rem',
                                  borderRadius: '6px',
                                  border: '1px solid #cbd5e1',
                                  fontSize: '0.76rem',
                                }}
                              >
                                <option value="">Auto</option>
                                <option value="PEPL (Str)">PEPL (Str)</option>
                                <option value="PE (Str)">PE (Str)</option>
                              </select>
                            </td>
                            <td style={{ padding: '0.55rem 0.65rem' }}>
                              <input
                                type="number"
                                step="0.001"
                                min="0.001"
                                disabled={isLocked || !row.include}
                                value={row.approved_qty}
                                onChange={(e) => handleRowChange(idx, 'approved_qty', e.target.value)}
                                style={{
                                  width: '100%',
                                  padding: '0.4rem 0.45rem',
                                  borderRadius: '6px',
                                  border: '1px solid #cbd5e1',
                                  fontWeight: 700,
                                  boxSizing: 'border-box',
                                }}
                              />
                            </td>
                            <td style={{ padding: '0.55rem 0.65rem' }}>
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                disabled={isLocked || !row.include}
                                value={row.expected_rate}
                                onChange={(e) => handleRowChange(idx, 'expected_rate', e.target.value)}
                                placeholder="0.00"
                                style={{
                                  width: '100%',
                                  padding: '0.4rem 0.45rem',
                                  borderRadius: '6px',
                                  border: '1px solid #cbd5e1',
                                  boxSizing: 'border-box',
                                }}
                              />
                            </td>
                            <td style={{ padding: '0.55rem 0.65rem' }}>
                              <input
                                type="date"
                                disabled={isLocked || !row.include}
                                value={row.po_due_date}
                                onChange={(e) => handleRowChange(idx, 'po_due_date', e.target.value)}
                                style={{
                                  width: '100%',
                                  padding: '0.38rem 0.4rem',
                                  borderRadius: '6px',
                                  border: '1px solid #cbd5e1',
                                  fontSize: '0.75rem',
                                  boxSizing: 'border-box',
                                }}
                              />
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              <div
                style={{
                  padding: '0.9rem 1.35rem',
                  backgroundColor: '#f8fafc',
                  borderTop: '1px solid #e2e8f0',
                  display: 'flex',
                  justifyContent: 'flex-end',
                  gap: '0.65rem',
                }}
              >
                <button
                  type="button"
                  onClick={() => setAssignModalPR(null)}
                  disabled={issuingPO}
                  style={{
                    padding: '0.5rem 1rem',
                    borderRadius: '9px',
                    border: '1px solid #cbd5e1',
                    backgroundColor: '#ffffff',
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={issuingPO}
                  style={{
                    padding: '0.5rem 1.25rem',
                    borderRadius: '9px',
                    border: 'none',
                    backgroundColor: '#0f766e',
                    color: '#ffffff',
                    fontWeight: 750,
                    cursor: issuingPO ? 'not-allowed' : 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '0.4rem',
                  }}
                >
                  <Send size={15} /> {issuingPO ? 'Saving PO...' : 'Confirm & Issue Tally PO'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* REJECT REQUEST MODAL */}
      {rejectModalPR && (
        <div
          className="modal-overlay"
          onClick={() => setRejectModalPR(null)}
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(15, 23, 42, 0.6)',
            zIndex: 1250,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '1rem',
          }}
        >
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleConfirmReject}
            style={{
              width: '100%',
              maxWidth: '460px',
              backgroundColor: '#ffffff',
              borderRadius: '14px',
              padding: '1.25rem',
              boxShadow: '0 20px 40px rgba(15, 23, 42, 0.3)',
            }}
          >
            <h3 style={{ margin: '0 0 0.4rem', fontSize: '1.05rem', fontWeight: 800, color: '#991b1b' }}>
              Reject Purchase Request #{rejectModalPR.request_no}
            </h3>
            <p style={{ margin: '0 0 0.85rem', fontSize: '0.82rem', color: '#475569' }}>
              Let the Store Manager know why this request cannot proceed.
            </p>
            <textarea
              rows={3}
              required
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="e.g. Duplicate indent, or alternate material already in transit"
              style={{
                width: '100%',
                padding: '0.6rem 0.75rem',
                borderRadius: '8px',
                border: '1px solid #cbd5e1',
                fontSize: '0.84rem',
                boxSizing: 'border-box',
                marginBottom: '1rem',
              }}
            />
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.6rem' }}>
              <button
                type="button"
                onClick={() => setRejectModalPR(null)}
                style={{ padding: '0.48rem 0.9rem', borderRadius: '8px', border: '1px solid #cbd5e1', backgroundColor: '#ffffff', cursor: 'pointer' }}
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={rejecting}
                style={{
                  padding: '0.48rem 1.05rem',
                  borderRadius: '8px',
                  border: 'none',
                  backgroundColor: '#dc2626',
                  color: '#ffffff',
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                {rejecting ? 'Rejecting...' : 'Confirm Reject'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
