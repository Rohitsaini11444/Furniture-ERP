import React, { useState, useEffect, useCallback } from 'react';
import {
  X, Download, Upload, CheckCircle2, AlertCircle,
  FileCode, FileSpreadsheet, RefreshCw, Edit3, Save, Search, Check
} from 'lucide-react';
import api from '../api/axios';
import { STORE_UNIT_OPTIONS } from '../utils/formatters';

const TALLY_COMPANIES = ['PEPL (Str)', 'PE (Str)'];
const TALLY_UNIT_SUGGESTIONS = STORE_UNIT_OPTIONS.map(o => o.value);

const buildPreviewVoucherNo = (shortCode, billNo) => {
  const prefix = (shortCode || '').trim().toUpperCase();
  const rawBill = String(billNo || '').trim();
  if (!prefix || !rawBill) return '';
  const upperBill = rawBill.toUpperCase();
  if (upperBill.startsWith(`${prefix}-`) || upperBill.startsWith(`${prefix}/`)) {
    return rawBill;
  }
  return `${prefix}-${rawBill}`;
};

const extractApiError = (err, fallback) => {
  const data = err?.response?.data;
  if (!data) return fallback;
  if (typeof data === 'string') return data;
  if (data.detail) return data.detail;
  for (const key of ['tally_short_code', 'tally_ledger_name', 'tally_unit', 'tally_item_name']) {
    if (data[key]) {
      return Array.isArray(data[key]) ? data[key][0] : String(data[key]);
    }
  }
  if (typeof data === 'object') {
    const firstKey = Object.keys(data)[0];
    if (firstKey) {
      const val = data[firstKey];
      return Array.isArray(val) ? val[0] : String(val);
    }
  }
  return fallback;
};

export function StoreTallyWorkspace({ isOpen = true, onClose, onSynced, embedded = false, initialTab = 'export' }) {
  const [activeTab, setActiveTab] = useState(initialTab || 'export'); // 'export' | 'masters'

  useEffect(() => {
    if (initialTab) {
      setActiveTab(initialTab);
    }
  }, [initialTab]);

  // Export tab states
  const [companyFilter, setCompanyFilter] = useState('PEPL (Str)');
  const [statusFilter, setStatusFilter] = useState('pending');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [search, setSearch] = useState('');
  const [billsData, setBillsData] = useState({ summary: {}, bills: [] });
  const [loadingBills, setLoadingBills] = useState(false);
  const [selectedBillKeys, setSelectedBillKeys] = useState(new Set());
  const [exporting, setExporting] = useState(false);
  const [markExported, setMarkExported] = useState(true);
  const [exportError, setExportError] = useState('');
  const [exportSuccess, setExportSuccess] = useState('');

  // Quick edit bill modal/drawer
  const [editingBill, setEditingBill] = useState(null);
  const [editForm, setEditForm] = useState({
    tally_short_code: '',
    tally_ledger_name: '',
    bill_date: '',
    tally_company: '',
    rowUpdates: {},
    itemUpdates: {},
  });
  const [savingBillEdit, setSavingBillEdit] = useState(false);
  const [editModalError, setEditModalError] = useState('');

  // Master sync tab states
  const [mappingSummary, setMappingSummary] = useState(null);
  const [loadingMapping, setLoadingMapping] = useState(false);
  const [mappingSearch, setMappingSearch] = useState('');
  const [masterFile, setMasterFile] = useState(null);
  const [autoSuggestCodes, setAutoSuggestCodes] = useState(true);
  const [importingMasters, setImportingMasters] = useState(false);
  const [masterResult, setMasterResult] = useState(null);
  const [masterError, setMasterError] = useState('');

  // Inline quick-save state for unmapped records
  const [quickEdits, setQuickEdits] = useState({});
  const [savingQuickId, setSavingQuickId] = useState(null);

  const fetchBillsPreview = useCallback(async () => {
    if (!isOpen) return;
    setLoadingBills(true);
    setExportError('');
    try {
      const res = await api.get('/store/tally/bills-preview/', {
        params: {
          company: companyFilter,
          status: statusFilter,
          date_from: dateFrom || undefined,
          date_to: dateTo || undefined,
          search: search || undefined,
        },
      });
      const data = res.data || { summary: {}, bills: [] };
      setBillsData(data);

      // Auto-select all valid bills when viewing pending or ready for a specific company
      if (companyFilter !== 'all' && companyFilter !== 'unassigned') {
        const autoKeys = new Set(
          (data.bills || [])
            .filter(b => b.is_valid && (!b.exported_all || statusFilter === 'exported'))
            .map(b => b.bill_key)
        );
        setSelectedBillKeys(autoKeys);
      } else {
        setSelectedBillKeys(new Set());
      }
    } catch (err) {
      setExportError(err.response?.data?.detail || 'Failed to load Tally bill preview.');
    } finally {
      setLoadingBills(false);
    }
  }, [isOpen, companyFilter, statusFilter, dateFrom, dateTo, search]);

  const fetchMappingStatus = useCallback(async () => {
    if (!isOpen) return;
    setLoadingMapping(true);
    try {
      const res = await api.get('/store/tally/mapping-status/', {
        params: { search: mappingSearch.trim() || undefined },
      });
      setMappingSummary(res.data);
    } catch (err) {
      console.error('Failed to fetch Tally mapping summary:', err);
    } finally {
      setLoadingMapping(false);
    }
  }, [isOpen, mappingSearch]);

  useEffect(() => {
    if (isOpen) {
      fetchBillsPreview();
    }
  }, [isOpen, fetchBillsPreview]);

  useEffect(() => {
    if (isOpen) {
      fetchMappingStatus();
    }
  }, [isOpen, fetchMappingStatus]);

  useEffect(() => {
    if (isOpen) {
      setExportSuccess('');
      setMasterResult(null);
      setMasterError('');
    }
  }, [isOpen]);

  if (!embedded && !isOpen) return null;

  const bills = billsData.bills || [];
  const canExportCurrentView = companyFilter === 'PEPL (Str)' || companyFilter === 'PE (Str)';

  const toggleBillSelection = (billKey) => {
    setSelectedBillKeys(prev => {
      const next = new Set(prev);
      if (next.has(billKey)) next.delete(billKey);
      else next.add(billKey);
      return next;
    });
  };

  const toggleSelectAllValid = () => {
    const validKeys = bills.filter(b => b.is_valid).map(b => b.bill_key);
    const allSelected = validKeys.length > 0 && validKeys.every(k => selectedBillKeys.has(k));
    if (allSelected) {
      setSelectedBillKeys(new Set());
    } else {
      setSelectedBillKeys(new Set(validKeys));
    }
  };

  const handleDownloadXML = async () => {
    if (!canExportCurrentView) {
      setExportError('Select a specific Tally Company tab (PEPL (Str) or PE (Str)) before downloading XML.');
      return;
    }
    const keys = Array.from(selectedBillKeys);
    if (keys.length === 0) {
      setExportError('Please select at least one valid bill to export.');
      return;
    }

    setExporting(true);
    setExportError('');
    setExportSuccess('');
    try {
      const res = await api.post(
        '/store/tally/export-material-in-xml/',
        {
          company: companyFilter,
          bill_keys: keys,
          mark_exported: markExported,
          include_exported: statusFilter !== 'pending',
        },
        { responseType: 'blob' }
      );

      const disposition = res.headers['content-disposition'] || '';
      const match = disposition.match(/filename="([^"]+)"/i);
      const filename = match ? match[1] : `Tally_Material_In_${companyFilter.replace(/[^A-Za-z0-9]+/g, '_')}.xml`;

      const url = window.URL.createObjectURL(new Blob([res.data], { type: 'application/xml' }));
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', filename);
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);

      setExportSuccess(`Exported ${keys.length} Purchase bill(s) for ${companyFilter} into ${filename}.`);
      await fetchBillsPreview();
      if (onSynced) onSynced();
    } catch (err) {
      let errMsg = 'Failed to export Tally XML.';
      if (err.response?.data instanceof Blob) {
        try {
          const text = await err.response.data.text();
          const parsed = JSON.parse(text);
          if (parsed.invalid_bills?.length) {
            const first = parsed.invalid_bills[0];
            errMsg = `${parsed.detail} Example: Bill #${first.bill_no} (${first.supplier_name}) -> ${(first.errors || []).join('; ')}`;
          } else {
            errMsg = parsed.detail || errMsg;
          }
        } catch {
          // Keep fallback error message when response blob isn't JSON
        }
      } else if (err.response?.data?.detail) {
        errMsg = err.response.data.detail;
      }
      setExportError(errMsg);
    } finally {
      setExporting(false);
    }
  };

  const openEditBill = (bill) => {
    const rowUpdates = {};
    const itemUpdates = {};
    (bill.items || []).forEach(it => {
      rowUpdates[it.id] = {
        tally_po_no: it.tally_po_no || '',
        tally_po_due_date: it.tally_po_due_date || '',
      };
      if (it.item_id && !itemUpdates[it.item_id]) {
        itemUpdates[it.item_id] = {
          tally_unit: it.raw_tally_unit !== undefined
            ? it.raw_tally_unit
            : (it.needs_unit_mapping ? '' : (it.tally_unit || '')),
          tally_item_name: it.raw_tally_item_name !== undefined
            ? it.raw_tally_item_name
            : '',
        };
      }
    });
    setEditingBill(bill);
    setEditModalError('');
    setEditForm({
      tally_short_code: bill.tally_short_code || '',
      tally_ledger_name: bill.raw_tally_ledger_name !== undefined ? bill.raw_tally_ledger_name : '',
      bill_date: bill.bill_date || bill.inward_date || '',
      tally_company: bill.resolved_company || '',
      rowUpdates,
      itemUpdates,
    });
  };

  const handleSaveBillEdit = async (e) => {
    e.preventDefault();
    if (!editingBill) return;
    setSavingBillEdit(true);
    setEditModalError('');
    try {
      // 1. Save Supplier Short Code / Tally Ledger Name if modified
      const initShortCode = (editingBill.tally_short_code || '').trim().toUpperCase();
      const nextShortCode = (editForm.tally_short_code || '').trim().toUpperCase();
      const initLedgerName = (editingBill.raw_tally_ledger_name || '').trim();
      const nextLedgerName = (editForm.tally_ledger_name || '').trim();
      if (editingBill.supplier_id && (nextShortCode !== initShortCode || nextLedgerName !== initLedgerName)) {
        await api.patch(`/suppliers/${editingBill.supplier_id}/`, {
          tally_short_code: nextShortCode || null,
          tally_ledger_name: nextLedgerName || null,
        });
      }

      // 2. Save unique StoreItem Tally Unit / Stock Item Name mappings if modified
      const seenItemIds = new Set();
      const itemPatchTasks = [];
      (editingBill.items || []).forEach(it => {
        if (!it.item_id || seenItemIds.has(it.item_id)) return;
        seenItemIds.add(it.item_id);
        const upd = editForm.itemUpdates[it.item_id] || {};
        const nextUnit = (upd.tally_unit || '').trim();
        const nextItemName = (upd.tally_item_name || '').trim();
        const initUnit = (it.raw_tally_unit || '').trim();
        const initItemName = (it.raw_tally_item_name || '').trim();
        if (nextUnit !== initUnit || nextItemName !== initItemName) {
          itemPatchTasks.push(
            api.patch(`/store/items/${it.item_id}/`, {
              ...(nextUnit ? { unit: nextUnit.slice(0, 30) } : {}),
              tally_unit: nextUnit || null,
              tally_item_name: nextItemName || null,
            })
          );
        }
      });
      if (itemPatchTasks.length > 0) {
        await Promise.all(itemPatchTasks);
      }

      // 3. Save Material In bill/PO details only when bill-level or row-level fields changed
      const initBillDate = editingBill.bill_date || editingBill.inward_date || '';
      const initCompany = editingBill.resolved_company || '';
      const billHeaderChanged =
        (editForm.bill_date || '') !== initBillDate ||
        (editForm.tally_company || '') !== initCompany;

      const changedRows = (editingBill.items || []).filter(it => {
        const rUpd = editForm.rowUpdates[it.id] || {};
        const nextPo = (rUpd.tally_po_no || '').trim();
        const nextDue = rUpd.tally_po_due_date || '';
        return (
          billHeaderChanged ||
          nextPo !== (it.tally_po_no || '').trim() ||
          nextDue !== (it.tally_po_due_date || '')
        );
      });
      if (changedRows.length > 0) {
        await Promise.all(
          changedRows.map(it => {
            const rUpd = editForm.rowUpdates[it.id] || {};
            return api.patch(`/store/material-in/${it.id}/`, {
              bill_date: editForm.bill_date || null,
              tally_company: editForm.tally_company || null,
              tally_po_no: (rUpd.tally_po_no || '').trim() || null,
              tally_po_due_date: rUpd.tally_po_due_date || null,
            });
          })
        );
      }

      setEditingBill(null);
      await Promise.all([fetchBillsPreview(), fetchMappingStatus()]);
      if (onSynced) onSynced();
    } catch (err) {
      setEditModalError(extractApiError(err, 'Failed to update bill Tally details.'));
      // Refresh preview in case an earlier step succeeded before a later step errored
      fetchBillsPreview();
      fetchMappingStatus();
    } finally {
      setSavingBillEdit(false);
    }
  };

  const handleDownloadMasterTemplate = async () => {
    try {
      const res = await api.get('/store/tally/master-template/', { responseType: 'blob' });
      const url = window.URL.createObjectURL(new Blob([res.data]));
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', 'ERP_Tally_Master_Mapping_Template.xlsx');
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
    } catch (err) {
      console.error('Failed to download Tally master template:', err);
      setMasterError('Failed to download Tally master mapping template.');
    }
  };

  const handleUploadMasterFile = async (e) => {
    e.preventDefault();
    if (!masterFile) return;
    setImportingMasters(true);
    setMasterError('');
    setMasterResult(null);
    try {
      const fd = new FormData();
      fd.append('file', masterFile);
      fd.append('auto_suggest_short_codes', autoSuggestCodes ? 'true' : 'false');
      const res = await api.post('/store/tally/import-masters/', fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      setMasterResult(res.data);
      setMasterFile(null);
      if (res.data?.mapping_summary) {
        setMappingSummary(res.data.mapping_summary);
      } else {
        await fetchMappingStatus();
      }
      await fetchBillsPreview();
      if (onSynced) onSynced();
    } catch (err) {
      setMasterError(err.response?.data?.detail || 'Failed to import Tally masters.');
    } finally {
      setImportingMasters(false);
    }
  };

  const handleQuickSaveSupplier = async (sup) => {
    const edits = quickEdits[`sup-${sup.id}`] || {};
    const shortCode = (edits.tally_short_code ?? sup.tally_short_code ?? '').trim().toUpperCase();
    const ledgerName = (edits.tally_ledger_name ?? sup.tally_ledger_name ?? sup.name).trim();
    setSavingQuickId(`sup-${sup.id}`);
    setMasterError('');
    try {
      await api.patch(`/suppliers/${sup.id}/`, {
        tally_short_code: shortCode || null,
        tally_ledger_name: ledgerName || null,
      });
      await fetchMappingStatus();
      await fetchBillsPreview();
      if (onSynced) onSynced();
    } catch (err) {
      const data = err.response?.data;
      setMasterError(
        data?.tally_short_code?.[0] || data?.detail || 'Failed to save supplier Tally mapping.'
      );
    } finally {
      setSavingQuickId(null);
    }
  };

  const handleQuickSaveItem = async (item) => {
    const edits = quickEdits[`item-${item.id}`] || {};
    const tallyName = (edits.tally_item_name ?? item.tally_item_name ?? item.item_name);
    const tallyUnit = (edits.tally_unit ?? item.tally_unit ?? '').trim();
    setSavingQuickId(`item-${item.id}`);
    setMasterError('');
    try {
      await api.patch(`/store/items/${item.id}/`, {
        ...(tallyUnit ? { unit: tallyUnit.slice(0, 30) } : {}),
        tally_item_name: tallyName || null,
        tally_unit: tallyUnit || null,
      });
      await fetchMappingStatus();
      await fetchBillsPreview();
      if (onSynced) onSynced();
    } catch (err) {
      setMasterError(err.response?.data?.detail || 'Failed to save item Tally mapping.');
    } finally {
      setSavingQuickId(null);
    }
  };

  const handleQuickSaveUnit = async (unit) => {
    const edits = quickEdits[`unit-${unit.id}`] || {};
    const godownName = (edits.tally_godown_name ?? unit.tally_godown_name ?? unit.name).trim();
    setSavingQuickId(`unit-${unit.id}`);
    setMasterError('');
    try {
      await api.patch(`/production-units/${unit.id}/`, {
        tally_godown_name: godownName || null,
      });
      await fetchMappingStatus();
      await fetchBillsPreview();
      if (onSynced) onSynced();
    } catch (err) {
      setMasterError(err.response?.data?.detail || 'Failed to save godown mapping.');
    } finally {
      setSavingQuickId(null);
    }
  };

  const summary = billsData.summary || {};

  return (
    <div
      className={embedded ? '' : 'modal-overlay'}
      onClick={embedded ? undefined : onClose}
      style={
        embedded
          ? { width: '100%' }
          : {
              position: 'fixed',
              inset: 0,
              backgroundColor: 'rgba(15, 23, 42, 0.7)',
              backdropFilter: 'blur(4px)',
              zIndex: 1200,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '1rem',
            }
      }
    >
      <div
        onClick={embedded ? undefined : (e => e.stopPropagation())}
        style={
          embedded
            ? {
                width: '100%',
                backgroundColor: '#ffffff',
                borderRadius: '16px',
                border: '1px solid #e2e8f0',
                boxShadow: '0 8px 24px rgba(15, 23, 42, 0.05)',
                display: 'flex',
                flexDirection: 'column',
                overflow: 'hidden',
              }
            : {
                width: '96vw',
                maxWidth: '1260px',
                maxHeight: '92vh',
                backgroundColor: '#ffffff',
                borderRadius: '16px',
                boxShadow: '0 25px 50px -12px rgba(15, 23, 42, 0.35)',
                display: 'flex',
                flexDirection: 'column',
                overflow: 'hidden',
              }
        }
      >
        {/* Header */}
        <div style={{
          padding: '1rem 1.4rem',
          borderBottom: '1px solid #e2e8f0',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '1rem',
          flexWrap: 'wrap',
          backgroundColor: '#fcfaf7',
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
            <div style={{
              width: '40px',
              height: '40px',
              borderRadius: '10px',
              backgroundColor: '#1e3a8a',
              color: '#ffffff',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}>
              <FileCode size={20} />
            </div>
            <div>
              <h2 style={{ margin: 0, fontSize: '1.15rem', fontWeight: 800, color: '#0f172a' }}>
                TallyPrime 7.2 Sync & XML Export (Material In)
              </h2>
              <div style={{ fontSize: '0.78rem', color: '#64748b' }}>
                Phase 1A: Generates Item-Invoice Purchase XML for <strong>PEPL (Str)</strong> &amp; <strong>PE (Str)</strong>
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
            <div style={{ display: 'flex', backgroundColor: '#e2e8f0', padding: '3px', borderRadius: '9px' }}>
              <button
                type="button"
                onClick={() => setActiveTab('export')}
                style={{
                  padding: '0.45rem 0.9rem',
                  borderRadius: '7px',
                  border: 'none',
                  backgroundColor: activeTab === 'export' ? '#ffffff' : 'transparent',
                  color: activeTab === 'export' ? '#0f172a' : '#475569',
                  fontWeight: 700,
                  fontSize: '0.82rem',
                  cursor: 'pointer',
                }}
              >
                Export Purchase XML
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('masters')}
                style={{
                  padding: '0.45rem 0.9rem',
                  borderRadius: '7px',
                  border: 'none',
                  backgroundColor: activeTab === 'masters' ? '#ffffff' : 'transparent',
                  color: activeTab === 'masters' ? '#0f172a' : '#475569',
                  fontWeight: 700,
                  fontSize: '0.82rem',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '5px',
                }}
              >
                <span>Master Mapping &amp; Import</span>
                {mappingSummary && (mappingSummary.suppliers_unmapped_count + mappingSummary.items_unmapped_count + mappingSummary.units_unmapped_count > 0) && (
                  <span style={{
                    backgroundColor: '#fef3c7',
                    color: '#b45309',
                    padding: '1px 6px',
                    borderRadius: '10px',
                    fontSize: '0.72rem',
                    fontWeight: 800,
                  }}>
                    {mappingSummary.suppliers_unmapped_count + mappingSummary.items_unmapped_count + mappingSummary.units_unmapped_count}
                  </span>
                )}
              </button>
            </div>

            {!embedded && onClose && (
              <button
                type="button"
                onClick={onClose}
                style={{
                  backgroundColor: '#f1f5f9',
                  border: '1px solid #cbd5e1',
                  borderRadius: '8px',
                  padding: '0.45rem',
                  cursor: 'pointer',
                  color: '#475569',
                }}
              >
                <X size={18} />
              </button>
            )}
          </div>
        </div>

        {/* Body */}
        <div style={{ flex: 1, overflowY: 'auto', padding: '1.25rem 1.4rem' }}>
          {activeTab === 'export' ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
              {/* Company Switcher & Filters */}
              <div style={{
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '0.75rem',
                backgroundColor: '#f8fafc',
                padding: '0.85rem 1rem',
                borderRadius: '12px',
                border: '1px solid #e2e8f0',
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
                  <span style={{ fontSize: '0.78rem', fontWeight: 700, color: '#475569', marginRight: '4px' }}>
                    Tally Company:
                  </span>
                  {[...TALLY_COMPANIES, 'unassigned', 'all'].map(comp => {
                    const active = companyFilter === comp;
                    const label = comp === 'unassigned' ? 'Needs Company/PO' : (comp === 'all' ? 'All' : comp);
                    return (
                      <button
                        key={comp}
                        type="button"
                        onClick={() => setCompanyFilter(comp)}
                        style={{
                          padding: '0.4rem 0.85rem',
                          borderRadius: '8px',
                          border: active ? '1.5px solid #1e3a8a' : '1px solid #cbd5e1',
                          backgroundColor: active ? '#1e3a8a' : '#ffffff',
                          color: active ? '#ffffff' : '#334155',
                          fontWeight: 700,
                          fontSize: '0.8rem',
                          cursor: 'pointer',
                        }}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                  <select
                    value={statusFilter}
                    onChange={e => setStatusFilter(e.target.value)}
                    style={{
                      padding: '0.4rem 0.7rem',
                      borderRadius: '8px',
                      border: '1px solid #cbd5e1',
                      fontSize: '0.8rem',
                      fontWeight: 600,
                    }}
                  >
                    <option value="pending">Pending Export</option>
                    <option value="exported">Already Exported</option>
                    <option value="all">All Bills</option>
                  </select>

                  <input
                    type="date"
                    value={dateFrom}
                    onChange={e => setDateFrom(e.target.value)}
                    title="From Inward Date"
                    style={{ padding: '0.36rem 0.6rem', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '0.8rem' }}
                  />
                  <input
                    type="date"
                    value={dateTo}
                    onChange={e => setDateTo(e.target.value)}
                    title="To Inward Date"
                    style={{ padding: '0.36rem 0.6rem', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '0.8rem' }}
                  />

                  <div style={{ position: 'relative' }}>
                    <Search size={14} color="#94a3b8" style={{ position: 'absolute', left: '9px', top: '50%', transform: 'translateY(-50%)' }} />
                    <input
                      type="text"
                      value={search}
                      onChange={e => setSearch(e.target.value)}
                      placeholder="Bill #, PO #, Supplier..."
                      style={{
                        padding: '0.38rem 0.65rem 0.38rem 28px',
                        borderRadius: '8px',
                        border: '1px solid #cbd5e1',
                        fontSize: '0.8rem',
                        width: '175px',
                      }}
                    />
                  </div>

                  <button
                    type="button"
                    onClick={fetchBillsPreview}
                    title="Refresh"
                    style={{
                      padding: '0.4rem 0.65rem',
                      borderRadius: '8px',
                      border: '1px solid #cbd5e1',
                      backgroundColor: '#ffffff',
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                    }}
                  >
                    <RefreshCw size={14} />
                  </button>
                </div>
              </div>

              {/* Alerts */}
              {exportError && (
                <div style={{
                  padding: '0.75rem 1rem',
                  borderRadius: '10px',
                  backgroundColor: '#fef2f2',
                  border: '1px solid #fecaca',
                  color: '#991b1b',
                  fontSize: '0.84rem',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                }}>
                  <AlertCircle size={17} style={{ flexShrink: 0 }} />
                  <span>{exportError}</span>
                </div>
              )}

              {exportSuccess && (
                <div style={{
                  padding: '0.75rem 1rem',
                  borderRadius: '10px',
                  backgroundColor: '#f0fdf4',
                  border: '1px solid #bbf7d0',
                  color: '#166534',
                  fontSize: '0.84rem',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                }}>
                  <CheckCircle2 size={17} style={{ flexShrink: 0 }} />
                  <span>{exportSuccess}</span>
                </div>
              )}

              {/* Summary Strip */}
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.75rem' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', flexWrap: 'wrap', fontSize: '0.8rem' }}>
                  <span style={{ padding: '4px 10px', borderRadius: '8px', backgroundColor: '#f1f5f9', fontWeight: 700, color: '#334155' }}>
                    Bills Shown: {summary.total_bills || 0}
                  </span>
                  <span style={{ padding: '4px 10px', borderRadius: '8px', backgroundColor: '#dcfce7', fontWeight: 700, color: '#166534' }}>
                    Ready: {summary.ready_count || 0}
                  </span>
                  <span style={{ padding: '4px 10px', borderRadius: '8px', backgroundColor: '#fee2e2', fontWeight: 700, color: '#991b1b' }}>
                    Needs Fix: {summary.error_count || 0}
                  </span>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: '5px', fontSize: '0.8rem', color: '#475569', fontWeight: 600, cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={markExported}
                      onChange={e => setMarkExported(e.target.checked)}
                    />
                    Mark as Exported after download
                  </label>

                  <button
                    type="button"
                    onClick={handleDownloadXML}
                    disabled={exporting || !canExportCurrentView || selectedBillKeys.size === 0}
                    style={{
                      padding: '0.55rem 1.15rem',
                      borderRadius: '9px',
                      border: 'none',
                      backgroundColor: (!canExportCurrentView || selectedBillKeys.size === 0) ? '#94a3b8' : '#16a34a',
                      color: '#ffffff',
                      fontWeight: 700,
                      fontSize: '0.85rem',
                      cursor: (!canExportCurrentView || selectedBillKeys.size === 0 || exporting) ? 'not-allowed' : 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '6px',
                    }}
                  >
                    <Download size={16} />
                    <span>
                      {exporting
                        ? 'Generating XML...'
                        : canExportCurrentView
                          ? `Download ${companyFilter} XML (${selectedBillKeys.size})`
                          : 'Pick PEPL (Str) or PE (Str)'}
                    </span>
                  </button>
                </div>
              </div>

              {/* Bills Table */}
              <div style={{ border: '1px solid #e2e8f0', borderRadius: '12px', overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.84rem' }}>
                  <thead style={{ backgroundColor: '#f8fafc', borderBottom: '1px solid #e2e8f0' }}>
                    <tr>
                      <th style={{ padding: '0.7rem', textAlign: 'center', width: '40px' }}>
                        <input
                          type="checkbox"
                          onChange={toggleSelectAllValid}
                          checked={
                            bills.some(b => b.is_valid) &&
                            bills.filter(b => b.is_valid).every(b => selectedBillKeys.has(b.bill_key))
                          }
                          disabled={!canExportCurrentView}
                          title="Select all valid bills"
                        />
                      </th>
                      <th style={{ padding: '0.7rem', textAlign: 'left' }}>Bill # &amp; Tally Vch</th>
                      <th style={{ padding: '0.7rem', textAlign: 'left' }}>Dates</th>
                      <th style={{ padding: '0.7rem', textAlign: 'left' }}>Supplier</th>
                      <th style={{ padding: '0.7rem', textAlign: 'left' }}>Tally PO(s) &amp; Company</th>
                      <th style={{ padding: '0.7rem', textAlign: 'right' }}>Items / Total</th>
                      <th style={{ padding: '0.7rem', textAlign: 'left' }}>Validation &amp; Status</th>
                      <th style={{ padding: '0.7rem', textAlign: 'center' }}>Edit</th>
                    </tr>
                  </thead>
                  <tbody>
                    {loadingBills ? (
                      <tr>
                        <td colSpan={8} style={{ padding: '2.5rem', textAlign: 'center', color: '#64748b' }}>
                          Loading Material In bills...
                        </td>
                      </tr>
                    ) : bills.length === 0 ? (
                      <tr>
                        <td colSpan={8} style={{ padding: '2.5rem', textAlign: 'center', color: '#94a3b8' }}>
                          No Material In bills match the current filters.
                        </td>
                      </tr>
                    ) : (
                      bills.map(bill => {
                        const checked = selectedBillKeys.has(bill.bill_key);
                        return (
                          <tr
                            key={bill.bill_key}
                            style={{
                              borderBottom: '1px solid #f1f5f9',
                              backgroundColor: checked ? '#f0fdf4' : (!bill.is_valid ? '#fffafa' : '#ffffff'),
                            }}
                          >
                            <td style={{ padding: '0.7rem', textAlign: 'center' }}>
                              <input
                                type="checkbox"
                                checked={checked}
                                disabled={!canExportCurrentView || !bill.is_valid}
                                onChange={() => toggleBillSelection(bill.bill_key)}
                              />
                            </td>
                            <td style={{ padding: '0.7rem' }}>
                              <div style={{ fontWeight: 800, color: '#0f172a' }}>Bill #{bill.bill_no}</div>
                              <div style={{ fontSize: '0.75rem', color: bill.tally_voucher_no ? '#1d4ed8' : '#dc2626', fontWeight: 700 }}>
                                Vch: {bill.tally_voucher_no || 'Missing Short Code'}
                              </div>
                            </td>
                            <td style={{ padding: '0.7rem', fontSize: '0.78rem', color: '#334155' }}>
                              <div><strong>Inward:</strong> {bill.inward_date}</div>
                              <div><strong>Bill Dt:</strong> {bill.bill_date}</div>
                            </td>
                            <td style={{ padding: '0.7rem' }}>
                              <div style={{ fontWeight: 700, color: '#0f172a' }}>{bill.supplier_name}</div>
                              <div style={{ fontSize: '0.74rem', color: '#64748b' }}>
                                Ledger: {bill.tally_ledger_name}
                                {bill.tally_short_code ? ` • Prefix: ${bill.tally_short_code}` : ''}
                              </div>
                            </td>
                            <td style={{ padding: '0.7rem' }}>
                              <span style={{
                                display: 'inline-block',
                                padding: '2px 8px',
                                borderRadius: '6px',
                                fontSize: '0.72rem',
                                fontWeight: 800,
                                backgroundColor: bill.resolved_company === 'PEPL (Str)' ? '#dbeafe' : (bill.resolved_company === 'PE (Str)' ? '#fef3c7' : '#fee2e2'),
                                color: bill.resolved_company === 'PEPL (Str)' ? '#1e40af' : (bill.resolved_company === 'PE (Str)' ? '#92400e' : '#991b1b'),
                                marginBottom: '4px',
                              }}>
                                {bill.resolved_company || 'Unassigned'}
                              </span>
                              <div style={{ fontSize: '0.74rem', color: '#475569' }}>
                                {bill.po_numbers?.length ? bill.po_numbers.join(', ') : 'No PO linked'}
                              </div>
                            </td>
                            <td style={{ padding: '0.7rem', textAlign: 'right' }}>
                              <div style={{ fontWeight: 800, color: '#166534' }}>
                                ₹ {Number(bill.total_amount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                              </div>
                              <div style={{ fontSize: '0.74rem', color: '#64748b' }}>
                                {bill.item_count} item{bill.item_count === 1 ? '' : 's'}
                              </div>
                            </td>
                            <td style={{ padding: '0.7rem', maxWidth: '310px' }}>
                              {bill.is_valid ? (
                                <div style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
                                  <span style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '4px',
                                    color: bill.exported_all ? '#1d4ed8' : '#15803d',
                                    fontWeight: 700,
                                    fontSize: '0.76rem',
                                  }}>
                                    <CheckCircle2 size={14} />
                                    {bill.exported_all ? 'Exported to Tally' : 'Ready for XML Export'}
                                  </span>
                                  {(bill.warnings || []).map((w, i) => (
                                    <span key={i} style={{ fontSize: '0.71rem', color: '#b45309' }}>• {w}</span>
                                  ))}
                                </div>
                              ) : (
                                <div style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
                                  {(bill.errors || []).map((errMsg, i) => (
                                    <span key={i} style={{ fontSize: '0.73rem', color: '#dc2626', fontWeight: 600 }}>
                                      ✕ {errMsg}
                                    </span>
                                  ))}
                                </div>
                              )}
                            </td>
                            <td style={{ padding: '0.7rem', textAlign: 'center' }}>
                              <button
                                type="button"
                                onClick={() => openEditBill(bill)}
                                title="Fix Tally Short Code, Unit Mapping, PO No., Bill Date, or Company"
                                style={{
                                  padding: '5px 9px',
                                  borderRadius: '7px',
                                  border: bill.is_valid ? '1px solid #cbd5e1' : '1px solid #fca5a5',
                                  backgroundColor: bill.is_valid ? '#ffffff' : '#fef2f2',
                                  color: bill.is_valid ? '#0f172a' : '#b91c1c',
                                  fontSize: '0.75rem',
                                  fontWeight: 700,
                                  cursor: 'pointer',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '4px',
                                }}
                              >
                                <Edit3 size={13} /> {bill.is_valid ? 'Edit' : 'Fix'}
                              </button>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          ) : (
            /* MASTER MAPPING & SYNC TAB */
            <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
              {/* Mapping Health KPI Cards */}
              {mappingSummary && (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '0.85rem' }}>
                  <div style={{ padding: '0.9rem 1rem', borderRadius: '12px', border: '1px solid #e2e8f0', backgroundColor: '#f8fafc' }}>
                    <div style={{ fontSize: '0.74rem', fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>Suppliers Unmapped</div>
                    <div style={{ fontSize: '1.4rem', fontWeight: 800, color: mappingSummary.suppliers_unmapped_count ? '#dc2626' : '#16a34a' }}>
                      {mappingSummary.suppliers_unmapped_count} / {mappingSummary.suppliers_total}
                    </div>
                    <div style={{ fontSize: '0.74rem', color: '#64748b' }}>Needs Short Code &amp; Tally Ledger</div>
                  </div>
                  <div style={{ padding: '0.9rem 1rem', borderRadius: '12px', border: '1px solid #e2e8f0', backgroundColor: '#f8fafc' }}>
                    <div style={{ fontSize: '0.74rem', fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>Store Items Unmapped</div>
                    <div style={{ fontSize: '1.4rem', fontWeight: 800, color: mappingSummary.items_unmapped_count ? '#d97706' : '#16a34a' }}>
                      {mappingSummary.items_unmapped_count} / {mappingSummary.items_total}
                    </div>
                    <div style={{ fontSize: '0.74rem', color: '#64748b' }}>Needs Tally Item Name &amp; Unit (No., Mtr...)</div>
                  </div>
                  <div style={{ padding: '0.9rem 1rem', borderRadius: '12px', border: '1px solid #e2e8f0', backgroundColor: '#f8fafc' }}>
                    <div style={{ fontSize: '0.74rem', fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>Godowns Unmapped</div>
                    <div style={{ fontSize: '1.4rem', fontWeight: 800, color: mappingSummary.units_unmapped_count ? '#d97706' : '#16a34a' }}>
                      {mappingSummary.units_unmapped_count} / {mappingSummary.units_total}
                    </div>
                    <div style={{ fontSize: '0.74rem', color: '#64748b' }}>Exact Tally Godown (e.g. Unit # 01)</div>
                  </div>
                </div>
              )}

              {/* Upload Tally XML or Excel Mapping */}
              <div style={{
                border: '1.5px solid #e2e8f0',
                borderRadius: '14px',
                padding: '1.1rem 1.25rem',
                backgroundColor: '#fffaf5',
              }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem', marginBottom: '0.85rem' }}>
                  <div>
                    <h3 style={{ margin: 0, fontSize: '1rem', fontWeight: 800, color: '#0f172a' }}>
                      Bulk Sync Tally Masters (XML or Excel)
                    </h3>
                    <div style={{ fontSize: '0.78rem', color: '#64748b', marginTop: '2px' }}>
                      Upload Tally&apos;s native <strong>Chart of Accounts XML export</strong> (Stock Items, Suppliers, Godowns) OR fill the pre-populated Excel sheet.
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleDownloadMasterTemplate}
                    style={{
                      padding: '0.5rem 0.9rem',
                      borderRadius: '8px',
                      border: '1px solid #cbd5e1',
                      backgroundColor: '#ffffff',
                      color: '#0f172a',
                      fontWeight: 700,
                      fontSize: '0.8rem',
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '6px',
                    }}
                  >
                    <FileSpreadsheet size={15} color="#16a34a" /> Download Pre-filled Excel
                  </button>
                </div>

                <form onSubmit={handleUploadMasterFile} style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
                  <input
                    type="file"
                    accept=".xml,.xlsx,.xlsm"
                    onChange={e => setMasterFile(e.target.files?.[0] || null)}
                    style={{ fontSize: '0.84rem' }}
                  />
                  <label style={{ display: 'flex', alignItems: 'center', gap: '5px', fontSize: '0.78rem', color: '#475569', fontWeight: 600 }}>
                    <input
                      type="checkbox"
                      checked={autoSuggestCodes}
                      onChange={e => setAutoSuggestCodes(e.target.checked)}
                    />
                    Auto-suggest Supplier Short Codes (for XML)
                  </label>
                  <button
                    type="submit"
                    disabled={!masterFile || importingMasters}
                    style={{
                      padding: '0.5rem 1.1rem',
                      borderRadius: '8px',
                      border: 'none',
                      backgroundColor: !masterFile ? '#94a3b8' : '#8b5a2b',
                      color: '#ffffff',
                      fontWeight: 700,
                      fontSize: '0.82rem',
                      cursor: (!masterFile || importingMasters) ? 'not-allowed' : 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '6px',
                    }}
                  >
                    <Upload size={15} /> {importingMasters ? 'Syncing...' : 'Sync Into ERP'}
                  </button>
                </form>

                {masterError && (
                  <div style={{ marginTop: '0.75rem', padding: '0.65rem 0.9rem', borderRadius: '8px', backgroundColor: '#fef2f2', color: '#991b1b', fontSize: '0.8rem' }}>
                    {masterError}
                  </div>
                )}
                {masterResult && (
                  <div style={{ marginTop: '0.75rem', padding: '0.75rem 0.9rem', borderRadius: '8px', backgroundColor: '#f0fdf4', color: '#166534', fontSize: '0.8rem' }}>
                    <strong>{masterResult.message}</strong>{' '}
                    Suppliers: +{masterResult.stats?.suppliers_created || 0} new / {masterResult.stats?.suppliers_updated || 0} updated |{' '}
                    Items: +{masterResult.stats?.items_created || 0} new / {masterResult.stats?.items_updated || 0} updated |{' '}
                    Godowns updated: {masterResult.stats?.godowns_updated || 0}
                  </div>
                )}
              </div>

              {/* Quick Inline Fixers Search */}
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.75rem' }}>
                <div style={{ position: 'relative', flex: '1 1 280px', maxWidth: '420px' }}>
                  <Search size={14} color="#94a3b8" style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)' }} />
                  <input
                    type="text"
                    value={mappingSearch}
                    onChange={e => setMappingSearch(e.target.value)}
                    placeholder="Search unmapped suppliers, items, units..."
                    style={{
                      width: '100%',
                      padding: '0.45rem 2rem 0.45rem 30px',
                      borderRadius: '8px',
                      border: '1px solid #cbd5e1',
                      fontSize: '0.82rem',
                      boxSizing: 'border-box',
                    }}
                  />
                  {mappingSearch && (
                    <button
                      type="button"
                      onClick={() => setMappingSearch('')}
                      title="Clear search"
                      style={{
                        position: 'absolute',
                        right: '8px',
                        top: '50%',
                        transform: 'translateY(-50%)',
                        background: 'none',
                        border: 'none',
                        cursor: 'pointer',
                        color: '#64748b',
                        padding: 0,
                        display: 'flex',
                      }}
                    >
                      <X size={14} />
                    </button>
                  )}
                </div>
                {mappingSummary && mappingSummary.items_unmapped_count > (mappingSummary.unmapped_items?.length || 0) && (
                  <span style={{ fontSize: '0.76rem', color: '#64748b' }}>
                    Showing {mappingSummary.unmapped_items?.length || 0} of {mappingSummary.items_unmapped_count} unmapped items — use search to filter.
                  </span>
                )}
              </div>

              <datalist id="tally-unit-suggestions">
                {TALLY_UNIT_SUGGESTIONS.map(u => (
                  <option key={u} value={u} />
                ))}
              </datalist>

              {/* Quick Inline Fixers */}
              {loadingMapping ? (
                <div style={{ textAlign: 'center', padding: '1.5rem', color: '#64748b' }}>Loading mapping checklist...</div>
              ) : mappingSummary && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                  {/* Unmapped Suppliers */}
                  {mappingSummary.unmapped_suppliers?.length > 0 && (
                    <div style={{ border: '1px solid #e2e8f0', borderRadius: '12px', overflow: 'hidden' }}>
                      <div style={{ padding: '0.65rem 1rem', backgroundColor: '#fef2f2', fontWeight: 800, fontSize: '0.85rem', color: '#991b1b' }}>
                        Suppliers Missing Tally Short Code or Ledger Name
                      </div>
                      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.82rem' }}>
                        <thead style={{ backgroundColor: '#f8fafc' }}>
                          <tr>
                            <th style={{ padding: '0.55rem 0.75rem', textAlign: 'left' }}>ERP Supplier</th>
                            <th style={{ padding: '0.55rem 0.75rem', textAlign: 'left' }}>Tally Ledger Name</th>
                            <th style={{ padding: '0.55rem 0.75rem', textAlign: 'left', width: '150px' }}>Short Code (e.g. VP)</th>
                            <th style={{ padding: '0.55rem 0.75rem', width: '90px' }}>Save</th>
                          </tr>
                        </thead>
                        <tbody>
                          {mappingSummary.unmapped_suppliers.map(sup => {
                            const key = `sup-${sup.id}`;
                            const q = quickEdits[key] || {};
                            return (
                              <tr key={sup.id} style={{ borderTop: '1px solid #f1f5f9' }}>
                                <td style={{ padding: '0.5rem 0.75rem', fontWeight: 700 }}>{sup.name}</td>
                                <td style={{ padding: '0.5rem 0.75rem' }}>
                                  <input
                                    type="text"
                                    value={q.tally_ledger_name ?? (sup.tally_ledger_name || sup.name)}
                                    onChange={e => setQuickEdits(prev => ({ ...prev, [key]: { ...prev[key], tally_ledger_name: e.target.value } }))}
                                    style={{ width: '100%', padding: '0.35rem 0.55rem', borderRadius: '6px', border: '1px solid #cbd5e1', fontSize: '0.8rem' }}
                                  />
                                </td>
                                <td style={{ padding: '0.5rem 0.75rem' }}>
                                  <input
                                    type="text"
                                    value={q.tally_short_code ?? sup.tally_short_code}
                                    placeholder="e.g. VP"
                                    onChange={e => setQuickEdits(prev => ({ ...prev, [key]: { ...prev[key], tally_short_code: e.target.value.toUpperCase() } }))}
                                    style={{ width: '100%', padding: '0.35rem 0.55rem', borderRadius: '6px', border: '1px solid #cbd5e1', fontSize: '0.8rem', fontWeight: 700, textTransform: 'uppercase' }}
                                  />
                                </td>
                                <td style={{ padding: '0.5rem 0.75rem', textAlign: 'center' }}>
                                  <button
                                    type="button"
                                    onClick={() => handleQuickSaveSupplier(sup)}
                                    disabled={savingQuickId === key}
                                    style={{ padding: '0.35rem 0.7rem', borderRadius: '6px', border: 'none', backgroundColor: '#16a34a', color: '#fff', fontSize: '0.76rem', fontWeight: 700, cursor: 'pointer' }}
                                  >
                                    {savingQuickId === key ? '...' : 'Save'}
                                  </button>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {/* Unmapped Units / Godowns */}
                  {mappingSummary.unmapped_units?.length > 0 && (
                    <div style={{ border: '1px solid #e2e8f0', borderRadius: '12px', overflow: 'hidden' }}>
                      <div style={{ padding: '0.65rem 1rem', backgroundColor: '#fffbeb', fontWeight: 800, fontSize: '0.85rem', color: '#92400e' }}>
                        Factory Units Missing Explicit Tally Godown Name
                      </div>
                      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.82rem' }}>
                        <thead style={{ backgroundColor: '#f8fafc' }}>
                          <tr>
                            <th style={{ padding: '0.55rem 0.75rem', textAlign: 'left' }}>ERP Unit</th>
                            <th style={{ padding: '0.55rem 0.75rem', textAlign: 'left' }}>Tally Godown Name (e.g. Unit # 01)</th>
                            <th style={{ padding: '0.55rem 0.75rem', width: '90px' }}>Save</th>
                          </tr>
                        </thead>
                        <tbody>
                          {mappingSummary.unmapped_units.map(u => {
                            const key = `unit-${u.id}`;
                            const q = quickEdits[key] || {};
                            return (
                              <tr key={u.id} style={{ borderTop: '1px solid #f1f5f9' }}>
                                <td style={{ padding: '0.5rem 0.75rem', fontWeight: 700 }}>{u.name} ({u.unit_code})</td>
                                <td style={{ padding: '0.5rem 0.75rem' }}>
                                  <input
                                    type="text"
                                    value={q.tally_godown_name ?? (u.tally_godown_name || u.name)}
                                    onChange={e => setQuickEdits(prev => ({ ...prev, [key]: { ...prev[key], tally_godown_name: e.target.value } }))}
                                    style={{ width: '100%', padding: '0.35rem 0.55rem', borderRadius: '6px', border: '1px solid #cbd5e1', fontSize: '0.8rem' }}
                                  />
                                </td>
                                <td style={{ padding: '0.5rem 0.75rem', textAlign: 'center' }}>
                                  <button
                                    type="button"
                                    onClick={() => handleQuickSaveUnit(u)}
                                    disabled={savingQuickId === key}
                                    style={{ padding: '0.35rem 0.7rem', borderRadius: '6px', border: 'none', backgroundColor: '#0284c7', color: '#fff', fontSize: '0.76rem', fontWeight: 700, cursor: 'pointer' }}
                                  >
                                    {savingQuickId === key ? '...' : 'Save'}
                                  </button>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {/* Unmapped Store Items */}
                  {mappingSummary.unmapped_items?.length > 0 && (
                    <div style={{ border: '1px solid #e2e8f0', borderRadius: '12px', overflow: 'hidden' }}>
                      <div style={{ padding: '0.65rem 1rem', backgroundColor: '#fffbeb', fontWeight: 800, fontSize: '0.85rem', color: '#92400e' }}>
                        Store Items Missing Tally Name or Tally Unit (showing up to 100)
                      </div>
                      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.82rem' }}>
                        <thead style={{ backgroundColor: '#f8fafc' }}>
                          <tr>
                            <th style={{ padding: '0.55rem 0.75rem', textAlign: 'left' }}>ERP Item</th>
                            <th style={{ padding: '0.55rem 0.75rem', textAlign: 'left' }}>Tally Stock Item Name</th>
                            <th style={{ padding: '0.55rem 0.75rem', textAlign: 'left', width: '140px' }}>Unit (No., Mtr)</th>
                            <th style={{ padding: '0.55rem 0.75rem', width: '90px' }}>Save</th>
                          </tr>
                        </thead>
                        <tbody>
                          {mappingSummary.unmapped_items.map(it => {
                            const key = `item-${it.id}`;
                            const q = quickEdits[key] || {};
                            return (
                              <tr key={it.id} style={{ borderTop: '1px solid #f1f5f9' }}>
                                <td style={{ padding: '0.5rem 0.75rem' }}>
                                  <div style={{ fontWeight: 700 }}>{it.item_name}</div>
                                  <div style={{ fontSize: '0.72rem', color: '#64748b' }}>{it.item_code} • ERP unit: {it.unit}</div>
                                </td>
                                <td style={{ padding: '0.5rem 0.75rem' }}>
                                  <input
                                    type="text"
                                    value={q.tally_item_name ?? (it.tally_item_name || it.item_name)}
                                    onChange={e => setQuickEdits(prev => ({ ...prev, [key]: { ...prev[key], tally_item_name: e.target.value } }))}
                                    style={{ width: '100%', padding: '0.35rem 0.55rem', borderRadius: '6px', border: '1px solid #cbd5e1', fontSize: '0.8rem' }}
                                  />
                                </td>
                                <td style={{ padding: '0.5rem 0.75rem' }}>
                                  <input
                                    type="text"
                                    list="tally-unit-suggestions"
                                    value={q.tally_unit ?? it.tally_unit}
                                    placeholder="e.g. No., Mtr"
                                    onChange={e => setQuickEdits(prev => ({ ...prev, [key]: { ...prev[key], tally_unit: e.target.value } }))}
                                    style={{ width: '100%', padding: '0.35rem 0.55rem', borderRadius: '6px', border: '1px solid #cbd5e1', fontSize: '0.8rem' }}
                                  />
                                </td>
                                <td style={{ padding: '0.5rem 0.75rem', textAlign: 'center' }}>
                                  <button
                                    type="button"
                                    onClick={() => handleQuickSaveItem(it)}
                                    disabled={savingQuickId === key}
                                    style={{ padding: '0.35rem 0.7rem', borderRadius: '6px', border: 'none', backgroundColor: '#16a34a', color: '#fff', fontSize: '0.76rem', fontWeight: 700, cursor: 'pointer' }}
                                  >
                                    {savingQuickId === key ? '...' : 'Save'}
                                  </button>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {mappingSearch.trim() &&
                    (mappingSummary.unmapped_suppliers?.length || 0) === 0 &&
                    (mappingSummary.unmapped_items?.length || 0) === 0 &&
                    (mappingSummary.unmapped_units?.length || 0) === 0 &&
                    (mappingSummary.suppliers_unmapped_count + mappingSummary.items_unmapped_count + mappingSummary.units_unmapped_count > 0) && (
                      <div style={{ padding: '1.25rem', textAlign: 'center', color: '#64748b', backgroundColor: '#f8fafc', borderRadius: '12px', border: '1px solid #e2e8f0', fontSize: '0.84rem' }}>
                        No unmapped records match &ldquo;{mappingSearch}&rdquo;.
                      </div>
                    )}

                  {mappingSummary.suppliers_unmapped_count === 0 &&
                    mappingSummary.items_unmapped_count === 0 &&
                    mappingSummary.units_unmapped_count === 0 && (
                      <div style={{ padding: '2rem', textAlign: 'center', color: '#16a34a', fontWeight: 700, backgroundColor: '#f0fdf4', borderRadius: '12px', border: '1px solid #bbf7d0' }}>
                        <Check size={20} style={{ verticalAlign: 'middle', marginRight: '6px' }} />
                        All active Suppliers, Store Items, and Factory Units have Tally mappings configured!
                      </div>
                    )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Inline Quick-Fix Bill Sub-Modal */}
      {editingBill && (() => {
        const previewVch = buildPreviewVoucherNo(editForm.tally_short_code, editingBill.bill_no);
        const missingShortCode = !(editForm.tally_short_code || '').trim();
        return (
          <div
            onClick={() => setEditingBill(null)}
            style={{
              position: 'fixed',
              inset: 0,
              backgroundColor: 'rgba(15, 23, 42, 0.5)',
              zIndex: 1300,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '1rem',
            }}
          >
            <form
              onClick={e => e.stopPropagation()}
              onSubmit={handleSaveBillEdit}
              style={{
                width: '100%',
                maxWidth: '860px',
                maxHeight: '90vh',
                overflowY: 'auto',
                backgroundColor: '#ffffff',
                borderRadius: '14px',
                padding: '1.25rem',
                boxShadow: '0 20px 40px rgba(0,0,0,0.3)',
                display: 'flex',
                flexDirection: 'column',
                gap: '0.95rem',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid #e2e8f0', paddingBottom: '0.6rem' }}>
                <h3 style={{ margin: 0, fontSize: '1rem', fontWeight: 800 }}>
                  Edit Tally Details — Bill #{editingBill.bill_no} ({editingBill.supplier_name})
                </h3>
                <button type="button" onClick={() => setEditingBill(null)} style={{ background: 'none', border: 'none', cursor: 'pointer' }}>
                  <X size={18} />
                </button>
              </div>

              {(editingBill.errors?.length > 0) && (
                <div style={{
                  padding: '0.65rem 0.85rem',
                  borderRadius: '10px',
                  backgroundColor: '#fef2f2',
                  border: '1px solid #fecaca',
                  color: '#991b1b',
                  fontSize: '0.77rem',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '2px',
                }}>
                  <div style={{ fontWeight: 800, marginBottom: '2px' }}>Validation Issues on Bill #{editingBill.bill_no}:</div>
                  {editingBill.errors.map((errMsg, idx) => (
                    <div key={idx}>✕ {errMsg}</div>
                  ))}
                </div>
              )}

              {editModalError && (
                <div style={{
                  padding: '0.65rem 0.85rem',
                  borderRadius: '10px',
                  backgroundColor: '#fef2f2',
                  border: '1px solid #f87171',
                  color: '#991b1b',
                  fontSize: '0.8rem',
                  fontWeight: 600,
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                }}>
                  <AlertCircle size={16} style={{ flexShrink: 0 }} />
                  <span>{editModalError}</span>
                </div>
              )}

              {/* Supplier Short Code & Tally Ledger Mapping */}
              <div style={{
                padding: '0.8rem 0.95rem',
                borderRadius: '10px',
                border: missingShortCode ? '1.5px solid #fca5a5' : '1px solid #bfdbfe',
                backgroundColor: missingShortCode ? '#fff5f5' : '#eff6ff',
                display: 'grid',
                gridTemplateColumns: '1fr 1fr',
                gap: '0.85rem',
              }}>
                <div>
                  <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, color: missingShortCode ? '#991b1b' : '#1e3a8a', marginBottom: '4px' }}>
                    Supplier Tally Short Code (&lt;VOUCHERNUMBER&gt; Prefix)
                  </label>
                  <input
                    type="text"
                    maxLength={20}
                    value={editForm.tally_short_code}
                    placeholder="e.g. VP, MS, IAL"
                    onChange={e => setEditForm(prev => ({ ...prev, tally_short_code: e.target.value.toUpperCase() }))}
                    style={{
                      width: '100%',
                      padding: '0.48rem 0.65rem',
                      borderRadius: '8px',
                      border: missingShortCode ? '1.5px solid #ef4444' : '1px solid #93c5fd',
                      backgroundColor: '#ffffff',
                      fontWeight: 800,
                      textTransform: 'uppercase',
                      boxSizing: 'border-box',
                    }}
                  />
                  <div style={{ fontSize: '0.73rem', marginTop: '4px', color: previewVch ? '#1d4ed8' : '#dc2626', fontWeight: 700 }}>
                    {previewVch
                      ? `Tally Voucher No.: ${previewVch}`
                      : 'Required to generate unique Voucher No. (currently Missing Short Code)'}
                  </div>
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, color: '#1e3a8a', marginBottom: '4px' }}>
                    Tally Party Ledger Name (Exact)
                  </label>
                  <input
                    type="text"
                    value={editForm.tally_ledger_name}
                    placeholder={`Defaults to '${editingBill.supplier_name}'`}
                    onChange={e => setEditForm(prev => ({ ...prev, tally_ledger_name: e.target.value }))}
                    style={{
                      width: '100%',
                      padding: '0.48rem 0.65rem',
                      borderRadius: '8px',
                      border: '1px solid #93c5fd',
                      backgroundColor: '#ffffff',
                      boxSizing: 'border-box',
                    }}
                  />
                  <div style={{ fontSize: '0.72rem', marginTop: '4px', color: '#475569' }}>
                    Leave blank if Tally ledger matches &ldquo;{editingBill.supplier_name}&rdquo;.
                  </div>
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.85rem' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: 700, marginBottom: '4px' }}>
                    Supplier Bill Date (&lt;REFERENCEDATE&gt;)
                  </label>
                  <input
                    type="date"
                    value={editForm.bill_date}
                    onChange={e => setEditForm(prev => ({ ...prev, bill_date: e.target.value }))}
                    style={{ width: '100%', padding: '0.5rem 0.65rem', borderRadius: '8px', border: '1px solid #cbd5e1', boxSizing: 'border-box' }}
                  />
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: 700, marginBottom: '4px' }}>
                    Tally Company (Auto from PO if entered)
                  </label>
                  <select
                    value={editForm.tally_company}
                    onChange={e => setEditForm(prev => ({ ...prev, tally_company: e.target.value }))}
                    style={{ width: '100%', padding: '0.5rem 0.65rem', borderRadius: '8px', border: '1px solid #cbd5e1', boxSizing: 'border-box' }}
                  >
                    <option value="">Auto from PO</option>
                    {TALLY_COMPANIES.map(c => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </div>
              </div>

              <datalist id="tally-unit-suggestions">
                {TALLY_UNIT_SUGGESTIONS.map(u => (
                  <option key={u} value={u} />
                ))}
              </datalist>

              <div style={{ maxHeight: '280px', overflowY: 'auto', border: '1px solid #e2e8f0', borderRadius: '10px' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.8rem' }}>
                  <thead style={{ backgroundColor: '#f8fafc' }}>
                    <tr>
                      <th style={{ padding: '0.5rem 0.65rem', textAlign: 'left' }}>Item &amp; Tally Stock Name</th>
                      <th style={{ padding: '0.5rem 0.65rem', textAlign: 'left', width: '140px' }}>Unit (UOM)</th>
                      <th style={{ padding: '0.5rem 0.65rem', textAlign: 'left', width: '175px' }}>Tally PO No. (ORDERNO)</th>
                      <th style={{ padding: '0.5rem 0.65rem', textAlign: 'left', width: '145px' }}>PO Due Date (Opt)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(editingBill.items || []).map(it => {
                      const rowUpd = editForm.rowUpdates[it.id] || { tally_po_no: '', tally_po_due_date: '' };
                      const itemUpd = editForm.itemUpdates[it.item_id] || { tally_unit: '', tally_item_name: '' };
                      const unitMissing = Boolean(it.needs_unit_mapping && !(itemUpd.tally_unit || '').trim());
                      return (
                        <tr key={it.id} style={{ borderTop: '1px solid #f1f5f9', verticalAlign: 'top' }}>
                          <td style={{ padding: '0.5rem 0.65rem' }}>
                            <div style={{ fontWeight: 700, color: '#0f172a' }}>{it.item_name}</div>
                            <div style={{ fontSize: '0.71rem', color: '#64748b', marginBottom: '4px' }}>
                              {it.item_code ? `${it.item_code} • ` : ''}ERP unit: <strong>{it.unit}</strong>
                              {it.tally_godown_name ? ` • Godown: ${it.tally_godown_name}` : ''}
                            </div>
                            <input
                              type="text"
                              value={itemUpd.tally_item_name}
                              placeholder={`Tally Stock Name (defaults to '${it.item_name}')`}
                              onChange={e =>
                                setEditForm(prev => ({
                                  ...prev,
                                  itemUpdates: {
                                    ...prev.itemUpdates,
                                    [it.item_id]: { ...itemUpd, tally_item_name: e.target.value },
                                  },
                                }))
                              }
                              style={{
                                width: '100%',
                                padding: '0.32rem 0.5rem',
                                borderRadius: '6px',
                                border: '1px solid #cbd5e1',
                                fontSize: '0.75rem',
                                boxSizing: 'border-box',
                              }}
                            />
                          </td>
                          <td style={{ padding: '0.5rem 0.65rem' }}>
                            <input
                              type="text"
                              list="tally-unit-suggestions"
                              value={itemUpd.tally_unit}
                              placeholder="e.g. No., Mtr, Kg."
                              onChange={e =>
                                setEditForm(prev => ({
                                  ...prev,
                                  itemUpdates: {
                                    ...prev.itemUpdates,
                                    [it.item_id]: { ...itemUpd, tally_unit: e.target.value },
                                  },
                                }))
                              }
                              style={{
                                width: '100%',
                                padding: '0.38rem 0.5rem',
                                borderRadius: '6px',
                                border: unitMissing ? '1.5px solid #ef4444' : '1px solid #cbd5e1',
                                backgroundColor: unitMissing ? '#fff5f5' : '#ffffff',
                                fontWeight: 600,
                                boxSizing: 'border-box',
                              }}
                            />
                            {unitMissing && (
                              <div style={{ fontSize: '0.69rem', color: '#dc2626', fontWeight: 700, marginTop: '3px' }}>
                                ERP &lsquo;{it.unit}&rsquo; needs Tally unit
                              </div>
                            )}
                          </td>
                          <td style={{ padding: '0.5rem 0.65rem' }}>
                            <input
                              type="text"
                              value={rowUpd.tally_po_no}
                              placeholder="e.g. MPO/26-27/PEPL-02082"
                              onChange={e =>
                                setEditForm(prev => ({
                                  ...prev,
                                  rowUpdates: {
                                    ...prev.rowUpdates,
                                    [it.id]: { ...rowUpd, tally_po_no: e.target.value },
                                  },
                                }))
                              }
                              style={{ width: '100%', padding: '0.38rem 0.5rem', borderRadius: '6px', border: '1px solid #cbd5e1', boxSizing: 'border-box' }}
                            />
                          </td>
                          <td style={{ padding: '0.5rem 0.65rem' }}>
                            <input
                              type="date"
                              value={rowUpd.tally_po_due_date}
                              onChange={e =>
                                setEditForm(prev => ({
                                  ...prev,
                                  rowUpdates: {
                                    ...prev.rowUpdates,
                                    [it.id]: { ...rowUpd, tally_po_due_date: e.target.value },
                                  },
                                }))
                              }
                              style={{ width: '100%', padding: '0.38rem 0.5rem', borderRadius: '6px', border: '1px solid #cbd5e1', boxSizing: 'border-box' }}
                            />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.6rem' }}>
                <button
                  type="button"
                  onClick={() => setEditingBill(null)}
                  style={{ padding: '0.5rem 1rem', borderRadius: '8px', border: '1px solid #cbd5e1', backgroundColor: '#ffffff', cursor: 'pointer' }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingBillEdit}
                  style={{
                    padding: '0.5rem 1.1rem',
                    borderRadius: '8px',
                    border: 'none',
                    backgroundColor: '#1e3a8a',
                    color: '#ffffff',
                    fontWeight: 700,
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '5px',
                  }}
                >
                  <Save size={15} /> {savingBillEdit ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        );
      })()}
    </div>
  );
}

export default function StoreTallyExportModal(props) {
  if (!props.isOpen) return null;
  return <StoreTallyWorkspace {...props} embedded={false} />;
}
