import React, { useState, useEffect, useRef } from 'react';
import { X, Printer, FileText, Calendar, Building2, AlertTriangle, Download, FileSpreadsheet } from 'lucide-react';
import api from '../api/axios';

const fmtMoney = (val) =>
  `₹ ${Number(val || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const fmtQty = (val) => {
  const num = Number(val || 0);
  if (num === 0) return '0';
  if (Math.abs(num - Math.round(num)) < 1e-6) return String(Math.round(num));
  return Number(num.toFixed(3)).toString();
};

const fmtDate = (isoStr) => {
  if (!isoStr) return '—';
  const parts = String(isoStr).split('-');
  return parts.length === 3 ? `${parts[2]}/${parts[1]}/${parts[0]}` : isoStr;
};

export default function ContractorBillingStatementModal({
  isOpen,
  onClose,
  contractor,
  initialMonth = 'all',
  productionUnits = [],
  initialUnitId = 'auto'
}) {
  const [month, setMonth] = useState(initialMonth || 'all');
  const [units, setUnits] = useState(productionUnits);
  const [selectedUnit, setSelectedUnit] = useState(initialUnitId || contractor?.production_unit || 'auto');
  const [billingData, setBillingData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [downloading, setDownloading] = useState('');
  const [error, setError] = useState(null);

  const printRef = useRef(null);

  useEffect(() => {
    if (productionUnits && productionUnits.length > 0) {
      setUnits(productionUnits);
    } else if (isOpen) {
      api.get('/production-units/')
        .then(res => setUnits(res.data.results || res.data || []))
        .catch(err => console.error('Failed to load production units for modal:', err));
    }
  }, [productionUnits, isOpen]);

  useEffect(() => {
    if (isOpen) {
      setMonth(initialMonth || 'all');
      setSelectedUnit(initialUnitId || contractor?.production_unit || 'auto');
    }
  }, [isOpen, contractor, initialMonth, initialUnitId]);

  useEffect(() => {
    if (isOpen && contractor) {
      fetchContractorBill();
    }
  }, [isOpen, contractor, selectedUnit, month]);

  const fetchContractorBill = async () => {
    if (!contractor) return;
    setLoading(true);
    setError(null);
    try {
      const res = await api.get('/store/monthly-contractor-bill/', {
        params: {
          contractor: contractor.id,
          production_unit: selectedUnit || 'auto',
          month: month || 'all'
        }
      });
      setBillingData(res.data);
    } catch (err) {
      console.error(err);
      setError(err.response?.data?.error || err.response?.data?.detail || 'Failed to load contractor billing statement.');
      setBillingData(null);
    } finally {
      setLoading(false);
    }
  };

  if (!isOpen || !contractor) return null;

  const handleExport = async (fmt) => {
    setDownloading(fmt);
    try {
      const res = await api.get('/store/monthly-contractor-bill/', {
        params: {
          contractor: contractor.id,
          production_unit: selectedUnit || 'auto',
          month: month || 'all',
          export: fmt
        },
        responseType: 'blob'
      });
      const disp = res.headers?.['content-disposition'] || '';
      const match = disp.match(/filename="?([^"]+)"?/i);
      const nameSlug = (contractor.full_name || contractor.username || 'Contractor').replace(/[^A-Za-z0-9_-]+/g, '_');
      const filename = match ? match[1] : `Contractor_Bill_${nameSlug}.${fmt}`;
      const blobUrl = window.URL.createObjectURL(new Blob([res.data]));
      const link = document.createElement('a');
      link.href = blobUrl;
      link.setAttribute('download', filename);
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(blobUrl);
    } catch (err) {
      console.error('Export failed:', err);
      alert('Failed to download bill file.');
    } finally {
      setDownloading('');
    }
  };

  const handlePrint = () => {
    const printContent = printRef.current;
    if (!printContent) return;
    const windowPrint = window.open('', '', 'width=900,height=700');
    windowPrint.document.write(`
      <html>
        <head>
          <title>Store Billing Statement - ${contractor.full_name || contractor.username}</title>
          <style>
            body { font-family: system-ui, sans-serif; padding: 20px; color: #1e293b; }
            h2 { text-align: center; margin-bottom: 4px; }
            h4 { text-align: center; color: #64748b; font-weight: normal; margin-top: 0; }
            table { width: 100%; border-collapse: collapse; margin-top: 10px; margin-bottom: 18px; font-size: 12.5px; }
            th, td { border: 1px solid #cbd5e1; padding: 6px 8px; text-align: left; }
            th { background-color: #f1f5f9; }
          </style>
        </head>
        <body>
          ${printContent.innerHTML}
        </body>
      </html>
    `);
    windowPrint.document.close();
    windowPrint.focus();
    setTimeout(() => {
      windowPrint.print();
      windowPrint.close();
    }, 250);
  };

  const totalChargeable = billingData?.total_chargeable_amount ?? billingData?.net_payable_amt ?? 0;
  const availableMonths = billingData?.available_months || [];
  const chargeableSummary = billingData?.chargeable_summary || [];
  const chargeableItems = billingData?.chargeable_items || [];
  const nonChargeableSummary = billingData?.non_chargeable_summary || [];
  const monthInputValue = /^\d{4}-\d{2}$/.test(month) ? month : '';

  return (
    <div style={{
      position: 'fixed',
      inset: 0,
      backgroundColor: 'rgba(15, 23, 42, 0.65)',
      backdropFilter: 'blur(4px)',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      zIndex: 1100,
      padding: '1rem'
    }}>
      <div style={{
        backgroundColor: '#ffffff',
        borderRadius: '16px',
        width: '100%',
        maxWidth: '900px',
        maxHeight: '90vh',
        overflowY: 'auto',
        boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.25)',
        display: 'flex',
        flexDirection: 'column'
      }}>
        {/* Modal Header */}
        <div style={{
          padding: '1.15rem 1.5rem',
          borderBottom: '1px solid #e2e8f0',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '0.75rem',
          flexWrap: 'wrap',
          background: 'linear-gradient(to right, #f8fafc, #f1f5f9)',
          borderTopLeftRadius: '16px',
          borderTopRightRadius: '16px'
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
            <div style={{ width: '40px', height: '40px', borderRadius: '10px', backgroundColor: '#8b5a2b', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#ffffff' }}>
              <FileText size={21} />
            </div>
            <div>
              <h3 style={{ margin: 0, fontSize: '1.15rem', fontWeight: 800, color: '#0f172a' }}>
                Monthly Contractor Store Bill Statement
              </h3>
              <p style={{ margin: 0, fontSize: '0.82rem', color: '#64748b' }}>
                Contractor: <strong>{contractor.full_name || contractor.username}</strong>
                {billingData?.production_unit?.name && (
                  <span> &bull; Factory: <strong>{billingData.production_unit.name}</strong></span>
                )}
              </p>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
            <button
              type="button"
              onClick={() => handleExport('pdf')}
              disabled={loading || !!downloading || !billingData}
              style={{ padding: '0.45rem 0.85rem', borderRadius: '8px', border: 'none', backgroundColor: '#8b5a2b', color: '#ffffff', fontWeight: 700, fontSize: '0.8rem', cursor: loading || !billingData ? 'not-allowed' : 'pointer', display: 'flex', alignItems: 'center', gap: '5px', opacity: loading || !billingData ? 0.6 : 1 }}
            >
              <Download size={14} /> {downloading === 'pdf' ? 'Generating...' : 'PDF Bill'}
            </button>
            <button
              type="button"
              onClick={() => handleExport('xlsx')}
              disabled={loading || !!downloading || !billingData}
              style={{ padding: '0.45rem 0.85rem', borderRadius: '8px', border: '1px solid #bbf7d0', backgroundColor: '#f0fdf4', color: '#15803d', fontWeight: 700, fontSize: '0.8rem', cursor: loading || !billingData ? 'not-allowed' : 'pointer', display: 'flex', alignItems: 'center', gap: '5px', opacity: loading || !billingData ? 0.6 : 1 }}
            >
              <FileSpreadsheet size={14} /> {downloading === 'xlsx' ? 'Exporting...' : 'Excel'}
            </button>
            <button
              type="button"
              onClick={handlePrint}
              disabled={loading || !billingData}
              style={{ padding: '0.45rem 0.85rem', borderRadius: '8px', border: '1px solid #cbd5e1', backgroundColor: '#ffffff', color: '#1e293b', fontWeight: 700, fontSize: '0.8rem', cursor: loading || !billingData ? 'not-allowed' : 'pointer', display: 'flex', alignItems: 'center', gap: '5px', opacity: loading || !billingData ? 0.6 : 1 }}
            >
              <Printer size={14} /> Print
            </button>
            <button
              type="button"
              onClick={onClose}
              style={{ background: 'none', border: 'none', color: '#94a3b8', cursor: 'pointer', padding: '6px', borderRadius: '8px' }}
            >
              <X size={20} />
            </button>
          </div>
        </div>

        {/* Filter Bar */}
        <div style={{
          padding: '0.85rem 1.5rem',
          backgroundColor: '#f8fafc',
          borderBottom: '1px solid #e2e8f0',
          display: 'flex',
          alignItems: 'center',
          gap: '1rem',
          flexWrap: 'wrap'
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
            <Building2 size={15} color="#8b5a2b" />
            <span style={{ fontSize: '0.82rem', fontWeight: 700, color: '#334155' }}>Factory Unit:</span>
            <select
              value={selectedUnit}
              onChange={(e) => setSelectedUnit(e.target.value)}
              style={{ padding: '0.4rem 0.65rem', borderRadius: '6px', border: '1px solid #cbd5e1', fontSize: '0.82rem', fontWeight: 600, backgroundColor: '#ffffff', color: '#0f172a' }}
            >
              <option value="auto">Auto (Contractor&apos;s Unit)</option>
              <option value="all">All Units Combined</option>
              {units.map((u) => (
                <option key={u.id} value={u.id}>{u.name} ({u.unit_code})</option>
              ))}
            </select>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
            <Calendar size={15} color="#8b5a2b" />
            <span style={{ fontSize: '0.82rem', fontWeight: 700, color: '#334155' }}>Month:</span>
            <select
              value={availableMonths.some(m => m.value === month || m.legacy === month) ? (availableMonths.find(m => m.value === month || m.legacy === month)?.value) : (month === 'all' ? 'all' : 'custom')}
              onChange={(e) => { if (e.target.value !== 'custom') setMonth(e.target.value); }}
              style={{ padding: '0.4rem 0.65rem', borderRadius: '6px', border: '1px solid #cbd5e1', fontSize: '0.82rem', fontWeight: 600, backgroundColor: '#ffffff', color: '#0f172a' }}
            >
              <option value="all">All Time</option>
              {availableMonths.map(m => (
                <option key={m.value} value={m.value}>{m.label} ({m.legacy})</option>
              ))}
              {month !== 'all' && !availableMonths.some(m => m.value === month || m.legacy === month) && (
                <option value="custom">{billingData?.month_label || month}</option>
              )}
            </select>
            <input
              type="month"
              value={monthInputValue}
              onChange={(e) => { if (e.target.value) setMonth(e.target.value); }}
              style={{ padding: '0.35rem 0.5rem', borderRadius: '6px', border: '1px solid #cbd5e1', fontSize: '0.8rem', fontWeight: 600 }}
            />
          </div>
        </div>

        {/* Printable Statement Content */}
        <div style={{ padding: '1.35rem 1.5rem' }} ref={printRef}>
          <div style={{ textAlign: 'center', marginBottom: '1.15rem', borderBottom: '2px solid #e2e8f0', paddingBottom: '0.85rem' }}>
            <h2 style={{ margin: 0, fontSize: '1.35rem', color: '#0f172a', fontWeight: 800 }}>PINKCITY ENTERPRISES</h2>
            <h4 style={{ margin: '4px 0 0 0', fontSize: '0.95rem', color: '#64748b', fontWeight: 600 }}>
              STORE MATERIAL DEDUCTION BILL STATEMENT &mdash; {(billingData?.month_label || month || 'ALL TIME').toUpperCase()}
            </h4>
            <p style={{ margin: '4px 0 0 0', fontSize: '0.84rem', color: '#8b5a2b', fontWeight: 700 }}>
              Factory Unit: {billingData?.production_unit?.name ? `${billingData.production_unit.name} (${billingData.production_unit.unit_code})` : 'All Units'}
            </p>
          </div>

          {billingData && billingData.unassigned_issues_count > 0 && billingData.unit_scope === 'single' && (
            <div style={{ backgroundColor: '#fffbeb', border: '1px solid #fef3c7', borderRadius: '8px', padding: '0.7rem 1rem', marginBottom: '1rem', display: 'flex', alignItems: 'center', gap: '8px', color: '#b45309', fontSize: '0.82rem' }}>
              <AlertTriangle size={16} style={{ flexShrink: 0 }} />
              <span>
                Found {billingData.unassigned_issues_count} issue(s) without an assigned Factory Unit. Switch Factory Unit to &quot;All Units Combined&quot; to include them.
              </span>
            </div>
          )}

          {/* Contractor & Total Card */}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem', marginBottom: '1.25rem', backgroundColor: '#f8fafc', padding: '0.9rem 1rem', borderRadius: '10px', border: '1px solid #e2e8f0' }}>
            <div>
              <div style={{ fontSize: '0.78rem', color: '#64748b' }}>Contractor:</div>
              <div style={{ fontSize: '1rem', fontWeight: 800, color: '#0f172a' }}>{contractor.full_name || contractor.username}</div>
              <div style={{ fontSize: '0.8rem', color: '#475569' }}>Phone: {contractor.phone || 'N/A'}</div>
            </div>
            <div style={{ textAlign: 'right' }}>
              <div style={{ fontSize: '0.78rem', color: '#64748b' }}>Net Material Deduction Total:</div>
              <div style={{ fontSize: '1.35rem', fontWeight: 900, color: '#c2410c' }}>{fmtMoney(totalChargeable)}</div>
              <div style={{ fontSize: '0.75rem', color: '#64748b' }}>{chargeableItems.length} chargeable issue(s)</div>
            </div>
          </div>

          {loading ? (
            <div style={{ padding: '2.5rem', textAlign: 'center', color: '#64748b' }}>Loading bill statement...</div>
          ) : error ? (
            <div style={{ padding: '1.5rem', textAlign: 'center', backgroundColor: '#fef2f2', borderRadius: '8px', color: '#dc2626' }}>{error}</div>
          ) : chargeableItems.length > 0 || nonChargeableSummary.length > 0 ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
              {/* 1. Consolidated Item-wise Summary */}
              {chargeableSummary.length > 0 && (
                <div>
                  <h4 style={{ margin: '0 0 0.5rem 0', fontSize: '0.9rem', fontWeight: 800, color: '#9a3412' }}>
                    1. Consolidated Item-wise Total Summary (Chargeable Deduction)
                  </h4>
                  <div style={{ borderRadius: '8px', border: '1px solid #fed7aa', overflow: 'hidden' }}>
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.82rem' }}>
                      <thead style={{ backgroundColor: '#fff7ed', borderBottom: '1px solid #fed7aa' }}>
                        <tr>
                          <th style={{ padding: '0.55rem 0.7rem', textAlign: 'left', color: '#9a3412' }}>#</th>
                          <th style={{ padding: '0.55rem 0.7rem', textAlign: 'left', color: '#9a3412' }}>Item Name</th>
                          <th style={{ padding: '0.55rem 0.7rem', textAlign: 'center', color: '#9a3412' }}>Unit</th>
                          <th style={{ padding: '0.55rem 0.7rem', textAlign: 'right', color: '#9a3412' }}>Rate (₹)</th>
                          <th style={{ padding: '0.55rem 0.7rem', textAlign: 'right', color: '#9a3412' }}>Total Qty</th>
                          <th style={{ padding: '0.55rem 0.7rem', textAlign: 'right', color: '#9a3412' }}>Total Amount (₹)</th>
                        </tr>
                      </thead>
                      <tbody>
                        {chargeableSummary.map((r, idx) => (
                          <tr key={idx} style={{ borderBottom: '1px solid #f1f5f9' }}>
                            <td style={{ padding: '0.5rem 0.7rem', color: '#64748b' }}>{idx + 1}</td>
                            <td style={{ padding: '0.5rem 0.7rem', fontWeight: 700 }}>{r.item_name}</td>
                            <td style={{ padding: '0.5rem 0.7rem', textAlign: 'center' }}>{r.unit}</td>
                            <td style={{ padding: '0.5rem 0.7rem', textAlign: 'right' }}>{fmtMoney(r.rate)}</td>
                            <td style={{ padding: '0.5rem 0.7rem', textAlign: 'right', fontWeight: 700 }}>{fmtQty(r.total_qty)}</td>
                            <td style={{ padding: '0.5rem 0.7rem', textAlign: 'right', fontWeight: 800, color: '#c2410c' }}>{fmtMoney(r.total_amount)}</td>
                          </tr>
                        ))}
                        <tr style={{ backgroundColor: '#fff7ed', fontWeight: 800, borderTop: '2px solid #fed7aa' }}>
                          <td colSpan={5} style={{ padding: '0.65rem 0.7rem', textAlign: 'right', color: '#9a3412' }}>TOTAL DEDUCTION:</td>
                          <td style={{ padding: '0.65rem 0.7rem', textAlign: 'right', color: '#c2410c', fontSize: '0.95rem' }}>{fmtMoney(totalChargeable)}</td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* 2. Date-wise Issue Breakdown */}
              {chargeableItems.length > 0 && (
                <div>
                  <h4 style={{ margin: '0 0 0.5rem 0', fontSize: '0.9rem', fontWeight: 800, color: '#334155' }}>
                    2. Date-wise Issue Breakdown (Chargeable)
                  </h4>
                  <div style={{ borderRadius: '8px', border: '1px solid #e2e8f0', overflow: 'hidden' }}>
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.8rem' }}>
                      <thead style={{ backgroundColor: '#f8fafc', borderBottom: '1px solid #e2e8f0' }}>
                        <tr>
                          <th style={{ padding: '0.5rem 0.65rem', textAlign: 'left', color: '#334155' }}>Date</th>
                          <th style={{ padding: '0.5rem 0.65rem', textAlign: 'left', color: '#334155' }}>Voucher</th>
                          <th style={{ padding: '0.5rem 0.65rem', textAlign: 'left', color: '#334155' }}>Worker</th>
                          <th style={{ padding: '0.5rem 0.65rem', textAlign: 'left', color: '#334155' }}>Store Item</th>
                          <th style={{ padding: '0.5rem 0.65rem', textAlign: 'right', color: '#334155' }}>Qty</th>
                          <th style={{ padding: '0.5rem 0.65rem', textAlign: 'right', color: '#334155' }}>Rate (₹)</th>
                          <th style={{ padding: '0.5rem 0.65rem', textAlign: 'right', color: '#334155' }}>Amount (₹)</th>
                        </tr>
                      </thead>
                      <tbody>
                        {chargeableItems.map((item, idx) => (
                          <tr key={idx} style={{ borderBottom: '1px solid #f1f5f9' }}>
                            <td style={{ padding: '0.5rem 0.65rem', fontWeight: 600 }}>{fmtDate(item.issue_date)}</td>
                            <td style={{ padding: '0.5rem 0.65rem', color: '#475569' }}>{item.voucher_no}</td>
                            <td style={{ padding: '0.5rem 0.65rem' }}>{item.contractor_person_name || 'Self'}</td>
                            <td style={{ padding: '0.5rem 0.65rem', fontWeight: 600 }}>{item.item_name}</td>
                            <td style={{ padding: '0.5rem 0.65rem', textAlign: 'right' }}>{fmtQty(item.qty)} {item.unit}</td>
                            <td style={{ padding: '0.5rem 0.65rem', textAlign: 'right' }}>{fmtMoney(item.rate)}</td>
                            <td style={{ padding: '0.5rem 0.65rem', textAlign: 'right', fontWeight: 700, color: '#c2410c' }}>{fmtMoney(item.chargeable_total)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* 3. Non-Chargeable Reference Section */}
              {nonChargeableSummary.length > 0 && (
                <div>
                  <h4 style={{ margin: '0 0 0.5rem 0', fontSize: '0.88rem', fontWeight: 800, color: '#15803d' }}>
                    3. Non-Chargeable Material Reference (₹0.00 Deducted)
                  </h4>
                  <div style={{ borderRadius: '8px', border: '1px solid #bbf7d0', overflow: 'hidden' }}>
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.8rem' }}>
                      <thead style={{ backgroundColor: '#f0fdf4', borderBottom: '1px solid #bbf7d0' }}>
                        <tr>
                          <th style={{ padding: '0.5rem 0.65rem', textAlign: 'left', color: '#15803d' }}>Item Name</th>
                          <th style={{ padding: '0.5rem 0.65rem', textAlign: 'center', color: '#15803d' }}>Unit</th>
                          <th style={{ padding: '0.5rem 0.65rem', textAlign: 'right', color: '#15803d' }}>Total Qty</th>
                          <th style={{ padding: '0.5rem 0.65rem', textAlign: 'right', color: '#15803d' }}>Deduction</th>
                        </tr>
                      </thead>
                      <tbody>
                        {nonChargeableSummary.map((r, idx) => (
                          <tr key={idx} style={{ borderBottom: '1px solid #f1f5f9' }}>
                            <td style={{ padding: '0.5rem 0.65rem', fontWeight: 600 }}>{r.item_name}</td>
                            <td style={{ padding: '0.5rem 0.65rem', textAlign: 'center' }}>{r.unit}</td>
                            <td style={{ padding: '0.5rem 0.65rem', textAlign: 'right', fontWeight: 700 }}>{fmtQty(r.total_qty)}</td>
                            <td style={{ padding: '0.5rem 0.65rem', textAlign: 'right', color: '#16a34a', fontWeight: 700 }}>₹0.00 (Free)</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div style={{ padding: '2rem', textAlign: 'center', backgroundColor: '#f8fafc', borderRadius: '8px', color: '#94a3b8' }}>
              No store issues found for this contractor in {billingData?.month_label || month || 'the selected period'}.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
