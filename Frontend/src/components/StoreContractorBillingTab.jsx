import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  FileText, Calendar, Building2, Users, Download, FileSpreadsheet,
  Printer, RefreshCw, Search, LayoutGrid, Table as TableIcon,
  AlertTriangle, ArrowLeft, Layers, ListChecks, CheckSquare, Square
} from 'lucide-react';
import api from '../api/axios';
import SearchableSelect from './SearchableSelect';
import { TableSkeleton, CardSkeleton } from './TableSkeleton';

const formatCurrency = (val) =>
  `₹${Number(val || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const formatMatrixNumber = (val) => {
  const num = Number(val || 0);
  if (Math.abs(num - Math.round(num)) < 1e-6) {
    return Math.round(num).toLocaleString('en-IN');
  }
  return num.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
};

const formatQty = (val) => {
  const num = Number(val || 0);
  if (num === 0) return '';
  if (Math.abs(num - Math.round(num)) < 1e-6) return String(Math.round(num));
  return Number(num.toFixed(3)).toString();
};

const formatDateDisplay = (isoStr) => {
  if (!isoStr) return '—';
  const parts = String(isoStr).split('-');
  if (parts.length === 3) {
    return `${parts[2]}/${parts[1]}/${parts[0]}`;
  }
  return isoStr;
};

const triggerBlobDownload = async (endpoint, params, fallbackFilename) => {
  const res = await api.get(endpoint, { params, responseType: 'blob' });
  const disp = res.headers?.['content-disposition'] || '';
  const match = disp.match(/filename="?([^"]+)"?/i);
  const filename = match ? match[1] : fallbackFilename;
  const blobUrl = window.URL.createObjectURL(new Blob([res.data]));
  const link = document.createElement('a');
  link.href = blobUrl;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.URL.revokeObjectURL(blobUrl);
};

export default function StoreContractorBillingTab({
  productionUnits = [],
  onOpenStatementModal,
}) {
  const [selectedMonth, setSelectedMonth] = useState('');
  const [monthInitialized, setMonthInitialized] = useState(false);
  const [selectedContractorId, setSelectedContractorId] = useState('');
  const [selectedUnitId, setSelectedUnitId] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [allViewMode, setAllViewMode] = useState('matrix'); // 'matrix' | 'directory'
  const [includeNonChargeableInMatrix, setIncludeNonChargeableInMatrix] = useState(false);
  const [matrixSelectedIds, setMatrixSelectedIds] = useState(null); // null = all active contractors

  const [overviewData, setOverviewData] = useState(null);
  const [contractorBillData, setContractorBillData] = useState(null);
  const [matrixData, setMatrixData] = useState(null);

  const [loadingOverview, setLoadingOverview] = useState(true);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [downloadingKey, setDownloadingKey] = useState('');
  const [errorMsg, setErrorMsg] = useState(null);

  // Load overview (available months + contractors list + monthly stats)
  const fetchOverview = useCallback(async (monthOverride) => {
    setLoadingOverview(true);
    setErrorMsg(null);
    try {
      const mParam = monthOverride !== undefined ? monthOverride : selectedMonth;
      const res = await api.get('/store/billing-overview/', {
        params: {
          month: mParam || undefined,
          production_unit: selectedUnitId || undefined,
          search: searchTerm || undefined,
        },
      });
      setOverviewData(res.data);

      if (!monthInitialized) {
        const months = res.data?.available_months || [];
        const resolvedMonth = res.data?.month_label === 'All Time'
          ? 'all'
          : (months[0]?.value || mParam || 'all');
        setSelectedMonth(resolvedMonth);
        setMonthInitialized(true);
      }
    } catch (err) {
      console.error('Failed to load billing overview:', err);
      setErrorMsg(err.response?.data?.error || err.response?.data?.detail || 'Failed to load contractor billing data.');
    } finally {
      setLoadingOverview(false);
    }
  }, [selectedMonth, selectedUnitId, searchTerm, monthInitialized]);

  useEffect(() => {
    const timer = setTimeout(() => {
      fetchOverview();
    }, 150);
    return () => clearTimeout(timer);
  }, [fetchOverview]);

  // Fetch single contractor bill when a contractor is selected
  const fetchSingleContractorBill = useCallback(async () => {
    if (!selectedContractorId || !monthInitialized) {
      setContractorBillData(null);
      return;
    }
    setLoadingDetail(true);
    setErrorMsg(null);
    try {
      const res = await api.get('/store/monthly-contractor-bill/', {
        params: {
          contractor: selectedContractorId,
          production_unit: selectedUnitId || 'auto',
          month: selectedMonth || 'all',
        },
      });
      setContractorBillData(res.data);
    } catch (err) {
      console.error('Failed to load contractor bill:', err);
      setErrorMsg(err.response?.data?.error || err.response?.data?.detail || 'Failed to load contractor bill.');
      setContractorBillData(null);
    } finally {
      setLoadingDetail(false);
    }
  }, [selectedContractorId, selectedUnitId, selectedMonth, monthInitialized]);

  // Fetch multi-contractor matrix when in All Contractors -> Matrix mode
  const fetchMatrixData = useCallback(async () => {
    if (selectedContractorId || allViewMode !== 'matrix' || !monthInitialized) return;
    setLoadingDetail(true);
    setErrorMsg(null);
    try {
      const params = {
        month: selectedMonth || 'all',
        production_unit: selectedUnitId || undefined,
        include_non_chargeable: includeNonChargeableInMatrix ? 'true' : undefined,
      };
      if (Array.isArray(matrixSelectedIds) && matrixSelectedIds.length > 0) {
        params.contractor_ids = matrixSelectedIds.join(',');
      }
      const res = await api.get('/store/contractor-bill-matrix/', { params });
      setMatrixData(res.data);
    } catch (err) {
      console.error('Failed to load billing matrix:', err);
      setErrorMsg(err.response?.data?.error || err.response?.data?.detail || 'Failed to load monthly matrix sheet.');
      setMatrixData(null);
    } finally {
      setLoadingDetail(false);
    }
  }, [selectedContractorId, allViewMode, selectedMonth, selectedUnitId, includeNonChargeableInMatrix, matrixSelectedIds, monthInitialized]);

  useEffect(() => {
    if (selectedContractorId) {
      fetchSingleContractorBill();
    } else if (allViewMode === 'matrix') {
      fetchMatrixData();
    }
  }, [selectedContractorId, allViewMode, fetchSingleContractorBill, fetchMatrixData]);

  // Reset manual matrix selection when month or unit changes so newly active contractors appear automatically
  useEffect(() => {
    setMatrixSelectedIds(null);
  }, [selectedMonth, selectedUnitId]);

  const availableMonths = useMemo(() => overviewData?.available_months || [], [overviewData]);
  const activeContractors = useMemo(() => overviewData?.active_contractors || [], [overviewData]);
  const allContractors = useMemo(() => overviewData?.all_contractors || [], [overviewData]);
  const summaryStats = overviewData?.summary || {};

  const contractorOptions = useMemo(() => {
    const activeIds = new Set(activeContractors.map(c => c.id));
    const ordered = [
      ...activeContractors,
      ...allContractors.filter(c => !activeIds.has(c.id)),
    ];
    return [
      { id: '', name: 'All Contractors (Overview & Matrix)', code: 'ALL' },
      ...ordered.map(c => ({
        id: c.id,
        name: c.full_name || c.username,
        code: c.production_unit_name || (c.store_issues_count > 0 ? `${c.store_issues_count} issues` : 'Contractor'),
        description: c.store_issues_count > 0
          ? `${c.store_issues_count} entries · ${formatCurrency(c.chargeable_total)}`
          : 'No issues in selected month',
      })),
    ];
  }, [activeContractors, allContractors]);

  const selectedContractorObj = useMemo(
    () => allContractors.find(c => String(c.id) === String(selectedContractorId)) || null,
    [allContractors, selectedContractorId]
  );

  const effectiveMatrixIds = useMemo(() => {
    if (Array.isArray(matrixSelectedIds)) return matrixSelectedIds;
    return activeContractors.map(c => c.id);
  }, [matrixSelectedIds, activeContractors]);

  const toggleMatrixContractor = (cid) => {
    const current = Array.isArray(matrixSelectedIds)
      ? [...matrixSelectedIds]
      : activeContractors.map(c => c.id);
    if (current.includes(cid)) {
      const next = current.filter(id => id !== cid);
      if (next.length === 0) return; // keep at least 1 contractor selected
      setMatrixSelectedIds(next);
    } else {
      setMatrixSelectedIds([...current, cid]);
    }
  };

  const handleDownloadIndividual = async (fmt) => {
    if (!selectedContractorId) return;
    const key = `ind-${fmt}`;
    setDownloadingKey(key);
    try {
      const nameSlug = (selectedContractorObj?.full_name || 'Contractor').replace(/[^A-Za-z0-9_-]+/g, '_');
      await triggerBlobDownload(
        '/store/monthly-contractor-bill/',
        {
          contractor: selectedContractorId,
          production_unit: selectedUnitId || 'auto',
          month: selectedMonth || 'all',
          export: fmt,
        },
        `Contractor_Bill_${nameSlug}_${selectedMonth || 'all'}.${fmt}`
      );
    } catch (err) {
      console.error('Export individual bill failed:', err);
      alert('Failed to generate bill file. Please try again.');
    } finally {
      setDownloadingKey('');
    }
  };

  const handleDownloadIndividualForCard = async (c) => {
    const key = `card-${c.id}`;
    setDownloadingKey(key);
    try {
      const nameSlug = (c.full_name || c.username || 'Contractor').replace(/[^A-Za-z0-9_-]+/g, '_');
      await triggerBlobDownload(
        '/store/monthly-contractor-bill/',
        {
          contractor: c.id,
          production_unit: selectedUnitId || 'auto',
          month: selectedMonth || 'all',
          export: 'pdf',
        },
        `Contractor_Bill_${nameSlug}_${selectedMonth || 'all'}.pdf`
      );
    } catch (err) {
      console.error('Export contractor bill failed:', err);
      alert('Failed to generate PDF bill. Please try again.');
    } finally {
      setDownloadingKey('');
    }
  };

  const handleDownloadMatrix = async (fmt) => {
    const key = `mat-${fmt}`;
    setDownloadingKey(key);
    try {
      const params = {
        month: selectedMonth || 'all',
        production_unit: selectedUnitId || undefined,
        include_non_chargeable: includeNonChargeableInMatrix ? 'true' : undefined,
        export: fmt,
      };
      if (Array.isArray(matrixSelectedIds) && matrixSelectedIds.length > 0) {
        params.contractor_ids = matrixSelectedIds.join(',');
      }
      await triggerBlobDownload(
        '/store/contractor-bill-matrix/',
        params,
        `Contractor_Billing_Matrix_${selectedMonth || 'all'}.${fmt}`
      );
    } catch (err) {
      console.error('Export matrix bill failed:', err);
      alert('Failed to generate matrix file. Please try again.');
    } finally {
      setDownloadingKey('');
    }
  };

  const monthSelectValue = useMemo(() => {
    if (!selectedMonth || selectedMonth === 'all') return 'all';
    const match = availableMonths.find(m => m.value === selectedMonth || m.legacy === selectedMonth);
    return match ? match.value : 'custom';
  }, [selectedMonth, availableMonths]);

  const monthInputValue = /^\d{4}-\d{2}$/.test(selectedMonth) ? selectedMonth : '';

  return (
    <div style={{
      display: 'flex',
      flexDirection: 'column',
      gap: '1rem',
      background: 'linear-gradient(180deg, #fdf6ee 0%, #f8fafc 260px)',
      border: '2px solid #d6b89c',
      borderTop: '4px solid #8b5a2b',
      borderRadius: '16px',
      padding: '1.1rem',
      boxShadow: '0 8px 24px rgba(92, 58, 33, 0.08)'
    }}>
      <style>{`
        .billing-filter-grid {
          display: grid;
          grid-template-columns: minmax(210px, 1.15fr) minmax(290px, 1.55fr) minmax(180px, 1fr);
          gap: 0.9rem;
          align-items: end;
        }
        .billing-filter-grid > div {
          min-width: 0;
        }
        @media (max-width: 960px) {
          .billing-filter-grid {
            grid-template-columns: 1fr;
          }
        }
      `}</style>

      {/* COLORED HEADER BANNER & FILTER WORKSPACE */}
      <div style={{ backgroundColor: '#ffffff', borderRadius: '14px', border: '1px solid #e7d8c4', overflow: 'hidden', boxShadow: '0 2px 8px rgba(92, 58, 33, 0.06)' }}>
        <div style={{
          padding: '1rem 1.25rem',
          background: 'linear-gradient(135deg, #5c3a21 0%, #8b5a2b 62%, #9a3412 100%)',
          color: '#ffffff',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '1rem',
          flexWrap: 'wrap'
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.8rem' }}>
            <div style={{ width: '42px', height: '42px', borderRadius: '11px', backgroundColor: 'rgba(255,255,255,0.16)', border: '1px solid rgba(255,255,255,0.28)', color: '#ffedd5', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
              <FileText size={21} />
            </div>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                <h3 style={{ margin: 0, fontSize: '1.1rem', fontWeight: 800, color: '#ffffff' }}>
                  Monthly Contractor Billing
                </h3>
                <span style={{
                  fontSize: '0.72rem',
                  fontWeight: 800,
                  padding: '2px 9px',
                  borderRadius: '999px',
                  backgroundColor: 'rgba(255,237,213,0.2)',
                  border: '1px solid rgba(255,237,213,0.45)',
                  color: '#ffedd5'
                }}>
                  {contractorBillData?.month_label || overviewData?.month_label || 'Selected Period'}
                </span>
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
            {selectedContractorId ? (
              <>
                <button
                  type="button"
                  onClick={() => setSelectedContractorId('')}
                  style={{ padding: '0.45rem 0.85rem', borderRadius: '8px', border: '1px solid rgba(255,255,255,0.35)', backgroundColor: 'rgba(255,255,255,0.12)', color: '#ffffff', fontSize: '0.8rem', fontWeight: 700, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '5px' }}
                >
                  <ArrowLeft size={14} /> All Contractors
                </button>
                <button
                  type="button"
                  onClick={() => handleDownloadIndividual('pdf')}
                  disabled={!!downloadingKey || loadingDetail || !contractorBillData}
                  style={{ padding: '0.45rem 0.9rem', borderRadius: '8px', border: 'none', backgroundColor: '#ffffff', color: '#5c3a21', fontSize: '0.8rem', fontWeight: 800, cursor: downloadingKey || !contractorBillData ? 'not-allowed' : 'pointer', display: 'inline-flex', alignItems: 'center', gap: '5px', boxShadow: '0 2px 6px rgba(0,0,0,0.15)', opacity: downloadingKey || !contractorBillData ? 0.65 : 1 }}
                >
                  <Download size={14} /> {downloadingKey === 'ind-pdf' ? 'Generating...' : 'Generate PDF Bill'}
                </button>
                <button
                  type="button"
                  onClick={() => handleDownloadIndividual('xlsx')}
                  disabled={!!downloadingKey || loadingDetail || !contractorBillData}
                  style={{ padding: '0.45rem 0.9rem', borderRadius: '8px', border: '1px solid #86efac', backgroundColor: '#dcfce7', color: '#14532d', fontSize: '0.8rem', fontWeight: 800, cursor: downloadingKey || !contractorBillData ? 'not-allowed' : 'pointer', display: 'inline-flex', alignItems: 'center', gap: '5px', opacity: downloadingKey || !contractorBillData ? 0.65 : 1 }}
                >
                  <FileSpreadsheet size={14} /> {downloadingKey === 'ind-xlsx' ? 'Exporting...' : 'Export Excel'}
                </button>
                {onOpenStatementModal && selectedContractorObj && (
                  <button
                    type="button"
                    onClick={() => onOpenStatementModal(selectedContractorObj, selectedMonth || 'all', selectedUnitId || contractorBillData?.production_unit?.id || 'auto')}
                    style={{ padding: '0.45rem 0.85rem', borderRadius: '8px', border: '1px solid rgba(255,255,255,0.35)', backgroundColor: 'rgba(255,255,255,0.16)', color: '#ffffff', fontSize: '0.8rem', fontWeight: 700, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '5px' }}
                  >
                    <Printer size={14} /> Print View
                  </button>
                )}
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => handleDownloadMatrix('pdf')}
                  disabled={!!downloadingKey || loadingDetail || !(matrixData?.items?.length)}
                  style={{ padding: '0.45rem 0.9rem', borderRadius: '8px', border: 'none', backgroundColor: '#ffffff', color: '#5c3a21', fontSize: '0.8rem', fontWeight: 800, cursor: downloadingKey || !(matrixData?.items?.length) ? 'not-allowed' : 'pointer', display: 'inline-flex', alignItems: 'center', gap: '5px', boxShadow: '0 2px 6px rgba(0,0,0,0.15)', opacity: downloadingKey || !(matrixData?.items?.length) ? 0.65 : 1 }}
                >
                  <Download size={14} /> {downloadingKey === 'mat-pdf' ? 'Generating...' : 'Generate Matrix PDF'}
                </button>
                <button
                  type="button"
                  onClick={() => handleDownloadMatrix('xlsx')}
                  disabled={!!downloadingKey || loadingDetail || !(matrixData?.items?.length)}
                  style={{ padding: '0.45rem 0.9rem', borderRadius: '8px', border: '1px solid #86efac', backgroundColor: '#dcfce7', color: '#14532d', fontSize: '0.8rem', fontWeight: 800, cursor: downloadingKey || !(matrixData?.items?.length) ? 'not-allowed' : 'pointer', display: 'inline-flex', alignItems: 'center', gap: '5px', opacity: downloadingKey || !(matrixData?.items?.length) ? 0.65 : 1 }}
                >
                  <FileSpreadsheet size={14} /> {downloadingKey === 'mat-xlsx' ? 'Exporting...' : 'Export Matrix Excel'}
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => { fetchOverview(); if (selectedContractorId) fetchSingleContractorBill(); else if (allViewMode === 'matrix') fetchMatrixData(); }}
              title="Refresh Billing Data"
              style={{ padding: '0.45rem 0.7rem', borderRadius: '8px', border: '1px solid rgba(255,255,255,0.3)', backgroundColor: 'rgba(255,255,255,0.12)', color: '#ffffff', fontSize: '0.8rem', fontWeight: 600, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
            >
              <RefreshCw size={14} />
            </button>
          </div>
        </div>

        {/* FILTER CONTROLS ROW */}
        <div style={{ padding: '0.95rem 1.25rem', backgroundColor: '#fffaf5' }}>
          <div className="billing-filter-grid">
            {/* Contractor Selector */}
            <div>
              <label style={{ display: 'flex', alignItems: 'center', gap: '5px', fontSize: '0.74rem', fontWeight: 800, color: '#7c2d12', textTransform: 'uppercase', marginBottom: '5px' }}>
                <Users size={13} color="#9a3412" /> Contractor Name
              </label>
              <SearchableSelect
                options={contractorOptions}
                value={selectedContractorId}
                onChange={(val) => setSelectedContractorId(val || '')}
                placeholder="All Contractors (Matrix / List)"
                searchPlaceholder="Search contractor (e.g. Goutam, UNIT 5, Ram)..."
                idKey="id"
                codeKey="code"
                titleKey="name"
                clearable={false}
                pageSize={15}
              />
            </div>

            {/* Month Selector */}
            <div>
              <label style={{ display: 'flex', alignItems: 'center', gap: '5px', fontSize: '0.74rem', fontWeight: 800, color: '#7c2d12', textTransform: 'uppercase', marginBottom: '5px' }}>
                <Calendar size={13} color="#9a3412" /> Billing Month
              </label>
              <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap', alignItems: 'center' }}>
                <select
                  value={monthSelectValue}
                  onChange={(e) => {
                    const v = e.target.value;
                    if (v !== 'custom') setSelectedMonth(v);
                  }}
                  style={{ flex: '1 1 140px', minWidth: 0, height: '38px', padding: '0 0.65rem', borderRadius: '8px', border: '1.5px solid #d6c7b2', backgroundColor: '#ffffff', fontSize: '0.85rem', fontWeight: 600, color: '#0f172a' }}
                >
                  {availableMonths.map(m => (
                    <option key={m.value} value={m.value}>{m.label} ({m.legacy})</option>
                  ))}
                  <option value="all">All Time (Combined)</option>
                  {monthSelectValue === 'custom' && (
                    <option value="custom">{overviewData?.month_label || selectedMonth}</option>
                  )}
                </select>
                <input
                  type="month"
                  value={monthInputValue}
                  onChange={(e) => { if (e.target.value) setSelectedMonth(e.target.value); }}
                  title="Jump to any calendar month"
                  style={{ flex: '0 0 148px', width: '148px', minWidth: 0, height: '38px', padding: '0 0.5rem', borderRadius: '8px', border: '1.5px solid #d6c7b2', backgroundColor: '#ffffff', fontSize: '0.82rem', fontWeight: 600, color: '#334155', boxSizing: 'border-box' }}
                />
              </div>
            </div>

            {/* Optional Factory Unit Filter */}
            <div>
              <label style={{ display: 'flex', alignItems: 'center', gap: '5px', fontSize: '0.74rem', fontWeight: 800, color: '#7c2d12', textTransform: 'uppercase', marginBottom: '5px' }}>
                <Building2 size={13} color="#9a3412" /> Factory Unit (Optional)
              </label>
              <select
                value={selectedUnitId}
                onChange={(e) => setSelectedUnitId(e.target.value)}
                style={{ width: '100%', minWidth: 0, height: '38px', padding: '0 0.65rem', borderRadius: '8px', border: '1.5px solid #d6c7b2', backgroundColor: '#ffffff', fontSize: '0.85rem', fontWeight: 600, color: '#0f172a', boxSizing: 'border-box' }}
              >
                <option value="">Auto / All Units</option>
                {productionUnits.map(u => (
                  <option key={u.id} value={u.id}>{u.name} ({u.unit_code})</option>
                ))}
              </select>
            </div>
          </div>

          {!selectedContractorId && (
            <div style={{ marginTop: '0.85rem', paddingTop: '0.75rem', borderTop: '1px dashed #fed7aa', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.75rem' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', fontSize: '0.8rem', color: '#7c2d12', fontWeight: 700 }}>
                <Layers size={14} color="#9a3412" />
                <span>All-Contractors View:</span>
              </div>
              <div style={{ display: 'inline-flex', height: '36px', borderRadius: '9px', border: '1.5px solid #d6b89c', overflow: 'hidden', backgroundColor: '#ffffff' }}>
                <button
                  type="button"
                  onClick={() => setAllViewMode('matrix')}
                  style={{ padding: '0 0.95rem', border: 'none', backgroundColor: allViewMode === 'matrix' ? '#8b5a2b' : '#ffffff', color: allViewMode === 'matrix' ? '#ffffff' : '#64748b', fontWeight: 700, fontSize: '0.8rem', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }}
                >
                  <TableIcon size={14} /> Matrix Sheet
                </button>
                <button
                  type="button"
                  onClick={() => setAllViewMode('directory')}
                  style={{ padding: '0 0.95rem', border: 'none', borderLeft: '1px solid #d6b89c', backgroundColor: allViewMode === 'directory' ? '#8b5a2b' : '#ffffff', color: allViewMode === 'directory' ? '#ffffff' : '#64748b', fontWeight: 700, fontSize: '0.8rem', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }}
                >
                  <LayoutGrid size={14} /> Contractors ({activeContractors.length})
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {errorMsg && (
        <div style={{ padding: '0.85rem 1.1rem', borderRadius: '10px', backgroundColor: '#fef2f2', border: '1px solid #fecaca', color: '#b91c1c', fontSize: '0.85rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
          <AlertTriangle size={16} /> <span>{errorMsg}</span>
        </div>
      )}

      {/* ══════════════ MODE A: SINGLE CONTRACTOR DETAILED MONTHLY BILL ══════════════ */}
      {selectedContractorId ? (
        loadingDetail ? (
          <div style={{ backgroundColor: '#ffffff', borderRadius: '14px', border: '1px solid #e2e8f0', padding: '1.25rem' }}>
            <TableSkeleton rows={6} cols={6} />
          </div>
        ) : contractorBillData ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
            {/* KPI Summary Cards */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '0.85rem' }}>
              <div style={{ backgroundColor: '#ffffff', padding: '0.95rem 1.1rem', borderRadius: '12px', border: '1px solid #bae6fd', borderTop: '3px solid #0284c7' }}>
                <div style={{ fontSize: '0.7rem', fontWeight: 800, color: '#0369a1', textTransform: 'uppercase' }}>Contractor &amp; Unit</div>
                <div style={{ fontSize: '1.05rem', fontWeight: 800, color: '#0f172a', marginTop: '3px' }}>
                  {contractorBillData.contractor?.full_name || contractorBillData.contractor?.username}
                </div>
                <div style={{ fontSize: '0.76rem', color: '#475569', marginTop: '2px' }}>
                  {contractorBillData.production_unit?.name || 'All Units'} {contractorBillData.contractor?.phone ? `· ${contractorBillData.contractor.phone}` : ''}
                </div>
              </div>

              <div style={{ background: 'linear-gradient(135deg, #fff7ed 0%, #ffedd5 100%)', padding: '0.95rem 1.1rem', borderRadius: '12px', border: '1px solid #fdba74', borderTop: '3px solid #ea580c' }}>
                <div style={{ fontSize: '0.7rem', fontWeight: 800, color: '#9a3412', textTransform: 'uppercase' }}>Chargeable Deduction Total</div>
                <div style={{ fontSize: '1.35rem', fontWeight: 900, color: '#c2410c', marginTop: '2px' }}>
                  {formatCurrency(contractorBillData.total_chargeable_amount)}
                </div>
                <div style={{ fontSize: '0.74rem', color: '#9a3412', marginTop: '2px' }}>
                  Period: {contractorBillData.month_label || contractorBillData.month_year}
                </div>
              </div>

              <div style={{ backgroundColor: '#ffffff', padding: '0.95rem 1.1rem', borderRadius: '12px', border: '1px solid #e7d8c4', borderTop: '3px solid #8b5a2b' }}>
                <div style={{ fontSize: '0.7rem', fontWeight: 800, color: '#8b5a2b', textTransform: 'uppercase' }}>Chargeable Items &amp; Entries</div>
                <div style={{ fontSize: '1.15rem', fontWeight: 800, color: '#0f172a', marginTop: '3px' }}>
                  {(contractorBillData.chargeable_summary || []).length} Unique Item(s)
                </div>
                <div style={{ fontSize: '0.76rem', color: '#475569', marginTop: '2px' }}>
                  {contractorBillData.chargeable_entries_count || 0} date-wise issue slip(s)
                </div>
              </div>

              <div style={{ backgroundColor: '#f0fdf4', padding: '0.95rem 1.1rem', borderRadius: '12px', border: '1px solid #bbf7d0', borderTop: '3px solid #16a34a' }}>
                <div style={{ fontSize: '0.7rem', fontWeight: 800, color: '#15803d', textTransform: 'uppercase' }}>Non-Chargeable Reference</div>
                <div style={{ fontSize: '1.15rem', fontWeight: 800, color: '#166534', marginTop: '3px' }}>
                  {contractorBillData.non_chargeable_entries_count || 0} Entry(s)
                </div>
                <div style={{ fontSize: '0.74rem', color: '#15803d', marginTop: '2px' }}>
                  ₹0.00 deducted (Ref Value: {formatCurrency(contractorBillData.total_non_chargeable_amount)})
                </div>
              </div>
            </div>

            {contractorBillData.unassigned_issues_count > 0 && contractorBillData.unit_scope === 'single' && (
              <div style={{ backgroundColor: '#fffbeb', border: '1px solid #fde68a', borderRadius: '10px', padding: '0.75rem 1rem', display: 'flex', alignItems: 'center', gap: '8px', color: '#92400e', fontSize: '0.84rem' }}>
                <AlertTriangle size={17} style={{ flexShrink: 0 }} />
                <span>
                  Found <strong>{contractorBillData.unassigned_issues_count}</strong> issue(s) for this contractor without an assigned Factory Unit. Switch Factory Unit filter to review or reassign them.
                </span>
              </div>
            )}

            {/* SECTION 1: CONSOLIDATED ITEM-WISE TOTAL SUMMARY */}
            <div style={{ backgroundColor: '#ffffff', borderRadius: '14px', border: '1px solid #fed7aa', overflow: 'hidden', boxShadow: '0 2px 6px rgba(234, 88, 12, 0.05)' }}>
              <div style={{ padding: '0.85rem 1.2rem', borderBottom: '1px solid #fed7aa', borderLeft: '4px solid #ea580c', background: 'linear-gradient(to right, #fff7ed, #ffedd5)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <ListChecks size={18} color="#9a3412" />
                  <h4 style={{ margin: 0, fontSize: '0.96rem', fontWeight: 800, color: '#9a3412' }}>
                    1. Item-wise Consolidated Total Summary (Chargeable)
                  </h4>
                </div>
                <span style={{ fontSize: '0.78rem', fontWeight: 700, color: '#c2410c' }}>
                  Grouped total quantity &amp; deduction per item
                </span>
              </div>

              {(contractorBillData.chargeable_summary || []).length > 0 ? (
                <div style={{ overflowX: 'auto' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.86rem' }}>
                    <thead style={{ backgroundColor: '#f8fafc', borderBottom: '1px solid #e2e8f0' }}>
                      <tr>
                        <th style={{ padding: '0.65rem 0.9rem', textAlign: 'left', color: '#475569', width: '48px' }}>#</th>
                        <th style={{ padding: '0.65rem 0.9rem', textAlign: 'left', color: '#334155' }}>Item Name</th>
                        <th style={{ padding: '0.65rem 0.9rem', textAlign: 'center', color: '#334155' }}>Unit</th>
                        <th style={{ padding: '0.65rem 0.9rem', textAlign: 'right', color: '#334155' }}>Rate (₹)</th>
                        <th style={{ padding: '0.65rem 0.9rem', textAlign: 'center', color: '#334155' }}>Entries</th>
                        <th style={{ padding: '0.65rem 0.9rem', textAlign: 'right', color: '#9a3412' }}>Total Qty</th>
                        <th style={{ padding: '0.65rem 0.9rem', textAlign: 'right', color: '#9a3412' }}>Total Amount (₹)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {contractorBillData.chargeable_summary.map((row, idx) => (
                        <tr key={`${row.item_id}-${row.rate}-${idx}`} style={{ borderBottom: '1px solid #f1f5f9' }}>
                          <td style={{ padding: '0.65rem 0.9rem', color: '#64748b', fontWeight: 600 }}>{idx + 1}</td>
                          <td style={{ padding: '0.65rem 0.9rem', fontWeight: 700, color: '#0f172a' }}>
                            {row.item_name}
                            {row.item_code && <span style={{ marginLeft: '6px', fontSize: '0.74rem', color: '#64748b', fontWeight: 500 }}>({row.item_code})</span>}
                          </td>
                          <td style={{ padding: '0.65rem 0.9rem', textAlign: 'center', color: '#64748b' }}>{row.unit}</td>
                          <td style={{ padding: '0.65rem 0.9rem', textAlign: 'right' }}>{formatCurrency(row.rate)}</td>
                          <td style={{ padding: '0.65rem 0.9rem', textAlign: 'center', color: '#64748b' }}>{row.entry_count}</td>
                          <td style={{ padding: '0.65rem 0.9rem', textAlign: 'right', fontWeight: 800, color: '#ea580c' }}>
                            {formatQty(row.total_qty)} {row.unit}
                          </td>
                          <td style={{ padding: '0.65rem 0.9rem', textAlign: 'right', fontWeight: 800, color: '#c2410c' }}>
                            {formatCurrency(row.total_amount)}
                          </td>
                        </tr>
                      ))}
                      <tr style={{ backgroundColor: '#fff7ed', borderTop: '2px solid #fed7aa' }}>
                        <td colSpan={6} style={{ padding: '0.75rem 0.9rem', textAlign: 'right', fontWeight: 800, color: '#9a3412' }}>
                          NET STORE MATERIAL DEDUCTION TOTAL:
                        </td>
                        <td style={{ padding: '0.75rem 0.9rem', textAlign: 'right', fontWeight: 900, fontSize: '1rem', color: '#c2410c' }}>
                          {formatCurrency(contractorBillData.total_chargeable_amount)}
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              ) : (
                <div style={{ padding: '2rem', textAlign: 'center', color: '#94a3b8', fontSize: '0.88rem' }}>
                  No chargeable store material issues found for this contractor in {contractorBillData.month_label || 'the selected period'}.
                </div>
              )}
            </div>

            {/* SECTION 2: DETAILED DATE-WISE ISSUE LISTING */}
            <div style={{ backgroundColor: '#ffffff', borderRadius: '14px', border: '1px solid #bae6fd', overflow: 'hidden', boxShadow: '0 2px 6px rgba(2, 132, 199, 0.05)' }}>
              <div style={{ padding: '0.85rem 1.2rem', borderBottom: '1px solid #bae6fd', borderLeft: '4px solid #0284c7', background: 'linear-gradient(to right, #f0f9ff, #e0f2fe)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <Calendar size={17} color="#0369a1" />
                  <h4 style={{ margin: 0, fontSize: '0.96rem', fontWeight: 800, color: '#0369a1' }}>
                    2. Date-wise Issue Breakdown (Chargeable Entries)
                  </h4>
                </div>
                <span style={{ fontSize: '0.78rem', color: '#0284c7', fontWeight: 600 }}>
                  Chronological list of each slip &amp; worker
                </span>
              </div>

              {(contractorBillData.chargeable_items || []).length > 0 ? (
                <div style={{ overflowX: 'auto' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem' }}>
                    <thead style={{ backgroundColor: '#f8fafc', borderBottom: '1px solid #e2e8f0' }}>
                      <tr>
                        <th style={{ padding: '0.6rem 0.9rem', textAlign: 'left', color: '#475569', width: '48px' }}>#</th>
                        <th style={{ padding: '0.6rem 0.9rem', textAlign: 'left', color: '#334155' }}>Date</th>
                        <th style={{ padding: '0.6rem 0.9rem', textAlign: 'left', color: '#334155' }}>Voucher Ref</th>
                        <th style={{ padding: '0.6rem 0.9rem', textAlign: 'left', color: '#334155' }}>Worker / Person</th>
                        <th style={{ padding: '0.6rem 0.9rem', textAlign: 'left', color: '#334155' }}>Item Name</th>
                        <th style={{ padding: '0.6rem 0.9rem', textAlign: 'right', color: '#334155' }}>Qty</th>
                        <th style={{ padding: '0.6rem 0.9rem', textAlign: 'center', color: '#334155' }}>Unit</th>
                        <th style={{ padding: '0.6rem 0.9rem', textAlign: 'right', color: '#334155' }}>Rate (₹)</th>
                        <th style={{ padding: '0.6rem 0.9rem', textAlign: 'right', color: '#c2410c' }}>Amount (₹)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {contractorBillData.chargeable_items.map((item, idx) => (
                        <tr key={item.id || idx} style={{ borderBottom: '1px solid #f1f5f9' }}>
                          <td style={{ padding: '0.6rem 0.9rem', color: '#64748b' }}>{idx + 1}</td>
                          <td style={{ padding: '0.6rem 0.9rem', fontWeight: 700, color: '#0f172a', whiteSpace: 'nowrap' }}>{formatDateDisplay(item.issue_date)}</td>
                          <td style={{ padding: '0.6rem 0.9rem', color: '#475569', fontSize: '0.8rem' }}>{item.voucher_no}</td>
                          <td style={{ padding: '0.6rem 0.9rem', color: '#334155' }}>{item.contractor_person_name || 'Self'}</td>
                          <td style={{ padding: '0.6rem 0.9rem', fontWeight: 600, color: '#0f172a' }}>{item.item_name}</td>
                          <td style={{ padding: '0.6rem 0.9rem', textAlign: 'right', fontWeight: 700, color: '#ea580c' }}>{formatQty(item.qty)}</td>
                          <td style={{ padding: '0.6rem 0.9rem', textAlign: 'center', color: '#64748b' }}>{item.unit}</td>
                          <td style={{ padding: '0.6rem 0.9rem', textAlign: 'right' }}>{formatCurrency(item.rate)}</td>
                          <td style={{ padding: '0.6rem 0.9rem', textAlign: 'right', fontWeight: 700, color: '#c2410c' }}>{formatCurrency(item.chargeable_total)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div style={{ padding: '1.5rem', textAlign: 'center', color: '#94a3b8', fontSize: '0.85rem' }}>
                  No date-wise chargeable entries in this period.
                </div>
              )}
            </div>

            {/* SECTION 3: NON-CHARGEABLE REFERENCE SECTION (₹0 DEDUCTION) */}
            {((contractorBillData.non_chargeable_summary || []).length > 0 || (contractorBillData.non_chargeable_items || []).length > 0) && (
              <div style={{ backgroundColor: '#ffffff', borderRadius: '14px', border: '1px solid #bbf7d0', overflow: 'hidden' }}>
                <div style={{ padding: '0.85rem 1.2rem', borderBottom: '1px solid #bbf7d0', backgroundColor: '#f0fdf4', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem' }}>
                  <h4 style={{ margin: 0, fontSize: '0.94rem', fontWeight: 800, color: '#15803d' }}>
                    3. Non-Chargeable Material Reference (₹0.00 Deducted)
                  </h4>
                  <span style={{ fontSize: '0.78rem', fontWeight: 700, color: '#166534' }}>
                    Not deducted from contractor payment
                  </span>
                </div>
                <div style={{ overflowX: 'auto' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.84rem' }}>
                    <thead style={{ backgroundColor: '#f8fafc', borderBottom: '1px solid #e2e8f0' }}>
                      <tr>
                        <th style={{ padding: '0.55rem 0.9rem', textAlign: 'left', color: '#475569', width: '48px' }}>#</th>
                        <th style={{ padding: '0.55rem 0.9rem', textAlign: 'left', color: '#334155' }}>Item Name</th>
                        <th style={{ padding: '0.55rem 0.9rem', textAlign: 'center', color: '#334155' }}>Unit</th>
                        <th style={{ padding: '0.55rem 0.9rem', textAlign: 'center', color: '#334155' }}>Entries</th>
                        <th style={{ padding: '0.55rem 0.9rem', textAlign: 'right', color: '#15803d' }}>Total Qty</th>
                        <th style={{ padding: '0.55rem 0.9rem', textAlign: 'right', color: '#15803d' }}>Deduction</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(contractorBillData.non_chargeable_summary || []).map((row, idx) => (
                        <tr key={`nc-${row.item_id}-${idx}`} style={{ borderBottom: '1px solid #f1f5f9' }}>
                          <td style={{ padding: '0.55rem 0.9rem', color: '#64748b' }}>{idx + 1}</td>
                          <td style={{ padding: '0.55rem 0.9rem', fontWeight: 600, color: '#0f172a' }}>{row.item_name}</td>
                          <td style={{ padding: '0.55rem 0.9rem', textAlign: 'center', color: '#64748b' }}>{row.unit}</td>
                          <td style={{ padding: '0.55rem 0.9rem', textAlign: 'center', color: '#64748b' }}>{row.entry_count}</td>
                          <td style={{ padding: '0.55rem 0.9rem', textAlign: 'right', fontWeight: 700, color: '#15803d' }}>{formatQty(row.total_qty)} {row.unit}</td>
                          <td style={{ padding: '0.55rem 0.9rem', textAlign: 'right', fontWeight: 700, color: '#16a34a' }}>₹0.00 (Free)</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        ) : null
      ) : (
        /* ══════════════ MODE B: ALL CONTRACTORS (MATRIX SHEET OR DIRECTORY) ══════════════ */
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
          {/* Month Summary KPIs */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '0.85rem' }}>
            <div style={{ backgroundColor: '#ffffff', padding: '0.9rem 1.1rem', borderRadius: '12px', border: '1px solid #e2e8f0' }}>
              <div style={{ fontSize: '0.7rem', fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>Selected Period</div>
              <div style={{ fontSize: '1.1rem', fontWeight: 800, color: '#0f172a', marginTop: '3px' }}>{overviewData?.month_label || 'Loading...'}</div>
              <div style={{ fontSize: '0.75rem', color: '#64748b', marginTop: '2px' }}>{activeContractors.length} contractor(s) with issues</div>
            </div>
            <div style={{ backgroundColor: '#fffaf5', padding: '0.9rem 1.1rem', borderRadius: '12px', border: '1px solid #fed7aa' }}>
              <div style={{ fontSize: '0.7rem', fontWeight: 700, color: '#9a3412', textTransform: 'uppercase' }}>Total Chargeable Deductions</div>
              <div style={{ fontSize: '1.3rem', fontWeight: 900, color: '#c2410c', marginTop: '2px' }}>{formatCurrency(summaryStats.total_chargeable_amount)}</div>
              <div style={{ fontSize: '0.75rem', color: '#9a3412', marginTop: '2px' }}>{summaryStats.total_entries || 0} issue slips recorded</div>
            </div>
            <div style={{ backgroundColor: '#f0fdf4', padding: '0.9rem 1.1rem', borderRadius: '12px', border: '1px solid #bbf7d0' }}>
              <div style={{ fontSize: '0.7rem', fontWeight: 700, color: '#15803d', textTransform: 'uppercase' }}>Non-Chargeable Reference</div>
              <div style={{ fontSize: '1.15rem', fontWeight: 800, color: '#166534', marginTop: '3px' }}>{formatCurrency(summaryStats.total_non_chargeable_amount)}</div>
              <div style={{ fontSize: '0.75rem', color: '#15803d', marginTop: '2px' }}>Excluded from contractor deductions</div>
            </div>
          </div>

          {allViewMode === 'matrix' ? (
            <div style={{ backgroundColor: '#ffffff', borderRadius: '14px', border: '1px solid #e2e8f0', overflow: 'hidden' }}>
              {/* Contractor selector pills for Matrix */}
              <div style={{ padding: '0.85rem 1.1rem', borderBottom: '1px solid #e2e8f0', backgroundColor: '#f8fafc', display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                    <span style={{ fontSize: '0.82rem', fontWeight: 800, color: '#0f172a' }}>
                      Monthly Multi-Contractor Matrix ({overviewData?.month_label || 'Selected Period'})
                    </span>
                    <span style={{ fontSize: '0.74rem', color: '#64748b' }}>
                      Click any contractor column header to inspect their date-wise bill
                    </span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', fontSize: '0.76rem', fontWeight: 600, color: '#475569', cursor: 'pointer' }}>
                      <input
                        type="checkbox"
                        checked={includeNonChargeableInMatrix}
                        onChange={(e) => setIncludeNonChargeableInMatrix(e.target.checked)}
                      />
                      Include Non-Chargeable
                    </label>
                    {activeContractors.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setMatrixSelectedIds(null)}
                        style={{ padding: '3px 9px', borderRadius: '6px', border: '1px solid #cbd5e1', backgroundColor: '#ffffff', fontSize: '0.74rem', fontWeight: 700, color: '#334155', cursor: 'pointer' }}
                      >
                        Select All ({activeContractors.length})
                      </button>
                    )}
                  </div>
                </div>

                {activeContractors.length > 0 && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap' }}>
                    {activeContractors.map(c => {
                      const checked = effectiveMatrixIds.includes(c.id);
                      return (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => toggleMatrixContractor(c.id)}
                          style={{
                            padding: '4px 10px',
                            borderRadius: '999px',
                            border: checked ? '1.5px solid #8b5a2b' : '1px solid #cbd5e1',
                            backgroundColor: checked ? '#fff7ed' : '#ffffff',
                            color: checked ? '#8b5a2b' : '#64748b',
                            fontSize: '0.75rem',
                            fontWeight: 700,
                            cursor: 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '4px',
                          }}
                        >
                          {checked ? <CheckSquare size={12} /> : <Square size={12} />}
                          <span>{c.full_name || c.username}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {loadingOverview || loadingDetail ? (
                <div style={{ padding: '1.25rem' }}>
                  <TableSkeleton rows={6} cols={6} />
                </div>
              ) : !(matrixData?.items?.length) || !(matrixData?.contractors?.length) ? (
                <div style={{ padding: '3rem 1.5rem', textAlign: 'center', color: '#64748b' }}>
                  <TableIcon size={36} color="#cbd5e1" style={{ marginBottom: '0.5rem' }} />
                  <div style={{ fontWeight: 700, fontSize: '0.96rem', color: '#1e293b' }}>
                    No store material issues found for {overviewData?.month_label || 'the selected month'}
                  </div>
                  <p style={{ margin: '0.3rem 0 0 0', fontSize: '0.82rem' }}>
                    Try switching the Billing Month dropdown above or selecting All Time.
                  </p>
                </div>
              ) : (
                <div style={{ overflowX: 'auto' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.82rem' }}>
                    <thead>
                      <tr style={{ backgroundColor: '#432818', borderBottom: '1px solid #5c3a21' }}>
                        <th rowSpan={2} style={{ position: 'sticky', left: 0, zIndex: 2, backgroundColor: '#432818', padding: '0.65rem 0.85rem', textAlign: 'left', fontWeight: 800, color: '#ffffff', borderRight: '1px solid #6f4e37', minWidth: '170px' }}>
                          NAME
                        </th>
                        <th rowSpan={2} style={{ padding: '0.65rem 0.65rem', textAlign: 'center', fontWeight: 800, color: '#fde68a', borderRight: '2px solid #8b5a2b', minWidth: '65px' }}>
                          rate
                        </th>
                        {matrixData.contractors.map(c => (
                          <th
                            key={c.id}
                            colSpan={2}
                            onClick={() => setSelectedContractorId(c.id)}
                            title={`Click to open detailed monthly bill for ${c.name}`}
                            style={{ padding: '0.55rem 0.65rem', textAlign: 'center', fontWeight: 800, color: '#ffffff', borderRight: '1px solid #6f4e37', cursor: 'pointer', whiteSpace: 'nowrap', backgroundColor: '#5c3a21' }}
                          >
                            <span style={{ textDecoration: 'underline', textUnderlineOffset: '2px' }}>{c.name}</span>
                          </th>
                        ))}
                      </tr>
                      <tr style={{ backgroundColor: '#fff7ed', borderBottom: '2px solid #d6b89c' }}>
                        {matrixData.contractors.map(c => (
                          <React.Fragment key={`${c.id}-sub`}>
                            <th style={{ padding: '0.35rem 0.5rem', textAlign: 'center', fontSize: '0.73rem', fontWeight: 700, color: '#9a3412', borderRight: '1px solid #fed7aa', minWidth: '52px' }}>Qty</th>
                            <th style={{ padding: '0.35rem 0.55rem', textAlign: 'right', fontSize: '0.73rem', fontWeight: 700, color: '#9a3412', borderRight: '1px solid #d6b89c', minWidth: '72px' }}>Amt (₹)</th>
                          </React.Fragment>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {matrixData.items.map((it) => (
                        <tr key={it.item_id} style={{ borderBottom: '1px solid #e2e8f0' }}>
                          <td style={{ position: 'sticky', left: 0, backgroundColor: '#ffffff', padding: '0.55rem 0.85rem', fontWeight: 700, color: '#0f172a', borderRight: '1px solid #cbd5e1', whiteSpace: 'nowrap' }}>
                            {it.item_name}
                          </td>
                          <td style={{ padding: '0.55rem 0.65rem', textAlign: 'center', fontWeight: 600, color: '#334155', borderRight: '2px solid #94a3b8' }}>
                            {formatMatrixNumber(it.rate)}
                          </td>
                          {matrixData.contractors.map(c => {
                            const cell = it.cells?.[c.id] || { qty: 0, amount: 0 };
                            const qStr = formatQty(cell.qty);
                            const amtVal = Number(cell.amount || 0);
                            return (
                              <React.Fragment key={`${it.item_id}-${c.id}`}>
                                <td style={{ padding: '0.55rem 0.5rem', textAlign: 'center', color: qStr ? '#0f172a' : '#cbd5e1', fontWeight: qStr ? 700 : 400, borderRight: '1px solid #f1f5f9' }}>
                                  {qStr}
                                </td>
                                <td style={{ padding: '0.55rem 0.55rem', textAlign: 'right', color: amtVal > 0 ? '#0f172a' : '#94a3b8', fontWeight: amtVal > 0 ? 600 : 400, borderRight: '1px solid #cbd5e1' }}>
                                  {amtVal > 0 ? formatMatrixNumber(amtVal) : '0'}
                                </td>
                              </React.Fragment>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr style={{ backgroundColor: '#fff7ed', borderTop: '2px solid #94a3b8' }}>
                        <td style={{ position: 'sticky', left: 0, backgroundColor: '#fff7ed', padding: '0.7rem 0.85rem', fontWeight: 900, color: '#9a3412', borderRight: '1px solid #cbd5e1' }}>
                          TOTAL
                        </td>
                        <td style={{ padding: '0.7rem 0.65rem', borderRight: '2px solid #94a3b8' }} />
                        {matrixData.contractors.map(c => (
                          <React.Fragment key={`${c.id}-tot`}>
                            <td style={{ padding: '0.7rem 0.5rem', borderRight: '1px solid #fed7aa' }} />
                            <td
                              onClick={() => setSelectedContractorId(c.id)}
                              style={{ padding: '0.7rem 0.55rem', textAlign: 'right', fontWeight: 900, fontSize: '0.9rem', color: '#9a3412', textDecoration: 'underline', borderRight: '1px solid #cbd5e1', cursor: 'pointer' }}
                            >
                              {formatMatrixNumber(c.total_amount)}
                            </td>
                          </React.Fragment>
                        ))}
                      </tr>
                    </tfoot>
                  </table>
                </div>
              )}
            </div>
          ) : (
            /* Contractors Directory Cards for Selected Month */
            <div style={{ backgroundColor: '#ffffff', borderRadius: '14px', border: '1px solid #e2e8f0', padding: '1.1rem' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.75rem', flexWrap: 'wrap', marginBottom: '1rem' }}>
                <h4 style={{ margin: 0, fontSize: '0.96rem', fontWeight: 800, color: '#0f172a' }}>
                  Contractors with Store Issues in {overviewData?.month_label || 'Selected Month'} ({activeContractors.length})
                </h4>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', border: '1px solid #cbd5e1', borderRadius: '8px', padding: '0.35rem 0.7rem', width: '260px', maxWidth: '100%' }}>
                  <Search size={15} color="#94a3b8" />
                  <input
                    type="text"
                    placeholder="Filter contractor..."
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    style={{ border: 'none', outline: 'none', width: '100%', fontSize: '0.84rem' }}
                  />
                </div>
              </div>

              {loadingOverview ? (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: '1rem' }}>
                  <CardSkeleton count={6} />
                </div>
              ) : activeContractors.length === 0 ? (
                <div style={{ padding: '2.5rem', textAlign: 'center', color: '#64748b' }}>
                  No contractors have recorded store issues in {overviewData?.month_label || 'this month'}.
                </div>
              ) : (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: '1rem' }}>
                  {activeContractors.map(c => (
                    <div
                      key={c.id}
                      style={{ padding: '1.1rem', borderRadius: '12px', border: '1px solid #e2e8f0', backgroundColor: '#ffffff', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: '0.85rem' }}
                    >
                      <div>
                        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '0.5rem', marginBottom: '0.65rem' }}>
                          <div>
                            <h4 style={{ margin: 0, fontSize: '0.98rem', fontWeight: 800, color: '#0f172a' }}>{c.full_name || c.username}</h4>
                            <div style={{ fontSize: '0.75rem', color: '#64748b', marginTop: '2px' }}>Phone: {c.phone || 'N/A'}</div>
                          </div>
                          {c.production_unit_name && (
                            <span style={{ fontSize: '0.7rem', fontWeight: 700, padding: '2px 8px', borderRadius: '6px', backgroundColor: '#f0f9ff', color: '#0369a1', border: '1px solid #bae6fd' }}>
                              {c.production_unit_name}
                            </span>
                          )}
                        </div>
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.5rem', padding: '0.6rem 0.75rem', backgroundColor: '#f8fafc', borderRadius: '8px' }}>
                          <div>
                            <div style={{ fontSize: '0.65rem', fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>Month Entries</div>
                            <div style={{ fontSize: '0.9rem', fontWeight: 800, color: '#0f172a' }}>{c.store_issues_count} slips</div>
                          </div>
                          <div>
                            <div style={{ fontSize: '0.65rem', fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>Chargeable Bill</div>
                            <div style={{ fontSize: '0.92rem', fontWeight: 800, color: '#c2410c' }}>{formatCurrency(c.chargeable_total)}</div>
                          </div>
                        </div>
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                        <button
                          type="button"
                          onClick={() => setSelectedContractorId(c.id)}
                          style={{ flex: 1, padding: '0.5rem 0.75rem', borderRadius: '8px', border: 'none', backgroundColor: '#8b5a2b', color: '#ffffff', fontWeight: 700, fontSize: '0.8rem', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '5px' }}
                        >
                          <ListChecks size={14} /> Open Bill &amp; Totals
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDownloadIndividualForCard(c)}
                          disabled={!!downloadingKey}
                          title="Download PDF Bill"
                          style={{ padding: '0.5rem 0.7rem', borderRadius: '8px', border: '1px solid #cbd5e1', backgroundColor: '#ffffff', color: '#334155', fontWeight: 700, fontSize: '0.8rem', cursor: downloadingKey ? 'not-allowed' : 'pointer', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                        >
                          <Download size={14} /> {downloadingKey === `card-${c.id}` ? '...' : 'PDF'}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
