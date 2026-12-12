import React, { useMemo } from 'react';
import {
  RotateCcw, Search, X, Layers
} from 'lucide-react';
import CustomSelect from './CustomSelect';
import SearchableSelect from './SearchableSelect';
import OrderBySelect from './OrderBySelect';

const formatCurrency = (val) =>
  `₹ ${Number(val || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const formatQty = (val) => {
  const num = Number(val || 0);
  if (Math.abs(num - Math.round(num)) < 1e-6) {
    return Math.round(num).toLocaleString('en-IN');
  }
  return num.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 3 });
};

export function MaterialInSummaryBadges({
  summaryData = null,
  loadingSummary = false,
  itemFilter = '',
}) {
  const summary = summaryData?.summary || null;
  const qtyByUnit = useMemo(() => summary?.qty_by_unit || [], [summary]);

  const qtySummaryLabel = useMemo(() => {
    if (!summary || summary.total_entries === 0) return '0';
    if (summary.single_unit) {
      return `${formatQty(summary.total_qty)} ${summary.single_unit}`;
    }
    if (qtyByUnit.length === 0) return '0';
    const topUnits = qtyByUnit.slice(0, 2).map((q) => `${formatQty(q.total_qty)} ${q.unit}`);
    if (qtyByUnit.length > 2) {
      topUnits.push(`+${qtyByUnit.length - 2} more`);
    }
    return topUnits.join(' · ');
  }, [summary, qtyByUnit]);

  const qtyFullTooltip = useMemo(
    () => qtyByUnit.map((q) => `${formatQty(q.total_qty)} ${q.unit}`).join('\n'),
    [qtyByUnit]
  );

  if (loadingSummary && !summary) {
    return (
      <span style={{ fontSize: '0.74rem', color: '#15803d', fontWeight: 600 }}>
        Updating totals...
      </span>
    );
  }

  if (!summary) return null;

  return (
    <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap' }}>
      <span
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: '4px',
          padding: '2px 8px',
          borderRadius: '999px',
          backgroundColor: '#ffffff',
          border: '1px solid #bbf7d0',
          fontSize: '0.73rem',
          fontWeight: 700,
          color: '#334155',
          whiteSpace: 'nowrap',
        }}
      >
        <Layers size={12} color="#16a34a" />
        {summary.total_entries} {summary.total_entries === 1 ? 'entry' : 'entries'} · {summary.unique_bills} {summary.unique_bills === 1 ? 'bill' : 'bills'}
      </span>

      {summary.total_entries > 0 && (
        <span
          title={qtyFullTooltip}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            padding: '2px 8px',
            borderRadius: '999px',
            backgroundColor: '#eff6ff',
            border: '1px solid #bfdbfe',
            fontSize: '0.73rem',
            fontWeight: 700,
            color: '#1d4ed8',
            whiteSpace: 'nowrap',
          }}
        >
          Qty: {qtySummaryLabel}
        </span>
      )}

      {itemFilter && summary.total_entries > 0 && summary.avg_rate !== null && (
        <span
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            padding: '2px 8px',
            borderRadius: '999px',
            backgroundColor: '#fff7ed',
            border: '1px solid #fed7aa',
            fontSize: '0.73rem',
            fontWeight: 700,
            color: '#9a3412',
            whiteSpace: 'nowrap',
          }}
        >
          {summary.min_rate !== null && summary.max_rate !== null && summary.min_rate !== summary.max_rate
            ? `Avg ${formatCurrency(summary.avg_rate)}`
            : `Rate ${formatCurrency(summary.avg_rate)}`}
        </span>
      )}

      <span
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          padding: '2px 9px',
          borderRadius: '999px',
          backgroundColor: '#166534',
          fontSize: '0.74rem',
          fontWeight: 800,
          color: '#ffffff',
          whiteSpace: 'nowrap',
        }}
      >
        {formatCurrency(summary.total_amount)}
      </span>
    </div>
  );
}

export default function StoreMaterialInFilterBar({
  monthFilter = 'all',
  onMonthChange,
  supplierFilter = '',
  onSupplierChange,
  itemFilter = '',
  onItemChange,
  searchQuery = '',
  onSearchChange,
  onClearSearch,
  orderValue = '-inward_date,-created_at',
  onOrderChange,
  orderOptions = [],
  onResetAll,
  summaryData = null,
  fallbackSuppliers = [],
  fallbackItems = [],
}) {
  const availableMonths = useMemo(
    () => summaryData?.available_months || [],
    [summaryData]
  );

  const monthOptions = useMemo(() => {
    const totalAllMonths = availableMonths.reduce((acc, m) => acc + (m.count || 0), 0);
    return [
      {
        value: 'all',
        label: 'All Months',
        badge: availableMonths.length > 0 ? String(totalAllMonths) : null,
      },
      ...availableMonths.map((m) => ({
        value: m.value,
        label: `${m.legacy} · ${m.label}`,
        badge: String(m.count ?? 0),
      })),
    ];
  }, [availableMonths]);

  const supplierOptions = useMemo(() => {
    const raw = summaryData?.suppliers || fallbackSuppliers || [];
    const mapped = raw.map((s) => {
      const count = s.entry_count ?? null;
      return {
        id: String(s.id),
        code: s.code || s.tally_short_code || '',
        name: s.name || 'Unnamed Supplier',
        badge: count !== null ? `${count}` : undefined,
        badgeTone: count > 0 ? 'active' : 'muted',
        sublabel: count !== null
          ? (count > 0 ? `Total: ${formatCurrency(s.total_amount)}` : 'No matching receipts')
          : undefined,
        description: `${s.name || ''} ${s.code || s.tally_short_code || ''} ${s.tally_ledger_name || ''}`,
      };
    });
    if (supplierFilter) {
      return [{ id: '', code: '', name: 'All Suppliers (Reset)' }, ...mapped];
    }
    return mapped;
  }, [summaryData, fallbackSuppliers, supplierFilter]);

  const itemOptions = useMemo(() => {
    const raw = summaryData?.items || fallbackItems || [];
    const mapped = raw.map((it) => {
      const count = it.entry_count ?? null;
      return {
        id: String(it.id),
        item_code: it.item_code || '',
        item_name: it.item_name || 'Unnamed Item',
        unit: it.unit || '',
        current_rate: it.current_rate ?? it.base_rate,
        badge: count !== null ? `${count}` : undefined,
        badgeTone: count > 0 ? 'active' : 'muted',
        sublabel: count !== null && count > 0
          ? `${formatQty(it.total_qty)} ${it.unit || ''} · ${formatCurrency(it.total_amount)}`
          : undefined,
        description: `${it.item_code || ''} ${it.item_name || ''} ${it.unit || ''}`,
      };
    });
    if (itemFilter) {
      return [{ id: '', item_code: '', item_name: 'All Items (Reset)' }, ...mapped];
    }
    return mapped;
  }, [summaryData, fallbackItems, itemFilter]);

  const hasActiveFilters = Boolean(
    (monthFilter && monthFilter !== 'all') ||
    supplierFilter ||
    itemFilter ||
    (searchQuery && searchQuery.trim())
  );

  return (
    <div
      style={{
        padding: '0.55rem 1rem',
        backgroundColor: '#f8fafc',
        borderBottom: '1px solid #e2e8f0',
      }}
    >
      <style>{`
        .mat-in-compact-navbar {
          display: flex;
          align-items: center;
          gap: 0.5rem;
          flex-wrap: wrap;
        }
        .mat-in-nav-search {
          flex: 1.25 1 200px;
          min-width: 170px;
          height: 38px;
          box-sizing: border-box;
          display: flex;
          align-items: center;
          gap: 0.45rem;
          background: #ffffff;
          border: 1.5px solid #cbd5e1;
          border-radius: 10px;
          padding: 0 0.7rem;
          transition: border-color 150ms ease, box-shadow 150ms ease;
        }
        .mat-in-nav-search:focus-within {
          border-color: #16a34a;
          box-shadow: 0 0 0 3px rgba(22, 163, 74, 0.12);
        }
        .mat-in-nav-month {
          flex: 0.85 1 160px;
          min-width: 150px;
        }
        .mat-in-nav-supplier {
          flex: 1 1 185px;
          min-width: 165px;
        }
        .mat-in-nav-item {
          flex: 1.15 1 205px;
          min-width: 175px;
        }
        .mat-in-nav-sort {
          flex: 0 0 158px;
        }
        @media (max-width: 640px) {
          .mat-in-nav-search,
          .mat-in-nav-month,
          .mat-in-nav-supplier,
          .mat-in-nav-item,
          .mat-in-nav-sort {
            flex: 1 1 100%;
            width: 100%;
          }
        }
      `}</style>

      <div className="mat-in-compact-navbar">
        {/* Search within Material In */}
        <div className="mat-in-nav-search">
          <Search size={15} color="#64748b" style={{ flexShrink: 0 }} />
          <input
            type="text"
            placeholder="Search voucher, bill, supplier, item..."
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            style={{
              width: '100%',
              border: 'none',
              outline: 'none',
              background: 'transparent',
              fontSize: '0.83rem',
              color: '#0f172a',
            }}
          />
          {searchQuery && (
            <button
              type="button"
              onClick={onClearSearch}
              title="Clear search"
              aria-label="Clear search"
              style={{
                background: 'none',
                border: 'none',
                cursor: 'pointer',
                padding: '2px',
                display: 'flex',
                alignItems: 'center',
                color: '#94a3b8',
              }}
            >
              <X size={14} />
            </button>
          )}
        </div>

        {/* Month Filter */}
        <div className="mat-in-nav-month">
          <CustomSelect
            options={monthOptions}
            value={monthFilter || 'all'}
            onChange={(_, val) => onMonthChange(val || 'all')}
            placeholder="All Months"
            searchable={true}
            searchPlaceholder="Search month (e.g. Dec-26)..."
            maxHeight={280}
          />
        </div>

        {/* Supplier Filter */}
        <div className="mat-in-nav-supplier">
          <SearchableSelect
            options={supplierOptions}
            value={supplierFilter}
            onChange={(val) => onSupplierChange(val || '')}
            placeholder="All Suppliers"
            searchPlaceholder="Search supplier name..."
            idKey="id"
            codeKey="code"
            titleKey="name"
            clearable={true}
            pageSize={15}
            triggerStyle={{
              height: '38px',
              padding: '0 0.7rem',
              borderRadius: '10px',
              border: supplierFilter ? '1.5px solid #16a34a' : '1.5px solid #d6c7b2',
              backgroundColor: supplierFilter ? '#f0fdf4' : '#ffffff',
              boxShadow: '0 1px 2px rgba(0,0,0,0.04)',
            }}
          />
        </div>

        {/* Item Filter */}
        <div className="mat-in-nav-item">
          <SearchableSelect
            options={itemOptions}
            value={itemFilter}
            onChange={(val) => onItemChange(val || '')}
            placeholder="All Item Names"
            searchPlaceholder="Search item name or code..."
            idKey="id"
            codeKey="item_code"
            titleKey="item_name"
            clearable={true}
            pageSize={15}
            triggerStyle={{
              height: '38px',
              padding: '0 0.7rem',
              borderRadius: '10px',
              border: itemFilter ? '1.5px solid #16a34a' : '1.5px solid #d6c7b2',
              backgroundColor: itemFilter ? '#f0fdf4' : '#ffffff',
              boxShadow: '0 1px 2px rgba(0,0,0,0.04)',
            }}
          />
        </div>

        {/* Sort Order */}
        <div className="mat-in-nav-sort">
          <OrderBySelect
            value={orderValue}
            onChange={onOrderChange}
            options={orderOptions}
            width="100%"
          />
        </div>

        {/* Compact Clear button (only when filters/search active) */}
        {hasActiveFilters && (
          <button
            type="button"
            onClick={onResetAll}
            title="Reset all filters and search"
            style={{
              height: '38px',
              padding: '0 0.75rem',
              borderRadius: '10px',
              border: '1px solid #fecaca',
              backgroundColor: '#fef2f2',
              color: '#dc2626',
              fontSize: '0.78rem',
              fontWeight: 700,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '4px',
              whiteSpace: 'nowrap',
              flexShrink: 0,
            }}
          >
            <RotateCcw size={13} /> Clear
          </button>
        )}
      </div>
    </div>
  );
}
