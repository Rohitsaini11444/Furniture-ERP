import React, { useEffect } from 'react';
import {
  X, ArrowDownRight, ArrowUpRight, Trash2, CheckCircle, Clock, FileText
} from 'lucide-react';
import { isStoreChargeable, formatContractorDisplay } from '../utils/formatters';

function formatDateTime(val) {
  if (!val) return '—';
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return String(val);
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatCurrency(val) {
  const num = parseFloat(val);
  if (Number.isNaN(num)) return '—';
  return `₹ ${num.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function DetailTile({ label, value, sub, fullWidth = false }) {
  return (
    <div style={{
      padding: '0.7rem 0.85rem',
      backgroundColor: '#f8fafc',
      borderRadius: '10px',
      border: '1px solid #e2e8f0',
      gridColumn: fullWidth ? '1 / -1' : undefined,
      minWidth: 0,
    }}>
      <div style={{
        fontSize: '0.69rem',
        fontWeight: 700,
        color: '#64748b',
        textTransform: 'uppercase',
        letterSpacing: '0.03em',
        marginBottom: '0.2rem',
      }}>
        {label}
      </div>
      <div style={{
        fontSize: '0.9rem',
        fontWeight: 700,
        color: '#0f172a',
        wordBreak: 'break-word',
      }}>
        {value || '—'}
      </div>
      {sub && (
        <div style={{ fontSize: '0.74rem', color: '#64748b', marginTop: '2px', wordBreak: 'break-word' }}>
          {sub}
        </div>
      )}
    </div>
  );
}

export default function StoreEntryDetailModal({
  isOpen,
  type,
  entry,
  onClose,
  canVoid = false,
  onVoid,
}) {
  useEffect(() => {
    if (!isOpen) return undefined;
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen || !entry) return null;

  const isMaterialIn = type === 'material-in';
  const theme = isMaterialIn
    ? {
        bg: '#f0fdf4',
        border: '#bbf7d0',
        accent: '#166534',
        valueColor: '#16a34a',
        iconBg: '#dcfce7',
        title: 'Material Inward Entry Details',
        Icon: ArrowDownRight,
      }
    : {
        bg: '#fff7ed',
        border: '#fed7aa',
        accent: '#9a3412',
        valueColor: '#ea580c',
        iconBg: '#ffedd5',
        title: 'Daily Issue Entry Details',
        Icon: ArrowUpRight,
      };

  const isCharge = !isMaterialIn && isStoreChargeable(entry.status);
  const issueQty = parseFloat(entry.qty) || 0;
  const issueRate = parseFloat(entry.rate) || 0;
  const hasCostSnapshot = !isMaterialIn && entry.cost_rate !== null && entry.cost_rate !== undefined && entry.cost_rate !== '';
  const costRate = hasCostSnapshot ? parseFloat(entry.cost_rate) : null;
  const profitPerUnit = hasCostSnapshot && isCharge ? issueRate - costRate : null;
  const profitTotal = profitPerUnit !== null ? profitPerUnit * issueQty : null;

  const tallyCompany = entry.computed_tally_company || entry.tally_company || '';
  const tallyVoucherNo = entry.tally_voucher_no || entry.computed_tally_voucher_no || '';
  const rawWorker = String(entry.contractor_person_name || '').trim();
  const displayContractor = formatContractorDisplay(entry.contractor_name, entry.contractor_person_name);

  return (
    <div
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={theme.title}
      style={{
        position: 'fixed',
        inset: 0,
        backgroundColor: 'rgba(15, 23, 42, 0.5)',
        backdropFilter: 'blur(2px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 1100,
        padding: '1rem',
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: '100%',
          maxWidth: '680px',
          maxHeight: '90vh',
          backgroundColor: '#ffffff',
          borderRadius: '16px',
          boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.25)',
          overflow: 'hidden',
          display: 'flex',
          flexDirection: 'column',
          animation: 'fadeIn 0.18s ease-out',
        }}
      >
        {/* Header */}
        <div style={{
          padding: '1rem 1.25rem',
          backgroundColor: theme.bg,
          borderBottom: `1px solid ${theme.border}`,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '1rem',
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', minWidth: 0 }}>
            <div style={{
              width: '38px',
              height: '38px',
              borderRadius: '10px',
              backgroundColor: theme.iconBg,
              color: theme.accent,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
            }}>
              <theme.Icon size={20} />
            </div>
            <div style={{ minWidth: 0 }}>
              <h3 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 800, color: '#0f172a' }}>
                {theme.title}
              </h3>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap', marginTop: '2px' }}>
                <span style={{ fontSize: '0.78rem', fontWeight: 700, color: theme.accent }}>
                  Voucher #{entry.voucher_no || '—'}
                </span>
                {isMaterialIn ? (
                  <span style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '3px',
                    padding: '2px 8px',
                    borderRadius: '999px',
                    fontSize: '0.7rem',
                    fontWeight: 700,
                    backgroundColor: entry.tally_exported ? '#dbeafe' : '#fef3c7',
                    color: entry.tally_exported ? '#1e40af' : '#92400e',
                  }}>
                    {entry.tally_exported ? <CheckCircle size={11} /> : <Clock size={11} />}
                    {entry.tally_exported ? 'Tally Exported' : 'Tally Pending'}
                  </span>
                ) : (
                  <span style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    padding: '2px 8px',
                    borderRadius: '999px',
                    fontSize: '0.7rem',
                    fontWeight: 700,
                    backgroundColor: isCharge ? '#ffedd5' : '#dcfce7',
                    color: isCharge ? '#c2410c' : '#15803d',
                  }}>
                    {isCharge ? 'Chargeable' : 'Non-Chargeable'}
                  </span>
                )}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close detail view"
            style={{
              width: '32px',
              height: '32px',
              borderRadius: '8px',
              border: '1px solid #cbd5e1',
              backgroundColor: '#ffffff',
              color: '#475569',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
            }}
          >
            <X size={16} />
          </button>
        </div>

        {/* Body */}
        <div style={{ padding: '1.15rem 1.25rem', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '1rem' }}>
          {/* Highlighted Summary Strip */}
          <div style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))',
            gap: '0.75rem',
            padding: '0.9rem 1rem',
            borderRadius: '12px',
            backgroundColor: theme.bg,
            border: `1px solid ${theme.border}`,
          }}>
            <div>
              <div style={{ fontSize: '0.7rem', fontWeight: 700, color: theme.accent, textTransform: 'uppercase' }}>
                {isMaterialIn ? 'Received Qty' : 'Issued Qty'}
              </div>
              <div style={{ fontSize: '1.15rem', fontWeight: 800, color: theme.valueColor, marginTop: '2px' }}>
                {entry.qty} <span style={{ fontSize: '0.82rem', fontWeight: 600 }}>{entry.unit}</span>
              </div>
            </div>
            <div>
              <div style={{ fontSize: '0.7rem', fontWeight: 700, color: theme.accent, textTransform: 'uppercase' }}>
                {isMaterialIn ? 'Bill Rate' : 'Issue Rate'}
              </div>
              <div style={{ fontSize: '1.15rem', fontWeight: 800, color: '#0f172a', marginTop: '2px' }}>
                {formatCurrency(isMaterialIn ? entry.bill_rate : entry.rate)}
              </div>
            </div>
            <div>
              <div style={{ fontSize: '0.7rem', fontWeight: 700, color: theme.accent, textTransform: 'uppercase' }}>
                {isMaterialIn ? 'Total Amount' : (isCharge ? 'Chargeable Total' : 'Non-Chargeable Total')}
              </div>
              <div style={{ fontSize: '1.15rem', fontWeight: 800, color: isMaterialIn ? '#16a34a' : (isCharge ? '#c2410c' : '#16a34a'), marginTop: '2px' }}>
                {formatCurrency(isMaterialIn ? entry.total_amount : (isCharge ? entry.chargeable_total : entry.non_chargeable_total))}
              </div>
            </div>
          </div>

          {/* Detail Grid */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '0.7rem' }}>
            {isMaterialIn ? (
              <>
                <DetailTile
                  label="Inward Date"
                  value={entry.inward_date || '—'}
                  sub={entry.month_year ? `Period: ${entry.month_year}` : null}
                />
                <DetailTile
                  label="Supplier Bill / Invoice #"
                  value={entry.bill_no || '—'}
                  sub={entry.bill_date ? `Bill Date: ${entry.bill_date}` : null}
                />
                <DetailTile
                  label="Supplier"
                  value={entry.supplier_name || '—'}
                  sub={
                    [entry.supplier_short_code && `Code: ${entry.supplier_short_code}`, entry.supplier_tally_ledger && `Ledger: ${entry.supplier_tally_ledger}`]
                      .filter(Boolean)
                      .join(' • ') || null
                  }
                />
                <DetailTile
                  label="Item"
                  value={entry.item_name || '—'}
                  sub={
                    [
                      entry.item_code && `Code: ${entry.item_code}`,
                      entry.item_tally_name && entry.item_tally_name !== entry.item_name && `Tally: ${entry.item_tally_name}`,
                      entry.item_tally_unit && entry.item_tally_unit !== entry.unit && `Tally Unit: ${entry.item_tally_unit}`,
                    ]
                      .filter(Boolean)
                      .join(' • ') || null
                  }
                />
                <DetailTile
                  label="Factory Unit"
                  value={entry.production_unit_name || '—'}
                  sub={entry.unit_tally_godown ? `Tally Godown: ${entry.unit_tally_godown}` : null}
                />
                <DetailTile
                  label="Tally PO Number"
                  value={entry.tally_po_no || '—'}
                  sub={
                    [tallyCompany, entry.tally_po_due_date && `Due: ${entry.tally_po_due_date}`]
                      .filter(Boolean)
                      .join(' • ') || null
                  }
                />
                <DetailTile
                  label="Tally Voucher No."
                  value={tallyVoucherNo || '—'}
                  sub={entry.tally_exported_at ? `Exported: ${formatDateTime(entry.tally_exported_at)}` : (entry.tally_exported ? 'Exported' : 'Pending Export')}
                />
                {entry.purchase_request_no && (
                  <DetailTile
                    label="Purchase Request #"
                    value={entry.purchase_request_no}
                  />
                )}
                <DetailTile
                  label="Received By"
                  value={entry.received_by_name || '—'}
                  sub={`Recorded: ${formatDateTime(entry.created_at)}`}
                />
              </>
            ) : (
              <>
                <DetailTile
                  label="Issue Date"
                  value={entry.issue_date || '—'}
                  sub={entry.month_year ? `Period: ${entry.month_year}` : null}
                />
                <DetailTile
                  label="Contractor (Worker)"
                  value={displayContractor}
                  sub={rawWorker && rawWorker.toLowerCase() !== 'self' && displayContractor === (entry.contractor_name || '').trim() ? `Worker: ${rawWorker}` : null}
                />
                <DetailTile
                  label="Item"
                  value={entry.item_name || '—'}
                  sub={entry.item_code ? `Code: ${entry.item_code}` : null}
                />
                <DetailTile
                  label="Factory Unit"
                  value={entry.production_unit_name || '—'}
                />
                <DetailTile
                  label="Chargeable Total"
                  value={parseFloat(entry.chargeable_total) > 0 ? formatCurrency(entry.chargeable_total) : '₹ 0.00'}
                  sub={isCharge ? 'Deducted from contractor bill' : 'Not deducted'}
                />
                <DetailTile
                  label="Non-Chargeable Total"
                  value={parseFloat(entry.non_chargeable_total) > 0 ? formatCurrency(entry.non_chargeable_total) : '₹ 0.00'}
                  sub={!isCharge ? 'Company store expense (ref value)' : '—'}
                />
                {hasCostSnapshot && (
                  <DetailTile
                    label="Cost Snapshot (Internal)"
                    value={formatCurrency(costRate)}
                    sub={
                      profitPerUnit !== null
                        ? `Margin: ${profitPerUnit >= 0 ? '+' : ''}₹ ${profitPerUnit.toFixed(2)}/unit (${profitTotal >= 0 ? '+' : ''}₹ ${profitTotal.toFixed(2)} total)`
                        : 'Reference purchase cost at issue time'
                    }
                  />
                )}
                <DetailTile
                  label="Issued By"
                  value={entry.issued_by_name || '—'}
                  sub={`Recorded: ${formatDateTime(entry.created_at)}`}
                />
              </>
            )}
          </div>

          {/* Remarks */}
          <div style={{
            padding: '0.8rem 0.95rem',
            backgroundColor: '#f8fafc',
            borderRadius: '10px',
            border: '1px solid #e2e8f0',
          }}>
            <div style={{
              display: 'flex',
              alignItems: 'center',
              gap: '5px',
              fontSize: '0.7rem',
              fontWeight: 700,
              color: '#64748b',
              textTransform: 'uppercase',
              marginBottom: '0.3rem',
            }}>
              <FileText size={12} /> Remarks / Notes
            </div>
            <div style={{ fontSize: '0.86rem', color: entry.remark ? '#1e293b' : '#94a3b8', whiteSpace: 'pre-wrap' }}>
              {entry.remark || 'No remarks recorded.'}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div style={{
          padding: '0.85rem 1.25rem',
          borderTop: '1px solid #e2e8f0',
          backgroundColor: '#f8fafc',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '0.75rem',
          flexWrap: 'wrap',
        }}>
          <div>
            {canVoid && onVoid && (
              <button
                type="button"
                onClick={() => onVoid(entry)}
                style={{
                  padding: '0.48rem 0.9rem',
                  borderRadius: '8px',
                  border: '1px solid #fecaca',
                  backgroundColor: '#fef2f2',
                  color: '#dc2626',
                  fontWeight: 700,
                  fontSize: '0.82rem',
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '5px',
                }}
              >
                <Trash2 size={14} /> Void Voucher
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            style={{
              padding: '0.5rem 1.15rem',
              borderRadius: '8px',
              border: '1px solid #cbd5e1',
              backgroundColor: '#ffffff',
              color: '#0f172a',
              fontWeight: 700,
              fontSize: '0.84rem',
              cursor: 'pointer',
            }}
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
