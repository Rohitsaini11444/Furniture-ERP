"""
VCIF Container Inspection Sheet Excel (.xlsx) generator.
Produces the exact 2-sheet workbook:
  1. 'Container Inspection images' — 5 inspection sections with centered, EXIF-corrected images
  2. 'Help Sheet' — fixed reference guide & container floor moisture diagram
"""
import io
import os
import tempfile

import openpyxl
from openpyxl.drawing.image import Image as OpenpyxlImage
from openpyxl.drawing.spreadsheet_drawing import AnchorMarker, OneCellAnchor
from openpyxl.drawing.xdr import XDRPositiveSize2D
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import coordinate_to_tuple, get_column_letter
from PIL import Image as PILImage
from PIL import ImageOps

from .vcif_constants import VCIF_SECTIONS


HELP_FLOOR_DIAGRAM_PATH = os.path.join(
    os.path.dirname(__file__),
    'assets',
    'vcif_help_floor_moisture.jpg',
)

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
                c.value = section['excel_title']
                c.fill = fill_section_blue
                c.font = font_section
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


def generate_vcif_excel_bytes(sheet_obj):
    """
    Generate the 2-sheet VCIF Container Inspection workbook as raw bytes (.xlsx).
    """
    wb = openpyxl.Workbook()
    ws_images = wb.active
    ws_images.title = 'Container Inspection images'
    ws_help = wb.create_sheet(title='Help Sheet')

    temp_files = []
    try:
        _build_inspection_sheet(ws_images, sheet_obj, temp_files)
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
