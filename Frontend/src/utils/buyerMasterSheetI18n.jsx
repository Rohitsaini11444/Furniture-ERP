import React, { useCallback } from 'react';
import { useVcifLang, VcifLangToggle } from './vcifI18n';

const HI_TEXT = {
  // Status labels
  status_draft: 'जारी है',
  status_submitted: 'डाउनलोड के लिए तैयार',
  status_revised: 'बदलाव तैयार (Revised)',
  status_downloaded: 'डाउनलोड हो गया',

  // Tab Switcher (shared mobile dispatcher bar)
  tab_vcif: 'VCIF कंटेनर',
  tab_buyer_master: 'बायर मास्टर',

  // List page
  badge: 'बायर मास्टर शीट',
  hero_title: 'ब्रांड PPT फ़ोटो',
  start_new_sheet: 'शुरू करें',
  search_placeholder: 'बायर या PO नंबर खोजें...',
  tab_all: 'सभी',
  tab_in_progress: 'जारी',
  tab_submitted: 'तैयार',
  tab_revised: 'बदलाव',
  loading_sheets: 'बायर मास्टर शीट लोड हो रही हैं...',
  no_sheets_title: 'अभी कोई बायर मास्टर शीट नहीं है',
  no_sheets_subtitle: 'फ़ोटो अपलोड शुरू करने के लिए ऊपर "+ शुरू करें" पर टैप करें।',
  no_unit: 'कोई यूनिट नहीं',
  photos_label: '{count} फ़ोटो',
  po_slides_label: '{count} PO स्लाइड',
  continue_photos: 'फ़ोटो लेना जारी रखें',
  view_edit_photos: 'फ़ोटो देखें / बदलें',
  delete_draft: 'ड्राफ्ट हटाएं',
  delete_sheet_confirm: '"{buyer}" की बायर मास्टर शीट हटाएं? सभी PO और फ़ोटो हट जाएंगी।',
  deleted_toast: 'शीट हटा दी गई',
  cannot_delete_sheet: 'यह शीट नहीं हटाई जा सकती।',
  failed_load_sheets: 'बायर मास्टर शीट लोड नहीं हो सकीं।',
  page_of: 'पेज {current} / {total}',
  prev_page: 'पिछला पेज',
  next_page: 'अगला पेज',

  // Create & Edit modal
  new_sheet_title: 'नई बायर मास्टर शीट',
  edit_sheet_title: 'शीट विवरण बदलें',
  buyer_label: 'बायर चुनें *',
  select_buyer: 'बायर चुनें',
  factory_unit_label: 'फ़ैक्टरी यूनिट *',
  select_unit: 'यूनिट चुनें',
  date_label: 'तारीख़ *',
  po_numbers_label: 'PO नंबर * (हर PO = 1 स्लाइड)',
  po_number_ph: 'जैसे 790654',
  add_another_po: '+ एक और PO जोड़ें',
  remarks_opt_label: 'टिप्पणी (वैकल्पिक)',
  remarks_ph: 'कोई विशेष नोट...',
  cancel: 'रद्द करें',
  create_and_open: 'बनाएं और फ़ोटो खोलें',
  creating: 'बनाया जा रहा है...',
  save_changes: 'बदलाव सेव करें',
  saving: 'सेव हो रहा है...',

  // Validation errors
  err_buyer: 'कृपया बायर चुनें।',
  err_unit: 'कृपया फ़ैक्टरी यूनिट चुनें।',
  err_date: 'कृपया तारीख़ चुनें।',
  err_po: 'कृपया कम से कम एक PO नंबर लिखें।',
  err_create: 'बायर मास्टर शीट नहीं बन सकी।',
  err_update: 'विवरण अपडेट नहीं हो सके।',

  // Detail page
  loading_sheet: 'बायर मास्टर शीट लोड हो रही है...',
  cannot_open_title: 'बायर मास्टर शीट नहीं खुल सकी',
  cannot_open_default: 'शीट लोड नहीं हो सकी।',
  back_to_list: 'लिस्ट पर वापस जाएं',
  details_btn: 'विवरण',
  reopen_btn: 'दोबारा खोलें',
  add_po_btn: '+ PO जोड़ें',
  add_po_title: 'नया PO जोड़ें (नई स्लाइड)',
  edit_po_title: 'PO नंबर बदलें',
  po_input_prompt: 'PO नंबर लिखें:',
  delete_po_confirm: 'PO # {po} और इसकी सभी फ़ोटो हटाएं?',
  cannot_delete_last_po: 'कम से कम एक PO रखना ज़रूरी है।',
  take_photo: 'कैमरे से फ़ोटो लें',
  pick_gallery: 'गैलरी से चुनें (एक से ज़्यादा)',
  no_photos_step: 'इस स्टेप में अभी कोई फ़ोटो नहीं है।',
  uploaded_count: '{count} फ़ोटो अपलोड हुईं',
  move_to_label: 'बदलें:',
  prev_step: '← पिछला स्टेप',
  next_step: 'अगला स्टेप',
  next_po_slide: 'अगला PO स्लाइड →',
  total_photos_bar: 'कुल {photos} फ़ोटो ({pos} PO स्लाइड)',
  saved_auto_erp: 'ERP में अपने आप सेव हो गया',
  submitted_to_office: 'ऑफिस ERP में सबमिट हो गया',
  done_and_submit: 'पूरा हुआ और सबमिट करें',
  submitting: 'सबमिट हो रहा है...',
  submitted_badge: 'सबमिट हो गया',
  submit_confirm: 'सभी {pos} PO में कुल {photos} फ़ोटो अपलोड हुई हैं। क्या आप यह शीट ऑफिस में सबमिट करना चाहते हैं?',
  submitted_toast: 'सबमिट हो गया! ऑफिस ERP अब ब्रांड PPT डाउनलोड कर सकता है।',
  upload_success_toast: '{count} फ़ोटो सेव हो गई!',
  upload_failed: 'अपलोड नहीं हो सका। कृपया दोबारा कोशिश करें।',
  delete_photo_confirm: 'यह फ़ोटो हटाएं?',
  deleted_photo_toast: 'फ़ोटो हटा दी गई',
  reopened_toast: 'फ़ोटो बदलने के लिए शीट दोबारा खोल दी गई।',
  details_updated_toast: 'विवरण अपडेट हो गए।',
  review_photo: 'फ़ोटो जांचें',
  delete_retake: 'हटाएं / दोबारा लें',
  save_photo: 'फ़ोटो सेव करें',
  saving_photo: 'फ़ोटो सेव हो रही है...',
  close: 'बंद करें',
  slide_cover_label: 'स्लाइड 1: कवर पेज',
  slide_num_label: 'स्लाइड {num}',
  m_cat_whole: '1. आइटम',
  m_cat_tags: '2. टैग',
  m_cat_seal: '3. सील',
  m_cat_carton: '4. कार्टन',
  m_hint_whole: 'पूरे आइटम की फ़ोटो',
  m_hint_tags: 'टैग, लेबल, पाउच और फेल्ट पैड',
  m_hint_seal: 'ग्रीन सील आगे और पीछे',
  m_hint_carton: 'पॉलीबैग, कार्टन, बारकोड और शिपिंग मार्क',
  pick_gallery_short: 'गैलरी',
  prev_step_short: '← पिछला',
  next_step_short: 'अगला',
  next_po_short: 'अगला PO →',
  photos_word: 'फ़ोटो',
  submit_short: 'सबमिट',
  save_draft: 'ड्राफ्ट सेव',
  draft_saved_toast: 'ड्राफ्ट में सेव हो गया — बाकी फ़ोटो बाद में जोड़ सकते हैं।',
  missing_photos_title: 'कुछ फ़ोटो बाकी हैं',
  missing_photos_hint: 'सबमिट करने से पहले हर PO में चारों सेक्शन की कम से कम 1 फ़ोटो जोड़ें। टैप करके सीधे खोलें:',
  uploading_progress: '{done} / {total} अपलोड हो रही हैं...',
  close_short: 'ठीक है',
  revise_btn: 'बदलाव करें',
  submit_revision: 'बदलाव सबमिट',
  revision_modal_title: 'बदलाव सबमिट करें (Rev #{num})',
  revision_note_label: 'क्या बदला गया? (वैकल्पिक)',
  revision_note_ph: 'जैसे QC के अनुसार ग्रीन सील फ़ोटो बदली',
  revision_editing_banner: 'Rev #{num} में बदलाव हो रहे हैं — पूरा होने पर "बदलाव सबमिट" दबाएं।',
  revised_toast: 'बदलाव (Rev #{num}) सबमिट हो गए! ऑफिस को नया नोटिस मिल गया।',
  reopen_revise_toast: 'बदलाव के लिए खोला गया — फ़ोटो बदलकर "बदलाव सबमिट" दबाएं।',
  editing_rev_short: 'Rev #{num} में बदलाव',
  item_word: 'आइटम',
  add_item_title: 'नया आइटम जोड़ें (नई स्लाइड)',
  edit_item_title: 'आइटम का नाम बदलें',
  item_name_label: 'आइटम का नाम *',
  next_item_short: 'अगला आइटम →',
  cannot_delete_last_item: 'हर PO में कम से कम एक आइटम रहना ज़रूरी है।',
  delete_item_confirm: 'PO # {po} से "{item}" और इसकी सभी फ़ोटो हटाएं?',
};

const HI_CATEGORIES = {
  whole_item: {
    short_title: '1. पूरा आइटम',
    title: 'पूरे आइटम की फ़ोटो',
    instruction: 'सबसे पहले पूरे प्रोडक्ट / आइटम की साफ़ फ़ोटो लें।',
  },
  tags_stickers: {
    short_title: '2. टैग और स्टिकर',
    title: 'आइटम पर लगे टैग और स्टिकर',
    instruction: 'हैंग टैग (आगे और पीछे), चेतावनी टैग, केयर/लॉ लेबल, कपड़े के स्टिकर, पाउच और फेल्ट पैड की फ़ोटो लें।',
  },
  green_seal: {
    short_title: '3. ग्रीन सील',
    title: 'ग्रीन सील की फ़ोटो',
    instruction: 'ग्रीन सील टैग के आगे और पीछे की साफ़ फ़ोटो लें।',
  },
  carton_stickers: {
    short_title: '4. कार्टन और स्टिकर',
    title: 'कार्टन और उस पर लगे स्टिकर',
    instruction: 'पॉलीबैग स्टिकर, मास्टर कार्टन, प्राइस/बारकोड स्टिकर और कार्टन शिपिंग मार्क लेबल की फ़ोटो लें।',
  },
};

function interpolate(template, vars) {
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (_, k) => (vars[k] !== undefined ? String(vars[k]) : ''));
}

export function useBuyerMasterSheetLang() {
  const { lang, setLang, isHindi } = useVcifLang();

  const tr = useCallback((key, fallback, vars, enabled = true) => {
    const template = enabled && isHindi && HI_TEXT[key] ? HI_TEXT[key] : fallback;
    return interpolate(template, vars);
  }, [isHindi]);

  const trCategory = useCallback((cat, field, enabled = true) => {
    if (!cat) return '';
    if (enabled && isHindi && HI_CATEGORIES[cat.key]?.[field]) {
      return HI_CATEGORIES[cat.key][field];
    }
    return cat[field] || '';
  }, [isHindi]);

  return { lang, setLang, isHindi, tr, trCategory };
}

export { VcifLangToggle };
