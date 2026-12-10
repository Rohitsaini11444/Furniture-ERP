import React, { useEffect, useState, useRef, useMemo } from 'react';
import { useParams, useNavigate, useLocation } from 'react-router-dom';
import api from '../api/axios';
import { X, Search, ArrowLeft, ChevronRight, ChevronLeft, Download, ImageIcon, Package, FolderTree, FileSpreadsheet, AlertCircle, CheckCircle, Layers, FileText, Eye, Trash2, Copy, FileEdit, Palette, Shield, Gem, Scissors } from 'lucide-react';
import Pagination from '../components/Pagination';
import { TableSkeleton, CardSkeleton } from '../components/TableSkeleton';
import SearchableSelect from '../components/SearchableSelect';
import MultiSearchableSelect from '../components/MultiSearchableSelect';
import CustomFileUpload from '../components/CustomFileUpload';
import { OrderBySelect, ORDER_OPTIONS_DATE_PRODUCT } from '../components/OrderBySelect';
import CustomSelect from '../components/CustomSelect';
import { useLastVisitedItem } from '../hooks/useLastVisitedItem';
import useUnsavedChanges from '../hooks/useUnsavedChanges';
import UnsavedChangesModal from '../components/UnsavedChangesModal';
import { useDrafts } from '../context/DraftsContext';

// ─── Finish Categories Configuration for Buyer Masters ────────────────────────
const FINISH_CATEGORIES_CONFIG = {
  wood: { id: 'wood', label: 'Wood Finish', shortLabel: 'Wood', icon: Palette, color: '#9a5323', bg: '#fff2e2', border: '#e6ded3', placeholder: '-- Select Wood Finish --' },
  metal: { id: 'metal', label: 'Metal Finish', shortLabel: 'Metal', icon: Shield, color: '#334155', bg: '#f1f5f9', border: '#cbd5e1', placeholder: '-- Select Metal Finish --' },
  marble: { id: 'marble', label: 'Marble Finish', shortLabel: 'Marble', icon: Gem, color: '#047857', bg: '#ecfdf5', border: '#a7f3d0', placeholder: '-- Select Marble Finish --' },
  fabric: { id: 'fabric', label: 'Fabric Type', shortLabel: 'Fabric', icon: Scissors, color: '#7c3aed', bg: '#f5f3ff', border: '#ddd6fe', placeholder: '-- Select Fabric Type --' },
  plastic: { id: 'plastic', label: 'Plastic Type', shortLabel: 'Plastic', icon: Layers, color: '#0284c7', bg: '#f0f9ff', border: '#bae6fd', placeholder: '-- Select Plastic Type --' },
};

const detectFinishCategory = (finishName, options = []) => {
  if (!finishName) return 'wood';
  const trimmed = String(finishName).trim();
  const match = options.find(o => 
    (o.name && o.name.toLowerCase() === trimmed.toLowerCase()) || 
    o.id === trimmed || 
    (o.finish_code && o.finish_code.toLowerCase() === trimmed.toLowerCase())
  );
  if (match && match.category) return match.category;
  
  const lower = trimmed.toLowerCase();
  if (lower.includes('iron') || lower.includes('steel') || lower.includes('brass') || lower.includes('metal') || lower.includes('copper') || lower.includes('coating') || lower.includes('powder') || lower.includes('black')) return 'metal';
  if (lower.includes('marble') || lower.includes('stone') || lower.includes('granite') || lower.includes('travertine') || lower.includes('carrara')) return 'marble';
  if (lower.includes('fabric') || lower.includes('velvet') || lower.includes('linen') || lower.includes('cotton') || lower.includes('leatherette') || lower.includes('boucle') || lower.includes('chenille')) return 'fabric';
  if (lower.includes('plastic') || lower.includes('poly') || lower.includes('acrylic') || lower.includes('abs') || lower.includes('pvc') || lower.includes('hdpe') || lower.includes('nylon')) return 'plastic';
  return 'wood';
};

function SizeGroup({ label, prefix, values, onChange, errors = {} }) {
  return (
    <div className="size-group">
      <label className="form-label">{label}</label>
      <div className="size-inputs">
        {['length', 'breadth', 'height'].map(dim => {
          const fieldKey = `${prefix}_${dim}`;
          const hasErr = !!errors[fieldKey];
          return (
            <div key={dim} className="size-field">
              <span className="size-dim-label">{dim[0].toUpperCase()}</span>
              <input
                type="number"
                min="0"
                max="99999999.99"
                step="0.01"
                className="form-input"
                style={{
                  borderColor: hasErr ? '#dc2626' : undefined,
                  backgroundColor: hasErr ? '#fff5f5' : undefined
                }}
                placeholder={`${dim.charAt(0).toUpperCase() + dim.slice(1)} cm`}
                value={values[fieldKey] || ''}
                onChange={e => onChange(fieldKey, e.target.value)}
              />
            </div>
          );
        })}
      </div>
      {['length', 'breadth', 'height'].some(dim => errors[`${prefix}_${dim}`]) && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', marginTop: '4px' }}>
          {['length', 'breadth', 'height'].map(dim => {
            const fieldKey = `${prefix}_${dim}`;
            if (!errors[fieldKey]) return null;
            return (
              <div key={dim} style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#dc2626', fontSize: '0.78rem' }}>
                <AlertCircle size={13} style={{ flexShrink: 0 }} />
                <span>{dim.charAt(0).toUpperCase() + dim.slice(1)}: {errors[fieldKey]}</span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

const validateBuyerMaster = (data) => {
  const errs = {};

  // Buyer
  if (!data.buyer) {
    errs.buyer = 'Buyer selection is required.';
  }

  // Style No
  const styleNo = data.style_no !== null && data.style_no !== undefined ? String(data.style_no).trim() : '';
  if (!styleNo) {
    errs.style_no = 'Style No. is required.';
  } else if (styleNo.length > 100) {
    errs.style_no = 'Style No. cannot exceed 100 characters.';
  }

  // Buyer Code
  const buyerCode = data.buyer_code !== null && data.buyer_code !== undefined ? String(data.buyer_code).trim() : '';
  if (!buyerCode) {
    errs.buyer_code = 'Buyer code is required.';
  } else if (buyerCode.length > 50) {
    errs.buyer_code = 'Buyer code cannot exceed 50 characters.';
  }

  // Product Name
  const prodName = data.product_name !== null && data.product_name !== undefined ? String(data.product_name).trim() : '';
  if (!prodName) {
    errs.product_name = 'Product name is required.';
  } else if (prodName.length > 100) {
    errs.product_name = 'Product name cannot exceed 100 characters.';
  }

  // Helper for decimal fields
  const validateDecimal = (val, fieldName, label, maxWhole, maxDecimals, maxTotal) => {
    if (val === '' || val === null || val === undefined) return;
    const strVal = String(val).trim();
    if (!strVal) return;
    const num = Number(strVal);
    if (isNaN(num)) {
      errs[fieldName] = `${label} must be a valid number.`;
      return;
    }
    if (num < 0) {
      errs[fieldName] = `${label} cannot be negative.`;
      return;
    }
    const parts = strVal.split('.');
    const whole = parts[0].replace('-', '');
    const decimals = parts[1] || '';
    if (whole.length > maxWhole) {
      errs[fieldName] = `${label} cannot exceed ${maxWhole} digits before decimal.`;
    } else if (decimals.length > maxDecimals) {
      errs[fieldName] = `${label} cannot have more than ${maxDecimals} decimal places.`;
    } else if (whole.length + decimals.length > maxTotal) {
      errs[fieldName] = `${label} cannot exceed ${maxTotal} digits in total.`;
    }
  };

  // Price (USD) (max 10 whole, 2 decimals, max 12 total)
  validateDecimal(data.price_usd, 'price_usd', 'Price (USD)', 10, 2, 12);

  // Units
  if (data.units !== '' && data.units !== null && data.units !== undefined) {
    const uNum = Number(data.units);
    if (isNaN(uNum) || !Number.isInteger(uNum)) {
      errs.units = 'Units must be a valid whole number.';
    } else if (uNum < 0) {
      errs.units = 'Units cannot be negative.';
    }
  }

  // Dimensions (cm) (max 8 whole, 2 decimals, max 10 total)
  validateDecimal(data.size_length, 'size_length', 'Length', 8, 2, 10);
  validateDecimal(data.size_breadth, 'size_breadth', 'Breadth', 8, 2, 10);
  validateDecimal(data.size_height, 'size_height', 'Height', 8, 2, 10);

  // CBM (max 6 whole, 4 decimals, max 10 total)
  validateDecimal(data.cbm, 'cbm', 'CBM', 6, 4, 10);
  validateDecimal(data.total_cbm, 'total_cbm', 'Total CBM', 8, 4, 12);

  // Total Amount (max 12 whole, 2 decimals, max 14 total)
  validateDecimal(data.total_amount, 'total_amount', 'Total Amount', 12, 2, 14);

  // Financials (max 10 whole, 2 decimals, max 12 total)
  validateDecimal(data.vendor_price, 'vendor_price', 'Vendor Price', 10, 2, 12);
  validateDecimal(data.costing, 'costing', 'Costing', 10, 2, 12);
  validateDecimal(data.purchase_price, 'purchase_price', 'Purchase Price', 10, 2, 12);

  // Weights (max 8 whole, 2 decimals, max 10 total)
  validateDecimal(data.net_weight, 'net_weight', 'Net Weight', 8, 2, 10);
  validateDecimal(data.gross_weight, 'gross_weight', 'Gross Weight', 8, 2, 10);

  // Box Dimensions (max 8 whole, 2 decimals, max 10 total)
  validateDecimal(data.box_length, 'box_length', 'Box Length', 8, 2, 10);
  validateDecimal(data.box_breadth, 'box_breadth', 'Box Breadth', 8, 2, 10);
  validateDecimal(data.box_height, 'box_height', 'Box Height', 8, 2, 10);

  // FOB CITY (Price per Unit) (max 10 whole, 2 decimals, max 12 total)
  validateDecimal(data.fob_city, 'fob_city', 'FOB CITY', 10, 2, 12);

  // CTN (Units per Box) - accepts strings and numbers (e.g. "Box 1 - Top", 1)
  if (data.ctn && String(data.ctn).length > 150) {
    errs.ctn = 'CTN (Units per Box) cannot exceed 150 characters.';
  }

  // Leg Color
  if (data.leg_color && String(data.leg_color).length > 150) {
    errs.leg_color = 'Leg color cannot exceed 150 characters.';
  }

  // Table top colour
  if (data.table_top_color && String(data.table_top_color).length > 150) {
    errs.table_top_color = 'Table top colour cannot exceed 150 characters.';
  }

  return errs;
};

const MORE_DETAILS_ERROR_FIELDS = new Set([
  'vendor_details', 'vendor_price', 'costing', 'purchase_price',
  'cbm', 'total_cbm', 'net_weight', 'gross_weight',
  'box_size', 'box_length', 'box_breadth', 'box_height', 'ctn',
  'packaging_image', 'finishing_images'
]);

const hasMoreDetailsError = (fieldErrors = {}) =>
  Object.keys(fieldErrors || {}).some(k => MORE_DETAILS_ERROR_FIELDS.has(k));

const makeQueueId = (prefix = 'style') =>
  `bmq_${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

const sanitizeQueueForDraft = (queue = []) =>
  (queue || []).map((q, idx) => ({
    ...q,
    queueId: q.queueId || (q.existingId ? String(q.existingId) : makeQueueId(q.sampleId || idx)),
    packagingFile: null,
    finishingFiles: [],
    status: q.status === 'saving' ? 'editing' : (q.status || 'unsaved'),
  }));

function BuyerMasters() {
  const { id, buyerId: paramBuyerId } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const isNewFormMode = location.pathname === '/buyer-masters/new';

  const [buyerMasters, setBuyerMasters] = useState([]);
  const [buyers, setBuyers] = useState([]);
  const [samples, setSamples] = useState([]);
  const [finishesOptions, setFinishesOptions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [editingId, setEditingId] = useState(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [exportBuyerId, setExportBuyerId] = useState('');
  const [exportModalGroup, setExportModalGroup] = useState(null);
  const [showSummaryPanel, setShowSummaryPanel] = useState(false);
  const [selectedRowIds, setSelectedRowIds] = useState(new Set());
  const [showExportOptions, setShowExportOptions] = useState(false);
  const [showMoreDetails, setShowMoreDetails] = useState(false);
  const [packagingImage, setPackagingImage] = useState(null);
  const [finishingImages, setFinishingImages] = useState([]);
  
  // Pagination & Ordering
  const [currentPage, setCurrentPage] = useState(() => {
    try {
      const hasVisitedItem = sessionStorage.getItem('last_visited_buyer_masters');
      const savedPage = sessionStorage.getItem('last_visited_page_buyer_masters');
      if (hasVisitedItem && savedPage) return Number(savedPage);
    } catch (e) {}
    return 1;
  });
  const [ordering, setOrdering] = useState('-created_at');

  const { drafts, saveDraft, deleteDraft } = useDrafts();

  const orderOptions = useMemo(() => {
    const draftCount = drafts.filter(d => d.formType === 'buyer_master').length;
    return [
      ...ORDER_OPTIONS_DATE_PRODUCT,
      {
        value: 'draft',
        label: 'Drafts',
        badge: draftCount > 0 ? draftCount : null,
        icon: FileEdit,
        isDividerBefore: true
      }
    ];
  }, [drafts]);

  const { lastVisitedId, setHighlightRef } = useLastVisitedItem('buyer_masters', id || paramBuyerId, currentPage);

  const handleDownloadExcel = (exportType = 'standard') => {
    if (!exportBuyerId) return;
    const selectedBuyer = buyers.find(b => b.id === exportBuyerId);
    if (!selectedBuyer) return;

    setShowExportOptions(false);
    const withDetails = exportType === 'detailed' || exportType === true;
    const isSwatchSpec = exportType === 'swatch_spec';
    const query = isSwatchSpec
      ? `buyer=${exportBuyerId}&export_type=swatch_spec`
      : `buyer=${exportBuyerId}&with_details=${withDetails}&export_type=${withDetails ? 'detailed' : 'standard'}`;

    api.get(`/buyer-masters/export-excel/?${query}`, { responseType: 'blob' })
      .then(res => {
        const url = window.URL.createObjectURL(new Blob([res.data], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
        const link = document.createElement('a');
        link.href = url;
        const safeName = (selectedBuyer.code || selectedBuyer.name || 'Buyer').replace(/[^a-zA-Z0-9_-]/g, '_');
        const fileSuffix = isSwatchSpec ? 'Specification_Sheet' : (withDetails ? 'Detailed' : 'Standard');
        link.setAttribute('download', `${safeName}_Buyer_Master_${fileSuffix}.xlsx`);
        document.body.appendChild(link);
        link.click();
        link.remove();
        window.URL.revokeObjectURL(url);
      })
      .catch(err => {
        console.error('Failed to export excel', err);
        alert('Failed to download Excel. Please try again.');
      });
  };

  const emptyForm = {
    buyer: '',
    sample: '',
    style_no: '',
    buyer_code: '',
    product_name: '',
    description: '',
    wood_type: '',
    finish_color: '',
    wood_finish: '',
    metal_finish: '',
    marble_finish: '',
    fabric_type: '',
    plastic_type: '',
    leg_color: '',
    table_top_color: '',
    size_length: '',
    size_breadth: '',
    size_height: '',
    price_usd: '',
    fob_city: '',
    units: 0,
    ctn: '',
    cbm: '',
    total_cbm: '',
    total_amount: '',
    remark: '',
    vendor_details: '',
    vendor_price: '',
    costing: '',
    purchase_price: '',
    net_weight: '',
    gross_weight: '',
    box_size: '',
    box_length: '',
    box_breadth: '',
    box_height: '',
  };
  const [formData, setFormData] = useState(emptyForm);

  // Excel Import state
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [importWithDetails, setImportWithDetails] = useState(false);
  const [importFile, setImportFile] = useState(null);
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState('');
  const [importErrorType, setImportErrorType] = useState('');
  const [importSuccess, setImportSuccess] = useState('');
  const [importProgress, setImportProgress] = useState(0);
  const [importStatusText, setImportStatusText] = useState('');
  const [importTimeRemaining, setImportTimeRemaining] = useState('');

  // Delete Buyer Master group progress state
  const [deleteModal, setDeleteModal] = useState({
    isOpen: false,
    buyerName: '',
    totalStyles: 0,
    currentIdx: 0,
    currentStyleNo: '',
    progress: 0,
    statusText: '',
    timeRemaining: '',
  });

  const handleDownloadTemplate = async (withDetailsOpt) => {
    const isDetailed = typeof withDetailsOpt === 'boolean' ? withDetailsOpt : Boolean(importWithDetails);
    try {
      const response = await api.get('/buyer-masters/download-template/', {
        params: { with_details: isDetailed ? 'true' : 'false' },
        responseType: 'blob'
      });
      const blob = new Blob([response.data], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      });
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      const filename = isDetailed ? 'Buyer_Master_Detailed_Template.xlsx' : 'Buyer_Master_Standard_Template.xlsx';
      link.setAttribute('download', filename);
      document.body.appendChild(link);
      link.click();
      setTimeout(() => {
        if (link.parentNode) link.parentNode.removeChild(link);
        window.URL.revokeObjectURL(url);
      }, 200);
    } catch (err) {
      console.error('Template download error:', err);
    }
  };

  const handleImportSubmit = async (e) => {
    e.preventDefault();
    if (!importFile) return;
    setImporting(true);
    setImportProgress(5);
    setImportStatusText('Uploading Excel file to server...');
    setImportTimeRemaining('Calculating time...');
    setImportError('');
    setImportErrorType('');
    setImportSuccess('');

    let progressInterval = null;

    const formData = new FormData();
    formData.append('file', importFile);
    formData.append('with_details', importWithDetails);

    try {
      const res = await api.post('/buyer-masters/import-excel/', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
        onUploadProgress: (progressEvent) => {
          if (progressEvent.total) {
            const uploadPct = Math.round((progressEvent.loaded * 35) / progressEvent.total);
            setImportProgress(Math.min(35, Math.max(5, uploadPct)));
            if (progressEvent.loaded === progressEvent.total && !progressInterval) {
              let currentP = 35;
              progressInterval = setInterval(() => {
                currentP += (95 - currentP) * 0.08;
                const rounded = Math.round(currentP);
                setImportProgress(rounded);

                if (rounded < 55) {
                  setImportStatusText('Parsing rows & validating Buyer Master schema...');
                  setImportTimeRemaining(`~${Math.max(1, Math.round((95 - rounded) / 8))}s remaining`);
                } else if (rounded < 80) {
                  setImportStatusText('Auto-creating Buyers & registering Samples in catalog...');
                  setImportTimeRemaining(`~${Math.max(1, Math.round((95 - rounded) / 8))}s remaining`);
                } else {
                  setImportStatusText('Extracting cell photos & saving records to database...');
                  setImportTimeRemaining('Almost done...');
                }
              }, 250);
            }
          }
        }
      });

      if (progressInterval) clearInterval(progressInterval);
      setImportProgress(100);
      setImportStatusText('Import complete!');
      setImportTimeRemaining('Completed');

      setImportSuccess(res.data.detail || 'Buyer Master data imported successfully!');
      setImportFile(null);
      fetchData();
    } catch (err) {
      if (progressInterval) clearInterval(progressInterval);
      console.error('Buyer Master import error:', err);
      const errData = err.response?.data;
      const errMsg = errData?.detail || 'Invalid file format or missing required column headers. Please download the expected template below.';
      const errType = errData?.error_type || 'Schema Error';
      setImportError(errMsg);
      setImportErrorType(errType);
    } finally {
      if (progressInterval) clearInterval(progressInterval);
      setImporting(false);
      setTimeout(() => {
        setImportProgress(0);
        setImportStatusText('');
        setImportTimeRemaining('');
      }, 1500);
    }
  };

  const [debouncedSearch, setDebouncedSearch] = useState(searchTerm);
  useEffect(() => {
    const handler = setTimeout(() => {
      setDebouncedSearch(searchTerm);
    }, 300);
    return () => clearTimeout(handler);
  }, [searchTerm]);

  const fetchData = () => {
    setLoading(true);
    if (!isNewFormMode && ordering === 'draft') {
      setLoading(false);
    } else {
      const params = { nopage: true, ordering: ordering === 'draft' ? '-created_at' : ordering };
      if (!isNewFormMode && debouncedSearch) params.search = debouncedSearch;
      if (isNewFormMode) setLoading(false);
      api.get('/buyer-masters/', { params })
        .then(res => {
          const data = res.data.results || res.data || [];
          setBuyerMasters(data);
        })
        .catch(err => console.error(err))
        .finally(() => {
          if (!isNewFormMode) setLoading(false);
        });
    }

    api.get('/buyers/', { params: { nopage: true } })
      .then(res => setBuyers(res.data))
      .catch(err => console.error(err));

    api.get('/samples/dropdown/')
      .then(res => setSamples(res.data))
      .catch(err => console.error(err));

    api.get('/finishes/', { params: { nopage: true } })
      .then(res => setFinishesOptions(res.data))
      .catch(err => console.error(err));
  };

  useEffect(() => {
    fetchData();
  }, [currentPage, ordering, debouncedSearch]);

  // Reset page when search changes (skip initial mount)
  const isFirstRender = useRef(true);
  useEffect(() => {
    if (isFirstRender.current) {
      isFirstRender.current = false;
      return;
    }
    setCurrentPage(1);
  }, [debouncedSearch, ordering]);

  const [materialsList, setMaterialsList] = useState(['']);
  const [finishesList, setFinishesList] = useState([
    { id: 'bm-init-1', category: 'wood', value: '' }
  ]);
  const [formError, setFormError] = useState('');
  const [errors, setErrors] = useState({});
  const [submitting, setSubmitting] = useState(false);
  const [toastNotification, setToastNotification] = useState(null);

  // ── Multi-Style Queue (new-form mode) ──
  const [selectedStyleIds, setSelectedStyleIds] = useState([]); // selected sample ids in multi-picker
  const [globalBuyerId, setGlobalBuyerId] = useState('');       // buyer selected in top control bar
  const [globalBuyerError, setGlobalBuyerError] = useState(''); // error message if buyer not selected
  const [styleQueue, setStyleQueue] = useState([]);              // [{ sampleId, formData, materialsList, finishesList, status: 'unsaved'|'editing'|'saved' }]
  const [activeStyleIdx, setActiveStyleIdx] = useState(0);
  const [sidebarSearch, setSidebarSearch] = useState('');
  const [batchSaving, setBatchSaving] = useState(false);
  const [batchError, setBatchError] = useState('');
  const [batchSuccess, setBatchSuccess] = useState('');
  const [mobilePanelView, setMobilePanelView] = useState('list'); // 'list' | 'editor'
  const [loadingBuyerStyles, setLoadingBuyerStyles] = useState(false);
  const styleNoInputRef = useRef(null);

  // ── Unsaved Changes / Draft hook (new-form mode only) ─────────────────────
  const {
    isDirty: bmIsDirty,
    setIsDirty: setBmIsDirty,
    showExitModal: bmShowExitModal,
    confirmExit: bmConfirmExit,
    handleSaveDraft: bmHandleSaveDraft,
    handleDiscardAndExit: bmHandleDiscardAndExit,
    handleCancelExit: bmHandleCancelExit,
    currentDraftId: bmCurrentDraftId,
    setCurrentDraftId: setBmCurrentDraftId,
    clearDraft: bmClearDraft,
  } = useUnsavedChanges({
    formType: 'buyer_master',
    formLabel: 'Buyer Master',
    getFormTitle: (data) => {
      const qLen = data?.queueLength || 0;
      const buyer = data?.buyerName || 'Unknown Buyer';
      return `Buyer Master - ${buyer} (${qLen} style${qLen !== 1 ? 's' : ''} queued)`;
    },
    getFormData: () => ({
      queueLength: styleQueue.filter(q => q.status !== 'saved').length,
      buyerName: buyers.find(b => String(b.id) === String(globalBuyerId))?.name || globalBuyerId,
      globalBuyerId,
      selectedStyleIds: Array.from(new Set((selectedStyleIds || []).map(String))),
      styleQueue: sanitizeQueueForDraft(styleQueue),
    }),
    targetPath: '/buyer-masters/new',
    onSaveForm: null, // No single submit; user must save manually
  });

  const reconstructFinishesList = (item) => {
    if (!item) return [{ id: 'bm-init-1', category: 'wood', value: '' }];
    const items = [];
    if (item.wood_finish) {
      parseSlashList(item.wood_finish).forEach(v => items.push({ id: Math.random().toString(36).slice(2, 9), category: 'wood', value: v }));
    }
    if (item.metal_finish) {
      parseSlashList(item.metal_finish).forEach(v => items.push({ id: Math.random().toString(36).slice(2, 9), category: 'metal', value: v }));
    }
    if (item.marble_finish) {
      parseSlashList(item.marble_finish).forEach(v => items.push({ id: Math.random().toString(36).slice(2, 9), category: 'marble', value: v }));
    }
    if (item.fabric_type) {
      parseSlashList(item.fabric_type).forEach(v => items.push({ id: Math.random().toString(36).slice(2, 9), category: 'fabric', value: v }));
    }
    if (item.plastic_type) {
      parseSlashList(item.plastic_type).forEach(v => items.push({ id: Math.random().toString(36).slice(2, 9), category: 'plastic', value: v }));
    }
    if (items.length === 0 && item.finish_color) {
      parseSlashList(item.finish_color).forEach(fin => {
        if (fin) {
          const cat = detectFinishCategory(fin, finishesOptions);
          items.push({ id: Math.random().toString(36).slice(2, 9), category: cat, value: fin });
        }
      });
    }
    return items.length > 0 ? items : [{ id: 'bm-init-1', category: 'wood', value: '' }];
  };

  const getOptionsForCategory = (catKey) => {
    const catConfig = FINISH_CATEGORIES_CONFIG[catKey] || FINISH_CATEGORIES_CONFIG.wood;
    const opts = [
      { value: '', label: `-- Select ${catConfig.label} from Catalog --` }
    ];
    const filtered = finishesOptions.filter(f => (f.category || 'wood') === catKey);
    filtered.forEach(f => {
      const codeStr = f.finish_code ? `[${f.finish_code}] ` : '';
      let detailAttr = f.wood_type;
      if (catKey === 'metal') detailAttr = [f.metal_type, f.coating_type].filter(Boolean).join(' · ');
      else if (catKey === 'marble') detailAttr = [f.marble_type, f.surface_treatment].filter(Boolean).join(' · ');
      else if (catKey === 'fabric') detailAttr = [f.material_type, f.pattern].filter(Boolean).join(' · ');
      else if (catKey === 'plastic') detailAttr = [f.plastic_type, f.plastic_finish].filter(Boolean).join(' · ');

      const subStr = [f.color, detailAttr].filter(Boolean).join(' · ');
      opts.push({
        value: f.name,
        label: `${codeStr}${f.name}${subStr ? ` (${subStr})` : ''}`,
        badge: f.finish_code || null,
        sublabel: subStr || null,
        finishId: f.id,
      });
    });
    return opts;
  };

  // Build an empty style form data for a given sample
  const buildStyleFromSample = (sampleId, buyerId) => {
    const s = samples.find(x => String(x.id) === String(sampleId));
    if (!s) return null;
    const effectiveBuyerId = buyerId || s.buyer || s.buyer_detail?.id || '';
    const buyer = buyers.find(b => String(b.id) === String(effectiveBuyerId));
    const cbmVal = parseFloat(s.cbm) || 0;
    const priceVal = parseFloat(s.usd) || 0;
    const unitsVal = 0;
    return {
      queueId: makeQueueId(sampleId),
      sampleId: s.id,
      customBuyerCode: false,
      formData: {
        buyer: effectiveBuyerId,
        sample: s.id,
        style_no: s.style_no || '',
        buyer_code: buyer?.code || s.buyer_detail?.code || '',
        product_name: s.product_name || '',
        description: s.description || '',
        wood_type: s.material || '',
        finish_color: s.finish_color || '',
        wood_finish: s.wood_finish || '',
        metal_finish: s.metal_finish || '',
        marble_finish: s.marble_finish || '',
        fabric_type: s.fabric_type || '',
        plastic_type: s.plastic_type || '',
        leg_color: '',
        table_top_color: '',
        size_length: s.size_length || '',
        size_breadth: s.size_breadth || '',
        size_height: s.size_height || '',
        cbm: s.cbm || '',
        price_usd: s.usd || '',
        fob_city: '',
        units: unitsVal,
        ctn: '',
        total_cbm: (cbmVal && unitsVal) ? (cbmVal * unitsVal).toFixed(4) : '',
        total_amount: (priceVal && unitsVal) ? (priceVal * unitsVal).toFixed(2) : '',
        remark: s.remark || '',
        vendor_details: '',
        vendor_price: '',
        costing: '',
        purchase_price: '',
        net_weight: '',
        gross_weight: '',
        box_size: '',
        box_length: '',
        box_breadth: '',
        box_height: '',
      },
      materialsList: parseSlashList(s.material),
      finishesList: reconstructFinishesList(s),
      showMoreDetails: false,
      status: 'unsaved', // 'unsaved' | 'editing' | 'saving' | 'saved' | 'error'
      packagingFile: null,
      finishingFiles: [],
      error: '',
      fieldErrors: {},
    };
  };

  const syncActiveDraftState = (nextQueue, nextBuyerId = globalBuyerId, nextSelectedIds = selectedStyleIds) => {
    if (!bmCurrentDraftId) return;
    if (!nextQueue || nextQueue.length === 0 || nextQueue.every(q => q.status === 'saved')) {
      bmClearDraft(bmCurrentDraftId);
      setBmCurrentDraftId(null);
      setBmIsDirty(false);
      return;
    }
    const unsavedLen = nextQueue.filter(q => q.status !== 'saved').length;
    const bName = buyers.find(b => String(b.id) === String(nextBuyerId))?.name || nextBuyerId || 'Unknown Buyer';
    saveDraft({
      formType: 'buyer_master',
      formLabel: 'Buyer Master',
      title: `Buyer Master - ${bName} (${unsavedLen} style${unsavedLen !== 1 ? 's' : ''} queued)`,
      data: {
        queueLength: unsavedLen,
        buyerName: bName,
        globalBuyerId: nextBuyerId,
        selectedStyleIds: Array.from(new Set((nextSelectedIds || []).map(String))),
        styleQueue: sanitizeQueueForDraft(nextQueue),
      },
      targetPath: '/buyer-masters/new',
      draftId: bmCurrentDraftId,
    });
  };

  // Explicit multi-select change handler (avoids race conditions on draft/edit load)
  const handleStyleSelectionChange = async (rawNextIds) => {
    const dedupedNextIds = Array.from(new Set((rawNextIds || []).map(String)))
      .map(strId => samples.find(s => String(s.id) === strId)?.id ?? strId);
    const nextSet = new Set(dedupedNextIds.map(String));

    // Only consider queue items whose sampleId matches an entry in samples dropdown
    const sampleIdSet = new Set(samples.map(s => String(s.id)));
    const itemsToRemove = styleQueue.filter(
      q => q.sampleId && sampleIdSet.has(String(q.sampleId)) && !nextSet.has(String(q.sampleId))
    );

    if (itemsToRemove.length > 0) {
      const savedItemsToDelete = itemsToRemove.filter(q => !!q.existingId);
      if (savedItemsToDelete.length > 0) {
        const names = savedItemsToDelete.map(q => q.formData?.style_no || 'Style').join(', ');
        const confirmed = window.confirm(
          `The following deselected style(s) are already saved in Buyer Master: ${names}.\n\nRemoving them will permanently delete them from this Buyer Master. Continue?`
        );
        if (!confirmed) return;

        try {
          await Promise.all(savedItemsToDelete.map(q => api.delete(`/buyer-masters/${q.existingId}/`)));
          const deletedIds = new Set(savedItemsToDelete.map(q => String(q.existingId)));
          setBuyerMasters(prev => prev.filter(bm => !deletedIds.has(String(bm.id))));
        } catch (err) {
          console.error('Failed to delete deselected saved styles', err);
          setBatchError('Failed to remove saved style(s) from server. Please try again.');
          return;
        }
      }
    }

    const removedKeySet = new Set(itemsToRemove.map(q => q.queueId || String(q.sampleId)));
    const keptQueue = styleQueue.filter(q => !removedKeySet.has(q.queueId || String(q.sampleId)));

    const existingSampleIdSet = new Set(keptQueue.map(q => String(q.sampleId || '')));
    const addedIds = dedupedNextIds.filter(sid => !existingSampleIdSet.has(String(sid)));

    let effectiveBuyer = globalBuyerId;
    let newEntries = addedIds.map(sid => buildStyleFromSample(sid, effectiveBuyer)).filter(Boolean);

    if (!effectiveBuyer && newEntries.length > 0 && newEntries[0].formData.buyer) {
      effectiveBuyer = newEntries[0].formData.buyer;
      const buyerObj = buyers.find(b => String(b.id) === String(effectiveBuyer));
      setGlobalBuyerId(effectiveBuyer);
      setGlobalBuyerError('');
      newEntries = newEntries.map(entry => ({
        ...entry,
        formData: {
          ...entry.formData,
          buyer: entry.formData.buyer || effectiveBuyer,
          buyer_code: entry.formData.buyer_code || buyerObj?.code || '',
        },
      }));
    }

    const mergedQueue = [...keptQueue, ...newEntries];
    setSelectedStyleIds(dedupedNextIds);
    setStyleQueue(mergedQueue);

    if (addedIds.length > 0 && mergedQueue.length > 0) {
      setActiveStyleIdx(keptQueue.length);
    } else {
      setActiveStyleIdx(idx => Math.min(idx, Math.max(0, mergedQueue.length - 1)));
    }

    if (!mergedQueue.some(q => q.status === 'error')) {
      setBatchError('');
    }
    setBatchSuccess('');
    setBmIsDirty(mergedQueue.some(q => q.status !== 'saved'));
    syncActiveDraftState(mergedQueue, effectiveBuyer, dedupedNextIds);
  };

  // Remove a single style directly from the left sidebar list
  const handleRemoveStyleFromQueue = async (idxToRemove) => {
    const target = styleQueue[idxToRemove];
    if (!target) return;

    if (target.existingId) {
      const styleLabel = target.formData?.style_no || `Style ${idxToRemove + 1}`;
      const confirmed = window.confirm(
        `Remove "${styleLabel}"?\n\nThis style is already saved in Buyer Master. Removing it will delete it permanently from this Buyer Master.`
      );
      if (!confirmed) return;

      try {
        await api.delete(`/buyer-masters/${target.existingId}/`);
        setBuyerMasters(prev => prev.filter(bm => String(bm.id) !== String(target.existingId)));
        setToastNotification({ type: 'success', text: `Style "${styleLabel}" removed.` });
        setTimeout(() => setToastNotification(null), 3000);
      } catch (err) {
        console.error('Failed to delete style from queue', err);
        setBatchError(`Failed to delete "${styleLabel}". Please try again.`);
        return;
      }
    }

    const nextQueue = styleQueue.filter((_, idx) => idx !== idxToRemove);
    const stillUsesSameSample = target.sampleId && nextQueue.some(q => String(q.sampleId) === String(target.sampleId));
    const nextSelectedIds = stillUsesSameSample
      ? selectedStyleIds
      : selectedStyleIds.filter(sid => String(sid) !== String(target.sampleId));

    setStyleQueue(nextQueue);
    setSelectedStyleIds(nextSelectedIds);

    setActiveStyleIdx(prevIdx => {
      if (nextQueue.length === 0) return 0;
      if (prevIdx === idxToRemove) return Math.min(idxToRemove, nextQueue.length - 1);
      if (prevIdx > idxToRemove) return prevIdx - 1;
      return prevIdx;
    });

    if (nextQueue.length === 0) {
      setMobilePanelView('list');
    }
    if (!nextQueue.some(q => q.status === 'error')) {
      setBatchError('');
    }
    setBatchSuccess('');
    setBmIsDirty(nextQueue.some(q => q.status !== 'saved'));
    syncActiveDraftState(nextQueue, globalBuyerId, nextSelectedIds);
  };

  // Suggest a unique variant Style No / SKU for the same buyer across queue & DB
  const suggestUniqueStyleNo = (rawBaseStyleNo, queue, dbRecords, buyerId) => {
    const trimmed = String(rawBaseStyleNo || '').trim();
    if (!trimmed) return '';

    const takenSet = new Set();
    const targetBuyer = String(buyerId || '').trim();

    (queue || []).forEach(q => {
      const qb = String(q.formData?.buyer || globalBuyerId || '').trim();
      const qs = q.formData?.style_no?.trim().toLowerCase();
      if (qs && (!targetBuyer || !qb || qb === targetBuyer)) {
        takenSet.add(qs);
      }
    });

    (dbRecords || []).forEach(bm => {
      const bb = String(bm.buyer?.id || bm.buyer || bm.buyer_detail?.id || '').trim();
      const bs = bm.style_no?.trim().toLowerCase();
      if (bs && (!targetBuyer || bb === targetBuyer)) {
        takenSet.add(bs);
      }
    });

    const stem = trimmed.replace(/-V\d+$/i, '');
    let counter = 2;
    while (takenSet.has(`${stem}-V${counter}`.toLowerCase())) {
      counter++;
    }
    return `${stem}-V${counter}`;
  };

  // Duplicate an item in the queue as an independent unsaved finish/SKU variant
  const handleDuplicateStyleVariant = (idxToDuplicate = activeStyleIdx) => {
    const source = styleQueue[idxToDuplicate];
    if (!source) return;

    const effectiveBuyerId = String(source.formData?.buyer || globalBuyerId || '').trim();
    const newStyleNo = suggestUniqueStyleNo(
      source.formData?.style_no,
      styleQueue,
      buyerMasters,
      effectiveBuyerId
    );

    const clonedFormData = { ...source.formData };
    delete clonedFormData.id;
    clonedFormData.style_no = newStyleNo;
    if (effectiveBuyerId) clonedFormData.buyer = effectiveBuyerId;

    const clonedFinishes = (source.finishesList && source.finishesList.length > 0
      ? source.finishesList
      : [{ category: 'wood', value: '' }]
    ).map(f =>
      typeof f === 'object'
        ? { ...f, id: Math.random().toString(36).slice(2, 9) }
        : { id: Math.random().toString(36).slice(2, 9), category: detectFinishCategory(f, finishesOptions), value: f }
    );

    const clonedPackagingFile = source.packagingFile instanceof File ? source.packagingFile : null;
    const clonedFinishingFiles = (source.finishingFiles || [])
      .filter(f => f?.file instanceof File)
      .map(f => ({ file: f.file, preview: URL.createObjectURL(f.file) }));

    const variantEntry = {
      ...source,
      queueId: makeQueueId(source.sampleId || 'variant'),
      existingId: undefined,
      formData: clonedFormData,
      materialsList: [...(source.materialsList || [''])],
      finishesList: clonedFinishes,
      showMoreDetails: !!source.showMoreDetails,
      status: 'unsaved',
      packagingFile: clonedPackagingFile,
      finishingFiles: clonedFinishingFiles,
      existingPackagingUrl: null,
      existingFinishingImages: [],
      error: '',
      fieldErrors: {},
    };

    const insertAt = idxToDuplicate + 1;
    const nextQueue = [
      ...styleQueue.slice(0, insertAt),
      variantEntry,
      ...styleQueue.slice(insertAt),
    ];

    setStyleQueue(nextQueue);
    setActiveStyleIdx(insertAt);
    setMobilePanelView('editor');
    setBatchError('');
    setBatchSuccess('');
    setBmIsDirty(true);
    syncActiveDraftState(nextQueue, effectiveBuyerId || globalBuyerId, selectedStyleIds);

    setToastNotification({
      type: 'success',
      text: `Created variant "${newStyleNo || 'New Variant'}". Update its Style No. and Finish below.`,
    });
    setTimeout(() => setToastNotification(null), 3500);

    setTimeout(() => {
      if (styleNoInputRef.current) {
        styleNoInputRef.current.focus();
        styleNoInputRef.current.select();
      }
    }, 60);
  };

  // Update buyer_code in all unsaved queue items when global buyer changes
  const handleGlobalBuyerChange = (e) => {
    const buyerId = e.target ? e.target.value : e;
    const prevBuyer = buyers.find(b => String(b.id) === String(globalBuyerId));
    const buyer = buyers.find(b => String(b.id) === String(buyerId));
    setGlobalBuyerId(buyerId);
    setGlobalBuyerError('');
    setBatchError('');
    setStyleQueue(prev => prev.map(q => {
      if (q.status === 'saved') return q;
      const shouldUpdateCode = !q.customBuyerCode && (
        !q.formData.buyer_code ||
        (prevBuyer?.code && q.formData.buyer_code === prevBuyer.code) ||
        !q.formData.buyer
      );
      const nextErrs = { ...(q.fieldErrors || {}) };
      delete nextErrs.buyer;
      delete nextErrs.style_no;
      const remainingErrCount = Object.keys(nextErrs).length;
      return {
        ...q,
        status: q.status === 'error' && remainingErrCount === 0 ? 'unsaved' : q.status,
        error: remainingErrCount === 0 ? '' : q.error,
        fieldErrors: nextErrs,
        formData: {
          ...q.formData,
          buyer: buyerId,
          buyer_code: (shouldUpdateCode && buyer?.code) ? buyer.code : q.formData.buyer_code
        }
      };
    }));
    // Also update single-style edit mode formData
    if (formError) setFormError('');
    setFormData(prev => ({ ...prev, buyer: buyerId, buyer_code: buyer ? buyer.code : prev.buyer_code }));
  };

  // Get the active queue item's formData and helpers
  const activeItem = styleQueue[activeStyleIdx];

  const updateActiveFormData = (updater) => {
    setBmIsDirty(true); // mark dirty when any field in queue is edited
    setStyleQueue(prev => {
      const next = [...prev];
      if (!next[activeStyleIdx]) return prev;
      const item = { ...next[activeStyleIdx] };
      item.formData = typeof updater === 'function' ? updater(item.formData) : { ...item.formData, ...updater };
      item.status = 'editing';
      next[activeStyleIdx] = item;
      return next;
    });
  };

  const updateActiveField = (name, value) => {
    setBmIsDirty(true);
    setBatchSuccess('');
    setStyleQueue(prev => {
      const next = [...prev];
      const existing = next[activeStyleIdx];
      if (!existing) return prev;

      const updatedFormData = { ...existing.formData, [name]: value };
      if (name === 'units' || name === 'cbm' || name === 'price_usd') {
        const u = parseInt(updatedFormData.units, 10) || 0;
        const c = parseFloat(updatedFormData.cbm);
        const p = parseFloat(updatedFormData.price_usd);
        if (updatedFormData.units !== '' && updatedFormData.cbm !== '' && updatedFormData.cbm !== null && !isNaN(c)) {
          updatedFormData.total_cbm = (u * c).toFixed(4);
        }
        if (updatedFormData.units !== '' && updatedFormData.price_usd !== '' && updatedFormData.price_usd !== null && !isNaN(p)) {
          updatedFormData.total_amount = (u * p).toFixed(2);
        }
      }

      const nextErrs = { ...(existing.fieldErrors || {}) };
      delete nextErrs[name];
      const nextErrorText = Object.keys(nextErrs).length === 0 ? '' : existing.error;

      next[activeStyleIdx] = {
        ...existing,
        customBuyerCode: name === 'buyer_code' ? true : existing.customBuyerCode,
        formData: updatedFormData,
        status: 'editing',
        fieldErrors: nextErrs,
        error: nextErrorText,
      };
      return next;
    });
    const willHaveQueueError = styleQueue.some((q, idx) => {
      if (idx !== activeStyleIdx) return q.status === 'error';
      const remaining = { ...(q.fieldErrors || {}) };
      delete remaining[name];
      return Object.keys(remaining).length > 0;
    });
    if (!willHaveQueueError) {
      setBatchError('');
    }
  };

  const updateActiveMaterials = (list) => {
    setBmIsDirty(true);
    setStyleQueue(prev => {
      const next = [...prev];
      if (!next[activeStyleIdx]) return prev;
      next[activeStyleIdx] = { ...next[activeStyleIdx], materialsList: list, status: 'editing' };
      return next;
    });
  };

  const updateActiveFinishes = (list) => {
    setBmIsDirty(true);
    setStyleQueue(prev => {
      const next = [...prev];
      if (!next[activeStyleIdx]) return prev;
      next[activeStyleIdx] = { ...next[activeStyleIdx], finishesList: list, status: 'editing' };
      return next;
    });
  };

  const updateActiveMoreDetails = (val) => {
    setStyleQueue(prev => {
      const next = [...prev];
      if (!next[activeStyleIdx]) return prev;
      next[activeStyleIdx] = { ...next[activeStyleIdx], showMoreDetails: val };
      return next;
    });
  };

  // Persist a single queue item against backend and return updated item + server record
  const persistQueueItem = async (item, idx, snapshotQueue, snapshotDbRecords) => {
    if (!item) return { ok: false, updatedItem: item, errorMessage: 'Missing style item.' };

    const effectiveBuyerId = String(item.formData.buyer || globalBuyerId || '').trim();
    if (!effectiveBuyerId) {
      setGlobalBuyerError('Buyer selection is required.');
      const errMsg = 'Buyer is required. Please select a Buyer in the top control bar above.';
      return {
        ok: false,
        errorMessage: errMsg,
        updatedItem: {
          ...item,
          status: 'error',
          error: errMsg,
          fieldErrors: { buyer: 'Buyer selection is required.' },
        },
      };
    }

    const bObj = buyers.find(b => String(b.id) === effectiveBuyerId);
    const effectiveBuyerCode = (item.formData.buyer_code || bObj?.code || '').trim();
    const styleNo = item.formData.style_no?.trim();

    if (styleNo && effectiveBuyerId) {
      // Check duplicates within the current queue first
      const dupQueueIdx = snapshotQueue.findIndex((other, oIdx) => {
        if (oIdx === idx) return false;
        const otherBuyerId = String(other.formData?.buyer || globalBuyerId || '').trim();
        const otherStyle = other.formData?.style_no?.trim().toLowerCase() || '';
        return otherBuyerId === effectiveBuyerId && otherStyle === styleNo.toLowerCase();
      });
      if (dupQueueIdx >= 0) {
        const dupMsg = `Style No. '${styleNo}' is duplicated in row #${dupQueueIdx + 1} of your selected styles. Rename one or remove the duplicate.`;
        return {
          ok: false,
          errorMessage: dupMsg,
          updatedItem: {
            ...item,
            status: 'error',
            error: dupMsg,
            fieldErrors: { style_no: dupMsg },
          },
        };
      }

      // Check duplicates in existing saved Buyer Master DB records
      const dup = snapshotDbRecords.find(bm => {
        const bmBuyerId = String(bm.buyer?.id || bm.buyer || bm.buyer_detail?.id || '');
        return (
          bmBuyerId === effectiveBuyerId &&
          bm.style_no &&
          bm.style_no.trim().toLowerCase() === styleNo.toLowerCase() &&
          String(bm.id) !== String(item.existingId || '')
        );
      });
      if (dup) {
        const dupMsg = `Style No. '${styleNo}' already exists for this Buyer in Buyer Master.`;
        return {
          ok: false,
          errorMessage: dupMsg,
          updatedItem: {
            ...item,
            status: 'error',
            error: dupMsg,
            fieldErrors: { style_no: dupMsg },
          },
        };
      }
    }

    const woodTypeJoined = (item.materialsList || []).map(m => m.trim()).filter(Boolean).join('/');
    const woodJoined = (item.finishesList || []).filter(f => (typeof f === 'object' ? f.category === 'wood' : true)).map(f => (typeof f === 'object' ? f.value : f)?.trim()).filter(Boolean).join(' / ');
    const metalJoined = (item.finishesList || []).filter(f => (typeof f === 'object' && f.category === 'metal')).map(f => f.value?.trim()).filter(Boolean).join(' / ');
    const marbleJoined = (item.finishesList || []).filter(f => (typeof f === 'object' && f.category === 'marble')).map(f => f.value?.trim()).filter(Boolean).join(' / ');
    const fabricJoined = (item.finishesList || []).filter(f => (typeof f === 'object' && f.category === 'fabric')).map(f => f.value?.trim()).filter(Boolean).join(' / ');
    const plasticJoined = (item.finishesList || []).filter(f => (typeof f === 'object' && f.category === 'plastic')).map(f => f.value?.trim()).filter(Boolean).join(' / ');
    const finishJoined = (item.finishesList || []).map(f => (typeof f === 'object' ? f.value : f)?.trim()).filter(Boolean).join(' / ');

    // Pre-validate queue item before preparing network payload
    const valErrs = validateBuyerMaster({
      ...item.formData,
      buyer: effectiveBuyerId,
      buyer_code: effectiveBuyerCode,
    });
    if (Object.keys(valErrs).length > 0) {
      const firstErrText = Object.values(valErrs)[0];
      const errMsg = firstErrText
        ? `Please fix: ${firstErrText}`
        : 'Please correct highlighted errors for this style.';
      return {
        ok: false,
        errorMessage: errMsg,
        updatedItem: {
          ...item,
          status: 'error',
          error: errMsg,
          fieldErrors: valErrs,
          showMoreDetails: item.showMoreDetails || hasMoreDetailsError(valErrs),
        },
      };
    }

    const fd = new FormData();
    Object.keys(item.formData).forEach(key => {
      if (key === 'id') return;
      let val = item.formData[key];
      if (key === 'buyer') val = effectiveBuyerId;
      if (key === 'buyer_code') val = effectiveBuyerCode;
      if (key === 'wood_type') val = woodTypeJoined;
      if (key === 'finish_color') val = finishJoined;
      if (key === 'wood_finish') val = woodJoined;
      if (key === 'metal_finish') val = metalJoined;
      if (key === 'marble_finish') val = marbleJoined;
      if (key === 'fabric_type') val = fabricJoined;
      if (key === 'plastic_type') val = plasticJoined;
      if (val === null || val === undefined) val = '';
      if (key === 'sample' && !val) return;
      fd.append(key, val);
    });

    if (item.packagingFile instanceof File) fd.append('packaging_image', item.packagingFile);
    (item.finishingFiles || []).forEach(f => {
      if (f?.file instanceof File) fd.append('finishing_images', f.file);
    });

    const isEdit = !!item.existingId;
    const url = isEdit ? `/buyer-masters/${item.existingId}/` : '/buyer-masters/';
    const method = isEdit ? 'put' : 'post';

    try {
      const res = await api[method](url, fd, { headers: { 'Content-Type': 'multipart/form-data' } });
      const saved = res?.data;
      const savedId = saved?.id || item.existingId;
      return {
        ok: true,
        savedRecord: saved,
        updatedItem: {
          ...item,
          existingId: savedId,
          queueId: item.queueId || (savedId ? String(savedId) : makeQueueId(item.sampleId || idx)),
          formData: {
            ...item.formData,
            buyer: effectiveBuyerId,
            buyer_code: effectiveBuyerCode,
            style_no: styleNo || item.formData.style_no,
          },
          packagingFile: null,
          finishingFiles: [],
          existingPackagingUrl: saved?.packaging_image_url || saved?.packaging_image || item.existingPackagingUrl || null,
          existingFinishingImages: saved?.finishing_images || item.existingFinishingImages || [],
          status: 'saved',
          error: '',
          fieldErrors: {},
        },
      };
    } catch (err) {
      const errData = err.response?.data;
      const fieldErrors = {};
      if (errData && typeof errData === 'object') {
        Object.entries(errData).forEach(([k, v]) => {
          fieldErrors[k] = Array.isArray(v) ? v.join(' ') : String(v);
        });
      }
      const errMsg =
        fieldErrors.style_no ||
        errData?.detail ||
        Object.values(fieldErrors)[0] ||
        'Failed to save. Please check inputs.';
      return {
        ok: false,
        errorMessage: errMsg,
        updatedItem: {
          ...item,
          status: 'error',
          error: errMsg,
          fieldErrors,
          showMoreDetails: item.showMoreDetails || hasMoreDetailsError(fieldErrors),
        },
      };
    }
  };

  const handleSaveCurrentStyle = async () => {
    const item = styleQueue[activeStyleIdx];
    if (!item) return;

    const curBuyer = String(item.formData?.buyer || globalBuyerId || '').trim();
    if (!curBuyer) {
      setGlobalBuyerError('Buyer selection is required.');
      setBatchError('Please select a Buyer in the top control bar above before saving this style.');
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    setGlobalBuyerError('');
    setBatchError('');
    setBatchSuccess('');

    let dbRecords = buyerMasters;
    try {
      const latestRes = await api.get('/buyer-masters/', { params: { nopage: true, buyer: curBuyer } });
      const latestForBuyer = latestRes.data?.results || latestRes.data || [];
      if (Array.isArray(latestForBuyer)) {
        const otherBuyers = buyerMasters.filter(
          bm => String(bm.buyer?.id || bm.buyer || bm.buyer_detail?.id || '') !== curBuyer
        );
        dbRecords = [...otherBuyers, ...latestForBuyer];
        setBuyerMasters(dbRecords);
      }
    } catch (e) {
      // fallback to cached buyerMasters if offline/error
    }

    const result = await persistQueueItem(item, activeStyleIdx, styleQueue, dbRecords);
    const nextQueue = [...styleQueue];
    nextQueue[activeStyleIdx] = result.updatedItem;
    setStyleQueue(nextQueue);

    if (result.ok) {
      if (result.savedRecord?.id) {
        setBuyerMasters(prev => {
          const rest = prev.filter(bm => String(bm.id) !== String(result.savedRecord.id));
          return [result.savedRecord, ...rest];
        });
      }
      syncActiveDraftState(nextQueue, curBuyer, selectedStyleIds);
      if (nextQueue.every(q => q.status === 'saved')) {
        setBmIsDirty(false);
      }
      setBatchSuccess(`Style "${result.updatedItem.formData?.style_no || ''}" saved successfully!`);
      fetchData();
    } else {
      const styleLabel = item.formData?.style_no || `Style ${activeStyleIdx + 1}`;
      setBatchError(`Could not save "${styleLabel}": ${result.errorMessage}`);
    }
  };

  const handleSaveAllStyles = async () => {
    const effectiveGlobalBuyer = String(globalBuyerId || (styleQueue[0]?.formData?.buyer) || '').trim();
    if (!effectiveGlobalBuyer) {
      setGlobalBuyerError('Buyer selection is required.');
      setBatchError('Please select a Buyer in the top control bar above before saving styles.');
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    setGlobalBuyerError('');
    setBatchSaving(true);
    setBatchError('');
    setBatchSuccess('');

    let workingDb = [...buyerMasters];
    try {
      const latestRes = await api.get('/buyer-masters/', { params: { nopage: true, buyer: effectiveGlobalBuyer } });
      const latestForBuyer = latestRes.data?.results || latestRes.data || [];
      if (Array.isArray(latestForBuyer)) {
        const otherBuyers = workingDb.filter(
          bm => String(bm.buyer?.id || bm.buyer || bm.buyer_detail?.id || '') !== effectiveGlobalBuyer
        );
        workingDb = [...otherBuyers, ...latestForBuyer];
        setBuyerMasters(workingDb);
      }
    } catch (e) {
      // continue with cached workingDb
    }

    const workingQueue = [...styleQueue];
    const failedItems = [];

    for (let i = 0; i < workingQueue.length; i++) {
      if (workingQueue[i].status !== 'saved') {
        const result = await persistQueueItem(workingQueue[i], i, workingQueue, workingDb);
        workingQueue[i] = result.updatedItem;
        setStyleQueue([...workingQueue]);

        if (result.ok) {
          if (result.savedRecord?.id) {
            workingDb = [
              result.savedRecord,
              ...workingDb.filter(bm => String(bm.id) !== String(result.savedRecord.id)),
            ];
            setBuyerMasters(workingDb);
          }
        } else {
          failedItems.push({
            index: i,
            styleNo: workingQueue[i]?.formData?.style_no || `Style ${i + 1}`,
            message: result.errorMessage,
          });
        }
      }
    }

    setBatchSaving(false);
    fetchData();

    if (failedItems.length > 0) {
      syncActiveDraftState(workingQueue, effectiveGlobalBuyer, selectedStyleIds);
      setActiveStyleIdx(failedItems[0].index);
      setMobilePanelView('editor');
      const first = failedItems[0];
      setBatchError(
        `${failedItems.length} style(s) need attention — #${first.index + 1} (${first.styleNo}): ${first.message}`
      );
    } else {
      if (bmCurrentDraftId) {
        bmClearDraft(bmCurrentDraftId);
        setBmCurrentDraftId(null);
      }
      setBmIsDirty(false);
      setBatchSuccess(`All ${workingQueue.length} style(s) saved successfully!`);
    }
  };

  const parseSlashList = (str) => {
    if (!str || typeof str !== 'string') return [''];
    const parts = str.split(/\s*\/\s*/).map(p => p.trim()).filter(Boolean);
    return parts.length > 0 ? parts : [''];
  };

  const handleMaterialItemChange = (idx, value) => {
    const next = [...materialsList];
    next[idx] = value;
    setMaterialsList(next);
  };
  const addMaterialField = () => setMaterialsList(prev => [...prev, '']);
  const removeMaterialField = (idx) => setMaterialsList(prev => prev.filter((_, i) => i !== idx));

  const handleFinishCategoryChange = (idx, cat) => {
    const next = [...finishesList];
    next[idx] = { ...next[idx], category: cat, value: '' };
    setFinishesList(next);
  };
  const addFinishField = (category = 'wood') => setFinishesList(prev => [...prev, { id: Math.random().toString(36).slice(2, 9), category, value: '' }]);
  const removeFinishField = (idx) => setFinishesList(prev => {
    const filtered = prev.filter((_, i) => i !== idx);
    return filtered.length > 0 ? filtered : [{ id: 'bm-init-1', category: 'wood', value: '' }];
  });
  const handleFinishItemChange = (idx, value) => {
    const next = [...finishesList];
    next[idx] = { ...next[idx], value };
    setFinishesList(next);
  };

  // Active item finish handlers for queue / multi-style mode
  const addActiveFinishField = (category = 'wood') => {
    const next = [...(activeItem?.finishesList || [])];
    next.push({ id: Math.random().toString(36).slice(2, 9), category, value: '' });
    updateActiveFinishes(next);
  };
  const removeActiveFinishField = (idx) => {
    const next = (activeItem?.finishesList || []).filter((_, i) => i !== idx);
    updateActiveFinishes(next.length > 0 ? next : [{ id: 'bm-init-1', category: 'wood', value: '' }]);
  };
  const handleActiveFinishItemChange = (idx, value) => {
    const next = [...(activeItem?.finishesList || [])];
    if (next[idx]) {
      next[idx] = { ...next[idx], value };
      updateActiveFinishes(next);
    }
  };
  const handleActiveFinishCategoryChange = (idx, category) => {
    const next = [...(activeItem?.finishesList || [])];
    if (next[idx]) {
      next[idx] = { ...next[idx], category, value: '' };
      updateActiveFinishes(next);
    }
  };

  const handleChange = (e) => {
    const { name, value } = e.target;
    if (formError) setFormError('');
    if (errors[name]) {
      setErrors(prev => {
        const next = { ...prev };
        delete next[name];
        return next;
      });
    }
    setFormData(prev => {
      const next = { ...prev, [name]: value };
      if (name === 'units' || name === 'cbm' || name === 'price_usd') {
        const u = parseInt(next.units, 10) || 0;
        const c = parseFloat(next.cbm);
        const p = parseFloat(next.price_usd);
        if (next.units !== '' && next.cbm !== '' && next.cbm !== null && !isNaN(c)) {
          next.total_cbm = (u * c).toFixed(4);
        }
        if (next.units !== '' && next.price_usd !== '' && next.price_usd !== null && !isNaN(p)) {
          next.total_amount = (u * p).toFixed(2);
        }
      }
      return next;
    });
  };

  const handleBuyerChange = (e) => {
    const buyerId = e.target.value;
    const selectedBuyer = buyers.find(b => b.id === buyerId);
    if (errors.buyer) {
      setErrors(prev => {
        const next = { ...prev };
        delete next.buyer;
        return next;
      });
    }
    setFormData(prev => ({
      ...prev,
      buyer: buyerId,
      buyer_code: selectedBuyer ? selectedBuyer.code : prev.buyer_code,
    }));
  };

  const handleDimChange = (key, val) => {
    if (errors[key]) {
      setErrors(prev => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }
    setFormData(prev => {
      const next = { ...prev, [key]: val };
      if (key.startsWith('box_')) {
        const l = next.box_length || '';
        const b = next.box_breadth || '';
        const h = next.box_height || '';
        if (l || b || h) {
          next.box_size = `${l} x ${b} x ${h} cm`;
        }
      }
      return next;
    });
  };

  const handleSampleChange = (eOrVal) => {
    const sampleId = (typeof eOrVal === 'object' && eOrVal?.target) ? eOrVal.target.value : eOrVal;
    if (!sampleId) {
      setFormData(prev => ({ ...prev, sample: '' }));
      return;
    }


    const selectedSample = samples.find(s => s.id === sampleId);
    if (selectedSample) {
      const cbmVal = parseFloat(selectedSample.cbm) || 0;
      const priceVal = parseFloat(selectedSample.usd) || 0;
      const unitsVal = (formData.units !== '' && formData.units !== null && formData.units !== undefined)
        ? (parseInt(formData.units, 10) || 0)
        : 0;

      setFormData(prev => ({
        ...prev,
        sample: sampleId,
        style_no: selectedSample.style_no || '',
        buyer_code: selectedSample.buyer_detail?.code || '',
        product_name: selectedSample.product_name || '',
        description: selectedSample.description || '',
        wood_type: selectedSample.material || '',
        finish_color: selectedSample.finish_color || '',
        wood_finish: selectedSample.wood_finish || '',
        metal_finish: selectedSample.metal_finish || '',
        marble_finish: selectedSample.marble_finish || '',
        fabric_type: selectedSample.fabric_type || '',
        plastic_type: selectedSample.plastic_type || '',
        size_length: selectedSample.size_length || '',
        size_breadth: selectedSample.size_breadth || '',
        size_height: selectedSample.size_height || '',
        cbm: selectedSample.cbm || '',
        price_usd: selectedSample.usd || '',
        units: unitsVal,
        total_cbm: (cbmVal && unitsVal) ? (cbmVal * unitsVal).toFixed(4) : '',
        total_amount: (priceVal && unitsVal) ? (priceVal * unitsVal).toFixed(2) : '',
        remark: selectedSample.remark || ''
      }));
      setMaterialsList(parseSlashList(selectedSample.material));
      setFinishesList(reconstructFinishesList(selectedSample));
    }
  };

  // Image Management States
  const [existingPackagingUrl, setExistingPackagingUrl] = useState(null);
  const [packagingFile, setPackagingFile] = useState(null);
  const [clearPackagingImage, setClearPackagingImage] = useState(false);

  const [existingFinishingImages, setExistingFinishingImages] = useState([]);
  const [newFinishingFiles, setNewFinishingFiles] = useState([]);

  const handleRemovePackagingImage = () => {
    if (existingPackagingUrl) {
      setClearPackagingImage(true);
      setExistingPackagingUrl(null);
    }
    setPackagingFile(null);
  };

  const handleRemoveExistingFinishingImage = async (imgId) => {
    try {
      await api.delete(`/buyer-master-finishing-images/${imgId}/`);
      setExistingFinishingImages(prev => prev.filter(img => img.id !== imgId));
    } catch (err) {
      console.error('Failed to delete finishing image', err);
    }
  };

  const handleRemoveNewFinishingFile = (index) => {
    setNewFinishingFiles(prev => prev.filter((_, idx) => idx !== index));
  };

  const handleDownloadPackagingImage = async () => {
    if (!editingId) return;
    try {
      const res = await api.get(`/buyer-masters/${editingId}/download-packaging-image/`, { responseType: 'blob' });
      const url = window.URL.createObjectURL(new Blob([res.data]));
      const link = document.createElement('a');
      link.href = url;
      const filename = `${formData.style_no || 'Style'}_Packaging_Image.png`;
      link.setAttribute('download', filename);
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
    } catch (err) {
      console.error('Failed to download packaging image', err);
    }
  };

  const handleDownloadFinishingImages = async () => {
    if (!editingId) return;
    try {
      const res = await api.get(`/buyer-masters/${editingId}/download-finishing-images/`, { responseType: 'blob' });
      const url = window.URL.createObjectURL(new Blob([res.data], { type: 'application/zip' }));
      const link = document.createElement('a');
      link.href = url;
      const filename = `${formData.style_no || 'Style'}_Finishing_images.zip`;
      link.setAttribute('download', filename);
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
    } catch (err) {
      console.error('Failed to download finishing images', err);
    }
  };

  // Load filled style queue when buyerId or id parameter is present in URL
  useEffect(() => {
    const targetBuyerId = paramBuyerId || (id && id !== 'new' ? id : null);
    if (targetBuyerId) {
      setLoadingBuyerStyles(true);
      setLoading(true);
      api.get('/buyer-masters/', { params: { buyer: targetBuyerId, nopage: true } })
        .then(res => {
          const records = res.data.results || res.data;
          if (Array.isArray(records) && records.length > 0) {
            const bId = records[0].buyer || records[0].buyer_detail?.id || targetBuyerId;
            setGlobalBuyerId(bId);

            const sampleIds = Array.from(new Set(records.map(s => s.sample).filter(Boolean)));
            setSelectedStyleIds(sampleIds);

            const queue = records.map(s => ({
              queueId: String(s.id),
              sampleId: s.sample || s.id,
              existingId: s.id,
              customBuyerCode: false,
              formData: {
                buyer: bId,
                sample: s.sample || '',
                style_no: s.style_no || '',
                buyer_code: s.buyer_code || s.buyer_detail?.code || '',
                product_name: s.product_name || '',
                description: s.description || '',
                wood_type: s.wood_type || '',
                finish_color: s.finish_color || '',
                wood_finish: s.wood_finish || '',
                metal_finish: s.metal_finish || '',
                marble_finish: s.marble_finish || '',
                fabric_type: s.fabric_type || '',
                plastic_type: s.plastic_type || '',
                leg_color: s.leg_color || '',
                table_top_color: s.table_top_color || '',
                size_length: s.size_length || '',
                size_breadth: s.size_breadth || '',
                size_height: s.size_height || '',
                cbm: s.cbm || '',
                price_usd: s.price_usd || '',
                fob_city: s.fob_city || '',
                units: s.units !== undefined && s.units !== null ? s.units : 0,
                ctn: s.ctn || '',
                total_cbm: s.total_cbm || '',
                total_amount: s.total_amount || '',
                remark: s.remark || '',
                vendor_details: s.vendor_details || '',
                vendor_price: s.vendor_price || '',
                costing: s.costing || '',
                purchase_price: s.purchase_price || '',
                net_weight: s.net_weight || '',
                gross_weight: s.gross_weight || '',
                box_size: s.box_size || '',
                box_length: s.box_length || '',
                box_breadth: s.box_breadth || '',
                box_height: s.box_height || '',
              },
              materialsList: parseSlashList(s.wood_type),
              finishesList: reconstructFinishesList(s),
              showMoreDetails: !!(s.vendor_details || s.vendor_price || s.costing || s.purchase_price || s.cbm || s.net_weight || s.gross_weight || s.box_size || s.packaging_image || (s.finishing_images && s.finishing_images.length > 0)),
              status: 'saved',
              packagingFile: null,
              existingPackagingUrl: s.packaging_image_url || s.packaging_image || null,
              finishingFiles: [],
              existingFinishingImages: s.finishing_images || [],
              error: '',
              fieldErrors: {},
            }));

            setStyleQueue(queue);
            setActiveStyleIdx(0);
            setMobilePanelView('list');
            setBmCurrentDraftId(null);
            setBmIsDirty(false);
            setBatchError('');
            setBatchSuccess('');
          } else {
            // Fallback for single item route lookup
            api.get(`/buyer-masters/${targetBuyerId}/`)
              .then(singleRes => {
                const bm = singleRes.data;
                setGlobalBuyerId(bm.buyer);
                setSelectedStyleIds(bm.sample ? [bm.sample] : []);
                const singleQueueItem = {
                  queueId: String(bm.id),
                  sampleId: bm.sample || bm.id,
                  existingId: bm.id,
                  customBuyerCode: false,
                  formData: {
                    buyer: bm.buyer,
                    sample: bm.sample || '',
                    style_no: bm.style_no || '',
                    buyer_code: bm.buyer_code || '',
                    product_name: bm.product_name || '',
                    description: bm.description || '',
                    wood_type: bm.wood_type || '',
                    finish_color: bm.finish_color || '',
                    wood_finish: bm.wood_finish || '',
                    metal_finish: bm.metal_finish || '',
                    marble_finish: bm.marble_finish || '',
                    fabric_type: bm.fabric_type || '',
                    plastic_type: bm.plastic_type || '',
                    leg_color: bm.leg_color || '',
                    table_top_color: bm.table_top_color || '',
                    size_length: bm.size_length || '',
                    size_breadth: bm.size_breadth || '',
                    size_height: bm.size_height || '',
                    cbm: bm.cbm || '',
                    price_usd: bm.price_usd || '',
                    fob_city: bm.fob_city || '',
                    units: bm.units !== undefined && bm.units !== null ? bm.units : 0,
                    ctn: bm.ctn || '',
                    total_cbm: bm.total_cbm || '',
                    total_amount: bm.total_amount || '',
                    remark: bm.remark || '',
                    vendor_details: bm.vendor_details || '',
                    vendor_price: bm.vendor_price || '',
                    costing: bm.costing || '',
                    purchase_price: bm.purchase_price || '',
                    net_weight: bm.net_weight || '',
                    gross_weight: bm.gross_weight || '',
                    box_size: bm.box_size || '',
                    box_length: bm.box_length || '',
                    box_breadth: bm.box_breadth || '',
                    box_height: bm.box_height || '',
                  },
                  materialsList: parseSlashList(bm.wood_type),
                  finishesList: reconstructFinishesList(bm),
                  showMoreDetails: false,
                  status: 'saved',
                  packagingFile: null,
                  existingPackagingUrl: bm.packaging_image_url || bm.packaging_image || null,
                  finishingFiles: [],
                  existingFinishingImages: bm.finishing_images || [],
                  error: '',
                  fieldErrors: {},
                };
                setStyleQueue([singleQueueItem]);
                setActiveStyleIdx(0);
                setBmCurrentDraftId(null);
                setBmIsDirty(false);
                setBatchError('');
                setBatchSuccess('');
              })
              .catch(err => console.error(err));
          }
        })
        .catch(err => console.error(err))
        .finally(() => { setLoading(false); setLoadingBuyerStyles(false); });
    } else if (id === 'new') {
      if (location.state?.draftData) {
        const d = location.state.draftData;
        if (d.globalBuyerId) setGlobalBuyerId(d.globalBuyerId);
        if (d.styleQueue) setStyleQueue(sanitizeQueueForDraft(d.styleQueue));
        if (d.selectedStyleIds) setSelectedStyleIds(Array.from(new Set(d.selectedStyleIds.map(String))));
        setActiveStyleIdx(0);
        setBatchError('');
        setBatchSuccess('');
        setBmIsDirty(true);
        if (location.state.draftId) setBmCurrentDraftId(location.state.draftId);
      } else {
        setFormData(emptyForm);
        setGlobalBuyerId('');
        setSelectedStyleIds([]);
        setStyleQueue([]);
        setActiveStyleIdx(0);
        setBmCurrentDraftId(null);
        setBmIsDirty(false);
        setBatchError('');
        setBatchSuccess('');
      }
    }
  }, [id, paramBuyerId, location.state]);

  // Reconcile any legacy draft items that were saved before existingId tracking existed
  useEffect(() => {
    if (id !== 'new' || buyerMasters.length === 0) return;
    setStyleQueue(prev => {
      if (!prev.some(q => q.status === 'saved' && !q.existingId)) return prev;
      let changed = false;
      const next = prev.map(q => {
        if (q.status !== 'saved' || q.existingId) return q;
        const qBuyerId = String(q.formData?.buyer || globalBuyerId || '').trim();
        const qStyleNo = q.formData?.style_no?.trim().toLowerCase() || '';
        if (!qBuyerId || !qStyleNo) return q;
        const match = buyerMasters.find(bm => {
          const bmBuyerId = String(bm.buyer?.id || bm.buyer || bm.buyer_detail?.id || '');
          return bmBuyerId === qBuyerId && bm.style_no?.trim().toLowerCase() === qStyleNo;
        });
        if (!match) return q;
        changed = true;
        return { ...q, existingId: match.id, queueId: q.queueId || String(match.id) };
      });
      return changed ? next : prev;
    });
  }, [id, buyerMasters, globalBuyerId]);

  // Group Buyer Master records by Buyer for 1 Buyer = 1 Listing Row pattern
  const groupedMasters = React.useMemo(() => {
    if (ordering === 'draft') {
      const currentDrafts = drafts.filter(d => d.formType === 'buyer_master');
      return currentDrafts.map(d => {
        const queue = d.data?.styleQueue || [];
        const buyerId = d.data?.globalBuyerId;
        const bObj = (buyers || []).find(b => String(b.id) === String(buyerId));
        const totalUnits = queue.reduce((acc, it) => acc + (parseInt(it.formData?.units) || 0), 0);
        const totalAmount = queue.reduce((acc, it) => acc + (parseFloat(it.formData?.total_amount) || 0), 0);

        return {
          id: d.id,
          buyerId: buyerId || d.id,
          buyerName: bObj?.name || d.data?.buyerName || 'Draft Buyer Master',
          buyerCode: bObj?.code || '',
          styles: queue.map(q => q.formData || {}),
          totalStyles: queue.length,
          totalUnits,
          totalAmount,
          lastUpdated: d.updatedAt || new Date().toISOString(),
          isDraft: true,
          rawDraft: d,
        };
      });
    }

    const map = {};
    (buyerMasters || []).forEach(bm => {
      if (!bm) return;
      const bId = bm.buyer || bm.buyer_detail?.id || 'unknown';
      if (!map[bId]) {
        const bObj = (buyers || []).find(b => b.id === bId);
        map[bId] = {
          buyerId: bId,
          buyerName: bm.buyer_detail?.name || bObj?.name || 'Unknown Buyer',
          buyerCode: bm.buyer_detail?.code || bObj?.code || '',
          styles: [],
          totalStyles: 0,
          totalUnits: 0,
          totalAmount: 0,
          lastUpdated: bm.created_at || new Date().toISOString(),
          isDraft: false,
        };
      }
      map[bId].styles.push(bm);
      map[bId].totalStyles += 1;
      map[bId].totalUnits += (parseInt(bm.units) || 0);
      map[bId].totalAmount += (parseFloat(bm.total_amount) || 0);
      if (bm.created_at && new Date(bm.created_at) > new Date(map[bId].lastUpdated)) {
        map[bId].lastUpdated = bm.created_at;
      }
    });
    return Object.values(map);
  }, [buyerMasters, buyers, ordering, drafts]);

  const filteredGroupedMasters = React.useMemo(() => {
    if (!groupedMasters) return [];
    if (!searchTerm) return groupedMasters;
    const term = searchTerm.toLowerCase();
    return groupedMasters.filter(g =>
      (g.buyerName || '').toLowerCase().includes(term) ||
      (g.buyerCode || '').toLowerCase().includes(term) ||
      (g.styles && g.styles.some(s =>
        (s.style_no || '').toLowerCase().includes(term) ||
        (s.product_name || '').toLowerCase().includes(term)
      ))
    );
  }, [groupedMasters, searchTerm]);

  const ITEMS_PER_PAGE = 10;
  const totalPages = Math.max(1, Math.ceil((filteredGroupedMasters?.length || 0) / ITEMS_PER_PAGE));

  const paginatedGroupedMasters = React.useMemo(() => {
    if (!filteredGroupedMasters) return [];
    const start = (currentPage - 1) * ITEMS_PER_PAGE;
    return filteredGroupedMasters.slice(start, start + ITEMS_PER_PAGE);
  }, [filteredGroupedMasters, currentPage]);

  const openGroupedEdit = (group) => {
    setFormError('');
    if (group && group.buyerId) {
      navigate(`/buyer-masters/buyer/${group.buyerId}`);
    }
  };

  const handleRowDownloadExcel = (buyerId, buyerName, exportType = 'standard') => {
    const withDetails = exportType === 'detailed' || exportType === true;
    const isSwatchSpec = exportType === 'swatch_spec';
    const query = isSwatchSpec
      ? `buyer=${buyerId}&export_type=swatch_spec`
      : `buyer=${buyerId}&with_details=${withDetails}&export_type=${withDetails ? 'detailed' : 'standard'}`;

    api.get(`/buyer-masters/export-excel/?${query}`, { responseType: 'blob' })
      .then(res => {
        const url = window.URL.createObjectURL(new Blob([res.data], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
        const link = document.createElement('a');
        link.href = url;
        const safeName = (buyerName || 'Buyer').replace(/[^a-zA-Z0-9_-]/g, '_');
        const fileSuffix = isSwatchSpec ? 'Specification_Sheet' : (withDetails ? 'Detailed' : 'Standard');
        link.setAttribute('download', `${safeName}_Buyer_Master_${fileSuffix}.xlsx`);
        document.body.appendChild(link);
        link.click();
        link.remove();
        window.URL.revokeObjectURL(url);
      })
      .catch(err => {
        console.error('Failed to export excel', err);
        alert('Failed to download Excel. Please try again.');
      });
  };

  const handleDeleteGroup = async (group, e) => {
    if (e) e.stopPropagation();
    if (!window.confirm(`Are you sure you want to delete all ${group.totalStyles} registered style(s) for buyer "${group.buyerName}"?`)) {
      return;
    }

    const total = group.styles.length;
    setDeleteModal({
      isOpen: true,
      buyerName: group.buyerName,
      totalStyles: total,
      currentIdx: 0,
      currentStyleNo: group.styles[0]?.style_no || 'Style 1',
      progress: 0,
      statusText: `Preparing to delete ${total} style(s)...`,
      timeRemaining: 'Calculating time...',
    });

    const startTime = Date.now();

    for (let i = 0; i < total; i++) {
      const s = group.styles[i];
      const styleNo = s.style_no || `Style ${i + 1}`;
      
      const pct = Math.round(((i + 1) / total) * 100);
      const elapsedSec = (Date.now() - startTime) / 1000;
      const itemsPerSec = (i + 1) / (elapsedSec || 0.1);
      const remainingSecs = Math.max(0, Math.round((total - (i + 1)) / (itemsPerSec || 1)));

      setDeleteModal(prev => ({
        ...prev,
        currentIdx: i + 1,
        currentStyleNo: styleNo,
        progress: pct,
        statusText: `Deleting style ${i + 1} of ${total} ("${styleNo}")...`,
        timeRemaining: remainingSecs > 0 ? `~${remainingSecs}s remaining` : 'Finalizing...',
      }));

      try {
        await api.delete(`/buyer-masters/${s.id}/`);
      } catch (err) {
        console.error(`Failed to delete style ${s.id}`, err);
      }
    }

    setDeleteModal(prev => ({
      ...prev,
      progress: 100,
      statusText: `Successfully deleted all ${total} style(s) for ${group.buyerName}!`,
      timeRemaining: 'Completed',
    }));

    setTimeout(() => {
      setDeleteModal({ isOpen: false, buyerName: '', totalStyles: 0, currentIdx: 0, currentStyleNo: '', progress: 0, statusText: '', timeRemaining: '' });
      fetchData();
    }, 1200);
  };

  const openCreateModal = () => {
    setFormError('');
    setErrors({});
    setSubmitting(false);
    navigate('/buyer-masters/new');
  };

  const openEditModal = (bm) => {
    setFormError('');
    setErrors({});
    setSubmitting(false);
    navigate(`/buyer-masters/${bm.id}`);
  };

  const fromBuyer = location.state?.fromBuyer;


  const closeModal = () => {
    setFormError('');
    setErrors({});
    setSubmitting(false);
    if (fromBuyer) {
      navigate(`/buyers/${fromBuyer}`);
    } else {
      navigate('/buyer-masters');
    }
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    setFormError('');

    // Pre-validate with validateBuyerMaster
    const valErrs = validateBuyerMaster(formData);
    if (Object.keys(valErrs).length > 0) {
      setErrors(valErrs);
      setFormError('Please correct the highlighted errors below before saving.');
      return;
    }

    // Pre-check for duplicate style_no (scoped per buyer)
    const styleNo = formData.style_no?.trim();
    const currentBuyerId = String(formData.buyer || globalBuyerId || '');
    if (styleNo && currentBuyerId) {
      const duplicate = buyerMasters.find(bm => {
        const bmBuyerId = String(bm.buyer?.id || bm.buyer || bm.buyer_detail?.id || '');
        return (
          bmBuyerId === currentBuyerId &&
          bm.style_no &&
          bm.style_no.trim().toLowerCase() === styleNo.toLowerCase() &&
          String(bm.id) !== String(editingId || '')
        );
      });
      if (duplicate) {
        setErrors({ style_no: `Style No. '${styleNo}' already exists for this Buyer in Buyer Master.` });
        setFormError(`Style No. '${styleNo}' already exists for this Buyer in Buyer Master.`);
        return;
      }
    }

    setSubmitting(true);
    setErrors({});

    const woodTypeJoined = materialsList.map(m => m.trim()).filter(Boolean).join('/');
    const woodJoined = finishesList.filter(f => (typeof f === 'object' ? f.category === 'wood' : true)).map(f => (typeof f === 'object' ? f.value : f)?.trim()).filter(Boolean).join(' / ');
    const metalJoined = finishesList.filter(f => (typeof f === 'object' && f.category === 'metal')).map(f => f.value?.trim()).filter(Boolean).join(' / ');
    const marbleJoined = finishesList.filter(f => (typeof f === 'object' && f.category === 'marble')).map(f => f.value?.trim()).filter(Boolean).join(' / ');
    const fabricJoined = finishesList.filter(f => (typeof f === 'object' && f.category === 'fabric')).map(f => f.value?.trim()).filter(Boolean).join(' / ');
    const plasticJoined = finishesList.filter(f => (typeof f === 'object' && f.category === 'plastic')).map(f => f.value?.trim()).filter(Boolean).join(' / ');
    const finishJoined = finishesList.map(f => (typeof f === 'object' ? f.value : f)?.trim()).filter(Boolean).join(' / ');
    
    const formDataPayload = new FormData();
    Object.keys(formData).forEach(key => {
      let val = formData[key];
      if (key === 'wood_type') val = woodTypeJoined;
      if (key === 'finish_color') val = finishJoined;
      if (key === 'wood_finish') val = woodJoined;
      if (key === 'metal_finish') val = metalJoined;
      if (key === 'marble_finish') val = marbleJoined;
      if (key === 'fabric_type') val = fabricJoined;
      if (key === 'plastic_type') val = plasticJoined;
      if (val === null || val === undefined) val = '';
      if (key === 'sample' && !val) return; // Skip empty foreign keys
      formDataPayload.append(key, val);
    });

    if (clearPackagingImage) {
      formDataPayload.append('clear_packaging_image', 'true');
    } else if (packagingFile) {
      formDataPayload.append('packaging_image', packagingFile);
    }
    
    newFinishingFiles.forEach(item => {
      formDataPayload.append('finishing_images', item.file);
    });

    const config = { headers: { 'Content-Type': 'multipart/form-data' } };

    const request = editingId
      ? api.put(`/buyer-masters/${editingId}/`, formDataPayload, config)
      : api.post('/buyer-masters/', formDataPayload, config);

    request
      .then(() => {
        closeModal();
        fetchData();
        setToastNotification({
          type: 'success',
          text: editingId
            ? `Style "${formData.style_no}" updated successfully!`
            : `Style "${formData.style_no}" registered successfully!`
        });
        setTimeout(() => setToastNotification(null), 4000);
      })
      .catch(err => {
        console.error('Submit error:', err);
        const data = err.response?.data;
        if (data && typeof data === 'object') {
          const newErrors = {};
          Object.entries(data).forEach(([key, val]) => {
            if (Array.isArray(val)) {
              newErrors[key] = val.join(' ');
            } else if (typeof val === 'object' && val !== null) {
              newErrors[key] = Object.values(val).flat().join(' ');
            } else {
              newErrors[key] = String(val);
            }
          });
          if (data.detail) {
            setFormError(data.detail);
          } else if (data.non_field_errors) {
            setFormError(Array.isArray(data.non_field_errors) ? data.non_field_errors.join(' ') : data.non_field_errors);
          } else if (Object.keys(newErrors).length > 0) {
            setFormError('Please correct the highlighted errors below.');
          } else {
            setFormError('Failed to save Buyer Master style. Please check your inputs.');
          }
          setErrors(newErrors);
        } else {
          setFormError('Failed to save Buyer Master style. Please check your network connection.');
        }
      })
      .finally(() => {
        setSubmitting(false);
      });
  };

  const handleDelete = (id, style) => {
    if (window.confirm(`Are you sure you want to delete buyer master style "${style}"?`)) {
      api.delete(`/buyer-masters/${id}/`)
        .then(() => fetchData())
        .catch(err => console.error(err));
    }
  };

  const toggleSelectRow = (rowId, e) => {
    if (e) e.stopPropagation();
    setSelectedRowIds(prev => {
      const next = new Set(prev);
      if (next.has(rowId)) next.delete(rowId);
      else next.add(rowId);
      return next;
    });
  };

  const toggleSelectAll = (e) => {
    if (e.target.checked) {
      setSelectedRowIds(new Set(filteredMasters.map(bm => bm.id)));
    } else {
      setSelectedRowIds(new Set());
    }
  };

  const filteredMasters = (buyerMasters || []).filter(bm => {
    if (!bm) return false;
    const term = (searchTerm || '').toLowerCase();
    return (
      (bm.style_no || '').toLowerCase().includes(term) ||
      (bm.product_name || '').toLowerCase().includes(term) ||
      (bm.buyer_code || '').toLowerCase().includes(term) ||
      (bm.buyer_detail?.name || '').toLowerCase().includes(term)
    );
  });

  const isFormMode = !!(id || paramBuyerId);

  return (
    <div>
      {isFormMode ? (
        <div className="new-page-form">
          {/* Page Title */}
          <div style={{ marginBottom: '1.25rem' }}>
            <h2 style={{ fontSize: '1.5rem', fontWeight: 700, display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
              <Layers size={24} color="#8b5a2b" /> {editingId ? '✏️ Edit Buyer Master Style' : 'Register New Buyer Master Styles'}
            </h2>
          </div>

          {/* ── EDIT MODE: Single style ── */}
          {editingId ? (
            <div className="form-card-container">
              <div className="modal-body" style={{ padding: 0 }}>
                <form onSubmit={handleSubmit} noValidate>
                  {formError && (
                    <div style={{ backgroundColor: '#fef2f2', border: '1.5px solid #fca5a5', borderRadius: '12px', padding: '0.75rem 1rem', marginBottom: '1.25rem', display: 'flex', alignItems: 'center', gap: '0.6rem', color: '#991b1b', fontSize: '0.9rem', fontWeight: 600 }}>
                      <AlertCircle size={18} color="#dc2626" style={{ flexShrink: 0 }} />
                      <span>{formError}</span>
                    </div>
                  )}
                  <div className="form-section">
                    <h3 className="form-section-title">🔗 Linkings</h3>
                    <div className="form-grid-2">
                      <div className="form-group">
                        <label className="form-label" style={{ fontWeight: 600 }}>Buyer *</label>
                        <CustomSelect name="buyer" value={formData.buyer} onChange={handleBuyerChange}
                          options={[{ value: '', label: 'Select Buyer...' }, ...buyers.map(b => ({ value: b.id, label: b.code ? `${b.name} (${b.code})` : b.name }))]}
                          placeholder="Select Buyer..." />
                        {errors.buyer && (
                          <div style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#dc2626', fontSize: '0.78rem', marginTop: '4px' }}>
                            <AlertCircle size={13} style={{ flexShrink: 0 }} />
                            <span>{errors.buyer}</span>
                          </div>
                        )}
                      </div>
                      <div className="form-group">
                        <label className="form-label">Style No (Autofill Source)</label>
                        <SearchableSelect options={samples} value={formData.sample} onChange={handleSampleChange}
                          placeholder="Choose Style to Autofill..." searchPlaceholder="Search style no or name..."
                          codeKey="style_no" titleKey="product_name" />
                      </div>
                    </div>
                  </div>

                  <div className="form-section">
                    <h3 className="form-section-title">📋 Style Information</h3>
                    <div className="form-grid-2">
                      <div className="form-group">
                        <label className="form-label" style={{ fontWeight: 600 }}>Style No *</label>
                        <input
                          required
                          type="text"
                          name="style_no"
                          maxLength={100}
                          className="form-input"
                          style={{
                            borderColor: errors.style_no ? '#dc2626' : undefined,
                            backgroundColor: errors.style_no ? '#fff5f5' : undefined
                          }}
                          value={formData.style_no}
                          onChange={handleChange}
                          placeholder="e.g. STY-1002"
                        />
                        {errors.style_no && (
                          <div style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#dc2626', fontSize: '0.78rem', marginTop: '4px' }}>
                            <AlertCircle size={13} style={{ flexShrink: 0 }} />
                            <span>{errors.style_no}</span>
                          </div>
                        )}
                      </div>
                      <div className="form-group">
                        <label className="form-label" style={{ fontWeight: 600 }}>Buyer Code *</label>
                        <input
                          required
                          type="text"
                          name="buyer_code"
                          maxLength={50}
                          className="form-input"
                          style={{
                            borderColor: errors.buyer_code ? '#dc2626' : undefined,
                            backgroundColor: errors.buyer_code ? '#fff5f5' : undefined
                          }}
                          value={formData.buyer_code}
                          onChange={handleChange}
                          placeholder="e.g. BYR-001"
                        />
                        {errors.buyer_code && (
                          <div style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#dc2626', fontSize: '0.78rem', marginTop: '4px' }}>
                            <AlertCircle size={13} style={{ flexShrink: 0 }} />
                            <span>{errors.buyer_code}</span>
                          </div>
                        )}
                      </div>
                      <div className="form-group">
                        <label className="form-label" style={{ fontWeight: 600 }}>Product Name *</label>
                        <input
                          required
                          type="text"
                          name="product_name"
                          maxLength={100}
                          className="form-input"
                          style={{
                            borderColor: errors.product_name ? '#dc2626' : undefined,
                            backgroundColor: errors.product_name ? '#fff5f5' : undefined
                          }}
                          value={formData.product_name}
                          onChange={handleChange}
                          placeholder="e.g. Mango Wood Dining Table"
                        />
                        {errors.product_name && (
                          <div style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#dc2626', fontSize: '0.78rem', marginTop: '4px' }}>
                            <AlertCircle size={13} style={{ flexShrink: 0 }} />
                            <span>{errors.product_name}</span>
                          </div>
                        )}
                      </div>

                      {/* Product Description */}
                      <div className="form-group" style={{ gridColumn: '1 / -1' }}>
                        <label className="form-label" style={{ fontWeight: 600 }}>Product Description</label>
                        <textarea
                          name="description"
                          className="form-input"
                          rows="2"
                          value={formData.description || ''}
                          onChange={handleChange}
                          placeholder="Detailed product description, design characteristics, joinery notes..."
                        />
                      </div>

                      <div className="form-group" style={{ gridColumn: '1 / -1', background: '#f9fafb', padding: '0.75rem', borderRadius: '8px', border: '1px solid #e5e7eb' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.5rem' }}>
                          <label className="form-label" style={{ marginBottom: 0, fontWeight: 600 }}>Material(s) / Wood Type *</label>
                          <button type="button" onClick={addMaterialField} className="btn-secondary" style={{ padding: '0.25rem 0.6rem', fontSize: '0.8rem', cursor: 'pointer', background: '#fff' }}>+ Add Material</button>
                        </div>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
                          {materialsList.map((mat, idx) => (
                            <div key={idx} style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                              <input required={idx === 0} type="text" className="form-input" value={mat} onChange={e => handleMaterialItemChange(idx, e.target.value)} placeholder={`Material ${idx + 1}`} />
                              {materialsList.length > 1 && (
                                <button type="button" onClick={() => removeMaterialField(idx)} style={{ background: 'none', border: 'none', color: '#ef4444', cursor: 'pointer', padding: '0.2rem' }} title="Remove"><X size={16} /></button>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>

                      {/* Categorized Finishes & Coatings */}
                      <div className="form-group" style={{
                        gridColumn: '1 / -1',
                        padding: '1rem 1.15rem',
                        borderRadius: '10px',
                        border: '1px solid #e5e7eb',
                        backgroundColor: '#fafaf9'
                      }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.65rem', flexWrap: 'wrap', gap: '8px' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                            <label className="form-label" style={{ marginBottom: 0, fontWeight: 700, color: '#334155' }}>
                              Finishes & Coatings Catalog
                            </label>
                            <a
                              href="/finishing"
                              target="_blank"
                              rel="noopener noreferrer"
                              style={{
                                fontSize: '0.73rem',
                                color: '#8b5a2b',
                                textDecoration: 'none',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '3px',
                                fontWeight: 600,
                                backgroundColor: '#fdf8f5',
                                padding: '2px 8px',
                                borderRadius: '6px',
                                border: '1px solid #ebd8c8'
                              }}
                              title="Open Finish Section in new tab to add or manage finishes"
                            >
                              <span>Finishing Section ↗</span>
                            </a>
                          </div>
                          <span style={{ fontSize: '0.75rem', color: '#64748b' }}>
                            Add categorized finishes for this style:
                          </span>
                        </div>

                        {/* Add Finish Category Buttons Bar */}
                        <div style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: '0.45rem',
                          flexWrap: 'wrap',
                          padding: '0.55rem 0.65rem',
                          backgroundColor: '#ffffff',
                          borderRadius: '8px',
                          border: '1px solid #e2e8f0',
                          marginBottom: '0.85rem'
                        }}>
                          <span style={{ fontSize: '0.75rem', fontWeight: 750, color: '#64748b', marginRight: '3px' }}>
                            + Add:
                          </span>
                          {Object.values(FINISH_CATEGORIES_CONFIG).map(cat => {
                            const Icon = cat.icon;
                            return (
                              <button
                                key={cat.id}
                                type="button"
                                onClick={() => addFinishField(cat.id)}
                                style={{
                                  padding: '4px 9px',
                                  fontSize: '0.75rem',
                                  fontWeight: 700,
                                  borderRadius: '6px',
                                  border: `1px solid ${cat.border}`,
                                  backgroundColor: cat.bg,
                                  color: cat.color,
                                  cursor: 'pointer',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '4px',
                                  transition: 'all 0.15s ease'
                                }}
                                onMouseEnter={e => e.currentTarget.style.filter = 'brightness(0.96)'}
                                onMouseLeave={e => e.currentTarget.style.filter = 'none'}
                                title={`Add ${cat.label} field`}
                              >
                                <Icon size={13} />
                                <span>+ {cat.label}</span>
                              </button>
                            );
                          })}
                        </div>

                        {/* Finishes Input List */}
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.55rem' }}>
                          {finishesList.map((finItem, idx) => {
                            const currentVal = typeof finItem === 'string' ? finItem : (finItem?.value || '');
                            const currentCat = typeof finItem === 'string' ? detectFinishCategory(currentVal, finishesOptions) : (finItem?.category || 'wood');
                            const catConfig = FINISH_CATEGORIES_CONFIG[currentCat] || FINISH_CATEGORIES_CONFIG.wood;
                            const CatIcon = catConfig.icon;

                            const catOptions = getOptionsForCategory(currentCat);
                            const isCustomOrLegacy = currentVal && !finishesOptions.some(f => f.name === currentVal || f.id === currentVal);
                            const optionsForField = isCustomOrLegacy
                              ? [
                                  catOptions[0],
                                  { value: currentVal, label: `${currentVal} (Unregistered / Custom)`, badge: 'Custom' },
                                  ...catOptions.slice(1)
                                ]
                              : catOptions;

                            return (
                              <div
                                key={finItem?.id || idx}
                                style={{
                                  display: 'flex',
                                  gap: '0.5rem',
                                  alignItems: 'center',
                                  backgroundColor: '#ffffff',
                                  padding: '6px 8px',
                                  borderRadius: '8px',
                                  border: '1px solid #e5e7eb'
                                }}
                              >
                                {/* Category Badge & Switcher */}
                                <div style={{ position: 'relative', flexShrink: 0 }}>
                                  <select
                                    value={currentCat}
                                    onChange={e => handleFinishCategoryChange(idx, e.target.value)}
                                    style={{
                                      appearance: 'none',
                                      WebkitAppearance: 'none',
                                      padding: '5px 22px 5px 22px',
                                      fontSize: '0.74rem',
                                      fontWeight: 750,
                                      borderRadius: '6px',
                                      border: `1.5px solid ${catConfig.border}`,
                                      backgroundColor: catConfig.bg,
                                      color: catConfig.color,
                                      cursor: 'pointer',
                                      outline: 'none',
                                      lineHeight: 1.2
                                    }}
                                    title="Click to switch finish category"
                                  >
                                    {Object.values(FINISH_CATEGORIES_CONFIG).map(c => (
                                      <option key={c.id} value={c.id}>
                                        {c.shortLabel}
                                      </option>
                                    ))}
                                  </select>
                                  <span style={{
                                    position: 'absolute',
                                    left: '6px',
                                    top: '50%',
                                    transform: 'translateY(-50%)',
                                    pointerEvents: 'none',
                                    display: 'flex',
                                    alignItems: 'center',
                                    color: catConfig.color
                                  }}>
                                    <CatIcon size={12} />
                                  </span>
                                  <span style={{
                                    position: 'absolute',
                                    right: '6px',
                                    top: '50%',
                                    transform: 'translateY(-50%)',
                                    pointerEvents: 'none',
                                    fontSize: '0.62rem',
                                    color: catConfig.color
                                  }}>
                                    ▼
                                  </span>
                                </div>

                                {/* Catalog Dropdown */}
                                <div style={{ flex: 1, minWidth: 0 }}>
                                  <CustomSelect
                                    value={currentVal}
                                    onChange={(e, val) => handleFinishItemChange(idx, val !== undefined ? val : (e?.target ? e.target.value : e))}
                                    options={optionsForField}
                                    placeholder={catConfig.placeholder}
                                    searchable={true}
                                    searchPlaceholder={`Search ${catConfig.label.toLowerCase()}...`}
                                  />
                                </div>

                                {/* Remove button */}
                                {finishesList.length > 1 && (
                                  <button
                                    type="button"
                                    onClick={() => removeFinishField(idx)}
                                    style={{
                                      background: '#fee2e2',
                                      border: '1px solid #fecaca',
                                      color: '#dc2626',
                                      cursor: 'pointer',
                                      padding: '5px',
                                      display: 'flex',
                                      alignItems: 'center',
                                      justifyContent: 'center',
                                      borderRadius: '6px',
                                      flexShrink: 0
                                    }}
                                    title={`Remove this ${catConfig.label}`}
                                  >
                                    <X size={16} />
                                  </button>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>

                      {/* Leg Color & Table Top Colour */}
                      <div className="form-group">
                        <label className="form-label" style={{ fontWeight: 600 }}>Leg Color</label>
                        <input
                          type="text"
                          name="leg_color"
                          maxLength={150}
                          className="form-input"
                          value={formData.leg_color || ''}
                          onChange={handleChange}
                          placeholder="e.g. Matt Black, Brass Gold..."
                        />
                        {errors.leg_color && (
                          <div style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#dc2626', fontSize: '0.78rem', marginTop: '4px' }}>
                            <AlertCircle size={13} style={{ flexShrink: 0 }} />
                            <span>{errors.leg_color}</span>
                          </div>
                        )}
                      </div>
                      <div className="form-group">
                        <label className="form-label" style={{ fontWeight: 600 }}>Table Top Colour</label>
                        <input
                          type="text"
                          name="table_top_color"
                          maxLength={150}
                          className="form-input"
                          value={formData.table_top_color || ''}
                          onChange={handleChange}
                          placeholder="e.g. Natural Teak, Walnut, White Carrara..."
                        />
                        {errors.table_top_color && (
                          <div style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#dc2626', fontSize: '0.78rem', marginTop: '4px' }}>
                            <AlertCircle size={13} style={{ flexShrink: 0 }} />
                            <span>{errors.table_top_color}</span>
                          </div>
                        )}
                      </div>

                      <div className="bm-price-units-row" style={{ gridColumn: '1 / -1', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '0.75rem' }}>
                        <div className="form-group">
                          <label className="form-label" style={{ fontWeight: 600 }}>Price (USD)</label>
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            max="9999999999.99"
                            name="price_usd"
                            className="form-input"
                            style={{
                              borderColor: errors.price_usd ? '#dc2626' : undefined,
                              backgroundColor: errors.price_usd ? '#fff5f5' : undefined
                            }}
                            value={formData.price_usd}
                            onChange={handleChange}
                            placeholder="e.g. 150.00"
                          />
                          {errors.price_usd ? (
                            <div style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#dc2626', fontSize: '0.78rem', marginTop: '4px' }}>
                              <AlertCircle size={13} style={{ flexShrink: 0 }} />
                              <span>{errors.price_usd}</span>
                            </div>
                          ) : (
                            <div style={{ fontSize: '0.74rem', color: '#78716c', marginTop: '2px' }}>Max 10 whole digits + 2 decimals</div>
                          )}
                        </div>
                        <div className="form-group">
                          <label className="form-label" style={{ fontWeight: 600 }}>FOB CITY (Price per Unit)</label>
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            max="9999999999.99"
                            name="fob_city"
                            className="form-input"
                            style={{
                              borderColor: errors.fob_city ? '#dc2626' : undefined,
                              backgroundColor: errors.fob_city ? '#fff5f5' : undefined
                            }}
                            value={formData.fob_city || ''}
                            onChange={handleChange}
                            placeholder="e.g. 155.00"
                          />
                          {errors.fob_city && (
                            <div style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#dc2626', fontSize: '0.78rem', marginTop: '4px' }}>
                              <AlertCircle size={13} style={{ flexShrink: 0 }} />
                              <span>{errors.fob_city}</span>
                            </div>
                          )}
                        </div>
                        <div className="form-group">
                          <label className="form-label" style={{ fontWeight: 600 }}>Units</label>
                          <input
                            type="number"
                            min="0"
                            name="units"
                            className="form-input"
                            style={{
                              borderColor: errors.units ? '#dc2626' : undefined,
                              backgroundColor: errors.units ? '#fff5f5' : undefined
                            }}
                            value={formData.units}
                            onChange={handleChange}
                            placeholder="e.g. 0"
                          />
                          {errors.units && (
                            <div style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#dc2626', fontSize: '0.78rem', marginTop: '4px' }}>
                              <AlertCircle size={13} style={{ flexShrink: 0 }} />
                              <span>{errors.units}</span>
                            </div>
                          )}
                        </div>
                        <div className="form-group">
                          <label className="form-label" style={{ fontWeight: 600 }}>Total Amount ($)</label>
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            name="total_amount"
                            className="form-input"
                            style={{
                              borderColor: errors.total_amount ? '#dc2626' : undefined,
                              backgroundColor: errors.total_amount ? '#fff5f5' : undefined
                            }}
                            value={formData.total_amount}
                            onChange={handleChange}
                            placeholder="Auto calculated"
                          />
                          {errors.total_amount && (
                            <div style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#dc2626', fontSize: '0.78rem', marginTop: '4px' }}>
                              <AlertCircle size={13} style={{ flexShrink: 0 }} />
                              <span>{errors.total_amount}</span>
                            </div>
                          )}
                        </div>
                      </div>
                      <div className="form-group" style={{ gridColumn: '1 / -1' }}>
                        <label className="form-label">Remark</label>
                        <textarea name="remark" className="form-input" rows="2" value={formData.remark} onChange={handleChange} placeholder="Any specific requirements..."></textarea>
                      </div>
                    </div>
                  </div>

                  <div className="form-section">
                    <h3 className="form-section-title">📐 Product Size</h3>
                    <SizeGroup label="Dimensions (cm)" prefix="size" values={formData} onChange={handleDimChange} errors={errors} />
                  </div>

                  <div className="form-section">
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
                      <h3 className="form-section-title" style={{ margin: 0 }}>➕ More Details (Optional)</h3>
                      <button type="button" onClick={() => setShowMoreDetails(!showMoreDetails)} style={{ background: 'none', border: '1px solid #e2e8f0', padding: '4px 12px', borderRadius: '4px', cursor: 'pointer', fontSize: '0.85rem' }}>
                        {showMoreDetails ? 'Hide details' : 'Show details'}
                      </button>
                    </div>
                    {showMoreDetails && (
                      <div className="form-grid-2">
                        <div className="form-group" style={{ gridColumn: '1 / -1' }}>
                          <label className="form-label">Vendor Details</label>
                          <textarea name="vendor_details" className="form-input" rows="2" value={formData.vendor_details} onChange={handleChange} placeholder="Vendor name, contact, etc..."></textarea>
                        </div>
                        <div className="form-group">
                          <label className="form-label">Vendor Price</label>
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            name="vendor_price"
                            className="form-input"
                            style={{
                              borderColor: errors.vendor_price ? '#dc2626' : undefined,
                              backgroundColor: errors.vendor_price ? '#fff5f5' : undefined
                            }}
                            value={formData.vendor_price}
                            onChange={handleChange}
                          />
                          {errors.vendor_price && (
                            <div style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#dc2626', fontSize: '0.78rem', marginTop: '4px' }}>
                              <AlertCircle size={13} style={{ flexShrink: 0 }} />
                              <span>{errors.vendor_price}</span>
                            </div>
                          )}
                        </div>
                        <div className="form-group">
                          <label className="form-label">Costing</label>
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            name="costing"
                            className="form-input"
                            style={{
                              borderColor: errors.costing ? '#dc2626' : undefined,
                              backgroundColor: errors.costing ? '#fff5f5' : undefined
                            }}
                            value={formData.costing}
                            onChange={handleChange}
                          />
                          {errors.costing && (
                            <div style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#dc2626', fontSize: '0.78rem', marginTop: '4px' }}>
                              <AlertCircle size={13} style={{ flexShrink: 0 }} />
                              <span>{errors.costing}</span>
                            </div>
                          )}
                        </div>
                        <div className="form-group">
                          <label className="form-label">Purchase Price</label>
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            name="purchase_price"
                            className="form-input"
                            style={{
                              borderColor: errors.purchase_price ? '#dc2626' : undefined,
                              backgroundColor: errors.purchase_price ? '#fff5f5' : undefined
                            }}
                            value={formData.purchase_price}
                            onChange={handleChange}
                          />
                          {errors.purchase_price && (
                            <div style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#dc2626', fontSize: '0.78rem', marginTop: '4px' }}>
                              <AlertCircle size={13} style={{ flexShrink: 0 }} />
                              <span>{errors.purchase_price}</span>
                            </div>
                          )}
                        </div>
                        <div className="form-group">
                          <label className="form-label">CBM</label>
                          <input
                            type="number"
                            step="0.0001"
                            min="0"
                            name="cbm"
                            className="form-input"
                            style={{
                              borderColor: errors.cbm ? '#dc2626' : undefined,
                              backgroundColor: errors.cbm ? '#fff5f5' : undefined
                            }}
                            value={formData.cbm}
                            onChange={handleChange}
                            placeholder="e.g. 0.1250"
                          />
                          {errors.cbm ? (
                            <div style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#dc2626', fontSize: '0.78rem', marginTop: '4px' }}>
                              <AlertCircle size={13} style={{ flexShrink: 0 }} />
                              <span>{errors.cbm}</span>
                            </div>
                          ) : (
                            <div style={{ fontSize: '0.74rem', color: '#78716c', marginTop: '2px' }}>Max 6 whole digits + 4 decimals</div>
                          )}
                        </div>
                        <div className="form-group">
                          <label className="form-label">Total CBM</label>
                          <input
                            type="number"
                            step="0.0001"
                            min="0"
                            name="total_cbm"
                            className="form-input"
                            style={{
                              borderColor: errors.total_cbm ? '#dc2626' : undefined,
                              backgroundColor: errors.total_cbm ? '#fff5f5' : undefined
                            }}
                            value={formData.total_cbm}
                            onChange={handleChange}
                            placeholder="Auto calculated"
                          />
                          {errors.total_cbm && (
                            <div style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#dc2626', fontSize: '0.78rem', marginTop: '4px' }}>
                              <AlertCircle size={13} style={{ flexShrink: 0 }} />
                              <span>{errors.total_cbm}</span>
                            </div>
                          )}
                        </div>
                        <div className="form-group">
                          <label className="form-label">Net Weight (kg)</label>
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            name="net_weight"
                            className="form-input"
                            style={{
                              borderColor: errors.net_weight ? '#dc2626' : undefined,
                              backgroundColor: errors.net_weight ? '#fff5f5' : undefined
                            }}
                            value={formData.net_weight}
                            onChange={handleChange}
                          />
                          {errors.net_weight && (
                            <div style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#dc2626', fontSize: '0.78rem', marginTop: '4px' }}>
                              <AlertCircle size={13} style={{ flexShrink: 0 }} />
                              <span>{errors.net_weight}</span>
                            </div>
                          )}
                        </div>
                        <div className="form-group">
                          <label className="form-label">Gross Weight (kg)</label>
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            name="gross_weight"
                            className="form-input"
                            style={{
                              borderColor: errors.gross_weight ? '#dc2626' : undefined,
                              backgroundColor: errors.gross_weight ? '#fff5f5' : undefined
                            }}
                            value={formData.gross_weight}
                            onChange={handleChange}
                          />
                          {errors.gross_weight && (
                            <div style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#dc2626', fontSize: '0.78rem', marginTop: '4px' }}>
                              <AlertCircle size={13} style={{ flexShrink: 0 }} />
                              <span>{errors.gross_weight}</span>
                            </div>
                          )}
                        </div>
                        <div className="form-group" style={{ gridColumn: '1 / -1' }}>
                          <SizeGroup label="Box Size Dimensions (cm)" prefix="box" values={formData} onChange={handleDimChange} errors={errors} />
                        </div>
                        <div className="form-group">
                          <label className="form-label">Box Size Summary</label>
                          <input type="text" name="box_size" className="form-input" value={formData.box_size} onChange={handleChange} placeholder="e.g. 100 x 50 x 50 cm" />
                        </div>
                        <div className="form-group">
                          <label className="form-label" style={{ fontWeight: 600 }}>CTN (Units per Box)</label>
                          <input
                            type="text"
                            name="ctn"
                            maxLength={150}
                            className="form-input"
                            style={{
                              borderColor: errors.ctn ? '#dc2626' : undefined,
                              backgroundColor: errors.ctn ? '#fff5f5' : undefined
                            }}
                            value={formData.ctn || ''}
                            onChange={handleChange}
                            placeholder='e.g. 1, 2, "Box 1 - Top"'
                          />
                          {errors.ctn && (
                            <div style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#dc2626', fontSize: '0.78rem', marginTop: '4px' }}>
                              <AlertCircle size={13} style={{ flexShrink: 0 }} />
                              <span>{errors.ctn}</span>
                            </div>
                          )}
                        </div>
                        <div className="form-group" style={{ gridColumn: '1 / -1' }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.6rem' }}>
                            <label className="form-label" style={{ margin: 0, fontWeight: 650 }}>Packaging Image</label>
                            {editingId && existingPackagingUrl && (
                              <button type="button" onClick={handleDownloadPackagingImage} style={{ display: 'inline-flex', alignItems: 'center', gap: '0.45rem', backgroundColor: '#fdf8f5', border: '1.5px solid #d6c7b2', color: '#8b5a2b', fontWeight: 650, fontSize: '0.82rem', padding: '0.4rem 0.85rem', borderRadius: '10px', cursor: 'pointer', transition: 'all 0.2s ease' }}
                                onMouseEnter={e => e.currentTarget.style.backgroundColor = '#f5e6d3'} onMouseLeave={e => e.currentTarget.style.backgroundColor = '#fdf8f5'}>
                                <Download size={14} color="#8b5a2b" strokeWidth={2.2} /> Download Packaging Image
                              </button>
                            )}
                          </div>
                          <CustomFileUpload icon={Package} singleFile={packagingFile || existingPackagingUrl} onChange={file => { setPackagingFile(file); setClearPackagingImage(false); }} onRemoveNew={handleRemovePackagingImage} />
                        </div>
                        <div className="form-group" style={{ gridColumn: '1 / -1' }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.6rem' }}>
                            <label className="form-label" style={{ margin: 0, fontWeight: 650 }}>Finishing Images</label>
                            {editingId && existingFinishingImages.length > 0 && (
                              <button type="button" onClick={handleDownloadFinishingImages} style={{ display: 'inline-flex', alignItems: 'center', gap: '0.45rem', backgroundColor: '#fdf8f5', border: '1.5px solid #d6c7b2', color: '#8b5a2b', fontWeight: 650, fontSize: '0.82rem', padding: '0.4rem 0.85rem', borderRadius: '10px', cursor: 'pointer', transition: 'all 0.2s ease' }}
                                onMouseEnter={e => e.currentTarget.style.backgroundColor = '#f5e6d3'} onMouseLeave={e => e.currentTarget.style.backgroundColor = '#fdf8f5'}>
                                <Download size={14} color="#8b5a2b" strokeWidth={2.2} /> Download Finishing Images (ZIP)
                              </button>
                            )}
                          </div>
                          <CustomFileUpload multiple icon={ImageIcon} existingFiles={existingFinishingImages} newFiles={newFinishingFiles}
                            onChange={files => { const mapped = files.map(file => ({ file, preview: URL.createObjectURL(file) })); setNewFinishingFiles(prev => [...prev, ...mapped]); }}
                            onRemoveNew={idx => handleRemoveNewFinishingFile(idx)} onRemoveExisting={id => handleRemoveExistingFinishingImage(id)} />
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="bm-edit-form-footer" style={{ marginTop: '1.5rem', display: 'flex', justifyContent: 'flex-end', gap: '0.75rem' }}>
                    <button type="button" className="btn-secondary" onClick={closeModal} disabled={submitting}>Cancel</button>
                    <button
                      type="submit"
                      className="btn-primary"
                      disabled={submitting}
                      style={{
                        opacity: submitting ? 0.7 : 1,
                        cursor: submitting ? 'not-allowed' : 'pointer'
                      }}
                    >
                      {submitting ? 'Saving...' : (editingId ? 'Save Changes' : 'Create Style')}
                    </button>
                  </div>
                </form>
              </div>
            </div>

          ) : (
            /* ── MULTI-STYLE CREATE MODE ── */
            <>
              {/* ── Top Control Bar ── */}
              <div className="bm-top-control-bar">
                {/* Buyer */}
                <div className="bm-top-buyer-field form-group">
                  <label className="form-label" style={{ fontWeight: 600 }}>Buyer *</label>
                  <div style={{
                    border: globalBuyerError ? '1.5px solid #dc2626' : undefined,
                    borderRadius: '8px',
                    boxShadow: globalBuyerError ? '0 0 0 3px rgba(220, 38, 38, 0.12)' : undefined
                  }}>
                    <CustomSelect
                      name="buyer"
                      value={globalBuyerId}
                      onChange={handleGlobalBuyerChange}
                      options={[{ value: '', label: 'Select Buyer...' }, ...buyers.map(b => ({ value: b.id, label: b.code ? `${b.name} (${b.code})` : b.name }))]}
                      placeholder="Select Buyer..."
                    />
                  </div>
                  {globalBuyerError && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#dc2626', fontSize: '0.78rem', marginTop: '4px' }}>
                      <AlertCircle size={13} style={{ flexShrink: 0 }} />
                      <span>{globalBuyerError}</span>
                    </div>
                  )}
                </div>

                {/* Style Numbers Multi-Select */}
                <div className="bm-top-style-field form-group">
                  <label className="form-label" style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                    Select Style No.
                    {selectedStyleIds.length > 0 && (
                      <span style={{ fontSize: '0.72rem', backgroundColor: '#8b5a2b', color: '#fff', borderRadius: '20px', padding: '1px 8px', fontWeight: 700 }}>
                        {selectedStyleIds.length} selected
                      </span>
                    )}
                  </label>
                  <MultiSearchableSelect
                    options={samples}
                    values={selectedStyleIds}
                    onChange={handleStyleSelectionChange}
                    placeholder="Search & select style numbers..."
                    codeKey="style_no"
                    titleKey="product_name"
                  />
                </div>

                {/* View Summary Card — always visible in top bar */}
                <div className={`bm-summary-card${styleQueue.length === 0 ? ' bm-summary-card--empty' : ''}`}>
                  <div className="bm-summary-card-icon">
                    <Layers size={22} color={styleQueue.length === 0 ? '#c9a87a' : '#8b5a2b'} />
                  </div>
                  <div className="bm-summary-card-info">
                    <div className="bm-summary-card-label">Selected Styles</div>
                    <div className="bm-summary-card-count">{styleQueue.length}</div>
                    <div className="bm-summary-card-sub">styles selected</div>
                  </div>
                  <button
                    type="button"
                    className="bm-summary-card-btn"
                    onClick={() => setShowSummaryPanel(v => !v)}
                    disabled={styleQueue.length === 0}
                  >
                    View Summary <ChevronRight size={15} />
                  </button>
                </div>
              </div>


              {/* Batch error/success */}
              {batchError && (
                <div style={{ backgroundColor: '#fef2f2', border: '1.5px solid #fca5a5', borderRadius: '12px', padding: '0.75rem 1rem', marginBottom: '1rem', display: 'flex', alignItems: 'center', gap: '0.6rem', color: '#991b1b', fontSize: '0.88rem', fontWeight: 600 }}>
                  <AlertCircle size={16} color="#dc2626" style={{ flexShrink: 0 }} /><span>{batchError}</span>
                </div>
              )}
              {batchSuccess && (
                <div style={{ backgroundColor: '#f0fdf4', border: '1px solid #86efac', borderRadius: '12px', padding: '0.75rem 1rem', marginBottom: '1rem', display: 'flex', alignItems: 'center', gap: '0.6rem', color: '#15803d', fontSize: '0.88rem', fontWeight: 600 }}>
                  <CheckCircle size={16} color="#16a34a" style={{ flexShrink: 0 }} /><span>{batchSuccess}</span>
                </div>
              )}

              {loadingBuyerStyles ? (
                /* ── Skeleton Loading ── */
                <div style={{ display: 'flex', gap: '1rem', minHeight: '480px' }}>
                  {/* Sidebar skeleton */}
                  <div style={{ width: '200px', flexShrink: 0, backgroundColor: '#fff', borderRadius: '14px', padding: '1rem', boxShadow: '0 1px 6px rgba(0,0,0,0.07)', display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
                    <div style={{ height: '20px', borderRadius: '6px', background: 'linear-gradient(90deg,#f1f5f9 25%,#e2e8f0 50%,#f1f5f9 75%)', backgroundSize: '200% 100%', animation: 'shimmer 1.4s infinite' }} />
                    {Array.from({ length: 8 }).map((_, i) => (
                      <div key={i} style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', padding: '0.6rem', borderRadius: '10px', background: i === 0 ? '#fdf8f5' : 'transparent', border: i === 0 ? '1.5px solid #e9d5b8' : '1px solid transparent' }}>
                        <div style={{ width: '24px', height: '24px', borderRadius: '50%', background: 'linear-gradient(90deg,#f1f5f9 25%,#e2e8f0 50%,#f1f5f9 75%)', backgroundSize: '200% 100%', animation: 'shimmer 1.4s infinite', flexShrink: 0 }} />
                        <div style={{ flex: 1 }}>
                          <div style={{ height: '10px', borderRadius: '4px', background: 'linear-gradient(90deg,#f1f5f9 25%,#e2e8f0 50%,#f1f5f9 75%)', backgroundSize: '200% 100%', animation: 'shimmer 1.4s infinite', marginBottom: '4px' }} />
                          <div style={{ height: '8px', width: '60%', borderRadius: '4px', background: 'linear-gradient(90deg,#f1f5f9 25%,#e2e8f0 50%,#f1f5f9 75%)', backgroundSize: '200% 100%', animation: 'shimmer 1.4s infinite' }} />
                        </div>
                        <div style={{ width: '40px', height: '18px', borderRadius: '10px', background: 'linear-gradient(90deg,#f1f5f9 25%,#e2e8f0 50%,#f1f5f9 75%)', backgroundSize: '200% 100%', animation: 'shimmer 1.4s infinite' }} />
                      </div>
                    ))}
                  </div>
                  {/* Editor skeleton */}
                  <div style={{ flex: 1, backgroundColor: '#fff', borderRadius: '14px', padding: '1.25rem', boxShadow: '0 1px 6px rgba(0,0,0,0.07)', display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
                    {/* Header */}
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingBottom: '1rem', borderBottom: '1px solid #f1f5f9' }}>
                      <div style={{ height: '22px', width: '160px', borderRadius: '6px', background: 'linear-gradient(90deg,#f1f5f9 25%,#e2e8f0 50%,#f1f5f9 75%)', backgroundSize: '200% 100%', animation: 'shimmer 1.4s infinite' }} />
                      <div style={{ height: '22px', width: '100px', borderRadius: '6px', background: 'linear-gradient(90deg,#f1f5f9 25%,#e2e8f0 50%,#f1f5f9 75%)', backgroundSize: '200% 100%', animation: 'shimmer 1.4s infinite' }} />
                    </div>
                    {/* Form fields */}
                    {[2, 2, 1, 2, 1].map((cols, rowIdx) => (
                      <div key={rowIdx} style={{ display: 'grid', gridTemplateColumns: `repeat(${cols}, 1fr)`, gap: '0.75rem' }}>
                        {Array.from({ length: cols }).map((_, colIdx) => (
                          <div key={colIdx}>
                            <div style={{ height: '12px', width: '80px', borderRadius: '4px', marginBottom: '8px', background: 'linear-gradient(90deg,#f1f5f9 25%,#e2e8f0 50%,#f1f5f9 75%)', backgroundSize: '200% 100%', animation: 'shimmer 1.4s infinite' }} />
                            <div style={{ height: '38px', borderRadius: '8px', background: 'linear-gradient(90deg,#f1f5f9 25%,#e2e8f0 50%,#f1f5f9 75%)', backgroundSize: '200% 100%', animation: 'shimmer 1.4s infinite' }} />
                          </div>
                        ))}
                      </div>
                    ))}
                  </div>
                </div>
              ) : styleQueue.length === 0 ? (
                /* Empty state */
                <div style={{ backgroundColor: '#fff', border: '1.5px solid #e7e5e4', borderRadius: '16px', padding: '3.5rem 1.5rem', textAlign: 'center', boxShadow: '0 2px 12px rgba(0,0,0,0.05)' }}>
                  <div style={{ width: '72px', height: '72px', borderRadius: '50%', background: 'linear-gradient(135deg, #fdf8f5, #f5efe6)', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 1.25rem', border: '2px solid #e9d5b8' }}>
                    <Layers size={32} color="#c9a87a" />
                  </div>
                  <h3 style={{ fontWeight: 700, color: '#334155', marginBottom: '0.5rem' }}>No styles selected yet</h3>
                  <p style={{ color: '#64748b', fontSize: '0.9rem', maxWidth: '380px', margin: '0 auto' }}>
                    Choose a <strong>Buyer</strong> above, then pick one or more <strong>Style Numbers</strong> from the multi-select dropdown to build your editing queue.
                  </p>
                </div>
              ) : (
                /* 2-Column Layout (desktop) / Stacked panels (mobile) */
                <div className="bm-multi-form-container">

                  {/* ── Left Sidebar ── */}
                  <div className={`bm-sidebar-panel${mobilePanelView === 'editor' ? ' bm-mobile-hidden' : ''}`}>
                    {/* Section header */}
                    <div className="bm-sidebar-header">
                      <h4>Selected Styles ({styleQueue.length})</h4>
                      <div className="bm-sidebar-search">
                        <Search size={14} color="#64748b" />
                        <input
                          type="text"
                          placeholder="Search style..."
                          value={sidebarSearch}
                          onChange={e => setSidebarSearch(e.target.value)}
                        />
                      </div>
                    </div>

                    {/* Style list */}
                    <div className="bm-style-list">
                      {styleQueue
                        .filter(q => !sidebarSearch || q.formData.style_no?.toLowerCase().includes(sidebarSearch.toLowerCase()) || q.formData.product_name?.toLowerCase().includes(sidebarSearch.toLowerCase()))
                        .map((q) => {
                          const realIdx = styleQueue.indexOf(q);
                          const isActive = realIdx === activeStyleIdx;
                          const badgeClass =
                            q.status === 'saved'
                              ? 'bm-badge-saved'
                              : q.status === 'error'
                              ? 'bm-badge-error'
                              : isActive
                              ? 'bm-badge-editing'
                              : q.status === 'editing'
                              ? 'bm-badge-editing'
                              : 'bm-badge-unsaved';
                          const badgeLabel =
                            q.status === 'saved'
                              ? 'Saved'
                              : q.status === 'error'
                              ? 'Error'
                              : q.status === 'editing'
                              ? 'Editing'
                              : isActive
                              ? 'Editing'
                              : 'Unsaved';
                          return (
                            <div
                              key={q.queueId || `${q.sampleId || 'style'}-${realIdx}`}
                              className={`bm-style-card ${isActive ? 'active' : ''}`}
                              onClick={() => { setActiveStyleIdx(realIdx); setMobilePanelView('editor'); }}
                            >
                              <div className="bm-style-card-num">{realIdx + 1}</div>
                              <div className="bm-style-card-info">
                                <div className="bm-style-card-code">{q.formData.style_no || `Style ${realIdx + 1}`}</div>
                                <div className="bm-style-card-name">{q.formData.product_name || '—'}</div>
                              </div>
                              <span className={`bm-badge ${badgeClass}`}>{badgeLabel}</span>
                              <div className="bm-style-card-actions">
                                <button
                                  type="button"
                                  className="bm-style-card-duplicate"
                                  onClick={e => {
                                    e.stopPropagation();
                                    handleDuplicateStyleVariant(realIdx);
                                  }}
                                  title="Duplicate style to create another finish / SKU variant"
                                  aria-label={`Duplicate ${q.formData.style_no || `Style ${realIdx + 1}`}`}
                                >
                                  <Copy size={13} />
                                </button>
                                <button
                                  type="button"
                                  className="bm-style-card-remove"
                                  onClick={e => {
                                    e.stopPropagation();
                                    handleRemoveStyleFromQueue(realIdx);
                                  }}
                                  title={q.existingId ? 'Delete saved style from Buyer Master' : 'Remove style from selected list'}
                                  aria-label={`Remove ${q.formData.style_no || `Style ${realIdx + 1}`}`}
                                >
                                  <Trash2 size={14} />
                                </button>
                              </div>
                              <ChevronRight size={16} color="#94a3b8" className="bm-mobile-chevron" />
                            </div>
                          );
                        })}
                    </div>

                    {/* Footer: progress on desktop, label + Next button on mobile */}
                    <div className="bm-sidebar-footer">
                      <div className="bm-desktop-only" style={{ flexDirection: 'column', width: '100%' }}>
                        <div className="bm-sidebar-progress-text">
                          {styleQueue.filter(q => q.status === 'saved').length} of {styleQueue.length} saved
                        </div>
                        <div className="bm-sidebar-progress-bar">
                          <div style={{ height: '100%', background: '#16a34a', borderRadius: '6px', width: `${(styleQueue.filter(q => q.status === 'saved').length / styleQueue.length) * 100}%`, transition: 'width 0.4s ease' }} />
                        </div>
                      </div>

                      {/* Mobile Footer Row: Left Text + Right Next Button */}
                      <div className="bm-mobile-footer-row">
                        <span className="bm-mobile-footer-label">
                          Editing Style {activeStyleIdx + 1} of {styleQueue.length}
                        </span>
                        <button
                          type="button"
                          className="bm-mobile-next-btn"
                          onClick={() => setMobilePanelView('editor')}
                        >
                          Next <ChevronRight size={16} />
                        </button>
                      </div>
                    </div>
                  </div>


                  {/* ── Right Main Editor ── */}
                  <div className={`bm-main-editor${mobilePanelView === 'list' ? ' bm-mobile-hidden' : ''}`}>
                    {/* Editor Header */}
                    <div className="bm-editor-header">
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                        {/* Mobile back to list */}
                        <button
                          type="button"
                          className="bm-mobile-back-btn"
                          onClick={() => setMobilePanelView('list')}
                          title="Back to style list"
                        >
                          <ArrowLeft size={16} />
                        </button>
                        <div>
                          <div style={{ fontWeight: 700, fontSize: '1rem', color: '#1e293b' }}>
                            Style Details
                          </div>
                          <div style={{ fontSize: '0.82rem', color: '#64748b', marginTop: '2px' }}>
                            {activeItem?.formData.style_no || '—'} · {activeItem?.formData.product_name || '—'}
                          </div>
                        </div>
                      </div>
                      <div className="bm-editor-nav">
                        <button
                          type="button"
                          className="bm-duplicate-variant-btn"
                          onClick={() => handleDuplicateStyleVariant(activeStyleIdx)}
                          disabled={!activeItem}
                          title="Duplicate this style to create another finish / SKU variant"
                        >
                          <Copy size={14} /> Duplicate Variant
                        </button>
                        <button type="button" disabled={activeStyleIdx === 0} onClick={() => setActiveStyleIdx(i => i - 1)}>
                          <ChevronLeft size={14} /> Prev
                        </button>
                        <span className="bm-editor-nav-counter">{activeStyleIdx + 1} / {styleQueue.length}</span>
                        <button type="button" disabled={activeStyleIdx === styleQueue.length - 1} onClick={() => setActiveStyleIdx(i => i + 1)}>
                          Next <ChevronRight size={14} />
                        </button>
                      </div>
                    </div>

                    {/* Error for this style */}
                    {activeItem?.error && (
                      <div style={{ margin: '1rem 1.5rem 0', backgroundColor: '#fef2f2', border: '1.5px solid #fca5a5', borderRadius: '10px', padding: '0.65rem 1rem', display: 'flex', alignItems: 'center', gap: '0.6rem', color: '#991b1b', fontSize: '0.88rem', fontWeight: 600 }}>
                        <AlertCircle size={16} color="#dc2626" style={{ flexShrink: 0 }} />
                        <span>{activeItem.error}</span>
                      </div>
                    )}

                    {/* Form body */}
                    {activeItem && (
                      <div className="bm-editor-body">
                        {/* Style Information */}
                        <div className="form-section">
                          <h3 className="form-section-title">📋 Style Information</h3>
                          <div className="form-grid-2">
                            <div className="form-group">
                              <label className="form-label" style={{ fontWeight: 600 }}>Style No *</label>
                              <input
                                ref={styleNoInputRef}
                                required
                                type="text"
                                maxLength={100}
                                className="form-input"
                                style={{
                                  borderColor: activeItem.fieldErrors?.style_no ? '#dc2626' : undefined,
                                  backgroundColor: activeItem.fieldErrors?.style_no ? '#fff5f5' : undefined
                                }}
                                value={activeItem.formData.style_no}
                                onChange={e => updateActiveField('style_no', e.target.value)}
                                placeholder="e.g. STY-1002"
                              />
                              {activeItem.fieldErrors?.style_no && (
                                <div style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#dc2626', fontSize: '0.78rem', marginTop: '4px' }}>
                                  <AlertCircle size={13} style={{ flexShrink: 0 }} />
                                  <span>{activeItem.fieldErrors.style_no}</span>
                                </div>
                              )}
                            </div>
                            <div className="form-group">
                              <label className="form-label" style={{ fontWeight: 600 }}>Buyer Code *</label>
                              <input
                                required
                                type="text"
                                maxLength={50}
                                className="form-input"
                                style={{
                                  borderColor: activeItem.fieldErrors?.buyer_code ? '#dc2626' : undefined,
                                  backgroundColor: activeItem.fieldErrors?.buyer_code ? '#fff5f5' : undefined
                                }}
                                value={activeItem.formData.buyer_code}
                                onChange={e => updateActiveField('buyer_code', e.target.value)}
                                placeholder="e.g. BYR-001"
                              />
                              {activeItem.fieldErrors?.buyer_code && (
                                <div style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#dc2626', fontSize: '0.78rem', marginTop: '4px' }}>
                                  <AlertCircle size={13} style={{ flexShrink: 0 }} />
                                  <span>{activeItem.fieldErrors.buyer_code}</span>
                                </div>
                              )}
                            </div>
                            <div className="form-group" style={{ gridColumn: '1 / -1' }}>
                              <label className="form-label" style={{ fontWeight: 600 }}>Product Name *</label>
                              <input
                                ref={styleNoInputRef}
                                required
                                type="text"
                                maxLength={100}
                                className="form-input"
                                style={{
                                  borderColor: activeItem.fieldErrors?.product_name ? '#dc2626' : undefined,
                                  backgroundColor: activeItem.fieldErrors?.product_name ? '#fff5f5' : undefined
                                }}
                                value={activeItem.formData.product_name}
                                onChange={e => updateActiveField('product_name', e.target.value)}
                                placeholder="e.g. Mango Wood Dining Table"
                              />
                              {activeItem.fieldErrors?.product_name && (
                                <div style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#dc2626', fontSize: '0.78rem', marginTop: '4px' }}>
                                  <AlertCircle size={13} style={{ flexShrink: 0 }} />
                                  <span>{activeItem.fieldErrors.product_name}</span>
                                </div>
                              )}
                            </div>

                            {/* Product Description */}
                            <div className="form-group" style={{ gridColumn: '1 / -1' }}>
                              <label className="form-label" style={{ fontWeight: 600 }}>Product Description</label>
                              <textarea
                                className="form-input"
                                rows="2"
                                value={activeItem.formData.description || ''}
                                onChange={e => updateActiveField('description', e.target.value)}
                                placeholder="Detailed product description, design characteristics, joinery notes..."
                              />
                            </div>

                            {/* Materials */}
                            <div className="form-group" style={{ gridColumn: '1 / -1', background: '#f9fafb', padding: '0.75rem', borderRadius: '8px', border: '1px solid #e5e7eb' }}>
                              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.5rem' }}>
                                <label className="form-label" style={{ marginBottom: 0, fontWeight: 600 }}>Material(s) / Wood Type</label>
                                <button type="button" className="btn-secondary" style={{ padding: '0.25rem 0.6rem', fontSize: '0.8rem', background: '#fff' }}
                                  onClick={() => updateActiveMaterials([...activeItem.materialsList, ''])}>+ Add</button>
                              </div>
                              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
                                {activeItem.materialsList.map((mat, idx) => (
                                  <div key={idx} style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                                    <input type="text" className="form-input" value={mat}
                                      onChange={e => { const l = [...activeItem.materialsList]; l[idx] = e.target.value; updateActiveMaterials(l); }}
                                      placeholder={`Material ${idx + 1}`} />
                                    {activeItem.materialsList.length > 1 && (
                                      <button type="button" onClick={() => updateActiveMaterials(activeItem.materialsList.filter((_, i) => i !== idx))} style={{ background: 'none', border: 'none', color: '#ef4444', cursor: 'pointer', padding: '0.2rem' }}><X size={16} /></button>
                                    )}
                                  </div>
                                ))}
                              </div>
                            </div>

                            {/* Categorized Finishes & Coatings */}
                            <div className="form-group" style={{
                              gridColumn: '1 / -1',
                              padding: '1rem 1.15rem',
                              borderRadius: '10px',
                              border: '1px solid #e5e7eb',
                              backgroundColor: '#fafaf9'
                            }}>
                              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.65rem', flexWrap: 'wrap', gap: '8px' }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                                  <label className="form-label" style={{ marginBottom: 0, fontWeight: 700, color: '#334155' }}>
                                    Finishes & Coatings Catalog
                                  </label>
                                  <a
                                    href="/finishing"
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    style={{
                                      fontSize: '0.73rem',
                                      color: '#8b5a2b',
                                      textDecoration: 'none',
                                      display: 'inline-flex',
                                      alignItems: 'center',
                                      gap: '3px',
                                      fontWeight: 600,
                                      backgroundColor: '#fdf8f5',
                                      padding: '2px 8px',
                                      borderRadius: '6px',
                                      border: '1px solid #ebd8c8'
                                    }}
                                    title="Open Finish Section in new tab to add or manage finishes"
                                  >
                                    <span>Finishing Section ↗</span>
                                  </a>
                                </div>
                                <span style={{ fontSize: '0.75rem', color: '#64748b' }}>
                                  Add categorized finishes for this style:
                                </span>
                              </div>

                              {/* Add Finish Category Buttons Bar */}
                              <div style={{
                                display: 'flex',
                                alignItems: 'center',
                                gap: '0.45rem',
                                flexWrap: 'wrap',
                                padding: '0.55rem 0.65rem',
                                backgroundColor: '#ffffff',
                                borderRadius: '8px',
                                border: '1px solid #e2e8f0',
                                marginBottom: '0.85rem'
                              }}>
                                <span style={{ fontSize: '0.75rem', fontWeight: 750, color: '#64748b', marginRight: '3px' }}>
                                  + Add:
                                </span>
                                {Object.values(FINISH_CATEGORIES_CONFIG).map(cat => {
                                  const Icon = cat.icon;
                                  return (
                                    <button
                                      key={cat.id}
                                      type="button"
                                      onClick={() => addActiveFinishField(cat.id)}
                                      style={{
                                        padding: '4px 9px',
                                        fontSize: '0.75rem',
                                        fontWeight: 700,
                                        borderRadius: '6px',
                                        border: `1px solid ${cat.border}`,
                                        backgroundColor: cat.bg,
                                        color: cat.color,
                                        cursor: 'pointer',
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: '4px',
                                        transition: 'all 0.15s ease'
                                      }}
                                      onMouseEnter={e => e.currentTarget.style.filter = 'brightness(0.96)'}
                                      onMouseLeave={e => e.currentTarget.style.filter = 'none'}
                                      title={`Add ${cat.label} field`}
                                    >
                                      <Icon size={13} />
                                      <span>+ {cat.label}</span>
                                    </button>
                                  );
                                })}
                              </div>

                              {/* Finishes Input List */}
                              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.55rem' }}>
                                {(activeItem.finishesList || []).map((finItem, idx) => {
                                  const currentVal = typeof finItem === 'string' ? finItem : (finItem?.value || '');
                                  const currentCat = typeof finItem === 'string' ? detectFinishCategory(currentVal, finishesOptions) : (finItem?.category || 'wood');
                                  const catConfig = FINISH_CATEGORIES_CONFIG[currentCat] || FINISH_CATEGORIES_CONFIG.wood;
                                  const CatIcon = catConfig.icon;

                                  const catOptions = getOptionsForCategory(currentCat);
                                  const isCustomOrLegacy = currentVal && !finishesOptions.some(f => f.name === currentVal || f.id === currentVal);
                                  const optionsForField = isCustomOrLegacy
                                    ? [
                                        catOptions[0],
                                        { value: currentVal, label: `${currentVal} (Unregistered / Custom)`, badge: 'Custom' },
                                        ...catOptions.slice(1)
                                      ]
                                    : catOptions;

                                  return (
                                    <div
                                      key={finItem?.id || idx}
                                      style={{
                                        display: 'flex',
                                        gap: '0.5rem',
                                        alignItems: 'center',
                                        backgroundColor: '#ffffff',
                                        padding: '6px 8px',
                                        borderRadius: '8px',
                                        border: '1px solid #e5e7eb'
                                      }}
                                    >
                                      {/* Category Badge & Switcher */}
                                      <div style={{ position: 'relative', flexShrink: 0 }}>
                                        <select
                                          value={currentCat}
                                          onChange={e => handleActiveFinishCategoryChange(idx, e.target.value)}
                                          style={{
                                            appearance: 'none',
                                            WebkitAppearance: 'none',
                                            padding: '5px 22px 5px 22px',
                                            fontSize: '0.74rem',
                                            fontWeight: 750,
                                            borderRadius: '6px',
                                            border: `1.5px solid ${catConfig.border}`,
                                            backgroundColor: catConfig.bg,
                                            color: catConfig.color,
                                            cursor: 'pointer',
                                            outline: 'none',
                                            lineHeight: 1.2
                                          }}
                                          title="Click to switch finish category"
                                        >
                                          {Object.values(FINISH_CATEGORIES_CONFIG).map(c => (
                                            <option key={c.id} value={c.id}>
                                              {c.shortLabel}
                                            </option>
                                          ))}
                                        </select>
                                        <span style={{
                                          position: 'absolute',
                                          left: '6px',
                                          top: '50%',
                                          transform: 'translateY(-50%)',
                                          pointerEvents: 'none',
                                          display: 'flex',
                                          alignItems: 'center',
                                          color: catConfig.color
                                        }}>
                                          <CatIcon size={12} />
                                        </span>
                                        <span style={{
                                          position: 'absolute',
                                          right: '6px',
                                          top: '50%',
                                          transform: 'translateY(-50%)',
                                          pointerEvents: 'none',
                                          fontSize: '0.62rem',
                                          color: catConfig.color
                                        }}>
                                          ▼
                                        </span>
                                      </div>

                                      {/* Catalog Dropdown */}
                                      <div style={{ flex: 1, minWidth: 0 }}>
                                        <CustomSelect
                                          value={currentVal}
                                          onChange={(e, val) => handleActiveFinishItemChange(idx, val !== undefined ? val : (e?.target ? e.target.value : e))}
                                          options={optionsForField}
                                          placeholder={catConfig.placeholder}
                                          searchable={true}
                                          searchPlaceholder={`Search ${catConfig.label.toLowerCase()}...`}
                                        />
                                      </div>

                                      {/* Remove button */}
                                      {(activeItem.finishesList || []).length > 1 && (
                                        <button
                                          type="button"
                                          onClick={() => removeActiveFinishField(idx)}
                                          style={{
                                            background: '#fee2e2',
                                            border: '1px solid #fecaca',
                                            color: '#dc2626',
                                            cursor: 'pointer',
                                            padding: '5px',
                                            display: 'flex',
                                            alignItems: 'center',
                                            justifyContent: 'center',
                                            borderRadius: '6px',
                                            flexShrink: 0
                                          }}
                                          title={`Remove this ${catConfig.label}`}
                                        >
                                          <X size={16} />
                                        </button>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            </div>

                            {/* Leg Color & Table Top Colour */}
                            <div className="form-group">
                              <label className="form-label" style={{ fontWeight: 600 }}>Leg Color</label>
                              <input
                                type="text"
                                maxLength={150}
                                className="form-input"
                                style={{
                                  borderColor: activeItem.fieldErrors?.leg_color ? '#dc2626' : undefined,
                                  backgroundColor: activeItem.fieldErrors?.leg_color ? '#fff5f5' : undefined
                                }}
                                value={activeItem.formData.leg_color || ''}
                                onChange={e => updateActiveField('leg_color', e.target.value)}
                                placeholder="e.g. Matt Black, Brass Gold..."
                              />
                              {activeItem.fieldErrors?.leg_color && (
                                <div style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#dc2626', fontSize: '0.78rem', marginTop: '4px' }}>
                                  <AlertCircle size={13} style={{ flexShrink: 0 }} />
                                  <span>{activeItem.fieldErrors.leg_color}</span>
                                </div>
                              )}
                            </div>
                            <div className="form-group">
                              <label className="form-label" style={{ fontWeight: 600 }}>Table Top Colour</label>
                              <input
                                type="text"
                                maxLength={150}
                                className="form-input"
                                style={{
                                  borderColor: activeItem.fieldErrors?.table_top_color ? '#dc2626' : undefined,
                                  backgroundColor: activeItem.fieldErrors?.table_top_color ? '#fff5f5' : undefined
                                }}
                                value={activeItem.formData.table_top_color || ''}
                                onChange={e => updateActiveField('table_top_color', e.target.value)}
                                placeholder="e.g. Natural Teak, Walnut, White Carrara..."
                              />
                              {activeItem.fieldErrors?.table_top_color && (
                                <div style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#dc2626', fontSize: '0.78rem', marginTop: '4px' }}>
                                  <AlertCircle size={13} style={{ flexShrink: 0 }} />
                                  <span>{activeItem.fieldErrors.table_top_color}</span>
                                </div>
                              )}
                            </div>

                            <div className="bm-price-units-row" style={{ gridColumn: '1 / -1', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '0.75rem' }}>
                              <div className="form-group">
                                <label className="form-label" style={{ fontWeight: 600 }}>Price (USD)</label>
                                <input
                                  type="number"
                                  step="0.01"
                                  min="0"
                                  max="9999999999.99"
                                  className="form-input"
                                  style={{
                                    borderColor: activeItem.fieldErrors?.price_usd ? '#dc2626' : undefined,
                                    backgroundColor: activeItem.fieldErrors?.price_usd ? '#fff5f5' : undefined
                                  }}
                                  value={activeItem.formData.price_usd}
                                  onChange={e => updateActiveField('price_usd', e.target.value)}
                                  placeholder="e.g. 150.00"
                                />
                                {activeItem.fieldErrors?.price_usd ? (
                                  <div style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#dc2626', fontSize: '0.78rem', marginTop: '4px' }}>
                                    <AlertCircle size={13} style={{ flexShrink: 0 }} />
                                    <span>{activeItem.fieldErrors.price_usd}</span>
                                  </div>
                                ) : (
                                  <div style={{ fontSize: '0.74rem', color: '#78716c', marginTop: '2px' }}>Max 10 whole digits + 2 decimals</div>
                                )}
                              </div>
                              <div className="form-group">
                                <label className="form-label" style={{ fontWeight: 600 }}>FOB CITY (Price per Unit)</label>
                                <input
                                  type="number"
                                  step="0.01"
                                  min="0"
                                  max="9999999999.99"
                                  className="form-input"
                                  style={{
                                    borderColor: activeItem.fieldErrors?.fob_city ? '#dc2626' : undefined,
                                    backgroundColor: activeItem.fieldErrors?.fob_city ? '#fff5f5' : undefined
                                  }}
                                  value={activeItem.formData.fob_city || ''}
                                  onChange={e => updateActiveField('fob_city', e.target.value)}
                                  placeholder="e.g. 155.00"
                                />
                                {activeItem.fieldErrors?.fob_city && (
                                  <div style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#dc2626', fontSize: '0.78rem', marginTop: '4px' }}>
                                    <AlertCircle size={13} style={{ flexShrink: 0 }} />
                                    <span>{activeItem.fieldErrors.fob_city}</span>
                                  </div>
                                )}
                              </div>
                              <div className="form-group">
                                <label className="form-label" style={{ fontWeight: 600 }}>Units</label>
                                <input
                                  type="number"
                                  min="0"
                                  className="form-input"
                                  style={{
                                    borderColor: activeItem.fieldErrors?.units ? '#dc2626' : undefined,
                                    backgroundColor: activeItem.fieldErrors?.units ? '#fff5f5' : undefined
                                  }}
                                  value={activeItem.formData.units}
                                  onChange={e => updateActiveField('units', e.target.value)}
                                  placeholder="e.g. 0"
                                />
                                {activeItem.fieldErrors?.units && (
                                  <div style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#dc2626', fontSize: '0.78rem', marginTop: '4px' }}>
                                    <AlertCircle size={13} style={{ flexShrink: 0 }} />
                                    <span>{activeItem.fieldErrors.units}</span>
                                  </div>
                                )}
                              </div>
                              <div className="form-group">
                                <label className="form-label" style={{ fontWeight: 600 }}>Total Amount ($)</label>
                                <input
                                  type="number"
                                  step="0.01"
                                  min="0"
                                  className="form-input"
                                  style={{
                                    borderColor: activeItem.fieldErrors?.total_amount ? '#dc2626' : undefined,
                                    backgroundColor: activeItem.fieldErrors?.total_amount ? '#fff5f5' : undefined
                                  }}
                                  value={activeItem.formData.total_amount}
                                  onChange={e => updateActiveField('total_amount', e.target.value)}
                                  placeholder="Auto calculated"
                                />
                                {activeItem.fieldErrors?.total_amount && (
                                  <div style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#dc2626', fontSize: '0.78rem', marginTop: '4px' }}>
                                    <AlertCircle size={13} style={{ flexShrink: 0 }} />
                                    <span>{activeItem.fieldErrors.total_amount}</span>
                                  </div>
                                )}
                              </div>
                            </div>
                            <div className="form-group" style={{ gridColumn: '1 / -1' }}>
                              <label className="form-label">Remark</label>
                              <textarea className="form-input" rows="2" value={activeItem.formData.remark} onChange={e => updateActiveField('remark', e.target.value)} placeholder="Any specific requirements..."></textarea>
                            </div>
                          </div>
                        </div>

                        {/* Product Size */}
                        <div className="form-section">
                          <h3 className="form-section-title">📐 Product Size</h3>
                          <SizeGroup
                            label="Dimensions (cm)"
                            prefix="size"
                            values={activeItem.formData}
                            onChange={(key, val) => updateActiveField(key, val)}
                            errors={activeItem.fieldErrors || {}}
                          />
                        </div>

                        {/* More Details */}
                        <div className="form-section">
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
                            <h3 className="form-section-title" style={{ margin: 0 }}>➕ More Details (Optional)</h3>
                            <button type="button" onClick={() => updateActiveMoreDetails(!activeItem.showMoreDetails)} style={{ background: 'none', border: '1px solid #e2e8f0', padding: '4px 12px', borderRadius: '4px', cursor: 'pointer', fontSize: '0.85rem' }}>
                              {activeItem.showMoreDetails ? 'Hide' : 'Show'}
                            </button>
                          </div>
                          {activeItem.showMoreDetails && (
                            <div className="form-grid-2">
                              <div className="form-group" style={{ gridColumn: '1 / -1' }}><label className="form-label">Vendor Details</label><textarea className="form-input" rows="2" value={activeItem.formData.vendor_details} onChange={e => updateActiveField('vendor_details', e.target.value)} placeholder="Vendor name, contact..."></textarea></div>
                              <div className="form-group">
                                <label className="form-label">Vendor Price</label>
                                <input
                                  type="number"
                                  step="0.01"
                                  min="0"
                                  className="form-input"
                                  style={{
                                    borderColor: activeItem.fieldErrors?.vendor_price ? '#dc2626' : undefined,
                                    backgroundColor: activeItem.fieldErrors?.vendor_price ? '#fff5f5' : undefined
                                  }}
                                  value={activeItem.formData.vendor_price}
                                  onChange={e => updateActiveField('vendor_price', e.target.value)}
                                />
                                {activeItem.fieldErrors?.vendor_price && (
                                  <div style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#dc2626', fontSize: '0.78rem', marginTop: '4px' }}>
                                    <AlertCircle size={13} style={{ flexShrink: 0 }} />
                                    <span>{activeItem.fieldErrors.vendor_price}</span>
                                  </div>
                                )}
                              </div>
                              <div className="form-group">
                                <label className="form-label">Costing</label>
                                <input
                                  type="number"
                                  step="0.01"
                                  min="0"
                                  className="form-input"
                                  style={{
                                    borderColor: activeItem.fieldErrors?.costing ? '#dc2626' : undefined,
                                    backgroundColor: activeItem.fieldErrors?.costing ? '#fff5f5' : undefined
                                  }}
                                  value={activeItem.formData.costing}
                                  onChange={e => updateActiveField('costing', e.target.value)}
                                />
                                {activeItem.fieldErrors?.costing && (
                                  <div style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#dc2626', fontSize: '0.78rem', marginTop: '4px' }}>
                                    <AlertCircle size={13} style={{ flexShrink: 0 }} />
                                    <span>{activeItem.fieldErrors.costing}</span>
                                  </div>
                                )}
                              </div>
                              <div className="form-group">
                                <label className="form-label">Purchase Price</label>
                                <input
                                  type="number"
                                  step="0.01"
                                  min="0"
                                  className="form-input"
                                  style={{
                                    borderColor: activeItem.fieldErrors?.purchase_price ? '#dc2626' : undefined,
                                    backgroundColor: activeItem.fieldErrors?.purchase_price ? '#fff5f5' : undefined
                                  }}
                                  value={activeItem.formData.purchase_price}
                                  onChange={e => updateActiveField('purchase_price', e.target.value)}
                                />
                                {activeItem.fieldErrors?.purchase_price && (
                                  <div style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#dc2626', fontSize: '0.78rem', marginTop: '4px' }}>
                                    <AlertCircle size={13} style={{ flexShrink: 0 }} />
                                    <span>{activeItem.fieldErrors.purchase_price}</span>
                                  </div>
                                )}
                              </div>
                              <div className="form-group">
                                <label className="form-label">CBM</label>
                                <input
                                  type="number"
                                  step="0.0001"
                                  min="0"
                                  className="form-input"
                                  style={{
                                    borderColor: activeItem.fieldErrors?.cbm ? '#dc2626' : undefined,
                                    backgroundColor: activeItem.fieldErrors?.cbm ? '#fff5f5' : undefined
                                  }}
                                  value={activeItem.formData.cbm}
                                  onChange={e => updateActiveField('cbm', e.target.value)}
                                  placeholder="e.g. 0.1250"
                                />
                                {activeItem.fieldErrors?.cbm ? (
                                  <div style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#dc2626', fontSize: '0.78rem', marginTop: '4px' }}>
                                    <AlertCircle size={13} style={{ flexShrink: 0 }} />
                                    <span>{activeItem.fieldErrors.cbm}</span>
                                  </div>
                                ) : (
                                  <div style={{ fontSize: '0.74rem', color: '#78716c', marginTop: '2px' }}>Max 6 whole digits + 4 decimals</div>
                                )}
                              </div>
                              <div className="form-group">
                                <label className="form-label">Total CBM</label>
                                <input
                                  type="number"
                                  step="0.0001"
                                  min="0"
                                  className="form-input"
                                  style={{
                                    borderColor: activeItem.fieldErrors?.total_cbm ? '#dc2626' : undefined,
                                    backgroundColor: activeItem.fieldErrors?.total_cbm ? '#fff5f5' : undefined
                                  }}
                                  value={activeItem.formData.total_cbm}
                                  onChange={e => updateActiveField('total_cbm', e.target.value)}
                                  placeholder="Auto calculated"
                                />
                                {activeItem.fieldErrors?.total_cbm && (
                                  <div style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#dc2626', fontSize: '0.78rem', marginTop: '4px' }}>
                                    <AlertCircle size={13} style={{ flexShrink: 0 }} />
                                    <span>{activeItem.fieldErrors.total_cbm}</span>
                                  </div>
                                )}
                              </div>
                              <div className="form-group">
                                <label className="form-label">Net Weight (kg)</label>
                                <input
                                  type="number"
                                  step="0.01"
                                  min="0"
                                  className="form-input"
                                  style={{
                                    borderColor: activeItem.fieldErrors?.net_weight ? '#dc2626' : undefined,
                                    backgroundColor: activeItem.fieldErrors?.net_weight ? '#fff5f5' : undefined
                                  }}
                                  value={activeItem.formData.net_weight}
                                  onChange={e => updateActiveField('net_weight', e.target.value)}
                                />
                                {activeItem.fieldErrors?.net_weight && (
                                  <div style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#dc2626', fontSize: '0.78rem', marginTop: '4px' }}>
                                    <AlertCircle size={13} style={{ flexShrink: 0 }} />
                                    <span>{activeItem.fieldErrors.net_weight}</span>
                                  </div>
                                )}
                              </div>
                              <div className="form-group">
                                <label className="form-label">Gross Weight (kg)</label>
                                <input
                                  type="number"
                                  step="0.01"
                                  min="0"
                                  className="form-input"
                                  style={{
                                    borderColor: activeItem.fieldErrors?.gross_weight ? '#dc2626' : undefined,
                                    backgroundColor: activeItem.fieldErrors?.gross_weight ? '#fff5f5' : undefined
                                  }}
                                  value={activeItem.formData.gross_weight}
                                  onChange={e => updateActiveField('gross_weight', e.target.value)}
                                />
                                {activeItem.fieldErrors?.gross_weight && (
                                  <div style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#dc2626', fontSize: '0.78rem', marginTop: '4px' }}>
                                    <AlertCircle size={13} style={{ flexShrink: 0 }} />
                                    <span>{activeItem.fieldErrors.gross_weight}</span>
                                  </div>
                                )}
                              </div>
                              <div className="form-group" style={{ gridColumn: '1 / -1' }}>
                                <SizeGroup label="Box Size Dimensions (cm)" prefix="box" values={activeItem.formData} onChange={(key, val) => updateActiveField(key, val)} errors={activeItem.fieldErrors || {}} />
                              </div>
                              <div className="form-group">
                                <label className="form-label">Box Size Summary</label>
                                <input type="text" className="form-input" value={activeItem.formData.box_size} onChange={e => updateActiveField('box_size', e.target.value)} placeholder="e.g. 100 x 50 x 50 cm" />
                              </div>
                              <div className="form-group">
                                <label className="form-label" style={{ fontWeight: 600 }}>CTN (Units per Box)</label>
                                <input
                                  type="text"
                                  maxLength={150}
                                  className="form-input"
                                  style={{
                                    borderColor: activeItem.fieldErrors?.ctn ? '#dc2626' : undefined,
                                    backgroundColor: activeItem.fieldErrors?.ctn ? '#fff5f5' : undefined
                                  }}
                                  value={activeItem.formData.ctn || ''}
                                  onChange={e => updateActiveField('ctn', e.target.value)}
                                  placeholder='e.g. 1, 2, "Box 1 - Top"'
                                />
                                {activeItem.fieldErrors?.ctn && (
                                  <div style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#dc2626', fontSize: '0.78rem', marginTop: '4px' }}>
                                    <AlertCircle size={13} style={{ flexShrink: 0 }} />
                                    <span>{activeItem.fieldErrors.ctn}</span>
                                  </div>
                                )}
                              </div>

                              {/* Packaging Image */}
                              <div className="form-group" style={{ gridColumn: '1 / -1' }}>
                                <label className="form-label" style={{ fontWeight: 650 }}>Packaging Image</label>
                                <CustomFileUpload icon={Package}
                                  singleFile={activeItem.packagingFile || null}
                                  onChange={file => {
                                    setBmIsDirty(true);
                                    setStyleQueue(prev => {
                                      const n = [...prev];
                                      const errs = { ...(n[activeStyleIdx].fieldErrors || {}) };
                                      delete errs.packaging_image;
                                      n[activeStyleIdx] = { ...n[activeStyleIdx], packagingFile: file, status: 'editing', fieldErrors: errs, error: Object.keys(errs).length === 0 ? '' : n[activeStyleIdx].error };
                                      return n;
                                    });
                                  }}
                                  onRemoveNew={() => {
                                    setBmIsDirty(true);
                                    setStyleQueue(prev => {
                                      const n = [...prev];
                                      n[activeStyleIdx] = { ...n[activeStyleIdx], packagingFile: null, status: 'editing' };
                                      return n;
                                    });
                                  }}
                                />
                              </div>

                              {/* Finishing Images */}
                              <div className="form-group" style={{ gridColumn: '1 / -1' }}>
                                <label className="form-label" style={{ fontWeight: 650 }}>Finishing Images</label>
                                <CustomFileUpload multiple icon={ImageIcon}
                                  existingFiles={[]}
                                  newFiles={activeItem.finishingFiles || []}
                                  onChange={files => {
                                    setBmIsDirty(true);
                                    const mapped = files.map(f => ({ file: f, preview: URL.createObjectURL(f) }));
                                    setStyleQueue(prev => {
                                      const n = [...prev];
                                      const errs = { ...(n[activeStyleIdx].fieldErrors || {}) };
                                      delete errs.finishing_images;
                                      n[activeStyleIdx] = { ...n[activeStyleIdx], finishingFiles: [...(n[activeStyleIdx].finishingFiles || []), ...mapped], status: 'editing', fieldErrors: errs, error: Object.keys(errs).length === 0 ? '' : n[activeStyleIdx].error };
                                      return n;
                                    });
                                  }}
                                  onRemoveNew={idx => {
                                    setBmIsDirty(true);
                                    setStyleQueue(prev => {
                                      const n = [...prev];
                                      n[activeStyleIdx] = { ...n[activeStyleIdx], finishingFiles: n[activeStyleIdx].finishingFiles.filter((_, i) => i !== idx), status: 'editing' };
                                      return n;
                                    });
                                  }}
                                />
                              </div>
                            </div>
                          )}
                        </div>
                      </div>
                    )}

                    {/* Footer actions */}
                    <div className="bm-form-footer">
                      {/* Mobile: Prev/Next navigation row */}
                      <div className="bm-mobile-footer-nav">
                        <button
                          type="button"
                          className="bm-mobile-nav-btn"
                          disabled={activeStyleIdx === 0}
                          onClick={() => setActiveStyleIdx(i => i - 1)}
                        >
                          <ChevronLeft size={14} /> Previous
                        </button>
                        <span style={{ fontSize: '0.85rem', fontWeight: 700, color: '#8b5a2b' }}>
                          {activeStyleIdx + 1} / {styleQueue.length}
                        </span>
                        <button
                          type="button"
                          className="bm-mobile-nav-btn"
                          disabled={activeStyleIdx === styleQueue.length - 1}
                          onClick={() => setActiveStyleIdx(i => i + 1)}
                        >
                          Next <ChevronRight size={14} />
                        </button>
                      </div>

                      {/* Desktop: Cancel + Save Draft + Save Current + Save All */}
                      <button
                        type="button"
                        className="btn-secondary bm-desktop-only"
                        onClick={() => {
                          if (bmIsDirty && styleQueue.some(q => q.status !== 'saved')) {
                            bmConfirmExit('/buyer-masters');
                          } else {
                            closeModal();
                          }
                        }}
                      >Cancel</button>
                      <button
                        type="button"
                        className="btn-secondary bm-desktop-only"
                        onClick={() => bmHandleSaveDraft(true)}
                        disabled={batchSaving || styleQueue.length === 0 || styleQueue.every(q => q.status === 'saved')}
                        style={{
                          borderColor: '#d97706',
                          color: '#b45309',
                          backgroundColor: '#fffbeb',
                          opacity: (batchSaving || styleQueue.length === 0 || styleQueue.every(q => q.status === 'saved')) ? 0.5 : 1,
                          gap: '5px',
                          alignItems: 'center'
                        }}
                      >
                        <FileEdit size={15} /> Save as Draft
                      </button>
                      <button
                        type="button"
                        className="btn-secondary bm-desktop-only"
                        onClick={handleSaveCurrentStyle}
                        disabled={batchSaving || !activeItem || activeItem.status === 'saved'}
                        style={{ borderColor: '#8b5a2b', color: '#8b5a2b', opacity: (batchSaving || !activeItem || activeItem.status === 'saved') ? 0.5 : 1 }}
                      >
                        {activeItem?.status === 'saved' ? '✓ Saved' : 'Save Current Style'}
                      </button>
                      <button
                        type="button"
                        className="btn-primary bm-desktop-only"
                        onClick={handleSaveAllStyles}
                        disabled={batchSaving || styleQueue.every(q => q.status === 'saved')}
                        style={{ minWidth: '180px' }}
                      >
                        {batchSaving ? 'Saving...' : `Save All Styles (${styleQueue.filter(q => q.status !== 'saved').length})`}
                      </button>

                      {/* Mobile: Full-width Save buttons */}
                      <button
                        type="button"
                        className="bm-mobile-save-btn bm-mobile-save-current"
                        onClick={() => bmHandleSaveDraft(true)}
                        disabled={batchSaving || styleQueue.length === 0 || styleQueue.every(q => q.status === 'saved')}
                        style={{ borderColor: '#d97706', color: '#b45309', backgroundColor: '#fffbeb' }}
                      >
                        <FileEdit size={16} />
                        Save as Draft
                      </button>
                      <button
                        type="button"
                        className="bm-mobile-save-btn bm-mobile-save-current"
                        onClick={handleSaveCurrentStyle}
                        disabled={batchSaving || !activeItem || activeItem.status === 'saved'}
                      >
                        <FileText size={16} />
                        {activeItem?.status === 'saved' ? '✓ Saved' : 'Save Current Style'}
                      </button>
                      <button
                        type="button"
                        className="bm-mobile-save-btn bm-mobile-save-all"
                        onClick={handleSaveAllStyles}
                        disabled={batchSaving || styleQueue.every(q => q.status === 'saved')}
                      >
                        <Layers size={16} />
                        {batchSaving ? 'Saving...' : `Save All Styles (${styleQueue.filter(q => q.status !== 'saved').length})`}
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </>
          )}

          {/* Unsaved Changes Modal for new Buyer Master form */}
          <UnsavedChangesModal
            isOpen={bmShowExitModal}
            title="Unsaved Buyer Master Styles"
            message={`You have ${styleQueue.filter(q => q.status !== 'saved').length} unsaved style(s) in this queue. Save as draft to resume later, or discard your changes.`}
            onSave={null}
            onSaveDraft={() => bmHandleSaveDraft(true)}
            onDiscard={bmHandleDiscardAndExit}
            onCancel={bmHandleCancelExit}
          />
        </div>
      ) : (
        <>
          <style>{`
            @media (max-width: 768px) {
              .bm-header-actions {
                width: 100% !important;
                display: flex !important;
                gap: 0.5rem !important;
              }
              .bm-header-actions button {
                flex: 1 !important;
                justify-content: center !important;
              }
              .bm-filter-container {
                flex-direction: column !important;
                align-items: stretch !important;
                gap: 0.65rem !important;
              }
              .bm-search {
                width: 100% !important;
                max-width: 100% !important;
              }
              .bm-search input {
                height: 42px !important;
                max-height: 42px !important;
                box-sizing: border-box !important;
                border-radius: 10px !important;
              }
              .bm-export {
                width: 100% !important;
                flex-wrap: wrap !important;
                gap: 0.5rem !important;
              }
              .bm-export select {
                flex: 1 !important;
                min-width: 0 !important;
                border-radius: 10px !important;
              }
              .bm-export button {
                border-radius: 10px !important;
                padding: 0.55rem 1rem !important;
              }
              .bm-order {
                width: 100% !important;
                flex-direction: column !important;
                align-items: stretch !important;
                gap: 0.25rem !important;
              }
              .bm-order > div {
                width: 100% !important;
              }
            }
          `}</style>

          <div className="page-header" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.75rem', padding: '0 0.5rem 1rem' }}>
            <h2 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <FolderTree size={28} color="#7c3aed" style={{ flexShrink: 0 }} /> Buyer Master Style Registry
            </h2>
            <div className="bm-header-actions" style={{ display: 'flex', gap: '0.75rem', alignItems: 'center', flexWrap: 'wrap' }}>
              <button 
                type="button"
                onClick={() => { setIsImportModalOpen(true); setImportError(''); setImportErrorType(''); setImportSuccess(''); setImportFile(null); }} 
                className="btn-secondary"
                style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', backgroundColor: '#f5f3ff', borderColor: '#ddd6fe', color: '#7c3aed', fontWeight: 600, cursor: 'pointer' }}
              >
                <FileSpreadsheet size={16} color="#7c3aed" /> Import Excel
              </button>
              <button onClick={openCreateModal} className="btn-primary">+ Register New Style</button>
            </div>
          </div>

          <div className="filter-bar">
            <div className="bm-filter-container" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', width: '100%' }}>
              <div className="bm-search" style={{ flex: 1, maxWidth: '400px' }}>
                <Search size={18} color="#64748b" />
                <input
                  type="text"
                  placeholder="Search by buyer name, code, or style no..."
                  className="filter-input"
                  value={searchTerm}
                  onChange={e => setSearchTerm(e.target.value)}
                  style={{ width: '100%' }}
                />
              </div>

              <div className="bm-order" style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
                <span className="filter-label" style={{ fontWeight: 700, color: '#8b5a2b', textTransform: 'uppercase', fontSize: '0.78rem' }}>ORDER BY:</span>
                <OrderBySelect
                  options={orderOptions}
                  value={ordering}
                  onChange={setOrdering}
                />
              </div>

            </div>
          </div>

          <div className="table-container desktop-only" style={{ overflow: 'visible' }}>
            <table className="data-table table-fade-slide-up">
              <thead>
                <tr>
                  <th>Buyer Master</th>
                  <th>Status</th>
                  <th>Styles Registered</th>
                  <th>Total Units</th>
                  <th>Total Value ($)</th>
                  <th>Last Updated</th>
                  <th style={{ textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <TableSkeleton rows={6} cols={7} hasImage={false} />
                ) : filteredGroupedMasters.length === 0 ? (
                  <tr>
                    <td colSpan="7" style={{ textAlign: 'center', padding: '2.5rem', color: 'var(--text-muted)' }}>
                      {ordering === 'draft'
                        ? 'No draft Buyer Master records found. When you save a Buyer Master as draft, it will appear here.'
                        : 'No Buyer Master records found.'}
                    </td>
                  </tr>
                ) : (
                  paginatedGroupedMasters.map(group => {
                    const isRecentlyVisited = String(group.buyerId) === String(lastVisitedId) || String(group.id) === String(lastVisitedId);
                    return (
                      <tr
                        key={group.buyerId}
                        ref={isRecentlyVisited ? setHighlightRef : null}
                        onClick={() => {
                          if (group.isDraft) {
                            navigate('/buyer-masters/new', {
                              state: { draftId: group.rawDraft.id, draftData: group.rawDraft.data }
                            });
                          } else {
                            openGroupedEdit(group);
                          }
                        }}
                        style={{ cursor: 'pointer', transition: 'background-color 0.15s ease' }}
                        className={`table-fade-slide-up ${isRecentlyVisited ? 'row-recently-visited' : ''}`}
                        title={group.isDraft ? "Click to resume draft" : "Click to view/edit multi-style buyer master"}
                      >
                        <td>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                            {group.isDraft && <FileEdit size={16} color="#d97706" style={{ flexShrink: 0 }} />}
                            <strong style={{ fontSize: '0.95rem', color: group.isDraft ? '#b45309' : undefined }}>{group.buyerName}</strong>
                            {group.buyerCode && (
                              <span className="navbar-role-badge admin-badge" style={{ fontSize: '0.72rem' }}>
                                {group.buyerCode}
                              </span>
                            )}
                          </div>
                        </td>
                        <td>
                          {group.isDraft ? (
                            <span style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '5px',
                              padding: '3px 10px',
                              borderRadius: '12px',
                              fontSize: '0.73rem',
                              fontWeight: 700,
                              backgroundColor: '#fef3c7',
                              color: '#92400e',
                              border: '1px solid #fde68a'
                            }}>
                              <span style={{ width: '6px', height: '6px', borderRadius: '50%', backgroundColor: '#f59e0b' }} />
                              Draft
                            </span>
                          ) : (
                            <span style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '5px',
                              padding: '3px 10px',
                              borderRadius: '12px',
                              fontSize: '0.73rem',
                              fontWeight: 700,
                              backgroundColor: '#ecfdf5',
                              color: '#065f46',
                              border: '1px solid #a7f3d0'
                            }}>
                              <span style={{ width: '6px', height: '6px', borderRadius: '50%', backgroundColor: '#10b981' }} />
                              Saved
                            </span>
                          )}
                        </td>
                        <td>
                          <span style={{ fontWeight: 700, color: '#8b5a2b' }}>
                            {group.totalStyles} Style{group.totalStyles > 1 ? 's' : ''}
                          </span>
                        </td>
                        <td>{group.totalUnits} Units</td>
                        <td>
                          <strong style={{ color: '#16a34a' }}>
                            ${group.totalAmount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </strong>
                        </td>
                        <td>
                          <span style={{ fontSize: '0.82rem', color: '#64748b' }}>
                            {new Date(group.lastUpdated).toLocaleDateString()}
                          </span>
                        </td>
                        <td onClick={e => e.stopPropagation()} style={{ textAlign: 'right' }}>
                          {group.isDraft ? (
                            <div style={{ display: 'inline-flex', gap: '0.45rem', alignItems: 'center' }}>
                              <button
                                type="button"
                                onClick={() => navigate('/buyer-masters/new', {
                                  state: { draftId: group.rawDraft.id, draftData: group.rawDraft.data }
                                })}
                                className="btn-secondary"
                                style={{
                                  padding: '0.35rem 0.75rem',
                                  fontSize: '0.82rem',
                                  fontWeight: 700,
                                  backgroundColor: '#fef3c7',
                                  borderColor: '#fde68a',
                                  color: '#92400e',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '4px'
                                }}
                              >
                                <FileEdit size={13} /> Resume
                              </button>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  if (window.confirm(`Discard draft for "${group.buyerName}"?`)) {
                                    deleteDraft(group.id);
                                  }
                                }}
                                className="btn-secondary"
                                style={{ padding: '0.35rem 0.6rem', fontSize: '0.82rem', color: '#dc2626', borderColor: '#fca5a5' }}
                              >
                                Discard
                              </button>
                            </div>
                          ) : (
                            <div style={{ display: 'inline-flex', gap: '0.45rem', alignItems: 'center' }}>
                              {/* Excel Export Icon button */}
                              <button
                                type="button"
                                className="btn-secondary"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setExportModalGroup(group);
                                }}
                                title="Export Excel for this Buyer"
                                style={{ padding: '0.35rem 0.65rem', color: '#16a34a', borderColor: '#86efac', backgroundColor: '#f0fdf4', cursor: 'pointer' }}
                              >
                                <FileSpreadsheet size={16} color="#16a34a" />
                              </button>

                              {/* Edit Button */}
                              <button
                                type="button"
                                onClick={(e) => { e.stopPropagation(); openGroupedEdit(group); }}
                                className="btn-secondary"
                                style={{ padding: '0.35rem 0.75rem', fontSize: '0.82rem' }}
                              >
                                Edit ({group.totalStyles})
                              </button>

                              {/* Delete Button */}
                              <button
                                type="button"
                                onClick={(e) => handleDeleteGroup(group, e)}
                                className="btn-secondary"
                                style={{ padding: '0.35rem 0.6rem', fontSize: '0.82rem', color: '#dc2626', borderColor: '#fca5a5' }}
                              >
                                Delete
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Mobile Card List */}
          <div className="mobile-only mobile-card-list">
            {loading ? (
              <CardSkeleton count={4} />
            ) : filteredGroupedMasters.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '2rem', color: 'var(--text-muted)' }}>
                No Buyer Master records found.
              </div>
            ) : (
              paginatedGroupedMasters.map(group => {
                const initials = group.buyerName.substring(0, 2).toUpperCase();
                const isRecentlyVisited = String(group.buyerId) === String(lastVisitedId) || String(group.id) === String(lastVisitedId);
                return (
                  <div 
                    className={`mobile-card smooth-fade-in ${isRecentlyVisited ? 'card-recently-visited' : ''}`}
                    key={group.buyerId} 
                    ref={isRecentlyVisited ? setHighlightRef : null}
                    onClick={() => {
                      if (group.isDraft) {
                        navigate('/buyer-masters/new', {
                          state: { draftId: group.rawDraft.id, draftData: group.rawDraft.data }
                        });
                      } else {
                        openGroupedEdit(group);
                      }
                    }}
                    style={{ backgroundColor: '#fff', cursor: 'pointer', flexDirection: 'column', gap: '0.75rem', padding: '1rem', border: '1px solid #e7e5e4', borderRadius: '16px', marginBottom: '0.75rem' }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                        <div style={{ backgroundColor: '#f5efe6', color: '#8b5a2b', fontWeight: 'bold', fontSize: '1.1rem', borderRadius: '12px', width: '48px', height: '48px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                          {initials}
                        </div>
                        <div>
                          <div style={{ fontWeight: 700, fontSize: '0.95rem', color: group.isDraft ? '#b45309' : '#1e293b' }}>
                            {group.buyerName}
                          </div>
                          <div style={{ fontSize: '0.78rem', color: '#64748b', marginTop: '2px' }}>
                            {group.isDraft ? 'Draft' : `Code: ${group.buyerCode || '—'}`} · {group.totalStyles} Style{group.totalStyles > 1 ? 's' : ''}
                          </div>
                        </div>
                      </div>
                      <ChevronRight size={20} color="#94a3b8" />
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', borderTop: '1px solid #f1f5f9', paddingTop: '0.65rem', width: '100%', fontSize: '0.82rem' }}>
                      <div>
                        <span style={{ color: '#64748b' }}>Total Value: </span>
                        <strong style={{ color: '#16a34a' }}>
                          ${group.totalAmount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </strong>
                      </div>
                      <div onClick={e => e.stopPropagation()} style={{ display: 'flex', gap: '0.4rem' }}>
                        {group.isDraft ? (
                          <>
                            <button
                              type="button"
                              className="btn-secondary"
                              onClick={(e) => {
                                e.stopPropagation();
                                navigate('/buyer-masters/new', {
                                  state: { draftId: group.rawDraft.id, draftData: group.rawDraft.data }
                                });
                              }}
                              style={{ padding: '0.25rem 0.6rem', fontSize: '0.78rem', backgroundColor: '#fef3c7', borderColor: '#fde68a', color: '#92400e' }}
                            >
                              Resume
                            </button>
                            <button
                              type="button"
                              className="btn-secondary"
                              onClick={(e) => {
                                e.stopPropagation();
                                if (window.confirm(`Discard draft for "${group.buyerName}"?`)) {
                                  deleteDraft(group.id);
                                }
                              }}
                              style={{ padding: '0.25rem 0.6rem', fontSize: '0.78rem', color: '#dc2626', borderColor: '#fca5a5' }}
                            >
                              Discard
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              type="button"
                              className="btn-secondary"
                              onClick={(e) => {
                                e.stopPropagation();
                                setExportModalGroup(group);
                              }}
                              style={{ padding: '0.25rem 0.5rem', color: '#16a34a', borderColor: '#86efac' }}
                            >
                              <FileSpreadsheet size={15} />
                            </button>
                            <button
                              type="button"
                              className="btn-secondary"
                              onClick={(e) => { e.stopPropagation(); openGroupedEdit(group); }}
                              style={{ padding: '0.25rem 0.6rem', fontSize: '0.78rem' }}
                            >
                              Edit
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
          
          <Pagination 
            currentPage={currentPage} 
            totalPages={totalPages} 
            onPageChange={setCurrentPage} 
          />
        </>
      )}
      {/* ── Buyer Master Excel Import Modal ── */}
      {isImportModalOpen && (
        <div 
          className="modal-overlay" 
          onClick={() => setIsImportModalOpen(false)}
          style={{
            position: 'fixed',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            backgroundColor: 'rgba(0, 0, 0, 0.55)',
            backdropFilter: 'blur(4px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 10000,
            padding: '1rem'
          }}
        >
          <div 
            className="modal-content" 
            onClick={e => e.stopPropagation()} 
            style={{ 
              maxWidth: '560px', 
              width: '95vw',
              backgroundColor: '#ffffff', 
              borderRadius: '16px',
              padding: '1.25rem 1rem',
              boxShadow: '0 20px 25px -5px rgba(0,0,0,0.1), 0 10px 10px -5px rgba(0,0,0,0.04)',
              maxHeight: '90vh',
              overflowY: 'auto'
            }}
          >
            <div className="modal-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingBottom: '1rem', borderBottom: '1px solid #e2e8f0', flexWrap: 'wrap', gap: '0.5rem' }}>
              <h3 style={{ margin: 0, fontSize: '1.15rem', fontWeight: 700, display: 'flex', alignItems: 'center', gap: '0.5rem', color: '#1e293b' }}>
                <FileSpreadsheet size={22} color="#7c3aed" /> Import Buyer Master Excel
              </h3>
              <button onClick={() => setIsImportModalOpen(false)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#64748b' }}>
                <X size={20} />
              </button>
            </div>

            <div className="modal-body" style={{ paddingTop: '1.25rem' }}>
              <style>{`
                @keyframes errorShakeSlide {
                  0% { opacity: 0; transform: translateY(-12px) scale(0.97); }
                  30% { opacity: 1; transform: translateY(0) scale(1); }
                  45% { transform: translateX(-6px); }
                  60% { transform: translateX(6px); }
                  75% { transform: translateX(-3px); }
                  90% { transform: translateX(3px); }
                  100% { transform: translateX(0); }
                }
              `}</style>

              {/* Import Option Switcher */}
              <div style={{ marginBottom: '1.25rem', backgroundColor: '#f8fafc', padding: '0.75rem 1rem', borderRadius: '12px', border: '1px solid #e2e8f0' }}>
                <label style={{ fontWeight: 700, fontSize: '0.85rem', color: '#334155', display: 'block', marginBottom: '0.5rem' }}>
                  Select Import Option:
                </label>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: '0.5rem' }}>
                  <button
                    type="button"
                    onClick={() => { setImportWithDetails(false); setImportError(''); setImportErrorType(''); }}
                    style={{
                      padding: '0.6rem 0.75rem',
                      borderRadius: '8px',
                      border: importWithDetails ? '1px solid #cbd5e1' : '2px solid #7c3aed',
                      backgroundColor: importWithDetails ? '#ffffff' : '#f5f3ff',
                      color: importWithDetails ? '#475569' : '#7c3aed',
                      fontWeight: importWithDetails ? 500 : 700,
                      fontSize: '0.85rem',
                      cursor: 'pointer',
                      textAlign: 'center'
                    }}
                  >
                    📄 Standard Import
                  </button>
                  <button
                    type="button"
                    onClick={() => { setImportWithDetails(true); setImportError(''); setImportErrorType(''); }}
                    style={{
                      padding: '0.6rem 0.75rem',
                      borderRadius: '8px',
                      border: importWithDetails ? '2px solid #7c3aed' : '1px solid #cbd5e1',
                      backgroundColor: importWithDetails ? '#f5f3ff' : '#ffffff',
                      color: importWithDetails ? '#7c3aed' : '#475569',
                      fontWeight: importWithDetails ? 700 : 500,
                      fontSize: '0.85rem',
                      cursor: 'pointer',
                      textAlign: 'center'
                    }}
                  >
                    📊 Import with Details
                  </button>
                </div>
              </div>

              {/* Template Download Alert (ONLY shown when there is NO error) */}
              {!importError && !importSuccess && (
                <div style={{ backgroundColor: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '10px', padding: '0.9rem 1rem', marginBottom: '1.25rem', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.75rem', flexWrap: 'wrap' }}>
                  <div>
                    <div style={{ fontWeight: 700, fontSize: '0.88rem', color: '#334155' }}>
                      Need expected {importWithDetails ? 'Detailed' : 'Standard'} format?
                    </div>
                    <div style={{ fontSize: '0.8rem', color: '#64748b', marginTop: '2px' }}>
                      Auto-creates missing Buyers in Buyer table & updates Master registry.
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleDownloadTemplate(importWithDetails)}
                    className="btn-secondary"
                    style={{ fontSize: '0.82rem', padding: '0.4rem 0.85rem', display: 'flex', alignItems: 'center', gap: '0.4rem', flexShrink: 0, backgroundColor: '#ffffff', whiteSpace: 'nowrap' }}
                  >
                    <Download size={14} /> Download Template
                  </button>
                </div>
              )}

              {/* Error Alert Box with Motion & Shake Animation */}
              {importError && (
                <div style={{
                  backgroundColor: '#fef2f2',
                  border: '1.5px solid #fca5a5',
                  borderRadius: '12px',
                  padding: '1.1rem 1.25rem',
                  marginBottom: '1.25rem',
                  animation: 'errorShakeSlide 0.45s ease-in-out forwards',
                  boxShadow: '0 4px 14px rgba(239, 68, 68, 0.14)'
                }}>
                  <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'flex-start' }}>
                    <AlertCircle size={22} color="#dc2626" style={{ flexShrink: 0, marginTop: '2px' }} />
                    <div style={{ flex: 1 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                        <span style={{ fontWeight: 800, color: '#991b1b', fontSize: '0.95rem' }}>Invalid File or Format</span>
                        <span style={{
                          fontSize: '0.7rem',
                          fontWeight: 700,
                          backgroundColor: '#fee2e2',
                          color: '#dc2626',
                          padding: '2px 8px',
                          borderRadius: '999px',
                          textTransform: 'uppercase',
                          letterSpacing: '0.04em'
                        }}>
                          {importErrorType || 'Schema Error'}
                        </span>
                      </div>
                      <div style={{ color: '#7f1d1d', fontSize: '0.85rem', marginTop: '6px', lineHeight: 1.45, fontWeight: 500 }}>
                        {importError}
                      </div>
                      <div style={{ marginTop: '0.9rem' }}>
                        <button
                          type="button"
                          onClick={() => handleDownloadTemplate(importWithDetails)}
                          style={{
                            backgroundColor: '#dc2626',
                            color: '#ffffff',
                            border: 'none',
                            borderRadius: '8px',
                            padding: '0.5rem 1rem',
                            fontSize: '0.84rem',
                            fontWeight: 700,
                            cursor: 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '0.45rem',
                            boxShadow: '0 2px 6px rgba(220, 38, 38, 0.25)',
                            transition: 'all 0.15s ease'
                          }}
                          onMouseEnter={e => e.currentTarget.style.backgroundColor = '#b91c1c'}
                          onMouseLeave={e => e.currentTarget.style.backgroundColor = '#dc2626'}
                        >
                          <Download size={15} /> Download Expected Excel Template
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* Success Alert Box */}
              {importSuccess && (
                <div style={{ backgroundColor: '#f0fdf4', border: '1px solid #86efac', borderRadius: '10px', padding: '0.9rem 1rem', marginBottom: '1.25rem', color: '#166534', fontSize: '0.88rem', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                  <CheckCircle size={18} color="#16a34a" /> {importSuccess}
                </div>
              )}

              {/* Upload Form */}
              <form onSubmit={handleImportSubmit}>
                <div style={{ border: '2px dashed #cbd5e1', borderRadius: '12px', padding: '1.75rem 1rem', textAlign: 'center', backgroundColor: '#f8fafc', cursor: 'pointer' }}
                  onClick={() => document.getElementById('bmExcelFileInput').click()}
                >
                  <FileSpreadsheet size={36} color="#7c3aed" style={{ margin: '0 auto 0.5rem' }} />
                  <div style={{ fontWeight: 700, color: '#1e293b', fontSize: '0.95rem' }}>
                    {importFile ? importFile.name : `Click to upload ${importWithDetails ? 'Detailed' : 'Standard'} Excel file (.xlsx)`}
                  </div>
                  <div style={{ fontSize: '0.78rem', color: '#64748b', marginTop: '4px' }}>
                    Auto-creates missing Buyers in Buyer table + extracts cell photos
                  </div>
                  <input
                    id="bmExcelFileInput"
                    type="file"
                    accept=".xlsx, application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                    style={{ display: 'none' }}
                    onChange={e => {
                      if (e.target.files?.[0]) {
                        setImportFile(e.target.files[0]);
                        setImportError('');
                        setImportErrorType('');
                        setImportSuccess('');
                      }
                    }}
                  />
                </div>

                {/* Green Progress Line & Status for Excel Import */}
                {(importing || importProgress > 0) && (
                  <div style={{ marginTop: '1.25rem', backgroundColor: '#f0fdf4', border: '1.5px solid #86efac', borderRadius: '12px', padding: '1rem 1.1rem', boxShadow: '0 4px 12px rgba(22, 163, 74, 0.08)' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.45rem' }}>
                      <span style={{ fontWeight: 700, fontSize: '0.88rem', color: '#15803d', display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
                        <span style={{ width: '12px', height: '12px', border: '2px solid #16a34a', borderRightColor: 'transparent', borderRadius: '50%', display: 'inline-block', animation: 'spin 0.75s linear infinite' }} />
                        {importStatusText || 'Uploading & Processing...'}
                      </span>
                      <span style={{ fontWeight: 800, fontSize: '0.9rem', color: '#166534' }}>{importProgress}%</span>
                    </div>

                    <div style={{ width: '100%', height: '8px', backgroundColor: '#dcfce7', borderRadius: '10px', overflow: 'hidden', border: '1px solid #bbf7d0' }}>
                      <div style={{
                        height: '100%',
                        width: `${importProgress}%`,
                        background: 'linear-gradient(90deg, #16a34a, #22c55e, #4ade80)',
                        borderRadius: '10px',
                        transition: 'width 0.3s ease'
                      }} />
                    </div>

                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '0.45rem', fontSize: '0.78rem', color: '#166534', fontWeight: 500 }}>
                      <span>Status: Processing Excel & Photos</span>
                      <span style={{ fontWeight: 700 }}>{importTimeRemaining}</span>
                    </div>
                  </div>
                )}

                <div style={{ marginTop: '1.5rem', display: 'flex', justifyContent: 'flex-end', gap: '0.75rem' }}>
                  <button type="button" className="btn-secondary" onClick={() => setIsImportModalOpen(false)} disabled={importing}>Close</button>
                  <button type="submit" className="btn-primary" disabled={!importFile || importing} style={{ backgroundColor: '#7c3aed', borderColor: '#7c3aed' }}>
                    {importing ? `Importing (${importProgress}%)...` : 'Upload & Import Data'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* ── Delete Buyer Master Progress Modal Overlay ── */}
      {deleteModal.isOpen && (
        <div 
          className="modal-overlay" 
          style={{
            position: 'fixed',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            backgroundColor: 'rgba(0, 0, 0, 0.65)',
            backdropFilter: 'blur(5px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 10005,
            padding: '1rem'
          }}
        >
          <div 
            className="modal-content" 
            style={{ 
              maxWidth: '480px', 
              width: '95vw',
              backgroundColor: '#ffffff', 
              borderRadius: '16px',
              padding: '1.5rem',
              boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.25)'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.85rem', marginBottom: '1.25rem' }}>
              <div style={{ backgroundColor: '#fef2f2', border: '1px solid #fca5a5', padding: '0.65rem', borderRadius: '14px', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                <Trash2 size={24} color="#dc2626" />
              </div>
              <div>
                <h3 style={{ margin: 0, fontSize: '1.08rem', fontWeight: 700, color: '#1e293b' }}>
                  Deleting Buyer Master Records
                </h3>
                <div style={{ fontSize: '0.82rem', color: '#64748b', marginTop: '2px' }}>
                  Buyer: <strong style={{ color: '#1e293b' }}>{deleteModal.buyerName}</strong> ({deleteModal.totalStyles} style{deleteModal.totalStyles > 1 ? 's' : ''})
                </div>
              </div>
            </div>

            {/* Green Progress Box */}
            <div style={{ backgroundColor: '#f0fdf4', border: '1.5px solid #86efac', borderRadius: '14px', padding: '1.1rem 1.25rem', boxShadow: '0 4px 12px rgba(22, 163, 74, 0.08)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.5rem' }}>
                <span style={{ fontWeight: 700, fontSize: '0.88rem', color: '#15803d', display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
                  <span style={{ width: '12px', height: '12px', border: '2px solid #16a34a', borderRightColor: 'transparent', borderRadius: '50%', display: 'inline-block', animation: 'spin 0.75s linear infinite' }} />
                  {deleteModal.statusText}
                </span>
                <span style={{ fontWeight: 800, fontSize: '0.92rem', color: '#166534' }}>
                  {deleteModal.progress}%
                </span>
              </div>

              {/* Green Progress Bar Line */}
              <div style={{ width: '100%', height: '8px', backgroundColor: '#dcfce7', borderRadius: '10px', overflow: 'hidden', border: '1px solid #bbf7d0' }}>
                <div style={{
                  height: '100%',
                  width: `${deleteModal.progress}%`,
                  background: 'linear-gradient(90deg, #16a34a, #22c55e, #4ade80)',
                  borderRadius: '10px',
                  transition: 'width 0.25s ease'
                }} />
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '0.55rem', fontSize: '0.78rem', color: '#166534', fontWeight: 600 }}>
                <span>Deleted {deleteModal.currentIdx} of {deleteModal.totalStyles} style(s)</span>
                <span style={{ fontWeight: 700 }}>{deleteModal.timeRemaining}</span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── View Summary Modal Overlay ── */}
      {showSummaryPanel && (
        <div className="bm-summary-modal-overlay" onClick={() => setShowSummaryPanel(false)}>
          <div className="bm-summary-modal-card" onClick={e => e.stopPropagation()}>
            <div className="bm-summary-modal-header">
              <div>
                <h3 style={{ margin: 0, fontWeight: 700, color: '#1e293b', fontSize: '1.15rem' }}>Buyer Master Summary</h3>
                <p style={{ margin: '2px 0 0', color: '#64748b', fontSize: '0.82rem' }}>Detailed summary of selected styles, quantities, and totals</p>
              </div>
              <button type="button" onClick={() => setShowSummaryPanel(false)} className="bm-summary-modal-close">
                <X size={20} />
              </button>
            </div>

            {/* Metric Cards */}
            <div className="bm-summary-modal-metrics">
              <div className="bm-summary-metric">
                <span className="bm-metric-label">Buyer</span>
                <span className="bm-metric-val">{buyers.find(b => b.id === globalBuyerId)?.name || 'Selected Buyer'}</span>
              </div>
              <div className="bm-summary-metric">
                <span className="bm-metric-label">Total Styles</span>
                <span className="bm-metric-val" style={{ color: '#8b5a2b' }}>{styleQueue.length}</span>
              </div>
              <div className="bm-summary-metric">
                <span className="bm-metric-label">Total Units</span>
                <span className="bm-metric-val">{styleQueue.reduce((acc, q) => acc + (parseInt(q.formData.units) || 0), 0)}</span>
              </div>
              <div className="bm-summary-metric">
                <span className="bm-metric-label">Total Value ($)</span>
                <span className="bm-metric-val" style={{ color: '#16a34a' }}>
                  ${styleQueue.reduce((acc, q) => acc + (parseFloat(q.formData.total_amount) || 0), 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </span>
              </div>
            </div>

            {/* Summary Table */}
            <div className="bm-summary-modal-body">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Style No</th>
                    <th>Product Name</th>
                    <th>Finish / Wood</th>
                    <th>Price ($)</th>
                    <th>Units</th>
                    <th>Total ($)</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {styleQueue.map((q, i) => (
                    <tr key={q.queueId || i}>
                      <td><strong>{i + 1}</strong></td>
                      <td><span className="navbar-role-badge admin-badge">{q.formData.style_no || '—'}</span></td>
                      <td>{q.formData.product_name || '—'}</td>
                      <td>{q.formData.finish_color || q.formData.wood_type || '—'}</td>
                      <td>${parseFloat(q.formData.price_usd || 0).toFixed(2)}</td>
                      <td>{q.formData.units ?? 0}</td>
                      <td><strong>${parseFloat(q.formData.total_amount || 0).toFixed(2)}</strong></td>
                      <td>
                        <span className={`bm-badge ${q.status === 'saved' ? 'bm-badge-saved' : q.status === 'error' ? 'bm-badge-error' : 'bm-badge-editing'}`}>
                          {q.status}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="bm-summary-modal-footer">
              <button type="button" className="btn-secondary" onClick={() => setShowSummaryPanel(false)}>
                Close Summary
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Export Buyer Master Modal Dialog ── */}
      {exportModalGroup && (
        <div className="bm-export-modal-overlay" onClick={() => setExportModalGroup(null)}>
          <div className="bm-export-modal-card" onClick={e => e.stopPropagation()}>
            <div className="bm-export-modal-header">
              <div>
                <h3 style={{ margin: 0, fontWeight: 700, color: '#1e293b', fontSize: '1.15rem' }}>
                  Export Buyer Master — {exportModalGroup.buyerName}
                </h3>
                <p style={{ margin: '3px 0 0', color: '#64748b', fontSize: '0.82rem' }}>
                  {exportModalGroup.totalStyles} style(s) registered · Select export option
                </p>
              </div>
              <button type="button" onClick={() => setExportModalGroup(null)} className="bm-summary-modal-close">
                <X size={20} />
              </button>
            </div>

            <div className="bm-export-modal-options">
              <div
                className="bm-export-option-card"
                onClick={() => {
                  handleRowDownloadExcel(exportModalGroup.buyerId, exportModalGroup.buyerName, false);
                  setExportModalGroup(null);
                }}
              >
                <div className="bm-export-icon-box" style={{ background: '#f0fdf4', color: '#16a34a', border: '1.5px solid #bbf7d0' }}>
                  <FileSpreadsheet size={24} />
                </div>
                <div style={{ flex: 1 }}>
                  <h4 style={{ margin: 0, fontWeight: 700, fontSize: '0.95rem', color: '#1e293b' }}>Standard Excel Download</h4>
                  <p style={{ margin: '4px 0 0', fontSize: '0.82rem', color: '#64748b', lineHeight: 1.4 }}>
                    Includes Buyer details, Style numbers, Products, Sizes, Prices, Units, CBM, and Remarks.
                  </p>
                </div>
                <ChevronRight size={20} color="#94a3b8" />
              </div>

              <div
                className="bm-export-option-card"
                onClick={() => {
                  handleRowDownloadExcel(exportModalGroup.buyerId, exportModalGroup.buyerName, true);
                  setExportModalGroup(null);
                }}
              >
                <div className="bm-export-icon-box" style={{ background: '#f5f3ff', color: '#7c3aed', border: '1.5px solid #ddd6fe' }}>
                  <FileSpreadsheet size={24} />
                </div>
                <div style={{ flex: 1 }}>
                  <h4 style={{ margin: 0, fontWeight: 700, fontSize: '0.95rem', color: '#1e293b' }}>Detailed Excel Download (With Images)</h4>
                  <p style={{ margin: '4px 0 0', fontSize: '0.82rem', color: '#64748b', lineHeight: 1.4 }}>
                    Includes standard columns + Vendor details, Costing, Weights, Box sizes & embedded Finishing Photos.
                  </p>
                </div>
                <ChevronRight size={20} color="#94a3b8" />
              </div>

              <div
                className="bm-export-option-card"
                onClick={() => {
                  handleRowDownloadExcel(exportModalGroup.buyerId, exportModalGroup.buyerName, 'swatch_spec');
                  setExportModalGroup(null);
                }}
              >
                <div className="bm-export-icon-box" style={{ background: '#fffbeb', color: '#d97706', border: '1.5px solid #fde68a' }}>
                  <Palette size={24} />
                </div>
                <div style={{ flex: 1 }}>
                  <h4 style={{ margin: 0, fontWeight: 700, fontSize: '0.95rem', color: '#1e293b' }}>Specification &amp; Swatch Excel (With Catalog Images)</h4>
                  <p style={{ margin: '4px 0 0', fontSize: '0.82rem', color: '#64748b', lineHeight: 1.4 }}>
                    Commercial format: Embedded product pictures, catalog swatches (Marble, Metal, Plastic, Wood), dimensions, leg/top colors, and FOB prices.
                  </p>
                </div>
                <ChevronRight size={20} color="#94a3b8" />
              </div>
            </div>

            <div className="bm-summary-modal-footer">
              <button type="button" className="btn-secondary" onClick={() => setExportModalGroup(null)}>
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Toast Notification */}
      {toastNotification && (
        <div style={{
          position: 'fixed',
          bottom: '24px',
          right: '24px',
          zIndex: 9999,
          backgroundColor: toastNotification.type === 'success' ? '#f0fdf4' : '#fef2f2',
          border: `1.5px solid ${toastNotification.type === 'success' ? '#86efac' : '#fca5a5'}`,
          color: toastNotification.type === 'success' ? '#166534' : '#991b1b',
          borderRadius: '12px',
          padding: '12px 20px',
          boxShadow: '0 8px 24px rgba(0,0,0,0.12)',
          display: 'flex',
          alignItems: 'center',
          gap: '10px',
          fontWeight: 600,
          fontSize: '0.9rem'
        }}>
          {toastNotification.type === 'success' ? <CheckCircle size={20} color="#16a34a" /> : <AlertCircle size={20} color="#dc2626" />}
          <span>{toastNotification.text}</span>
          <button
            type="button"
            onClick={() => setToastNotification(null)}
            style={{
              background: 'none',
              border: 'none',
              cursor: 'pointer',
              color: 'inherit',
              padding: 0,
              marginLeft: '8px',
              display: 'flex',
              alignItems: 'center',
              opacity: 0.7
            }}
          >
            <X size={16} />
          </button>
        </div>
      )}
    </div>
  );
}

export default BuyerMasters;
