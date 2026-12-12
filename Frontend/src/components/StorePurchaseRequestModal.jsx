import { useEffect, useState } from 'react';
import { X, Plus, Trash2, Send, CheckCircle2, AlertCircle, ShoppingCart } from 'lucide-react';
import api from '../api/axios';
import SearchableSelect from './SearchableSelect';

const createLine = () => ({
  key: `pr-line-${Date.now()}-${Math.floor(Math.random() * 100000)}`,
  item: '',
  requested_qty: '',
  unit: 'No.',
  remark: '',
  stock_hint: null,
});

export default function StorePurchaseRequestModal({
  isOpen,
  onClose,
  onSuccess,
  productionUnits = [],
}) {
  const [itemsCatalog, setItemsCatalog] = useState([]);
  const [units, setUnits] = useState(productionUnits);
  const [loadingCatalog, setLoadingCatalog] = useState(false);

  const [productionUnit, setProductionUnit] = useState('');
  const [urgency, setUrgency] = useState('normal');
  const [remarks, setRemarks] = useState('');
  const [lines, setLines] = useState([createLine()]);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [createdReq, setCreatedReq] = useState(null);

  useEffect(() => {
    if (!isOpen) return;
    setErrorMsg('');
    setCreatedReq(null);
    setUrgency('normal');
    setRemarks('');
    setLines([createLine()]);

    setLoadingCatalog(true);
    const reqs = [api.get('/store/items/?nopage=true&compact=true')];
    if (!productionUnits || productionUnits.length === 0) {
      reqs.push(api.get('/production-units/?nopage=true'));
    }

    Promise.all(reqs)
      .then((responses) => {
        const itemsRes = responses[0];
        const fetchedItems = itemsRes.data?.results || itemsRes.data || [];
        setItemsCatalog(fetchedItems);
        if (responses[1]) {
          const fetchedUnits = responses[1].data?.results || responses[1].data || [];
          setUnits(fetchedUnits);
          if (fetchedUnits.length === 1) {
            setProductionUnit(fetchedUnits[0].id);
          }
        } else if (productionUnits.length === 1) {
          setProductionUnit(productionUnits[0].id);
        }
      })
      .catch((err) => {
        console.error('Failed to load catalog for purchase request:', err);
        setErrorMsg('Failed to load Store Item catalog.');
      })
      .finally(() => setLoadingCatalog(false));
  }, [isOpen, productionUnits]);

  if (!isOpen) return null;

  const handleSelectItem = (idx, itemId, itemObj) => {
    setLines((prev) =>
      prev.map((row, i) => {
        if (i !== idx) return row;
        return {
          ...row,
          item: itemId,
          unit: itemObj?.tally_unit || itemObj?.unit || 'No.',
          stock_hint: itemObj || null,
        };
      })
    );
  };

  const handleFieldChange = (idx, field, value) => {
    setLines((prev) => prev.map((row, i) => (i === idx ? { ...row, [field]: value } : row)));
  };

  const handleAddLine = () => {
    setLines((prev) => [...prev, createLine()]);
  };

  const handleRemoveLine = (idx) => {
    if (lines.length <= 1) return;
    setLines((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setErrorMsg('');

    const cleanLines = [];
    for (let i = 0; i < lines.length; i++) {
      const row = lines[i];
      if (!row.item) {
        setErrorMsg(`Row #${i + 1}: Please select a Store Item.`);
        return;
      }
      const q = Number(row.requested_qty);
      if (!q || q <= 0) {
        setErrorMsg(`Row #${i + 1}: Please enter a valid quantity greater than 0.`);
        return;
      }
      cleanLines.push({
        item: row.item,
        requested_qty: q,
        unit: row.unit || 'No.',
        remark: (row.remark || '').trim(),
      });
    }

    setSubmitting(true);
    try {
      const res = await api.post('/store/purchase-requests/', {
        production_unit: productionUnit || null,
        urgency,
        remarks: remarks.trim(),
        items: cleanLines,
      });
      setCreatedReq(res.data);
      setTimeout(() => {
        if (onSuccess) onSuccess(res.data);
        onClose();
      }, 1100);
    } catch (err) {
      const detail =
        err.response?.data?.detail ||
        err.response?.data?.items?.[0] ||
        'Failed to submit Purchase Request to Tally Operator.';
      setErrorMsg(detail);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="modal-overlay"
      onClick={onClose}
      style={{
        position: 'fixed',
        inset: 0,
        backgroundColor: 'rgba(15, 23, 42, 0.65)',
        backdropFilter: 'blur(4px)',
        zIndex: 1200,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '1rem',
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: '100%',
          maxWidth: '880px',
          maxHeight: '90vh',
          backgroundColor: '#ffffff',
          borderRadius: '16px',
          boxShadow: '0 25px 50px -12px rgba(15, 23, 42, 0.35)',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
        }}
      >
        {/* Header */}
        <div
          style={{
            padding: '1.1rem 1.4rem',
            backgroundColor: '#fff7ed',
            borderBottom: '1px solid #fed7aa',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
            <div
              style={{
                width: '40px',
                height: '40px',
                borderRadius: '10px',
                backgroundColor: '#ffedd5',
                border: '1px solid #fdba74',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: '#c2410c',
              }}
            >
              <ShoppingCart size={20} />
            </div>
            <div>
              <h3 style={{ margin: 0, fontSize: '1.08rem', fontWeight: 800, color: '#7c2d12' }}>
                New Store Purchase Request (Indent to Tally)
              </h3>
              <p style={{ margin: '2px 0 0', fontSize: '0.78rem', color: '#9a3412' }}>
                Notify the Tally Operator of material requirements so they can generate a Tally PO.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            style={{
              backgroundColor: '#ffffff',
              border: '1px solid #fdba74',
              borderRadius: '8px',
              padding: '0.4rem',
              cursor: 'pointer',
              color: '#9a3412',
            }}
          >
            <X size={18} />
          </button>
        </div>

        {/* Body */}
        <div style={{ padding: '1.25rem 1.4rem', overflowY: 'auto', flex: 1 }}>
          {createdReq ? (
            <div style={{ padding: '2rem', textAlign: 'center' }}>
              <CheckCircle2 size={48} color="#16a34a" style={{ marginBottom: '0.6rem' }} />
              <h4 style={{ margin: 0, fontSize: '1.15rem', fontWeight: 800, color: '#0f172a' }}>
                Request #{createdReq.request_no} Sent to Tally Operator
              </h4>
              <p style={{ margin: '0.4rem 0 0', fontSize: '0.85rem', color: '#475569' }}>
                The Tally desk has been notified to assign a supplier and Tally PO number.
              </p>
            </div>
          ) : (
            <form id="store-purchase-request-form" onSubmit={handleSubmit}>
              {errorMsg && (
                <div
                  style={{
                    marginBottom: '1rem',
                    padding: '0.7rem 0.9rem',
                    borderRadius: '10px',
                    backgroundColor: '#fef2f2',
                    border: '1px solid #fecaca',
                    color: '#991b1b',
                    fontSize: '0.82rem',
                    fontWeight: 600,
                    display: 'flex',
                    alignItems: 'center',
                    gap: '0.5rem',
                  }}
                >
                  <AlertCircle size={16} />
                  <span>{errorMsg}</span>
                </div>
              )}

              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
                  gap: '0.85rem',
                  marginBottom: '1rem',
                }}
              >
                <div>
                  <label style={{ display: 'block', fontSize: '0.76rem', fontWeight: 700, color: '#334155', marginBottom: '0.3rem' }}>
                    Factory Unit / Godown
                  </label>
                  <select
                    value={productionUnit}
                    onChange={(e) => setProductionUnit(e.target.value)}
                    style={{
                      width: '100%',
                      padding: '0.5rem 0.65rem',
                      borderRadius: '8px',
                      border: '1px solid #cbd5e1',
                      fontSize: '0.84rem',
                      backgroundColor: '#ffffff',
                    }}
                  >
                    <option value="">Any / General Store</option>
                    {units.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name} {u.unit_code ? `(${u.unit_code})` : ''}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '0.76rem', fontWeight: 700, color: '#334155', marginBottom: '0.3rem' }}>
                    Urgency Priority
                  </label>
                  <select
                    value={urgency}
                    onChange={(e) => setUrgency(e.target.value)}
                    style={{
                      width: '100%',
                      padding: '0.5rem 0.65rem',
                      borderRadius: '8px',
                      border: '1px solid #cbd5e1',
                      fontSize: '0.84rem',
                      backgroundColor: '#ffffff',
                      fontWeight: 600,
                    }}
                  >
                    <option value="normal">Normal</option>
                    <option value="high">High Priority</option>
                    <option value="urgent">Urgent Requirement</option>
                  </select>
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '0.76rem', fontWeight: 700, color: '#334155', marginBottom: '0.3rem' }}>
                    Request Remarks / Reference
                  </label>
                  <input
                    type="text"
                    value={remarks}
                    onChange={(e) => setRemarks(e.target.value)}
                    placeholder="e.g. Stock running low at Unit # 11"
                    style={{
                      width: '100%',
                      padding: '0.5rem 0.65rem',
                      borderRadius: '8px',
                      border: '1px solid #cbd5e1',
                      fontSize: '0.84rem',
                      boxSizing: 'border-box',
                    }}
                  />
                </div>
              </div>

              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  marginBottom: '0.6rem',
                }}
              >
                <span style={{ fontSize: '0.84rem', fontWeight: 800, color: '#1e293b' }}>
                  Required Store Items ({lines.length})
                </span>
                <button
                  type="button"
                  onClick={handleAddLine}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '0.35rem',
                    padding: '0.38rem 0.75rem',
                    borderRadius: '8px',
                    border: '1px solid #cbd5e1',
                    backgroundColor: '#f8fafc',
                    color: '#0f172a',
                    fontSize: '0.78rem',
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  <Plus size={14} /> Add Another Item
                </button>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
                {lines.map((row, idx) => (
                  <div
                    key={row.key}
                    style={{
                      padding: '0.8rem',
                      borderRadius: '12px',
                      border: '1px solid #e2e8f0',
                      backgroundColor: '#f8fafc',
                      display: 'grid',
                      gridTemplateColumns: 'minmax(240px, 2.2fr) minmax(105px, 0.8fr) minmax(85px, 0.6fr) minmax(150px, 1.3fr) auto',
                      gap: '0.6rem',
                      alignItems: 'end',
                    }}
                  >
                    <div>
                      <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 700, color: '#475569', marginBottom: '0.25rem' }}>
                        Store Item *
                      </label>
                      <SearchableSelect
                        options={itemsCatalog}
                        value={row.item}
                        onChange={(val, obj) => handleSelectItem(idx, val, obj)}
                        placeholder={loadingCatalog ? 'Loading items...' : 'Search item code or name...'}
                        searchPlaceholder="Type item code or name..."
                        idKey="id"
                        codeKey="item_code"
                        titleKey="item_name"
                        pageSize={15}
                      />
                    </div>

                    <div>
                      <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 700, color: '#475569', marginBottom: '0.25rem' }}>
                        Qty Required *
                      </label>
                      <input
                        type="number"
                        step="0.001"
                        min="0.001"
                        value={row.requested_qty}
                        onChange={(e) => handleFieldChange(idx, 'requested_qty', e.target.value)}
                        placeholder="0.00"
                        style={{
                          width: '100%',
                          padding: '0.46rem 0.6rem',
                          borderRadius: '8px',
                          border: '1px solid #cbd5e1',
                          fontSize: '0.84rem',
                          fontWeight: 700,
                          boxSizing: 'border-box',
                          backgroundColor: '#ffffff',
                        }}
                      />
                    </div>

                    <div>
                      <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 700, color: '#475569', marginBottom: '0.25rem' }}>
                        Unit
                      </label>
                      <input
                        type="text"
                        value={row.unit}
                        onChange={(e) => handleFieldChange(idx, 'unit', e.target.value)}
                        style={{
                          width: '100%',
                          padding: '0.46rem 0.6rem',
                          borderRadius: '8px',
                          border: '1px solid #cbd5e1',
                          fontSize: '0.82rem',
                          boxSizing: 'border-box',
                          backgroundColor: '#ffffff',
                        }}
                      />
                    </div>

                    <div>
                      <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 700, color: '#475569', marginBottom: '0.25rem' }}>
                        Item Note (Optional)
                      </label>
                      <input
                        type="text"
                        value={row.remark}
                        onChange={(e) => handleFieldChange(idx, 'remark', e.target.value)}
                        placeholder="Spec / brand / reason"
                        style={{
                          width: '100%',
                          padding: '0.46rem 0.6rem',
                          borderRadius: '8px',
                          border: '1px solid #cbd5e1',
                          fontSize: '0.82rem',
                          boxSizing: 'border-box',
                          backgroundColor: '#ffffff',
                        }}
                      />
                    </div>

                    <button
                      type="button"
                      onClick={() => handleRemoveLine(idx)}
                      disabled={lines.length <= 1}
                      title="Remove Row"
                      style={{
                        padding: '0.48rem',
                        borderRadius: '8px',
                        border: '1px solid #fecaca',
                        backgroundColor: lines.length <= 1 ? '#f1f5f9' : '#fef2f2',
                        color: lines.length <= 1 ? '#94a3b8' : '#dc2626',
                        cursor: lines.length <= 1 ? 'not-allowed' : 'pointer',
                      }}
                    >
                      <Trash2 size={16} />
                    </button>
                  </div>
                ))}
              </div>
            </form>
          )}
        </div>

        {/* Footer */}
        {!createdReq && (
          <div
            style={{
              padding: '0.95rem 1.4rem',
              backgroundColor: '#f8fafc',
              borderTop: '1px solid #e2e8f0',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: '0.75rem',
            }}
          >
            <span style={{ fontSize: '0.78rem', color: '#64748b' }}>
              Method A: Tally Operator receives notification and creates PO in TallyPrime.
            </span>
            <div style={{ display: 'flex', gap: '0.65rem' }}>
              <button
                type="button"
                onClick={onClose}
                disabled={submitting}
                style={{
                  padding: '0.5rem 1rem',
                  borderRadius: '9px',
                  border: '1px solid #cbd5e1',
                  backgroundColor: '#ffffff',
                  color: '#475569',
                  fontSize: '0.84rem',
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                Cancel
              </button>
              <button
                type="submit"
                form="store-purchase-request-form"
                disabled={submitting || loadingCatalog}
                style={{
                  padding: '0.52rem 1.2rem',
                  borderRadius: '9px',
                  border: 'none',
                  backgroundColor: '#ea580c',
                  color: '#ffffff',
                  fontSize: '0.84rem',
                  fontWeight: 700,
                  cursor: submitting ? 'not-allowed' : 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '0.45rem',
                  opacity: submitting ? 0.7 : 1,
                }}
              >
                <Send size={15} /> {submitting ? 'Submitting...' : 'Send Purchase Request'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
