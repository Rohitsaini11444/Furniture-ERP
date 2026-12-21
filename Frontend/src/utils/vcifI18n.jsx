import React, { useState, useCallback, useEffect } from 'react';

const STORAGE_KEY = 'vcif_mobile_lang';

const HI_TEXT = {
  // Status labels
  status_draft: 'जारी है',
  status_submitted: 'डाउनलोड के लिए तैयार',
  status_downloaded: 'डाउनलोड हो गया',

  // Dispatcher list page (ContainerSheets.jsx)
  all_units: 'सभी यूनिट',
  vcif_badge: 'VCIF कंटेनर निरीक्षण',
  hero_title: 'कंटेनर लोडिंग फ़ोटो',
  hero_subtitle: 'नई कंटेनर शीट शुरू करने के लिए नीचे टैप करें, स्टेप-बाय-स्टेप फ़ोटो खींचें और सीधे ऑफिस में सबमिट करें।',
  start_new_sheet: 'नई कंटेनर शीट शुरू करें',
  search_placeholder: 'कंटेनर नंबर खोजें (जैसे ECMU...)',
  tab_all: 'सभी',
  tab_in_progress: 'जारी है',
  tab_submitted: 'सबमिट हो गया',
  loading_containers: 'कंटेनर लोड हो रहे हैं...',
  no_sheets_title: 'अभी कोई कंटेनर शीट नहीं है',
  no_sheets_subtitle: 'फ़ोटो लेना शुरू करने के लिए ऊपर "नई कंटेनर शीट शुरू करें" पर टैप करें।',
  no_unit: 'कोई यूनिट नहीं',
  photos_captured: 'फ़ोटो ली गईं',
  required_count: '{done} / {total} ज़रूरी',
  continue_photos: 'फ़ोटो लेना जारी रखें',
  view_edit_photos: 'फ़ोटो देखें / बदलें',
  delete_draft: 'ड्राफ्ट हटाएं',
  delete_sheet_confirm: 'कंटेनर # {containerNo} की VCIF शीट हटाएं? सभी अपलोड की गई फ़ोटो हट जाएंगी।',
  deleted_toast: '{containerNo} हटा दिया गया',
  cannot_delete_sheet: 'यह शीट नहीं हटाई जा सकती।',
  failed_load_sheets: 'कंटेनर शीट लोड नहीं हो सकीं।',
  page_of: 'पेज {current} / {total}',
  prev_page: 'पिछला पेज',
  next_page: 'अगला पेज',

  // Create & Edit modal fields
  new_sheet_title: 'नई VCIF कंटेनर शीट',
  edit_sheet_title: 'कंटेनर विवरण बदलें',
  container_number_label: 'कंटेनर नंबर *',
  container_number_ph: 'जैसे ECMU 749554 7',
  factory_unit_label: 'फ़ैक्टरी यूनिट *',
  select_unit: 'यूनिट चुनें',
  date_label: 'तारीख़ *',
  seal_no_label: 'सील नंबर *',
  seal_no_ph: 'जैसे KLIK 21516184',
  po_no_label: 'PO नंबर *',
  po_no_ph: 'जैसे 204269',
  vehicle_no_label: 'गाड़ी / ट्रक नंबर *',
  vehicle_no_ph: 'जैसे RJ14 GB 1234',
  remarks_opt_label: 'टिप्पणी / टूट-फूट नोट (वैकल्पिक)',
  remarks_label: 'टिप्पणी',
  remarks_ph: 'कंटेनर में जंग/टूट-फूट या लोडिंग नोट...',
  cancel: 'रद्द करें',
  create_and_open: 'बनाएं और कैमरा खोलें',
  creating: 'बनाया जा रहा है...',
  save_changes: 'बदलाव सेव करें',
  saving: 'सेव हो रहा है...',

  // Validation errors
  err_container_no: 'कृपया कंटेनर नंबर लिखें।',
  err_unit: 'कृपया फ़ैक्टरी यूनिट चुनें।',
  err_date: 'कृपया तारीख़ चुनें।',
  err_seal_no: 'कृपया सील नंबर लिखें।',
  err_po_no: 'कृपया PO नंबर लिखें।',
  err_vehicle_no: 'कृपया गाड़ी / ट्रक नंबर लिखें।',
  err_create_sheet: 'कंटेनर शीट नहीं बन सकी।',
  err_update_details: 'विवरण अपडेट नहीं हो सके।',

  // Detail page (ContainerSheetDetail.jsx)
  loading_sheet: 'कंटेनर शीट लोड हो रही है...',
  cannot_open_title: 'कंटेनर शीट नहीं खुल सकी',
  cannot_open_default: 'कंटेनर शीट लोड नहीं हो सकी।',
  back_to_list: 'लिस्ट पर वापस जाएं',
  details_btn: 'विवरण',
  reopen_btn: 'दोबारा खोलें',
  inspection_progress: 'निरीक्षण प्रगति',
  required_photos_progress: '{done} / {total} ज़रूरी फ़ोटो',
  photo_saved_next: 'फ़ोटो सेव हो गई! अगला स्लॉट:',
  click_next_prefix: 'खींचें: {label}',
  all_required_done_toast: '{label} सेव हो गई! सभी ज़रूरी फ़ोटो पूरी हो गईं।',
  upload_failed: 'अपलोड नहीं हो सका। कृपया दोबारा कोशिश करें।',
  delete_photo_confirm: '"{label}" की फ़ोटो हटाएं?',
  removed_toast: '{label} हटा दी गई',
  could_not_remove_photo: 'फ़ोटो नहीं हटाई जा सकी।',
  opt_badge: 'वैकल्पिक',
  tap_to_click: 'फ़ोटो खींचें',
  retake: 'दोबारा लें',
  delete_photo_title: 'फ़ोटो हटाएं',
  pick_from_gallery: 'गैलरी से चुनें',
  prev_step: '← पिछला स्टेप',
  next_step: 'अगला स्टेप',
  all_required_done_bar: 'सभी {total} ज़रूरी फ़ोटो पूरी हो गईं!',
  saved_auto_erp: 'ERP में अपने आप सेव हो गया',
  submitted_to_office: 'ऑफिस ERP में सबमिट हो गया',
  done_and_submit: 'पूरा हुआ और सबमिट करें',
  submitting: 'सबमिट हो रहा है...',
  submitted_badge: 'सबमिट हो गया',
  submit_incomplete_confirm: '{total} में से {done} ज़रूरी फ़ोटो अपलोड हुई हैं। क्या आप वाकई यह कंटेनर शीट ऑफिस में सबमिट करना चाहते हैं?',
  submitted_toast: 'सबमिट हो गया! ऑफिस ERP अब VCIF Excel डाउनलोड कर सकता है।',
  failed_submit: 'शीट सबमिट नहीं हो सकी।',
  reopened_toast: 'फ़ोटो बदलने के लिए शीट दोबारा खोल दी गई।',
  failed_reopen: 'शीट दोबारा नहीं खोली जा सकी।',
  details_updated_toast: 'कंटेनर विवरण अपडेट हो गए।',
  seal_short: 'सील:',
  po_short: 'PO:',
  pi_short: 'PI:',

  // Capture review overlay & lightbox
  review_photo: 'फ़ोटो जांचें',
  delete_retake: 'हटाएं / दोबारा लें',
  save_and_next: 'सेव करें और आगे बढ़ें',
  saving_photo: 'फ़ोटो सेव हो रही है...',
  close: 'बंद करें',
};

const HI_SECTIONS = {
  overview: {
    short_title: '1. कंटेनर ओवरव्यू',
    instruction: 'लोडिंग से पहले कंटेनर को बाहर से और खाली अंदर से जंग या टूट-फूट के लिए जाँचें।',
  },
  floor_moisture: {
    short_title: '2. फ़र्श की नमी',
    instruction: 'अलग-अलग लकड़ी के तख्तों पर मीटर से 8 रीडिंग लें (अधिकतम 16%)।',
  },
  polysheet: {
    short_title: '3. पॉलीशीट',
    instruction: 'कंटेनर की सभी अंदरूनी दीवारों, छत और फ़र्श को पॉलीशीट से ढकें — कोई गैप नहीं होना चाहिए।',
  },
  desiccant: {
    short_title: '4. डेसीकेंट बैग',
    instruction: 'कैल्शियम आधारित डेसीकेंट बैग (1 किलो × 12 बैग) साफ़ तरीके से लटकाएं।',
  },
  carton_stacking: {
    short_title: '5. कार्टन स्टैकिंग',
    instruction: '25%, 50%, 100% स्टफिंग और अंत में बंद गेट (Gate Closed) की फ़ोटो लें।',
  },
};

const HI_SLOTS = {
  overview_left: 'कंटेनर बाईं तरफ',
  overview_right: 'कंटेनर दाईं तरफ',
  overview_gate: 'कंटेनर गेट',
  overview_gate_open: 'गेट खुला (खाली अंदर से)',
  floor_moisture_1: 'फ़ोटो 1',
  floor_moisture_2: 'फ़ोटो 2',
  floor_moisture_3: 'फ़ोटो 3',
  floor_moisture_4: 'फ़ोटो 4',
  floor_moisture_5: 'फ़ोटो 5',
  floor_moisture_6: 'फ़ोटो 6',
  floor_moisture_7: 'फ़ोटो 7',
  floor_moisture_8: 'फ़ोटो 8',
  polysheet_front: 'सामने का शॉट',
  polysheet_left: 'तिरछा बायाँ शॉट',
  polysheet_right: 'तिरछा दायाँ शॉट',
  polysheet_top: 'ऊपर का शॉट',
  desiccant_1: 'फ़ोटो 1',
  desiccant_2: 'फ़ोटो 2',
  desiccant_3: 'फ़ोटो 3',
  desiccant_4: 'फ़ोटो 4',
  stacking_25: '25% स्टफिंग',
  stacking_50: '50% स्टफिंग',
  stacking_100: '100% स्टफिंग',
  stacking_gate_closed: 'गेट बंद',
};

function interpolate(template, vars) {
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (_, k) => (vars[k] !== undefined ? String(vars[k]) : ''));
}

export function getStoredVcifLang() {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'hi' ? 'hi' : 'en';
  } catch {
    return 'en';
  }
}

export function useVcifLang() {
  const [lang, setLangState] = useState(getStoredVcifLang);

  const setLang = useCallback((nextLang) => {
    const normalized = nextLang === 'hi' ? 'hi' : 'en';
    setLangState(normalized);
    try {
      localStorage.setItem(STORAGE_KEY, normalized);
    } catch {
      // Ignore storage errors (e.g. private browsing restrictions)
    }
  }, []);

  useEffect(() => {
    const onStorage = (e) => {
      if (e.key === STORAGE_KEY) {
        setLangState(e.newValue === 'hi' ? 'hi' : 'en');
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const isHindi = lang === 'hi';

  const tr = useCallback((key, fallback, vars, enabled = true) => {
    const template = enabled && isHindi && HI_TEXT[key] ? HI_TEXT[key] : fallback;
    return interpolate(template, vars);
  }, [isHindi]);

  const trSection = useCallback((section, field, enabled = true) => {
    if (!section) return '';
    if (enabled && isHindi && HI_SECTIONS[section.key]?.[field]) {
      return HI_SECTIONS[section.key][field];
    }
    return section[field] || '';
  }, [isHindi]);

  const trSlot = useCallback((slot, enabled = true) => {
    if (!slot) return '';
    if (enabled && isHindi && HI_SLOTS[slot.key]) {
      return HI_SLOTS[slot.key];
    }
    return slot.label || '';
  }, [isHindi]);

  return { lang, setLang, isHindi, tr, trSection, trSlot };
}

export function VcifLangToggle({ lang, onChange, tone = 'dark' }) {
  const isLightOnTeal = tone === 'teal';
  const wrapStyle = isLightOnTeal
    ? {
        display: 'inline-flex',
        alignItems: 'center',
        background: 'rgba(255,255,255,0.2)',
        border: '1px solid rgba(255,255,255,0.35)',
        borderRadius: '999px',
        padding: '2px',
        gap: '2px',
        flexShrink: 0,
      }
    : {
        display: 'inline-flex',
        alignItems: 'center',
        background: '#f1f5f9',
        border: '1px solid #cbd5e1',
        borderRadius: '999px',
        padding: '2px',
        gap: '2px',
        flexShrink: 0,
      };

  const btnStyle = (active) => ({
    border: 'none',
    borderRadius: '999px',
    padding: '3px 9px',
    fontSize: '0.73rem',
    fontWeight: 800,
    cursor: 'pointer',
    lineHeight: 1.3,
    transition: 'all 0.15s ease',
    background: active ? (isLightOnTeal ? '#ffffff' : '#0d9488') : 'transparent',
    color: active ? (isLightOnTeal ? '#0f766e' : '#ffffff') : (isLightOnTeal ? '#ffffff' : '#475569'),
  });

  return (
    <div style={wrapStyle} role="group" aria-label="Language toggle">
      <button
        type="button"
        onClick={() => onChange('en')}
        style={btnStyle(lang === 'en')}
      >
        EN
      </button>
      <button
        type="button"
        onClick={() => onChange('hi')}
        style={btnStyle(lang === 'hi')}
      >
        हिंदी
      </button>
    </div>
  );
}
