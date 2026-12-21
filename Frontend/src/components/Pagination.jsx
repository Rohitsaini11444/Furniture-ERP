import React from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

function Pagination({
  currentPage,
  totalPages,
  onPageChange,
  showWhenSinglePage = false,
  containerStyle,
  pageLabel,
  prevTitle = 'Previous Page',
  nextTitle = 'Next Page',
}) {
  const safeTotalPages = Math.max(1, Number(totalPages) || 1);
  if (safeTotalPages <= 1 && !showWhenSinglePage) return null;

  const isPrevDisabled = currentPage <= 1;
  const isNextDisabled = currentPage >= safeTotalPages;

  return (
    <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: '1rem', marginTop: '1.5rem', ...containerStyle }}>
      <button
        type="button"
        onClick={() => !isPrevDisabled && onPageChange(currentPage - 1)}
        disabled={isPrevDisabled}
        className="btn-secondary"
        style={{
          padding: '0.5rem',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          opacity: isPrevDisabled ? 0.45 : 1,
          cursor: isPrevDisabled ? 'not-allowed' : 'pointer',
        }}
        title={prevTitle}
      >
        <ChevronLeft size={18} />
      </button>
      <span style={{ fontSize: '0.9rem', fontWeight: 500, color: '#475569' }}>
        {pageLabel || `Page ${currentPage} of ${safeTotalPages}`}
      </span>
      <button
        type="button"
        onClick={() => !isNextDisabled && onPageChange(currentPage + 1)}
        disabled={isNextDisabled}
        className="btn-secondary"
        style={{
          padding: '0.5rem',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          opacity: isNextDisabled ? 0.45 : 1,
          cursor: isNextDisabled ? 'not-allowed' : 'pointer',
        }}
        title={nextTitle}
      >
        <ChevronRight size={18} />
      </button>
    </div>
  );
}

export default Pagination;
