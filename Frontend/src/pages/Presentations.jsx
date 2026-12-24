import React from 'react';
import { useSearchParams } from 'react-router-dom';
import { FileSpreadsheet, Layers } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useVcifLang } from '../utils/vcifI18n';
import ContainerSheets from './ContainerSheets';
import BuyerMasterSheets from './BuyerMasterSheets';

export default function Presentations() {
  const { isDispatcher } = useAuth();
  const { tr } = useVcifLang();
  const [searchParams, setSearchParams] = useSearchParams();

  const rawTab = (searchParams.get('tab') || '').toLowerCase();
  const activeTab = rawTab === 'buyer-master' || rawTab === 'brand-ppt' ? 'buyer-master' : 'vcif';

  const setTab = (nextTab) => {
    setSearchParams({ tab: nextTab }, { replace: true });
  };

  return (
    <div style={{ maxWidth: isDispatcher ? '540px' : '1360px', margin: '0 auto' }}>
      {/* Unified Tab Switcher */}
      <div
        style={{
          display: isDispatcher ? 'grid' : 'inline-flex',
          gridTemplateColumns: isDispatcher ? '1fr 1fr' : undefined,
          gap: '0.4rem',
          background: '#e2e8f0',
          padding: '4px',
          borderRadius: '14px',
          marginTop: isDispatcher ? 0 : '0.75rem',
          marginBottom: isDispatcher ? '0.9rem' : '0.5rem',
          width: isDispatcher ? '100%' : 'auto',
          boxSizing: 'border-box',
        }}
      >
        <button
          type="button"
          onClick={() => setTab('vcif')}
          style={{
            padding: isDispatcher ? '0.62rem 0.5rem' : '0.6rem 1.25rem',
            borderRadius: '10px',
            border: 'none',
            background: activeTab === 'vcif' ? '#ffffff' : 'transparent',
            color: activeTab === 'vcif' ? '#0f766e' : '#475569',
            fontWeight: activeTab === 'vcif' ? 800 : 700,
            fontSize: isDispatcher ? '0.84rem' : '0.88rem',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '6px',
            cursor: 'pointer',
            whiteSpace: 'nowrap',
            boxShadow: activeTab === 'vcif' ? '0 2px 6px rgba(15,23,42,0.08)' : 'none',
            transition: 'all 0.15s ease',
          }}
        >
          <FileSpreadsheet size={16} />
          {isDispatcher ? tr('tab_vcif', 'VCIF Container') : 'VCIF Container Sheets'}
        </button>

        <button
          type="button"
          onClick={() => setTab('buyer-master')}
          style={{
            padding: isDispatcher ? '0.62rem 0.5rem' : '0.6rem 1.25rem',
            borderRadius: '10px',
            border: 'none',
            background: activeTab === 'buyer-master' ? '#ffffff' : 'transparent',
            color: activeTab === 'buyer-master' ? '#4f46e5' : '#475569',
            fontWeight: activeTab === 'buyer-master' ? 800 : 700,
            fontSize: isDispatcher ? '0.84rem' : '0.88rem',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '6px',
            cursor: 'pointer',
            whiteSpace: 'nowrap',
            boxShadow: activeTab === 'buyer-master' ? '0 2px 6px rgba(15,23,42,0.08)' : 'none',
            transition: 'all 0.15s ease',
          }}
        >
          <Layers size={16} />
          {isDispatcher ? tr('tab_buyer_master', 'Buyer Master') : 'Buyer Master Sheets (Brand PPT)'}
        </button>
      </div>

      {activeTab === 'vcif' ? <ContainerSheets embedded={true} /> : <BuyerMasterSheets embedded={true} />}
    </div>
  );
}
