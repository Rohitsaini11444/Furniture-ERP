import React, { useState, useEffect } from 'react';
import api from '../api/axios';
import {
  X, Building2, Plus, Edit, Trash2, Search, Check, AlertCircle,
  Phone, MapPin, Receipt, FileText, CheckCircle2, RotateCcw, Percent
} from 'lucide-react';

export default function SupplierManagerModal({ isOpen, onClose, onUpdated }) {
  const [suppliers, setSuppliers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingId, setEditingId] = useState(null);
  
  const [form, setForm] = useState({
    name: '',
    phone: '',
    gstin: '',
    state_name: '',
    cartage_gst_rate: '18.00',
    cartage_ledger_name: 'PUR. CARTAGE GST @ 18% -  3 %',
    tally_ledger_name: '',
    tally_short_code: '',
    address: '',
  });

  const [saving, setSaving] = useState(false);
  const [fieldErrors, setFieldErrors] = useState({});
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState(null);

  const fetchSuppliers = async () => {
    setLoading(true);
    try {
      const res = await api.get('/suppliers/', { params: { nopage: true } });
      setSuppliers(res.data.results || res.data || []);
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isOpen) {
      fetchSuppliers();
      setDeleteTarget(null);
      setDeleteError(null);
    }
  }, [isOpen]);

  const handleInputChange = (field, value) => {
    setForm(prev => ({ ...prev, [field]: value }));
    if (fieldErrors[field] || fieldErrors.general) {
      setFieldErrors(prev => {
        const copy = { ...prev };
        delete copy[field];
        const remainingFieldErrors = Object.keys(copy).filter(k => k !== 'general');
        if (remainingFieldErrors.length === 0) {
          delete copy.general;
        }
        return copy;
      });
    }
  };

  const handleOpenAdd = () => {
    setEditingId(null);
    setForm({
      name: '',
      phone: '',
      gstin: '',
      state_name: '',
      cartage_gst_rate: '18.00',
      cartage_ledger_name: 'PUR. CARTAGE GST @ 18% -  3 %',
      tally_ledger_name: '',
      tally_short_code: '',
      address: '',
    });
    setFieldErrors({});
    setIsFormOpen(true);
  };

  const handleOpenEdit = (sup) => {
    setEditingId(sup.id);
    setForm({
      name: sup.name || '',
      phone: sup.phone || '',
      gstin: sup.gstin || '',
      state_name: sup.state_name || '',
      cartage_gst_rate: sup.cartage_gst_rate !== undefined ? String(sup.cartage_gst_rate) : '18.00',
      cartage_ledger_name: sup.cartage_ledger_name || 'PUR. CARTAGE GST @ 18% -  3 %',
      tally_ledger_name: sup.tally_ledger_name || '',
      tally_short_code: sup.tally_short_code || '',
      address: sup.address || '',
    });
    setFieldErrors({});
    setIsFormOpen(true);
  };

  const handleDelete = (sup) => {
    setDeleteError(null);
    setDeleteTarget(sup);
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await api.delete(`/suppliers/${deleteTarget.id}/`);
      setDeleteTarget(null);
      await fetchSuppliers();
      if (onUpdated) onUpdated();
    } catch (err) {
      console.error(err);
      setDeleteError(err.response?.data?.detail || err.response?.data?.error || 'Failed to delete supplier.');
    } finally {
      setDeleting(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!form.name.trim()) {
      setFieldErrors({ name: 'Supplier Name is required.', general: 'Please correct the highlighted errors below.' });
      return;
    }

    setSaving(true);
    setFieldErrors({});

    try {
      const payload = {
        ...form,
        name: form.name.trim(),
        phone: form.phone.trim(),
        gstin: form.gstin.trim().toUpperCase(),
        state_name: form.state_name.trim(),
        cartage_ledger_name: form.cartage_ledger_name.trim(),
        tally_ledger_name: form.tally_ledger_name.trim() || null,
        tally_short_code: form.tally_short_code.trim().toUpperCase() || null,
        address: form.address.trim(),
      };

      let savedSup = null;
      if (editingId) {
        const res = await api.put(`/suppliers/${editingId}/`, payload);
        savedSup = res.data;
      } else {
        const res = await api.post('/suppliers/', payload);
        savedSup = res.data;
      }
      setIsFormOpen(false);
      fetchSuppliers();
      if (onUpdated) onUpdated(savedSup);
    } catch (err) {
      console.error('Failed to save supplier:', err);
      const data = err.response?.data;
      if (data && typeof data === 'object') {
        const newErrors = {};
        Object.entries(data).forEach(([k, v]) => {
          newErrors[k] = Array.isArray(v) ? v.join(' ') : String(v);
        });
        if (data.detail) {
          newErrors.general = data.detail;
        } else if (data.non_field_errors) {
          newErrors.general = Array.isArray(data.non_field_errors) ? data.non_field_errors.join(' ') : data.non_field_errors;
        } else if (Object.keys(newErrors).length > 0) {
          newErrors.general = 'Please correct the highlighted errors below.';
        } else {
          newErrors.general = 'Failed to save supplier details. Please check your inputs.';
        }
        setFieldErrors(newErrors);
      } else {
        setFieldErrors({ general: 'Failed to save supplier details. Please check your inputs.' });
      }
    } finally {
      setSaving(false);
    }
  };

  if (!isOpen) return null;

  const filteredSuppliers = suppliers.filter(s =>
    (s.name || '').toLowerCase().includes(search.toLowerCase()) ||
    (s.phone || '').toLowerCase().includes(search.toLowerCase()) ||
    (s.gstin || '').toLowerCase().includes(search.toLowerCase()) ||
    (s.state_name || '').toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div
      className="modal-overlay"
      onClick={onClose}
      style={{
        position: 'fixed',
        inset: 0,
        backgroundColor: 'rgba(15, 23, 42, 0.65)',
        backdropFilter: 'blur(5px)',
        zIndex: 1100,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '1.25rem'
      }}
    >
      <div
        className="modal-content modal-content-xl supplier-modal-content"
        onClick={e => e.stopPropagation()}
        style={{
          width: '96vw',
          maxWidth: '1400px',
          maxHeight: '92vh',
          backgroundColor: '#ffffff',
          borderRadius: '16px',
          boxShadow: '0 25px 50px -12px rgba(15, 23, 42, 0.35), 0 0 0 1px rgba(0, 0, 0, 0.05)',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          padding: 0
        }}
      >
        {/* ── Modal Header ── */}
        <div style={{
          padding: '1rem 1.5rem',
          backgroundColor: '#ffffff',
          borderBottom: '1px solid #e2e8f0',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexShrink: 0
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.85rem' }}>
            <div style={{
              width: '38px',
              height: '38px',
              borderRadius: '10px',
              backgroundColor: '#fef3c7',
              border: '1px solid #fde68a',
              color: '#b45309',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
              boxShadow: '0 2px 5px rgba(180, 83, 9, 0.1)'
            }}>
              <Building2 size={20} />
            </div>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
                <h2 style={{ fontSize: '1.15rem', fontWeight: 800, color: '#0f172a', margin: 0, letterSpacing: '-0.01em' }}>
                  Supplier Master Directory
                </h2>
                <span style={{
                  fontSize: '0.72rem',
                  fontWeight: 700,
                  backgroundColor: '#f1f5f9',
                  color: '#475569',
                  padding: '2px 7px',
                  borderRadius: '16px',
                  border: '1px solid #e2e8f0'
                }}>
                  {suppliers.length} Registered
                </span>
              </div>
              <p style={{ fontSize: '0.78rem', color: '#64748b', margin: '2px 0 0 0' }}>
                Create, update, and manage supplier profiles, GSTIN identifiers, and default freight cartage rates.
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            aria-label="Close"
            style={{
              width: '32px',
              height: '32px',
              borderRadius: '8px',
              border: '1px solid #e2e8f0',
              backgroundColor: '#f8fafc',
              color: '#64748b',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              transition: 'all 0.15s ease'
            }}
            onMouseEnter={e => { e.currentTarget.style.backgroundColor = '#f1f5f9'; e.currentTarget.style.color = '#0f172a'; }}
            onMouseLeave={e => { e.currentTarget.style.backgroundColor = '#f8fafc'; e.currentTarget.style.color = '#64748b'; }}
          >
            <X size={16} />
          </button>
        </div>

        {/* ── Modal Body Content ── */}
        <div style={{ padding: '1.25rem 1.5rem', flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column' }}>
          {isFormOpen ? (
            /* ── Add / Edit Supplier Form (Structured Multi-Section Card) ── */
            <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>

              {/* General Top Alert */}
              {fieldErrors.general && (
                <div style={{
                  backgroundColor: '#fef2f2',
                  border: '1px solid #fecaca',
                  color: '#dc2626',
                  padding: '0.75rem 1rem',
                  borderRadius: '10px',
                  fontSize: '0.85rem',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px'
                }}>
                  <AlertCircle size={17} style={{ flexShrink: 0 }} />
                  <span style={{ fontWeight: 600 }}>{fieldErrors.general}</span>
                </div>
              )}

              {/* ── Section 1: Business Identity & Contact ── */}
              <div style={{
                backgroundColor: '#f8fafc',
                border: '1px solid #e2e8f0',
                borderRadius: '14px',
                padding: '1.25rem'
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '1rem' }}>
                  <Building2 size={16} color="#8b5a2b" />
                  <span style={{ fontSize: '0.85rem', fontWeight: 700, color: '#334155', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                    1. Company & Contact Details
                  </span>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '1.25rem' }}>
                  {/* Supplier Name */}
                  <div className="form-group" style={{ margin: 0 }}>
                    <label className="form-label" style={{ fontWeight: 700, fontSize: '0.85rem', color: fieldErrors.name ? '#dc2626' : '#334155', marginBottom: '6px' }}>
                      Supplier Company Name *
                    </label>
                    <input
                      required
                      type="text"
                      className="form-input"
                      placeholder="e.g. Pinkcity Handicrafts & Raw Materials"
                      style={{
                        height: '42px',
                        borderRadius: '8px',
                        borderColor: fieldErrors.name ? '#dc2626' : '#cbd5e1',
                        backgroundColor: fieldErrors.name ? '#fff5f5' : '#ffffff',
                        fontSize: '0.9rem',
                        fontWeight: 600
                      }}
                      value={form.name}
                      onChange={e => handleInputChange('name', e.target.value)}
                    />
                    {fieldErrors.name && (
                      <div style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#dc2626', fontSize: '0.78rem', marginTop: '4px' }}>
                        <AlertCircle size={13} style={{ flexShrink: 0 }} />
                        <span>{fieldErrors.name}</span>
                      </div>
                    )}
                  </div>

                  {/* Phone Number */}
                  <div className="form-group" style={{ margin: 0 }}>
                    <label className="form-label" style={{ fontWeight: 700, fontSize: '0.85rem', color: fieldErrors.phone ? '#dc2626' : '#334155', marginBottom: '6px' }}>
                      Phone / Mobile Number
                    </label>
                    <input
                      type="text"
                      className="form-input"
                      placeholder="e.g. +91 9829012345"
                      style={{
                        height: '42px',
                        borderRadius: '8px',
                        borderColor: fieldErrors.phone ? '#dc2626' : '#cbd5e1',
                        backgroundColor: fieldErrors.phone ? '#fff5f5' : '#ffffff',
                        fontSize: '0.9rem'
                      }}
                      value={form.phone}
                      onChange={e => handleInputChange('phone', e.target.value)}
                    />
                    {fieldErrors.phone && (
                      <div style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#dc2626', fontSize: '0.78rem', marginTop: '4px' }}>
                        <AlertCircle size={13} style={{ flexShrink: 0 }} />
                        <span>{fieldErrors.phone}</span>
                      </div>
                    )}
                  </div>

                  {/* Full Address */}
                  <div className="form-group" style={{ gridColumn: '1 / -1', margin: 0 }}>
                    <label className="form-label" style={{ fontWeight: 700, fontSize: '0.85rem', color: fieldErrors.address ? '#dc2626' : '#334155', marginBottom: '6px' }}>
                      Full Factory / Warehouse Address
                    </label>
                    <textarea
                      rows={2}
                      className="form-input"
                      placeholder="Enter supplier factory, unit or dispatch office address..."
                      style={{
                        borderRadius: '8px',
                        borderColor: fieldErrors.address ? '#dc2626' : '#cbd5e1',
                        backgroundColor: fieldErrors.address ? '#fff5f5' : '#ffffff',
                        fontSize: '0.88rem',
                        padding: '0.65rem 0.85rem'
                      }}
                      value={form.address}
                      onChange={e => handleInputChange('address', e.target.value)}
                    />
                    {fieldErrors.address && (
                      <div style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#dc2626', fontSize: '0.78rem', marginTop: '4px' }}>
                        <AlertCircle size={13} style={{ flexShrink: 0 }} />
                        <span>{fieldErrors.address}</span>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* ── Section 2: Taxation & Freight Cartage Ledger ── */}
              <div style={{
                backgroundColor: '#f8fafc',
                border: '1px solid #e2e8f0',
                borderRadius: '14px',
                padding: '1.25rem'
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '1rem' }}>
                  <Receipt size={16} color="#8b5a2b" />
                  <span style={{ fontSize: '0.85rem', fontWeight: 700, color: '#334155', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                    2. Taxation & Cartage Freight Defaults
                  </span>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '1.25rem' }}>
                  {/* GSTIN / UIN */}
                  <div className="form-group" style={{ margin: 0 }}>
                    <label className="form-label" style={{ fontWeight: 700, fontSize: '0.85rem', color: fieldErrors.gstin ? '#dc2626' : '#334155', marginBottom: '6px' }}>
                      GSTIN / Tax ID
                    </label>
                    <input
                      type="text"
                      className="form-input"
                      placeholder="e.g. 08ABCDE1234F1Z5"
                      style={{
                        height: '42px',
                        borderRadius: '8px',
                        fontFamily: 'monospace',
                        textTransform: 'uppercase',
                        borderColor: fieldErrors.gstin ? '#dc2626' : '#cbd5e1',
                        backgroundColor: fieldErrors.gstin ? '#fff5f5' : '#ffffff',
                        fontSize: '0.88rem'
                      }}
                      value={form.gstin}
                      onChange={e => handleInputChange('gstin', e.target.value.toUpperCase())}
                    />
                    {fieldErrors.gstin && (
                      <div style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#dc2626', fontSize: '0.78rem', marginTop: '4px' }}>
                        <AlertCircle size={13} style={{ flexShrink: 0 }} />
                        <span>{fieldErrors.gstin}</span>
                      </div>
                    )}
                  </div>

                  {/* State Name */}
                  <div className="form-group" style={{ margin: 0 }}>
                    <label className="form-label" style={{ fontWeight: 700, fontSize: '0.85rem', color: fieldErrors.state_name ? '#dc2626' : '#334155', marginBottom: '6px' }}>
                      State Name
                    </label>
                    <input
                      type="text"
                      className="form-input"
                      placeholder="e.g. Rajasthan"
                      style={{
                        height: '42px',
                        borderRadius: '8px',
                        borderColor: fieldErrors.state_name ? '#dc2626' : '#cbd5e1',
                        backgroundColor: fieldErrors.state_name ? '#fff5f5' : '#ffffff',
                        fontSize: '0.9rem'
                      }}
                      value={form.state_name}
                      onChange={e => handleInputChange('state_name', e.target.value)}
                    />
                    {fieldErrors.state_name && (
                      <div style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#dc2626', fontSize: '0.78rem', marginTop: '4px' }}>
                        <AlertCircle size={13} style={{ flexShrink: 0 }} />
                        <span>{fieldErrors.state_name}</span>
                      </div>
                    )}
                  </div>

                  {/* Cartage GST Rate */}
                  <div className="form-group" style={{ margin: 0 }}>
                    <label className="form-label" style={{ fontWeight: 700, fontSize: '0.85rem', color: fieldErrors.cartage_gst_rate ? '#dc2626' : '#334155', marginBottom: '6px' }}>
                      Cartage GST Rate (%)
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      max="100"
                      className="form-input"
                      placeholder="18.00"
                      style={{
                        height: '42px',
                        borderRadius: '8px',
                        borderColor: fieldErrors.cartage_gst_rate ? '#dc2626' : '#cbd5e1',
                        backgroundColor: fieldErrors.cartage_gst_rate ? '#fff5f5' : '#ffffff',
                        fontSize: '0.9rem'
                      }}
                      value={form.cartage_gst_rate}
                      onChange={e => handleInputChange('cartage_gst_rate', e.target.value)}
                    />
                    {fieldErrors.cartage_gst_rate && (
                      <div style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#dc2626', fontSize: '0.78rem', marginTop: '4px' }}>
                        <AlertCircle size={13} style={{ flexShrink: 0 }} />
                        <span>{fieldErrors.cartage_gst_rate}</span>
                      </div>
                    )}
                  </div>

                  {/* Cartage Ledger Name */}
                  <div className="form-group" style={{ margin: 0 }}>
                    <label className="form-label" style={{ fontWeight: 700, fontSize: '0.85rem', color: fieldErrors.cartage_ledger_name ? '#dc2626' : '#334155', marginBottom: '6px' }}>
                      Cartage Ledger Name
                    </label>
                    <input
                      type="text"
                      className="form-input"
                      placeholder="PUR. CARTAGE GST @ 18% -  3 %"
                      style={{
                        height: '42px',
                        borderRadius: '8px',
                        borderColor: fieldErrors.cartage_ledger_name ? '#dc2626' : '#cbd5e1',
                        backgroundColor: fieldErrors.cartage_ledger_name ? '#fff5f5' : '#ffffff',
                        fontSize: '0.88rem'
                      }}
                      value={form.cartage_ledger_name}
                      onChange={e => handleInputChange('cartage_ledger_name', e.target.value)}
                    />
                    {fieldErrors.cartage_ledger_name && (
                      <div style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#dc2626', fontSize: '0.78rem', marginTop: '4px' }}>
                        <AlertCircle size={13} style={{ flexShrink: 0 }} />
                        <span>{fieldErrors.cartage_ledger_name}</span>
                      </div>
                    )}
                  </div>

                  {/* Tally Short Code (Prefix) */}
                  <div className="form-group" style={{ margin: 0 }}>
                    <label className="form-label" style={{ fontWeight: 700, fontSize: '0.85rem', color: fieldErrors.tally_short_code ? '#dc2626' : '#1e3a8a', marginBottom: '6px' }}>
                      Tally Short Code (Prefix)
                    </label>
                    <input
                      type="text"
                      className="form-input"
                      placeholder="e.g. VP, MS, APM (VP-001)"
                      style={{
                        height: '42px',
                        borderRadius: '8px',
                        textTransform: 'uppercase',
                        fontWeight: 700,
                        borderColor: fieldErrors.tally_short_code ? '#dc2626' : '#93c5fd',
                        backgroundColor: fieldErrors.tally_short_code ? '#fff5f5' : '#eff6ff',
                        fontSize: '0.88rem'
                      }}
                      value={form.tally_short_code}
                      onChange={e => handleInputChange('tally_short_code', e.target.value.toUpperCase())}
                    />
                    {fieldErrors.tally_short_code && (
                      <div style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#dc2626', fontSize: '0.78rem', marginTop: '4px' }}>
                        <AlertCircle size={13} style={{ flexShrink: 0 }} />
                        <span>{fieldErrors.tally_short_code}</span>
                      </div>
                    )}
                  </div>

                  {/* Tally Ledger Name */}
                  <div className="form-group" style={{ margin: 0 }}>
                    <label className="form-label" style={{ fontWeight: 700, fontSize: '0.85rem', color: '#1e3a8a', marginBottom: '6px' }}>
                      Tally Ledger Name (Exact)
                    </label>
                    <input
                      type="text"
                      className="form-input"
                      placeholder="Defaults to Supplier Name if blank"
                      style={{
                        height: '42px',
                        borderRadius: '8px',
                        borderColor: '#93c5fd',
                        backgroundColor: '#eff6ff',
                        fontSize: '0.88rem'
                      }}
                      value={form.tally_ledger_name}
                      onChange={e => handleInputChange('tally_ledger_name', e.target.value)}
                    />
                  </div>
                </div>
              </div>

              {/* Form Action Buttons */}
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem', marginTop: '0.5rem' }}>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => setIsFormOpen(false)}
                  style={{ padding: '0.5rem 1.15rem', borderRadius: '8px', fontSize: '0.85rem' }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn-primary"
                  disabled={saving}
                  style={{
                    backgroundColor: '#8b5a2b',
                    borderColor: '#8b5a2b',
                    padding: '0.5rem 1.35rem',
                    borderRadius: '8px',
                    fontWeight: 700,
                    fontSize: '0.85rem',
                    boxShadow: '0 2px 6px rgba(139, 90, 43, 0.25)'
                  }}
                >
                  {saving ? 'Saving...' : (editingId ? 'Update Supplier Profile' : 'Save New Supplier')}
                </button>
              </div>
            </form>
          ) : (
            /* ── Supplier Directory List & Table (Enhanced Structured View) ── */
            <div style={{ display: 'flex', flexDirection: 'column', flex: 1, gap: '1rem' }}>
              {/* Search & Action Bar */}
              <div style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: '0.75rem'
              }}>
                <div style={{ position: 'relative', flex: '1 1 280px', maxWidth: '460px' }}>
                  <Search size={15} color="#94a3b8" style={{ position: 'absolute', left: '11px', top: '50%', transform: 'translateY(-50%)' }} />
                  <input
                    type="text"
                    className="form-input"
                    placeholder="Search by supplier name, phone, GSTIN, state..."
                    value={search}
                    onChange={e => setSearch(e.target.value)}
                    style={{
                      height: '38px',
                      paddingLeft: '34px',
                      paddingRight: search ? '32px' : '12px',
                      fontSize: '0.84rem',
                      borderRadius: '8px',
                      backgroundColor: '#f8fafc',
                      border: '1px solid #cbd5e1'
                    }}
                  />
                  {search && (
                    <button
                      type="button"
                      onClick={() => setSearch('')}
                      style={{
                        position: 'absolute',
                        right: '8px',
                        top: '50%',
                        transform: 'translateY(-50%)',
                        background: 'none',
                        border: 'none',
                        color: '#94a3b8',
                        cursor: 'pointer',
                        padding: '2px'
                      }}
                    >
                      <X size={13} />
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  className="btn-primary"
                  onClick={handleOpenAdd}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '0.45rem',
                    height: '38px',
                    padding: '0 1rem',
                    fontSize: '0.84rem',
                    fontWeight: 700,
                    backgroundColor: '#8b5a2b',
                    borderColor: '#8b5a2b',
                    color: '#ffffff',
                    borderRadius: '8px',
                    boxShadow: '0 2px 6px rgba(139, 90, 43, 0.25)',
                    cursor: 'pointer'
                  }}
                >
                  <Plus size={16} /> Add New Supplier
                </button>
              </div>

              {/* Table Container with Explicit Widths and Clean Structure */}
              <div style={{
                flex: 1,
                border: '1px solid #e2e8f0',
                borderRadius: '12px',
                overflow: 'auto',
                backgroundColor: '#ffffff',
                boxShadow: '0 1px 3px rgba(0,0,0,0.04)',
                minHeight: '280px',
                maxHeight: 'calc(90vh - 200px)'
              }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
                  <thead>
                    <tr style={{
                      backgroundColor: '#f8fafc',
                      borderBottom: '1px solid #e2e8f0',
                      position: 'sticky',
                      top: 0,
                      zIndex: 10
                    }}>
                      <th style={{ padding: '10px 14px', fontSize: '0.74rem', fontWeight: 700, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.04em', minWidth: '160px' }}>
                        Supplier Name
                      </th>
                      <th style={{ padding: '10px 12px', fontSize: '0.74rem', fontWeight: 700, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.04em', minWidth: '105px' }}>
                        Phone
                      </th>
                      <th style={{ padding: '10px 12px', fontSize: '0.74rem', fontWeight: 700, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.04em', minWidth: '130px' }}>
                        GSTIN / UIN
                      </th>
                      <th style={{ padding: '10px 12px', fontSize: '0.74rem', fontWeight: 700, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.04em', minWidth: '90px' }}>
                        State
                      </th>
                      <th style={{ padding: '10px 12px', fontSize: '0.74rem', fontWeight: 700, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.04em', minWidth: '140px' }}>
                        Cartage Rate & Ledger
                      </th>
                      <th style={{ padding: '10px 12px', fontSize: '0.74rem', fontWeight: 700, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.04em', minWidth: '130px' }}>
                        Address
                      </th>
                      <th style={{ padding: '10px 8px', fontSize: '0.74rem', fontWeight: 700, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.04em', textAlign: 'center', minWidth: '76px' }}>
                        Actions
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {loading ? (
                      <tr>
                        <td colSpan={7} style={{ textAlign: 'center', padding: '3rem 1.5rem', color: '#64748b' }}>
                          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.5rem' }}>
                            <div className="spinner" style={{ width: '28px', height: '28px' }} />
                            <span style={{ fontSize: '0.88rem' }}>Loading suppliers directory...</span>
                          </div>
                        </td>
                      </tr>
                    ) : filteredSuppliers.length === 0 ? (
                      <tr>
                        <td colSpan={7} style={{ textAlign: 'center', padding: '3.5rem 1.5rem', color: '#64748b' }}>
                          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.75rem' }}>
                            <div style={{ width: '48px', height: '48px', borderRadius: '50%', backgroundColor: '#f1f5f9', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                              <Building2 size={24} color="#94a3b8" />
                            </div>
                            <span style={{ fontWeight: 700, color: '#1e293b' }}>
                              {search ? `No suppliers match "${search}"` : 'No registered suppliers yet'}
                            </span>
                            <span style={{ fontSize: '0.82rem', color: '#94a3b8', maxWidth: '300px' }}>
                              {search ? 'Try clearing your search or checking for typos.' : 'Click below to register your first supplier profile.'}
                            </span>
                            {search ? (
                              <button
                                type="button"
                                onClick={() => setSearch('')}
                                style={{
                                  marginTop: '0.25rem',
                                  padding: '4px 12px',
                                  borderRadius: '6px',
                                  border: '1px solid #cbd5e1',
                                  backgroundColor: '#ffffff',
                                  color: '#475569',
                                  fontSize: '0.8rem',
                                  cursor: 'pointer'
                                }}
                              >
                                Clear Search
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={handleOpenAdd}
                                className="btn-primary"
                                style={{
                                  marginTop: '0.25rem',
                                  padding: '6px 14px',
                                  fontSize: '0.82rem',
                                  backgroundColor: '#8b5a2b'
                                }}
                              >
                                + Add First Supplier
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ) : (
                      filteredSuppliers.map((sup, idx) => (
                        <tr
                          key={sup.id}
                          style={{
                            borderBottom: idx < filteredSuppliers.length - 1 ? '1px solid #f1f5f9' : 'none',
                            transition: 'background-color 0.15s ease'
                          }}
                          onMouseEnter={e => e.currentTarget.style.backgroundColor = '#faf8f5'}
                          onMouseLeave={e => e.currentTarget.style.backgroundColor = 'transparent'}
                        >
                          {/* Supplier Name */}
                          <td style={{ padding: '8px 14px', verticalAlign: 'middle' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.55rem' }}>
                              <div style={{
                                width: '28px',
                                height: '28px',
                                borderRadius: '6px',
                                backgroundColor: '#fef3c7',
                                color: '#b45309',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                fontSize: '0.75rem',
                                fontWeight: 800,
                                flexShrink: 0
                              }}>
                                {(sup.name?.[0] || 'S').toUpperCase()}
                              </div>
                              <span style={{ fontWeight: 700, color: '#0f172a', fontSize: '0.84rem' }}>
                                {sup.name}
                              </span>
                              {sup.tally_short_code && (
                                <span style={{ fontSize: '0.68rem', fontWeight: 800, color: '#1e40af', backgroundColor: '#dbeafe', padding: '1px 6px', borderRadius: '5px' }}>
                                  {sup.tally_short_code}
                                </span>
                              )}
                            </div>
                          </td>

                          {/* Phone */}
                          <td style={{ padding: '8px 12px', verticalAlign: 'middle', fontSize: '0.80rem', color: sup.phone ? '#1e293b' : '#94a3b8', whiteSpace: 'nowrap' }}>
                            {sup.phone ? (
                              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                <Phone size={12} color="#64748b" />
                                {sup.phone}
                              </span>
                            ) : '—'}
                          </td>

                          {/* GSTIN / UIN */}
                          <td style={{ padding: '8px 12px', verticalAlign: 'middle', whiteSpace: 'nowrap' }}>
                            {sup.gstin ? (
                              <span style={{
                                fontFamily: 'monospace',
                                fontSize: '0.74rem',
                                fontWeight: 700,
                                backgroundColor: '#f8fafc',
                                border: '1px solid #e2e8f0',
                                padding: '2px 6px',
                                borderRadius: '5px',
                                color: '#0f172a',
                                letterSpacing: '0.03em'
                              }}>
                                {sup.gstin}
                              </span>
                            ) : (
                              <span style={{ color: '#94a3b8' }}>—</span>
                            )}
                          </td>

                          {/* State */}
                          <td style={{ padding: '8px 12px', verticalAlign: 'middle', fontSize: '0.80rem', color: sup.state_name ? '#334155' : '#94a3b8', fontWeight: 600, whiteSpace: 'nowrap' }}>
                            {sup.state_name || '—'}
                          </td>

                          {/* Cartage Rate & Ledger */}
                          <td style={{ padding: '8px 12px', verticalAlign: 'middle' }}>
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                              <span style={{
                                display: 'inline-block',
                                width: 'fit-content',
                                fontWeight: 800,
                                color: '#b45309',
                                backgroundColor: '#fef3c7',
                                padding: '1px 6px',
                                borderRadius: '5px',
                                fontSize: '0.72rem'
                              }}>
                                {sup.cartage_gst_rate !== undefined ? `${sup.cartage_gst_rate}%` : '18.00%'}
                              </span>
                              <span style={{ fontSize: '0.68rem', color: '#64748b', maxWidth: '160px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={sup.cartage_ledger_name}>
                                {sup.cartage_ledger_name || 'PUR. CARTAGE GST @ 18%'}
                              </span>
                            </div>
                          </td>

                          {/* Address */}
                          <td style={{ padding: '8px 12px', verticalAlign: 'middle', fontSize: '0.78rem', color: '#64748b' }}>
                            <span style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '180px' }} title={sup.address}>
                              {sup.address || '—'}
                            </span>
                          </td>

                          {/* Actions */}
                          <td style={{ padding: '8px 8px', verticalAlign: 'middle', textAlign: 'center' }}>
                            <div style={{ display: 'flex', justifyContent: 'center', gap: '0.35rem' }}>
                              <button
                                onClick={() => handleOpenEdit(sup)}
                                title="Edit Supplier Profile"
                                style={{
                                  backgroundColor: '#eff6ff',
                                  border: '1px solid #bfdbfe',
                                  color: '#1d4ed8',
                                  width: '28px',
                                  height: '28px',
                                  borderRadius: '6px',
                                  cursor: 'pointer',
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                  transition: 'all 0.15s ease'
                                }}
                                onMouseEnter={e => { e.currentTarget.style.backgroundColor = '#dbeafe'; }}
                                onMouseLeave={e => { e.currentTarget.style.backgroundColor = '#eff6ff'; }}
                              >
                                <Edit size={13} />
                              </button>
                              <button
                                onClick={() => handleDelete(sup)}
                                title="Delete Supplier"
                                style={{
                                  backgroundColor: '#fef2f2',
                                  border: '1px solid #fecaca',
                                  color: '#dc2626',
                                  width: '28px',
                                  height: '28px',
                                  borderRadius: '6px',
                                  cursor: 'pointer',
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                  transition: 'all 0.15s ease'
                                }}
                                onMouseEnter={e => { e.currentTarget.style.backgroundColor = '#fee2e2'; }}
                                onMouseLeave={e => { e.currentTarget.style.backgroundColor = '#fef2f2'; }}
                              >
                                <Trash2 size={13} />
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Delete Confirmation Modal */}
      {deleteTarget && (
        <div
          className="modal-overlay"
          onClick={() => !deleting && setDeleteTarget(null)}
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(15, 23, 42, 0.55)',
            backdropFilter: 'blur(2px)',
            zIndex: 1200,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '1rem'
          }}
        >
          <div
            className="modal-content"
            onClick={e => e.stopPropagation()}
            style={{
              width: '100%',
              maxWidth: '430px',
              backgroundColor: '#ffffff',
              borderRadius: '16px',
              padding: '1.5rem',
              textAlign: 'center',
              boxShadow: '0 25px 50px -12px rgba(15, 23, 42, 0.35)'
            }}
          >
            <div style={{
              width: '50px',
              height: '50px',
              borderRadius: '50%',
              backgroundColor: '#fef2f2',
              color: '#dc2626',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              margin: '0 auto 1rem auto'
            }}>
              <Trash2 size={24} />
            </div>
            <h3 style={{ margin: '0 0 0.5rem 0', fontSize: '1.15rem', fontWeight: 800, color: '#0f172a' }}>
              Delete Supplier?
            </h3>
            <p style={{ margin: '0 0 0.75rem 0', fontSize: '0.88rem', color: '#475569', lineHeight: 1.5 }}>
              Are you sure you want to delete supplier <strong style={{ color: '#0f172a' }}>{deleteTarget.name}</strong>?
            </p>
            {deleteError && (
              <div style={{
                margin: '0 0 0.85rem 0',
                padding: '0.65rem 0.85rem',
                borderRadius: '8px',
                backgroundColor: '#fef2f2',
                border: '1px solid #fecaca',
                fontSize: '0.8rem',
                color: '#dc2626',
                textAlign: 'left',
                display: 'flex',
                gap: '0.5rem',
                alignItems: 'center'
              }}>
                <AlertCircle size={16} style={{ flexShrink: 0 }} />
                <span>{deleteError}</span>
              </div>
            )}
            <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'center', marginTop: '1rem' }}>
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                disabled={deleting}
                style={{
                  padding: '0.55rem 1.1rem',
                  borderRadius: '8px',
                  border: '1px solid #cbd5e1',
                  backgroundColor: '#ffffff',
                  color: '#475569',
                  fontWeight: 700,
                  fontSize: '0.85rem',
                  cursor: deleting ? 'not-allowed' : 'pointer'
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                disabled={deleting}
                style={{
                  padding: '0.55rem 1.25rem',
                  borderRadius: '8px',
                  border: 'none',
                  backgroundColor: '#dc2626',
                  color: '#ffffff',
                  fontWeight: 700,
                  fontSize: '0.85rem',
                  cursor: deleting ? 'not-allowed' : 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px'
                }}
              >
                <Trash2 size={14} />
                {deleting ? 'Deleting...' : 'Yes, Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

