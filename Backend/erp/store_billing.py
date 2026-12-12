"""
Store Contractor Monthly Settlement Billing:
- Month parsing & filtering across StoreDailyIssue (supports YYYY-MM, MMM-YY, and 'all')
- Item-wise consolidated summaries + chronological date-wise issue details
- Multi-contractor monthly matrix aggregation (Items x Contractors Qty/Amt)
- Printable PDF (ReportLab) and Excel (.xlsx via OpenPyXL) generators
"""
from collections import OrderedDict
from datetime import datetime
from decimal import Decimal
import io
import re
from xml.sax.saxutils import escape as xml_escape

import openpyxl
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter
from reportlab.lib import colors
from reportlab.lib.pagesizes import A3, A4, landscape
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.platypus import HRFlowable, PageBreak, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

from django.db.models import Count, Max, Q, Sum
from django.db.models.functions import Coalesce
from django.utils import timezone

from .models import ProductionUnit, StoreDailyIssue, StoreItemStatus, User


MONTH_ABBRS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
MONTH_NAMES = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December',
]


def parse_month_param(month_raw):
    """
    Parse month parameter from 'YYYY-MM', 'MMM-YY', 'Month YYYY', or 'all'.
    Returns (year, month_num, legacy_code, display_label).
    """
    if not month_raw or str(month_raw).strip().lower() in ('all', 'all time', 'all-time'):
        return None, None, 'all', 'All Time'

    text = str(month_raw).strip()

    # Format: YYYY-MM or YYYY/MM
    m_iso = re.match(r'^(\d{4})[-/](\d{1,2})$', text)
    if m_iso:
        yr = int(m_iso.group(1))
        mo = int(m_iso.group(2))
        if 1 <= mo <= 12:
            legacy = f"{MONTH_ABBRS[mo - 1]}-{str(yr)[-2:]}"
            display = f"{MONTH_NAMES[mo - 1]} {yr}"
            return yr, mo, legacy, display

    # Format: MMM-YY (e.g., Nov-26, Jul-26)
    m_legacy = re.match(r'^([A-Za-z]{3,9})[-/\s](\d{2,4})$', text)
    if m_legacy:
        mon_token = m_legacy.group(1).strip().lower()
        yr_token = int(m_legacy.group(2))
        yr = 2000 + yr_token if yr_token < 100 else yr_token
        for idx, (abbr, full) in enumerate(zip(MONTH_ABBRS, MONTH_NAMES), start=1):
            if mon_token == abbr.lower() or mon_token == full.lower():
                legacy = f"{abbr}-{str(yr)[-2:]}"
                display = f"{full} {yr}"
                return yr, idx, legacy, display

    # Fallback: preserve user label for icontains match
    return None, None, text, text


def filter_queryset_by_month(qs, month_raw, date_field='issue_date', month_field='month_year'):
    """Filter a date+month_year ledger queryset safely across YYYY-MM, MMM-YY, and 'all'."""
    yr, mo, legacy_code, display_label = parse_month_param(month_raw)
    if legacy_code == 'all':
        return qs, legacy_code, display_label

    if yr and mo:
        abbr_full_yr = f"{MONTH_ABBRS[mo - 1]}-{yr}"
        date_year_q = {f'{date_field}__year': yr, f'{date_field}__month': mo}
        month_q = (
            (
                Q(**date_year_q)
                & (
                    Q(**{f'{month_field}__iexact': legacy_code})
                    | Q(**{f'{month_field}__iexact': abbr_full_yr})
                    | Q(**{f'{month_field}__iexact': display_label})
                    | Q(**{f'{month_field}__isnull': True})
                    | Q(**{month_field: ''})
                )
            )
            | Q(**{f'{month_field}__iexact': legacy_code})
            | Q(**{f'{month_field}__iexact': abbr_full_yr})
            | Q(**{f'{month_field}__iexact': display_label})
        )
        return qs.filter(month_q), legacy_code, display_label

    return qs.filter(**{f'{month_field}__icontains': legacy_code}), legacy_code, display_label


def filter_issues_by_month(qs, month_raw):
    """Filter StoreDailyIssue queryset by month_raw safely across issue_date and legacy month_year."""
    return filter_queryset_by_month(qs, month_raw, date_field='issue_date', month_field='month_year')


def get_available_months_for_model(model_cls, date_field='issue_date', month_field='month_year', include_current=True):
    """Return distinct months present in a store ledger model (newest first)."""
    found = {}

    for dt, my in model_cls.objects.values_list(date_field, month_field).distinct():
        yr, mo, legacy, display = None, None, None, None
        if my and str(my).strip():
            yr, mo, legacy, display = parse_month_param(my)
        if (not yr or not mo) and dt:
            yr, mo = dt.year, dt.month
            legacy = f"{MONTH_ABBRS[mo - 1]}-{str(yr)[-2:]}"
            display = f"{MONTH_NAMES[mo - 1]} {yr}"
        if yr and mo:
            key = f"{yr:04d}-{mo:02d}"
            found[key] = {'value': key, 'legacy': legacy, 'label': display, 'year': yr, 'month': mo}

    if include_current:
        today = timezone.localdate()
        cur_key = f"{today.year:04d}-{today.month:02d}"
        if cur_key not in found:
            found[cur_key] = {
                'value': cur_key,
                'legacy': f"{MONTH_ABBRS[today.month - 1]}-{str(today.year)[-2:]}",
                'label': f"{MONTH_NAMES[today.month - 1]} {today.year}",
                'year': today.year,
                'month': today.month,
            }

    return sorted(found.values(), key=lambda x: (x['year'], x['month']), reverse=True)


def get_available_billing_months():
    """
    Return distinct months present in StoreDailyIssue (newest first),
    plus current month if no records exist yet.
    """
    return get_available_months_for_model(StoreDailyIssue, date_field='issue_date', month_field='month_year', include_current=True)


def aggregate_item_totals(issues, is_chargeable=True):
    """
    Group StoreDailyIssue rows by (item_id, unit, rate) to produce
    consolidated item-wise totals for a contractor bill.
    """
    grouped = OrderedDict()

    for issue in issues:
        rate_dec = Decimal(str(issue.rate or '0.00')).quantize(Decimal('0.01'))
        qty_dec = Decimal(str(issue.qty or '0.000')).quantize(Decimal('0.001'))
        amt_dec = (
            Decimal(str(issue.chargeable_total or '0.00'))
            if is_chargeable
            else Decimal(str(issue.non_chargeable_total or issue.total_amount or '0.00'))
        ).quantize(Decimal('0.01'))

        key = (str(issue.item_id), (issue.unit or '').strip(), str(rate_dec))
        if key not in grouped:
            grouped[key] = {
                'item_id': str(issue.item_id),
                'item_code': issue.item.item_code if issue.item else '',
                'item_name': issue.item.item_name if issue.item else 'Unknown Item',
                'unit': issue.unit or (issue.item.unit if issue.item else 'pcs'),
                'rate': rate_dec,
                'total_qty': Decimal('0.000'),
                'total_amount': Decimal('0.00'),
                'entry_count': 0,
                'first_date': issue.issue_date,
                'last_date': issue.issue_date,
            }

        entry = grouped[key]
        entry['total_qty'] += qty_dec
        entry['total_amount'] += amt_dec
        entry['entry_count'] += 1
        if issue.issue_date:
            if not entry['first_date'] or issue.issue_date < entry['first_date']:
                entry['first_date'] = issue.issue_date
            if not entry['last_date'] or issue.issue_date > entry['last_date']:
                entry['last_date'] = issue.issue_date

    sorted_rows = sorted(grouped.values(), key=lambda r: (r['item_name'].lower(), r['rate']))
    return [
        {
            'item_id': r['item_id'],
            'item_code': r['item_code'],
            'item_name': r['item_name'],
            'unit': r['unit'],
            'rate': float(r['rate']),
            'total_qty': float(r['total_qty']),
            'total_amount': float(r['total_amount']),
            'entry_count': r['entry_count'],
            'first_date': r['first_date'].strftime('%Y-%m-%d') if r['first_date'] else None,
            'last_date': r['last_date'].strftime('%Y-%m-%d') if r['last_date'] else None,
        }
        for r in sorted_rows
    ]


def resolve_contractor_unit(contractor, base_qs, requested_unit_id):
    """
    Resolve which ProductionUnit (or 'all' scope) applies for a contractor bill.
    - Explicit unit UUID -> strict isolation to that unit (legacy contract).
    - 'all' -> combine all units/unassigned for that contractor.
    - 'auto' -> contractor.production_unit if set, else the single unit from their issues, else all.
    Returns (production_unit_obj_or_None, strict_unit_filter_bool, error_tuple_or_None).
    """
    req = str(requested_unit_id or '').strip()
    if req.lower() == 'all':
        return contractor.production_unit, False, None

    if req.lower() == 'auto':
        if contractor.production_unit:
            return contractor.production_unit, True, None
        unit_ids = list(
            base_qs.filter(production_unit__isnull=False)
            .values_list('production_unit_id', flat=True)
            .distinct()
        )
        if len(unit_ids) == 1:
            unit_obj = ProductionUnit.objects.filter(id=unit_ids[0]).first()
            return unit_obj, True, None
        return None, False, None

    try:
        unit_obj = ProductionUnit.objects.get(id=req)
        return unit_obj, True, None
    except (ProductionUnit.DoesNotExist, ValueError):
        return None, True, ({'error': 'Production unit not found.'}, 404)


def build_billing_overview(month_raw='all', production_unit_id=None, search=None):
    """
    Build monthly contractor billing directory & KPIs for Store Management Billing tab.
    Includes all contractors (and any user with recorded issues in StoreDailyIssue).
    """
    issues_qs = StoreDailyIssue.objects.select_related('contractor', 'production_unit')
    issues_qs, legacy_code, month_label = filter_issues_by_month(issues_qs, month_raw)

    if production_unit_id and str(production_unit_id).lower() not in ('all', 'auto', ''):
        issues_qs = issues_qs.filter(production_unit_id=production_unit_id)

    agg_rows = (
        issues_qs.values('contractor_id')
        .annotate(
            entries_count=Count('id'),
            chargeable_count=Count('id', filter=Q(status=StoreItemStatus.CHARGE)),
            non_chargeable_count=Count('id', filter=Q(status=StoreItemStatus.NON_CHARGE)),
            chargeable_total=Coalesce(
                Sum('chargeable_total', filter=Q(status=StoreItemStatus.CHARGE)),
                Decimal('0.00'),
            ),
            non_chargeable_total=Coalesce(
                Sum('non_chargeable_total', filter=Q(status=StoreItemStatus.NON_CHARGE)),
                Decimal('0.00'),
            ),
            latest_issue_date=Max('issue_date'),
        )
    )
    stats_by_cid = {str(r['contractor_id']): r for r in agg_rows if r['contractor_id']}
    unit_info_by_cid = {}
    for cid, u_id, u_name in (
        issues_qs.filter(production_unit__isnull=False)
        .values_list('contractor_id', 'production_unit_id', 'production_unit__name')
    ):
        if cid and str(cid) not in unit_info_by_cid:
            unit_info_by_cid[str(cid)] = (str(u_id), u_name)

    contractor_ids = list(stats_by_cid.keys())
    users_qs = User.objects.select_related('production_unit', 'supervisor').filter(
        Q(role='contractor') | Q(id__in=contractor_ids)
    ).distinct()

    if production_unit_id and str(production_unit_id).lower() not in ('all', 'auto', ''):
        users_qs = users_qs.filter(
            Q(production_unit_id=production_unit_id) | Q(id__in=contractor_ids)
        ).distinct()

    if search and str(search).strip():
        q = str(search).strip()
        users_qs = users_qs.filter(
            Q(username__icontains=q)
            | Q(first_name__icontains=q)
            | Q(last_name__icontains=q)
            | Q(phone__icontains=q)
        )

    all_contractors = []
    active_contractors = []
    total_chargeable_sum = Decimal('0.00')
    total_non_chargeable_sum = Decimal('0.00')
    total_entries = 0

    for u in users_qs:
        uid = str(u.id)
        st = stats_by_cid.get(uid)
        full_name = u.get_full_name() or u.username
        inferred_unit_id, inferred_unit_name = unit_info_by_cid.get(uid, (None, None))
        unit_id = str(u.production_unit_id) if u.production_unit_id else inferred_unit_id
        unit_name = u.production_unit.name if u.production_unit else inferred_unit_name

        item = {
            'id': uid,
            'username': u.username,
            'full_name': full_name,
            'role': u.role,
            'phone': u.phone or '',
            'production_unit': unit_id,
            'production_unit_name': unit_name,
            'supervisor_name': (u.supervisor.get_full_name() or u.supervisor.username) if u.supervisor else None,
            'store_issues_count': st['entries_count'] if st else 0,
            'chargeable_count': st['chargeable_count'] if st else 0,
            'non_chargeable_count': st['non_chargeable_count'] if st else 0,
            'chargeable_total': float(st['chargeable_total']) if st else 0.0,
            'non_chargeable_total': float(st['non_chargeable_total']) if st else 0.0,
            'latest_issue_date': st['latest_issue_date'].strftime('%Y-%m-%d') if (st and st['latest_issue_date']) else None,
        }
        all_contractors.append(item)
        if item['store_issues_count'] > 0:
            active_contractors.append(item)
            total_chargeable_sum += Decimal(str(st['chargeable_total']))
            total_non_chargeable_sum += Decimal(str(st['non_chargeable_total']))
            total_entries += st['entries_count']

    all_contractors.sort(key=lambda c: (c['full_name'].lower(), c['username'].lower()))
    active_contractors.sort(key=lambda c: (-c['chargeable_total'], -c['store_issues_count'], c['full_name'].lower()))

    return {
        'month': legacy_code,
        'month_label': month_label,
        'available_months': get_available_billing_months(),
        'active_contractors': active_contractors,
        'all_contractors': all_contractors,
        'summary': {
            'active_contractors_count': len(active_contractors),
            'total_entries': total_entries,
            'total_chargeable_amount': float(total_chargeable_sum),
            'total_non_chargeable_amount': float(total_non_chargeable_sum),
        },
    }


def build_matrix_report_data(month_raw='all', contractor_ids=None, production_unit_id=None, include_non_chargeable=False):
    """
    Build Multi-Contractor Monthly Matrix matching the physical printed ledger sheet:
    Rows = Store Items (Name, Rate, Unit)
    Columns = Contractors (Qty | Amount per contractor)
    Footer = Contractor Grand Totals
    """
    issues_qs = StoreDailyIssue.objects.select_related('item', 'contractor', 'production_unit')
    issues_qs, legacy_code, month_label = filter_issues_by_month(issues_qs, month_raw)

    if production_unit_id and str(production_unit_id).lower() not in ('all', 'auto', ''):
        issues_qs = issues_qs.filter(production_unit_id=production_unit_id)

    if not include_non_chargeable:
        issues_qs = issues_qs.filter(status=StoreItemStatus.CHARGE)

    if contractor_ids:
        issues_qs = issues_qs.filter(contractor_id__in=contractor_ids)

    issues = list(issues_qs.order_by('item__item_name', 'issue_date', 'created_at'))

    # Determine ordered contractors list
    contractors_map = OrderedDict()
    if contractor_ids:
        selected_users = User.objects.select_related('production_unit').filter(id__in=contractor_ids)
        user_by_id = {str(u.id): u for u in selected_users}
        for cid in contractor_ids:
            u = user_by_id.get(str(cid))
            if u:
                contractors_map[str(u.id)] = {
                    'id': str(u.id),
                    'name': u.get_full_name() or u.username,
                    'unit_name': u.production_unit.name if u.production_unit else '',
                    'total_amount': Decimal('0.00'),
                    'total_qty': Decimal('0.000'),
                }
    for iss in issues:
        cid = str(iss.contractor_id)
        if cid not in contractors_map and iss.contractor:
            contractors_map[cid] = {
                'id': cid,
                'name': iss.contractor.get_full_name() or iss.contractor.username,
                'unit_name': iss.contractor.production_unit.name if iss.contractor.production_unit else '',
                'total_amount': Decimal('0.00'),
                'total_qty': Decimal('0.000'),
            }

    # Build item rows and (item_key -> contractor_id) cells
    items_map = OrderedDict()
    cells = {}

    for iss in issues:
        if not iss.item:
            continue
        item_id = str(iss.item_id)
        cid = str(iss.contractor_id)
        qty_dec = Decimal(str(iss.qty or '0.000')).quantize(Decimal('0.001'))
        amt_dec = (
            Decimal(str(iss.chargeable_total or '0.00'))
            if iss.status == StoreItemStatus.CHARGE
            else Decimal(str(iss.non_chargeable_total or iss.total_amount or '0.00'))
        ).quantize(Decimal('0.01'))
        rate_dec = Decimal(str(iss.rate or iss.item.current_rate or iss.item.base_rate or '0.00')).quantize(Decimal('0.01'))

        if item_id not in items_map:
            items_map[item_id] = {
                'item_id': item_id,
                'item_code': iss.item.item_code,
                'item_name': iss.item.item_name,
                'unit': iss.unit or iss.item.unit or 'pcs',
                'rate': Decimal(str(iss.item.current_rate or iss.item.base_rate or rate_dec)).quantize(Decimal('0.01')),
                'rates_seen': set(),
                'row_total_qty': Decimal('0.000'),
                'row_total_amount': Decimal('0.00'),
            }
            cells[item_id] = {}

        item_entry = items_map[item_id]
        item_entry['rates_seen'].add(rate_dec)
        item_entry['row_total_qty'] += qty_dec
        item_entry['row_total_amount'] += amt_dec

        if cid not in cells[item_id]:
            cells[item_id][cid] = {'qty': Decimal('0.000'), 'amount': Decimal('0.00')}
        cells[item_id][cid]['qty'] += qty_dec
        cells[item_id][cid]['amount'] += amt_dec

        if cid in contractors_map:
            contractors_map[cid]['total_qty'] += qty_dec
            contractors_map[cid]['total_amount'] += amt_dec

    # Sort contractors alphabetically/naturally and items alphabetically
    contractors_list = sorted(contractors_map.values(), key=lambda c: c['name'].lower())
    sorted_items = sorted(items_map.values(), key=lambda it: it['item_name'].lower())

    formatted_items = []
    for it in sorted_items:
        iid = it['item_id']
        # If every issue for this item used one single rate, show that exact rate
        effective_rate = next(iter(it['rates_seen'])) if len(it['rates_seen']) == 1 else it['rate']
        row_cells = {}
        for c in contractors_list:
            cell = cells[iid].get(c['id'])
            row_cells[c['id']] = {
                'qty': float(cell['qty']) if cell else 0.0,
                'amount': float(cell['amount']) if cell else 0.0,
            }
        formatted_items.append({
            'item_id': iid,
            'item_code': it['item_code'],
            'item_name': it['item_name'],
            'unit': it['unit'],
            'rate': float(effective_rate),
            'has_mixed_rates': len(it['rates_seen']) > 1,
            'row_total_qty': float(it['row_total_qty']),
            'row_total_amount': float(it['row_total_amount']),
            'cells': row_cells,
        })

    grand_total = sum((c['total_amount'] for c in contractors_list), Decimal('0.00'))

    return {
        'month': legacy_code,
        'month_label': month_label,
        'include_non_chargeable': bool(include_non_chargeable),
        'contractors': [
            {
                'id': c['id'],
                'name': c['name'],
                'unit_name': c['unit_name'],
                'total_qty': float(c['total_qty']),
                'total_amount': float(c['total_amount']),
            }
            for c in contractors_list
        ],
        'items': formatted_items,
        'grand_total': float(grand_total),
    }


def _esc(val):
    return xml_escape(str(val if val is not None else ''))


def _fmt_qty(val):
    num = float(val or 0)
    if num == 0:
        return ''
    if abs(num - round(num)) < 1e-6:
        return f"{int(round(num))}"
    return f"{num:,.3f}".rstrip('0').rstrip('.')


def _fmt_money(val, show_zero=True):
    num = float(val or 0)
    if not show_zero and num == 0:
        return '0'
    if abs(num - round(num)) < 1e-6:
        return f"{int(round(num)):,}"
    return f"{num:,.2f}"


def _fmt_date_dmy(val):
    if not val:
        return ''
    s = str(val).strip()
    parts = s.split('-')
    if len(parts) == 3 and len(parts[0]) == 4:
        return f"{parts[2]}/{parts[1]}/{parts[0]}"
    return s


def _qty_excel_fmt(val):
    num = float(val or 0)
    return '#,##0' if abs(num - round(num)) < 1e-6 else '#,##0.###'


def _auto_fit_excel_columns(ws, min_widths=None, max_width=46):
    min_widths = min_widths or {}
    widths = dict(min_widths)
    merged_coords = set()
    for rng in ws.merged_cells.ranges:
        for r in range(rng.min_row, rng.max_row + 1):
            for c in range(rng.min_col, rng.max_col + 1):
                merged_coords.add((r, c))

    for row in ws.iter_rows():
        for cell in row:
            if (cell.row, cell.column) in merged_coords or cell.value is None:
                continue
            val_str = str(cell.value)
            # Measure longest line if multiline
            longest = max((len(line) for line in val_str.splitlines()), default=0)
            needed = min(max_width, longest + 4)
            if needed > widths.get(cell.column, 0):
                widths[cell.column] = needed

    for col_idx, w in widths.items():
        ws.column_dimensions[get_column_letter(col_idx)].width = w


# ────────────────────────── PDF Generators (ReportLab) ──────────────────────────────────────────────

def generate_individual_bill_pdf(bill_data):
    """
    Generate Printable PDF for a single Contractor's Monthly Store Bill:
    - Displays Detailed Date-wise Issue Breakdown (combining Chargeable + Non-Chargeable entries)
    - Non-Chargeable items display Qty only with Rate and Amount kept at 0.00
    """
    buffer = io.BytesIO()
    doc = SimpleDocTemplate(
        buffer, pagesize=A4,
        rightMargin=28, leftMargin=28, topMargin=28, bottomMargin=28,
    )
    styles = getSampleStyleSheet()
    normal = styles['Normal']

    title_style = ParagraphStyle(
        'BillTitle', parent=normal, fontName='Helvetica-Bold', fontSize=15, leading=19,
        textColor=colors.HexColor('#8b5a2b'), alignment=1,
    )
    sub_style = ParagraphStyle(
        'BillSub', parent=normal, fontName='Helvetica-Bold', fontSize=10, leading=13,
        textColor=colors.HexColor('#1e293b'), alignment=1,
    )
    sec_style = ParagraphStyle(
        'BillSec', parent=normal, fontName='Helvetica-Bold', fontSize=9.5, leading=13,
        textColor=colors.HexColor('#9a3412'), spaceBefore=6, spaceAfter=4,
    )
    note_style = ParagraphStyle(
        'BillNote', parent=normal, fontName='Helvetica', fontSize=7.8, leading=10,
        textColor=colors.HexColor('#64748b'), spaceAfter=5,
    )
    th_style = ParagraphStyle(
        'BillTH', parent=normal, fontName='Helvetica-Bold', fontSize=7.8, leading=10,
        textColor=colors.HexColor('#0f172a'),
    )
    td_style = ParagraphStyle(
        'BillTD', parent=normal, fontName='Helvetica', fontSize=7.8, leading=10.5,
        textColor=colors.HexColor('#1e293b'),
    )
    td_center = ParagraphStyle('BillTDC', parent=td_style, alignment=1)
    td_nc = ParagraphStyle('BillTDNC', parent=td_center, fontName='Helvetica-Bold', textColor=colors.HexColor('#15803d'))
    td_chg = ParagraphStyle('BillTDChg', parent=td_center, fontName='Helvetica-Bold', textColor=colors.HexColor('#9a3412'))
    td_right = ParagraphStyle('BillTDR', parent=td_style, alignment=2)
    td_bold_r = ParagraphStyle('BillTDBR', parent=th_style, alignment=2)

    contractor = bill_data.get('contractor') or {}
    unit_info = bill_data.get('production_unit') or {}
    month_label = bill_data.get('month_label') or bill_data.get('month_year') or 'All Time'
    total_chargeable = float(bill_data.get('total_chargeable_amount') or 0)
    charge_items = bill_data.get('chargeable_items') or []
    non_charge_items = bill_data.get('non_chargeable_items') or []

    elements = [
        Paragraph("PINKCITY ENTERPRISES", title_style),
        Paragraph(f"CONTRACTOR STORE MATERIAL DEDUCTION BILL — {_esc(str(month_label).upper())}", sub_style),
        Spacer(1, 6),
        HRFlowable(width="100%", thickness=1.5, color=colors.HexColor('#8b5a2b'), spaceAfter=8),
    ]

    unit_text = unit_info.get('name') or 'All Units'
    total_entries = len(charge_items) + len(non_charge_items)
    meta_rows = [
        [
            Paragraph(f"<b>Contractor:</b> {_esc(contractor.get('full_name') or contractor.get('username') or '-')}", td_style),
            Paragraph(f"<b>Billing Period:</b> {_esc(month_label)}", td_style),
        ],
        [
            Paragraph(f"<b>Factory Unit:</b> {_esc(unit_text)}", td_style),
            Paragraph(f"<b>Phone:</b> {_esc(contractor.get('phone') or 'N/A')}", td_style),
        ],
        [
            Paragraph(
                f"<b>Issue Entries:</b> {total_entries} ({len(charge_items)} Chargeable, {len(non_charge_items)} Non-Charge)",
                td_style,
            ),
            Paragraph(f"<b>Net Deduction Amount:</b> Rs. {total_chargeable:,.2f}", td_bold_r),
        ],
    ]
    meta_tbl = Table(meta_rows, colWidths=[270, 269])
    meta_tbl.setStyle(TableStyle([
        ('BACKGROUND', (0, 0), (-1, -1), colors.HexColor('#fffaf5')),
        ('BOX', (0, 0), (-1, -1), 0.75, colors.HexColor('#fed7aa')),
        ('PADDING', (0, 0), (-1, -1), 6),
    ]))
    elements.append(meta_tbl)
    elements.append(Spacer(1, 10))

    # Detailed Date-wise Issue Breakdown (Chargeable + Non-Chargeable with 0 rate/amount)
    combined_items = [
        {**it, '_is_chargeable': True} for it in charge_items
    ] + [
        {**it, '_is_chargeable': False} for it in non_charge_items
    ]
    combined_items.sort(
        key=lambda it: (str(it.get('issue_date') or ''), str(it.get('created_at') or ''), str(it.get('voucher_no') or ''))
    )

    elements.append(Paragraph("Detailed Date-wise Issue Breakdown", sec_style))
    if non_charge_items:
        elements.append(Paragraph(
            "Includes both Chargeable and Non-Chargeable issues. Non-Chargeable products show Qty only with Rate &amp; Amount set to Rs. 0.00.",
            note_style,
        ))

    if combined_items:
        det_rows = [[
            Paragraph("<b>#</b>", th_style),
            Paragraph("<b>Date</b>", th_style),
            Paragraph("<b>Voucher</b>", th_style),
            Paragraph("<b>Worker / Person</b>", th_style),
            Paragraph("<b>Item Name</b>", th_style),
            Paragraph("<b>Type</b>", ParagraphStyle('THType', parent=th_style, alignment=1)),
            Paragraph("<b>Qty</b>", td_bold_r),
            Paragraph("<b>Rate</b>", td_bold_r),
            Paragraph("<b>Amount (Rs.)</b>", td_bold_r),
        ]]
        for idx, it in enumerate(combined_items, start=1):
            is_chg = bool(it.get('_is_chargeable'))
            rate_val = float(it.get('rate') or 0) if is_chg else 0.0
            amt_val = float(it.get('chargeable_total') or 0) if is_chg else 0.0
            det_rows.append([
                Paragraph(str(idx), td_style),
                Paragraph(_esc(_fmt_date_dmy(it.get('issue_date'))), td_style),
                Paragraph(_esc(it.get('voucher_no') or ''), td_style),
                Paragraph(_esc(it.get('contractor_person_name') or 'Self'), td_style),
                Paragraph(_esc(it.get('item_name') or ''), td_style),
                Paragraph("Chargeable" if is_chg else "Non-Charge", td_chg if is_chg else td_nc),
                Paragraph(f"{_fmt_qty(it.get('qty'))} {_esc(it.get('unit') or '')}".strip(), td_right),
                Paragraph(f"{rate_val:,.2f}", td_right),
                Paragraph(f"{amt_val:,.2f}", td_bold_r if is_chg else td_right),
            ])
        det_rows.append([
            Paragraph("", th_style),
            Paragraph("", th_style),
            Paragraph("", th_style),
            Paragraph("", th_style),
            Paragraph("<b>TOTAL DEDUCTION (Chargeable)</b>", th_style),
            Paragraph("", th_style),
            Paragraph("", th_style),
            Paragraph("", th_style),
            Paragraph(f"<b>Rs. {total_chargeable:,.2f}</b>", td_bold_r),
        ])
        det_tbl = Table(det_rows, colWidths=[22, 56, 82, 72, 105, 56, 46, 44, 56], repeatRows=1)
        det_tbl.setStyle(TableStyle([
            ('BACKGROUND', (0, 0), (-1, 0), colors.HexColor('#ffedd5')),
            ('BACKGROUND', (0, -1), (-1, -1), colors.HexColor('#fff7ed')),
            ('GRID', (0, 0), (-1, -1), 0.5, colors.HexColor('#cbd5e1')),
            ('PADDING', (0, 0), (-1, -1), 4.5),
            ('VALIGN', (0, 0), (-1, -1), 'MIDDLE'),
        ]))
        elements.append(det_tbl)
    else:
        elements.append(Paragraph("No store issues recorded in this period.", td_style))

    elements.append(Spacer(1, 22))
    sig_tbl = Table(
        [[
            Paragraph("<b>Store Manager</b>", td_style),
            Paragraph("<b>Contractor Signature</b>", ParagraphStyle('SigC', parent=td_style, alignment=1)),
            Paragraph("<b>Authorized Signatory</b>", td_right),
        ]],
        colWidths=[180, 180, 179],
    )
    elements.append(sig_tbl)

    doc.build(elements)
    buffer.seek(0)
    return buffer.getvalue()


def generate_matrix_bill_pdf(matrix_data):
    """
    Generate Multi-Contractor Monthly Matrix PDF matching the printed sheet layout:
    NAME | rate | Contractor 1 (Qty | Amt) | Contractor 2 (Qty | Amt) ...
    Automatically chunks contractor columns across landscape pages if > 6 contractors.
    """
    buffer = io.BytesIO()
    contractors = matrix_data.get('contractors') or []
    items = matrix_data.get('items') or []
    month_label = matrix_data.get('month_label') or matrix_data.get('month') or 'All Time'

    page_size = landscape(A3) if len(contractors) > 6 else landscape(A4)
    doc = SimpleDocTemplate(
        buffer, pagesize=page_size,
        rightMargin=20, leftMargin=20, topMargin=22, bottomMargin=22,
    )
    styles = getSampleStyleSheet()
    normal = styles['Normal']

    title_style = ParagraphStyle(
        'MTitle', parent=normal, fontName='Helvetica-Bold', fontSize=13, leading=16,
        textColor=colors.HexColor('#0f172a'), alignment=1,
    )
    sub_style = ParagraphStyle(
        'MSub', parent=normal, fontName='Helvetica', fontSize=8.5, leading=11,
        textColor=colors.HexColor('#475569'), alignment=1,
    )
    th_style = ParagraphStyle(
        'MTH', parent=normal, fontName='Helvetica-Bold', fontSize=7.5, leading=9.5,
        textColor=colors.HexColor('#0f172a'), alignment=1,
    )
    td_left = ParagraphStyle('MTDL', parent=normal, fontName='Helvetica-Bold', fontSize=7.8, leading=10, textColor=colors.HexColor('#0f172a'))
    td_center = ParagraphStyle('MTDC', parent=normal, fontName='Helvetica', fontSize=7.8, leading=10, alignment=1, textColor=colors.HexColor('#0f172a'))
    td_right = ParagraphStyle('MTDR', parent=normal, fontName='Helvetica', fontSize=7.8, leading=10, alignment=2, textColor=colors.HexColor('#0f172a'))
    td_total = ParagraphStyle('MTOT', parent=normal, fontName='Helvetica-Bold', fontSize=8.5, leading=11, alignment=2, textColor=colors.HexColor('#0f172a'))

    max_cols_per_page = 9 if page_size == landscape(A3) else 6
    chunks = [contractors[i:i + max_cols_per_page] for i in range(0, len(contractors), max_cols_per_page)] or [[]]

    avail_width = page_size[0] - 40
    name_w = 115
    rate_w = 42

    elements = []
    for chunk_idx, c_chunk in enumerate(chunks):
        if chunk_idx > 0:
            elements.append(PageBreak())

        elements.append(Paragraph(f"PINKCITY ENTERPRISES — STORE MATERIAL DEDUCTION SHEET ({_esc(str(month_label).upper())})", title_style))
        elements.append(Paragraph(f"Generated: {timezone.localdate().strftime('%d-%m-%Y')} | Contractors shown: {len(c_chunk)} of {len(contractors)}", sub_style))
        elements.append(Spacer(1, 8))

        if not c_chunk or not items:
            elements.append(Paragraph("No contractor store issues recorded for the selected filters.", td_left))
            continue

        remaining_w = avail_width - name_w - rate_w
        per_c_w = remaining_w / len(c_chunk)
        qty_w = per_c_w * 0.42
        amt_w = per_c_w * 0.58
        col_widths = [name_w, rate_w] + [w for _ in c_chunk for w in (qty_w, amt_w)]

        # Header row 1 (merged pairs per contractor) & row 2 (Qty / Amt subheaders)
        row1 = [Paragraph("<b>NAME</b>", th_style), Paragraph("<b>rate</b>", th_style)]
        row2 = [Paragraph("", th_style), Paragraph("", th_style)]
        spans = [
            ('SPAN', (0, 0), (0, 1)),
            ('SPAN', (1, 0), (1, 1)),
        ]
        for idx_c, c in enumerate(c_chunk):
            col_start = 2 + idx_c * 2
            row1.extend([Paragraph(f"<b>{_esc(c['name'])}</b>", th_style), Paragraph("", th_style)])
            row2.extend([Paragraph("<b>Qty</b>", th_style), Paragraph("<b>Amt</b>", th_style)])
            spans.append(('SPAN', (col_start, 0), (col_start + 1, 0)))

        table_rows = [row1, row2]
        for it in items:
            r = [
                Paragraph(_esc(it['item_name']), td_left),
                Paragraph(_esc(_fmt_money(it['rate'])), td_center),
            ]
            for c in c_chunk:
                cell = (it.get('cells') or {}).get(c['id'], {'qty': 0, 'amount': 0})
                r.append(Paragraph(_fmt_qty(cell.get('qty')), td_center))
                r.append(Paragraph(_fmt_money(cell.get('amount'), show_zero=False), td_right))
            table_rows.append(r)

        # Total row
        total_row = [Paragraph("<b>TOTAL</b>", td_left), Paragraph("", td_center)]
        for c in c_chunk:
            total_row.append(Paragraph("", td_center))
            total_row.append(Paragraph(f"<u><b>{_fmt_money(c['total_amount'])}</b></u>", td_total))
        table_rows.append(total_row)

        tbl = Table(table_rows, colWidths=col_widths, repeatRows=2)
        tbl_style = [
            ('BACKGROUND', (0, 0), (-1, 1), colors.HexColor('#f1f5f9')),
            ('BACKGROUND', (0, -1), (-1, -1), colors.HexColor('#fff7ed')),
            ('GRID', (0, 0), (-1, -1), 0.6, colors.HexColor('#334155')),
            ('VALIGN', (0, 0), (-1, -1), 'MIDDLE'),
            ('PADDING', (0, 0), (-1, -1), 4),
            *spans,
        ]
        tbl.setStyle(TableStyle(tbl_style))
        elements.append(tbl)

    doc.build(elements)
    buffer.seek(0)
    return buffer.getvalue()


# ────────────────────────── Excel Generators (OpenPyXL) ─────────────────────────────────────────────

def _style_excel_border():
    thin = Side(style='thin', color='94A3B8')
    return Border(left=thin, right=thin, top=thin, bottom=thin)


def generate_individual_bill_excel(bill_data):
    """
    Generate a clean, unified 9-column Excel workbook (.xlsx) for a Contractor's Monthly Bill
    with auto-fitted column widths, wrapped headers, clear section banners, and crisp formatting.
    """
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Contractor Bill"
    ws.views.sheetView[0].showGridLines = True

    contractor = bill_data.get('contractor') or {}
    unit_info = bill_data.get('production_unit') or {}
    month_label = bill_data.get('month_label') or bill_data.get('month_year') or 'All Time'
    c_name = contractor.get('full_name') or contractor.get('username') or 'Contractor'
    total_chargeable = float(bill_data.get('total_chargeable_amount') or 0)
    charge_count = len(bill_data.get('chargeable_items') or [])
    non_charge_count = len(bill_data.get('non_chargeable_items') or [])

    border = _style_excel_border()
    banner_fill = PatternFill(start_color="5C3A21", end_color="5C3A21", fill_type="solid")
    sub_fill = PatternFill(start_color="FFF7ED", end_color="FFF7ED", fill_type="solid")
    meta_fill = PatternFill(start_color="F8FAFC", end_color="F8FAFC", fill_type="solid")
    meta_hi_fill = PatternFill(start_color="FFEDD5", end_color="FFEDD5", fill_type="solid")
    sec1_fill = PatternFill(start_color="FFEDD5", end_color="FFEDD5", fill_type="solid")
    sec2_fill = PatternFill(start_color="E0F2FE", end_color="E0F2FE", fill_type="solid")
    sec3_fill = PatternFill(start_color="DCFCE7", end_color="DCFCE7", fill_type="solid")
    zebra_fill = PatternFill(start_color="F8FAFC", end_color="F8FAFC", fill_type="solid")
    total_fill = PatternFill(start_color="FFF7ED", end_color="FFF7ED", fill_type="solid")

    banner_font = Font(name="Calibri", size=14, bold=True, color="FFFFFF")
    sub_font = Font(name="Calibri", size=11, bold=True, color="9A3412")
    sec1_font = Font(name="Calibri", size=11, bold=True, color="9A3412")
    sec2_font = Font(name="Calibri", size=11, bold=True, color="0369A1")
    sec3_font = Font(name="Calibri", size=11, bold=True, color="15803D")
    th1_font = Font(name="Calibri", size=10, bold=True, color="7C2D12")
    th2_font = Font(name="Calibri", size=10, bold=True, color="0C4A6E")
    th3_font = Font(name="Calibri", size=10, bold=True, color="14532D")
    meta_font = Font(name="Calibri", size=10, bold=True, color="1E293B")
    total_font = Font(name="Calibri", size=10.5, bold=True, color="9A3412")
    data_font = Font(name="Calibri", size=10, color="0F172A")

    # Title Banner (A1:I1) & Sub-banner (A2:I2)
    ws.merge_cells("A1:I1")
    ws["A1"] = "PINKCITY ENTERPRISES — CONTRACTOR STORE MATERIAL DEDUCTION BILL"
    ws["A1"].font = banner_font
    ws["A1"].fill = banner_fill
    ws["A1"].alignment = Alignment(horizontal="center", vertical="center")
    ws.row_dimensions[1].height = 30

    ws.merge_cells("A2:I2")
    ws["A2"] = f"Billing Period: {month_label}   |   Generated: {timezone.localdate().strftime('%d/%m/%Y')}"
    ws["A2"].font = sub_font
    ws["A2"].fill = sub_fill
    ws["A2"].alignment = Alignment(horizontal="center", vertical="center")
    ws.row_dimensions[2].height = 22
    for c_i in range(1, 10):
        ws.cell(row=1, column=c_i).border = border
        ws.cell(row=2, column=c_i).border = border

    ws.row_dimensions[3].height = 10

    # Metadata Card (Rows 4-5 across A..I)
    meta_specs = [
        (4, 1, 3, f"Contractor: {c_name}", meta_fill, meta_font, "left"),
        (4, 4, 6, f"Factory Unit: {unit_info.get('name') or 'All Units'}", meta_fill, meta_font, "left"),
        (4, 7, 9, f"Phone: {contractor.get('phone') or 'N/A'}", meta_fill, meta_font, "left"),
        (5, 1, 3, f"Chargeable Entries: {charge_count}", meta_fill, meta_font, "left"),
        (5, 4, 6, f"Non-Chargeable Entries: {non_charge_count}", meta_fill, meta_font, "left"),
        (5, 7, 9, f"Net Deduction Total: Rs. {total_chargeable:,.2f}", meta_hi_fill, total_font, "right"),
    ]
    for r_i, c_start, c_end, text, fill_obj, font_obj, align_h in meta_specs:
        ws.merge_cells(start_row=r_i, start_column=c_start, end_row=r_i, end_column=c_end)
        cell = ws.cell(row=r_i, column=c_start, value=text)
        cell.font = font_obj
        cell.alignment = Alignment(horizontal=align_h, vertical="center", indent=1 if align_h == "left" else 0)
        ws.row_dimensions[r_i].height = 22
        for c_i in range(c_start, c_end + 1):
            c_obj = ws.cell(row=r_i, column=c_i)
            c_obj.fill = fill_obj
            c_obj.border = border

    ws.row_dimensions[6].height = 12

    # ── Section 1: Consolidated Item-wise Summary (A..I) ──
    sec1_title_row = 7
    ws.merge_cells(start_row=sec1_title_row, start_column=1, end_row=sec1_title_row, end_column=9)
    ws.cell(row=sec1_title_row, column=1, value="1. CONSOLIDATED ITEM-WISE SUMMARY (CHARGEABLE)").font = sec1_font
    ws.row_dimensions[sec1_title_row].height = 22

    # Columns mapped to A..I: A:# | B:Item Code | C:E Item Name | F:Unit | G:Rate | H:Total Qty | I:Total Amount
    h1_row = 8
    ws.row_dimensions[h1_row].height = 24
    sec1_cols = [
        (1, 1, "#", "center"),
        (2, 2, "Item Code", "left"),
        (3, 5, "Item Name", "left"),
        (6, 6, "Unit", "center"),
        (7, 7, "Rate (Rs.)", "right"),
        (8, 8, "Total Qty", "right"),
        (9, 9, "Total Amount (Rs.)", "right"),
    ]
    for c_start, c_end, label, align_h in sec1_cols:
        if c_end > c_start:
            ws.merge_cells(start_row=h1_row, start_column=c_start, end_row=h1_row, end_column=c_end)
        cell = ws.cell(row=h1_row, column=c_start, value=label)
        cell.font = th1_font
        cell.alignment = Alignment(horizontal=align_h, vertical="center", wrap_text=True)
        for c_i in range(c_start, c_end + 1):
            ws.cell(row=h1_row, column=c_i).fill = sec1_fill
            ws.cell(row=h1_row, column=c_i).border = border

    cur_row = h1_row + 1
    for idx, r in enumerate(bill_data.get('chargeable_summary') or [], start=1):
        ws.row_dimensions[cur_row].height = 20
        qty_val = float(r.get('total_qty') or 0)
        ws.merge_cells(start_row=cur_row, start_column=3, end_row=cur_row, end_column=5)
        row_fill = zebra_fill if idx % 2 == 0 else PatternFill(fill_type=None)

        vals = {
            1: (idx, "center", None),
            2: (r.get('item_code') or '', "left", None),
            3: (r.get('item_name') or '', "left", None),
            6: (r.get('unit') or '', "center", None),
            7: (float(r.get('rate') or 0), "right", '#,##0.00'),
            8: (qty_val, "right", _qty_excel_fmt(qty_val)),
            9: (float(r.get('total_amount') or 0), "right", '#,##0.00'),
        }
        for col_i, (val, align_h, num_fmt) in vals.items():
            cell = ws.cell(row=cur_row, column=col_i, value=val)
            cell.font = Font(name="Calibri", size=10, bold=(col_i in (3, 9)), color="0F172A")
            cell.alignment = Alignment(horizontal=align_h, vertical="center")
            if num_fmt:
                cell.number_format = num_fmt
        for c_i in range(1, 10):
            c_obj = ws.cell(row=cur_row, column=c_i)
            c_obj.border = border
            if row_fill.fill_type:
                c_obj.fill = row_fill
        cur_row += 1

    # Section 1 Total Row
    ws.row_dimensions[cur_row].height = 22
    ws.merge_cells(start_row=cur_row, start_column=1, end_row=cur_row, end_column=8)
    tot1_lbl = ws.cell(row=cur_row, column=1, value="TOTAL DEDUCTION (CHARGEABLE)")
    tot1_lbl.font = total_font
    tot1_lbl.alignment = Alignment(horizontal="right", vertical="center")
    tot1_val = ws.cell(row=cur_row, column=9, value=total_chargeable)
    tot1_val.font = total_font
    tot1_val.alignment = Alignment(horizontal="right", vertical="center")
    tot1_val.number_format = '#,##0.00'
    for c_i in range(1, 10):
        ws.cell(row=cur_row, column=c_i).fill = total_fill
        ws.cell(row=cur_row, column=c_i).border = border
    cur_row += 1

    ws.row_dimensions[cur_row].height = 12
    cur_row += 1

    # ── Section 2: Detailed Date-wise Issue Entries (A..I) ──
    ws.merge_cells(start_row=cur_row, start_column=1, end_row=cur_row, end_column=9)
    ws.cell(row=cur_row, column=1, value="2. DETAILED DATE-WISE ISSUE ENTRIES (CHARGEABLE)").font = sec2_font
    ws.row_dimensions[cur_row].height = 22
    cur_row += 1

    det_headers = [
        ("#", "center"),
        ("Date", "center"),
        ("Voucher Ref", "left"),
        ("Issued To (Worker)", "left"),
        ("Item Name", "left"),
        ("Qty", "right"),
        ("Unit", "center"),
        ("Rate (Rs.)", "right"),
        ("Amount (Rs.)", "right"),
    ]
    ws.row_dimensions[cur_row].height = 24
    for c_idx, (h_text, align_h) in enumerate(det_headers, start=1):
        cell = ws.cell(row=cur_row, column=c_idx, value=h_text)
        cell.fill = sec2_fill
        cell.font = th2_font
        cell.border = border
        cell.alignment = Alignment(horizontal=align_h, vertical="center", wrap_text=True)
    cur_row += 1

    for idx, it in enumerate(bill_data.get('chargeable_items') or [], start=1):
        ws.row_dimensions[cur_row].height = 20
        qty_val = float(it.get('qty') or 0)
        row_fill = zebra_fill if idx % 2 == 0 else PatternFill(fill_type=None)
        row_vals = [
            (idx, "center", None),
            (_fmt_date_dmy(it.get('issue_date')), "center", None),
            (it.get('voucher_no') or '', "left", None),
            (it.get('contractor_person_name') or 'Self', "left", None),
            (it.get('item_name') or '', "left", None),
            (qty_val, "right", _qty_excel_fmt(qty_val)),
            (it.get('unit') or '', "center", None),
            (float(it.get('rate') or 0), "right", '#,##0.00'),
            (float(it.get('chargeable_total') or 0), "right", '#,##0.00'),
        ]
        for c_idx, (val, align_h, num_fmt) in enumerate(row_vals, start=1):
            cell = ws.cell(row=cur_row, column=c_idx, value=val)
            cell.font = Font(name="Calibri", size=10, bold=(c_idx in (5, 9)), color="0F172A")
            cell.border = border
            cell.alignment = Alignment(horizontal=align_h, vertical="center")
            if num_fmt:
                cell.number_format = num_fmt
            if row_fill.fill_type:
                cell.fill = row_fill
        cur_row += 1

    # ── Section 3: Non-Chargeable Material Reference (A..I) ──
    nc_summary = bill_data.get('non_chargeable_summary') or []
    if nc_summary:
        ws.row_dimensions[cur_row].height = 12
        cur_row += 1

        ws.merge_cells(start_row=cur_row, start_column=1, end_row=cur_row, end_column=9)
        ws.cell(row=cur_row, column=1, value="3. NON-CHARGEABLE MATERIAL REFERENCE (Rs. 0.00 DEDUCTED)").font = sec3_font
        ws.row_dimensions[cur_row].height = 22
        cur_row += 1

        ws.row_dimensions[cur_row].height = 24
        nc_cols = [
            (1, 1, "#", "center"),
            (2, 2, "Item Code", "left"),
            (3, 5, "Item Name", "left"),
            (6, 6, "Unit", "center"),
            (7, 8, "Total Qty", "right"),
            (9, 9, "Deduction", "right"),
        ]
        for c_start, c_end, label, align_h in nc_cols:
            if c_end > c_start:
                ws.merge_cells(start_row=cur_row, start_column=c_start, end_row=cur_row, end_column=c_end)
            cell = ws.cell(row=cur_row, column=c_start, value=label)
            cell.font = th3_font
            cell.alignment = Alignment(horizontal=align_h, vertical="center", wrap_text=True)
            for c_i in range(c_start, c_end + 1):
                ws.cell(row=cur_row, column=c_i).fill = sec3_fill
                ws.cell(row=cur_row, column=c_i).border = border
        cur_row += 1

        for idx, r in enumerate(nc_summary, start=1):
            ws.row_dimensions[cur_row].height = 20
            qty_val = float(r.get('total_qty') or 0)
            ws.merge_cells(start_row=cur_row, start_column=3, end_row=cur_row, end_column=5)
            ws.merge_cells(start_row=cur_row, start_column=7, end_row=cur_row, end_column=8)
            vals = {
                1: (idx, "center", None),
                2: (r.get('item_code') or '', "left", None),
                3: (r.get('item_name') or '', "left", None),
                6: (r.get('unit') or '', "center", None),
                7: (qty_val, "right", _qty_excel_fmt(qty_val)),
                9: ("Rs. 0.00 (Free)", "right", None),
            }
            for col_i, (val, align_h, num_fmt) in vals.items():
                cell = ws.cell(row=cur_row, column=col_i, value=val)
                cell.font = data_font
                cell.alignment = Alignment(horizontal=align_h, vertical="center")
                if num_fmt:
                    cell.number_format = num_fmt
            for c_i in range(1, 10):
                ws.cell(row=cur_row, column=c_i).border = border
            cur_row += 1

    # Auto-fit all columns with generous minimums so zero labels or numbers clip
    _auto_fit_excel_columns(
        ws,
        min_widths={1: 6, 2: 14, 3: 18, 4: 22, 5: 26, 6: 11, 7: 13, 8: 15, 9: 22},
    )

    out = io.BytesIO()
    wb.save(out)
    out.seek(0)
    return out.getvalue()


def generate_matrix_bill_excel(matrix_data):
    """
    Generate Excel (.xlsx) Multi-Contractor Monthly Matrix matching the physical sheet:
    NAME | rate | Contractor 1 (Qty | Amt) | Contractor 2 (Qty | Amt) | ...
    """
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Contractor Bill Matrix"

    contractors = matrix_data.get('contractors') or []
    items = matrix_data.get('items') or []
    month_label = matrix_data.get('month_label') or matrix_data.get('month') or 'All Time'

    border = _style_excel_border()
    hdr_fill = PatternFill(start_color="F1F5F9", end_color="F1F5F9", fill_type="solid")
    tot_fill = PatternFill(start_color="FFF7ED", end_color="FFF7ED", fill_type="solid")
    hdr_font = Font(name="Calibri", size=11, bold=True, color="0F172A")
    bold_font = Font(name="Calibri", size=11, bold=True, color="0F172A")

    # Title Row
    total_cols = max(2, 2 + len(contractors) * 2)
    ws.cell(row=1, column=1, value=f"PINKCITY ENTERPRISES — CONTRACTOR MATERIAL DEDUCTION MATRIX ({month_label})").font = Font(name="Calibri", size=13, bold=True, color="8B5A2B")
    ws.merge_cells(start_row=1, start_column=1, end_row=1, end_column=total_cols)

    # Row 2: Group headers (NAME, rate, Contractor names merged over 2 cols)
    # Row 3: Qty | Amt subheaders
    ws.cell(row=2, column=1, value="NAME")
    ws.cell(row=2, column=2, value="rate")
    ws.merge_cells(start_row=2, start_column=1, end_row=3, end_column=1)
    ws.merge_cells(start_row=2, start_column=2, end_row=3, end_column=2)

    for idx_c, c in enumerate(contractors):
        col_q = 3 + idx_c * 2
        col_a = col_q + 1
        ws.cell(row=2, column=col_q, value=c['name'])
        ws.merge_cells(start_row=2, start_column=col_q, end_row=2, end_column=col_a)
        ws.cell(row=3, column=col_q, value="Qty")
        ws.cell(row=3, column=col_a, value="Amount")

    for r_i in (2, 3):
        for c_i in range(1, total_cols + 1):
            cell = ws.cell(row=r_i, column=c_i)
            cell.fill = hdr_fill
            cell.font = hdr_font
            cell.border = border
            cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)

    # Item rows
    cur_row = 4
    for it in items:
        c1 = ws.cell(row=cur_row, column=1, value=it['item_name'])
        c1.font = bold_font
        c1.border = border
        c1.alignment = Alignment(horizontal="left", vertical="center")

        c2 = ws.cell(row=cur_row, column=2, value=float(it['rate']))
        c2.border = border
        c2.alignment = Alignment(horizontal="center", vertical="center")
        c2.number_format = '#,##0.##'

        for idx_c, c in enumerate(contractors):
            col_q = 3 + idx_c * 2
            col_a = col_q + 1
            cell_data = (it.get('cells') or {}).get(c['id'], {'qty': 0, 'amount': 0})
            q_val = float(cell_data.get('qty') or 0)
            a_val = float(cell_data.get('amount') or 0)

            cq = ws.cell(row=cur_row, column=col_q, value=q_val if q_val != 0 else None)
            cq.border = border
            cq.alignment = Alignment(horizontal="center", vertical="center")
            cq.number_format = _qty_excel_fmt(q_val)

            ca = ws.cell(row=cur_row, column=col_a, value=a_val)
            ca.border = border
            ca.alignment = Alignment(horizontal="right", vertical="center")
            ca.number_format = '#,##0.00' if abs(a_val - round(a_val)) >= 1e-6 else '#,##0'

        cur_row += 1

    # Totals row
    ws.row_dimensions[cur_row].height = 22
    ws.cell(row=cur_row, column=1, value="TOTAL").font = bold_font
    ws.cell(row=cur_row, column=1).border = border
    ws.cell(row=cur_row, column=1).fill = tot_fill
    ws.cell(row=cur_row, column=2, value="").border = border
    ws.cell(row=cur_row, column=2).fill = tot_fill

    for idx_c, c in enumerate(contractors):
        col_q = 3 + idx_c * 2
        col_a = col_q + 1
        cq = ws.cell(row=cur_row, column=col_q, value="")
        cq.border = border
        cq.fill = tot_fill

        tot_val = float(c['total_amount'])
        ca = ws.cell(row=cur_row, column=col_a, value=tot_val)
        ca.border = border
        ca.fill = tot_fill
        ca.font = Font(name="Calibri", size=11, bold=True, underline="single", color="0F172A")
        ca.alignment = Alignment(horizontal="right", vertical="center")
        ca.number_format = '#,##0.00' if abs(tot_val - round(tot_val)) >= 1e-6 else '#,##0'

    min_w = {1: 24, 2: 11}
    for idx_c, c in enumerate(contractors):
        q_col = 3 + idx_c * 2
        a_col = q_col + 1
        name_half = max(11, (len(c['name']) + 6) // 2)
        min_w[q_col] = max(10, name_half)
        min_w[a_col] = max(14, name_half + 2)
    _auto_fit_excel_columns(ws, min_widths=min_w)

    out = io.BytesIO()
    wb.save(out)
    out.seek(0)
    return out.getvalue()
