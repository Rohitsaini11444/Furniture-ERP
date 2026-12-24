/**
 * Strict Quantity Formatter & Unit Validation Helpers:
 * - Pcs / Nos / Items / Pieces / Set / Unit / Box / Pair: Integer only (0 decimal places) -> 10 pcs
 * - Ft / Ft² / Mtr: 2 decimal places (.00) -> 9.00 ft²
 * - Kg / Kgs: 3 decimal places (.000) -> 12.500 kgs
 */
export const STORE_UNIT_OPTIONS = [
  { value: 'No.', label: 'No. (Numbers / Pcs)' },
  { value: 'Mtr', label: 'Mtr (Meters)' },
  { value: 'Kg.', label: 'Kg. (Kilograms)' },
  { value: 'Ltr.', label: 'Ltr. (Litres)' },
  { value: 'Pkt', label: 'Pkt (Packets)' },
  { value: 'Box', label: 'Box (Boxes)' },
  { value: 'Roll', label: 'Roll (Rolls)' },
  { value: 'Set', label: 'Set (Sets)' },
  { value: 'Pair', label: 'Pair (Pairs)' },
  { value: 'Bundle', label: 'Bundle (Bundles)' },
  { value: 'Nos', label: 'Nos (Numbers)' },
];

const LEGACY_STORE_UNIT_MAP = {
  pcs: 'No.',
  pc: 'No.',
  piece: 'No.',
  pieces: 'No.',
  meter: 'Mtr',
  meters: 'Mtr',
};

export function normalizeStoreUnit(unit) {
  const raw = String(unit || '').trim();
  if (!raw) return 'No.';
  return LEGACY_STORE_UNIT_MAP[raw.toLowerCase()] || raw;
}

export const WHOLE_NUMBER_UNITS = new Set([
  'pcs', 'pc', 'piece', 'pieces',
  'nos', 'no', 'no.',
  'item', 'items',
  'set', 'sets',
  'unit', 'units',
  'pair', 'pairs',
  'box', 'boxes',
  'ctn', 'ctns',
]);

export function isWholeNumberUnit(unit = 'pcs') {
  const u = (unit || 'pcs').toLowerCase().trim();
  if (!u) return true;
  return WHOLE_NUMBER_UNITS.has(u);
}

export function isWholeNumberValue(val) {
  if (val === null || val === undefined) return true;
  const str = String(val).trim();
  if (!str) return true;
  const num = Number(str);
  return Number.isFinite(num) && Number.isInteger(num);
}

export function normalizeQtyForInput(val, unit = 'pcs') {
  if (val === null || val === undefined || val === '') return '';
  const num = Number(val);
  if (isWholeNumberUnit(unit) && Number.isFinite(num) && Number.isInteger(num)) {
    return String(Math.trunc(num));
  }
  return String(val);
}

export function blockDecimalKeyDown(e, unit = 'pcs') {
  if (!isWholeNumberUnit(unit)) return;
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (['.', ',', 'e', 'E', '+', '-'].includes(e.key)) {
    e.preventDefault();
  }
}

export function fmtQty(qty, unit = 'pcs') {
  if (qty === null || qty === undefined || qty === '' || isNaN(qty)) return '0';
  const val = parseFloat(qty);
  const u = (unit || '').toLowerCase().trim();

  if (isWholeNumberUnit(u)) {
    if (Number.isInteger(val)) {
      return val.toLocaleString('en-IN');
    }
    return val.toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
  }

  if (['kg', 'kgs', 'kg.', 'kgs.'].includes(u)) {
    return val.toLocaleString('en-IN', { minimumFractionDigits: 3, maximumFractionDigits: 3 });
  }

  // Default: 2 decimals for ft, ft², mtr, etc.
  return val.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function fmtQtyWithUnit(qty, unit = 'pcs') {
  return `${fmtQty(qty, unit)} ${unit}`;
}

export function extractApiErrorMessage(err, fallbackMsg = 'Operation failed. Please try again.') {
  if (!err || !err.response) {
    return err?.message || 'Network or connection error occurred. Please try again.';
  }
  const data = err.response.data;
  if (!data) {
    return `${fallbackMsg} (Status ${err.response.status || 'Error'})`;
  }
  if (typeof data === 'string') {
    if (data.trim().startsWith('<')) {
      return `${fallbackMsg} (Server Error ${err.response.status || 500})`;
    }
    return data;
  }
  if (Array.isArray(data)) {
    return data.map(item => (typeof item === 'string' ? item : JSON.stringify(item))).join('\n') || fallbackMsg;
  }
  if (typeof data === 'object') {
    if (Array.isArray(data.item_errors) && data.item_errors.length > 0) {
      const msgs = data.item_errors.map(e => e?.message).filter(Boolean);
      if (msgs.length > 0) return msgs.join('\n');
    }
    if (data.detail) {
      return Array.isArray(data.detail) ? data.detail.join('\n') : String(data.detail);
    }
    if (data.error) {
      return Array.isArray(data.error) ? data.error.join('\n') : String(data.error);
    }
    if (data.message) {
      return Array.isArray(data.message) ? data.message.join('\n') : String(data.message);
    }
    if (data.non_field_errors) {
      return Array.isArray(data.non_field_errors) ? data.non_field_errors.join('\n') : String(data.non_field_errors);
    }

    const errorList = [];
    for (const [key, val] of Object.entries(data)) {
      if (key === 'items' && Array.isArray(val)) {
        val.forEach((itemErr, idx) => {
          if (typeof itemErr === 'object' && itemErr !== null) {
            for (const [fName, fVal] of Object.entries(itemErr)) {
              const msg = Array.isArray(fVal) ? fVal.join(' ') : String(fVal);
              const label = fName === 'quantity' ? 'Quantity' : fName === 'rate' ? 'Rate' : fName === 'description' ? 'Description' : fName;
              errorList.push(`Line Item #${idx + 1} (${label}): ${msg}`);
            }
          } else if (itemErr) {
            errorList.push(`Line Item #${idx + 1}: ${Array.isArray(itemErr) ? itemErr.join(' ') : String(itemErr)}`);
          }
        });
      } else if (key === 'errors' && typeof val === 'object' && val !== null) {
        for (const [subKey, subVal] of Object.entries(val)) {
          const msg = Array.isArray(subVal) ? subVal.join(' ') : String(subVal);
          errorList.push(`${subKey}: ${msg}`);
        }
      } else {
        const msg = Array.isArray(val) ? val.join(' ') : (typeof val === 'object' && val !== null ? JSON.stringify(val) : String(val));
        const label = key === 'po_number' ? 'PO Number'
          : key === 'po_date' ? 'PO Date'
          : key === 'due_date' ? 'Due Date'
          : key === 'supplier' ? 'Supplier'
          : key === 'supplier_invoice_no' ? 'Supplier Invoice No.'
          : key;
        errorList.push(`${label}: ${msg}`);
      }
    }
    return errorList.join('\n') || fallbackMsg;
  }
  return fallbackMsg;
}

export const ALLOCATION_STATUS_STYLES = {
  fully_allocated: {
    color: '#15803d',
    labelColor: '#166534',
    bg: '#f0fdf4',
    border: '#bbf7d0',
  },
  partial: {
    color: '#d97706',
    labelColor: '#b45309',
    bg: '#fffbe6',
    border: '#ffe58f',
  },
  unassigned: {
    color: '#0284c7',
    labelColor: '#0369a1',
    bg: '#f0f9ff',
    border: '#bae6fd',
  },
};

export function getPiAllocationState({ remaining = 0, allocated = 0, total = 0 }) {
  const rem = Number(remaining) || 0;
  const alloc = Number(allocated) || 0;
  const tot = Number(total) || 0;
  if (rem <= 0 && (tot > 0 || alloc > 0)) {
    return { key: 'fully_allocated', ...ALLOCATION_STATUS_STYLES.fully_allocated };
  }
  if (alloc > 0) {
    return { key: 'partial', ...ALLOCATION_STATUS_STYLES.partial };
  }
  return { key: 'unassigned', ...ALLOCATION_STATUS_STYLES.unassigned };
}

const NON_CHARGEABLE_STATUSES = new Set([
  'non-charge',
  'free',
  'non_charge',
  'noncharge',
  'non-chargeable',
  'non chargeable',
  'non_chargeable',
]);

/**
 * Normalize backend/legacy store chargeability values ('charge', 'non-charge', 'free', etc.)
 * to canonical StoreItemStatus values ('charge' | 'non-charge').
 */
export function normalizeStoreChargeStatus(status) {
  const normalized = String(status || '').trim().toLowerCase();
  if (
    NON_CHARGEABLE_STATUSES.has(normalized) ||
    normalized.startsWith('non-') ||
    normalized.startsWith('non ')
  ) {
    return 'non-charge';
  }
  return 'charge';
}

export function isStoreChargeable(status) {
  return normalizeStoreChargeStatus(status) === 'charge';
}

export function getStoreChargeStatusDisplay(status) {
  const chargeable = isStoreChargeable(status);
  return {
    value: chargeable ? 'charge' : 'non-charge',
    isChargeable: chargeable,
    label: chargeable ? 'Chargeable' : 'Non-Chargeable',
    shortDetail: chargeable ? 'Debit' : 'Free / Store',
    modalLabel: chargeable ? 'Chargeable (Debit)' : 'Non-Chargeable (Free / Company)',
    bg: chargeable ? '#fff7ed' : '#f0fdf4',
    color: chargeable ? '#c2410c' : '#15803d',
    border: chargeable ? '#fed7aa' : '#bbf7d0',
  };
}

export function getStoreIssueRate(item) {
  if (!item) return 0;
  if (
    item.effective_issue_rate !== undefined &&
    item.effective_issue_rate !== null &&
    item.effective_issue_rate !== ''
  ) {
    const eff = parseFloat(item.effective_issue_rate);
    if (!Number.isNaN(eff)) return eff;
  }
  const cost = parseFloat(item.current_rate ?? item.base_rate ?? 0) || 0;
  if (isStoreChargeable(item.default_status)) {
    const sale = parseFloat(item.selling_rate);
    if (!Number.isNaN(sale) && sale > 0) return sale;
  }
  return cost;
}

export function getStoreSaleRateInfo(item) {
  const isChargeable = isStoreChargeable(item?.default_status);
  const costRate = parseFloat(item?.current_rate ?? item?.base_rate ?? 0) || 0;
  const rawSale = item?.selling_rate;
  const parsedSale = rawSale !== '' && rawSale !== null && rawSale !== undefined ? parseFloat(rawSale) : NaN;
  const hasCustomSellingRate = !Number.isNaN(parsedSale) && parsedSale > 0;
  const saleRate = isChargeable && hasCustomSellingRate ? parsedSale : costRate;
  const profit = saleRate - costRate;
  const marginPct = costRate > 0 ? (profit / costRate) * 100 : null;
  return {
    isChargeable,
    hasCustomSellingRate,
    costRate,
    saleRate,
    profit,
    marginPct,
    isLoss: isChargeable && hasCustomSellingRate && profit < 0,
  };
}

export function formatContractorDisplay(contractorName, workerName) {
  const contractor = String(contractorName || '').trim();
  let worker = String(workerName || '').trim();

  if (worker) {
    if (contractor) {
      const escaped = contractor.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const prefixRe = new RegExp(`^${escaped}\\s*-\\s*(?:worker\\s+)?`, 'i');
      if (prefixRe.test(worker)) {
        worker = worker.replace(prefixRe, '').trim();
      }
    }
    const lowerWorker = worker.toLowerCase();
    if (
      !worker ||
      lowerWorker === 'self' ||
      lowerWorker === 'none' ||
      lowerWorker === 'n/a' ||
      lowerWorker === '-' ||
      (contractor && lowerWorker === contractor.toLowerCase())
    ) {
      worker = '';
    }
  }

  if (contractor && worker) return `${contractor} (${worker})`;
  return contractor || worker || '—';
}

