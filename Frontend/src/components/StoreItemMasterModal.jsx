import React, { useState, useEffect } from 'react';
import { X, Warehouse, DollarSign, Image as ImageIcon, CheckCircle, AlertCircle, Save, Plus, Tag, Trash2 } from 'lucide-react';
import api from '../api/axios';
import CustomFileUpload from './CustomFileUpload';
import StoreCategoryModal from './StoreCategoryModal';
import { STORE_UNIT_OPTIONS, normalizeStoreChargeStatus, normalizeStoreUnit, isStoreChargeable, getStoreSaleRateInfo } from '../utils/formatters';

export default function StoreItemMasterModal({ isOpen, onClose, item, categories = [], onSuccess, onCategoryAdded }) {
  const isEditing = Boolean(item && item.id);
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
  const [isCategoryModalOpen, setIsCategoryModalOpen] = useState(false);
  const [categoryList, setCategoryList] = useState(categories);
  const [syncRates, setSyncRates] = useState(true);

  useEffect(() => {
    setCategoryList(categories);
  }, [categories]);

  useEffect(() => {
    if (item) {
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
      setImageFile(null);
      // Auto-sync rates if they are currently equal
      const areEqual = parseFloat(bRate || 0) === parseFloat(cRate || 0);
      setSyncRates(areEqual);
    } else {
      setFormData({
        item_code: '',
        item_name: '',
        category: categoryList && categoryList.length > 0 ? categoryList[0].id : '',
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
      setCustomUnitMode(false);
      setImageFile(null);
      setImagePreview(null);
      setSyncRates(true);
    }
    setError(null);
    setFormErrors({});
  }, [item, isOpen, categoryList]);

  if (!isOpen) return null;

  const handleChange = (e) => {
    const { name, value } = e.target;
    setFormData(prev => {
      const next = {
        ...prev,
        [name]: value
      };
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

  const handleCategorySuccess = (newCategory) => {
    setCategoryList(prev => [...prev, newCategory]);
    setFormData(prev => ({ ...prev, category: newCategory.id }));
    if (formErrors.category) {
      setFormErrors(prev => {
        const copy = { ...prev };
        delete copy.category;
        return copy;
      });
    }
    if (onCategoryAdded) {
      onCategoryAdded(newCategory);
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

  const handleSubmit = async (e) => {
    e.preventDefault();
    const clientErrors = validateForm();
    if (Object.keys(clientErrors).length > 0) {
      setFormErrors(clientErrors);
      const firstMsg = Object.values(clientErrors)[0];
      setError(firstMsg || 'Please resolve the highlighted errors below.');
      return;
    }

    setLoading(true);
    setError(null);
    setFormErrors({});

    try {
      const data = new FormData();
      Object.keys(formData).forEach(key => {
        if (key === 'item_code' && !isEditing) return;
        if (formData[key] !== null && formData[key] !== undefined) {
          data.append(key, formData[key]);
        }
      });

      if (imageFile) {
        data.append('image', imageFile);
      }

      const res = isEditing
        ? await api.patch(`/store/items/${item.id}/`, data, {
            headers: { 'Content-Type': 'multipart/form-data' }
          })
        : await api.post('/store/items/', data, {
            headers: { 'Content-Type': 'multipart/form-data' }
          });

      onSuccess(res?.data);
      onClose();
    } catch (err) {
      console.error('Failed to save store item master:', err);
      const resData = err.response?.data;
      if (resData && typeof resData === 'object') {
        const backendErrors = {};
        Object.entries(resData).forEach(([k, v]) => {
          backendErrors[k] = Array.isArray(v) ? v.join(' ') : String(v);
        });
        setFormErrors(backendErrors);
        const firstErr = Object.values(backendErrors)[0];
        setError(firstErr || 'Failed to save store item master.');
      } else {
        setError(err.message || 'Failed to save store item master.');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleDeleteItem = async () => {
    if (!item?.id) return;
    if (!window.confirm(`Are you sure you want to delete Store Item "${item.item_name}" (${item.item_code})? This action cannot be undone.`)) {
      return;
    }
    setDeleting(true);
    try {
      await api.delete(`/store/items/${item.id}/`);
      if (onSuccess) onSuccess();
      onClose();
    } catch (err) {
      console.error('Failed to delete store item:', err);
      alert(err.response?.data?.detail || err.response?.data?.error || 'Failed to delete store item.');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <>
      <style>{`
        .simm-modal-card {
          background-color: #ffffff;
          border-radius: 16px;
          width: 100%;
          max-width: 680px;
          max-height: 90vh;
          overflow-y: auto;
          box-shadow: 0 25px 50px -12px rgba(0, 0, 0, 0.25);
          display: flex;
          flex-direction: column;
        }
        .simm-grid-2 {
          display: grid;
          grid-template-columns: 1fr 2fr;
          gap: 1rem;
        }
        .simm-grid-2-eq {
          display: grid;
          grid-template-columns: 1fr 1fr;
          gap: 1rem;
        }
        .simm-grid-3 {
          display: grid;
          grid-template-columns: 1.2fr 1fr 1fr;
          gap: 1rem;
        }
        .simm-grid-3-eq {
          display: grid;
          grid-template-columns: 1fr 1fr 1fr;
          gap: 1rem;
        }
        @media (max-width: 640px) {
          .simm-modal-card {
            max-height: 94vh;
            border-radius: 12px;
          }
          .simm-grid-2, .simm-grid-2-eq, .simm-grid-3, .simm-grid-3-eq {
            grid-template-columns: 1fr !important;
            gap: 0.85rem !important;
          }
          .simm-header {
            padding: 1rem !important;
          }
          .simm-body {
            padding: 1rem !important;
            gap: 1rem !important;
          }
          .simm-footer {
            flex-direction: column-reverse;
            gap: 0.75rem;
            align-items: stretch !important;
          }
          .simm-footer button {
            width: 100%;
          }
        }
      `}</style>

      <div style={{
        position: 'fixed',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        backgroundColor: 'rgba(15, 23, 42, 0.65)',
        backdropFilter: 'blur(4px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 1100,
        padding: '0.75rem'
      }}>
        <div className="simm-modal-card">
          {/* Modal Header */}
          <div className="simm-header" style={{
            padding: '1.25rem 1.5rem',
            borderBottom: '1px solid #e2e8f0',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            background: 'linear-gradient(to right, #faf8f5, #f5efe6)',
            borderTopLeftRadius: '16px',
            borderTopRightRadius: '16px'
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
              <div style={{
                width: '40px',
                height: '40px',
                borderRadius: '10px',
                backgroundColor: '#8b5a2b',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: '#ffffff',
                flexShrink: 0
              }}>
                <Warehouse size={22} />
              </div>
              <div>
                <h3 style={{ margin: 0, fontSize: '1.15rem', fontWeight: 700, color: '#0f172a' }}>
                  {item ? 'Edit Store Item Master' : 'Add New Store Item Master'}
                </h3>
                <p style={{ margin: 0, fontSize: '0.8rem', color: '#64748b' }}>
                  Define store item details, base master rates, and chargeability status
                </p>
              </div>
            </div>
            <button
              onClick={onClose}
              style={{
                background: 'none',
                border: 'none',
                color: '#94a3b8',
                cursor: 'pointer',
                padding: '6px',
                borderRadius: '8px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center'
              }}
            >
              <X size={20} />
            </button>
          </div>

          {/* Modal Body Form */}
          <form className="simm-body" noValidate onSubmit={handleSubmit} style={{ padding: '1.5rem', display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
            {error && (
              <div style={{
                padding: '0.75rem 1rem',
                backgroundColor: '#fef2f2',
                border: '1px solid #fecaca',
                borderRadius: '8px',
                color: '#991b1b',
                fontSize: '0.875rem',
                display: 'flex',
                alignItems: 'center',
                gap: '0.5rem'
              }}>
                <AlertCircle size={18} style={{ flexShrink: 0 }} />
                <span>{error}</span>
              </div>
            )}

            <div className="simm-grid-2">
              {isEditing && (
              <div>
                <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, color: formErrors.item_code ? '#dc2626' : '#334155', marginBottom: '6px' }}>
                  Item Code *
                </label>
                <input
                  type="text"
                  name="item_code"
                  value={formData.item_code}
                  onChange={handleChange}
                  required
                  style={{
                    width: '100%',
                    padding: '0.65rem 0.85rem',
                    borderRadius: '8px',
                    border: formErrors.item_code ? '1.5px solid #dc2626' : '1px solid #cbd5e1',
                    backgroundColor: formErrors.item_code ? '#fff5f5' : '#ffffff',
                    fontSize: '0.9rem',
                    outline: 'none',
                    fontWeight: 600,
                    color: '#1e293b',
                    boxSizing: 'border-box'
                  }}
                />
                {formErrors.item_code && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#dc2626', fontSize: '0.75rem', marginTop: '4px' }}>
                    <AlertCircle size={12} />
                    <span>{formErrors.item_code}</span>
                  </div>
                )}
              </div>
              )}
              <div style={isEditing ? undefined : { gridColumn: '1 / -1' }}>
                <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, color: formErrors.item_name ? '#dc2626' : '#334155', marginBottom: '6px' }}>
                  Item Name *
                </label>
                <input
                  type="text"
                  name="item_name"
                  value={formData.item_name}
                  onChange={handleChange}
                  placeholder="e.g. Rejmal 220, Fevicol, Easy Lacquer"
                  required
                  style={{
                    width: '100%',
                    padding: '0.65rem 0.85rem',
                    borderRadius: '8px',
                    border: formErrors.item_name ? '1.5px solid #dc2626' : '1px solid #cbd5e1',
                    backgroundColor: formErrors.item_name ? '#fff5f5' : '#ffffff',
                    fontSize: '0.9rem',
                    outline: 'none',
                    boxSizing: 'border-box'
                  }}
                />
                {formErrors.item_name && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#dc2626', fontSize: '0.75rem', marginTop: '4px' }}>
                    <AlertCircle size={12} />
                    <span>{formErrors.item_name}</span>
                  </div>
                )}
              </div>
            </div>

            <div className="simm-grid-2-eq">
              <div>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '6px' }}>
                  <label style={{ fontSize: '0.85rem', fontWeight: 600, color: formErrors.category ? '#dc2626' : '#334155', margin: 0 }}>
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
                    <Plus size={12} /> Add New
                  </button>
                </div>
                <select
                  name="category"
                  value={formData.category}
                  onChange={handleChange}
                  style={{
                    width: '100%',
                    padding: '0.65rem 0.85rem',
                    borderRadius: '8px',
                    border: formErrors.category ? '1.5px solid #dc2626' : '1px solid #cbd5e1',
                    fontSize: '0.9rem',
                    backgroundColor: formErrors.category ? '#fff5f5' : '#ffffff',
                    boxSizing: 'border-box'
                  }}
                >
                  <option value="">Select Category</option>
                  {categoryList.map(c => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
                {formErrors.category && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#dc2626', fontSize: '0.75rem', marginTop: '4px' }}>
                    <AlertCircle size={12} />
                    <span>{formErrors.category}</span>
                  </div>
                )}
              </div>
              <div>
                <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, color: formErrors.unit ? '#dc2626' : '#334155', marginBottom: '6px' }}>
                  Unit of Measure *
                </label>
                <select
                  name="unit"
                  value={customUnitMode ? '__custom__' : formData.unit}
                  onChange={(e) => {
                    const val = e.target.value;
                    if (val === '__custom__') {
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
                  <div style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#dc2626', fontSize: '0.75rem', marginTop: '4px' }}>
                    <AlertCircle size={12} />
                    <span>{formErrors.unit}</span>
                  </div>
                )}
              </div>
            </div>

            {/* Pricing & Valuation Rates Card */}
            <div style={{
              backgroundColor: '#faf8f5',
              border: '1.5px solid #f1ece5',
              borderRadius: '12px',
              padding: '0.95rem 1rem',
              display: 'flex',
              flexDirection: 'column',
              gap: '0.75rem'
            }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <DollarSign size={16} color="#8b5a2b" />
                  <span style={{ fontSize: '0.88rem', fontWeight: 700, color: '#334155' }}>
                    Item Pricing & Valuation Rates
                  </span>
                </div>
                <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.8rem', fontWeight: 600, color: '#8b5a2b', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={syncRates}
                    onChange={handleToggleSyncRates}
                    style={{ width: '15px', height: '15px', cursor: 'pointer', accentColor: '#8b5a2b' }}
                  />
                  <span>Auto-sync Current Rate with Master Rate</span>
                </label>
              </div>

              <div className="simm-grid-2-eq">
                <div>
                  <label style={{ display: 'block', fontSize: '0.82rem', fontWeight: 600, color: formErrors.base_rate ? '#dc2626' : '#475569', marginBottom: '4px' }}>
                    Master Base Rate (₹) *
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    name="base_rate"
                    value={formData.base_rate}
                    onChange={handleChange}
                    required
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
                  <span style={{ fontSize: '0.72rem', color: '#64748b', display: 'block', marginTop: '3px' }}>
                    Catalog / standard benchmark rate
                  </span>
                  {formErrors.base_rate && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#dc2626', fontSize: '0.75rem', marginTop: '4px' }}>
                      <AlertCircle size={12} />
                      <span>{formErrors.base_rate}</span>
                    </div>
                  )}
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '0.82rem', fontWeight: 600, color: formErrors.current_rate ? '#dc2626' : '#8b5a2b', marginBottom: '4px' }}>
                    Current Effective Rate (₹) *
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    name="current_rate"
                    value={formData.current_rate}
                    onChange={handleCurrentRateChange}
                    required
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
                  <span style={{ fontSize: '0.72rem', color: '#8b5a2b', display: 'block', marginTop: '3px', fontWeight: 600 }}>
                    Purchase / cost rate (auto-updated by Material In & Stock Valuation)
                  </span>
                  {formErrors.current_rate && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#dc2626', fontSize: '0.75rem', marginTop: '4px' }}>
                      <AlertCircle size={12} />
                      <span>{formErrors.current_rate}</span>
                    </div>
                  )}
                </div>
              </div>

              <div style={{ fontSize: '0.75rem', color: '#64748b', backgroundColor: '#ffffff', padding: '0.45rem 0.75rem', borderRadius: '6px', border: '1px solid #e2e8f0', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem' }}>
                <span>
                  💡 <strong>Stock Summary</strong> calculates total stock value using <strong>Current Effective Rate</strong>:
                </span>
                <span style={{ fontWeight: 700, color: '#8b5a2b' }}>
                  ₹ {Number(formData.current_rate || 0).toFixed(2)} / {formData.unit}
                </span>
              </div>
            </div>

            <div className="simm-grid-3-eq">
              <div>
                <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, color: '#334155', marginBottom: '6px' }}>
                  Default Status
                </label>
                <select
                  name="default_status"
                  value={formData.default_status}
                  onChange={handleChange}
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
                  <option value="charge">Chargeable (Contractor Debit)</option>
                  <option value="non-charge">Non-Chargeable (Expense)</option>
                </select>
              </div>
              <div>
                <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, color: formErrors.weight ? '#dc2626' : '#334155', marginBottom: '6px' }}>
                  Weight / Unit (kg)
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
                  <div style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#dc2626', fontSize: '0.75rem', marginTop: '4px' }}>
                    <AlertCircle size={12} />
                    <span>{formErrors.weight}</span>
                  </div>
                )}
              </div>
              <div>
                <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, color: formErrors.reorder_level ? '#dc2626' : '#334155', marginBottom: '6px' }}>
                  Reorder Level Threshold
                </label>
                <input
                  type="number"
                  step="0.01"
                  name="reorder_level"
                  value={formData.reorder_level}
                  onChange={handleChange}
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
                  <div style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#dc2626', fontSize: '0.75rem', marginTop: '4px' }}>
                    <AlertCircle size={12} />
                    <span>{formErrors.reorder_level}</span>
                  </div>
                )}
              </div>
            </div>

            {isStoreChargeable(formData.default_status) && (() => {
              const saleInfo = getStoreSaleRateInfo(formData);
              return (
                <div style={{
                  backgroundColor: saleInfo.isLoss ? '#fef2f2' : '#fff7ed',
                  border: `1.5px solid ${saleInfo.isLoss ? '#fecaca' : '#fed7aa'}`,
                  borderRadius: '10px',
                  padding: '0.8rem 0.95rem',
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
                  gap: '0.75rem',
                  alignItems: 'center'
                }}>
                  <div>
                    <label style={{ display: 'block', fontSize: '0.82rem', fontWeight: 700, color: formErrors.selling_rate ? '#dc2626' : '#9a3412', marginBottom: '4px' }}>
                      Contractor Selling Price (₹)
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      name="selling_rate"
                      value={formData.selling_rate}
                      onChange={handleChange}
                      placeholder={`Blank = cost (₹ ${saleInfo.costRate.toFixed(2)})`}
                      style={{
                        width: '100%',
                        padding: '0.6rem 0.8rem',
                        borderRadius: '8px',
                        border: formErrors.selling_rate ? '1.5px solid #dc2626' : `1px solid ${saleInfo.isLoss ? '#fca5a5' : '#fdba74'}`,
                        backgroundColor: '#ffffff',
                        fontSize: '0.92rem',
                        fontWeight: 700,
                        color: '#9a3412',
                        boxSizing: 'border-box'
                      }}
                    />
                    <span style={{ fontSize: '0.7rem', color: '#7c2d12', display: 'block', marginTop: '3px' }}>
                      Not overwritten by supplier Material-In bills
                    </span>
                    {formErrors.selling_rate && (
                      <div style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#dc2626', fontSize: '0.75rem', marginTop: '4px' }}>
                        <AlertCircle size={12} />
                        <span>{formErrors.selling_rate}</span>
                      </div>
                    )}
                  </div>
                  <div style={{
                    backgroundColor: '#ffffff',
                    border: `1px solid ${saleInfo.isLoss ? '#fecaca' : '#fed7aa'}`,
                    borderRadius: '8px',
                    padding: '0.55rem 0.75rem',
                    fontSize: '0.78rem',
                    color: '#334155'
                  }}>
                    <div style={{ fontWeight: 700, color: saleInfo.isLoss ? '#dc2626' : '#9a3412', marginBottom: '2px' }}>
                      {saleInfo.hasCustomSellingRate
                        ? (saleInfo.isLoss ? '⚠ Below Purchase Cost' : 'Margin Preview')
                        : 'Fallback: Purchase Cost'}
                    </div>
                    <div>
                      Cost <strong>₹{saleInfo.costRate.toFixed(2)}</strong> → Sale <strong>₹{saleInfo.saleRate.toFixed(2)}</strong>
                    </div>
                    <div style={{ fontWeight: 800, color: saleInfo.isLoss ? '#dc2626' : (saleInfo.profit > 0 ? '#15803d' : '#64748b'), marginTop: '1px' }}>
                      Profit: {saleInfo.profit >= 0 ? '+' : ''}₹{saleInfo.profit.toFixed(2)}
                      {saleInfo.hasCustomSellingRate && saleInfo.marginPct !== null
                        ? ` (${saleInfo.marginPct >= 0 ? '+' : ''}${saleInfo.marginPct.toFixed(1)}%)`
                        : ''}
                    </div>
                  </div>
                </div>
              );
            })()}

            <div style={{
              backgroundColor: '#eff6ff',
              border: '1px solid #bfdbfe',
              borderRadius: '10px',
              padding: '0.85rem 1rem',
            }}>
              <div style={{ fontSize: '0.8rem', fontWeight: 800, color: '#1e3a8a', marginBottom: '0.5rem' }}>
                TallyPrime Sync Mapping (Optional — Unit automatically syncs with Tally)
              </div>
              <div>
                <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: 600, color: '#1e3a8a', marginBottom: '4px' }}>
                  Tally Stock Item Name (if different from ERP Item Name)
                </label>
                <input
                  type="text"
                  name="tally_item_name"
                  value={formData.tally_item_name}
                  onChange={handleChange}
                  placeholder="Exact name in Tally (e.g. Bosch Gax Pad  6&quot;)"
                  style={{
                    width: '100%',
                    padding: '0.55rem 0.75rem',
                    borderRadius: '8px',
                    border: '1px solid #93c5fd',
                    backgroundColor: '#ffffff',
                    fontSize: '0.85rem',
                    boxSizing: 'border-box',
                  }}
                />
              </div>
            </div>

            <div>
              <CustomFileUpload
                label="Item Image (Optional — Drag & Drop Supported)"
                accept="image/*"
                singleFile={imageFile || imagePreview}
                onChange={(file) => {
                  if (file) {
                    setImageFile(file);
                    setImagePreview(URL.createObjectURL(file));
                  }
                }}
                onRemoveNew={() => {
                  setImageFile(null);
                  setImagePreview(null);
                }}
              />
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, color: '#334155', marginBottom: '6px' }}>
                Remarks / Description
              </label>
              <textarea
                name="remark"
                rows={2}
                value={formData.remark}
                onChange={handleChange}
                placeholder="Add any specific notes or material specifications..."
                style={{
                  width: '100%',
                  padding: '0.65rem 0.85rem',
                  borderRadius: '8px',
                  border: '1px solid #cbd5e1',
                  fontSize: '0.9rem',
                  outline: 'none',
                  resize: 'none',
                  boxSizing: 'border-box'
                }}
              />
            </div>

            {/* Footer Actions */}
            <div className="simm-footer" style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'flex-end',
              gap: '0.75rem',
              marginTop: '0.5rem',
              paddingTop: '1rem',
              borderTop: '1px solid #e2e8f0'
            }}>
              {item && item.id && (
                <button
                  type="button"
                  onClick={handleDeleteItem}
                  disabled={deleting || loading}
                  style={{
                    marginRight: 'auto',
                    padding: '0.65rem 1.1rem',
                    borderRadius: '8px',
                    border: '1px solid #fecaca',
                    backgroundColor: '#fef2f2',
                    color: '#dc2626',
                    fontWeight: 600,
                    fontSize: '0.85rem',
                    cursor: (deleting || loading) ? 'not-allowed' : 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '0.4rem'
                  }}
                >
                  <Trash2 size={16} />
                  {deleting ? 'Deleting...' : 'Delete Item'}
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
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
              <button
                type="submit"
                disabled={loading}
                style={{
                  padding: '0.65rem 1.5rem',
                  borderRadius: '8px',
                  border: 'none',
                  backgroundColor: '#8b5a2b',
                  color: '#ffffff',
                  fontWeight: 600,
                  fontSize: '0.9rem',
                  cursor: loading ? 'not-allowed' : 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '0.5rem',
                  boxShadow: '0 2px 4px rgba(139, 90, 43, 0.2)',
                  opacity: loading ? 0.7 : 1
                }}
              >
                <Save size={16} />
                {loading ? 'Saving Master...' : 'Save Item Master'}
              </button>
            </div>
          </form>
        </div>
      </div>

      {/* Category Creation Modal */}
      <StoreCategoryModal
        isOpen={isCategoryModalOpen}
        onClose={() => setIsCategoryModalOpen(false)}
        onSuccess={handleCategorySuccess}
      />
    </>
  );
}
