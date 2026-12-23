import React, { useState, useEffect } from 'react';
import { useNavigate, useParams, useLocation } from 'react-router-dom';
import {
  ArrowLeft, Warehouse, Upload, Download, FileSpreadsheet, Plus, CheckCircle,
  AlertCircle, Save, Layers, DollarSign, Image as ImageIcon, Check, RefreshCw, FileText, X, Trash2
} from 'lucide-react';
import api from '../api/axios';
import CustomFileUpload from '../components/CustomFileUpload';
import SearchableSelect from '../components/SearchableSelect';
import StoreCategoryModal from '../components/StoreCategoryModal';
import { FormSkeleton } from '../components/TableSkeleton';
import { useUnsavedChanges } from '../hooks/useUnsavedChanges';
import { UnsavedChangesModal } from '../components/UnsavedChangesModal';
import { STORE_UNIT_OPTIONS, normalizeStoreChargeStatus, normalizeStoreUnit, isStoreChargeable, getStoreSaleRateInfo } from '../utils/formatters';

export default function StoreItemMasterPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { id } = useParams();
  const isEditing = Boolean(id);

  // Active Mode: 'form' | 'import'
  const [activeTab, setActiveTab] = useState('form');

  // Categories list
  const [categories, setCategories] = useState([]);
  const [loadingCategories, setLoadingCategories] = useState(true);
  const [isCategoryModalOpen, setIsCategoryModalOpen] = useState(false);

  // Form Data State
  const [formData, setFormData] = useState({
    item_code: '',
    item_name: '',
    category: '',
    unit: 'No.',
    base_rate: '0.00',
    current_rate: '0.00',
    selling_rate: '',
    weight: '',
    default_status: 'non-charge',
    reorder_level: '10.00',
    tally_item_name: '',
    remark: '',
  });
  const [customUnitMode, setCustomUnitMode] = useState(false);

  const [formErrors, setFormErrors] = useState({});
  const [imageFile, setImageFile] = useState(null);
  const [imagePreview, setImagePreview] = useState(null);
  const [loading, setLoading] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState(null);
  const [successMsg, setSuccessMsg] = useState(null);
  const [toastNotification, setToastNotification] = useState(null);
  const [syncRates, setSyncRates] = useState(true);

  // Auto-dismiss toast after 4 seconds
  useEffect(() => {
    if (toastNotification) {
      const timer = setTimeout(() => setToastNotification(null), 4000);
      return () => clearTimeout(timer);
    }
  }, [toastNotification]);

  const {
    setIsDirty,
    showExitModal,
    confirmExit,
    handleSaveDraft,
    handleDiscardAndExit,
    handleCancelExit,
    currentDraftId,
    setCurrentDraftId,
    clearDraft
  } = useUnsavedChanges({
    formType: 'store_item',
    formLabel: 'Store Item Master',
    getFormTitle: (data) => data?.item_code ? `${data.item_code} - ${data?.item_name || 'Store Item'}` : (data?.item_name || 'New Store Item'),
    getFormData: () => formData,
    targetPath: '/store-management/item-master/new',
    onSaveForm: async () => {
      const formEl = document.getElementById('store-item-master-form');
      if (formEl) {
        formEl.requestSubmit();
        return true;
      }
      return false;
    }
  });

  useEffect(() => {
    if (location.state?.draftData) {
      setFormData(location.state.draftData);
      setIsDirty(true);
      if (location.state.draftId) {
        setCurrentDraftId(location.state.draftId);
      }
    }
  }, [location.state]);

  // Excel Import State
  const [importFile, setImportFile] = useState(null);
  const [isDragOver, setIsDragOver] = useState(false);
  const [importing, setImporting] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [importResult, setImportResult] = useState(null);

  useEffect(() => {
    // Fetch categories
    api.get('/store/categories/')
      .then(res => {
        const catList = res.data.results || res.data || [];
        setCategories(catList);
        if (!isEditing && catList.length > 0) {
          setFormData(prev => ({ ...prev, category: catList[0].id }));
        }
      })
      .catch(err => console.error('Failed to load categories:', err))
      .finally(() => setLoadingCategories(false));

    // If editing, load item details
    if (isEditing) {
      setLoading(true);
      api.get(`/store/items/${id}/`)
        .then(res => {
          const item = res.data;
          const bRate = item.base_rate !== undefined && item.base_rate !== null ? String(item.base_rate) : '0.00';
          const cRate = item.current_rate !== undefined && item.current_rate !== null ? String(item.current_rate) : bRate;
          const sRate = item.selling_rate !== undefined && item.selling_rate !== null ? String(item.selling_rate) : '';
          const normalizedUnit = normalizeStoreUnit(item.tally_unit || item.unit);
          setFormData({
            item_code: item.item_code || '',
            item_name: item.item_name || '',
            category: item.category || '',
            unit: normalizedUnit,
            base_rate: bRate,
            current_rate: cRate,
            selling_rate: sRate,
            weight: item.weight || '',
            default_status: normalizeStoreChargeStatus(item.default_status),
            reorder_level: item.reorder_level || '10.00',
            tally_item_name: item.tally_item_name || '',
            remark: item.remark || '',
          });
          setCustomUnitMode(!STORE_UNIT_OPTIONS.some(opt => opt.value === normalizedUnit));
          setImagePreview(item.image || null);
          setSyncRates(parseFloat(bRate || 0) === parseFloat(cRate || 0));
        })
        .catch(err => setError('Failed to load item details.'))
        .finally(() => setLoading(false));
    }
  }, [id, isEditing]);

  const handleChange = (e) => {
    setIsDirty(true);
    const { name, value } = e.target;
    setFormData(prev => {
      const next = { ...prev, [name]: value };
      if (name === 'base_rate' && syncRates) {
        next.current_rate = value;
      }
      return next;
    });
    if (formErrors[name]) {
      setFormErrors(prev => {
        const copy = { ...prev };
        delete copy[name];
        return copy;
      });
    }
    if (error) setError(null);
  };

  const handleToggleSyncRates = (e) => {
    const checked = e.target.checked;
    setSyncRates(checked);
    setIsDirty(true);
    if (checked) {
      setFormData(prev => ({
        ...prev,
        current_rate: prev.base_rate
      }));
    }
  };

  const handleCurrentRateChange = (e) => {
    const { value } = e.target;
    setSyncRates(false);
    setIsDirty(true);
    setFormData(prev => ({
      ...prev,
      current_rate: value
    }));
    if (formErrors.current_rate) {
      setFormErrors(prev => {
        const copy = { ...prev };
        delete copy.current_rate;
        return copy;
      });
    }
    if (error) setError(null);
  };

  const handleFieldChange = (name, value) => {
    setIsDirty(true);
    setFormData(prev => ({ ...prev, [name]: value }));
    if (formErrors[name]) {
      setFormErrors(prev => {
        const copy = { ...prev };
        delete copy[name];
        return copy;
      });
    }
    if (error) setError(null);
  };

  const handleImageChange = (file) => {
    setIsDirty(true);
    if (file) {
      setImageFile(file);
      setImagePreview(URL.createObjectURL(file));
    } else {
      setImageFile(null);
      setImagePreview(null);
    }
  };

  const validateForm = () => {
    const errors = {};
    if (isEditing) {
      if (!formData.item_code || !formData.item_code.trim()) {
        errors.item_code = 'Item code is required.';
      } else if (formData.item_code.trim().length > 50) {
        errors.item_code = 'Item code cannot exceed 50 characters.';
      } else if (/([^\d])\1{4,}/i.test(formData.item_code.trim())) {
        errors.item_code = 'Item code contains invalid repetitive characters.';
      }
    }

    if (!formData.item_name || !formData.item_name.trim()) {
      errors.item_name = 'Item name is required.';
    } else if (formData.item_name.trim().length > 200) {
      errors.item_name = 'Item name cannot exceed 200 characters.';
    }

    if (!formData.unit) {
      errors.unit = 'Unit of measurement is required.';
    }

    const baseRate = parseFloat(formData.base_rate);
    if (formData.base_rate === '' || formData.base_rate === null || formData.base_rate === undefined || isNaN(baseRate)) {
      errors.base_rate = 'Master base rate is required.';
    } else if (baseRate < 0) {
      errors.base_rate = 'Base rate cannot be negative.';
    }

    if (formData.current_rate !== '' && formData.current_rate !== null && formData.current_rate !== undefined) {
      const curRate = parseFloat(formData.current_rate);
      if (isNaN(curRate) || curRate < 0) {
        errors.current_rate = 'Current rate cannot be negative.';
      }
    }

    if (formData.selling_rate !== '' && formData.selling_rate !== null && formData.selling_rate !== undefined) {
      const saleRate = parseFloat(formData.selling_rate);
      if (isNaN(saleRate) || saleRate < 0) {
        errors.selling_rate = 'Selling price cannot be negative.';
      }
    }

    if (formData.reorder_level !== '' && formData.reorder_level !== null && formData.reorder_level !== undefined) {
      const rl = parseFloat(formData.reorder_level);
      if (isNaN(rl) || rl < 0) {
        errors.reorder_level = 'Reorder level cannot be negative.';
      }
    }

    if (formData.weight !== '' && formData.weight !== null && formData.weight !== undefined) {
      const w = parseFloat(formData.weight);
      if (isNaN(w) || w < 0) {
        errors.weight = 'Weight cannot be negative.';
      }
    }

    return errors;
  };

  const handleSubmitForm = (e) => {
    e.preventDefault();
    const clientErrors = validateForm();
    if (Object.keys(clientErrors).length > 0) {
      setFormErrors(clientErrors);
      const firstMsg = Object.values(clientErrors)[0];
      setError(firstMsg || 'Please resolve the highlighted field errors below.');
      setToastNotification({
        type: 'error',
        message: firstMsg || 'Please resolve highlighted errors before saving.'
      });
      return;
    }

    setLoading(true);
    setError(null);
    setFormErrors({});

    const payload = new FormData();
    Object.keys(formData).forEach(key => {
      if (key === 'item_code' && !isEditing) return;
      if (formData[key] !== null && formData[key] !== undefined) {
        payload.append(key, formData[key]);
      }
    });

    if (imageFile) {
      payload.append('image', imageFile);
    }

    const req = isEditing
      ? api.patch(`/store/items/${id}/`, payload, { headers: { 'Content-Type': 'multipart/form-data' } })
      : api.post('/store/items/', payload, { headers: { 'Content-Type': 'multipart/form-data' } });

    req
      .then((res) => {
        if (currentDraftId) clearDraft(currentDraftId);
        setIsDirty(false);
        const createdCode = res?.data?.item_code;
        const msg = isEditing
          ? 'Store item updated successfully!'
          : (createdCode ? `Store item created successfully! (Code: ${createdCode})` : 'Store item created successfully!');
        setSuccessMsg(msg);
        setToastNotification({
          type: 'success',
          message: msg
        });
        setTimeout(() => navigate('/store-management'), 1200);
      })
      .catch(err => {
        console.error('Failed to save store item:', err);
        const data = err.response?.data;
        if (data && typeof data === 'object') {
          const backendErrors = {};
          Object.entries(data).forEach(([key, val]) => {
            backendErrors[key] = Array.isArray(val) ? val.join(' ') : String(val);
          });
          setFormErrors(backendErrors);
          const firstErr = Object.values(backendErrors)[0];
          setError(firstErr || 'Failed to save store item. Please check inputs.');
          setToastNotification({
            type: 'error',
            message: firstErr || 'Validation failed. Check highlighted fields.'
          });
        } else {
          setError(err.message || 'Failed to save store item.');
          setToastNotification({
            type: 'error',
            message: err.message || 'Server error occurred.'
          });
        }
      })
      .finally(() => setLoading(false));
  };

  const handleDeleteItem = async () => {
    if (!id) return;
    if (!window.confirm(`Are you sure you want to delete Store Item "${formData.item_name || 'this item'}" (${formData.item_code})? This action cannot be undone.`)) {
      return;
    }
    setDeleting(true);
    try {
      await api.delete(`/store/items/${id}/`);
      setIsDirty(false);
      navigate('/store-management', { replace: true, state: { defaultTab: 'item-master' } });
    } catch (err) {
      console.error('Failed to delete store item:', err);
      alert(err.response?.data?.detail || err.response?.data?.error || 'Failed to delete store item.');
    } finally {
      setDeleting(false);
    }
  };

  // Excel Import Handlers
  const handleDownloadTemplate = () => {
    api.get('/store/items/download-template/', { responseType: 'blob' })
      .then(res => {
        const url = window.URL.createObjectURL(new Blob([res.data]));
        const link = document.createElement('a');
        link.href = url;
        link.setAttribute('download', 'Store_Item_Master_Import_Template.xlsx');
        document.body.appendChild(link);
        link.click();
        link.remove();
        window.URL.revokeObjectURL(url);
      })
      .catch(err => alert('Failed to download template. Please try again.'));
  };

  const handleFileDrop = (e) => {
    e.preventDefault();
    setIsDragOver(false);
    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      setImportFile(e.dataTransfer.files[0]);
    }
  };

  const handleImportExcelSubmit = (e) => {
    e.preventDefault();
    if (!importFile) return;

    setImporting(true);
    setError(null);
    setImportResult(null);
    setUploadProgress(10);

    const interval = setInterval(() => {
      setUploadProgress(prev => {
        if (prev >= 85) {
          clearInterval(interval);
          return 85;
        }
        return prev + 15;
      });
    }, 150);

    const data = new FormData();
    data.append('file', importFile);

    api.post('/store/items/import-excel/', data, {
      headers: { 'Content-Type': 'multipart/form-data' }
    })
      .then(res => {
        clearInterval(interval);
        setUploadProgress(100);
        setTimeout(() => {
          setImportResult(res.data);
          setImportFile(null);
        }, 300);
      })
      .catch(err => {
        clearInterval(interval);
        setUploadProgress(0);
        setError(err.response?.data?.detail || 'Import failed. Please verify headers in Excel file.');
      })
      .finally(() => setImporting(false));
  };

  return (
    <div style={{ padding: '1rem', backgroundColor: '#f8fafc', minHeight: 'calc(100vh - 64px)' }}>
      <style>{`
        @media (max-width: 768px) {
          .item-master-header-wrap {
            flex-direction: column !important;
            align-items: stretch !important;
          }
          .item-master-tab-switcher {
            width: 100% !important;
            display: flex !important;
          }
          .item-master-tab-switcher button {
            flex: 1 !important;
            justify-content: center !important;
            text-align: center !important;
            padding: 0.65rem 0.5rem !important;
          }
          .item-master-form-grid {
            grid-template-columns: 1fr !important;
          }
          .item-master-action-btns {
            flex-direction: column-reverse !important;
            width: 100% !important;
          }
          .item-master-action-btns button {
            width: 100% !important;
            justify-content: center !important;
            padding: 0.8rem 1rem !important;
          }
        }
      `}</style>

      {/* Top Header Bar */}
      <div className="item-master-header-wrap" style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        marginBottom: '1.5rem',
        flexWrap: 'wrap',
        gap: '1rem'
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.85rem' }}>
          <button
            type="button"
            onClick={() => {
              if (confirmExit('/store-management')) navigate('/store-management');
            }}
            style={{
              width: '38px',
              height: '38px',
              borderRadius: '10px',
              border: '1px solid #cbd5e1',
              backgroundColor: '#ffffff',
              color: '#334155',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
              flexShrink: 0
            }}
          >
            <ArrowLeft size={20} />
          </button>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <span style={{ fontSize: '0.8rem', fontWeight: 700, color: '#ea580c', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                Store Registry
              </span>
            </div>
            <h1 style={{ margin: 0, fontSize: '1.5rem', fontWeight: 800, color: '#0f172a' }}>
              {isEditing ? '✏️ Edit Store Item Master' : '📦 New Store Item Master'}
            </h1>
          </div>
        </div>

        {/* Tab Toggle: Form Entry vs Import Excel or Delete button when editing */}
        {!isEditing ? (
          <div className="item-master-tab-switcher" style={{
            display: 'flex',
            backgroundColor: '#e2e8f0',
            padding: '4px',
            borderRadius: '10px'
          }}>
            <button
              type="button"
              onClick={() => setActiveTab('form')}
              style={{
                padding: '0.5rem 1.1rem',
                borderRadius: '8px',
                border: 'none',
                backgroundColor: activeTab === 'form' ? '#ffffff' : 'transparent',
                color: activeTab === 'form' ? '#0f172a' : '#64748b',
                fontWeight: 700,
                fontSize: '0.85rem',
                cursor: 'pointer',
                boxShadow: activeTab === 'form' ? '0 1px 3px rgba(0,0,0,0.1)' : 'none'
              }}
            >
              Manual Form Entry
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('import')}
              style={{
                padding: '0.5rem 1.1rem',
                borderRadius: '8px',
                border: 'none',
                backgroundColor: activeTab === 'import' ? '#ea580c' : 'transparent',
                color: activeTab === 'import' ? '#ffffff' : '#64748b',
                fontWeight: 700,
                fontSize: '0.85rem',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: '0.4rem',
                boxShadow: activeTab === 'import' ? '0 2px 4px rgba(234, 88, 12, 0.25)' : 'none'
              }}
            >
              <FileSpreadsheet size={16} /> Import Excel
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={handleDeleteItem}
            disabled={deleting || loading}
            style={{
              padding: '0.55rem 1.1rem',
              borderRadius: '8px',
              border: '1px solid #fecaca',
              backgroundColor: '#fef2f2',
              color: '#dc2626',
              fontWeight: 700,
              fontSize: '0.85rem',
              cursor: (deleting || loading) ? 'not-allowed' : 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.4rem',
              transition: 'all 0.2s'
            }}
          >
            <Trash2 size={16} />
            <span>{deleting ? 'Deleting...' : 'Delete Item Master'}</span>
          </button>
        )}
      </div>

      {/* Notifications */}
      {error && (
        <div style={{
          backgroundColor: '#fef2f2',
          border: '1px solid #fecaca',
          borderRadius: '12px',
          padding: '1rem 1.25rem',
          marginBottom: '1.5rem',
          color: '#991b1b',
          fontSize: '0.9rem',
          display: 'flex',
          alignItems: 'center',
          gap: '0.75rem'
        }}>
          <AlertCircle size={20} />
          <span>{error}</span>
        </div>
      )}

      {successMsg && (
        <div style={{
          backgroundColor: '#f0fdf4',
          border: '1px solid #bbf7d0',
          borderRadius: '12px',
          padding: '1rem 1.25rem',
          marginBottom: '1.5rem',
          color: '#166534',
          fontSize: '0.9rem',
          display: 'flex',
          alignItems: 'center',
          gap: '0.75rem'
        }}>
          <CheckCircle size={20} />
          <span>{successMsg}</span>
        </div>
      )}

      {/* ── Main Form or Import Card ── */}
      {(loadingCategories || loading) ? (
        <FormSkeleton fields={8} />
      ) : activeTab === 'form' ? (
        <div style={{
          backgroundColor: '#ffffff',
          borderRadius: '16px',
          border: '1px solid #e2e8f0',
          boxShadow: '0 1px 3px rgba(0,0,0,0.05)',
          padding: '1.75rem'
        }}>
          <form id="store-item-master-form" noValidate onSubmit={handleSubmitForm}>
            <div className="item-master-form-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '1.25rem' }}>
              {/* Item Code (shown when editing an existing item; auto-generated in sequence on backend during create) */}
              {isEditing && (
              <div>
                <label style={{ display: 'block', fontWeight: 700, fontSize: '0.85rem', color: formErrors.item_code ? '#dc2626' : '#334155', marginBottom: '0.4rem' }}>
                  Item Code *
                </label>
                <input
                  type="text"
                  name="item_code"
                  value={formData.item_code}
                  onChange={handleChange}
                  required
                  placeholder="e.g. IT1001"
                  style={{
                    width: '100%',
                    padding: '0.65rem 0.85rem',
                    borderRadius: '8px',
                    border: formErrors.item_code ? '1.5px solid #dc2626' : '1px solid #cbd5e1',
                    backgroundColor: formErrors.item_code ? '#fff5f5' : '#ffffff',
                    fontSize: '0.9rem',
                    boxSizing: 'border-box'
                  }}
                />
                {formErrors.item_code && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#dc2626', fontSize: '0.78rem', marginTop: '4px' }}>
                    <AlertCircle size={13} />
                    <span>{formErrors.item_code}</span>
                  </div>
                )}
              </div>
              )}

              {/* Item Name */}
              <div>
                <label style={{ display: 'block', fontWeight: 700, fontSize: '0.85rem', color: formErrors.item_name ? '#dc2626' : '#334155', marginBottom: '0.4rem' }}>
                  Item Name *
                </label>
                <input
                  type="text"
                  name="item_name"
                  value={formData.item_name}
                  onChange={handleChange}
                  required
                  placeholder="e.g. Fevicol SH 50kg, Sandpaper 120 Grit"
                  style={{
                    width: '100%',
                    padding: '0.65rem 0.85rem',
                    borderRadius: '8px',
                    border: formErrors.item_name ? '1.5px solid #dc2626' : '1px solid #cbd5e1',
                    backgroundColor: formErrors.item_name ? '#fff5f5' : '#ffffff',
                    fontSize: '0.9rem',
                    boxSizing: 'border-box'
                  }}
                />
                {formErrors.item_name && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#dc2626', fontSize: '0.78rem', marginTop: '4px' }}>
                    <AlertCircle size={13} />
                    <span>{formErrors.item_name}</span>
                  </div>
                )}
              </div>

              {/* Category */}
              <div>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.4rem' }}>
                  <label style={{ fontWeight: 700, fontSize: '0.85rem', color: formErrors.category ? '#dc2626' : '#334155', margin: 0 }}>
                    Category
                  </label>
                  <button
                    type="button"
                    onClick={() => setIsCategoryModalOpen(true)}
                    style={{
                      border: 'none',
                      background: 'none',
                      color: '#8b5a2b',
                      fontSize: '0.78rem',
                      fontWeight: 700,
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '2px',
                      padding: 0,
                    }}
                  >
                    <Plus size={12} /> Add Category
                  </button>
                </div>
                <SearchableSelect
                  options={categories}
                  value={formData.category}
                  onChange={(val) => handleFieldChange('category', val)}
                  placeholder="Select Category..."
                  searchPlaceholder="Search category name..."
                  idKey="id"
                  titleKey="name"
                  pageSize={15}
                  hasError={Boolean(formErrors.category)}
                />
                {formErrors.category && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#dc2626', fontSize: '0.78rem', marginTop: '4px' }}>
                    <AlertCircle size={13} />
                    <span>{formErrors.category}</span>
                  </div>
                )}
              </div>

              {/* Unit */}
              <div>
                <label style={{ display: 'block', fontWeight: 700, fontSize: '0.85rem', color: formErrors.unit ? '#dc2626' : '#334155', marginBottom: '0.4rem' }}>
                  Unit of Measurement *
                </label>
                <select
                  name="unit"
                  value={customUnitMode ? '__custom__' : formData.unit}
                  onChange={(e) => {
                    const val = e.target.value;
                    if (val === '__custom__') {
                      setIsDirty(true);
                      setCustomUnitMode(true);
                      if (STORE_UNIT_OPTIONS.some(opt => opt.value === formData.unit)) {
                        setFormData(prev => ({ ...prev, unit: '' }));
                      }
                    } else {
                      setCustomUnitMode(false);
                      handleChange(e);
                    }
                  }}
                  required={!customUnitMode}
                  style={{
                    width: '100%',
                    padding: '0.65rem 0.85rem',
                    borderRadius: '8px',
                    border: formErrors.unit ? '1.5px solid #dc2626' : '1px solid #cbd5e1',
                    fontSize: '0.9rem',
                    backgroundColor: formErrors.unit ? '#fff5f5' : '#ffffff',
                    boxSizing: 'border-box'
                  }}
                >
                  {STORE_UNIT_OPTIONS.map(opt => (
                    <option key={opt.value} value={opt.value}>{opt.label}</option>
                  ))}
                  <option value="__custom__">Other / Custom Unit...</option>
                </select>
                {customUnitMode && (
                  <input
                    type="text"
                    name="unit"
                    value={formData.unit}
                    onChange={handleChange}
                    placeholder="Enter Tally Unit (e.g. SqFt, Tin, Ctn)"
                    required
                    style={{
                      width: '100%',
                      marginTop: '6px',
                      padding: '0.55rem 0.75rem',
                      borderRadius: '8px',
                      border: formErrors.unit ? '1.5px solid #dc2626' : '1px solid #93c5fd',
                      fontSize: '0.88rem',
                      boxSizing: 'border-box',
                    }}
                  />
                )}
                {formErrors.unit && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#dc2626', fontSize: '0.78rem', marginTop: '4px' }}>
                    <AlertCircle size={13} />
                    <span>{formErrors.unit}</span>
                  </div>
                )}
              </div>

              {/* Pricing & Valuation Section */}
              <div style={{
                gridColumn: '1 / -1',
                backgroundColor: '#faf8f5',
                border: '1.5px solid #f1ece5',
                borderRadius: '12px',
                padding: '1rem 1.25rem',
                display: 'flex',
                flexDirection: 'column',
                gap: '0.85rem'
              }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <DollarSign size={18} color="#8b5a2b" />
                    <span style={{ fontSize: '0.92rem', fontWeight: 700, color: '#334155' }}>
                      Item Pricing & Valuation Rates
                    </span>
                  </div>
                  <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.82rem', fontWeight: 600, color: '#8b5a2b', cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={syncRates}
                      onChange={handleToggleSyncRates}
                      style={{ width: '15px', height: '15px', cursor: 'pointer', accentColor: '#8b5a2b' }}
                    />
                    <span>Auto-sync Current Effective Rate with Master Rate</span>
                  </label>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '1rem' }}>
                  <div>
                    <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 700, color: formErrors.base_rate ? '#dc2626' : '#334155', marginBottom: '4px' }}>
                      Master Base Rate (₹) *
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      name="base_rate"
                      value={formData.base_rate}
                      onChange={handleChange}
                      required
                      placeholder="0.00"
                      style={{
                        width: '100%',
                        padding: '0.65rem 0.85rem',
                        borderRadius: '8px',
                        border: formErrors.base_rate ? '1.5px solid #dc2626' : '1px solid #cbd5e1',
                        backgroundColor: formErrors.base_rate ? '#fff5f5' : '#ffffff',
                        fontSize: '0.95rem',
                        fontWeight: 700,
                        color: '#1e293b',
                        boxSizing: 'border-box'
                      }}
                    />
                    <span style={{ fontSize: '0.75rem', color: '#64748b', display: 'block', marginTop: '3px' }}>
                      Catalog / standard reference benchmark rate
                    </span>
                    {formErrors.base_rate && (
                      <div style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#dc2626', fontSize: '0.78rem', marginTop: '4px' }}>
                        <AlertCircle size={13} />
                        <span>{formErrors.base_rate}</span>
                      </div>
                    )}
                  </div>

                  <div>
                    <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 700, color: formErrors.current_rate ? '#dc2626' : '#8b5a2b', marginBottom: '4px' }}>
                      Current Effective Rate (₹) *
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      name="current_rate"
                      value={formData.current_rate}
                      onChange={handleCurrentRateChange}
                      required
                      placeholder="0.00"
                      style={{
                        width: '100%',
                        padding: '0.65rem 0.85rem',
                        borderRadius: '8px',
                        border: formErrors.current_rate ? '1.5px solid #dc2626' : '1px solid #cbd5e1',
                        backgroundColor: formErrors.current_rate ? '#fff5f5' : '#ffffff',
                        fontSize: '0.95rem',
                        fontWeight: 700,
                        color: '#8b5a2b',
                        boxSizing: 'border-box'
                      }}
                    />
                    <span style={{ fontSize: '0.75rem', color: '#8b5a2b', display: 'block', marginTop: '3px', fontWeight: 600 }}>
                      Active purchase / cost rate (auto-updated by Material In & used in Stock Valuation)
                    </span>
                    {formErrors.current_rate && (
                      <div style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#dc2626', fontSize: '0.78rem', marginTop: '4px' }}>
                        <AlertCircle size={13} />
                        <span>{formErrors.current_rate}</span>
                      </div>
                    )}
                  </div>
                </div>

                <div style={{ fontSize: '0.78rem', color: '#64748b', backgroundColor: '#ffffff', padding: '0.5rem 0.85rem', borderRadius: '8px', border: '1px solid #e2e8f0', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem' }}>
                  <span>
                    💡 <strong>Stock Summary</strong> calculates total stock value using <strong>Current Effective Rate</strong>:
                  </span>
                  <span style={{ fontWeight: 700, color: '#8b5a2b' }}>
                    ₹ {Number(formData.current_rate || 0).toFixed(2)} / {formData.unit}
                  </span>
                </div>
              </div>

              {/* Default Debit Status */}
              <div>
                <label style={{ display: 'block', fontWeight: 700, fontSize: '0.85rem', color: '#334155', marginBottom: '0.4rem' }}>
                  Contractor Issue Status *
                </label>
                <select
                  name="default_status"
                  value={formData.default_status}
                  onChange={handleChange}
                  required
                  style={{
                    width: '100%',
                    padding: '0.65rem 0.85rem',
                    borderRadius: '8px',
                    border: '1px solid #cbd5e1',
                    fontSize: '0.9rem',
                    backgroundColor: '#ffffff',
                    boxSizing: 'border-box'
                  }}
                >
                  <option value="charge">Chargeable (Debit from Contractor Billing)</option>
                  <option value="non-charge">Non-Chargeable (Free / Company Store Expense)</option>
                </select>
              </div>

              {/* Conditional Contractor Selling Price (shown only for Chargeable items) */}
              {isStoreChargeable(formData.default_status) && (() => {
                const saleInfo = getStoreSaleRateInfo(formData);
                return (
                  <div style={{
                    backgroundColor: saleInfo.isLoss ? '#fef2f2' : '#fff7ed',
                    border: `1.5px solid ${saleInfo.isLoss ? '#fecaca' : '#fed7aa'}`,
                    borderRadius: '10px',
                    padding: '0.8rem 0.95rem',
                    gridColumn: '1 / -1',
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
                    gap: '0.85rem',
                    alignItems: 'center'
                  }}>
                    <div>
                      <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 700, color: formErrors.selling_rate ? '#dc2626' : '#9a3412', marginBottom: '4px' }}>
                        Contractor Selling Price (₹)
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        name="selling_rate"
                        value={formData.selling_rate}
                        onChange={handleChange}
                        placeholder={`Leave blank to bill at cost (₹ ${saleInfo.costRate.toFixed(2)})`}
                        style={{
                          width: '100%',
                          padding: '0.65rem 0.85rem',
                          borderRadius: '8px',
                          border: formErrors.selling_rate ? '1.5px solid #dc2626' : `1px solid ${saleInfo.isLoss ? '#fca5a5' : '#fdba74'}`,
                          backgroundColor: '#ffffff',
                          fontSize: '0.95rem',
                          fontWeight: 700,
                          color: '#9a3412',
                          boxSizing: 'border-box'
                        }}
                      />
                      <span style={{ fontSize: '0.73rem', color: '#7c2d12', display: 'block', marginTop: '3px' }}>
                        Billed on Daily Issue & Contractor PDF. Supplier Material-In bills never overwrite this price.
                      </span>
                      {formErrors.selling_rate && (
                        <div style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#dc2626', fontSize: '0.78rem', marginTop: '4px' }}>
                          <AlertCircle size={13} />
                          <span>{formErrors.selling_rate}</span>
                        </div>
                      )}
                    </div>
                    <div style={{
                      backgroundColor: '#ffffff',
                      border: `1px solid ${saleInfo.isLoss ? '#fecaca' : '#fed7aa'}`,
                      borderRadius: '8px',
                      padding: '0.65rem 0.85rem',
                      fontSize: '0.8rem',
                      color: '#334155'
                    }}>
                      <div style={{ fontWeight: 700, color: saleInfo.isLoss ? '#dc2626' : '#9a3412', marginBottom: '2px' }}>
                        {saleInfo.hasCustomSellingRate
                          ? (saleInfo.isLoss ? '⚠ Selling Below Purchase Cost' : 'Contractor Billing Margin Preview')
                          : 'Fallback: Billing at Purchase Cost'}
                      </div>
                      <div>
                        Cost <strong>₹ {saleInfo.costRate.toFixed(2)}</strong> → Selling <strong>₹ {saleInfo.saleRate.toFixed(2)}</strong> / {formData.unit || 'unit'}
                      </div>
                      <div style={{ fontWeight: 800, color: saleInfo.isLoss ? '#dc2626' : (saleInfo.profit > 0 ? '#15803d' : '#64748b'), marginTop: '2px' }}>
                        Profit: {saleInfo.profit >= 0 ? '+' : ''}₹ {saleInfo.profit.toFixed(2)}
                        {saleInfo.hasCustomSellingRate && saleInfo.marginPct !== null
                          ? ` (${saleInfo.marginPct >= 0 ? '+' : ''}${saleInfo.marginPct.toFixed(1)}%)`
                          : ''}
                      </div>
                    </div>
                  </div>
                );
              })()}

              {/* Reorder Threshold */}
              <div>
                <label style={{ display: 'block', fontWeight: 700, fontSize: '0.85rem', color: formErrors.reorder_level ? '#dc2626' : '#334155', marginBottom: '0.4rem' }}>
                  Reorder Level Threshold
                </label>
                <input
                  type="number"
                  step="0.01"
                  name="reorder_level"
                  value={formData.reorder_level}
                  onChange={handleChange}
                  placeholder="10.00"
                  style={{
                    width: '100%',
                    padding: '0.65rem 0.85rem',
                    borderRadius: '8px',
                    border: formErrors.reorder_level ? '1.5px solid #dc2626' : '1px solid #cbd5e1',
                    backgroundColor: formErrors.reorder_level ? '#fff5f5' : '#ffffff',
                    fontSize: '0.9rem',
                    boxSizing: 'border-box'
                  }}
                />
                {formErrors.reorder_level && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#dc2626', fontSize: '0.78rem', marginTop: '4px' }}>
                    <AlertCircle size={13} />
                    <span>{formErrors.reorder_level}</span>
                  </div>
                )}
              </div>

              {/* Weight */}
              <div>
                <label style={{ display: 'block', fontWeight: 700, fontSize: '0.85rem', color: formErrors.weight ? '#dc2626' : '#334155', marginBottom: '0.4rem' }}>
                  Unit Weight (kg)
                </label>
                <input
                  type="number"
                  step="0.01"
                  name="weight"
                  value={formData.weight}
                  onChange={handleChange}
                  placeholder="Optional"
                  style={{
                    width: '100%',
                    padding: '0.65rem 0.85rem',
                    borderRadius: '8px',
                    border: formErrors.weight ? '1.5px solid #dc2626' : '1px solid #cbd5e1',
                    backgroundColor: formErrors.weight ? '#fff5f5' : '#ffffff',
                    fontSize: '0.9rem',
                    boxSizing: 'border-box'
                  }}
                />
                {formErrors.weight && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#dc2626', fontSize: '0.78rem', marginTop: '4px' }}>
                    <AlertCircle size={13} />
                    <span>{formErrors.weight}</span>
                  </div>
                )}
              </div>

              {/* TallyPrime Sync Mapping */}
              <div style={{
                gridColumn: '1 / -1',
                backgroundColor: '#eff6ff',
                border: '1px solid #bfdbfe',
                borderRadius: '12px',
                padding: '0.95rem 1.1rem',
              }}>
                <div style={{ fontSize: '0.82rem', fontWeight: 800, color: '#1e3a8a', marginBottom: '0.55rem' }}>
                  TallyPrime Sync Mapping (Optional — Unit automatically syncs with Tally)
                </div>
                <div>
                  <label style={{ display: 'block', fontWeight: 700, fontSize: '0.82rem', color: '#1e3a8a', marginBottom: '0.35rem' }}>
                    Tally Stock Item Name (if different from ERP Item Name)
                  </label>
                  <input
                    type="text"
                    name="tally_item_name"
                    value={formData.tally_item_name}
                    onChange={handleChange}
                    placeholder="Exact Stock Item name in Tally"
                    style={{
                      width: '100%',
                      padding: '0.6rem 0.8rem',
                      borderRadius: '8px',
                      border: '1px solid #93c5fd',
                      backgroundColor: '#ffffff',
                      fontSize: '0.88rem',
                      boxSizing: 'border-box',
                    }}
                  />
                </div>
              </div>

              {/* Remarks */}
              <div style={{ gridColumn: '1 / -1' }}>
                <label style={{ display: 'block', fontWeight: 700, fontSize: '0.85rem', color: '#334155', marginBottom: '0.4rem' }}>
                  Remarks / Notes
                </label>
                <textarea
                  name="remark"
                  value={formData.remark}
                  onChange={handleChange}
                  rows={3}
                  placeholder="Additional specifications or storage notes..."
                  style={{
                    width: '100%',
                    padding: '0.65rem 0.85rem',
                    borderRadius: '8px',
                    border: '1px solid #cbd5e1',
                    fontSize: '0.9rem',
                    boxSizing: 'border-box'
                  }}
                />
              </div>

              {/* Image Upload */}
              <div style={{ gridColumn: '1 / -1' }}>
                <CustomFileUpload
                  label="Item Image (Optional — Drag & Drop Supported)"
                  accept="image/*"
                  singleFile={imageFile || imagePreview}
                  onChange={handleImageChange}
                  onRemoveNew={() => {
                    setImageFile(null);
                    setImagePreview(null);
                  }}
                />
              </div>
            </div>

            {/* Buttons */}
            <div className="item-master-action-btns" style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'flex-end',
              gap: '0.75rem',
              marginTop: '2rem',
              paddingTop: '1.25rem',
              borderTop: '1px solid #f1f5f9'
            }}>
              {isEditing && (
                <button
                  type="button"
                  onClick={handleDeleteItem}
                  disabled={deleting || loading}
                  style={{
                    marginRight: 'auto',
                    padding: '0.65rem 1.25rem',
                    borderRadius: '8px',
                    border: '1px solid #fecaca',
                    backgroundColor: '#fef2f2',
                    color: '#dc2626',
                    fontWeight: 700,
                    fontSize: '0.9rem',
                    cursor: (deleting || loading) ? 'not-allowed' : 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '0.4rem'
                  }}
                >
                  <Trash2 size={16} />
                  <span>{deleting ? 'Deleting...' : 'Delete Item Master'}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  if (confirmExit('/store-management')) navigate('/store-management');
                }}
                style={{
                  padding: '0.65rem 1.25rem',
                  borderRadius: '8px',
                  border: '1px solid #cbd5e1',
                  backgroundColor: '#ffffff',
                  color: '#475569',
                  fontWeight: 600,
                  fontSize: '0.9rem',
                  cursor: 'pointer'
                }}
              >
                Cancel
              </button>
              {!isEditing && (
                <button
                  type="button"
                  onClick={() => handleSaveDraft()}
                  style={{
                    padding: '0.65rem 1.25rem',
                    borderRadius: '8px',
                    border: '1px solid #ea580c',
                    backgroundColor: '#fff7ed',
                    color: '#c2410c',
                    fontWeight: 650,
                    fontSize: '0.9rem',
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '0.4rem'
                  }}
                >
                  <FileText size={16} /> Save as Draft
                </button>
              )}
              <button
                type="submit"
                disabled={loading}
                style={{
                  padding: '0.65rem 1.75rem',
                  borderRadius: '8px',
                  border: 'none',
                  backgroundColor: '#ea580c',
                  color: '#ffffff',
                  fontWeight: 700,
                  fontSize: '0.9rem',
                  cursor: loading ? 'not-allowed' : 'pointer',
                  opacity: loading ? 0.7 : 1,
                  display: 'flex',
                  alignItems: 'center',
                  gap: '0.5rem',
                  boxShadow: '0 2px 4px rgba(234, 88, 12, 0.2)'
                }}
              >
                <Save size={18} />
                <span>{loading ? 'Saving...' : isEditing ? 'Update Item Master' : 'Save Item Master'}</span>
              </button>
            </div>
          </form>
        </div>
      ) : (
        <div style={{
          backgroundColor: '#ffffff',
          borderRadius: '16px',
          border: '1px solid #e2e8f0',
          boxShadow: '0 1px 3px rgba(0,0,0,0.05)',
          padding: '1.75rem'
        }}>
          {/* Excel Import Format Guide */}
          <div
            className="bulk-import-guide-card"
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '1.25rem',
              borderRadius: '12px',
              backgroundColor: '#fff7ed',
              border: '1px solid #ffedd5',
              marginBottom: '1.5rem',
              flexWrap: 'wrap',
              gap: '1rem'
            }}
          >
            <div className="bulk-import-guide-text" style={{ flex: '1 1 240px', minWidth: 0 }}>
              <h3 style={{ margin: 0, fontSize: '1rem', fontWeight: 800, color: '#c2410c' }}>
                Bulk Excel Import Guide
              </h3>
              <p style={{ margin: '4px 0 0 0', fontSize: '0.85rem', color: '#9a3412', lineHeight: 1.45 }}>
                Upload an Excel file containing headers: <strong>Item Code, Item Name, Category Name, Unit, Base Rate, Reorder Level, Default Status</strong>.
              </p>
            </div>
            <button
              type="button"
              onClick={handleDownloadTemplate}
              className="bulk-import-btn"
              style={{
                padding: '0.6rem 1rem',
                borderRadius: '8px',
                border: '1px solid #ea580c',
                backgroundColor: '#ffffff',
                color: '#ea580c',
                fontWeight: 700,
                fontSize: '0.85rem',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '0.45rem',
                maxWidth: '100%',
                boxSizing: 'border-box'
              }}
            >
              <Download size={16} style={{ flexShrink: 0 }} />
              <span>Download Sample Template (.xlsx)</span>
            </button>
          </div>

          <form onSubmit={handleImportExcelSubmit}>
            {/* Drag & Drop Upload Zone */}
            <div
              onDragOver={e => { e.preventDefault(); setIsDragOver(true); }}
              onDragLeave={() => setIsDragOver(false)}
              onDrop={handleFileDrop}
              style={{
                border: `2px dashed ${isDragOver ? '#ea580c' : '#cbd5e1'}`,
                backgroundColor: isDragOver ? '#fff7ed' : '#f8fafc',
                borderRadius: '14px',
                padding: '2.5rem 1.5rem',
                textAlign: 'center',
                cursor: 'pointer',
                transition: 'all 0.2s ease',
                marginBottom: '1.5rem'
              }}
              onClick={() => document.getElementById('excel-file-input').click()}
            >
              <input
                id="excel-file-input"
                type="file"
                accept=".xlsx, .xls, .csv"
                style={{ display: 'none' }}
                onChange={e => {
                  if (e.target.files && e.target.files[0]) setImportFile(e.target.files[0]);
                }}
              />
              <div style={{
                width: '56px',
                height: '56px',
                borderRadius: '14px',
                backgroundColor: '#ffedd5',
                color: '#ea580c',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                margin: '0 auto 1rem'
              }}>
                <Upload size={28} />
              </div>
              <h4 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 700, color: '#0f172a' }}>
                {importFile ? importFile.name : 'Click to select or drag & drop Excel file (.xlsx, .csv)'}
              </h4>
              <p style={{ margin: '6px 0 0 0', fontSize: '0.85rem', color: '#64748b' }}>
                {importFile ? `${(importFile.size / 1024).toFixed(1)} KB` : 'Supports Microsoft Excel (.xlsx, .xls) and CSV format'}
              </p>
            </div>

            {/* Live Progress Bar Line */}
            {importing && (
              <div style={{ marginBottom: '1.5rem' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem', fontWeight: 700, color: '#ea580c', marginBottom: '0.4rem' }}>
                  <span>Processing & Checking Duplicate Records...</span>
                  <span>{uploadProgress}%</span>
                </div>
                <div style={{ height: '8px', backgroundColor: '#fed7aa', borderRadius: '4px', overflow: 'hidden' }}>
                  <div style={{
                    width: `${uploadProgress}%`,
                    height: '100%',
                    backgroundColor: '#ea580c',
                    transition: 'width 0.2s ease-in-out'
                  }} />
                </div>
              </div>
            )}

            {/* Import Result Summary Card */}
            {importResult && (
              <div style={{
                backgroundColor: '#f0fdf4',
                border: '1px solid #bbf7d0',
                borderRadius: '12px',
                padding: '1.25rem',
                marginBottom: '1.5rem'
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', color: '#15803d', fontWeight: 800, fontSize: '1rem', marginBottom: '0.5rem' }}>
                  <CheckCircle size={20} />
                  <span>{importResult.detail}</span>
                </div>
                <div style={{ display: 'flex', gap: '1.5rem', fontSize: '0.88rem', color: '#166534', flexWrap: 'wrap' }}>
                  <div><strong>Total Processed:</strong> {importResult.total_processed}</div>
                  <div><strong>Imported New Items:</strong> {importResult.imported}</div>
                  <div><strong>Duplicate Skipped:</strong> {importResult.duplicates_skipped}</div>
                </div>

                {importResult.skipped_items && importResult.skipped_items.length > 0 && (
                  <div style={{ marginTop: '0.75rem', paddingTop: '0.75rem', borderTop: '1px dashed #bbf7d0', fontSize: '0.8rem', color: '#166534' }}>
                    <strong>Skipped Details:</strong>
                    <ul style={{ margin: '4px 0 0 0', paddingLeft: '1.25rem' }}>
                      {importResult.skipped_items.map((item, idx) => (
                        <li key={idx}>Row {item.row}: {item.item_code} ({item.item_name}) — {item.reason}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem' }}>
              <button
                type="submit"
                disabled={!importFile || importing}
                style={{
                  padding: '0.65rem 1.75rem',
                  borderRadius: '8px',
                  border: 'none',
                  backgroundColor: !importFile || importing ? '#94a3b8' : '#ea580c',
                  color: '#ffffff',
                  fontWeight: 700,
                  fontSize: '0.9rem',
                  cursor: !importFile || importing ? 'not-allowed' : 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '0.5rem',
                  boxShadow: '0 2px 4px rgba(234, 88, 12, 0.2)'
                }}
              >
                {importing ? <RefreshCw size={18} className="animate-spin" /> : <Upload size={18} />}
                <span>{importing ? 'Processing File...' : 'Start Excel Import'}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Category Creation Modal */}
      <StoreCategoryModal
        isOpen={isCategoryModalOpen}
        onClose={() => setIsCategoryModalOpen(false)}
        onSuccess={(newCat) => {
          setCategories(prev => [...prev, newCat]);
          setFormData(prev => ({ ...prev, category: newCat.id }));
        }}
      />

      <UnsavedChangesModal
        isOpen={showExitModal}
        formLabel="Store Item Master"
        onSaveDraft={handleSaveDraft}
        onDiscard={handleDiscardAndExit}
        onCancel={handleCancelExit}
      />

      {/* Floating Toast Notification */}
      {toastNotification && (
        <div style={{
          position: 'fixed',
          bottom: '24px',
          right: '24px',
          backgroundColor: toastNotification.type === 'error' ? '#fef2f2' : '#f0fdf4',
          border: `1px solid ${toastNotification.type === 'error' ? '#fecaca' : '#bbf7d0'}`,
          color: toastNotification.type === 'error' ? '#991b1b' : '#166534',
          padding: '0.85rem 1.25rem',
          borderRadius: '10px',
          boxShadow: '0 4px 12px rgba(0,0,0,0.15)',
          display: 'flex',
          alignItems: 'center',
          gap: '0.65rem',
          zIndex: 9999,
          maxWidth: '420px',
          fontSize: '0.9rem'
        }}>
          {toastNotification.type === 'error' ? <AlertCircle size={20} /> : <CheckCircle size={20} />}
          <span style={{ flex: 1 }}>{toastNotification.message}</span>
          <button
            type="button"
            onClick={() => setToastNotification(null)}
            style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'inherit', padding: '2px' }}
          >
            <X size={16} />
          </button>
        </div>
      )}
    </div>
  );
}
