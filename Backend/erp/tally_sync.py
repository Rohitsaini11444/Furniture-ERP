"""
TallyPrime 7.2 Integration Engine (Phase 1A: Store Material In -> Tally Purchase Vouchers)

Handles:
- Automatic Tally company resolution from Tally PO number (PEPL (Str) vs PE (Str))
- Unique supplier-prefixed Voucher Number generation (Option B: e.g. VP-001, MS-001)
- Grouping multi-row StoreMaterialIn entries into single supplier-bill Purchase vouchers
- Pre-export validation (master mappings, duplicate voucher checks, company conflicts)
- TallyPrime 7.2 Item-Invoice Purchase XML generation (no taxes, clears per-row ORDERNO)
- Master Data sync from Tally native XML exports or pre-filled ERP->Tally Excel workbooks
"""
from collections import OrderedDict
from datetime import datetime
from decimal import Decimal, ROUND_HALF_UP
import io
import re
import xml.etree.ElementTree as ET

import openpyxl
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter
from django.db import transaction
from django.utils import timezone

from .models import ProductionUnit, StoreItem, StoreItemCategory, StoreMaterialIn, Supplier


TALLY_COMPANIES = ('PEPL (Str)', 'PE (Str)')

COMPANY_PROFILES = {
    'PEPL (Str)': {
        'company_name': 'PEPL (Str)',
        'mailing_name': 'PINKCITY ENTERPRISES (P) LTD.',
        'gstin': '08AADCP4381R2ZO',
        'state': 'Rajasthan',
        'pincode': '302022',
    },
    'PE (Str)': {
        'company_name': 'PE (Str)',
        'mailing_name': 'PINKCITY ENTERPRISES',
        'gstin': '08ABXPS4077R1Z8',
        'state': 'Rajasthan',
        'pincode': '302022',
    },
}

DEFAULT_TALLY_VOUCHER_TYPE = 'Purchase'
DEFAULT_TALLY_PURCHASE_LEDGER = 'Purchase'

# Units that only make sense in ERP and should be mapped to Tally UOM (e.g. No.)
UNMAPPED_ERP_ONLY_UNITS = {'pcs', 'pc', 'piece', 'pieces', 'meter', 'meters'}

LEGACY_UNIT_TO_TALLY = {
    'pcs': 'No.',
    'pc': 'No.',
    'piece': 'No.',
    'pieces': 'No.',
    'meter': 'Mtr',
    'meters': 'Mtr',
}


def canonicalize_store_unit(raw_unit):
    """Map legacy ERP-only unit labels ('pcs', 'meter') to Tally UOMs ('No.', 'Mtr')."""
    val = (raw_unit or '').strip()
    if not val:
        return ''
    return LEGACY_UNIT_TO_TALLY.get(val.lower(), val)


def normalize_tally_company(raw_val):
    """Normalize arbitrary company aliases to canonical 'PEPL (Str)' or 'PE (Str)'."""
    if not raw_val:
        return None
    s = str(raw_val).strip()
    upper = s.upper()
    if upper in ('PEPL (STR)', 'PEPL', 'PINKCITY ENTERPRISES (P) LTD', 'PINKCITY ENTERPRISES (P) LTD.'):
        return 'PEPL (Str)'
    if upper in ('PE (STR)', 'PE', 'PINKCITY ENTERPRISES'):
        return 'PE (Str)'
    if 'PEPL' in upper:
        return 'PEPL (Str)'
    if s in TALLY_COMPANIES:
        return s
    return None


def infer_tally_company(tally_po_no=None, explicit_company=None):
    """
    Decision 1 (Option B): Auto-detect Tally company from PO number first,
    falling back to explicit company selection when no PO is present.
    """
    po_inferred = StoreMaterialIn.infer_tally_company_from_po(tally_po_no)
    if po_inferred:
        return po_inferred
    return normalize_tally_company(explicit_company)


def resolve_tally_party_ledger(supplier):
    if not supplier:
        return ''
    return supplier.tally_ledger_name if supplier.tally_ledger_name else (supplier.name or '').strip()


def resolve_tally_item_name(item):
    if not item:
        return ''
    return item.tally_item_name if item.tally_item_name else (item.item_name or '').strip()


def resolve_tally_unit(item, row_unit=None):
    if item and item.tally_unit:
        return item.tally_unit
    return (row_unit or (item.unit if item else '') or '').strip()


def resolve_tally_godown(production_unit):
    if not production_unit:
        return ''
    return production_unit.tally_godown_name if production_unit.tally_godown_name else (production_unit.name or '').strip()


def build_tally_voucher_no(supplier, bill_no):
    """
    Decision 2 (Option B): Build unique Tally VOUCHERNUMBER using supplier short code prefix
    (e.g. short_code='VP', bill_no='001' -> 'VP-001').
    Avoids double-prefixing if bill_no already starts with '{short_code}-' or '{short_code}/'.
    """
    prefix = (getattr(supplier, 'tally_short_code', None) or '').strip().upper()
    raw_bill = str(bill_no or '').strip()
    if not prefix or not raw_bill:
        return None
    upper_bill = raw_bill.upper()
    if upper_bill.startswith(f"{prefix}-") or upper_bill.startswith(f"{prefix}/"):
        return raw_bill
    return f"{prefix}-{raw_bill}"


def _format_qty_num(qty_dec):
    norm = qty_dec.normalize()
    text = format(norm, 'f')
    if '.' in text:
        text = text.rstrip('0').rstrip('.')
    return text or '0'


def _format_tally_date_yyyymmdd(dt):
    if not dt:
        return ''
    if isinstance(dt, str):
        dt = datetime.strptime(dt, '%Y-%m-%d').date()
    return dt.strftime('%Y%m%d')


def _format_tally_order_due_date(dt):
    if not dt:
        return ''
    if isinstance(dt, str):
        dt = datetime.strptime(dt, '%Y-%m-%d').date()
    return dt.strftime('%d-%b-%y')


def _quantize_money(val):
    return Decimal(str(val or '0.00')).quantize(Decimal('0.01'), rounding=ROUND_HALF_UP)


def _quantize_qty(val):
    return Decimal(str(val or '0.000')).quantize(Decimal('0.001'), rounding=ROUND_HALF_UP)


def group_material_in_bills(rows_qs):
    """
    Group individual StoreMaterialIn rows into logical supplier bills.
    Rows with the same (supplier_id, normalized bill_no, inward_date) combine into one
    Tally Purchase voucher with multiple inventory rows.
    """
    rows = list(
        rows_qs.select_related('supplier', 'item', 'production_unit', 'received_by')
        .order_by('-inward_date', 'bill_no', 'created_at')
    )

    grouped = OrderedDict()
    for row in rows:
        bill_clean = (row.bill_no or '').strip()
        key = (str(row.supplier_id), bill_clean.lower(), row.inward_date.isoformat() if row.inward_date else '')
        if key not in grouped:
            grouped[key] = {
                'bill_key': f"{row.supplier_id}::{bill_clean}::{row.inward_date.isoformat() if row.inward_date else ''}",
                'supplier': row.supplier,
                'supplier_id': str(row.supplier_id),
                'supplier_name': row.supplier.name if row.supplier else '',
                'tally_ledger_name': resolve_tally_party_ledger(row.supplier),
                'tally_short_code': (row.supplier.tally_short_code or '').strip() if row.supplier else '',
                'bill_no': bill_clean,
                'inward_date': row.inward_date,
                'bill_date': row.bill_date or row.inward_date,
                'rows': [],
                'companies_seen': set(),
                'bill_dates_seen': set(),
                'po_numbers': [],
                'remarks': [],
                'total_amount': Decimal('0.00'),
                'exported_all': True,
                'exported_any': False,
                'last_exported_at': None,
            }

        bucket = grouped[key]
        bucket['rows'].append(row)
        row_company = infer_tally_company(row.tally_po_no, row.tally_company)
        if row_company:
            bucket['companies_seen'].add(row_company)
        if row.bill_date:
            bucket['bill_dates_seen'].add(row.bill_date)
        if row.tally_po_no and row.tally_po_no.strip() not in bucket['po_numbers']:
            bucket['po_numbers'].append(row.tally_po_no.strip())
        if row.remark and row.remark.strip() and row.remark.strip() not in bucket['remarks']:
            bucket['remarks'].append(row.remark.strip())

        qty_dec = _quantize_qty(row.qty)
        rate_dec = _quantize_money(row.bill_rate)
        line_amt = _quantize_money(qty_dec * rate_dec)
        bucket['total_amount'] += line_amt

        if row.tally_exported:
            bucket['exported_any'] = True
            if row.tally_exported_at and (
                not bucket['last_exported_at'] or row.tally_exported_at > bucket['last_exported_at']
            ):
                bucket['last_exported_at'] = row.tally_exported_at
        else:
            bucket['exported_all'] = False

    # Finalize resolved company & voucher number for each bill
    bills = []
    for bucket in grouped.values():
        companies = sorted(bucket['companies_seen'])
        if len(companies) == 1:
            resolved_company = companies[0]
        else:
            resolved_company = None

        if bucket['bill_dates_seen']:
            bucket['bill_date'] = min(bucket['bill_dates_seen'])

        bucket['resolved_company'] = resolved_company
        bucket['tally_voucher_no'] = build_tally_voucher_no(bucket['supplier'], bucket['bill_no'])
        bucket['narration'] = ' | '.join(bucket['remarks'])
        bills.append(bucket)

    return bills


def _indian_fy_year(dt):
    if not dt:
        return None
    if isinstance(dt, str):
        try:
            dt = datetime.strptime(dt, '%Y-%m-%d').date()
        except Exception:
            return None
    return dt.year if dt.month >= 4 else dt.year - 1


def validate_bills_for_tally(bills, existing_exported_qs=None):
    """
    Pre-flight validation before generating Tally XML.
    Populates 'errors' (blocking) and 'warnings' (informational) on each bill dict.
    """
    if existing_exported_qs is None:
        existing_exported_qs = StoreMaterialIn.objects.filter(tally_exported=True)

    # Track previously exported (company, fy, tally_voucher_no) -> bill_key to detect cross-bill collisions
    db_voucher_owners = {}
    for exp in existing_exported_qs.values('tally_company', 'tally_voucher_no', 'supplier_id', 'bill_no', 'inward_date'):
        vch = (exp['tally_voucher_no'] or '').strip().upper()
        comp = normalize_tally_company(exp['tally_company']) or ''
        fy = _indian_fy_year(exp['inward_date'])
        if vch and comp:
            owner_key = f"{exp['supplier_id']}::{(exp['bill_no'] or '').strip()}::{exp['inward_date'].isoformat() if exp['inward_date'] else ''}"
            db_voucher_owners.setdefault((comp, fy, vch), set()).add(owner_key)

    batch_voucher_owners = {}
    for bill in bills:
        comp = bill.get('resolved_company') or ''
        vch = (bill.get('tally_voucher_no') or '').strip().upper()
        fy = _indian_fy_year(bill.get('inward_date'))
        if comp and vch:
            batch_voucher_owners.setdefault((comp, fy, vch), []).append(bill['bill_key'])

    for bill in bills:
        errors = []
        warnings = []
        sup = bill.get('supplier')

        if not bill.get('bill_no'):
            errors.append('Supplier Bill / Invoice # is missing.')
        if not bill.get('inward_date'):
            errors.append('Inward Date is missing.')

        # Company validation (Decision 1)
        companies_seen = sorted(bill['companies_seen'])
        if len(companies_seen) > 1:
            errors.append(
                f"Mixed Tally companies inside one bill ({', '.join(companies_seen)}). "
                "A single Tally voucher can belong to only one company."
            )
        elif not bill.get('resolved_company'):
            errors.append(
                'Tally Company could not be determined. Enter a Tally PO No. (e.g. MPO/.../PEPL-... or PE-...) '
                'or select PEPL (Str) / PE (Str) on the bill.'
            )

        # Supplier short code & ledger validation (Decision 2 & 4)
        if not sup:
            errors.append('Supplier is missing.')
        else:
            if not (sup.tally_short_code or '').strip():
                errors.append(
                    f"Supplier '{sup.name}' is missing a Tally Short Code (e.g. VP, MS) needed for unique Voucher No."
                )
            if not (sup.tally_ledger_name or '').strip():
                warnings.append(
                    f"Supplier '{sup.name}' has no explicit Tally Ledger Name; defaulting to '{sup.name}'."
                )

        # Duplicate Voucher Number collision check (within same company & financial year)
        comp = bill.get('resolved_company') or ''
        vch_norm = (bill.get('tally_voucher_no') or '').strip().upper()
        fy = _indian_fy_year(bill.get('inward_date'))
        if comp and vch_norm:
            if len(batch_voucher_owners.get((comp, fy, vch_norm), [])) > 1:
                errors.append(
                    f"Duplicate Tally Voucher No. '{bill['tally_voucher_no']}' detected across multiple bills in this export."
                )
            existing_owners = db_voucher_owners.get((comp, fy, vch_norm), set())
            if existing_owners and any(o != bill['bill_key'] for o in existing_owners):
                errors.append(
                    f"Tally Voucher No. '{bill['tally_voucher_no']}' was already exported for another bill in {comp}."
                )

        if len(bill['bill_dates_seen']) > 1:
            warnings.append('Rows in this bill have different Bill Dates; using the earliest Bill Date.')

        if bill.get('exported_all'):
            warnings.append('This bill was already exported to Tally XML previously.')

        # Line-item level checks
        for idx, row in enumerate(bill['rows'], start=1):
            item = row.item
            if not item:
                errors.append(f"Row {idx}: Store item missing.")
                continue

            if not (item.tally_item_name or '').strip():
                warnings.append(
                    f"Row {idx} ({item.item_name}): Tally Stock Item Name not explicitly set; using '{item.item_name}'."
                )

            resolved_unit = resolve_tally_unit(item, row.unit)
            if not resolved_unit:
                errors.append(f"Row {idx} ({item.item_name}): Unit is missing.")
            elif not (item.tally_unit or '').strip() and resolved_unit.lower() in UNMAPPED_ERP_ONLY_UNITS:
                errors.append(
                    f"Row {idx} ({item.item_name}): ERP unit '{resolved_unit}' needs a Tally Unit mapping (e.g. 'No.', 'Mtr', 'Kg.')."
                )

            if not row.production_unit:
                errors.append(f"Row {idx} ({item.item_name}): Factory Unit / Godown is missing.")
            elif not (row.production_unit.tally_godown_name or '').strip():
                warnings.append(
                    f"Row {idx}: Factory Unit '{row.production_unit.name}' has no explicit Tally Godown Name; using '{row.production_unit.name}'."
                )

            if _quantize_qty(row.qty) <= Decimal('0.000'):
                errors.append(f"Row {idx} ({item.item_name}): Quantity must be greater than 0.")
            if _quantize_money(row.bill_rate) < Decimal('0.00'):
                errors.append(f"Row {idx} ({item.item_name}): Rate cannot be negative.")

        # Deduplicate warnings while preserving order
        bill['errors'] = list(OrderedDict.fromkeys(errors))
        bill['warnings'] = list(OrderedDict.fromkeys(warnings))
        bill['is_valid'] = len(bill['errors']) == 0

    return bills


def _sub_text(parent, tag, text, **attrib):
    el = ET.SubElement(parent, tag, attrib)
    el.text = '' if text is None else str(text)
    return el


def _indent_xml(elem, level=0):
    indent = '\n' + level * ' '
    if len(elem):
        if not elem.text or not elem.text.strip():
            elem.text = indent + ' '
        for child in elem:
            _indent_xml(child, level + 1)
        if not elem[-1].tail or not elem[-1].tail.strip():
            elem[-1].tail = indent
    if level and (not elem.tail or not elem.tail.strip()):
        elem.tail = indent


def generate_material_in_tally_xml(
    bills,
    company_name,
    purchase_ledger=DEFAULT_TALLY_PURCHASE_LEDGER,
    voucher_type=DEFAULT_TALLY_VOUCHER_TYPE,
):
    """
    Generate TallyPrime 7.2 compatible Purchase Voucher XML for validated Material In bills.
    Matches the exported Purchase Item-Invoice schema (no GST tax ledgers, per-item ORDERNO).
    """
    norm_company = normalize_tally_company(company_name) or company_name
    if not norm_company:
        raise ValueError('Target Tally Company name is required.')

    profile = COMPANY_PROFILES.get(norm_company, {
        'company_name': norm_company,
        'mailing_name': norm_company,
        'gstin': '',
        'state': 'Rajasthan',
        'pincode': '302022',
    })

    envelope = ET.Element('ENVELOPE')
    header = ET.SubElement(envelope, 'HEADER')
    _sub_text(header, 'TALLYREQUEST', 'Import Data')

    body = ET.SubElement(envelope, 'BODY')
    import_data = ET.SubElement(body, 'IMPORTDATA')
    req_desc = ET.SubElement(import_data, 'REQUESTDESC')
    _sub_text(req_desc, 'REPORTNAME', 'Vouchers')
    static_vars = ET.SubElement(req_desc, 'STATICVARIABLES')
    _sub_text(static_vars, 'SVCURRENTCOMPANY', norm_company)

    req_data = ET.SubElement(import_data, 'REQUESTDATA')

    for bill in bills:
        tally_msg = ET.SubElement(req_data, 'TALLYMESSAGE', {'xmlns:UDF': 'TallyUDF'})
        voucher = ET.SubElement(tally_msg, 'VOUCHER', {
            'VCHTYPE': voucher_type,
            'ACTION': 'Create',
            'OBJVIEW': 'Invoice Voucher View',
        })

        sup = bill['supplier']
        party_ledger = resolve_tally_party_ledger(sup)
        inward_ymd = _format_tally_date_yyyymmdd(bill['inward_date'])
        bill_ymd = _format_tally_date_yyyymmdd(bill['bill_date'] or bill['inward_date'])
        supplier_state = (sup.state_name or '').strip() or profile['state']
        supplier_gstin = (sup.gstin or '').strip().upper()
        gst_reg_type = 'Regular' if supplier_gstin else 'Unregistered/Consumer'
        vch_no = bill['tally_voucher_no']
        bill_no = bill['bill_no']

        if sup.address and sup.address.strip():
            addr_list = ET.SubElement(voucher, 'ADDRESS.LIST', {'TYPE': 'String'})
            for line in sup.address.splitlines():
                if line.strip():
                    _sub_text(addr_list, 'ADDRESS', line.strip())

        _sub_text(voucher, 'DATE', inward_ymd)
        _sub_text(voucher, 'REFERENCEDATE', bill_ymd)
        _sub_text(voucher, 'VCHSTATUSDATE', inward_ymd)
        _sub_text(voucher, 'GSTREGISTRATIONTYPE', gst_reg_type)
        _sub_text(voucher, 'STATENAME', supplier_state)
        if bill.get('narration'):
            _sub_text(voucher, 'NARRATION', bill['narration'])
        _sub_text(voucher, 'OBJECTUPDATEACTION', 'Create')
        _sub_text(voucher, 'COUNTRYOFRESIDENCE', 'India')
        if supplier_gstin:
            _sub_text(voucher, 'PARTYGSTIN', supplier_gstin)
        _sub_text(voucher, 'PLACEOFSUPPLY', supplier_state)
        _sub_text(voucher, 'VOUCHERTYPENAME', voucher_type)
        _sub_text(voucher, 'PARTYNAME', party_ledger)
        _sub_text(voucher, 'PARTYLEDGERNAME', party_ledger)
        _sub_text(voucher, 'VOUCHERNUMBER', vch_no)
        _sub_text(voucher, 'BASICBUYERNAME', norm_company)
        _sub_text(voucher, 'CMPGSTREGISTRATIONTYPE', 'Regular')
        _sub_text(voucher, 'REFERENCE', bill_no)
        _sub_text(voucher, 'PARTYMAILINGNAME', party_ledger)
        _sub_text(voucher, 'CONSIGNEEMAILINGNAME', profile['mailing_name'])
        _sub_text(voucher, 'CONSIGNEEPINCODE', profile['pincode'])
        _sub_text(voucher, 'CONSIGNEESTATENAME', profile['state'])
        _sub_text(voucher, 'CMPGSTSTATE', profile['state'])
        _sub_text(voucher, 'CONSIGNEECOUNTRYNAME', 'India')
        _sub_text(voucher, 'BASICBASEPARTYNAME', party_ledger)
        _sub_text(voucher, 'NUMBERINGSTYLE', 'Manual')
        _sub_text(voucher, 'PERSISTEDVIEW', 'Invoice Voucher View')
        _sub_text(voucher, 'VCHENTRYMODE', 'Item Invoice')
        _sub_text(voucher, 'EFFECTIVEDATE', inward_ymd)
        _sub_text(voucher, 'ISINVOICE', 'Yes')
        _sub_text(voucher, 'ISVATDUTYPAID', 'Yes')
        _sub_text(voucher, 'DIFFACTUALQTY', 'No')
        _sub_text(voucher, 'ISCANCELLED', 'No')
        _sub_text(voucher, 'ISOPTIONAL', 'No')

        bill_total = Decimal('0.00')

        for row in bill['rows']:
            item = row.item
            stock_item_name = resolve_tally_item_name(item)
            tally_unit = resolve_tally_unit(item, row.unit)
            godown_name = resolve_tally_godown(row.production_unit)
            qty_dec = _quantize_qty(row.qty)
            rate_dec = _quantize_money(row.bill_rate)
            line_amt = _quantize_money(qty_dec * rate_dec)
            bill_total += line_amt

            qty_str = f"{_format_qty_num(qty_dec)} {tally_unit}".strip()
            rate_str = f"{rate_dec:.2f}/{tally_unit}".strip('/')
            neg_amt_str = f"-{line_amt:.2f}"

            inv_entry = ET.SubElement(voucher, 'ALLINVENTORYENTRIES.LIST')
            _sub_text(inv_entry, 'STOCKITEMNAME', stock_item_name)
            _sub_text(inv_entry, 'GSTOVRDNTYPEOFSUPPLY', 'Goods')
            _sub_text(inv_entry, 'GSTRATEINFERAPPLICABILITY', 'As per Masters/Company')
            _sub_text(inv_entry, 'GSTHSNINFERAPPLICABILITY', 'As per Masters/Company')
            _sub_text(inv_entry, 'ISDEEMEDPOSITIVE', 'Yes')
            _sub_text(inv_entry, 'ISLASTDEEMEDPOSITIVE', 'Yes')
            _sub_text(inv_entry, 'RATE', rate_str)
            _sub_text(inv_entry, 'AMOUNT', neg_amt_str)
            _sub_text(inv_entry, 'ACTUALQTY', f" {qty_str}")
            _sub_text(inv_entry, 'BILLEDQTY', f" {qty_str}")

            batch_alloc = ET.SubElement(inv_entry, 'BATCHALLOCATIONS.LIST')
            _sub_text(batch_alloc, 'GODOWNNAME', godown_name)
            _sub_text(batch_alloc, 'BATCHNAME', 'Primary Batch')
            _sub_text(batch_alloc, 'DESTINATIONGODOWNNAME', godown_name)
            if row.tally_po_no and row.tally_po_no.strip():
                _sub_text(batch_alloc, 'ORDERNO', row.tally_po_no.strip())
                if row.tally_po_due_date:
                    due_str = _format_tally_order_due_date(row.tally_po_due_date)
                    _sub_text(batch_alloc, 'ORDERDUEDATE', due_str, P=due_str)
            _sub_text(batch_alloc, 'AMOUNT', neg_amt_str)
            _sub_text(batch_alloc, 'ACTUALQTY', f" {qty_str}")
            _sub_text(batch_alloc, 'BILLEDQTY', f" {qty_str}")

            acct_alloc = ET.SubElement(inv_entry, 'ACCOUNTINGALLOCATIONS.LIST')
            _sub_text(acct_alloc, 'LEDGERNAME', purchase_ledger)
            _sub_text(acct_alloc, 'ISDEEMEDPOSITIVE', 'Yes')
            _sub_text(acct_alloc, 'ISPARTYLEDGER', 'No')
            _sub_text(acct_alloc, 'ISLASTDEEMEDPOSITIVE', 'Yes')
            _sub_text(acct_alloc, 'AMOUNT', neg_amt_str)

        pos_total_str = f"{bill_total:.2f}"
        party_entry = ET.SubElement(voucher, 'LEDGERENTRIES.LIST')
        _sub_text(party_entry, 'LEDGERNAME', party_ledger)
        _sub_text(party_entry, 'ISDEEMEDPOSITIVE', 'No')
        _sub_text(party_entry, 'ISPARTYLEDGER', 'Yes')
        _sub_text(party_entry, 'ISLASTDEEMEDPOSITIVE', 'No')
        _sub_text(party_entry, 'AMOUNT', pos_total_str)

        bill_alloc = ET.SubElement(party_entry, 'BILLALLOCATIONS.LIST')
        _sub_text(bill_alloc, 'NAME', bill_no)
        _sub_text(bill_alloc, 'BILLTYPE', 'New Ref')
        _sub_text(bill_alloc, 'AMOUNT', pos_total_str)

    _indent_xml(envelope)
    xml_bytes = ET.tostring(envelope, encoding='utf-8', xml_declaration=True)
    return xml_bytes.decode('utf-8')


# ────────────────────────── Tally Master Mapping Template & Importer ─────────────────────────────────────

def _strip_tally_control_chars(xml_text):
    """Strip Tally's non-XML-1.0 control character entities like &#4; before parsing."""
    cleaned = re.sub(r'&#0*(?:[1-8]|1[1-2]|1[4-9]|2[0-9]|3[01]);', '', xml_text, flags=re.IGNORECASE)
    cleaned = re.sub(r'[\x00-\x08\x0b\x0c\x0e-\x1f]', '', cleaned)
    return cleaned


def _suggest_short_code(name, used_codes):
    words = re.findall(r'[A-Za-z0-9]+', (name or '').upper())
    if not words:
        base = 'SUP'
    elif len(words) == 1:
        base = words[0][:3]
    else:
        base = ''.join(w[0] for w in words[:3])
    base = base[:12] or 'SUP'
    candidate = base
    counter = 1
    while candidate in used_codes:
        candidate = f"{base[:9]}{counter}"
        counter += 1
    used_codes.add(candidate)
    return candidate


def _clean_match_key(val):
    return re.sub(r'[\s_\-\.\(\)\/]+', '', (val or '').strip().lower())


def _safe_excel_cell(val):
    if val is None:
        return ''
    return str(val).strip()


def build_tally_master_mapping_workbook():
    """
    Generate a pre-filled 3-sheet Excel workbook containing existing ERP Suppliers,
    Store Items, and Factory Units so the user/Tally guy can populate exact Tally names.
    """
    wb = openpyxl.Workbook()

    header_fill = PatternFill(start_color='8B5A2B', end_color='8B5A2B', fill_type='solid')
    header_font = Font(name='Segoe UI', size=10, bold=True, color='FFFFFF')

    def _style_sheet(ws, headers, col_widths):
        ws.append(headers)
        for idx in range(1, len(headers) + 1):
            c = ws.cell(row=1, column=idx)
            c.fill = header_fill
            c.font = header_font
            c.alignment = Alignment(horizontal='center', vertical='center')
            ws.column_dimensions[get_column_letter(idx)].width = col_widths[idx - 1]
        ws.freeze_panes = 'A2'

    # Sheet 1: Suppliers
    ws_sup = wb.active
    ws_sup.title = 'Suppliers'
    _style_sheet(
        ws_sup,
        ['ERP Supplier Name', 'Tally Ledger Name', 'Tally Short Code (Prefix)', 'GSTIN', 'State Name', 'Phone', 'Address'],
        [34, 34, 24, 20, 16, 16, 42],
    )
    for sup in Supplier.objects.all().order_by('name'):
        ws_sup.append([
            sup.name,
            sup.tally_ledger_name or sup.name,
            sup.tally_short_code or '',
            sup.gstin or '',
            sup.state_name or '',
            sup.phone or '',
            sup.address or '',
        ])

    # Sheet 2: Store Items
    ws_item = wb.create_sheet('Store Items')
    _style_sheet(
        ws_item,
        ['ERP Item Code', 'ERP Item Name', 'Category', 'ERP Unit', 'Tally Stock Item Name', 'Tally Unit', 'Rate'],
        [16, 36, 22, 12, 36, 16, 12],
    )
    for it in StoreItem.objects.select_related('category').all().order_by('item_code'):
        ws_item.append([
            it.item_code,
            it.item_name,
            it.category.name if it.category else '',
            it.unit or 'pcs',
            it.tally_item_name or it.item_name,
            it.tally_unit or '',
            float(it.current_rate or it.base_rate or 0),
        ])

    # Sheet 3: Factory Units (Godowns)
    ws_unit = wb.create_sheet('Godowns')
    _style_sheet(
        ws_unit,
        ['ERP Unit Code', 'ERP Unit Name', 'Tally Godown Name', 'Location'],
        [18, 28, 28, 36],
    )
    for pu in ProductionUnit.objects.all().order_by('unit_code'):
        ws_unit.append([
            pu.unit_code,
            pu.name,
            pu.tally_godown_name or pu.name,
            pu.location or '',
        ])

    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)
    return buf.getvalue()


@transaction.atomic
def import_tally_masters_from_xml(xml_bytes, auto_suggest_short_codes=False):
    """
    Parse TallyPrime XML master export (Stock Items, Ledgers under Sundry Creditors, Godowns)
    and sync them into ERP StoreItem, Supplier, and ProductionUnit records.
    """
    if isinstance(xml_bytes, bytes):
        try:
            text = xml_bytes.decode('utf-8-sig')
        except UnicodeDecodeError:
            text = xml_bytes.decode('utf-16', errors='replace')
    else:
        text = str(xml_bytes)

    cleaned_xml = _strip_tally_control_chars(text)
    root = ET.fromstring(cleaned_xml)

    existing_suppliers = list(Supplier.objects.all())
    sup_by_key = {_clean_match_key(s.tally_ledger_name or s.name): s for s in existing_suppliers}
    for s in existing_suppliers:
        sup_by_key.setdefault(_clean_match_key(s.name), s)
    used_codes = {s.tally_short_code.upper() for s in existing_suppliers if s.tally_short_code}

    existing_items = list(StoreItem.objects.all())
    item_by_key = {_clean_match_key(i.tally_item_name or i.item_name): i for i in existing_items}
    for i in existing_items:
        item_by_key.setdefault(_clean_match_key(i.item_name), i)
    used_item_codes = {i.item_code.upper() for i in existing_items if i.item_code}

    existing_units = list(ProductionUnit.objects.all())
    unit_by_key = {_clean_match_key(u.tally_godown_name or u.name): u for u in existing_units}
    for u in existing_units:
        unit_by_key.setdefault(_clean_match_key(u.name), u)
        unit_by_key.setdefault(_clean_match_key(u.unit_code), u)

    default_cat, _ = StoreItemCategory.objects.get_or_create(
        name='General Materials',
        defaults={'code': 'GEN_MAT'},
    )

    stats = {
        'suppliers_created': 0,
        'suppliers_updated': 0,
        'items_created': 0,
        'items_updated': 0,
        'godowns_updated': 0,
        'godowns_unmatched': [],
    }

    # Collect custom group parent chain so sub-groups under Sundry Creditors are recognized
    group_parents = {}
    for grp_el in root.iter('GROUP'):
        g_name = (grp_el.attrib.get('NAME') or grp_el.findtext('NAME') or '').strip().lower()
        g_parent = (grp_el.findtext('PARENT') or '').strip().lower()
        if g_name and g_parent:
            group_parents[g_name] = g_parent

    def _is_creditor_group(parent_name):
        seen = set()
        cur = (parent_name or '').strip().lower()
        while cur and cur not in seen:
            if 'creditor' in cur or 'supplier' in cur:
                return True
            seen.add(cur)
            cur = group_parents.get(cur, '')
        return False

    for ledger_el in root.iter('LEDGER'):
        name = ledger_el.attrib.get('NAME') or (ledger_el.findtext('NAME') or '')
        name = name.strip('\r\n')
        if not name or not name.strip():
            continue
        parent = (ledger_el.findtext('PARENT') or '').strip()
        if not _is_creditor_group(parent):
            continue

        gstin = (ledger_el.findtext('PARTYGSTIN') or ledger_el.findtext('GSTIN') or '').strip().upper()
        state = (ledger_el.findtext('LEDSTATENAME') or ledger_el.findtext('STATENAME') or '').strip()
        phone = (ledger_el.findtext('LEDGERPHONE') or ledger_el.findtext('LEDGERMOBILE') or '').strip()
        addr_lines = [a.text.strip() for a in ledger_el.findall('.//ADDRESS') if a.text and a.text.strip()]
        address = '\n'.join(addr_lines)

        key = _clean_match_key(name)
        sup = sup_by_key.get(key)
        if sup:
            sup.tally_ledger_name = name
            if gstin and not sup.gstin:
                sup.gstin = gstin
            if state and not sup.state_name:
                sup.state_name = state
            if phone and not sup.phone:
                sup.phone = phone
            if address and not sup.address:
                sup.address = address
            if auto_suggest_short_codes and not sup.tally_short_code:
                sup.tally_short_code = _suggest_short_code(name, used_codes)
            sup.save()
            stats['suppliers_updated'] += 1
        else:
            short_code = _suggest_short_code(name, used_codes) if auto_suggest_short_codes else None
            sup = Supplier.objects.create(
                name=name.strip(),
                tally_ledger_name=name,
                tally_short_code=short_code,
                gstin=gstin or None,
                state_name=state or None,
                phone=phone or None,
                address=address or None,
            )
            sup_by_key[key] = sup
            stats['suppliers_created'] += 1

    for item_el in root.iter('STOCKITEM'):
        name = item_el.attrib.get('NAME') or (item_el.findtext('NAME') or '')
        name = name.strip('\r\n')
        if not name or not name.strip():
            continue
        tally_unit = (item_el.findtext('BASEUNITS') or '').strip()
        cat_name = (item_el.findtext('PARENT') or '').strip()

        cat_obj = default_cat
        if cat_name and cat_name.lower() not in ('primary', 'not applicable'):
            cat_obj = StoreItemCategory.objects.filter(name__iexact=cat_name).first()
            if not cat_obj:
                cat_code = re.sub(r'[^A-Z0-9]', '', cat_name.upper())[:20] or 'CAT'
                if StoreItemCategory.objects.filter(code=cat_code).exists():
                    cat_code = f"{cat_code[:15]}_{StoreItemCategory.objects.count() + 1}"
                cat_obj = StoreItemCategory.objects.create(name=cat_name, code=cat_code)

        key = _clean_match_key(name)
        item = item_by_key.get(key)
        if item:
            item.tally_item_name = name
            update_fields = ['tally_item_name', 'updated_at']
            if tally_unit:
                item.tally_unit = tally_unit
                item.unit = tally_unit[:30]
                update_fields.extend(['tally_unit', 'unit'])
            item.save(update_fields=update_fields)
            stats['items_updated'] += 1
        else:
            base_code = f"TL-{re.sub(r'[^A-Z0-9]', '', name.upper())[:12]}" or 'TL-ITEM'
            code = base_code
            idx = 1
            while code in used_item_codes:
                code = f"{base_code[:9]}-{idx}"
                idx += 1
            used_item_codes.add(code)

            item = StoreItem.objects.create(
                item_code=code,
                item_name=name.strip(),
                category=cat_obj,
                unit=(tally_unit[:30] if tally_unit else 'pcs'),
                tally_item_name=name,
                tally_unit=tally_unit or None,
            )
            item_by_key[key] = item
            stats['items_created'] += 1

    for gd_el in root.iter('GODOWN'):
        g_name = gd_el.attrib.get('NAME') or (gd_el.findtext('NAME') or '')
        g_name = g_name.strip('\r\n')
        if not g_name or not g_name.strip():
            continue
        key = _clean_match_key(g_name)
        pu = unit_by_key.get(key)
        if pu:
            pu.tally_godown_name = g_name
            pu.save(update_fields=['tally_godown_name', 'updated_at'])
            stats['godowns_updated'] += 1
        elif g_name.strip() not in stats['godowns_unmatched']:
            stats['godowns_unmatched'].append(g_name.strip())

    return stats


@transaction.atomic
def import_tally_masters_from_excel(file_obj):
    """
    Import/update Tally master mappings from the 3-sheet Excel workbook
    (Suppliers, Store Items, Godowns).
    """
    wb = openpyxl.load_workbook(file_obj, data_only=True)

    stats = {
        'suppliers_created': 0,
        'suppliers_updated': 0,
        'items_created': 0,
        'items_updated': 0,
        'godowns_updated': 0,
        'errors': [],
    }

    def _sheet_map(ws):
        rows = list(ws.iter_rows(values_only=True))
        if not rows:
            return {}, []
        headers = [str(c).strip().lower() if c is not None else '' for c in rows[0]]
        col_map = {h: idx for idx, h in enumerate(headers) if h}
        return col_map, rows[1:]

    def _col(row, col_map, *candidates):
        for cand in candidates:
            if cand in col_map and col_map[cand] < len(row):
                return _safe_excel_cell(row[col_map[cand]])
        for cand in candidates:
            for h, idx in col_map.items():
                if cand in h and idx < len(row):
                    return _safe_excel_cell(row[idx])
        return ''

    # 1. Suppliers sheet
    for name in wb.sheetnames:
        if 'supplier' in name.lower():
            col_map, data_rows = _sheet_map(wb[name])
            existing_sups = list(Supplier.objects.all())
            by_name = {s.name.strip().lower(): s for s in existing_sups}
            by_code = {s.tally_short_code.upper(): s for s in existing_sups if s.tally_short_code}

            for r_idx, row in enumerate(data_rows, start=2):
                if not row or all(c is None for c in row):
                    continue
                erp_name = _col(row, col_map, 'erp supplier name', 'supplier name', 'name')
                tally_ledger = _col(row, col_map, 'tally ledger name', 'tally ledger', 'ledger name')
                short_code = _col(row, col_map, 'tally short code (prefix)', 'tally short code', 'short code', 'prefix').upper()
                gstin = _col(row, col_map, 'gstin', 'gstin/uin').upper()
                state = _col(row, col_map, 'state name', 'state')
                phone = _col(row, col_map, 'phone', 'mobile')
                address = _col(row, col_map, 'address')

                lookup_name = erp_name or tally_ledger
                if not lookup_name:
                    continue

                sup = by_name.get(lookup_name.lower()) or by_name.get((tally_ledger or '').lower())
                if short_code and short_code in by_code and (not sup or by_code[short_code].id != sup.id):
                    stats['errors'].append(
                        f"Suppliers row {r_idx}: Short code '{short_code}' is already assigned to '{by_code[short_code].name}'."
                    )
                    continue

                if sup:
                    if tally_ledger:
                        sup.tally_ledger_name = tally_ledger
                    if short_code:
                        sup.tally_short_code = short_code
                        by_code[short_code] = sup
                    if gstin:
                        sup.gstin = gstin
                    if state:
                        sup.state_name = state
                    if phone:
                        sup.phone = phone
                    if address:
                        sup.address = address
                    sup.save()
                    stats['suppliers_updated'] += 1
                else:
                    new_sup = Supplier.objects.create(
                        name=lookup_name,
                        tally_ledger_name=tally_ledger or lookup_name,
                        tally_short_code=short_code or None,
                        gstin=gstin or None,
                        state_name=state or None,
                        phone=phone or None,
                        address=address or None,
                    )
                    by_name[lookup_name.lower()] = new_sup
                    if short_code:
                        by_code[short_code] = new_sup
                    stats['suppliers_created'] += 1

    # 2. Store Items sheet
    for name in wb.sheetnames:
        if 'item' in name.lower():
            col_map, data_rows = _sheet_map(wb[name])
            existing_items = list(StoreItem.objects.all())
            by_code = {i.item_code.strip().upper(): i for i in existing_items if i.item_code}
            by_name = {i.item_name.strip().lower(): i for i in existing_items if i.item_name}
            default_cat, _ = StoreItemCategory.objects.get_or_create(
                name='General Materials',
                defaults={'code': 'GEN_MAT'},
            )

            for r_idx, row in enumerate(data_rows, start=2):
                if not row or all(c is None for c in row):
                    continue
                item_code = _col(row, col_map, 'erp item code', 'item code', 'code')
                item_name = _col(row, col_map, 'erp item name', 'item name', 'name')
                cat_name = _col(row, col_map, 'category')
                erp_unit = _col(row, col_map, 'erp unit', 'unit')
                tally_name = _col(row, col_map, 'tally stock item name', 'tally item name', 'tally stock item')
                tally_unit = _col(row, col_map, 'tally unit', 'tally uom')
                rate_raw = _col(row, col_map, 'rate', 'base rate')

                item = None
                if item_code:
                    item = by_code.get(item_code.upper())
                if not item and item_name:
                    item = by_name.get(item_name.lower())
                if not item and tally_name:
                    item = by_name.get(tally_name.lower())

                if item:
                    update_fields = ['tally_item_name', 'tally_unit', 'updated_at']
                    if tally_name:
                        item.tally_item_name = tally_name
                    if tally_unit:
                        item.tally_unit = tally_unit
                        item.unit = tally_unit[:30]
                        update_fields.append('unit')
                    item.save(update_fields=update_fields)
                    stats['items_updated'] += 1
                elif item_name or tally_name:
                    final_name = item_name or tally_name
                    final_code = item_code or f"TL-{re.sub(r'[^A-Z0-9]', '', final_name.upper())[:10]}-{r_idx}"
                    while final_code.upper() in by_code:
                        final_code = f"{final_code[:12]}-{r_idx}"
                    cat_obj = default_cat
                    if cat_name:
                        cat_obj = StoreItemCategory.objects.filter(name__iexact=cat_name).first()
                        if not cat_obj:
                            c_code = re.sub(r'[^A-Z0-9]', '', cat_name.upper())[:20] or f"CAT{r_idx}"
                            cat_obj, _ = StoreItemCategory.objects.get_or_create(name=cat_name, defaults={'code': c_code})
                    try:
                        rate_dec = Decimal(rate_raw) if rate_raw else Decimal('0.00')
                    except Exception:
                        rate_dec = Decimal('0.00')
                    resolved_tally_unit = tally_unit or (
                        canonicalize_store_unit(erp_unit)
                        if erp_unit and erp_unit.lower() not in UNMAPPED_ERP_ONLY_UNITS
                        else None
                    )
                    new_item = StoreItem.objects.create(
                        item_code=final_code,
                        item_name=final_name,
                        category=cat_obj,
                        unit=(resolved_tally_unit[:30] if resolved_tally_unit else (erp_unit or 'pcs')),
                        tally_item_name=tally_name or final_name,
                        tally_unit=resolved_tally_unit,
                        base_rate=rate_dec,
                        current_rate=rate_dec,
                    )
                    by_code[final_code.upper()] = new_item
                    by_name[final_name.lower()] = new_item
                    stats['items_created'] += 1

    # 3. Godowns sheet
    for name in wb.sheetnames:
        if 'godown' in name.lower() or 'unit' in name.lower():
            col_map, data_rows = _sheet_map(wb[name])
            existing_units = list(ProductionUnit.objects.all())
            by_code = {u.unit_code.strip().upper(): u for u in existing_units if u.unit_code}
            by_name = {u.name.strip().lower(): u for u in existing_units if u.name}

            for row in data_rows:
                if not row or all(c is None for c in row):
                    continue
                u_code = _col(row, col_map, 'erp unit code', 'unit code', 'code')
                u_name = _col(row, col_map, 'erp unit name', 'unit name', 'name')
                gd_name = _col(row, col_map, 'tally godown name', 'godown name', 'godown')
                if not gd_name:
                    continue
                pu = (by_code.get(u_code.upper()) if u_code else None) or (by_name.get(u_name.lower()) if u_name else None)
                if pu:
                    pu.tally_godown_name = gd_name
                    pu.save(update_fields=['tally_godown_name', 'updated_at'])
                    stats['godowns_updated'] += 1

    return stats


def get_tally_mapping_summary(search=None):
    """Return unmapped counts and lists so admins can quickly close gaps before export."""
    suppliers_qs = Supplier.objects.all().order_by('name')
    items_qs = StoreItem.objects.filter(is_active=True).order_by('item_code')
    units_qs = ProductionUnit.objects.filter(is_active=True).order_by('unit_code')

    q = (search or '').strip().lower()

    all_unmapped_suppliers = [
        {
            'id': str(s.id),
            'name': s.name,
            'tally_ledger_name': s.tally_ledger_name or '',
            'tally_short_code': s.tally_short_code or '',
            'missing_short_code': not bool((s.tally_short_code or '').strip()),
            'missing_ledger_name': not bool((s.tally_ledger_name or '').strip()),
        }
        for s in suppliers_qs
        if not (s.tally_short_code or '').strip() or not (s.tally_ledger_name or '').strip()
    ]

    all_unmapped_items = [
        {
            'id': str(it.id),
            'item_code': it.item_code,
            'item_name': it.item_name,
            'unit': it.unit,
            'tally_item_name': it.tally_item_name or '',
            'tally_unit': it.tally_unit or '',
            'missing_tally_unit': (
                not bool((it.tally_unit or '').strip())
                or (it.unit or '').strip().lower() in UNMAPPED_ERP_ONLY_UNITS
            ),
            'missing_tally_name': not bool((it.tally_item_name or '').strip()),
        }
        for it in items_qs
        if not (it.tally_unit or '').strip()
        or (it.unit or '').strip().lower() in UNMAPPED_ERP_ONLY_UNITS
        or not (it.tally_item_name or '').strip()
    ]
    all_unmapped_items.sort(key=lambda x: (not x['missing_tally_unit'], x['item_code'] or ''))

    all_unmapped_units = [
        {
            'id': str(u.id),
            'unit_code': u.unit_code,
            'name': u.name,
            'tally_godown_name': u.tally_godown_name or '',
        }
        for u in units_qs
        if not (u.tally_godown_name or '').strip()
    ]

    if q:
        filtered_suppliers = [
            s for s in all_unmapped_suppliers
            if q in s['name'].lower() or q in s['tally_ledger_name'].lower() or q in s['tally_short_code'].lower()
        ]
        filtered_items = [
            it for it in all_unmapped_items
            if (
                q in it['item_code'].lower()
                or q in it['item_name'].lower()
                or q in it['tally_item_name'].lower()
                or q in (it['unit'] or '').lower()
            )
        ]
        filtered_units = [
            u for u in all_unmapped_units
            if q in u['name'].lower() or q in (u['unit_code'] or '').lower() or q in u['tally_godown_name'].lower()
        ]
    else:
        filtered_suppliers = all_unmapped_suppliers
        filtered_items = all_unmapped_items
        filtered_units = all_unmapped_units

    return {
        'suppliers_total': suppliers_qs.count(),
        'suppliers_unmapped_count': len(all_unmapped_suppliers),
        'unmapped_suppliers': filtered_suppliers[:100],
        'items_total': items_qs.count(),
        'items_unmapped_count': len(all_unmapped_items),
        'unmapped_items': filtered_items[:100],
        'units_total': units_qs.count(),
        'units_unmapped_count': len(all_unmapped_units),
        'unmapped_units': filtered_units,
    }
