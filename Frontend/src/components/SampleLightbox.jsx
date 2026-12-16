import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';

/**
 * Full-screen image lightbox with keyboard navigation (Esc, Left, Right).
 */
export default function SampleLightbox({ images, startIndex = 0, onClose, title }) {
  const [current, setCurrent] = useState(startIndex);

  useEffect(() => {
    setCurrent(startIndex || 0);
  }, [startIndex]);

  useEffect(() => {
    const handleKey = (e) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowRight') setCurrent(i => Math.min(i + 1, images.length - 1));
      if (e.key === 'ArrowLeft') setCurrent(i => Math.max(i - 1, 0));
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [images?.length, onClose]);

  if (!images || images.length === 0) return null;

  const currentItem = images[current];
  const src =
    currentItem?.preview ??
    currentItem?.image_url ??
    (typeof currentItem === 'string' ? currentItem : currentItem?.image || '');

  return (
    <div className="lightbox-overlay" onClick={onClose}>
      <div className="lightbox-box" onClick={e => e.stopPropagation()}>
        <button type="button" className="lightbox-close" onClick={onClose} title="Close (Esc)">
          <X size={22} />
        </button>

        {title && (
          <div className="lightbox-title-badge">
            {title}
          </div>
        )}

        {images.length > 1 && (
          <button
            type="button"
            className="lightbox-arrow lightbox-arrow-left"
            onClick={() => setCurrent(i => Math.max(i - 1, 0))}
            disabled={current === 0}
            title="Previous image (←)"
          >
            &#8592;
          </button>
        )}

        <img src={src} alt={title || `preview-${current}`} className="lightbox-img" />

        {images.length > 1 && (
          <button
            type="button"
            className="lightbox-arrow lightbox-arrow-right"
            onClick={() => setCurrent(i => Math.min(i + 1, images.length - 1))}
            disabled={current === images.length - 1}
            title="Next image (→)"
          >
            &#8594;
          </button>
        )}

        {images.length > 1 && (
          <div className="lightbox-counter">{current + 1} / {images.length}</div>
        )}
      </div>
    </div>
  );
}
