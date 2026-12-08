import React, { useState, useRef, useEffect } from 'react';
import { Truck, ArrowLeft, CheckCircle2, AlertTriangle, Package, Camera, X } from 'lucide-react';
import api from '../api/axios';
import {
  fmtQty,
  isWholeNumberUnit,
  isWholeNumberValue,
  blockDecimalKeyDown,
  extractApiErrorMessage
} from '../utils/formatters';

export default function RecordInstallmentModal({ po, onClose, onSaved }) {
  const items = po?.items || [];
  const errorBannerRef = useRef(null);

  const [invoiceNo, setInvoiceNo] = useState('');
  const [invoiceDate, setInvoiceDate] = useState(new Date().toISOString().split('T')[0]);
  const [vehicleNo, setVehicleNo] = useState('');
  const [driverContact, setDriverContact] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});
  const [rowErrors, setRowErrors] = useState({});

  // Track passed_qty, rejected_qty, remark, defect_file for each line item by item id
  const [itemQuantities, setItemQuantities] = useState(() => {
    const init = {};
    items.forEach(it => {
      init[it.id] = { passed: '', rejected: '', remark: '', defect_file: null };
    });
    return init;
  });

  useEffect(() => {
    if (errorMsg && errorBannerRef.current) {
      errorBannerRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [errorMsg]);

  const handleQtyChange = (itemId, field, val, itemUnit = 'pcs') => {
    setItemQuantities(prev => ({
      ...prev,
      [itemId]: {
        ...prev[itemId],
        [field]: val
      }
    }));

    if (field === 'passed' || field === 'rejected') {
      const wholeOnly = isWholeNumberUnit(itemUnit);
      const trimmed = String(val ?? '').trim();
      setRowErrors(prev => {
        const current = { ...(prev[itemId] || {}) };
        if (wholeOnly && trimmed !== '' && !isWholeNumberValue(trimmed)) {
          const num = Number(trimmed);
          const hint = Number.isFinite(num)
            ? `Whole number only (e.g. ${Math.floor(num)} or ${Math.ceil(num)})`
            : 'Whole number required (no decimals)';
          current[field] = hint;
        } else {
          delete current[field];
        }
        const next = { ...prev };
        if (Object.keys(current).length > 0) {
          next[itemId] = current;
        } else {
          delete next[itemId];
        }
        return next;
      });
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setErrorMsg('');
    const nextFieldErrors = {};
    const nextRowErrors = {};
    const summaryMessages = [];

    if (!invoiceNo.trim()) {
      nextFieldErrors.supplier_invoice_no = 'Supplier Invoice / Delivery Challan No. is required.';
      summaryMessages.push('Please enter Supplier Invoice / Delivery Challan Number.');
    }
    if (!invoiceDate) {
      nextFieldErrors.supplier_invoice_date = 'Invoice / Gate Receipt Date is required.';
      summaryMessages.push('Please select Invoice / Gate Receipt Date.');
    }

    // Build payload array for items with > 0 quantity
    const payloadItems = [];
    let totalBatchPcs = 0;

    for (const it of items) {
      const qState = itemQuantities[it.id] || {};
      const rawPassed = String(qState.passed ?? '').trim();
      const rawRejected = String(qState.rejected ?? '').trim();
      const passed = rawPassed === '' ? 0 : Number(rawPassed);
      const rejected = rawRejected === '' ? 0 : Number(rawRejected);
      const ordered = parseFloat(it.quantity || 0);
      const prevPassed = parseFloat(it.passed_quantity || 0);
      const remaining = Math.max(0, ordered - prevPassed);
      const unitLabel = it.unit || 'pcs';
      const wholeOnly = isWholeNumberUnit(unitLabel);
      const rErr = {};

      if (rawPassed !== '' && (!Number.isFinite(passed) || passed < 0)) {
        rErr.passed = 'Must be a valid non-negative number.';
        summaryMessages.push(`Passed quantity is invalid for ${it.description}.`);
      } else if (wholeOnly && rawPassed !== '' && !isWholeNumberValue(rawPassed)) {
        const floorVal = Math.floor(passed);
        const msg = `Cannot enter decimal (${rawPassed}) for ${unitLabel}. Enter whole number (e.g. ${floorVal} or ${floorVal + 1}).`;
        rErr.passed = msg;
        summaryMessages.push(`${it.description}: Passed Qty ${msg}`);
      }

      if (rawRejected !== '' && (!Number.isFinite(rejected) || rejected < 0)) {
        rErr.rejected = 'Must be a valid non-negative number.';
        summaryMessages.push(`Rejected quantity is invalid for ${it.description}.`);
      } else if (wholeOnly && rawRejected !== '' && !isWholeNumberValue(rawRejected)) {
        const floorVal = Math.floor(rejected);
        const msg = `Cannot enter decimal (${rawRejected}) for ${unitLabel}. Enter whole number (e.g. ${floorVal} or ${floorVal + 1}).`;
        rErr.rejected = msg;
        summaryMessages.push(`${it.description}: Rejected Qty ${msg}`);
      }

      if (!rErr.passed && !rErr.rejected && (passed + rejected > remaining + 0.0001)) {
        const remDisplay = fmtQty(remaining, unitLabel);
        const msg = `Total (${fmtQty(passed + rejected, unitLabel)}) exceeds outstanding balance (${remDisplay} ${unitLabel}).`;
        rErr.passed = msg;
        summaryMessages.push(`${it.description}: ${msg}`);
      }

      if (Object.keys(rErr).length > 0) {
        nextRowErrors[it.id] = rErr;
      } else if (passed > 0 || rejected > 0) {
        payloadItems.push({
          po_item: it.id,
          passed_qty: passed,
          rejected_qty: rejected,
          remark: qState.remark || ''
        });
        totalBatchPcs += (passed + rejected);
      }
    }

    if (Object.keys(nextFieldErrors).length > 0 || Object.keys(nextRowErrors).length > 0) {
      setFieldErrors(nextFieldErrors);
      setRowErrors(nextRowErrors);
      setErrorMsg(summaryMessages.join('\n'));
      return;
    }

    if (payloadItems.length === 0 || totalBatchPcs <= 0) {
      setFieldErrors({});
      setRowErrors({});
      setErrorMsg('Please enter passed or rejected quantities for at least one item.');
      return;
    }

    setFieldErrors({});
    setRowErrors({});
    setSaving(true);

    try {
      const formData = new FormData();
      formData.append('supplier_invoice_no', invoiceNo.trim());
      formData.append('supplier_invoice_date', invoiceDate);
      formData.append('vehicle_no', vehicleNo.trim());
      formData.append('driver_contact', driverContact.trim());
      formData.append('receipt_date', invoiceDate);
      formData.append('notes', notes.trim());
      formData.append('items', JSON.stringify(payloadItems));

      payloadItems.forEach((pItem, idx) => {
        const qState = itemQuantities[pItem.po_item];
        if (qState && qState.defect_file) {
          formData.append(`defect_image_${pItem.po_item}`, qState.defect_file);
          formData.append(`defect_image_${idx}`, qState.defect_file);
        }
      });

      const res = await api.post(`/supplier-pos/${po.id}/receive-installment/`, formData, {
        headers: { 'Content-Type': 'multipart/form-data' }
      });

      onSaved(res.data);
    } catch (err) {
      console.error('Receive installment error:', err);
      const data = err.response?.data;
      if (data && typeof data === 'object') {
        const apiFieldErrs = {};
        ['supplier_invoice_no', 'supplier_invoice_date', 'vehicle_no', 'driver_contact', 'receipt_date'].forEach(k => {
          if (data[k]) {
            apiFieldErrs[k] = Array.isArray(data[k]) ? data[k].join(' ') : String(data[k]);
          }
        });
        if (Object.keys(apiFieldErrs).length > 0) {
          setFieldErrors(apiFieldErrs);
        }

        if (Array.isArray(data.item_errors) && data.item_errors.length > 0) {
          const apiRowErrs = {};
          data.item_errors.forEach(itemErr => {
            if (itemErr?.po_item) {
              apiRowErrs[itemErr.po_item] = {
                ...(itemErr.passed_qty ? { passed: itemErr.passed_qty } : {}),
                ...(itemErr.rejected_qty ? { rejected: itemErr.rejected_qty } : {}),
                ...(!itemErr.passed_qty && !itemErr.rejected_qty && itemErr.message ? { passed: itemErr.message } : {})
              };
            }
          });
          setRowErrors(apiRowErrs);
        }
      }
      setErrorMsg(extractApiErrorMessage(err, 'Failed to save delivery installment.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="new-page-form" style={{ padding: '0.5rem 0 2rem' }}>
      
      {/* Top Back Navigation Link */}
      <button 
        type="button"
        onClick={onClose}
        style={{ 
          display: 'inline-flex', 
          alignItems: 'center', 
          gap: '0.5rem', 
          background: 'none', 
          border: 'none', 
          color: '#059669', 
          fontWeight: 700, 
          cursor: 'pointer', 
          marginBottom: '1.25rem', 
          padding: 0, 
          fontSize: '0.95rem' 
        }}
      >
        <ArrowLeft size={18} strokeWidth={2.5} />
        <span>Back to Gate Entry (PO #{po?.po_number})</span>
      </button>

      {/* Main Page Header Card */}
      <div style={{
        backgroundColor: '#ffffff',
        borderRadius: '20px',
        border: '1px solid #e2e8f0',
        padding: '1.5rem 1.75rem',
        marginBottom: '1.5rem',
        boxShadow: '0 4px 20px -2px rgba(0, 0, 0, 0.03)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        flexWrap: 'wrap',
        gap: '1rem'
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '1.1rem' }}>
          <div style={{
            width: '56px',
            height: '56px',
            borderRadius: '16px',
            backgroundColor: '#d1fae5',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: '#059669',
            flexShrink: 0
          }}>
            <Truck size={28} strokeWidth={2.2} />
          </div>
          <div>
            <h1 style={{ margin: '0 0 0.35rem 0', fontSize: '1.5rem', fontWeight: 800, color: '#1e293b', letterSpacing: '-0.02em' }}>
              Record Delivery Installment / Inward Shipment
            </h1>
            <div style={{ fontSize: '0.88rem', color: '#64748b' }}>
              PO Number: <strong style={{ color: '#059669' }}>{po?.po_number}</strong> • Supplier: <strong style={{ color: '#1e293b' }}>{po?.supplier_detail?.name || 'Supplier'}</strong>
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
          <span style={{ backgroundColor: '#ecfdf5', color: '#047857', border: '1px solid #a7f3d0', padding: '6px 14px', borderRadius: '999px', fontWeight: 800, fontSize: '0.85rem' }}>
            Total Items: {items.length}
          </span>
        </div>
      </div>

      {/* Form Container */}
      <form onSubmit={handleSubmit} noValidate>
        
        {errorMsg && (
          <div
            ref={errorBannerRef}
            role="alert"
            style={{
              backgroundColor: '#fef2f2',
              border: '1.5px solid #fca5a5',
              borderRadius: '12px',
              padding: '1rem 1.25rem',
              marginBottom: '1.5rem',
              color: '#991b1b',
              fontSize: '0.9rem',
              fontWeight: 700,
              display: 'flex',
              alignItems: 'flex-start',
              justifyContent: 'space-between',
              gap: '0.75rem',
              whiteSpace: 'pre-line'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.65rem' }}>
              <AlertTriangle size={20} color="#dc2626" style={{ flexShrink: 0, marginTop: '2px' }} />
              <div>
                <div style={{ fontSize: '0.95rem', fontWeight: 800, marginBottom: '2px' }}>Validation / API Error:</div>
                <div style={{ fontWeight: 600, lineHeight: 1.45 }}>{errorMsg}</div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setErrorMsg('')}
              aria-label="Dismiss error"
              style={{ background: 'none', border: 'none', color: '#991b1b', cursor: 'pointer', padding: '2px' }}
            >
              <X size={18} />
            </button>
          </div>
        )}

        {/* Section 1: Shipment & Invoice Header Card */}
        <div style={{
          backgroundColor: '#ffffff',
          borderRadius: '20px',
          border: '1px solid #e2e8f0',
          padding: '1.5rem 1.75rem',
          marginBottom: '1.5rem',
          boxShadow: '0 4px 20px -2px rgba(0, 0, 0, 0.03)'
        }}>
          <h3 style={{ margin: '0 0 1.25rem 0', fontSize: '1rem', fontWeight: 800, color: '#059669', textTransform: 'uppercase', letterSpacing: '0.04em', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <Truck size={18} />
            <span>1. SHIPMENT & INVOICE DETAILS</span>
          </h3>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '1.25rem' }}>
            <div className="form-group">
              <label className="form-label" style={{ fontWeight: 700, fontSize: '0.88rem', color: fieldErrors.supplier_invoice_no ? '#dc2626' : undefined }}>
                Supplier Invoice / Delivery Challan No. *
              </label>
              <input
                required
                type="text"
                placeholder="e.g. INV-2026-101"
                className="form-input"
                style={{
                  padding: '0.65rem 0.85rem',
                  fontSize: '0.92rem',
                  borderColor: fieldErrors.supplier_invoice_no ? '#dc2626' : undefined,
                  backgroundColor: fieldErrors.supplier_invoice_no ? '#fff5f5' : undefined
                }}
                value={invoiceNo}
                onChange={e => {
                  setInvoiceNo(e.target.value);
                  if (fieldErrors.supplier_invoice_no) {
                    setFieldErrors(prev => ({ ...prev, supplier_invoice_no: undefined }));
                  }
                }}
              />
              {fieldErrors.supplier_invoice_no && (
                <div style={{ color: '#dc2626', fontSize: '0.76rem', fontWeight: 600, marginTop: '4px' }}>
                  {fieldErrors.supplier_invoice_no}
                </div>
              )}
            </div>

            <div className="form-group">
              <label className="form-label" style={{ fontWeight: 700, fontSize: '0.88rem', color: fieldErrors.supplier_invoice_date ? '#dc2626' : undefined }}>
                Invoice / Gate Receipt Date *
              </label>
              <input
                required
                type="date"
                className="form-input"
                style={{
                  padding: '0.65rem 0.85rem',
                  fontSize: '0.92rem',
                  borderColor: fieldErrors.supplier_invoice_date ? '#dc2626' : undefined,
                  backgroundColor: fieldErrors.supplier_invoice_date ? '#fff5f5' : undefined
                }}
                value={invoiceDate}
                onChange={e => {
                  setInvoiceDate(e.target.value);
                  if (fieldErrors.supplier_invoice_date) {
                    setFieldErrors(prev => ({ ...prev, supplier_invoice_date: undefined }));
                  }
                }}
              />
              {fieldErrors.supplier_invoice_date && (
                <div style={{ color: '#dc2626', fontSize: '0.76rem', fontWeight: 600, marginTop: '4px' }}>
                  {fieldErrors.supplier_invoice_date}
                </div>
              )}
            </div>

            <div className="form-group">
              <label className="form-label" style={{ fontWeight: 700, fontSize: '0.88rem' }}>
                Truck / Vehicle No. (Optional)
              </label>
              <input
                type="text"
                placeholder="e.g. RJ-14-GB-9900"
                className="form-input"
                style={{ padding: '0.65rem 0.85rem', fontSize: '0.92rem' }}
                value={vehicleNo}
                onChange={e => setVehicleNo(e.target.value)}
              />
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: '1.25rem', marginTop: '1rem' }}>
            <div className="form-group">
              <label className="form-label" style={{ fontWeight: 700, fontSize: '0.88rem' }}>
                Driver Contact No. (Optional)
              </label>
              <input
                type="text"
                placeholder="e.g. 9876543210"
                className="form-input"
                style={{ padding: '0.65rem 0.85rem', fontSize: '0.92rem' }}
                value={driverContact}
                onChange={e => setDriverContact(e.target.value)}
              />
            </div>

            <div className="form-group">
              <label className="form-label" style={{ fontWeight: 700, fontSize: '0.88rem' }}>
                QC Notes / Delivery Remarks (Optional)
              </label>
              <input
                type="text"
                placeholder="e.g. Round 1 partial delivery received at Sitapura Main Yard"
                className="form-input"
                style={{ padding: '0.65rem 0.85rem', fontSize: '0.92rem' }}
                value={notes}
                onChange={e => setNotes(e.target.value)}
              />
            </div>
          </div>
        </div>

        {/* Section 2: Line Items Batch Inspection Table */}
        <div style={{
          backgroundColor: '#ffffff',
          borderRadius: '20px',
          border: '1px solid #e2e8f0',
          padding: '1.5rem 1.75rem',
          marginBottom: '1.5rem',
          boxShadow: '0 4px 20px -2px rgba(0, 0, 0, 0.03)'
        }}>
          <h3 style={{ margin: '0 0 1.25rem 0', fontSize: '1rem', fontWeight: 800, color: '#1e293b', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
            <span style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <Package size={18} color="#059669" />
              <span>2. PO LINE ITEMS (ENTER RECEIVED PCS FOR THIS SHIPMENT)</span>
            </span>
            <span style={{ fontSize: '0.82rem', color: '#64748b', fontWeight: 600 }}>
              Enter whole numbers for pcs/nos/set items
            </span>
          </h3>

          <div className="table-responsive" style={{ borderRadius: '12px', border: '1px solid #e2e8f0', overflow: 'hidden' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.88rem' }}>
              <thead>
                <tr style={{ backgroundColor: '#f8fafc', color: '#475569', textAlign: 'left', borderBottom: '1px solid #e2e8f0' }}>
                  <th style={{ padding: '12px 14px', width: '50px' }}>#</th>
                  <th style={{ padding: '12px 14px' }}>DESCRIPTION OF GOODS</th>
                  <th style={{ padding: '12px 14px', textAlign: 'right' }}>ORDERED</th>
                  <th style={{ padding: '12px 14px', textAlign: 'right' }}>PREV PASSED</th>
                  <th style={{ padding: '12px 14px', textAlign: 'right' }}>OUTSTANDING</th>
                  <th style={{ padding: '12px 14px', textAlign: 'center', width: '175px', backgroundColor: '#ecfdf5', color: '#047857' }}>
                    PASSED (THIS SHIPMENT)
                  </th>
                  <th style={{ padding: '12px 14px', textAlign: 'center', width: '175px', backgroundColor: '#fef2f2', color: '#b91c1c' }}>
                    REJECTED (THIS SHIPMENT)
                  </th>
                </tr>
              </thead>
              <tbody>
                {items.map((it, idx) => {
                  const unitLabel = it.unit || 'pcs';
                  const wholeOnly = isWholeNumberUnit(unitLabel);
                  const stepVal = wholeOnly ? '1' : (['kg', 'kgs'].includes(unitLabel.toLowerCase().trim()) ? '0.001' : '0.01');
                  const ordered = parseFloat(it.quantity || 0);
                  const prevPassed = parseFloat(it.passed_quantity || 0);
                  const remaining = Math.max(0, ordered - prevPassed);
                  const isCompleted = remaining <= 0;
                  const qState = itemQuantities[it.id] || { passed: '', rejected: '', remark: '', defect_file: null };
                  const isRejected = parseFloat(qState.rejected || 0) > 0;
                  const rErr = rowErrors[it.id] || {};

                  return (
                    <React.Fragment key={it.id || idx}>
                      <tr 
                        style={{ 
                          borderBottom: isRejected ? 'none' : '1px solid #f1f5f9', 
                          backgroundColor: isCompleted ? '#f8fafc' : '#ffffff',
                          opacity: isCompleted ? 0.6 : 1
                        }}
                      >
                        <td style={{ padding: '14px', fontWeight: 700 }}>{idx + 1}</td>
                        <td style={{ padding: '14px' }}>
                          <div style={{ fontWeight: 800, color: '#1e293b', fontSize: '0.95rem' }}>{it.description}</div>
                          {it.unit && <div style={{ fontSize: '0.78rem', color: '#64748b', marginTop: '2px' }}>Unit: {it.unit}</div>}
                        </td>
                        <td style={{ padding: '14px', textAlign: 'right', fontWeight: 700 }}>
                          {fmtQty(ordered, unitLabel)} {unitLabel}
                        </td>
                        <td style={{ padding: '14px', textAlign: 'right', color: '#16a34a', fontWeight: 700 }}>
                          {fmtQty(prevPassed, unitLabel)} {unitLabel}
                        </td>
                        <td style={{ padding: '14px', textAlign: 'right', fontWeight: 800, color: remaining > 0 ? '#ea580c' : '#16a34a' }}>
                          {fmtQty(remaining, unitLabel)} {unitLabel}
                        </td>

                        {/* Passed Input */}
                        <td style={{ padding: '10px 14px', textAlign: 'center', backgroundColor: rErr.passed ? '#fef2f2' : '#f0fdf4', verticalAlign: 'top' }}>
                          <input
                            type="number"
                            min="0"
                            step={stepVal}
                            max={remaining}
                            disabled={isCompleted}
                            placeholder="0"
                            style={{
                              width: '100%',
                              padding: '8px 10px',
                              borderRadius: '8px',
                              border: `2px solid ${rErr.passed ? '#dc2626' : '#86efac'}`,
                              textAlign: 'center',
                              fontWeight: 800,
                              color: rErr.passed ? '#dc2626' : '#15803d',
                              fontSize: '0.95rem',
                              backgroundColor: '#ffffff'
                            }}
                            value={qState.passed}
                            onKeyDown={e => blockDecimalKeyDown(e, unitLabel)}
                            onChange={e => handleQtyChange(it.id, 'passed', e.target.value, unitLabel)}
                          />
                          {rErr.passed && (
                            <div style={{ color: '#dc2626', fontSize: '0.72rem', fontWeight: 700, marginTop: '4px', lineHeight: 1.25 }}>
                              {rErr.passed}
                            </div>
                          )}
                        </td>

                        {/* Rejected Input */}
                        <td style={{ padding: '10px 14px', textAlign: 'center', backgroundColor: '#fef2f2', verticalAlign: 'top' }}>
                          <input
                            type="number"
                            min="0"
                            step={stepVal}
                            max={remaining}
                            disabled={isCompleted}
                            placeholder="0"
                            style={{
                              width: '100%',
                              padding: '8px 10px',
                              borderRadius: '8px',
                              border: `2px solid ${rErr.rejected ? '#dc2626' : '#fca5a5'}`,
                              textAlign: 'center',
                              fontWeight: 800,
                              color: '#b91c1c',
                              fontSize: '0.95rem',
                              backgroundColor: '#ffffff'
                            }}
                            value={qState.rejected}
                            onKeyDown={e => blockDecimalKeyDown(e, unitLabel)}
                            onChange={e => handleQtyChange(it.id, 'rejected', e.target.value, unitLabel)}
                          />
                          {rErr.rejected && (
                            <div style={{ color: '#dc2626', fontSize: '0.72rem', fontWeight: 700, marginTop: '4px', lineHeight: 1.25 }}>
                              {rErr.rejected}
                            </div>
                          )}
                        </td>
                      </tr>

                      {/* Expandable Defect Remark & Photo Upload Section when Rejected > 0 */}
                      {isRejected && (
                        <tr style={{ backgroundColor: '#fef2f2', borderBottom: '1.5px solid #fca5a5' }}>
                          <td colSpan={7} style={{ padding: '0.85rem 1.25rem 1rem 1.25rem' }}>
                            <div style={{ display: 'flex', gap: '1.5rem', alignItems: 'flex-start', flexWrap: 'wrap' }}>
                              <div style={{ flex: 2, minWidth: '240px' }}>
                                <label style={{ fontSize: '0.78rem', fontWeight: 800, color: '#dc2626', marginBottom: '5px', display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                                  <AlertTriangle size={14} />
                                  <span>DEFECT REASON / REMARK FOR REJECTED PIECES</span>
                                </label>
                                <input
                                  type="text"
                                  placeholder="e.g. Leg hairline crack, polish shade mismatch..."
                                  className="form-input"
                                  style={{ fontSize: '0.88rem', padding: '7px 10px', borderColor: '#fca5a5', backgroundColor: '#ffffff' }}
                                  value={qState.remark || ''}
                                  onChange={e => handleQtyChange(it.id, 'remark', e.target.value, unitLabel)}
                                />
                              </div>

                              <div style={{ flex: 1, minWidth: '220px' }}>
                                <label style={{ fontSize: '0.78rem', fontWeight: 800, color: '#dc2626', marginBottom: '5px', display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                                  <Camera size={14} />
                                  <span>UPLOAD DEFECT PHOTO EVIDENCE</span>
                                </label>
                                <input
                                  type="file"
                                  accept="image/*"
                                  style={{ fontSize: '0.82rem', padding: '4px 0' }}
                                  onChange={e => {
                                    const file = e.target.files[0];
                                    if (file) handleQtyChange(it.id, 'defect_file', file, unitLabel);
                                  }}
                                />
                                {qState.defect_file && (
                                  <div style={{ fontSize: '0.75rem', color: '#15803d', fontWeight: 700, marginTop: '4px' }}>
                                    ✓ Selected: {qState.defect_file.name}
                                  </div>
                                )}
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* Section 3: Bottom Footer Action Bar */}
        <div style={{
          backgroundColor: '#ffffff',
          borderRadius: '20px',
          border: '1px solid #e2e8f0',
          padding: '1.25rem 1.75rem',
          display: 'flex',
          justifyContent: 'flex-end',
          alignItems: 'center',
          gap: '1rem',
          flexWrap: 'wrap',
          boxShadow: '0 4px 20px -2px rgba(0, 0, 0, 0.03)'
        }}>
          {errorMsg && (
            <div style={{ marginRight: 'auto', color: '#dc2626', fontSize: '0.84rem', fontWeight: 700, display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
              <AlertTriangle size={16} />
              <span>Please fix the error(s) highlighted above before saving.</span>
            </div>
          )}

          <button
            type="button"
            className="btn-secondary"
            onClick={onClose}
            style={{ padding: '0.65rem 1.5rem', fontWeight: 700, fontSize: '0.9rem' }}
          >
            Cancel & Return
          </button>

          <button
            type="submit"
            className="btn-primary"
            disabled={saving}
            style={{
              backgroundColor: '#059669',
              borderColor: '#059669',
              padding: '0.65rem 1.75rem',
              fontWeight: 800,
              fontSize: '0.95rem',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.5rem',
              borderRadius: '10px',
              boxShadow: '0 4px 12px rgba(5, 150, 105, 0.2)'
            }}
          >
            <CheckCircle2 size={20} />
            <span>{saving ? 'Saving Installment…' : 'Save Delivery Round & Generate GRN'}</span>
          </button>
        </div>

      </form>
    </div>
  );
}
