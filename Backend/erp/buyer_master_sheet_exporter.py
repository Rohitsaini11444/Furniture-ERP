"""
Buyer Master Sheet (Brand PPT) PowerPoint (.pptx) generator.

Matches the exact clean white 16:9 design of the reference Brand PPT:
- Slide 1: Pure white background, centered black sans-serif text:
    Buyer – {Buyer Name}
    PO # {PO1} & {PO2}

    Brand PPT
- Slide 2..N (one slide per PO): Pure white background, NO text/header/borders,
  justified aspect-ratio-preserving photo collage in exact canonical order:
    1. Whole Item Image
    2. Tags & Stickers on Item
    3. Green Seal Images
    4. Carton & Its Stickers
"""

from io import BytesIO
import os

from PIL import Image as PILImage, ImageOps
from pptx import Presentation
from pptx.dml.color import RGBColor
from pptx.enum.text import MSO_ANCHOR, PP_ALIGN
from pptx.util import Inches, Pt

from .buyer_master_sheet_constants import BUYER_MASTER_SHEET_CATEGORY_ORDER

SLIDE_W = 13.333
SLIDE_H = 7.5
MARGIN_X = 0.20
MARGIN_Y = 0.14
GAP_X = 0.10
GAP_Y = 0.10


def format_po_numbers_text(po_numbers):
    """Formats a list of PO strings as 'PO # 790654' / 'PO # 790654 & 790669' / 'PO # A, B & C'."""
    cleaned = [str(p).strip() for p in (po_numbers or []) if str(p).strip()]
    if not cleaned:
        return "PO # -"
    if len(cleaned) == 1:
        return f"PO # {cleaned[0]}"
    if len(cleaned) == 2:
        return f"PO # {cleaned[0]} & {cleaned[1]}"
    return f"PO # {', '.join(cleaned[:-1])} & {cleaned[-1]}"


def _prepare_image_stream(photo_obj, max_dim=1600):
    """
    Loads a photo from a Django ImageField/path/bytes, fixes EXIF orientation,
    converts to RGB JPEG, and returns (BytesIO, aspect_ratio) or (None, None).
    """
    raw_source = None
    if hasattr(photo_obj, 'image') and photo_obj.image:
        try:
            path = photo_obj.image.path
            if path and os.path.exists(path):
                raw_source = path
        except Exception:
            pass
        if raw_source is None:
            try:
                photo_obj.image.open('rb')
                raw_source = BytesIO(photo_obj.image.read())
                photo_obj.image.close()
            except Exception:
                return None, None
    elif isinstance(photo_obj, (str, os.PathLike)) and os.path.exists(photo_obj):
        raw_source = photo_obj
    elif isinstance(photo_obj, bytes):
        raw_source = BytesIO(photo_obj)
    elif hasattr(photo_obj, 'read'):
        data = photo_obj.read()
        if hasattr(photo_obj, 'seek'):
            photo_obj.seek(0)
        raw_source = BytesIO(data)

    if raw_source is None:
        return None, None

    try:
        pil_img = PILImage.open(raw_source)
        pil_img = ImageOps.exif_transpose(pil_img)
        if pil_img.mode in ('RGBA', 'LA') or (pil_img.mode == 'P' and 'transparency' in pil_img.info):
            rgba = pil_img.convert('RGBA')
            bg = PILImage.new('RGB', rgba.size, (255, 255, 255))
            bg.paste(rgba, mask=rgba.split()[3])
            pil_img = bg
        elif pil_img.mode != 'RGB':
            pil_img = pil_img.convert('RGB')
        if pil_img.width <= 0 or pil_img.height <= 0:
            return None, None
        if max(pil_img.width, pil_img.height) > max_dim:
            pil_img.thumbnail((max_dim, max_dim), PILImage.Resampling.LANCZOS)
        aspect_ratio = float(pil_img.width) / float(pil_img.height)
        buf = BytesIO()
        pil_img.save(buf, format='JPEG', quality=88, optimize=True)
        buf.seek(0)
        return buf, aspect_ratio
    except Exception:
        return None, None


def _pack_rows_for_height(aspect_ratios, usable_w, gap_x, target_h):
    """Packs ordered image indices left-to-right into rows at target_h."""
    rows = []
    current_row = []
    current_w = 0.0
    max_row_w = usable_w * 1.05

    for idx, ar in enumerate(aspect_ratios):
        w = ar * target_h
        next_w = current_w + (gap_x if current_row else 0.0) + w
        if current_row and next_w > max_row_w:
            rows.append(current_row)
            current_row = [idx]
            current_w = w
        else:
            current_row.append(idx)
            current_w = next_w

    if current_row:
        rows.append(current_row)
    return rows


def _compute_row_layout(aspect_ratios, usable_w, usable_h, gap_x=GAP_X, gap_y=GAP_Y):
    """
    Computes justified, horizontally centered row layout preserving exact aspect ratios
    and strict image order for ANY photo count (1 to 30+).

    For ~13-15 mixed portrait/landscape images (like the reference Brand PPT),
    this naturally produces edge-to-edge top rows (e.g. 6 + 6) and a centered
    bottom row (e.g. 2) on a pure white 16:9 canvas with zero clipping or overlap.

    Returns list of rows, where each row is a list of (img_idx, left, top, width, height) in inches.
    """
    n = len(aspect_ratios)
    if n == 0:
        return []

    if n == 1:
        ar = aspect_ratios[0]
        h = min(usable_h, usable_w / ar)
        w = h * ar
        left = MARGIN_X + (usable_w - w) / 2.0
        top = MARGIN_Y + (usable_h - h) / 2.0
        return [[(0, left, top, w, h)]]

    def _layout_for_target_h(target_h):
        rows = _pack_rows_for_height(aspect_ratios, usable_w, gap_x, target_h)
        row_heights = []
        for r_idx, row in enumerate(rows):
            sum_ar = sum(aspect_ratios[i] for i in row)
            row_gaps = gap_x * (len(row) - 1)
            fit_h = (usable_w - row_gaps) / sum_ar if sum_ar > 0 else target_h
            is_last = (r_idx == len(rows) - 1)
            if len(rows) > 1 and is_last and fit_h > target_h * 1.15:
                # Keep partial final row compact & balanced rather than blown up huge
                h = target_h * 0.96
            else:
                # Gently cap expansion while letting full rows fill edge-to-edge
                h = min(fit_h, target_h * 1.12)
            row_heights.append(max(0.2, h))
        total_h = sum(row_heights) + gap_y * (len(rows) - 1)
        return rows, row_heights, total_h

    # Binary search largest target_h that packs all photos cleanly within usable_h
    lo, hi = 0.25, usable_h
    best_rows, best_heights, best_total_h = _layout_for_target_h(lo)

    for _ in range(32):
        mid = (lo + hi) / 2.0
        rows, heights, total_h = _layout_for_target_h(mid)
        if total_h <= usable_h:
            best_rows, best_heights, best_total_h = rows, heights, total_h
            lo = mid
        else:
            hi = mid

    # Final safety scale if rounding/aspect edge case pushed height past usable_h
    total_gaps_y = gap_y * (len(best_rows) - 1)
    available_img_h = max(0.2, usable_h - total_gaps_y)
    sum_row_h = sum(best_heights)
    if sum_row_h > available_img_h and sum_row_h > 0:
        scale = available_img_h / sum_row_h
        best_heights = [h * scale for h in best_heights]
        best_total_h = sum(best_heights) + total_gaps_y

    # Also ensure no individual row exceeds usable_w
    placements = []
    cur_top = MARGIN_Y + max(0.0, (usable_h - best_total_h) / 2.0)

    for row, row_h in zip(best_rows, best_heights):
        sum_ar = sum(aspect_ratios[i] for i in row)
        row_gaps = gap_x * (len(row) - 1)
        natural_w = sum_ar * row_h + row_gaps
        effective_h = row_h
        if natural_w > usable_w and sum_ar > 0:
            effective_h = max(0.15, (usable_w - row_gaps) / sum_ar)
            natural_w = sum_ar * effective_h + row_gaps

        cur_left = MARGIN_X + max(0.0, (usable_w - natural_w) / 2.0)
        row_top = cur_top + (row_h - effective_h) / 2.0
        row_items = []
        for idx in row:
            w = aspect_ratios[idx] * effective_h
            row_items.append((idx, cur_left, row_top, w, effective_h))
            cur_left += w + gap_x
        placements.append(row_items)
        cur_top += row_h + gap_y

    return placements


def _set_pure_white_background(slide):
    bg = slide.background
    fill = bg.fill
    fill.solid()
    fill.fore_color.rgb = RGBColor(255, 255, 255)


def _add_cover_slide(prs, blank_layout, buyer_name, po_numbers):
    slide = prs.slides.add_slide(blank_layout)
    _set_pure_white_background(slide)

    buyer_line = f"Buyer \u2013 {(buyer_name or '').strip() or 'Buyer'}"
    po_line = format_po_numbers_text(po_numbers)

    # Adapt font size gracefully only if Buyer name or PO list is unusually long
    total_chars = len(buyer_line) + len(po_line)
    if total_chars > 95 or len(po_numbers or []) >= 6:
        font_size = Pt(42)
    elif total_chars > 65 or len(po_numbers or []) >= 4:
        font_size = Pt(50)
    else:
        font_size = Pt(60)

    textbox = slide.shapes.add_textbox(
        Inches(1.15),
        Inches(0.75),
        Inches(SLIDE_W - 2.30),
        Inches(SLIDE_H - 1.50),
    )
    tf = textbox.text_frame
    tf.word_wrap = True
    tf.vertical_anchor = MSO_ANCHOR.MIDDLE
    tf.margin_left = Inches(0.1)
    tf.margin_right = Inches(0.1)
    tf.margin_top = Inches(0.1)
    tf.margin_bottom = Inches(0.1)

    black = RGBColor(0, 0, 0)
    font_name = "Calibri"

    p_buyer = tf.paragraphs[0]
    p_buyer.text = buyer_line
    p_buyer.alignment = PP_ALIGN.CENTER
    p_buyer.font.name = font_name
    p_buyer.font.size = font_size
    p_buyer.font.bold = False
    p_buyer.font.color.rgb = black
    p_buyer.space_after = Pt(6)

    p_po = tf.add_paragraph()
    p_po.text = po_line
    p_po.alignment = PP_ALIGN.CENTER
    p_po.font.name = font_name
    p_po.font.size = font_size
    p_po.font.bold = False
    p_po.font.color.rgb = black
    p_po.space_after = Pt(48)

    p_brand = tf.add_paragraph()
    p_brand.text = "Brand PPT"
    p_brand.alignment = PP_ALIGN.CENTER
    p_brand.font.name = font_name
    p_brand.font.size = font_size
    p_brand.font.bold = False
    p_brand.font.color.rgb = black


def _add_po_collage_slide(prs, blank_layout, po_number, ordered_photos):
    slide = prs.slides.add_slide(blank_layout)
    _set_pure_white_background(slide)

    prepared = []
    for photo_obj in ordered_photos:
        stream, ar = _prepare_image_stream(photo_obj)
        if stream is not None and ar is not None and ar > 0:
            prepared.append((stream, ar))

    if not prepared:
        box = slide.shapes.add_textbox(Inches(1.0), Inches(3.1), Inches(SLIDE_W - 2.0), Inches(1.2))
        tf = box.text_frame
        tf.word_wrap = True
        p = tf.paragraphs[0]
        p.text = f"No photos uploaded for PO # {po_number}" if po_number else "No photos uploaded"
        p.alignment = PP_ALIGN.CENTER
        p.font.name = "Calibri"
        p.font.size = Pt(24)
        p.font.color.rgb = RGBColor(100, 116, 139)
        return

    usable_w = SLIDE_W - (2.0 * MARGIN_X)
    usable_h = SLIDE_H - (2.0 * MARGIN_Y)
    aspect_ratios = [ar for _, ar in prepared]
    rows = _compute_row_layout(aspect_ratios, usable_w, usable_h, gap_x=GAP_X, gap_y=GAP_Y)

    for row in rows:
        for idx, left, top, w, h in row:
            img_stream, _ = prepared[idx]
            img_stream.seek(0)
            slide.shapes.add_picture(
                img_stream,
                Inches(left),
                Inches(top),
                width=Inches(w),
                height=Inches(h),
            )


def generate_buyer_master_sheet_pptx_bytes(sheet):
    """
    Generates the exact-design Brand PPT (.pptx) bytes for a BuyerMasterSheet instance.
    Slide 1: White cover slide (Buyer – Name / PO # ... / Brand PPT)
    Slides 2..N: One pure-white photo collage slide per PO Item, in order:
                 PO1-Item1, PO1-Item2, PO2-Item1, PO2-Item2, ...
                 Images on each slide are ordered strictly as:
                 whole_item -> tags_stickers -> green_seal -> carton_stickers
    """
    prs = Presentation()
    prs.slide_width = Inches(SLIDE_W)
    prs.slide_height = Inches(SLIDE_H)
    blank_layout = prs.slide_layouts[6]

    buyer_name = sheet.buyer.name if sheet.buyer_id and sheet.buyer else ""
    pos = list(sheet.pos.all().order_by('sequence_order', 'created_at'))
    po_numbers = [po.po_number for po in pos if (po.po_number or '').strip()]

    _add_cover_slide(prs, blank_layout, buyer_name, po_numbers)

    for po in pos:
        items = list(po.items.all().order_by('sequence_order', 'created_at')) if hasattr(po, 'items') else []
        if items:
            for item in items:
                photos = list(item.photos.all())
                photos.sort(
                    key=lambda p: (
                        BUYER_MASTER_SHEET_CATEGORY_ORDER.get(p.category, 99),
                        p.sequence_order,
                        p.captured_at,
                    )
                )
                slide_label = f"{po.po_number} ({item.item_name})" if po.po_number else item.item_name
                _add_po_collage_slide(prs, blank_layout, slide_label, photos)
        else:
            photos = list(po.photos.all())
            photos.sort(
                key=lambda p: (
                    BUYER_MASTER_SHEET_CATEGORY_ORDER.get(p.category, 99),
                    p.sequence_order,
                    p.captured_at,
                )
            )
            _add_po_collage_slide(prs, blank_layout, po.po_number, photos)

    buf = BytesIO()
    prs.save(buf)
    return buf.getvalue()
