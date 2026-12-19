"""
VCIF Container Inspection Sheet Excel (.xlsx) generator.
Produces the exact 3-sheet workbook:
  1. 'Container Inspection images' — 5 inspection sections with centered, EXIF-corrected images
  2. '10 Point checklist' — fixed inspection checklist with Seal No., Container No., PO No. & Date
  3. 'Help Sheet' — fixed reference guide & container floor moisture diagram
"""
import io
import os
import tempfile

import openpyxl
from openpyxl.cell.rich_text import CellRichText, TextBlock
from openpyxl.cell.text import InlineFont
from openpyxl.drawing.image import Image as OpenpyxlImage
from openpyxl.drawing.spreadsheet_drawing import AnchorMarker, OneCellAnchor
from openpyxl.drawing.xdr import XDRPositiveSize2D
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import coordinate_to_tuple, get_column_letter
from PIL import Image as PILImage
from PIL import ImageOps

from .vcif_constants import VCIF_SECTIONS, VCIF_DEFAULT_CARRIER


ASSETS_DIR = os.path.join(os.path.dirname(__file__), 'assets')
HELP_FLOOR_DIAGRAM_PATH = os.path.join(ASSETS_DIR, 'vcif_help_floor_moisture.jpg')
TEN_POINT_DIAGRAM_PATH = os.path.join(ASSETS_DIR, 'vcif_10point_container_diagram.png')
TEN_POINT_CHECKMARK_PATH = os.path.join(ASSETS_DIR, 'vcif_checkmark.png')
TEN_POINT_SIGNATORY_PATH = os.path.join(ASSETS_DIR, 'vcif_authorized_signatory.png')

# Max pixel bounding box inside a column width=46.33 (~352px) x row height=219pt (~292px)
MAX_SLOT_IMG_WIDTH_PX = 318
MAX_SLOT_IMG_HEIGHT_PX = 266


def _add_centered_image(ws, cell_address, xl_img):
    """Embed `xl_img` centered inside `cell_address` using OneCellAnchor EMUs."""
    row_idx, col_idx = coordinate_to_tuple(cell_address)
    col_letter = get_column_letter(col_idx)

    anchor_row = row_idx - 1
    anchor_col = col_idx - 1

    row_height_pt = ws.row_dimensions[row_idx].height or 15.0
    col_width_char = ws.column_dimensions[col_letter].width or 8.43

    cell_height_emu = int(row_height_pt * 12700)
    cell_width_emu = int((col_width_char * 7.5 + 5) * 9525)

    img_width_emu = int(xl_img.width * 9525)
    img_height_emu = int(xl_img.height * 9525)

    col_off = max(0, (cell_width_emu - img_width_emu) // 2)
    row_off = max(0, (cell_height_emu - img_height_emu) // 2)

    marker = AnchorMarker(col=anchor_col, colOff=col_off, row=anchor_row, rowOff=row_off)
    size = XDRPositiveSize2D(cx=img_width_emu, cy=img_height_emu)

    xl_img.anchor = OneCellAnchor(_from=marker, ext=size)
    ws.add_image(xl_img)


def _prepare_excel_jpeg(image_path, max_w, max_h, temp_files):
    """
    Opens image from disk, applies EXIF orientation so phone portrait shots sit upright,
    scales proportionally into (max_w, max_h), and writes a clean temp JPEG.
    """
    pil_img = PILImage.open(image_path)
    pil_img = ImageOps.exif_transpose(pil_img)
    if pil_img.mode not in ('RGB',):
        pil_img = pil_img.convert('RGB')
    pil_img.thumbnail((max_w, max_h), PILImage.Resampling.LANCZOS)

    tmp_f = tempfile.NamedTemporaryFile(suffix='.jpg', delete=False)
    pil_img.save(tmp_f.name, format='JPEG', quality=88, optimize=True)
    tmp_f.close()
    temp_files.append(tmp_f.name)

    xl_img = OpenpyxlImage(tmp_f.name)
    xl_img.width = pil_img.width
    xl_img.height = pil_img.height
    return xl_img


def _build_inspection_sheet(ws, sheet_obj, temp_files):
    """Populate Sheet 1: 'Container Inspection images'."""
    medium_side = Side(style='medium', color='000000')
    border_all = Border(left=medium_side, right=medium_side, top=medium_side, bottom=medium_side)
    border_top_bottom = Border(top=medium_side, bottom=medium_side)

    fill_section_blue = PatternFill(fill_type='solid', fgColor='DDEBF7')
    fill_label_gray = PatternFill(fill_type='solid', fgColor='F2F2F2')

    font_section = Font(name='Calibri', size=16, bold=True, color='000000')
    font_label = Font(name='Calibri', size=12, bold=True, color='000000')

    align_center = Alignment(horizontal='center', vertical='center', wrap_text=True)

    for col_letter in ('A', 'B', 'C', 'D'):
        ws.column_dimensions[col_letter].width = 46.33

    photos_by_slot = {
        p.slot_key: p
        for p in sheet_obj.photos.all()
    }

    # Row heights matching original VCIF layout
    image_rows = {3: 219.0, 6: 219.0, 8: 217.95, 11: 219.0, 14: 219.0, 17: 219.0}
    for r_idx, ht in image_rows.items():
        ws.row_dimensions[r_idx].height = ht

    for section in VCIF_SECTIONS:
        hdr_row = section['header_row']
        ws.row_dimensions[hdr_row].height = 25.5
        ws.merge_cells(start_row=hdr_row, start_column=1, end_row=hdr_row, end_column=4)

        for col_idx in range(1, 5):
            c = ws.cell(row=hdr_row, column=col_idx)
            if col_idx == 1:
                if section['key'] == 'overview':
                    rt_black = InlineFont(rFont='Calibri', sz=16, b=True, color='000000')
                    rt_red = InlineFont(rFont='Calibri', sz=16, b=True, color='FF0000')
                    c.value = CellRichText(
                        TextBlock(rt_black, 'Container Overview Pictures - '),
                        TextBlock(rt_red, 'Rust/damage container received'),
                        TextBlock(rt_black, ', report immediately to INBO office (QA & Sourcing)'),
                    )
                else:
                    c.value = section['excel_title']
                    c.font = font_section
                c.fill = fill_section_blue
                c.alignment = align_center
                c.border = Border(left=medium_side, top=medium_side, bottom=medium_side)
            elif col_idx == 4:
                c.fill = fill_section_blue
                c.border = Border(right=medium_side, top=medium_side, bottom=medium_side)
            else:
                c.fill = fill_section_blue
                c.border = border_top_bottom

        # Group label + image rows
        seen_label_rows = set()
        for slot in section['slots']:
            lbl_row, lbl_col = coordinate_to_tuple(slot['label_cell'])
            img_row, img_col = coordinate_to_tuple(slot['image_cell'])

            if lbl_row not in seen_label_rows:
                ws.row_dimensions[lbl_row].height = 31.95
                seen_label_rows.add(lbl_row)

            photo = photos_by_slot.get(slot['key'])
            lbl_cell = ws.cell(row=lbl_row, column=lbl_col)
            if slot['excel_label'] is not None:
                lbl_cell.value = slot['excel_label']
            elif photo is not None:
                # Optional slots (C7/D7) stay blank unless extra moisture photos are provided
                lbl_cell.value = slot['label'].replace(' (Optional)', '').replace('Extra ', '')
            lbl_cell.fill = fill_label_gray
            lbl_cell.font = font_label
            lbl_cell.alignment = align_center
            lbl_cell.border = border_all

            img_cell = ws.cell(row=img_row, column=img_col)
            img_cell.alignment = align_center
            img_cell.border = border_all

            if photo and photo.image:
                try:
                    img_path = photo.image.path
                    if img_path and os.path.exists(img_path):
                        xl_img = _prepare_excel_jpeg(
                            img_path,
                            MAX_SLOT_IMG_WIDTH_PX,
                            MAX_SLOT_IMG_HEIGHT_PX,
                            temp_files,
                        )
                        _add_centered_image(ws, slot['image_cell'], xl_img)
                except Exception:
                    # Leave cell cleanly bordered if image file is unreadable
                    pass

    # Clean print/fit settings
    ws.views.sheetView[0].zoomScale = 70
    ws.page_setup.orientation = ws.ORIENTATION_PORTRAIT
    ws.page_setup.paperSize = ws.PAPERSIZE_A4
    ws.sheet_properties.pageSetUpPr.fitToPage = True
    ws.page_setup.fitToWidth = 1
    ws.page_setup.fitToHeight = 0


def _build_help_sheet(ws, temp_files):
    """Populate Sheet 2: fixed 'Help Sheet' reference guide."""
    medium_side = Side(style='medium', color='000000')
    border_all = Border(left=medium_side, right=medium_side, top=medium_side, bottom=medium_side)

    font_tbl_hdr = Font(name='Calibri', size=10, bold=True, color='000000')
    font_h1 = Font(name='Calibri', size=14, bold=True, color='000000')
    font_bold = Font(name='Calibri', size=11, bold=True, color='000000')
    font_reg = Font(name='Calibri', size=11, bold=False, color='000000')

    align_cc_wrap = Alignment(horizontal='center', vertical='center', wrap_text=True)
    align_c_wrap = Alignment(horizontal='center', wrap_text=True)
    align_center = Alignment(horizontal='center')
    align_left = Alignment(horizontal='left')

    ws.column_dimensions['A'].width = 40.89
    ws.column_dimensions['B'].width = 43.55
    ws.column_dimensions['C'].width = 18.0
    ws.column_dimensions['D'].width = 61.55

    ws.row_dimensions[1].height = 15.0
    ws.row_dimensions[2].height = 119.25
    ws.row_dimensions[4].height = 18.0

    # Top moisture diagram box (A1:B2)
    a1 = ws['A1']
    a1.value = 'FLOOR (INSIDE)'
    a1.font = font_tbl_hdr
    a1.alignment = align_cc_wrap
    a1.border = border_all

    b1 = ws['B1']
    b1.value = 'PICTURE'
    b1.font = font_tbl_hdr
    b1.alignment = align_c_wrap
    b1.border = border_all

    a2 = ws['A2']
    a2.value = (
        'Ensure floor is not damp/ wet. Moisture should not exceed more that 14% \n'
        '(To be checked with pin moisture meter)'
    )
    a2.font = font_reg
    a2.alignment = align_cc_wrap
    a2.border = border_all

    b2 = ws['B2']
    b2.border = border_all

    if os.path.exists(HELP_FLOOR_DIAGRAM_PATH):
        try:
            xl_diagram = _prepare_excel_jpeg(HELP_FLOOR_DIAGRAM_PATH, 310, 145, temp_files)
            _add_centered_image(ws, 'B2', xl_diagram)
        except Exception:
            pass

    # Key Activities section
    ws['A4'].value = 'Key Activities'
    ws['A4'].font = font_h1
    ws['A4'].alignment = align_center

    rows_data = [
        (5, [('A', 'Dessimination of Process', font_bold, align_c_wrap), ('B', 'Responsibility', font_bold, align_center), ('C', 'Frequency', font_bold, align_center)]),
        (6, [('A', 'Buying', font_reg, align_center), ('B', 'Market Mangers', font_reg, align_center), ('C', 'Yearly', font_reg, align_center)]),
        (7, [('A', 'Sourcing ', font_reg, align_center), ('B', 'DVP/DOS', font_reg, align_center), ('C', 'Quarterly', font_reg, align_center)]),
        (8, [('A', 'Quality', font_reg, align_center), ('B', 'QA Managers', font_reg, align_center), ('C', 'Quarterly', font_reg, align_center)]),
        (9, [('A', 'Vendor', font_reg, align_center), ('B', 'Logistics Manager', font_reg, align_center), ('C', 'Quarterly', font_reg, align_center)]),
        (11, [('A', 'Reitration of Process', font_bold, align_center), ('B', 'Quality', font_reg, align_center), ('C', 'During all PPMs', font_reg, align_center)]),
        (13, [('A', 'Validation of Process', font_bold, align_center)]),
        (14, [('A', 'Saharanpur', font_reg, align_center), ('B', 'QA', font_reg, align_center), ('C', 'Every Container', font_reg, align_center), ('D', '*Ownership lies with vendors only', font_reg, align_center)]),
        (15, [('A', 'All Other Regions', font_reg, align_center), ('B', 'Vendor', font_reg, align_center), ('C', 'Every Container', font_reg, align_center), ('D', '*Ownership lies with vendors only. INBO to coach the vendors', font_reg, align_center)]),
        (17, [('A', '*Comments ', font_bold, align_center)]),
        (19, [('A', 'Talking Points', font_bold, align_left)]),
        (20, [('A', 'Ownership lies with vendors only', font_reg, align_left)]),
        (21, [('A', 'Vendor has to present this form along with images whenever asked', font_reg, align_left)]),
        (22, [('A', 'Goods should be delivered at destination in selable condition', font_reg, align_left)]),
    ]

    for row_num, entries in rows_data:
        for col_letter, val, fnt, aln in entries:
            c = ws[f'{col_letter}{row_num}']
            c.value = val
            c.font = fnt
            c.alignment = aln

    ws.views.sheetView[0].zoomScale = 120


def _style_merged_range(ws, cell_range, border=None, fill=None):
    """Apply border/fill across all cells in a merged range."""
    from openpyxl.utils import range_boundaries
    min_col, min_row, max_col, max_row = range_boundaries(cell_range)
    for r in range(min_row, max_row + 1):
        for c in range(min_col, max_col + 1):
            cell = ws.cell(row=r, column=c)
            if fill is not None:
                cell.fill = fill
            if border is not None:
                cell.border = Border(
                    left=border.left if c == min_col else None,
                    right=border.right if c == max_col else None,
                    top=border.top if r == min_row else None,
                    bottom=border.bottom if r == max_row else None,
                )


def _prepare_png(image_path, max_w, max_h, temp_files):
    """Resize a PNG asset proportionally and return an OpenpyxlImage."""
    pil_img = PILImage.open(image_path)
    if pil_img.mode not in ('RGB', 'RGBA'):
        pil_img = pil_img.convert('RGBA')
    pil_img.thumbnail((max_w, max_h), PILImage.Resampling.LANCZOS)

    tmp_f = tempfile.NamedTemporaryFile(suffix='.png', delete=False)
    pil_img.save(tmp_f.name, format='PNG', optimize=True)
    tmp_f.close()
    temp_files.append(tmp_f.name)

    xl_img = OpenpyxlImage(tmp_f.name)
    xl_img.width = pil_img.width
    xl_img.height = pil_img.height
    return xl_img


def _add_anchored_image(ws, col_idx_0, row_idx_0, col_off_emu, row_off_emu, xl_img):
    """Place an image at exact 0-indexed cell + EMU offset."""
    marker = AnchorMarker(col=col_idx_0, colOff=col_off_emu, row=row_idx_0, rowOff=row_off_emu)
    size = XDRPositiveSize2D(cx=int(xl_img.width * 9525), cy=int(xl_img.height * 9525))
    xl_img.anchor = OneCellAnchor(_from=marker, ext=size)
    ws.add_image(xl_img)


def _build_10_point_checklist_sheet(ws, sheet_obj, temp_files):
    """Populate Sheet 3: '10 Point checklist' matching exact VCIF structure."""
    med = Side(style='medium', color='000000')
    thin = Side(style='thin', color='000000')

    border_med_all = Border(left=med, right=med, top=med, bottom=med)
    fill_gray = PatternFill(fill_type='solid', fgColor='D9D9D9')

    font_title = Font(name='Calibri', size=11, bold=True, color='000000')
    font_hdr = Font(name='Calibri', size=10, bold=True, color='000000')
    font_reg = Font(name='Calibri', size=10, bold=False, color='000000')
    font_meta = Font(name='Calibri', size=10, bold=True, italic=True, color='000000')

    align_cc = Alignment(horizontal='center', vertical='center')
    align_hdr_wrap = Alignment(horizontal='left', vertical='top', wrap_text=True)
    align_wrap_top = Alignment(horizontal='left', vertical='top', wrap_text=True)
    align_wrap_ctr = Alignment(horizontal='left', vertical='center', wrap_text=True)
    align_meta_lbl = Alignment(horizontal='left', vertical='center', wrap_text=True)
    align_meta_val = Alignment(horizontal='center', vertical='center', wrap_text=True)

    # Column widths
    ws.column_dimensions['A'].width = 4.0
    ws.column_dimensions['B'].width = 32.43
    ws.column_dimensions['C'].width = 4.0
    ws.column_dimensions['D'].width = 32.43

    # Exact row heights
    row_heights = {
        1: 15.75, 2: 6.95, 3: 9.0, 4: 8.45, 7: 9.6, 9: 10.5, 18: 6.95,
        19: 16.5, 20: 13.5, 21: 26.25, 22: 13.5, 23: 26.25, 24: 13.5,
        25: 26.25, 26: 39.0, 27: 13.5, 28: 13.5, 29: 39.0, 30: 26.25,
        31: 26.25, 32: 13.5, 33: 26.25, 34: 39.0, 35: 25.5, 36: 13.5,
        37: 13.5, 38: 13.5, 39: 64.5, 40: 26.25, 41: 13.5, 43: 13.5,
        44: 24.95, 45: 15.75, 46: 15.75, 47: 15.75, 48: 15.75, 49: 19.5,
        50: 15.75, 51: 15.75, 52: 15.75, 53: 31.5, 54: 31.5, 55: 47.25,
    }
    for r_idx, ht in row_heights.items():
        ws.row_dimensions[r_idx].height = ht

    # Row 1: Title
    ws.merge_cells('A1:D1')
    ws['A1'].value = 'VENDOR-CONTAINER SELF INSPECTION FORM'
    ws['A1'].font = font_title
    ws['A1'].alignment = align_cc
    _style_merged_range(ws, 'A1:D1', border=border_med_all, fill=fill_gray)

    # Rows 2..18: Container Diagram
    ws.merge_cells('A2:D18')
    _style_merged_range(ws, 'A2:D18', border=border_med_all)
    if os.path.exists(TEN_POINT_DIAGRAM_PATH):
        try:
            xl_diag = _prepare_png(TEN_POINT_DIAGRAM_PATH, 515, 265, temp_files)
            _add_anchored_image(ws, 0, 1, 220000, 115000, xl_diag)
        except Exception:
            pass

    # Row 19: Legend
    ws.merge_cells('A19:D19')
    ws['A19'].value = 'Please"             " For Yes'
    ws['A19'].font = font_hdr
    ws['A19'].alignment = Alignment(horizontal='left', vertical='center')
    _style_merged_range(ws, 'A19:D19', border=border_med_all)
    if os.path.exists(TEN_POINT_CHECKMARK_PATH):
        try:
            xl_chk_hdr = _prepare_png(TEN_POINT_CHECKMARK_PATH, 16, 16, temp_files)
            _add_anchored_image(ws, 1, 18, 220000, 28000, xl_chk_hdr)
        except Exception:
            pass

    # Points 1..10 section headers
    point_headers = [
        (20, 1, 'OUTSIDE/ UNDER CARRIAGE', 2, 'INSIDE/ OUTSIDE DOORS'),
        (24, 3, 'RIGHT SIDE', 4, 'LEFT SIDE'),
        (28, 5, 'FRONT WALL', 6, 'CEILING/ ROOF'),
        (33, 7, 'FLOOR (INSIDE)', 8, 'DESICCANT CHECKS (INSIDE CONTAINER)'),
        (38, 9, 'FLOOR MOISTURE CHECK', 10, 'Seal Varification'),
    ]
    for r_idx, n1, t1, n2, t2 in point_headers:
        for col_idx, val, aln in [(1, n1, align_cc), (2, t1, align_hdr_wrap), (3, n2, align_cc), (4, t2, align_hdr_wrap)]:
            c = ws.cell(row=r_idx, column=col_idx, value=val)
            c.font = font_hdr
            c.fill = fill_gray
            c.alignment = aln
            c.border = border_med_all

    # Checklist items: (row, left_text, left_align, right_text, right_align)
    checklist_rows = [
        (21, 'Ensure to check for structural damage (Dent, Holes, Repairs)', align_wrap_top, 'Make sure that the locks are secure and reliable', align_wrap_top),
        (22, 'Ensure support beams are visible', align_wrap_top, 'Ensure for loose bolts', align_wrap_top),
        (23, 'No foreign objects should be mounted on container', align_wrap_top, 'Ensure hinges are secure and reliable', align_wrap_top),

        (25, 'Check for unusual repairs to structual beams', align_wrap_top, 'Check for unusual repairs to structual beams', align_wrap_top),
        (26, 'Ensure that repair to the inside wall must be visible on the outside too and Vice versa', align_wrap_top, 'Ensure that repair to the inside wall must be visible on the outside too and Vice versa', align_wrap_top),
        (27, 'Ensure Wall is not damp/Wet', align_wrap_top, 'Ensure Wall is not damp/Wet', align_wrap_top),

        (29, 'Interior blocks are visible and not false. Cardboard blocks are not normal.', align_wrap_top, 'Ensure beams are visible', align_wrap_ctr),
        (30, 'Ensure vents are visible.', align_wrap_top, 'Ensure ventilation holes are visible. The should not be covered or absent.', align_wrap_ctr),
        (31, 'Ensure Wall is not damp/Wet. ', align_wrap_top, 'No foreign objects should be mounted on container', align_wrap_ctr),

        (34, 'Ensure container floor is flat', align_wrap_ctr, 'Calcium base Container Dry packets (Desiccants ) is placed inside container', align_wrap_top),
        (35, 'Ensure floor has uniform height', align_wrap_ctr, 'Desiccants must be DMF Free & ROHS Compliant', align_wrap_top),
        (36, 'Check for unusual repairs to the floor', align_wrap_ctr, None, align_wrap_top),

        (39, 'Ensure floor is not damp/ wet. Moisture should not exceed more that 14% \n(To be checked with pin moisture meter)', align_wrap_top, 'Ensure that Seal is Properly affixed', align_wrap_ctr),
        (40, None, align_wrap_top, 'Seal should meet OR exceed PAS ISO 17712 standards', align_wrap_top),
        (41, None, align_wrap_top, 'Ensure seal is not broken OR damaged', align_wrap_top),
    ]

    # Populate checklist texts & medium box borders
    yes_cells = []
    for r_idx, l_txt, l_aln, r_txt, r_aln in checklist_rows:
        # Left check & text
        ca = ws.cell(row=r_idx, column=1)
        ca.value = 'YES'
        ca.font = font_hdr
        ca.alignment = align_cc
        ca.border = Border(left=med, right=med, bottom=med)
        if not (r_idx in (40, 41)):
            yes_cells.append((r_idx, 1))
        else:
            ca.value = None

        cb = ws.cell(row=r_idx, column=2, value=l_txt)
        cb.font = font_reg
        cb.alignment = l_aln
        cb.border = Border(left=med, right=med, top=thin if r_idx in (21, 22, 34, 35) else None, bottom=med if r_idx in (23, 27, 31, 37, 43) else thin)

        # Right check & text
        cc = ws.cell(row=r_idx, column=3)
        cc.value = 'YES' if (r_txt is not None or r_idx == 36) else None
        cc.font = font_hdr
        cc.alignment = align_cc
        cc.border = Border(left=med, right=med, bottom=med)
        if cc.value == 'YES':
            yes_cells.append((r_idx, 3))

        cd = ws.cell(row=r_idx, column=4, value=r_txt)
        cd.font = font_reg
        cd.alignment = r_aln
        cd.border = Border(left=med, right=med, top=thin if r_idx in (21, 22, 34, 35, 39, 40, 41) else None, bottom=med if r_idx in (23, 27, 31, 37, 41, 43) else thin)

    # Outer block borders for empty spacer rows 32, 37, 42, 43
    for r_idx in (32, 37, 42, 43):
        is_bottom_block = r_idx in (32, 37, 43)
        for col_idx in range(1, 5):
            c = ws.cell(row=r_idx, column=col_idx)
            c.border = Border(
                left=med if col_idx in (1, 3) else None,
                right=med,
                bottom=med if is_bottom_block else None,
                top=med if r_idx == 32 and col_idx in (1, 3) else None,
            )

    # Clean box borders around each section block (rows 21-23, 25-27, 29-32, 34-37, 39-43)
    for block_start, block_end in [(21, 23), (25, 27), (29, 32), (34, 37), (39, 43)]:
        for r_idx in range(block_start, block_end + 1):
            for col_idx in (1, 2, 3, 4):
                cell = ws.cell(row=r_idx, column=col_idx)
                top_s = med if r_idx == block_start else cell.border.top
                bot_s = med if r_idx == block_end else cell.border.bottom
                left_s = med if col_idx in (1, 2, 3, 4) else None
                right_s = med
                cell.border = Border(left=left_s, right=right_s, top=top_s, bottom=bot_s)

    # Embed checkmark icon neatly in each YES cell
    if os.path.exists(TEN_POINT_CHECKMARK_PATH):
        for r_idx, c_idx in yes_cells:
            try:
                xl_chk = _prepare_png(TEN_POINT_CHECKMARK_PATH, 16, 16, temp_files)
                ht_pt = ws.row_dimensions[r_idx].height or 14.0
                row_off = max(10000, int((ht_pt * 12700 - 16 * 9525) // 2))
                _add_anchored_image(ws, c_idx - 1, r_idx - 1, 95000, row_off, xl_chk)
            except Exception:
                pass

    # Row 44: Warning note
    ws.merge_cells('A44:D44')
    ws['A44'].value = (
        '***Unsatisfactory containers must not be used at anytime.  If the container is damaged or \n'
        'tampered with, please DO NOT USE the container.'
    )
    ws['A44'].font = font_meta
    ws['A44'].alignment = Alignment(horizontal='left', vertical='center', wrap_text=True)
    _style_merged_range(ws, 'A44:D44', border=border_med_all)

    # Dynamic metadata rows 45..52
    po_value = (sheet_obj.po_no or '').strip()
    if not po_value and sheet_obj.buyer_pi:
        po_value = sheet_obj.buyer_pi.pi_no

    meta_rows = [
        (45, 'Shipper:', 'Pinkcity Enterprises Pvt. Ltd. ', None, None),
        (46, 'Seal No:', sheet_obj.seal_no or '', None, None),
        (47, 'Carrier:', VCIF_DEFAULT_CARRIER, None, None),
        (48, 'Container No:', sheet_obj.container_no or '', None, None),
        (49, 'PO No:', po_value, None, PatternFill(fill_type='solid', fgColor='FFFF00')),
        (50, 'Sourcing Contact:', '', None, PatternFill(fill_type='solid', fgColor='FFFF00')),
        (51, 'Examined By:', '', None, None),
        (52, 'Date:', sheet_obj.inspection_date, 'mm-dd-yy', None),
    ]

    for r_idx, lbl, val, num_fmt, lbl_fill in meta_rows:
        ws.merge_cells(start_row=r_idx, start_column=1, end_row=r_idx, end_column=2)
        ws.merge_cells(start_row=r_idx, start_column=3, end_row=r_idx, end_column=4)

        c_lbl = ws.cell(row=r_idx, column=1, value=lbl)
        c_lbl.font = font_meta
        c_lbl.alignment = align_meta_lbl
        _style_merged_range(
            ws,
            f'A{r_idx}:B{r_idx}',
            border=Border(left=med, right=thin, top=med if r_idx == 45 else thin, bottom=thin),
            fill=lbl_fill,
        )

        c_val = ws.cell(row=r_idx, column=3, value=val)
        c_val.font = font_meta
        c_val.alignment = align_meta_val
        if num_fmt:
            c_val.number_format = num_fmt
        _style_merged_range(ws, f'C{r_idx}:D{r_idx}', border=border_med_all)

    # Rows 53..54: Inspector's Signature & Company Seal and Signature + Stamp image
    ws.merge_cells('A53:B53')
    ws['A53'].value = "Inspector's Signature:"
    ws['A53'].font = font_meta
    ws['A53'].alignment = align_meta_lbl
    _style_merged_range(ws, 'A53:B53', border=Border(left=med, right=thin, top=thin, bottom=thin))

    ws.merge_cells('A54:B54')
    ws['A54'].value = 'Company Seal and Signature:'
    ws['A54'].font = font_meta
    ws['A54'].alignment = align_meta_lbl
    _style_merged_range(ws, 'A54:B54', border=Border(left=med, right=thin, top=thin, bottom=med))

    ws.merge_cells('C53:D54')
    _style_merged_range(ws, 'C53:D54', border=border_med_all)
    if os.path.exists(TEN_POINT_SIGNATORY_PATH):
        try:
            xl_sig = _prepare_png(TEN_POINT_SIGNATORY_PATH, 165, 76, temp_files)
            _add_anchored_image(ws, 3, 52, 240000, 35000, xl_sig)
        except Exception:
            pass

    # Row 55: Certification statement
    ws.merge_cells('A55:D55')
    ws['A55'].value = (
        "I certify that the above mentioned container has been inspected prior to stuffing in accordnce "
        "with Importer's inspection procedure. This container, including the locking machanisms, has been "
        "found to be in good working order with no structural deffects. "
    )
    ws['A55'].font = font_meta
    ws['A55'].alignment = Alignment(horizontal='left', vertical='center', wrap_text=True)
    _style_merged_range(ws, 'A55:D55', border=border_med_all)

    # Fit cleanly to 1 page portrait
    ws.views.sheetView[0].zoomScale = 95
    ws.page_setup.orientation = ws.ORIENTATION_PORTRAIT
    ws.page_setup.paperSize = ws.PAPERSIZE_A4
    ws.sheet_properties.pageSetUpPr.fitToPage = True
    ws.page_setup.fitToWidth = 1
    ws.page_setup.fitToHeight = 1


def generate_vcif_excel_bytes(sheet_obj):
    """
    Generate the 3-sheet VCIF Container Inspection workbook as raw bytes (.xlsx):
      1. 'Container Inspection images'
      2. '10 Point checklist'
      3. 'Help Sheet'
    """
    wb = openpyxl.Workbook()
    ws_images = wb.active
    ws_images.title = 'Container Inspection images'
    ws_checklist = wb.create_sheet(title='10 Point checklist')
    ws_help = wb.create_sheet(title='Help Sheet')

    temp_files = []
    try:
        _build_inspection_sheet(ws_images, sheet_obj, temp_files)
        _build_10_point_checklist_sheet(ws_checklist, sheet_obj, temp_files)
        _build_help_sheet(ws_help, temp_files)

        buf = io.BytesIO()
        wb.save(buf)
        buf.seek(0)
        return buf.getvalue()
    finally:
        for path in temp_files:
            try:
                if os.path.exists(path):
                    os.remove(path)
            except OSError:
                pass
