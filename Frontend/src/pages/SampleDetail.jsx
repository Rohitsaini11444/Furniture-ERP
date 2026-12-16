import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import api from '../api/axios';
import {
  AlertCircle,
  ArrowLeft,
  Box,
  Building2,
  DollarSign,
  Download,
  FileText,
  ImageIcon,
  Layers,
  Maximize2,
  MessageSquare,
  Package,
  Pencil,
  Ruler,
  Trash2,
  User,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useLastVisitedItem } from '../hooks/useLastVisitedItem';
import SampleLightbox from '../components/SampleLightbox';
import {
  FINISH_CATEGORIES_CONFIG,
  extractSampleFinishPills,
  formatCbm,
  formatDimVal,
  formatFinishMeta,
  formatSizeCm,
  formatSizeInch,
  formatUsd,
  getSizeInchValues,
  resolveCatalogFinish,
} from '../utils/sampleHelpers';

/**
 * Compact read-only Sample Detail (View) page (`/samples/view/:id`).
 */
export default function SampleDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { isAdmin } = useAuth();

  useLastVisitedItem('samples', id);

  const [sample, setSample] = useState(null);
  const [finishesOptions, setFinishesOptions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [selectedImageIdx, setSelectedImageIdx] = useState(0);
  const [lightboxState, setLightboxState] = useState(null);
  const [exportingExcel, setExportingExcel] = useState(false);

  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');

  useEffect(() => {
    let isMounted = true;
    setLoading(true);
    setError('');
    setSelectedImageIdx(0);

    Promise.allSettled([
      api.get(`/samples/${id}/`),
      api.get('/finishes/', { params: { nopage: true } }),
    ]).then(([sampleRes, finishesRes]) => {
      if (!isMounted) return;

      if (sampleRes.status === 'fulfilled') {
        setSample(sampleRes.value.data);
      } else {
        const status = sampleRes.reason?.response?.status;
        setError(
          status === 404
            ? 'This sample could not be found or may have been deleted.'
            : 'Failed to load sample details. Please try again.'
        );
      }

      if (finishesRes.status === 'fulfilled') {
        const list = finishesRes.value.data?.results || finishesRes.value.data || [];
        setFinishesOptions(Array.isArray(list) ? list : []);
      }

      setLoading(false);
    });

    return () => {
      isMounted = false;
    };
  }, [id]);

  const images = useMemo(() => {
    if (!sample?.images || !Array.isArray(sample.images)) return [];
    return sample.images.filter(img => img?.image_url || img?.image);
  }, [sample]);

  const materials = useMemo(() => {
    if (!sample?.material || typeof sample.material !== 'string') return [];
    return sample.material
      .split(/\s*[/,]\s*/)
      .map(m => m.trim())
      .filter(Boolean);
  }, [sample]);

  const finishItems = useMemo(() => {
    if (!sample) return [];
    const pills = extractSampleFinishPills(sample, finishesOptions);
    return pills.map(pill => {
      const catalogFinish = resolveCatalogFinish(pill, finishesOptions, sample.finish_detail);
      return {
        ...pill,
        code: pill.code || catalogFinish?.finish_code || null,
        meta: formatFinishMeta(catalogFinish),
        swatchUrl: catalogFinish?.image_url || catalogFinish?.image || null,
      };
    });
  }, [sample, finishesOptions]);

  const inchDims = useMemo(() => getSizeInchValues(sample), [sample]);

  const handleExportExcel = async () => {
    if (!sample?.id) return;
    setExportingExcel(true);
    try {
      const response = await api.post(
        '/samples/export-excel/',
        { sample_ids: [sample.id] },
        { responseType: 'blob' }
      );
      const url = window.URL.createObjectURL(new Blob([response.data]));
      const link = document.createElement('a');
      link.href = url;
      const safeName = (sample.style_no || sample.sample_id || 'Sample')
        .replace(/[^A-Za-z0-9\-_]+/g, '_');
      link.setAttribute('download', `Sample_${safeName}.xlsx`);
      document.body.appendChild(link);
      link.click();
      if (link.parentNode) link.parentNode.removeChild(link);
      window.URL.revokeObjectURL(url);
    } catch (err) {
      console.error('Export error:', err);
      alert('Failed to export sample to Excel.');
    } finally {
      setExportingExcel(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!sample?.id) return;
    setDeleting(true);
    setDeleteError('');
    try {
      await api.delete(`/samples/${sample.id}/`);
      try {
        sessionStorage.removeItem('last_visited_samples');
      } catch {
        // ignore storage errors
      }
      setShowDeleteConfirm(false);
      navigate('/samples');
    } catch (err) {
      console.error('Failed to delete sample:', err);
      setDeleteError(
        err.response?.data?.error ||
        err.response?.data?.detail ||
        'Failed to delete sample. Please try again.'
      );
    } finally {
      setDeleting(false);
    }
  };

  if (loading) {
    return (
      <div style={{ padding: '0.25rem 0 1rem' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', marginBottom: '0.85rem' }}>
          <div className="skeleton-thumb" style={{ width: '34px', height: '34px', borderRadius: '8px' }} />
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem', flex: 1 }}>
            <div className="skeleton-box" style={{ width: '120px', height: '0.7rem' }} />
            <div className="skeleton-box" style={{ width: '240px', height: '1.25rem' }} />
          </div>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(240px, 290px) 1fr', gap: '0.85rem' }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
            <div style={{ background: '#ffffff', borderRadius: '12px', border: '1px solid #e2e8f0', padding: '0.85rem' }}>
              <div className="skeleton-box" style={{ width: '100%', height: '190px', borderRadius: '8px' }} />
            </div>
            <div style={{ background: '#ffffff', borderRadius: '12px', border: '1px solid #e2e8f0', padding: '0.85rem' }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.5rem' }}>
                <div className="skeleton-box" style={{ height: '54px', borderRadius: '8px' }} />
                <div className="skeleton-box" style={{ height: '54px', borderRadius: '8px' }} />
              </div>
            </div>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
            <div style={{ background: '#ffffff', borderRadius: '12px', border: '1px solid #e2e8f0', padding: '0.85rem', height: '135px' }}>
              <div className="skeleton-box" style={{ width: '35%', height: '0.95rem', marginBottom: '0.65rem' }} />
              <div className="skeleton-box" style={{ width: '100%', height: '72px', borderRadius: '8px' }} />
            </div>
            <div style={{ background: '#ffffff', borderRadius: '12px', border: '1px solid #e2e8f0', padding: '0.85rem', height: '115px' }}>
              <div className="skeleton-box" style={{ width: '30%', height: '0.95rem', marginBottom: '0.65rem' }} />
              <div className="skeleton-box" style={{ width: '100%', height: '56px', borderRadius: '8px' }} />
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (error || !sample) {
    return (
      <div style={{ padding: '1.5rem 0' }}>
        <div
          style={{
            maxWidth: '460px',
            margin: '1.5rem auto',
            backgroundColor: '#ffffff',
            borderRadius: '14px',
            border: '1px solid #e2e8f0',
            padding: '1.75rem 1.5rem',
            textAlign: 'center',
            boxShadow: '0 2px 10px rgba(0, 0, 0, 0.04)',
          }}
        >
          <div
            style={{
              width: '48px',
              height: '48px',
              borderRadius: '50%',
              backgroundColor: '#fef2f2',
              color: '#dc2626',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              margin: '0 auto 0.75rem',
            }}
          >
            <AlertCircle size={24} />
          </div>
          <h2 style={{ margin: '0 0 0.4rem', fontSize: '1.15rem', fontWeight: 800, color: '#0f172a' }}>
            Unable to Load Sample
          </h2>
          <p style={{ margin: '0 0 1.15rem', fontSize: '0.86rem', color: '#64748b', lineHeight: 1.5 }}>
            {error || 'Sample details are unavailable.'}
          </p>
          <button
            type="button"
            onClick={() => navigate('/samples')}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.45rem',
              padding: '0.55rem 1rem',
              borderRadius: '8px',
              border: 'none',
              backgroundColor: '#8b5a2b',
              color: '#ffffff',
              fontWeight: 700,
              fontSize: '0.85rem',
              cursor: 'pointer',
            }}
          >
            <ArrowLeft size={15} /> Back to Samples Catalog
          </button>
        </div>
      </div>
    );
  }

  const activeImg = images[selectedImageIdx] || images[0] || null;
  const activeImgUrl = activeImg ? (activeImg.image_url || activeImg.image) : null;
  const sampleTitle = [sample.style_no, sample.product_name].filter(Boolean).join(' — ');
  const showSeparateSampleId = Boolean(sample.sample_id && sample.sample_id !== sample.style_no);

  return (
    <div style={{ padding: '0.2rem 0 1.25rem' }}>
      <style>{`
        .sample-detail-grid {
          display: grid;
          grid-template-columns: minmax(250px, 295px) 1fr;
          gap: 0.85rem;
          align-items: start;
        }
        .sample-detail-card {
          background-color: #ffffff;
          border-radius: 12px;
          border: 1px solid #e2e8f0;
          box-shadow: 0 1px 2px rgba(0, 0, 0, 0.03);
          padding: 0.85rem 1rem;
        }
        .sample-detail-card-title {
          margin: 0;
          font-size: 0.86rem;
          font-weight: 800;
          color: #0f172a;
          display: flex;
          align-items: center;
          gap: 0.4rem;
        }
        .sample-detail-section-label {
          font-size: 0.7rem;
          font-weight: 700;
          color: #64748b;
          text-transform: uppercase;
          letter-spacing: 0.04em;
          margin-bottom: 0.25rem;
          display: flex;
          align-items: center;
          gap: 0.3rem;
        }
        .sample-detail-dims-grid {
          display: grid;
          grid-template-columns: repeat(3, minmax(0, 1fr));
          gap: 0.6rem;
        }
        .sample-detail-thumb-btn {
          width: 48px;
          height: 48px;
          border-radius: 8px;
          padding: 2px;
          background: #ffffff;
          cursor: pointer;
          flex-shrink: 0;
          overflow: hidden;
          transition: all 0.15s ease;
        }
        .sample-detail-thumb-btn:hover {
          border-color: #8b5a2b !important;
        }
        @media (max-width: 900px) {
          .sample-detail-grid {
            grid-template-columns: 1fr;
          }
        }
        @media (max-width: 640px) {
          .sample-detail-header {
            flex-direction: column !important;
            align-items: stretch !important;
          }
          .sample-detail-actions {
            width: 100% !important;
            display: flex !important;
            flex-wrap: wrap !important;
            gap: 0.45rem !important;
          }
          .sample-detail-actions button {
            flex: 1 1 auto !important;
            justify-content: center !important;
          }
          .sample-detail-dims-grid {
            grid-template-columns: 1fr !important;
          }
          .sample-detail-notes-grid {
            grid-template-columns: 1fr !important;
          }
          .sample-detail-main-img-box {
            height: 200px !important;
          }
        }
      `}</style>

      {/* ── Compact Header Bar ── */}
      <div
        className="sample-detail-header"
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          marginBottom: '0.75rem',
          flexWrap: 'wrap',
          gap: '0.65rem',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', minWidth: 0 }}>
          <button
            type="button"
            onClick={() => navigate('/samples')}
            style={{
              width: '34px',
              height: '34px',
              borderRadius: '8px',
              border: '1px solid #cbd5e1',
              backgroundColor: '#ffffff',
              color: '#334155',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
              flexShrink: 0,
            }}
            title="Back to Samples Catalog"
          >
            <ArrowLeft size={17} />
          </button>

          <div style={{ minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
              <h1
                style={{
                  margin: 0,
                  fontSize: '1.25rem',
                  fontWeight: 800,
                  color: '#0f172a',
                  lineHeight: 1.2,
                  wordBreak: 'break-word',
                }}
              >
                {sample.product_name || sample.style_no || 'Sample Details'}
              </h1>
              <span className="sample-status-pill sample-status-saved">
                <span className="sample-status-dot sample-status-dot-saved" />
                Saved
              </span>
            </div>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '0.5rem',
                flexWrap: 'wrap',
                marginTop: '0.15rem',
                fontSize: '0.78rem',
                color: '#64748b',
              }}
            >
              <span>
                Style No:{' '}
                <strong style={{ color: '#1e293b', fontWeight: 700 }}>
                  {sample.style_no || '—'}
                </strong>
              </span>
              {showSeparateSampleId && (
                <>
                  <span style={{ color: '#cbd5e1' }}>•</span>
                  <span>
                    Sample ID:{' '}
                    <strong style={{ color: '#334155', fontWeight: 600 }}>
                      {sample.sample_id}
                    </strong>
                  </span>
                </>
              )}
            </div>
          </div>
        </div>

        <div className="sample-detail-actions" style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
          <button
            type="button"
            onClick={handleExportExcel}
            disabled={exportingExcel}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.35rem',
              padding: '0.45rem 0.85rem',
              borderRadius: '8px',
              border: '1px solid #cbd5e1',
              backgroundColor: '#ffffff',
              color: '#334155',
              fontWeight: 600,
              fontSize: '0.8rem',
              cursor: exportingExcel ? 'not-allowed' : 'pointer',
              opacity: exportingExcel ? 0.7 : 1,
            }}
          >
            <Download size={14} />
            <span>{exportingExcel ? 'Exporting...' : 'Export Excel'}</span>
          </button>

          {isAdmin && (
            <button
              type="button"
              onClick={() => {
                setDeleteError('');
                setShowDeleteConfirm(true);
              }}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '0.35rem',
                padding: '0.45rem 0.85rem',
                borderRadius: '8px',
                border: '1px solid #fca5a5',
                backgroundColor: '#fef2f2',
                color: '#dc2626',
                fontWeight: 600,
                fontSize: '0.8rem',
                cursor: 'pointer',
              }}
            >
              <Trash2 size={14} />
              <span>Delete</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => navigate(`/samples/${sample.id}`)}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.35rem',
              padding: '0.46rem 1rem',
              borderRadius: '8px',
              border: 'none',
              backgroundColor: '#8b5a2b',
              color: '#ffffff',
              fontWeight: 700,
              fontSize: '0.82rem',
              cursor: 'pointer',
              boxShadow: '0 1px 4px rgba(139, 90, 43, 0.22)',
            }}
          >
            <Pencil size={14} />
            <span>Edit Sample</span>
          </button>
        </div>
      </div>

      {/* ── Main Two-Column Compact Layout ── */}
      <div className="sample-detail-grid">
        {/* Left Column: Compact Gallery + Commercial Snapshot */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
          {/* Gallery Card */}
          <div className="sample-detail-card">
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                marginBottom: '0.55rem',
              }}
            >
              <h2 className="sample-detail-card-title">
                <ImageIcon size={15} color="#8b5a2b" />
                <span>Product Images ({images.length})</span>
              </h2>
            </div>

            <div
              className="sample-detail-main-img-box"
              onClick={() => {
                if (activeImgUrl) {
                  setLightboxState({
                    images,
                    startIndex: selectedImageIdx,
                    title: sampleTitle,
                  });
                }
              }}
              style={{
                position: 'relative',
                width: '100%',
                height: activeImgUrl ? '210px' : '116px',
                borderRadius: '10px',
                backgroundColor: '#fafaf9',
                border: '1px solid #e2e8f0',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                overflow: 'hidden',
                cursor: activeImgUrl ? 'zoom-in' : 'default',
              }}
            >
              {activeImgUrl ? (
                <>
                  <img
                    src={activeImgUrl}
                    alt={sampleTitle || 'Sample'}
                    style={{
                      width: '100%',
                      height: '100%',
                      objectFit: 'contain',
                      padding: '6px',
                      boxSizing: 'border-box',
                    }}
                  />
                  <div
                    style={{
                      position: 'absolute',
                      bottom: '7px',
                      right: '7px',
                      backgroundColor: 'rgba(15, 23, 42, 0.72)',
                      color: '#ffffff',
                      borderRadius: '6px',
                      padding: '3px 7px',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '4px',
                      fontSize: '0.7rem',
                      fontWeight: 600,
                    }}
                  >
                    <Maximize2 size={11} />
                    <span>Enlarge</span>
                  </div>
                  {images.length > 1 && (
                    <div
                      style={{
                        position: 'absolute',
                        top: '7px',
                        right: '7px',
                        backgroundColor: 'rgba(15, 23, 42, 0.72)',
                        color: '#ffffff',
                        borderRadius: '999px',
                        padding: '2px 7px',
                        fontSize: '0.68rem',
                        fontWeight: 700,
                      }}
                    >
                      {selectedImageIdx + 1}/{images.length}
                    </div>
                  )}
                </>
              ) : (
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', color: '#94a3b8' }}>
                  <ImageIcon size={22} strokeWidth={1.6} />
                  <span style={{ fontSize: '0.8rem', fontWeight: 600 }}>No product images uploaded</span>
                </div>
              )}
            </div>

            {images.length > 1 && (
              <div
                style={{
                  display: 'flex',
                  gap: '0.4rem',
                  marginTop: '0.55rem',
                  overflowX: 'auto',
                  paddingBottom: '2px',
                }}
              >
                {images.map((img, idx) => {
                  const thumbUrl = img.image_url || img.image;
                  const isActive = idx === selectedImageIdx;
                  return (
                    <button
                      key={img.id ?? idx}
                      type="button"
                      className="sample-detail-thumb-btn"
                      onClick={() => setSelectedImageIdx(idx)}
                      style={{
                        border: isActive ? '2px solid #8b5a2b' : '1px solid #e2e8f0',
                      }}
                      title={`View image ${idx + 1}`}
                    >
                      <img
                        src={thumbUrl}
                        alt={`Thumbnail ${idx + 1}`}
                        style={{ width: '100%', height: '100%', objectFit: 'contain', borderRadius: '5px' }}
                      />
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Commercial & Sourcing Card */}
          <div className="sample-detail-card">
            <h2 className="sample-detail-card-title" style={{ marginBottom: '0.6rem' }}>
              <DollarSign size={15} color="#8b5a2b" />
              <span>Commercial & Logistics</span>
            </h2>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.55rem' }}>
              <div
                style={{
                  backgroundColor: '#f0fdf4',
                  border: '1px solid #bbf7d0',
                  borderRadius: '9px',
                  padding: '0.55rem 0.7rem',
                }}
              >
                <div style={{ fontSize: '0.68rem', fontWeight: 700, color: '#15803d', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                  Price (USD)
                </div>
                <div style={{ fontSize: '1.1rem', fontWeight: 800, color: '#14532d', marginTop: '0.1rem', fontVariantNumeric: 'tabular-nums' }}>
                  {formatUsd(sample.usd)}
                </div>
              </div>

              <div
                style={{
                  backgroundColor: '#fafaf9',
                  border: '1px solid #e2e8f0',
                  borderRadius: '9px',
                  padding: '0.55rem 0.7rem',
                }}
              >
                <div style={{ fontSize: '0.68rem', fontWeight: 700, color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.04em', display: 'flex', alignItems: 'center', gap: '3px' }}>
                  <Box size={11} /> CBM
                </div>
                <div style={{ fontSize: '1.1rem', fontWeight: 800, color: '#0f172a', marginTop: '0.1rem', fontVariantNumeric: 'tabular-nums' }}>
                  {sample.cbm ? `${formatCbm(sample.cbm)} m³` : '—'}
                </div>
              </div>
            </div>

            <div
              style={{
                marginTop: '0.6rem',
                paddingTop: '0.55rem',
                borderTop: '1px solid #f1f5f9',
                display: 'flex',
                flexDirection: 'column',
                gap: '0.45rem',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem' }}>
                <span style={{ fontSize: '0.78rem', fontWeight: 600, color: '#64748b', display: 'inline-flex', alignItems: 'center', gap: '0.3rem' }}>
                  <Building2 size={13} /> Vendor
                </span>
                <span style={{ fontSize: '0.82rem', fontWeight: 700, color: '#1e293b', textAlign: 'right' }}>
                  {sample.vendor_name || '—'}
                </span>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem' }}>
                <span style={{ fontSize: '0.78rem', fontWeight: 600, color: '#64748b', display: 'inline-flex', alignItems: 'center', gap: '0.3rem' }}>
                  <User size={13} /> Buyer
                </span>
                {sample.buyer_detail ? (
                  <button
                    type="button"
                    onClick={() => navigate(`/buyers/${sample.buyer_detail.id}`)}
                    style={{
                      background: '#fdf8f5',
                      border: '1px solid #e6ded3',
                      borderRadius: '6px',
                      padding: '2px 8px',
                      color: '#8b5a2b',
                      fontWeight: 700,
                      fontSize: '0.78rem',
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '5px',
                    }}
                    title="Open buyer profile"
                  >
                    <span>{sample.buyer_detail.name}</span>
                    {sample.buyer_detail.code && (
                      <span
                        style={{
                          fontSize: '0.68rem',
                          backgroundColor: '#ffffff',
                          border: '1px solid #ebd8c8',
                          padding: '0 4px',
                          borderRadius: '4px',
                        }}
                      >
                        {sample.buyer_detail.code}
                      </span>
                    )}
                  </button>
                ) : (
                  <span style={{ fontSize: '0.82rem', fontWeight: 600, color: '#94a3b8' }}>—</span>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Right Column: Compact Specifications */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
          {/* Overview & Notes Card */}
          <div className="sample-detail-card">
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: '0.5rem',
                marginBottom: '0.65rem',
              }}
            >
              <h2 className="sample-detail-card-title">
                <Package size={15} color="#8b5a2b" />
                <span>Product Overview</span>
              </h2>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
                <span
                  style={{
                    fontSize: '0.75rem',
                    fontWeight: 700,
                    color: '#0f172a',
                    backgroundColor: '#f8fafc',
                    border: '1px solid #e2e8f0',
                    borderRadius: '6px',
                    padding: '2px 8px',
                  }}
                >
                  Style: {sample.style_no || '—'}
                </span>
                {showSeparateSampleId && (
                  <span
                    style={{
                      fontSize: '0.75rem',
                      fontWeight: 600,
                      color: '#475569',
                      backgroundColor: '#f8fafc',
                      border: '1px solid #e2e8f0',
                      borderRadius: '6px',
                      padding: '2px 8px',
                    }}
                  >
                    ID: {sample.sample_id}
                  </span>
                )}
              </div>
            </div>

            <div
              className="sample-detail-notes-grid"
              style={{
                display: 'grid',
                gridTemplateColumns: sample.remark ? '1fr 1fr' : '1fr',
                gap: '0.65rem',
              }}
            >
              <div>
                <div className="sample-detail-section-label">
                  <FileText size={12} color="#8b5a2b" />
                  <span>Product Description</span>
                </div>
                <div
                  style={{
                    backgroundColor: '#fafaf9',
                    border: '1px solid #e2e8f0',
                    borderRadius: '8px',
                    padding: '0.5rem 0.7rem',
                    fontSize: '0.84rem',
                    color: sample.description ? '#1e293b' : '#94a3b8',
                    lineHeight: 1.45,
                    whiteSpace: 'pre-wrap',
                  }}
                >
                  {sample.description || 'No product description provided.'}
                </div>
              </div>

              {sample.remark ? (
                <div>
                  <div className="sample-detail-section-label">
                    <MessageSquare size={12} color="#8b5a2b" />
                    <span>Remark / Production Note</span>
                  </div>
                  <div
                    style={{
                      backgroundColor: '#fffbeb',
                      border: '1px solid #fde68a',
                      borderRadius: '8px',
                      padding: '0.5rem 0.7rem',
                      fontSize: '0.84rem',
                      color: '#78350f',
                      lineHeight: 1.45,
                      whiteSpace: 'pre-wrap',
                    }}
                  >
                    {sample.remark}
                  </div>
                </div>
              ) : (
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.78rem', color: '#94a3b8' }}>
                  <MessageSquare size={12} />
                  <span>Remark: None</span>
                </div>
              )}
            </div>
          </div>

          {/* Materials & Finishes Card */}
          <div className="sample-detail-card">
            <h2 className="sample-detail-card-title" style={{ marginBottom: '0.6rem' }}>
              <Layers size={15} color="#8b5a2b" />
              <span>Materials & Finishes</span>
            </h2>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
              <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '0.45rem' }}>
                <span className="sample-detail-section-label" style={{ marginBottom: 0, marginRight: '0.15rem' }}>
                  Material(s):
                </span>
                {materials.length > 0 ? (
                  materials.map((mat, idx) => (
                    <span
                      key={idx}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        padding: '2px 9px',
                        borderRadius: '999px',
                        backgroundColor: '#f1f5f9',
                        border: '1px solid #cbd5e1',
                        color: '#1e293b',
                        fontSize: '0.78rem',
                        fontWeight: 700,
                      }}
                    >
                      {mat}
                    </span>
                  ))
                ) : (
                  <span style={{ color: '#94a3b8', fontSize: '0.82rem' }}>—</span>
                )}
              </div>

              <div>
                <div className="sample-detail-section-label" style={{ marginBottom: '0.35rem' }}>
                  Finishes & Coatings
                </div>
                {finishItems.length > 0 ? (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
                    {finishItems.map((fin, idx) => {
                      const cfg = FINISH_CATEGORIES_CONFIG[fin.cat] || FINISH_CATEGORIES_CONFIG.wood;
                      const Icon = cfg.icon;
                      return (
                        <div
                          key={idx}
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '0.55rem',
                            padding: '0.42rem 0.7rem',
                            borderRadius: '9px',
                            border: `1px solid ${cfg.border}`,
                            backgroundColor: '#ffffff',
                            minWidth: '190px',
                            maxWidth: '320px',
                          }}
                        >
                          {fin.swatchUrl ? (
                            <div
                              onClick={() =>
                                setLightboxState({
                                  images: [{ image_url: fin.swatchUrl }],
                                  startIndex: 0,
                                  title: `${cfg.label}: ${fin.fullLabel}`,
                                })
                              }
                              title="Click to enlarge finish swatch"
                              style={{
                                width: '34px',
                                height: '34px',
                                borderRadius: '6px',
                                overflow: 'hidden',
                                border: `1px solid ${cfg.border}`,
                                flexShrink: 0,
                                cursor: 'zoom-in',
                              }}
                            >
                              <img
                                src={fin.swatchUrl}
                                alt={fin.fullLabel}
                                style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                              />
                            </div>
                          ) : (
                            <div
                              style={{
                                width: '34px',
                                height: '34px',
                                borderRadius: '6px',
                                backgroundColor: cfg.bg,
                                border: `1px solid ${cfg.border}`,
                                color: cfg.color,
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                flexShrink: 0,
                              }}
                            >
                              <Icon size={16} />
                            </div>
                          )}

                          <div style={{ minWidth: 0 }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', flexWrap: 'wrap' }}>
                              <span
                                style={{
                                  fontSize: '0.65rem',
                                  fontWeight: 800,
                                  textTransform: 'uppercase',
                                  padding: '0 5px',
                                  borderRadius: '4px',
                                  backgroundColor: cfg.bg,
                                  color: cfg.color,
                                  border: `1px solid ${cfg.border}`,
                                }}
                              >
                                {cfg.shortLabel}
                              </span>
                              {fin.code && (
                                <span
                                  style={{
                                    fontSize: '0.68rem',
                                    fontWeight: 700,
                                    color: '#475569',
                                    backgroundColor: '#f1f5f9',
                                    padding: '0 5px',
                                    borderRadius: '4px',
                                    fontFamily: 'monospace',
                                  }}
                                >
                                  {fin.code}
                                </span>
                              )}
                            </div>
                            <div
                              style={{
                                fontSize: '0.84rem',
                                fontWeight: 700,
                                color: '#0f172a',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap',
                              }}
                              title={fin.fullLabel}
                            >
                              {fin.fullLabel}
                            </div>
                            {fin.meta && (
                              <div
                                style={{
                                  fontSize: '0.72rem',
                                  color: '#64748b',
                                  overflow: 'hidden',
                                  textOverflow: 'ellipsis',
                                  whiteSpace: 'nowrap',
                                }}
                                title={fin.meta}
                              >
                                {fin.meta}
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <span style={{ color: '#94a3b8', fontSize: '0.82rem' }}>—</span>
                )}
              </div>
            </div>
          </div>

          {/* Dimensions Card */}
          <div className="sample-detail-card">
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: '0.5rem',
                marginBottom: '0.55rem',
              }}
            >
              <h2 className="sample-detail-card-title">
                <Ruler size={15} color="#8b5a2b" />
                <span>Dimensions</span>
              </h2>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap' }}>
                <span
                  style={{
                    fontSize: '0.72rem',
                    fontWeight: 700,
                    color: '#334155',
                    backgroundColor: '#f8fafc',
                    border: '1px solid #e2e8f0',
                    borderRadius: '6px',
                    padding: '2px 8px',
                    fontVariantNumeric: 'tabular-nums',
                  }}
                >
                  CM: {formatSizeCm(sample)}
                </span>
                <span
                  style={{
                    fontSize: '0.72rem',
                    fontWeight: 700,
                    color: '#8b5a2b',
                    backgroundColor: '#fdf8f5',
                    border: '1px solid #ebd8c8',
                    borderRadius: '6px',
                    padding: '2px 8px',
                    fontVariantNumeric: 'tabular-nums',
                  }}
                >
                  IN: {formatSizeInch(sample)}
                </span>
              </div>
            </div>

            <div className="sample-detail-dims-grid">
              {[
                { key: 'length', label: 'Length', cm: formatDimVal(sample.size_length), inch: inchDims.length },
                { key: 'breadth', label: 'Breadth', cm: formatDimVal(sample.size_breadth), inch: inchDims.breadth },
                { key: 'height', label: 'Height', cm: formatDimVal(sample.size_height), inch: inchDims.height },
              ].map(dim => (
                <div
                  key={dim.key}
                  style={{
                    backgroundColor: '#fafaf9',
                    border: '1px solid #e2e8f0',
                    borderRadius: '9px',
                    padding: '0.5rem 0.7rem',
                    display: 'flex',
                    alignItems: 'baseline',
                    justifyContent: 'space-between',
                    gap: '0.4rem',
                  }}
                >
                  <div>
                    <div style={{ fontSize: '0.68rem', fontWeight: 700, color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                      {dim.label}
                    </div>
                    <div style={{ fontSize: '0.94rem', fontWeight: 800, color: '#0f172a', marginTop: '0.1rem', fontVariantNumeric: 'tabular-nums' }}>
                      {dim.cm ? `${dim.cm} cm` : '—'}
                    </div>
                  </div>
                  <div style={{ fontSize: '0.76rem', fontWeight: 700, color: '#8b5a2b', fontVariantNumeric: 'tabular-nums' }}>
                    {dim.inch ? `${dim.inch} in` : '—'}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Delete Confirmation Modal */}
      {showDeleteConfirm && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(0,0,0,0.5)',
            zIndex: 99999,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '1rem',
          }}
        >
          <div
            style={{
              backgroundColor: '#ffffff',
              borderRadius: '18px',
              padding: '1.5rem',
              maxWidth: '400px',
              width: '100%',
              boxShadow: '0 20px 40px rgba(0,0,0,0.2)',
              textAlign: 'center',
            }}
          >
            <div
              style={{
                width: '48px',
                height: '48px',
                borderRadius: '50%',
                backgroundColor: '#fee2e2',
                color: '#dc2626',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                margin: '0 auto 0.9rem auto',
              }}
            >
              <Trash2 size={22} />
            </div>
            <h3 style={{ margin: '0 0 0.4rem 0', fontSize: '1.15rem', fontWeight: 700, color: '#1c1917' }}>
              Delete Sample?
            </h3>
            <p style={{ margin: '0 0 1.1rem 0', fontSize: '0.86rem', color: '#78716c', lineHeight: 1.5 }}>
              Are you sure you want to delete <strong>{sample.style_no || sample.product_name}</strong>? This action cannot be undone.
            </p>
            {deleteError && (
              <div
                style={{
                  backgroundColor: '#fef2f2',
                  border: '1px solid #fca5a5',
                  color: '#991b1b',
                  borderRadius: '8px',
                  padding: '0.5rem 0.7rem',
                  fontSize: '0.8rem',
                  fontWeight: 600,
                  marginBottom: '0.9rem',
                }}
              >
                {deleteError}
              </div>
            )}
            <div style={{ display: 'flex', gap: '0.65rem', justifyContent: 'center' }}>
              <button
                type="button"
                onClick={() => setShowDeleteConfirm(false)}
                disabled={deleting}
                className="btn-secondary"
                style={{ flex: 1, padding: '0.55rem 1rem', marginRight: 0 }}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                disabled={deleting}
                style={{
                  flex: 1,
                  backgroundColor: '#dc2626',
                  color: '#ffffff',
                  border: 'none',
                  borderRadius: '8px',
                  padding: '0.55rem 1rem',
                  fontWeight: 700,
                  cursor: deleting ? 'not-allowed' : 'pointer',
                  opacity: deleting ? 0.7 : 1,
                }}
              >
                {deleting ? 'Deleting...' : 'Yes, Delete'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Lightbox */}
      {lightboxState && (
        <SampleLightbox
          images={lightboxState.images}
          startIndex={lightboxState.startIndex || 0}
          title={lightboxState.title}
          onClose={() => setLightboxState(null)}
        />
      )}
    </div>
  );
}
