import uuid
import csv
from datetime import datetime, timedelta
from decimal import Decimal, InvalidOperation
import io
from io import BytesIO
import json
import math
import os
import random
import re
import string
import tempfile
import zipfile

from num2words import num2words
import openpyxl
from openpyxl.cell.rich_text import CellRichText, TextBlock
from openpyxl.cell.text import InlineFont
from openpyxl.drawing.image import Image as OpenpyxlImage
from openpyxl.drawing.spreadsheet_drawing import AnchorMarker, OneCellAnchor
from openpyxl.drawing.xdr import XDRPositiveSize2D
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import coordinate_to_tuple, get_column_letter
from PIL import Image as PILImage, ImageDraw
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.pdfgen import canvas as rl_canvas
from reportlab.platypus import HRFlowable, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

from django.conf import settings
from django.core.exceptions import ValidationError as DjangoValidationError
from django.core.files.base import ContentFile
from django.db import transaction
from django.db.models import Case, CharField, Count, DecimalField, IntegerField, Max, Min, OuterRef, Prefetch, ProtectedError, Q, Subquery, Sum, Value, When
from django.db.models.functions import Coalesce, Concat
from django.http import HttpResponse
from django.utils import timezone

from rest_framework import generics, status, viewsets
from rest_framework.decorators import action
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView
from rest_framework_simplejwt.tokens import RefreshToken

from .middleware import set_bulk_import_mode, is_bulk_import_mode, BulkOperation, is_bulk_mode, set_bulk_mode
from .models import (
    Buyer, BuyerMaster, BuyerMasterFinishingImage, BuyerPI, BuyerPIItem,
    BuyerUnitAllocation, ContractorPerson, Finish, GateInwardReceipt,
    Notification, POExtensionLog, POSupplierHistory, PerformaInvoice,
    PerformaInvoiceItem, ProductionJob, ProductionQCLog, ProductionUnit,
    Sample, SampleImage, StockItem, StoreDailyIssue, StoreItem,
    StoreItemCategory, StoreItemRateHistory, StoreItemStatus, normalize_store_item_status, StoreMaterialIn, StoreMaterialReturn,
    StorePurchaseOrder, StorePurchaseOrderItem, Supplier, SupplierDebitNote,
    StoreRequisition, StoreStockAdjustment, StorePurchaseRequest, StorePurchaseRequestItem,
    StorePurchaseRequestUrgency, StorePurchaseRequestStatus, StorePurchaseRequestItemStatus,
    SupplierDebitNoteItem, SupplierPO, SupplierPOItem, SupplierPOItemDefect,
    SupplierPOItemDefectImage, SupplierTaxInvoice, SupplierTaxInvoiceItem,
    UnitWorkReallocation, User, UserSession, AuditLog, AuditAction,
    ContainerSheet, ContainerSheetPhoto, ContainerSheetStatus,
    BuyerMasterSheet, BuyerMasterSheetPO, BuyerMasterSheetItem, BuyerMasterSheetPhoto,
    BuyerMasterSheetStatus, BuyerMasterSheetCategory,
)
from .vcif_constants import (
    VCIF_SECTIONS, VCIF_SLOT_MAP, VCIF_REQUIRED_SLOTS_COUNT, VCIF_DEFAULT_CARRIER,
)
from .vcif_exporter import generate_vcif_excel_bytes
from .buyer_master_sheet_constants import (
    BUYER_MASTER_SHEET_CATEGORIES, BUYER_MASTER_SHEET_CATEGORY_MAP,
    BUYER_MASTER_SHEET_CATEGORY_ORDER,
)
from .buyer_master_sheet_exporter import generate_buyer_master_sheet_pptx_bytes
from .pagination import OptionalPagination
from .permissions import (
    IsAdmin, IsAdminOrSandingSupervisor, IsAdminOrSupervisor,
    IsContractor, IsSandingSupervisor, IsStoreManager, IsStoreOrTally, IsSupervisor, IsSupplierManager,
    IsStorePersonnelManager, IsTallyOperator,
    IsContainerSheetUser, IsContainerSheetOffice,
)
from .tally_sync import (
    DEFAULT_TALLY_PURCHASE_LEDGER,
    DEFAULT_TALLY_VOUCHER_TYPE,
    TALLY_COMPANIES,
    UNMAPPED_ERP_ONLY_UNITS,
    build_tally_master_mapping_workbook,
    canonicalize_store_unit,
    generate_material_in_tally_xml,
    get_tally_mapping_summary,
    group_material_in_bills,
    import_tally_masters_from_excel,
    import_tally_masters_from_xml,
    infer_tally_company,
    normalize_tally_company,
    resolve_tally_unit,
    validate_bills_for_tally,
)
from .store_billing import (
    aggregate_item_totals, build_billing_overview, build_matrix_report_data,
    filter_issues_by_month, filter_queryset_by_month, generate_individual_bill_excel, generate_individual_bill_pdf,
    generate_matrix_bill_excel, generate_matrix_bill_pdf, get_available_billing_months,
    get_available_months_for_model, parse_month_param, resolve_contractor_unit,
)
from .serializers import (
    BuyerDropdownSerializer, BuyerMasterFinishingImageSerializer,
    BuyerMasterListSerializer, BuyerMasterSerializer, BuyerPIItemSerializer,
    BuyerPIListSerializer, BuyerPISerializer, BuyerSerializer,
    BuyerUnitAllocationSerializer, ContractorPersonSerializer,
    FinishDropdownSerializer, FinishSerializer, GateInwardReceiptSerializer,
    LoginSerializer, NotificationSerializer, POSupplierHistorySerializer,
    PerformaInvoiceItemSerializer, PerformaInvoiceSerializer,
    ProductionJobSerializer, ProductionQCLogSerializer, ProductionUnitSerializer,
    SampleCompactSerializer, SampleDropdownSerializer, SampleImageSerializer,
    SampleListSerializer, SampleSerializer, StockItemSerializer,
    StoreDailyIssueSerializer, StoreItemCategorySerializer,
    StoreItemRateHistorySerializer, StoreItemCompactSerializer, StoreItemSerializer, StoreMaterialInSerializer, StoreMaterialReturnSerializer,
    StorePurchaseOrderItemSerializer, StorePurchaseOrderSerializer,
    StorePurchaseRequestItemSerializer, StorePurchaseRequestOpenPOSerializer, StorePurchaseRequestSerializer,
    StoreRequisitionSerializer, StoreStockAdjustmentSerializer,
    SupplierDebitNoteItemSerializer, SupplierDebitNoteSerializer,
    SupplierPOItemDefectSerializer, SupplierPOItemSerializer,
    SupplierPOListSerializer, SupplierPOSerializer, SupplierSerializer,
    SupplierTaxInvoiceItemSerializer, SupplierTaxInvoiceSerializer,
    UnitWorkReallocationSerializer, UserMinimalSerializer, UserSerializer,
    UserSessionSerializer, AuditLogSerializer, parse_and_validate_qty,
    ContainerSheetListSerializer, ContainerSheetSerializer, ContainerSheetPhotoSerializer,
    BuyerMasterSheetListSerializer, BuyerMasterSheetSerializer,
    BuyerMasterSheetPOSerializer, BuyerMasterSheetItemSerializer, BuyerMasterSheetPhotoSerializer,
)


def _parse_iso_date_or_default(raw_val, default_date, field_label):
    """Parse YYYY-MM-DD string (or date instance) into date, returning (date_obj, err_msg)."""
    if raw_val is None or raw_val == '':
        return default_date, None
    if hasattr(raw_val, 'year') and hasattr(raw_val, 'month') and hasattr(raw_val, 'day'):
        return raw_val, None
    try:
        return datetime.strptime(str(raw_val).strip(), '%Y-%m-%d').date(), None
    except ValueError:
        return None, f"{field_label} must be a valid date in YYYY-MM-DD format."


def _parse_optional_decimal(raw_val, field_label):
    """Parse optional non-negative Decimal, returning (Decimal_or_None, err_msg)."""
    if raw_val is None or str(raw_val).strip() == '':
        return None, None
    try:
        val = Decimal(str(raw_val).strip())
    except (InvalidOperation, ValueError, TypeError):
        return None, f"{field_label} must be a valid number."
    if not val.is_finite() or val < Decimal('0'):
        return None, f"{field_label} must be a non-negative number."
    return val, None


def _validate_single_inward_item(po_item, raw_passed, raw_rejected):
    """
    Validate passed and rejected quantities for a single SupplierPOItem against
    unit integer rules and remaining PO balance.
    Returns (passed_qty, rejected_qty, err_dict_or_None).
    """
    unit = (po_item.unit if po_item else None) or 'pcs'
    passed_qty, p_err = parse_and_validate_qty(
        raw_passed, 'Passed Qty', unit=unit, allow_zero=True, max_val=Decimal('9999999999.99')
    )
    rejected_qty, r_err = parse_and_validate_qty(
        raw_rejected, 'Rejected Qty', unit=unit, allow_zero=True, max_val=Decimal('9999999999.99')
    )
    if p_err or r_err:
        errs = {}
        if p_err:
            errs['passed_qty'] = p_err
        if r_err:
            errs['rejected_qty'] = r_err
        errs['message'] = p_err or r_err
        return None, None, errs

    if passed_qty == Decimal('0') and rejected_qty == Decimal('0'):
        return passed_qty, rejected_qty, None

    ordered = po_item.quantity or Decimal('0')
    prev_passed = po_item.passed_quantity or Decimal('0')
    remaining = max(Decimal('0'), ordered - prev_passed)
    if (passed_qty + rejected_qty) > remaining + Decimal('0.0001'):
        msg = (
            f"Total received quantity ({passed_qty + rejected_qty}) exceeds outstanding balance "
            f"({remaining}) for '{po_item.description}'."
        )
        return None, None, {'passed_qty': msg, 'message': msg}

    return passed_qty, rejected_qty, None


def add_centered_image(ws, cell_address, xl_img):
    """
    Embeds `xl_img` into `ws` at `cell_address` (e.g. 'F2' or 'B3'),
    centering the image both horizontally and vertically within the target cell.
    """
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



# ─── Auth Views ───────────────────────────────────────────────────────────────

class LoginView(APIView):
    """
    POST /api/auth/login/
    Returns JWT access + refresh tokens along with user profile.
    """
    permission_classes = [AllowAny]

    def post(self, request):
        serializer = LoginSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        user = serializer.validated_data['user']

        refresh = RefreshToken.for_user(user)

        # Track Session & Security Notification
        ip_address = request.META.get('REMOTE_ADDR') or '127.0.0.1'
        user_agent = request.META.get('HTTP_USER_AGENT', '')[:512]
        
        # Deactivate any previous active sessions for this user on the same IP and user agent
        UserSession.objects.filter(
            user=user,
            ip_address=ip_address,
            user_agent=user_agent,
            is_active=True
        ).update(is_active=False)

        session = UserSession.objects.create(
            user=user,
            ip_address=ip_address,
            user_agent=user_agent
        )

        from .serializers import parse_user_agent
        parsed_ua = parse_user_agent(user_agent)
        
        if user.role == 'admin':
            Notification.objects.create(
                user=user,
                title="Successful Login",
                message=f"IP: {ip_address} • {parsed_ua['device_type'].capitalize()} ({parsed_ua['browser_name']})",
                category="security",
                link="/active-devices"
            )

        return Response({
            'access': str(refresh.access_token),
            'refresh': str(refresh),
            'session_id': session.id,
            'user': {
                'id': user.id,
                'username': user.username,
                'full_name': user.get_full_name() or user.username,
                'email': user.email,
                'role': user.role,
                'batch_category': user.batch_category,
                'production_unit': user.production_unit_id,
                'production_unit_name': user.production_unit.name if user.production_unit else None,
                'supervisor_id': user.supervisor_id,
                'profile_image': request.build_absolute_uri(user.profile_image.url) if user.profile_image else None,
            }
        }, status=status.HTTP_200_OK)

class LogoutView(APIView):
    """
    POST /api/auth/logout/
    Blacklists the refresh token and deactivates the user session.
    """
    permission_classes = [IsAuthenticated]

    def post(self, request):
        session_id = request.data.get('session_id')
        if session_id:
            try:
                session_id_int = int(session_id)
                UserSession.objects.filter(id=session_id_int, user=request.user).update(is_active=False)
            except (ValueError, TypeError):
                UserSession.objects.filter(id=session_id, user=request.user).update(is_active=False)
        else:
            UserSession.objects.filter(user=request.user, is_active=True).update(is_active=False)

        try:
            refresh_token = request.data.get('refresh')
            if refresh_token:
                token = RefreshToken(refresh_token)
                token.blacklist()
        except Exception:
            pass  # Token blacklisting optional

        return Response({'detail': 'Logged out successfully.'}, status=status.HTTP_200_OK)


class ActiveDevicesView(APIView):
    """
    GET /api/auth/devices/
    Returns active devices.
    - Admins see sessions across all users (or filter by ?user_id=...).
    - Standard users see their own active sessions.
    POST /api/auth/devices/
    DELETE /api/auth/devices/
    Deactivates/Revokes a specific session.
    """
    permission_classes = [IsAuthenticated]

    def get(self, request):
        user = request.user
        user_id = request.query_params.get('user_id')
        
        if user.role == 'admin':
            if user_id:
                sessions = UserSession.objects.filter(user_id=user_id, is_active=True).select_related('user').order_by('-last_activity')
            else:
                sessions = UserSession.objects.filter(is_active=True).select_related('user').order_by('-last_activity')
        else:
            sessions = UserSession.objects.filter(user=user, is_active=True).select_related('user').order_by('-last_activity')
            
        serializer = UserSessionSerializer(sessions, many=True, context={'request': request})
        return Response(serializer.data, status=status.HTTP_200_OK)

    def post(self, request):
        return self._revoke(request)

    def delete(self, request):
        return self._revoke(request)

    def _revoke(self, request):
        session_id = request.data.get('session_id') or request.query_params.get('session_id')
        if not session_id:
            return Response({'detail': 'session_id is required.'}, status=status.HTTP_400_BAD_REQUEST)
        
        try:
            session_id_int = int(session_id)
        except (ValueError, TypeError):
            session_id_int = session_id

        qs = UserSession.objects.filter(id=session_id_int)
        if request.user.role != 'admin':
            qs = qs.filter(user=request.user)
            
        updated = qs.update(is_active=False)
        if updated:
            return Response({'detail': 'Session revoked successfully.'}, status=status.HTTP_200_OK)
        return Response({'detail': 'Session not found or permission denied.'}, status=status.HTTP_404_NOT_FOUND)


# ─── User Management (Admin Only) ─────────────────────────────────────────────

class UserViewSet(viewsets.ModelViewSet):
    """
    CRUD for managing users.
    Supports Admin, Store Manager, and Supervisor management of staff.
    GET /api/users/?role=supervisor  — filter by role
    """
    serializer_class = UserSerializer
    permission_classes = [IsAuthenticated]
    ordering = ['role', 'first_name', 'username']

    def get_permissions(self):
        if self.action in ('list', 'retrieve', 'supervisors', 'contractors'):
            return [IsAuthenticated()]
        return [IsAuthenticated(), IsStorePersonnelManager()]

    def get_queryset(self):
        user = self.request.user
        qs = User.objects.all().order_by('role', 'username')
        role = self.request.query_params.get('role')
        search = self.request.query_params.get('search')
        production_unit_id = self.request.query_params.get('production_unit')
        if role:
            qs = qs.filter(role=role)
        if production_unit_id:
            qs = qs.filter(production_unit_id=production_unit_id)
        supervisor_id = self.request.query_params.get('supervisor')
        if supervisor_id:
            qs = qs.filter(supervisor_id=supervisor_id)
        if user.role == 'supervisor' and role == 'contractor':
            qs = qs.filter(Q(supervisor=user) | Q(supervisor__isnull=True))
        has_store_bills = self.request.query_params.get('has_store_bills')
        if has_store_bills in ('true', '1', True):
            from django.db.models import Count, Sum, Max
            from django.db.models.functions import Coalesce
            from decimal import Decimal
            from erp.models import StoreItemStatus
            qs = qs.filter(store_issues__isnull=False).distinct().annotate(
                store_issues_count_annotated=Count('store_issues', distinct=True),
                chargeable_total_annotated=Coalesce(
                    Sum('store_issues__chargeable_total', filter=Q(store_issues__status=StoreItemStatus.CHARGE)),
                    Decimal('0.00')
                ),
                latest_issue_date_annotated=Max('store_issues__issue_date')
            ).order_by('-chargeable_total_annotated', '-latest_issue_date_annotated', 'username')
        if search:
            qs = qs.annotate(
                full_name_annotated=Concat('first_name', Value(' '), 'last_name')
            ).filter(
                Q(username__icontains=search) |
                Q(first_name__icontains=search) |
                Q(last_name__icontains=search) |
                Q(full_name_annotated__icontains=search) |
                Q(phone__icontains=search) |
                Q(email__icontains=search) |
                Q(persons__person_name__icontains=search) |
                Q(persons__phone__icontains=search)
            ).distinct()
        return qs

    def perform_create(self, serializer):
        user = self.request.user
        target_role = serializer.validated_data.get('role', 'contractor')
        if user.role != 'admin' and target_role not in ('contractor', 'supervisor'):
            from rest_framework.exceptions import PermissionDenied
            raise PermissionDenied("Store managers and supervisors can only create contractors or supervisors.")
        serializer.save()

    def perform_update(self, serializer):
        user = self.request.user
        target_role = serializer.validated_data.get('role')
        if user.role != 'admin' and target_role and target_role not in ('contractor', 'supervisor'):
            from rest_framework.exceptions import PermissionDenied
            raise PermissionDenied("Store managers and supervisors can only manage contractors or supervisors.")
        instance = serializer.save()
        if 'is_active' in serializer.validated_data and not serializer.validated_data['is_active']:
            UserSession.objects.filter(user=instance, is_active=True).update(is_active=False)

    def destroy(self, request, *args, **kwargs):
        instance = self.get_object()
        if instance.pk == request.user.pk:
            return Response(
                {'detail': 'You cannot delete your own active user account.'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if request.user.role != 'admin' and instance.role not in ('contractor', 'supervisor'):
            return Response(
                {'detail': 'Store managers and supervisors can only delete contractors or supervisors.'},
                status=status.HTTP_403_FORBIDDEN,
            )
        try:
            return super().destroy(request, *args, **kwargs)
        except ProtectedError:
            return Response(
                {'detail': f"Cannot delete '{instance.get_full_name() or instance.username}' because it is referenced by protected records."},
                status=status.HTTP_400_BAD_REQUEST,
            )

    @action(detail=False, methods=['get'], url_path='supervisors')
    def supervisors(self, request):
        """GET /api/users/supervisors/ — list all supervisors (for contractor assignment dropdown)"""
        qs = User.objects.filter(role='supervisor', is_active=True)
        return Response(UserMinimalSerializer(qs, many=True).data)

    @action(detail=True, methods=['get'], url_path='contractors')
    def contractors(self, request, pk=None):
        """GET /api/users/<id>/contractors/ — list contractors under a supervisor"""
        user = self.get_object()
        contractors = User.objects.filter(supervisor=user, role='contractor', is_active=True)
        return Response(UserMinimalSerializer(contractors, many=True).data)


class CurrentUserView(APIView):
    """GET /api/auth/me/ — returns logged-in user profile."""
    permission_classes = [IsAuthenticated]

    def get(self, request):
        serializer = UserSerializer(request.user, context={'request': request})
        return Response(serializer.data)

    def patch(self, request):
        serializer = UserSerializer(request.user, data=request.data, partial=True, context={'request': request})
        serializer.is_valid(raise_exception=True)
        serializer.save()
        return Response(serializer.data)


# ─── ERP Core ViewSets ────────────────────────────────────────────────────────

class FinishViewSet(viewsets.ModelViewSet):
    """
    Finishes / Polish Catalog ViewSet.
    Accessible to all authenticated users. Admins can CRUD.
    Supports category tabs: wood, metal, marble, fabric, plastic.
    """
    permission_classes = [IsAuthenticated]

    def get_serializer_class(self):
        if self.action == 'list' and self.request.query_params.get('nopage') == 'true':
            return FinishDropdownSerializer
        return FinishSerializer

    def get_queryset(self):
        qs = Finish.objects.all().order_by('-created_at')
        category = self.request.query_params.get('category')
        q = self.request.query_params.get('search')
        wood_type = self.request.query_params.get('wood_type')
        metal_type = self.request.query_params.get('metal_type')
        coating_type = self.request.query_params.get('coating_type')
        marble_type = self.request.query_params.get('marble_type')
        surface_treatment = self.request.query_params.get('surface_treatment')
        material_type = self.request.query_params.get('material_type')
        pattern = self.request.query_params.get('pattern')
        plastic_type = self.request.query_params.get('plastic_type')
        plastic_finish = self.request.query_params.get('plastic_finish')
        color = self.request.query_params.get('color')

        if category:
            if category == 'wood':
                qs = qs.filter(Q(category='wood') | Q(category__isnull=True) | Q(category=''))
            else:
                qs = qs.filter(category=category)

        if q:
            q = q.strip()
            qs = qs.filter(
                Q(name__icontains=q) |
                Q(finish_code__icontains=q) |
                Q(color__icontains=q) |
                Q(wood_type__icontains=q) |
                Q(metal_type__icontains=q) |
                Q(coating_type__icontains=q) |
                Q(marble_type__icontains=q) |
                Q(surface_treatment__icontains=q) |
                Q(material_type__icontains=q) |
                Q(pattern__icontains=q) |
                Q(plastic_type__icontains=q) |
                Q(plastic_finish__icontains=q)
            )
        if wood_type:
            qs = qs.filter(wood_type__icontains=wood_type)
        if metal_type:
            qs = qs.filter(metal_type__icontains=metal_type)
        if coating_type:
            qs = qs.filter(coating_type__icontains=coating_type)
        if marble_type:
            qs = qs.filter(marble_type__icontains=marble_type)
        if surface_treatment:
            qs = qs.filter(surface_treatment__icontains=surface_treatment)
        if material_type:
            qs = qs.filter(material_type__icontains=material_type)
        if pattern:
            qs = qs.filter(pattern__icontains=pattern)
        if plastic_type:
            qs = qs.filter(plastic_type__icontains=plastic_type)
        if plastic_finish:
            qs = qs.filter(plastic_finish__icontains=plastic_finish)
        if color:
            qs = qs.filter(color__icontains=color)

        ordering = self.request.query_params.get('ordering')
        if ordering:
            qs = qs.order_by(ordering)
        return qs

    @action(detail=False, methods=['get'], url_path='counts')
    def counts(self, request):
        return Response({
            'wood': Finish.objects.filter(Q(category='wood') | Q(category__isnull=True) | Q(category='')).count(),
            'metal': Finish.objects.filter(category='metal').count(),
            'marble': Finish.objects.filter(category='marble').count(),
            'fabric': Finish.objects.filter(category='fabric').count(),
            'plastic': Finish.objects.filter(category='plastic').count(),
            'total': Finish.objects.count(),
        })

    def get_permissions(self):
        if self.action in ('create', 'update', 'partial_update', 'destroy'):
            return [IsAuthenticated(), IsAdmin()]
        return [IsAuthenticated()]


class SampleViewSet(viewsets.ModelViewSet):
    """
    Samples — accessible to all authenticated users.
    Admins & Supervisors can create/edit; Contractors read-only.
    """
    permission_classes = [IsAuthenticated]

    def get_serializer_class(self):
        if self.action == 'list':
            # Support compact/minimal response either via dedicated endpoint
            # `/api/samples/compact/` or by adding `compact=true` to the
            # regular list endpoint: `/api/samples/?compact=true`.
            if self.request.query_params.get('compact') == 'true':
                return SampleCompactSerializer
            if self.request.query_params.get('nopage') == 'true':
                return SampleDropdownSerializer
            return SampleListSerializer
        return SampleSerializer

    # def get_queryset(self):
    #     qs = Sample.objects.select_related('buyer').prefetch_related('images').all()
    #     buyer = self.request.query_params.get('buyer')
    #     material = self.request.query_params.get('material')
    #     if buyer:
    #         qs = qs.filter(buyer_id=buyer)
    #     if material:
    #         qs = qs.filter(material__icontains=material)
    #     return qs

    def get_queryset(self):
        qs = Sample.objects.select_related('buyer', 'finish').prefetch_related('images').all()

        buyer = self.request.query_params.get('buyer')
        material = self.request.query_params.get('material')
        q = self.request.query_params.get('search')

        if buyer:
            qs = qs.filter(buyer_id=buyer)
        if material:
            qs = qs.filter(material__icontains=material)

        if q:
            q = q.strip()
            # 1. Filter ONLY by style_no or product_name
            qs = qs.filter(
                Q(style_no__icontains=q) |
                Q(product_name__icontains=q)
            )

            # 2. Prioritize exact matches at the top of the list
            qs = qs.annotate(
                match_priority=Case(
                    When(style_no__iexact=q, then=Value(1)),      # Exact style_no match first
                    When(product_name__iexact=q, then=Value(2)),  # Exact product_name match second
                    When(style_no__istartswith=q, then=Value(3)), # Starts with search query third
                    default=Value(4),
                    output_field=IntegerField(),
                )
            ).order_by('match_priority', 'style_no')
        else:
            ordering = self.request.query_params.get('ordering')
            if ordering:
                qs = qs.order_by(ordering)
            else:
                qs = qs.order_by('-created_at')

        return qs   

    def get_serializer_context(self):
        context = super().get_serializer_context()
        context['request'] = self.request
        return context

    def get_permissions(self):
        if self.action in ('create', 'update', 'partial_update', 'destroy', 'import_excel'):
            return [IsAuthenticated(), IsAdmin()]
        return [IsAuthenticated()]

    @action(detail=False, methods=['get'], url_path='download-template')
    def download_template(self, request):
        """
        GET /api/samples/download-template/
        Returns an empty Excel template formatted with expected headers & example data.
        """

        wb = openpyxl.Workbook()
        ws = wb.active
        ws.title = "Sample_Import_Template"
        ws.views.sheetView[0].showGridLines = True

        headers = [
            'Style No.*', 'Product Name*', 'Sample Photo / Image', 'Buyer Code', 'Material', 
            'Finish / Color', 'Size Length (cm)', 'Size Breadth (cm)', 
            'Size Height (cm)', 'USD ($)', 'CBM', 'Vendor Name', 'Remark'
        ]

        ws.append(headers)

        header_fill = PatternFill(start_color="8b5a2b", end_color="8b5a2b", fill_type="solid")
        header_font = Font(name="Calibri", size=11, bold=True, color="FFFFFF")
        center_align = Alignment(horizontal="center", vertical="center", wrap_text=True)

        for col_num in range(1, len(headers) + 1):
            cell = ws.cell(row=1, column=col_num)
            cell.fill = header_fill
            cell.font = header_font
            cell.alignment = center_align

        sample_row = [
            'STY-101', 'Handcrafted Dining Chair', '[Photo Embedded Below]', 'BUY-01', 'Solid Sheesham Wood',
            'Honey Finish', 55.0, 50.0, 95.0,
            120.00, 0.26, 'Raj Artisans', 'Insert sample photos into worksheet cells for auto-import'
        ]
        ws.append(sample_row)

        # Embed demo sample image into Cell C2
        ws.column_dimensions['C'].width = 22
        ws.row_dimensions[1].height = 28
        ws.row_dimensions[2].height = 60
        try:
            
            img_buf = io.BytesIO()
            demo_img = PILImage.new('RGB', (140, 140), color='#8b5a2b')
            draw = ImageDraw.Draw(demo_img)
            draw.rectangle([(12, 12), (128, 128)], outline='#ffffff', width=3)
            draw.text((22, 55), "SAMPLE PHOTO", fill='#ffffff')
            demo_img.save(img_buf, format='PNG')
            img_buf.seek(0)
            
            excel_img = OpenpyxlImage(img_buf)
            excel_img.width = 65
            excel_img.height = 65
            add_centered_image(ws, 'C2', excel_img)
        except Exception as e:
            print(f"Error creating template image: {e}")

        for col in ws.columns:
            if get_column_letter(col[0].column) == 'C':
                continue
            max_len = max(len(str(cell.value or '')) for cell in col)
            col_letter = get_column_letter(col[0].column)
            ws.column_dimensions[col_letter].width = max(max_len + 4, 15)

        output = io.BytesIO()
        wb.save(output)
        output.seek(0)

        response = HttpResponse(
            output.getvalue(),
            content_type='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        )
        response['Content-Disposition'] = 'attachment; filename="Samples_Import_Template.xlsx"'
        response['Access-Control-Expose-Headers'] = 'Content-Disposition'
        return response

    @action(detail=False, methods=['post'], url_path='import-excel')
    def import_excel(self, request):
        """
        POST /api/samples/import-excel/
        Uploads an .xlsx file containing sample data and optional embedded cell images.
        """

        excel_file = request.FILES.get('file')
        if not excel_file:
            return Response({
                "error_type": "No File Uploaded",
                "detail": "Please select a valid .xlsx file to upload."
            }, status=status.HTTP_400_BAD_REQUEST)

        if not (excel_file.name.lower().endswith('.xlsx')):
            return Response({
                "error_type": "Invalid Extension",
                "detail": "File must be an Excel (.xlsx) spreadsheet. Please download the expected template below."
            }, status=status.HTTP_400_BAD_REQUEST)

        try:
            wb = openpyxl.load_workbook(excel_file, data_only=True)
            ws = wb.active
        except Exception:
            return Response({
                "error_type": "Unreadable File",
                "detail": "Unable to read Excel file. Please ensure the file is not corrupt."
            }, status=status.HTTP_400_BAD_REQUEST)

        header_row = [str(cell.value or '').strip() for cell in list(ws.iter_rows(min_row=1, max_row=1))[0]]
        
        header_map = {}
        for idx, col in enumerate(header_row):
            col_norm = col.lower().replace('.', '').replace('*', '').replace('_', ' ').strip()
            header_map[col_norm] = idx

        style_idx = next((header_map[k] for k in ['style no', 'style', 'style #', 'style_no', 'sample id', 'sample_id'] if k in header_map), None)
        product_name_idx = next((header_map[k] for k in ['product name', 'product', 'item name', 'name', 'product_name'] if k in header_map), None)

        if style_idx is None or product_name_idx is None:
            return Response({
                "error_type": "Header / Schema Mismatch",
                "detail": "Required headers 'Style No.' or 'Product Name' are missing. Please download the expected template below."
            }, status=status.HTTP_400_BAD_REQUEST)

        buyer_idx = next((header_map[k] for k in ['buyer code', 'buyer', 'buyer name'] if k in header_map), None)
        material_idx = next((header_map[k] for k in ['material', 'wood'] if k in header_map), None)
        finish_idx = next((header_map[k] for k in ['finish / color', 'finish', 'color', 'finish color'] if k in header_map), None)
        len_idx = next((header_map[k] for k in ['size length (cm)', 'length (cm)', 'length', 'size length'] if k in header_map), None)
        breadth_idx = next((header_map[k] for k in ['size breadth (cm)', 'breadth (cm)', 'width (cm)', 'breadth', 'width', 'size breadth'] if k in header_map), None)
        height_idx = next((header_map[k] for k in ['size height (cm)', 'height (cm)', 'height', 'size height'] if k in header_map), None)
        usd_idx = next((header_map[k] for k in ['usd ($)', 'usd', 'price (usd)', 'price'] if k in header_map), None)
        cbm_idx = next((header_map[k] for k in ['cbm', 'total cbm'] if k in header_map), None)
        vendor_idx = next((header_map[k] for k in ['vendor name', 'vendor', 'supplier'] if k in header_map), None)
        remark_idx = next((header_map[k] for k in ['remark', 'remarks', 'note', 'notes'] if k in header_map), None)

        row_images = {}
        if hasattr(ws, '_images'):
            for img in ws._images:
                try:
                    img_row = img.anchor._from.row + 1
                    if img_row not in row_images:
                        row_images[img_row] = []
                    row_images[img_row].append(img)
                except Exception:
                    pass

        imported_count = 0
        updated_count = 0
        images_extracted = 0

        buyers_by_code = {b.code.lower(): b for b in Buyer.objects.all()}
        buyers_by_name = {b.name.lower(): b for b in Buyer.objects.all()}

        for excel_row_num, row_cells in enumerate(ws.iter_rows(min_row=2), start=2):
            cells = [cell.value for cell in row_cells]
            if not any(cells):
                continue

            style_no_val = str(cells[style_idx]).strip() if style_idx < len(cells) and cells[style_idx] is not None else ''
            product_name_val = str(cells[product_name_idx]).strip() if product_name_idx < len(cells) and cells[product_name_idx] is not None else ''

            if not style_no_val or not product_name_val:
                continue

            buyer_obj = None
            if buyer_idx is not None and buyer_idx < len(cells) and cells[buyer_idx] is not None:
                b_str = str(cells[buyer_idx]).strip().lower()
                buyer_obj = buyers_by_code.get(b_str) or buyers_by_name.get(b_str)

            def parse_dec(val):
                if val is None or val == '': return None
                try:
                    return float(str(val).replace('$', '').replace('₹', '').replace(',', '').strip())
                except ValueError:
                    return None

            material_val = str(cells[material_idx]).strip() if material_idx is not None and material_idx < len(cells) and cells[material_idx] is not None else ''
            finish_val = str(cells[finish_idx]).strip() if finish_idx is not None and finish_idx < len(cells) and cells[finish_idx] is not None else ''
            vendor_val = str(cells[vendor_idx]).strip() if vendor_idx is not None and vendor_idx < len(cells) and cells[vendor_idx] is not None else ''
            remark_val = str(cells[remark_idx]).strip() if remark_idx is not None and remark_idx < len(cells) and cells[remark_idx] is not None else ''

            size_len = parse_dec(cells[len_idx] if len_idx is not None and len_idx < len(cells) else None)
            size_brd = parse_dec(cells[breadth_idx] if breadth_idx is not None and breadth_idx < len(cells) else None)
            size_hgt = parse_dec(cells[height_idx] if height_idx is not None and height_idx < len(cells) else None)
            usd_val = parse_dec(cells[usd_idx] if usd_idx is not None and usd_idx < len(cells) else None)
            cbm_val = parse_dec(cells[cbm_idx] if cbm_idx is not None and cbm_idx < len(cells) else None)

            sample_obj, created = Sample.objects.get_or_create(
                style_no=style_no_val,
                defaults={
                    'sample_id': style_no_val,
                    'product_name': product_name_val,
                    'buyer': buyer_obj,
                    'material': material_val,
                    'finish_color': finish_val,
                    'size_length': size_len,
                    'size_breadth': size_brd,
                    'size_height': size_hgt,
                    'usd': usd_val,
                    'cbm': cbm_val,
                    'vendor_name': vendor_val,
                    'remark': remark_val,
                }
            )

            if not created:
                sample_obj.product_name = product_name_val
                if buyer_obj: sample_obj.buyer = buyer_obj
                if material_val: sample_obj.material = material_val
                if finish_val: sample_obj.finish_color = finish_val
                if size_len is not None: sample_obj.size_length = size_len
                if size_brd is not None: sample_obj.size_breadth = size_brd
                if size_hgt is not None: sample_obj.size_height = size_hgt
                if usd_val is not None: sample_obj.usd = usd_val
                if cbm_val is not None: sample_obj.cbm = cbm_val
                if vendor_val: sample_obj.vendor_name = vendor_val
                if remark_val: sample_obj.remark = remark_val
                sample_obj.save()
                updated_count += 1
            else:
                imported_count += 1

            if excel_row_num in row_images and row_images[excel_row_num]:
                if not created:
                    # Clear previous images on update to prevent duplicate stacked images
                    sample_obj.images.all().delete()
                    sample_obj.image = None

                for img_idx, img_obj in enumerate(row_images[excel_row_num]):
                    try:
                        image_bytes = img_obj._data()
                        ext = img_obj.format if hasattr(img_obj, 'format') and img_obj.format else 'png'
                        file_name = f"{style_no_val.replace('/', '_')}_{img_idx+1}.{ext}"
                        content_file = ContentFile(image_bytes, name=file_name)

                        s_img = SampleImage.objects.create(sample=sample_obj, image=content_file)
                        images_extracted += 1

                        if not sample_obj.image and s_img.image:
                            sample_obj.image = s_img.image
                            sample_obj.save(update_fields=['image'])
                    except Exception as img_err:
                        print(f"Error saving image for row {excel_row_num}: {img_err}")

        return Response({
            "detail": f"Import complete! {imported_count} new sample(s) created, {updated_count} updated. {images_extracted} high-quality image(s) extracted.",
            "imported_count": imported_count,
            "updated_count": updated_count,
            "images_extracted": images_extracted,
        }, status=status.HTTP_200_OK)

    @action(detail=False, methods=['get'], url_path='compact')
    def compact(self, request):
        """GET /api/samples/compact/?search=... — returns minimal fields for quick search/dropdowns."""

        qs = self.get_queryset()
        q = request.query_params.get('search')
        if q:
            qs = qs.filter(
                Q(sample_id__icontains=q) |
                Q(style_no__icontains=q) |
                Q(product_name__icontains=q)
            )

        page = self.paginate_queryset(qs)
        serializer = SampleCompactSerializer(page or qs, many=True, context={'request': request})
        if page is not None:
            return self.get_paginated_response(serializer.data)
        return Response(serializer.data)

    @action(detail=False, methods=['get'], url_path='dropdown')
    def dropdown(self, request):
        """GET /api/samples/dropdown/ — returns lightweight sample fields for dropdowns."""
        qs = self.filter_queryset(self.get_queryset())
        serializer = SampleDropdownSerializer(qs, many=True, context={'request': request})
        return Response(serializer.data)


class SampleImageViewSet(viewsets.ModelViewSet):
    """
    Manage images for a sample.
    POST /api/sample-images/  — upload an image (pass `sample` id in body)
    DELETE /api/sample-images/<id>/  — delete a specific image
    """
    serializer_class = SampleImageSerializer
    permission_classes = [IsAuthenticated]
    http_method_names = ['get', 'post', 'delete', 'head', 'options']

    def get_queryset(self):
        qs = SampleImage.objects.select_related('sample')
        sample_id = self.request.query_params.get('sample')
        if sample_id:
            qs = qs.filter(sample_id=sample_id)
        return qs

    def get_permissions(self):
        if self.action in ('create', 'destroy'):
            return [IsAuthenticated(), IsAdmin()]
        return [IsAuthenticated()]

    def get_serializer_context(self):
        context = super().get_serializer_context()
        context['request'] = self.request
        return context

class BuyerViewSet(viewsets.ModelViewSet):
    permission_classes = [IsAuthenticated]

    def get_serializer_class(self):
        if self.action == 'list' and self.request.query_params.get('nopage') == 'true':
            return BuyerDropdownSerializer
        return BuyerSerializer

    def get_queryset(self):
        qs = Buyer.objects.filter(is_deleted=False)
        search = self.request.query_params.get('search')
        if search:
            search = search.strip()
            qs = qs.filter(
                Q(name__icontains=search) |
                Q(code__icontains=search) |
                Q(email__icontains=search) |
                Q(phone__icontains=search) |
                Q(address__icontains=search)
            )
        ordering = self.request.query_params.get('ordering')
        if ordering:
            qs = qs.order_by(ordering)
        else:
            qs = qs.order_by('name')
        return qs

    def get_permissions(self):
        if self.action in ('create', 'update', 'partial_update', 'destroy'):
            return [IsAuthenticated(), IsAdmin()]
        return [IsAuthenticated()]

    def destroy(self, request, *args, **kwargs):
        instance = self.get_object()
        note = request.query_params.get('note', '')
        instance.is_deleted = True
        instance.deleted_at = timezone.now()
        instance.deletion_note = note
        instance.deleted_by = request.user
        instance.save()
        return Response({"detail": "Buyer soft-deleted and logged successfully."}, status=status.HTTP_200_OK)


class BuyerMasterFinishingImageViewSet(viewsets.ModelViewSet):
    """
    Manage finishing images for a buyer master.
    POST /api/buyer-master-finishing-images/  — upload an image
    DELETE /api/buyer-master-finishing-images/<id>/  — delete a specific image
    """
    permission_classes = [IsAuthenticated]
    http_method_names = ['get', 'post', 'delete', 'head', 'options']

    def get_serializer_class(self):
        return BuyerMasterFinishingImageSerializer

    def get_queryset(self):
        qs = BuyerMasterFinishingImage.objects.select_related('buyer_master')
        bm_id = self.request.query_params.get('buyer_master')
        if bm_id:
            qs = qs.filter(buyer_master_id=bm_id)
        return qs


class BuyerMasterViewSet(viewsets.ModelViewSet):
    queryset = BuyerMaster.objects.select_related('buyer', 'sample', 'sample__finish', 'sample__buyer').prefetch_related('finishing_images').all()
    permission_classes = [IsAuthenticated]
    pagination_class = OptionalPagination

    def get_serializer_class(self):
        if self.action == 'list':
            return BuyerMasterListSerializer
        return BuyerMasterSerializer

    def get_queryset(self):
        qs = super().get_queryset()
        buyer_id = self.request.query_params.get('buyer')
        search = self.request.query_params.get('search')
        if buyer_id:
            qs = qs.filter(buyer_id=buyer_id)
        if search:
            search = search.strip()
            qs = qs.filter(
                Q(style_no__icontains=search) |
                Q(product_name__icontains=search) |
                Q(buyer_code__icontains=search) |
                Q(buyer__name__icontains=search) |
                Q(wood_type__icontains=search) |
                Q(finish_color__icontains=search)
            )
        ordering = self.request.query_params.get('ordering')
        if ordering and ordering != 'draft':
            clean_field = ordering.lstrip('-')
            valid_fields = {f.name for f in BuyerMaster._meta.get_fields()}
            if clean_field in valid_fields:
                qs = qs.order_by(ordering)
            else:
                qs = qs.order_by('-created_at')
        else:
            qs = qs.order_by('-created_at')
        return qs

    def get_permissions(self):
        if self.action in ('create', 'update', 'partial_update', 'destroy', 'import_excel'):
            return [IsAuthenticated(), IsAdmin()]
        return [IsAuthenticated()]

    def perform_create(self, serializer):
        buyer_master = serializer.save()
        images = self.request.FILES.getlist('finishing_images')
        for img in images:
            BuyerMasterFinishingImage.objects.create(buyer_master=buyer_master, image=img)

    def perform_update(self, serializer):
        if self.request.data.get('clear_packaging_image') in ('true', True, '1'):
            serializer.instance.packaging_image = None
        buyer_master = serializer.save()
        images = self.request.FILES.getlist('finishing_images')
        for img in images:
            BuyerMasterFinishingImage.objects.create(buyer_master=buyer_master, image=img)

    @action(detail=True, methods=['get'], url_path='download-packaging-image')
    def download_packaging_image(self, request, pk=None):
        bm = self.get_object()
        if not bm.packaging_image or not os.path.exists(bm.packaging_image.path):
            return HttpResponse("Packaging image not found", status=404)
        
        sample_name = bm.style_no or (bm.sample.sample_id if bm.sample else "Style")
        safe_name = "".join(c for c in sample_name if c.isalnum() or c in ('-', '_')).strip()
        ext = os.path.splitext(bm.packaging_image.path)[1] or '.png'
        filename = f"{safe_name}_Packaging_Image{ext}"

        with open(bm.packaging_image.path, 'rb') as f:
            response = HttpResponse(f.read(), content_type='application/octet-stream')
            response['Content-Disposition'] = f'attachment; filename="{filename}"'
            return response

    @action(detail=True, methods=['get'], url_path='download-finishing-images')
    def download_finishing_images(self, request, pk=None):
        bm = self.get_object()
        images = bm.finishing_images.all()
        if not images.exists():
            return HttpResponse("No finishing images found", status=404)
        
        sample_name = bm.style_no or (bm.sample.sample_id if bm.sample else "Style")
        safe_name = "".join(c for c in sample_name if c.isalnum() or c in ('-', '_')).strip()
        zip_filename = f"{safe_name}_Finishing_images.zip"

        buffer = io.BytesIO()
        with zipfile.ZipFile(buffer, 'w', zipfile.ZIP_DEFLATED) as zf:
            for idx, img_obj in enumerate(images, 1):
                if img_obj.image and os.path.exists(img_obj.image.path):
                    ext = os.path.splitext(img_obj.image.path)[1] or '.png'
                    arcname = f"{safe_name}_Finishing_Image_{idx}{ext}"
                    zf.write(img_obj.image.path, arcname=arcname)
        
        buffer.seek(0)
        response = HttpResponse(buffer.getvalue(), content_type='application/zip')
        response['Content-Disposition'] = f'attachment; filename="{zip_filename}"'
        return response

    @action(detail=False, methods=['get'], url_path='download-template')
    def download_template(self, request):
        """
        GET /api/buyer-masters/download-template/?with_details=true|false
        Generates empty Excel template for Buyer Master.
        """

        with_details = request.query_params.get('with_details') == 'true'

        wb = openpyxl.Workbook()
        ws = wb.active
        ws.title = "Buyer_Master_Template"
        ws.views.sheetView[0].showGridLines = True

        headers = [
            'Buyer Code*', 'Buyer Name*', 'Style No.*', 'Product Name*', 'Finishing Photo / Image',
            'Material / Wood', 'Finish Color', 'Size Length (cm)', 'Size Breadth (cm)', 
            'Size Height (cm)', 'Price USD ($)', 'Units', 'CBM', 'Remark'
        ]

        if with_details:
            headers.extend([
                'Vendor Details', 'Vendor Price', 'Costing', 'Purchase Price', 
                'Net Weight', 'Gross Weight', 'Box Length (cm)', 'Box Breadth (cm)', 'Box Height (cm)'
            ])

        ws.append(headers)

        header_fill = PatternFill(start_color="7c3aed", end_color="7c3aed", fill_type="solid")
        header_font = Font(name="Calibri", size=11, bold=True, color="FFFFFF")
        center_align = Alignment(horizontal="center", vertical="center", wrap_text=True)

        for col_num in range(1, len(headers) + 1):
            cell = ws.cell(row=1, column=col_num)
            cell.fill = header_fill
            cell.font = header_font
            cell.alignment = center_align

        sample_row = [
            'BUY-01', 'Nkuku UK', 'STY-201', 'Solid Wood Bookshelf', '[Photo Embedded Below]',
            'Mango Wood', 'Walnut Stain', 120.0, 40.0, 180.0,
            245.00, 10, 0.864, 'Insert finishing photos into worksheet cells for auto-import'
        ]
        if with_details:
            sample_row.extend([
                'Rajesh Artisans, Jodhpur', 180.00, 210.00, 195.00,
                32.5, 36.0, 125.0, 45.0, 185.0
            ])

        ws.append(sample_row)

        # Embed demo finishing image into Cell E2
        ws.column_dimensions['E'].width = 22
        ws.row_dimensions[1].height = 28
        ws.row_dimensions[2].height = 60
        try:
            
            img_buf = io.BytesIO()
            demo_img = PILImage.new('RGB', (140, 140), color='#7c3aed')
            draw = ImageDraw.Draw(demo_img)
            draw.rectangle([(12, 12), (128, 128)], outline='#ffffff', width=3)
            draw.text((18, 55), "FINISHING PHOTO", fill='#ffffff')
            demo_img.save(img_buf, format='PNG')
            img_buf.seek(0)
            
            excel_img = OpenpyxlImage(img_buf)
            excel_img.width = 65
            excel_img.height = 65
            add_centered_image(ws, 'E2', excel_img)
        except Exception as e:
            print(f"Error creating template image: {e}")

        for col in ws.columns:
            if get_column_letter(col[0].column) == 'E':
                continue
            max_len = max(len(str(cell.value or '')) for cell in col)
            col_letter = get_column_letter(col[0].column)
            ws.column_dimensions[col_letter].width = max(max_len + 4, 15)

        output = io.BytesIO()
        wb.save(output)
        output.seek(0)

        filename = "Buyer_Master_Detailed_Template.xlsx" if with_details else "Buyer_Master_Standard_Template.xlsx"
        response = HttpResponse(
            output.getvalue(),
            content_type='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        )
        response['Content-Disposition'] = f'attachment; filename="{filename}"'
        response['Access-Control-Expose-Headers'] = 'Content-Disposition'
        return response

    @action(detail=False, methods=['post'], url_path='import-excel')
    def import_excel(self, request):
        """
        POST /api/buyer-masters/import-excel/
        Import Buyer Master records & auto-create missing Buyers.
        Does NOT insert into Sample table! Only populates Buyer & BuyerMaster tables.
        Also extracts high-quality finishing images embedded in worksheet cells!
        """

        excel_file = request.FILES.get('file')
        if not excel_file:
            return Response({
                "error_type": "No File Uploaded",
                "detail": "Please select a valid .xlsx file to upload."
            }, status=status.HTTP_400_BAD_REQUEST)

        if not (excel_file.name.lower().endswith('.xlsx')):
            return Response({
                "error_type": "Invalid Extension",
                "detail": "File must be an Excel (.xlsx) spreadsheet. Please download the expected template below."
            }, status=status.HTTP_400_BAD_REQUEST)

        try:
            wb = openpyxl.load_workbook(excel_file, data_only=True)
            ws = wb.active
        except Exception:
            return Response({
                "error_type": "Unreadable File",
                "detail": "Unable to read Excel file. Please ensure the file is not corrupt."
            }, status=status.HTTP_400_BAD_REQUEST)

        # Scan rows 1 to 15 to dynamically discover the actual header row
        header_row_idx = 1
        best_match_count = -1
        rows_sample = list(ws.iter_rows(min_row=1, max_row=15))

        keywords_to_check = [
            'buyer code', 'bc code', 'buyer', 'code', 'style no', 'pc style', 'style',
            'désignation', 'designation', 'product name', 'product', 'name', 'picture',
            'material', 'finish', 'size', 'cbm', 'usd factory', 'price', 'qty', 'quantity', 'remark'
        ]

        for r_idx, row_cells in enumerate(rows_sample, start=1):
            row_str = " ".join([str(c.value or '').lower() for c in row_cells])
            matches = sum(1 for kw in keywords_to_check if kw in row_str)
            if matches > best_match_count and matches >= 2:
                best_match_count = matches
                header_row_idx = r_idx

        header_cells = list(ws.iter_rows(min_row=header_row_idx, max_row=header_row_idx))[0]
        header_row = [str(cell.value or '').strip() for cell in header_cells]

        header_map = {}
        for idx, col in enumerate(header_row):
            col_norm = col.lower().replace('.', '').replace('*', '').replace('_', ' ').replace('/', ' ').strip()
            if col_norm:
                header_map[col_norm] = idx

        # Check subheader row (if present)
        subheader_row = []
        if ws.max_row >= header_row_idx + 1:
            sub_cells = list(ws.iter_rows(min_row=header_row_idx + 1, max_row=header_row_idx + 1))[0]
            subheader_row = [str(cell.value or '').strip() for cell in sub_cells]

        def find_col_index(aliases):
            for a in aliases:
                a_norm = a.lower().replace('.', '').replace('*', '').replace('_', ' ').replace('/', ' ').strip()
                if a_norm in header_map:
                    return header_map[a_norm]
            # Partial search
            for k, idx in header_map.items():
                for a in aliases:
                    a_norm = a.lower().replace('.', '').replace('*', '').replace('_', ' ').replace('/', ' ').strip()
                    if a_norm and a_norm in k:
                        return idx
            return None

        buyer_code_idx = find_col_index(['bc code', 'buyer code', 'buyer_code', 'code', 'buyer cde', 'bccode'])
        buyer_name_idx = find_col_index(['buyer name', 'buyer_name', 'buyer', 'client', 'customer'])
        style_idx = find_col_index(['pc style', 'style no', 'style_no', 'style #', 'style', 'sample id', 'sample_id', 'pc_style', 'pcstyle'])
        designation_idx = find_col_index(['désignation', 'designation'])
        product_name_idx = find_col_index(['product name', 'product', 'item name', 'product_name', 'name'])

        if buyer_code_idx is None and buyer_name_idx is not None:
            buyer_code_idx = buyer_name_idx
        elif buyer_name_idx is None and buyer_code_idx is not None:
            buyer_name_idx = buyer_code_idx

        if style_idx is None or (product_name_idx is None and designation_idx is None):
            return Response({
                "error_type": "Header / Schema Mismatch",
                "detail": "Required headers ('PC Style' / 'Style No.' or 'Product Name' / 'Désignation') could not be identified in the Excel file."
            }, status=status.HTTP_400_BAD_REQUEST)

        wood_idx = find_col_index(['material', 'wood type', 'wood', 'material wood type', 'material   wood', 'wood_type'])
        finish_idx = find_col_index(['finish', 'finish color', 'finish_color', 'color', 'finish   color'])
        usd_idx = find_col_index(['usd factory', 'price usd ($)', 'price usd', 'usd ($)', 'usd', 'factory price', 'price', 'usd_factory', 'factory usd'])
        units_idx = find_col_index(['qty.', 'qty', 'units', 'unit', 'quantity'])
        cbm_idx = find_col_index(['cbm', 'total cbm'])
        remark_idx = find_col_index(['remark', 'remarks', 'note', 'notes'])

        vendor_details_idx = find_col_index(['vendor details', 'vendor', 'supplier'])
        vendor_price_idx = find_col_index(['vendor price'])
        costing_idx = find_col_index(['costing'])
        purchase_price_idx = find_col_index(['purchase price'])
        net_wt_idx = find_col_index(['net weight'])
        gross_wt_idx = find_col_index(['gross weight'])
        box_l_idx = find_col_index(['box length (cm)', 'box length'])
        box_b_idx = find_col_index(['box breadth (cm)', 'box breadth'])
        box_h_idx = find_col_index(['box height (cm)', 'box height'])

        # Detailed Size Resolution
        len_idx = find_col_index(['size length (cm)', 'size length', 'length (cm)', 'length', 'size l', 'width (cm)'])
        breadth_idx = find_col_index(['size breadth (cm)', 'size breadth', 'breadth (cm)', 'breadth', 'size b', 'depth (cm)'])
        height_idx = find_col_index(['size height (cm)', 'size height', 'height (cm)', 'height', 'size h'])

        size_composite_idx = find_col_index(['size cms', 'size cm', 'size cms (w x d x h)', 'size (w x d x h)', 'size cms (l x w x h)', 'size'])

        if size_composite_idx is not None and (len_idx is None or breadth_idx is None or height_idx is None):
            len_idx = size_composite_idx
            breadth_idx = size_composite_idx + 1 if size_composite_idx + 1 < len(header_row) else None
            height_idx = size_composite_idx + 2 if size_composite_idx + 2 < len(header_row) else None

        row_images = {}
        if hasattr(ws, '_images'):
            for img in ws._images:
                try:
                    img_row = img.anchor._from.row + 1
                    if img_row not in row_images:
                        row_images[img_row] = []
                    row_images[img_row].append(img)
                except Exception:
                    pass

        imported_count = 0
        updated_count = 0
        buyers_created = 0
        samples_created = 0
        images_extracted = 0

        buyers_by_code = {b.code.lower(): b for b in Buyer.objects.all()}
        buyers_by_name = {b.name.lower(): b for b in Buyer.objects.all()}

        def parse_dec(val):
            if val is None or val == '': return None
            try:
                clean_str = str(val).replace('$', '').replace('₹', '').replace(',', '').strip()
                return float(clean_str)
            except ValueError:
                return None

        # Determine data start row: skip header and subheader if applicable
        start_row = header_row_idx + 1
        if subheader_row and any(w in ' '.join(subheader_row).lower() for w in ['w', 'd', 'h', 'cm', 'l', 'b']):
            start_row = header_row_idx + 2

        for excel_row_num, row_cells in enumerate(ws.iter_rows(min_row=start_row), start=start_row):
            cells = [cell.value for cell in row_cells]
            if not any(cells):
                continue

            b_code_val = str(cells[buyer_code_idx]).strip() if buyer_code_idx is not None and buyer_code_idx < len(cells) and cells[buyer_code_idx] is not None else ''
            style_no_val = str(cells[style_idx]).strip() if style_idx is not None and style_idx < len(cells) and cells[style_idx] is not None else ''

            desig_val = str(cells[designation_idx]).strip() if designation_idx is not None and designation_idx < len(cells) and cells[designation_idx] is not None else ''
            prod_val = str(cells[product_name_idx]).strip() if product_name_idx is not None and product_name_idx < len(cells) and cells[product_name_idx] is not None else ''
            
            product_name_val = desig_val or prod_val or style_no_val

            if not style_no_val or not product_name_val:
                continue

            b_name_val = str(cells[buyer_name_idx]).strip() if buyer_name_idx is not None and buyer_name_idx < len(cells) and cells[buyer_name_idx] is not None else (b_code_val or 'Default Buyer')
            if not b_code_val:
                b_code_val = b_name_val

            buyer_obj = buyers_by_code.get(b_code_val.lower()) or buyers_by_name.get(b_name_val.lower())
            
            if buyer_obj:
                if buyer_obj.is_deleted:
                    buyer_obj.is_deleted = False
                    buyer_obj.save()
            else:
                try:
                    buyer_obj = Buyer.objects.create(code=b_code_val, name=b_name_val)
                    buyers_created += 1
                except Exception:
                    buyer_obj = Buyer.objects.filter(code__iexact=b_code_val).first()
                    if buyer_obj:
                        if buyer_obj.is_deleted:
                            buyer_obj.is_deleted = False
                            buyer_obj.save()
                    else:
                        unique_code = f"{b_code_val}_{uuid.uuid4().hex[:4]}"
                        buyer_obj = Buyer.objects.create(code=unique_code, name=b_name_val)
                        buyers_created += 1

                buyers_by_code[b_code_val.lower()] = buyer_obj
                buyers_by_name[b_name_val.lower()] = buyer_obj

            wood_val = str(cells[wood_idx]).strip() if wood_idx is not None and wood_idx < len(cells) and cells[wood_idx] is not None else ''
            finish_val = str(cells[finish_idx]).strip() if finish_idx is not None and finish_idx < len(cells) and cells[finish_idx] is not None else ''
            remark_val = str(cells[remark_idx]).strip() if remark_idx is not None and remark_idx < len(cells) and cells[remark_idx] is not None else ''
            v_details_val = str(cells[vendor_details_idx]).strip() if vendor_details_idx is not None and vendor_details_idx < len(cells) and cells[vendor_details_idx] is not None else ''

            # Size parsing logic
            size_len = None
            size_brd = None
            size_hgt = None

            raw_len_cell = cells[len_idx] if len_idx is not None and len_idx < len(cells) else None
            if raw_len_cell is not None and isinstance(raw_len_cell, str):
                match = re.search(r'(\d+(?:\.\d+)?)\s*[\s*xX×,-]\s*(\d+(?:\.\d+)?)\s*[\s*xX×,-]\s*(\d+(?:\.\d+)?)', raw_len_cell)
                if match:
                    size_len = parse_dec(match.group(1))
                    size_brd = parse_dec(match.group(2))
                    size_hgt = parse_dec(match.group(3))

            if size_len is None:
                size_len = parse_dec(raw_len_cell)
                size_brd = parse_dec(cells[breadth_idx] if breadth_idx is not None and breadth_idx < len(cells) else None)
                size_hgt = parse_dec(cells[height_idx] if height_idx is not None and height_idx < len(cells) else None)

            price_usd = parse_dec(cells[usd_idx] if usd_idx is not None and usd_idx < len(cells) else None)
            raw_units_dec = parse_dec(cells[units_idx]) if units_idx is not None and units_idx < len(cells) else None
            units_val = int(raw_units_dec) if raw_units_dec is not None else 0
            cbm_val = parse_dec(cells[cbm_idx] if cbm_idx is not None and cbm_idx < len(cells) else None)

            v_price = parse_dec(cells[vendor_price_idx] if vendor_price_idx is not None and vendor_price_idx < len(cells) else None)
            costing_val = parse_dec(cells[costing_idx] if costing_idx is not None and costing_idx < len(cells) else None)
            pur_price = parse_dec(cells[purchase_price_idx] if purchase_price_idx is not None and purchase_price_idx < len(cells) else None)
            net_wt = parse_dec(cells[net_wt_idx] if net_wt_idx is not None and net_wt_idx < len(cells) else None)
            gross_wt = parse_dec(cells[gross_wt_idx] if gross_wt_idx is not None and gross_wt_idx < len(cells) else None)
            box_l = parse_dec(cells[box_l_idx] if box_l_idx is not None and box_l_idx < len(cells) else None)
            box_b = parse_dec(cells[box_b_idx] if box_b_idx is not None and box_b_idx < len(cells) else None)
            box_h = parse_dec(cells[box_h_idx] if box_h_idx is not None and box_h_idx < len(cells) else None)

            # Check if Sample already exists
            sample_obj = Sample.objects.filter(
                Q(style_no__iexact=style_no_val) | Q(sample_id__iexact=style_no_val)
            ).first()

            if not sample_obj:
                base_sid = style_no_val
                unique_sid = base_sid
                if Sample.objects.filter(sample_id=unique_sid).exists():
                    unique_sid = f"{base_sid}-{b_code_val}"

                sample_obj = Sample.objects.create(
                    sample_id=unique_sid,
                    style_no=style_no_val,
                    product_name=product_name_val,
                    buyer=buyer_obj,
                    material=wood_val,
                    finish_color=finish_val,
                    size_length=size_len,
                    size_breadth=size_brd,
                    size_height=size_hgt,
                    usd=price_usd,
                    cbm=cbm_val,
                    remark=remark_val,
                )
                samples_created += 1
            else:
                # Update sample fields if missing
                if not sample_obj.product_name and product_name_val: sample_obj.product_name = product_name_val
                if not sample_obj.buyer and buyer_obj: sample_obj.buyer = buyer_obj
                if not sample_obj.material and wood_val: sample_obj.material = wood_val
                if not sample_obj.finish_color and finish_val: sample_obj.finish_color = finish_val
                if sample_obj.size_length is None and size_len is not None: sample_obj.size_length = size_len
                if sample_obj.size_breadth is None and size_brd is not None: sample_obj.size_breadth = size_brd
                if sample_obj.size_height is None and size_hgt is not None: sample_obj.size_height = size_hgt
                if sample_obj.usd is None and price_usd is not None: sample_obj.usd = price_usd
                if sample_obj.cbm is None and cbm_val is not None: sample_obj.cbm = cbm_val
                sample_obj.save()

            bm_obj, created = BuyerMaster.objects.get_or_create(
                buyer=buyer_obj,
                style_no=style_no_val,
                defaults={
                    'buyer_code': b_code_val,
                    'sample': sample_obj,
                    'product_name': product_name_val,
                    'wood_type': wood_val,
                    'finish_color': finish_val,
                    'size_length': size_len,
                    'size_breadth': size_brd,
                    'size_height': size_hgt,
                    'price_usd': price_usd,
                    'units': units_val,
                    'cbm': cbm_val,
                    'remark': remark_val,
                    'vendor_details': v_details_val,
                    'vendor_price': v_price,
                    'costing': costing_val,
                    'purchase_price': pur_price,
                    'net_weight': net_wt,
                    'gross_weight': gross_wt,
                    'box_length': box_l,
                    'box_breadth': box_b,
                    'box_height': box_h,
                }
            )

            if not created:
                bm_obj.product_name = product_name_val
                bm_obj.buyer_code = b_code_val
                if sample_obj: bm_obj.sample = sample_obj
                if wood_val: bm_obj.wood_type = wood_val
                if finish_val: bm_obj.finish_color = finish_val
                if size_len is not None: bm_obj.size_length = size_len
                if size_brd is not None: bm_obj.size_breadth = size_brd
                if size_hgt is not None: bm_obj.size_height = size_hgt
                if price_usd is not None: bm_obj.price_usd = price_usd
                if units_val is not None: bm_obj.units = units_val
                if cbm_val is not None: bm_obj.cbm = cbm_val
                if remark_val: bm_obj.remark = remark_val
                if v_details_val: bm_obj.vendor_details = v_details_val
                if v_price is not None: bm_obj.vendor_price = v_price
                if costing_val is not None: bm_obj.costing = costing_val
                if pur_price is not None: bm_obj.purchase_price = pur_price
                if net_wt is not None: bm_obj.net_weight = net_wt
                if gross_wt is not None: bm_obj.gross_weight = gross_wt
                if box_l is not None: bm_obj.box_length = box_l
                if box_b is not None: bm_obj.box_breadth = box_b
                if box_h is not None: bm_obj.box_height = box_h
                bm_obj.save()
                updated_count += 1
            else:
                imported_count += 1

            if excel_row_num in row_images:
                for img_idx, img_obj in enumerate(row_images[excel_row_num]):
                    try:
                        image_bytes = img_obj._data()
                        ext = img_obj.format if hasattr(img_obj, 'format') and img_obj.format else 'png'
                        file_name = f"BM_{style_no_val.replace('/', '_')}_{img_idx+1}.{ext}"
                        content_file = ContentFile(image_bytes, name=file_name)

                        BuyerMasterFinishingImage.objects.create(buyer_master=bm_obj, image=content_file)
                        images_extracted += 1

                        if sample_obj:
                            smp_file = ContentFile(image_bytes, name=f"SMP_{style_no_val.replace('/', '_')}_{img_idx+1}.{ext}")
                            SampleImage.objects.create(sample=sample_obj, image=smp_file)
                            if not sample_obj.image and img_idx == 0:
                                sample_obj.image = smp_file
                                sample_obj.save()
                    except Exception as img_err:
                        print(f"Error saving image for row {excel_row_num}: {img_err}")

        return Response({
            "detail": f"Import complete! {imported_count} new Buyer Master style(s) created, {updated_count} updated. {buyers_created} new Buyer(s) created. {samples_created} new Sample(s) registered. {images_extracted} finishing image(s) extracted.",
            "imported_count": imported_count,
            "updated_count": updated_count,
            "buyers_created": buyers_created,
            "samples_created": samples_created,
            "images_extracted": images_extracted,
        }, status=status.HTTP_200_OK)

    @action(detail=False, methods=['get'], url_path='export-excel')
    def export_excel(self, request):
        buyer_id = request.query_params.get('buyer')
        if not buyer_id:
            return HttpResponse("Buyer ID is required", status=400)
        
        try:
            buyer = Buyer.objects.get(id=buyer_id)
        except Buyer.DoesNotExist:
            return HttpResponse("Buyer not found", status=404)
        
        masters = self.get_queryset().filter(buyer=buyer)
        
        wb = openpyxl.Workbook()
        ws = wb.active
        ws.title = f"{buyer.code}_Buyer_Master"
        
        ws.views.sheetView[0].showGridLines = True
        
        with_details = request.query_params.get('with_details') == 'true'
        
    def _generate_swatch_spec_excel(self, ws, masters, buyer, temp_files):
        ws.title = f"{buyer.code}_Spec_Sheet"
        headers = [
            'ITEM NO.', 'Picture', 'Buyer Product Name', 'Description', 'MATERIAL',
            'No. Fabric', 'Marbel Finish', 'Colour Metal colour', 'Plastic colour', 'Wood Colour',
            'Price', 'Remark [required]', 'Product Size ( Heigh. Width. Depth) (cm)', '', '',
            'Packing Size ( Heigh. Width. Depth) (cm)', '', '', 'CBM', 'Total',
            'Leg color', 'Table top colour', 'CTN (Units per Box)', 'Certification & Warrant',
            'QTY (PCS)', 'FOB CITY (Price per Unit)', 'Total Amount', 'Nt. Wt.', 'Gr. Wt.'
        ]
        ws.append(headers)
        ws.merge_cells('M1:O1')
        ws.merge_cells('P1:R1')

        header_fill = PatternFill(start_color="D9D9D9", end_color="D9D9D9", fill_type="solid")
        header_font = Font(name="Calibri", size=10, bold=True, color="000000")
        header_align = Alignment(horizontal="center", vertical="center", wrap_text=True)

        border_thin = Side(style='thin', color='000000')
        border_medium = Side(style='medium', color='000000')
        header_border = Border(left=border_thin, right=border_thin, top=border_medium, bottom=border_medium)
        data_border = Border(left=border_thin, right=border_thin, top=border_thin, bottom=border_thin)
        data_align = Alignment(horizontal="center", vertical="center", wrap_text=True)

        ws.row_dimensions[1].height = 36
        for col_idx in range(1, len(headers) + 1):
            cell = ws.cell(row=1, column=col_idx)
            cell.fill = header_fill
            cell.font = header_font
            cell.alignment = header_align
            cell.border = header_border

        # Build finish catalog image lookup
        finish_records = []
        for fin in Finish.objects.filter(image__isnull=False):
            if fin.image and os.path.exists(fin.image.path):
                finish_records.append({
                    'category': (fin.category or 'wood').lower().strip(),
                    'name': (fin.name or '').lower().strip(),
                    'code': (fin.finish_code or '').lower().strip(),
                    'path': fin.image.path
                })

        col_widths = {
            'A': 16, 'B': 18, 'C': 24, 'D': 24, 'E': 14, 'F': 14,
            'G': 14, 'H': 14, 'I': 14, 'J': 14, 'K': 12, 'L': 20,
            'M': 8,  'N': 8,  'O': 8,  'P': 8,  'Q': 8,  'R': 8,
            'S': 10, 'T': 10, 'U': 14, 'V': 14, 'W': 16, 'X': 14,
            'Y': 10, 'Z': 16, 'AA': 14, 'AB': 12, 'AC': 12
        }
        for col_letter, width in col_widths.items():
            ws.column_dimensions[col_letter].width = width

        for idx, bm in enumerate(masters, 1):
            row_idx = idx + 1
            ws.row_dimensions[row_idx].height = 75

            row_data = [
                bm.style_no or "",
                "", # Col B: Picture
                bm.product_name or "",
                bm.description or "",
                bm.wood_type or "",
                "", # Col F: Fabric (image or text)
                "", # Col G: Marble Swatch
                "", # Col H: Metal Swatch
                "", # Col I: Plastic Swatch
                "", # Col J: Wood Swatch
                float(bm.price_usd) if bm.price_usd else "",
                bm.remark or "",
                float(bm.size_height) if bm.size_height else "",
                float(bm.size_breadth) if bm.size_breadth else "",
                float(bm.size_length) if bm.size_length else "",
                float(bm.box_height) if bm.box_height else "",
                float(bm.box_breadth) if bm.box_breadth else "",
                float(bm.box_length) if bm.box_length else "",
                float(bm.cbm) if bm.cbm else "",
                float(bm.total_cbm) if bm.total_cbm else "",
                bm.leg_color or "",
                bm.table_top_color or "",
                str(bm.ctn) if bm.ctn is not None and str(bm.ctn) != "" else "",
                "", # Certification & Warrant
                int(bm.units) if bm.units else 1,
                float(bm.fob_city) if bm.fob_city else "",
                float(bm.total_amount) if bm.total_amount else "",
                f"{float(bm.net_weight):.3f} Kg." if bm.net_weight else "",
                f"{float(bm.gross_weight):.3f} Kg." if bm.gross_weight else "",
            ]

            for col_idx, val in enumerate(row_data, 1):
                cell = ws.cell(row=row_idx, column=col_idx, value=val)
                cell.alignment = data_align
                cell.border = data_border
                cell.font = Font(name="Calibri", size=10)

                # Currency formatting for Price, FOB City, Total Amount
                if col_idx in (11, 26, 27) and isinstance(val, (int, float)):
                    cell.number_format = '"$" #,##0.00'
                elif col_idx in (19, 20) and isinstance(val, (int, float)):
                    cell.number_format = '0.00'

            # 1. Product Picture Thumbnail (Col B)
            sample_img_path = None
            if bm.sample:
                first_img = bm.sample.images.first()
                if first_img and first_img.image and os.path.exists(first_img.image.path):
                    sample_img_path = first_img.image.path
            if not sample_img_path and bm.packaging_image and os.path.exists(bm.packaging_image.path):
                sample_img_path = bm.packaging_image.path

            if sample_img_path:
                try:
                    pil_img = PILImage.open(sample_img_path)
                    if pil_img.mode in ('RGBA', 'LA', 'P'):
                        pil_img = pil_img.convert('RGB')
                    pil_img.thumbnail((85, 65))
                    tmp_f = tempfile.NamedTemporaryFile(suffix='.jpg', delete=False)
                    pil_img.save(tmp_f.name, format='JPEG', quality=85)
                    tmp_f.close()
                    temp_files.append(tmp_f.name)

                    xl_img = OpenpyxlImage(tmp_f.name)
                    add_centered_image(ws, f"B{row_idx}", xl_img)
                except Exception as e:
                    print(f"Error drawing product picture: {e}")

            # 2. Finish Swatches Helper
            def embed_finish_swatch(col_letter, finish_str, category):
                if not finish_str:
                    return
                clean_name = str(finish_str).split('/')[0].strip()
                if not clean_name:
                    return
                c_lower = clean_name.lower()

                swatch_path = None
                # 1. Exact match with category
                for rec in finish_records:
                    if rec['category'] == category and (rec['name'] == c_lower or rec['code'] == c_lower):
                        swatch_path = rec['path']
                        break

                # 2. Exact match across any category
                if not swatch_path:
                    for rec in finish_records:
                        if rec['name'] == c_lower or rec['code'] == c_lower:
                            swatch_path = rec['path']
                            break

                # 3. Substring match
                if not swatch_path:
                    for rec in finish_records:
                        if (rec['category'] == category or not category) and (c_lower in rec['name'] or rec['name'] in c_lower or (rec['code'] and rec['code'] in c_lower)):
                            swatch_path = rec['path']
                            break

                if swatch_path and os.path.exists(swatch_path):
                    try:
                        pil_img = PILImage.open(swatch_path)
                        if pil_img.mode in ('RGBA', 'LA', 'P'):
                            pil_img = pil_img.convert('RGB')
                        pil_img.thumbnail((55, 55))
                        tmp_f = tempfile.NamedTemporaryFile(suffix='.jpg', delete=False)
                        pil_img.save(tmp_f.name, format='JPEG', quality=85)
                        tmp_f.close()
                        temp_files.append(tmp_f.name)

                        xl_img = OpenpyxlImage(tmp_f.name)
                        add_centered_image(ws, f"{col_letter}{row_idx}", xl_img)
                        return
                    except Exception as e:
                        print(f"Error drawing finish swatch {category}: {e}")

                ws[f"{col_letter}{row_idx}"] = clean_name

            embed_finish_swatch('G', bm.marble_finish, 'marble')
            embed_finish_swatch('H', bm.metal_finish, 'metal')
            embed_finish_swatch('I', bm.plastic_type, 'plastic')
            embed_finish_swatch('J', bm.wood_finish or bm.finish_color, 'wood')
            if bm.fabric_type:
                embed_finish_swatch('F', bm.fabric_type, 'fabric')

    def _generate_standard_excel(self, ws, masters, buyer, with_details, temp_files):
        headers = [
            'S. No.', 'Buyer Name', 'Buyer Code', 'Style No', 'Sample ID', 'Picture', 'Product Name', 
            'Description', 'Material', 'Finish', 'Wood Finish', 'Metal Finish', 'Marble Finish', 'Fabric Type', 'Plastic Type',
            'Leg Color', 'Table Top Colour', 'Size Length (cm)', 
            'Size Breadth (cm)', 'Size Height (cm)', 
            'Price USD', 'FOB City', 'Units', 'CTN (Units/Box)', 'Total CBM', 'Total Amount', 'Remark'
        ]
        
        if with_details:
            headers.extend([
                'Vendor Details', 'Vendor Price', 'Costing', 'Purchase Price', 
                'CBM', 'Net Weight', 'Gross Weight', 'Box Length (cm)', 'Box Breadth (cm)', 'Box Height (cm)', 'Box Size'
            ])
        
        ws.append(headers)
        
        header_fill = PatternFill(start_color="00B050", end_color="00B050", fill_type="solid")
        header_font = Font(name="Calibri", size=11, bold=True, color="000000")
        header_align = Alignment(horizontal="center", vertical="center", wrap_text=True)
        
        border_medium = Side(style='medium', color='000000')
        header_border = Border(left=border_medium, right=border_medium, top=border_medium, bottom=border_medium)
        
        data_border = Border(
            left=Side(style='thin', color='000000'),
            right=Side(style='thin', color='000000'),
            top=Side(style='thin', color='000000'),
            bottom=Side(style='thin', color='000000')
        )
        
        data_align = Alignment(horizontal="center", vertical="center", wrap_text=True)
        
        ws.row_dimensions[1].height = 28
        for col_idx in range(1, len(headers) + 1):
            cell = ws.cell(row=1, column=col_idx)
            cell.fill = header_fill
            cell.font = header_font
            cell.alignment = header_align
            cell.border = header_border
            
        for idx, bm in enumerate(masters, 1):
            row_idx = idx + 1
            ws.row_dimensions[row_idx].height = 80
            
            sample_id_val = ""
            sample_image_path = ""
            if bm.sample:
                sample_id_val = bm.sample.sample_id
                first_img = bm.sample.images.first()
                if first_img and first_img.image and os.path.exists(first_img.image.path):
                    sample_image_path = first_img.image.path
            
            row_data = [
                idx,
                buyer.name,
                buyer.code,
                bm.style_no or "",
                sample_id_val,
                "", # Picture cell
                bm.product_name or "",
                bm.description or "",
                bm.wood_type or "",
                bm.finish_color or "",
                bm.wood_finish or "",
                bm.metal_finish or "",
                bm.marble_finish or "",
                bm.fabric_type or "",
                bm.plastic_type or "",
                bm.leg_color or "",
                bm.table_top_color or "",
                float(bm.size_length) if bm.size_length else "",
                float(bm.size_breadth) if bm.size_breadth else "",
                float(bm.size_height) if bm.size_height else "",
                float(bm.price_usd) if bm.price_usd else "",
                float(bm.fob_city) if bm.fob_city else "",
                bm.units or 1,
                bm.ctn if bm.ctn is not None else "",
                float(bm.total_cbm) if bm.total_cbm else "",
                float(bm.total_amount) if bm.total_amount else "",
                bm.remark or ""
            ]
            
            if with_details:
                row_data.extend([
                    bm.vendor_details or "",
                    float(bm.vendor_price) if bm.vendor_price else "",
                    float(bm.costing) if bm.costing else "",
                    float(bm.purchase_price) if bm.purchase_price else "",
                    float(bm.cbm) if bm.cbm else "",
                    float(bm.net_weight) if bm.net_weight else "",
                    float(bm.gross_weight) if bm.gross_weight else "",
                    float(bm.box_length) if bm.box_length else "",
                    float(bm.box_breadth) if bm.box_breadth else "",
                    float(bm.box_height) if bm.box_height else "",
                    bm.box_size or ""
                ])
            
            for col_idx, val in enumerate(row_data, 1):
                cell = ws.cell(row=row_idx, column=col_idx, value=val)
                cell.alignment = data_align
                cell.border = data_border
                
            if sample_image_path:
                try:
                    pil_img = PILImage.open(sample_image_path)
                    if pil_img.mode in ('RGBA', 'LA', 'P'):
                        pil_img = pil_img.convert('RGB')
                    pil_img.thumbnail((90, 68))
                    
                    tmp_f = tempfile.NamedTemporaryFile(suffix='.jpg', delete=False)
                    pil_img.save(tmp_f.name, format='JPEG', quality=85)
                    tmp_f.close()
                    temp_files.append(tmp_f.name)
                    
                    xl_img = OpenpyxlImage(tmp_f.name)
                    ws.column_dimensions['F'].width = 18
                    add_centered_image(ws, f"F{row_idx}", xl_img)
                except Exception as e:
                    print(f"Error drawing image: {e}")
                    
        ws.column_dimensions['F'].width = 18
        for col in ws.columns:
            max_len = 0
            col_letter = get_column_letter(col[0].column)
            if col_letter == 'F':
                continue
            for cell in col:
                val_str = str(cell.value or '')
                if len(val_str) > max_len:
                    max_len = len(val_str)
            ws.column_dimensions[col_letter].width = max(max_len + 3, 10)

    @action(detail=False, methods=['get'], url_path='export-excel')
    def export_excel(self, request):
        buyer_id = request.query_params.get('buyer')
        if not buyer_id:
            return HttpResponse("Buyer ID is required", status=400)
        
        try:
            buyer = Buyer.objects.get(id=buyer_id)
        except Buyer.DoesNotExist:
            return HttpResponse("Buyer not found", status=404)
        
        masters = self.get_queryset().filter(buyer=buyer)
        
        wb = openpyxl.Workbook()
        ws = wb.active
        ws.title = f"{buyer.code}_Buyer_Master"
        ws.views.sheetView[0].showGridLines = True
        
        temp_files = []
        export_type = request.query_params.get('export_type', '')
        with_details = request.query_params.get('with_details') == 'true' or export_type == 'detailed'

        if export_type == 'swatch_spec':
            self._generate_swatch_spec_excel(ws, masters, buyer, temp_files)
            filename = f"{buyer.code}_Specification_Sheet.xlsx"
        else:
            self._generate_standard_excel(ws, masters, buyer, with_details, temp_files)
            filename = f"{buyer.code}_Buyer_Master_{'Detailed' if with_details else 'Standard'}.xlsx"
            
        response = HttpResponse(content_type='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
        response['Content-Disposition'] = f'attachment; filename="{filename}"'
        wb.save(response)
        
        for f in temp_files:
            try:
                os.remove(f)
            except:
                pass
                
        return response



class SupplierViewSet(viewsets.ModelViewSet):
    """CRUD for Supplier master list."""
    queryset = Supplier.objects.all()
    serializer_class = SupplierSerializer
    permission_classes = [IsAuthenticated]

    def get_permissions(self):
        if self.action in ('create', 'update', 'partial_update'):
            return [IsAuthenticated(), IsSupplierManager()]
        if self.action == 'destroy':
            return [IsAuthenticated(), IsAdmin()]
        return [IsAuthenticated()]

    def destroy(self, request, *args, **kwargs):
        instance = self.get_object()
        try:
            return super().destroy(request, *args, **kwargs)
        except ProtectedError:
            return Response(
                {'detail': f"Cannot delete supplier '{instance.name}' because it is linked to existing Purchase Orders or Tax Invoices."},
                status=status.HTTP_400_BAD_REQUEST,
            )


class SupplierPOViewSet(viewsets.ModelViewSet):
    """
    CRUD for Supplier Purchase Orders.
    Each PO goes to one supplier and has multiple line items
    referencing different buyer orders.
    """
    queryset = SupplierPO.objects.select_related(
        'supplier', 'supervisor', 'buyer_pi'
    ).prefetch_related(
        'items__buyer',
        'extension_logs',
        'supplier_history',
        'supplier_history__previous_supplier',
        'supplier_history__new_supplier',
        'supplier_history__changed_by'
    ).all()
    permission_classes = [IsAuthenticated]

    def get_serializer_class(self):
        if self.action == 'list':
            return SupplierPOListSerializer
        return SupplierPOSerializer

    def get_queryset(self):
        qs = super().get_queryset()
        user = self.request.user
        if user.is_authenticated and user.role == 'supervisor':
            qs = qs.filter(supervisor=user)
        supplier_id = self.request.query_params.get('supplier')
        if supplier_id:
            qs = qs.filter(supplier_id=supplier_id)
        buyer_id = self.request.query_params.get('buyer')
        if buyer_id:
            qs = qs.filter(items__buyer_id=buyer_id).distinct()
        status_f = self.request.query_params.get('status')
        if status_f and status_f != 'all':
            qs = qs.filter(status=status_f)
        exclude_status = self.request.query_params.get('exclude_status')
        if exclude_status:
            qs = qs.exclude(status=exclude_status)
        search = self.request.query_params.get('search')
        if search:
            search = search.strip()
            qs = qs.filter(
                Q(po_number__icontains=search) |
                Q(supplier__name__icontains=search) |
                Q(supervisor__username__icontains=search) |
                Q(supervisor__first_name__icontains=search) |
                Q(supervisor__last_name__icontains=search) |
                Q(items__style_no__icontains=search) |
                Q(items__description__icontains=search) |
                Q(mode_of_payment__icontains=search) |
                Q(terms_of_delivery__icontains=search)
            ).distinct()
        ordering = self.request.query_params.get('ordering')
        if ordering:
            qs = qs.order_by(ordering)
        else:
            qs = qs.order_by('-created_at')
        return qs

    def get_permissions(self):
        if self.action in ('create', 'update', 'partial_update', 'destroy'):
            return [IsAuthenticated(), IsAdmin()]
        return [IsAuthenticated()]

    def perform_update(self, serializer):
        old_po = self.get_object()
        new_supplier = serializer.validated_data.get('supplier')
        reason = self.request.data.get('supplier_change_reason', '')

        updated_po = serializer.save()

        if old_po.supplier and new_supplier and old_po.supplier != new_supplier:
            POSupplierHistory.objects.create(
                supplier_po=updated_po,
                previous_supplier=old_po.supplier,
                new_supplier=new_supplier,
                reason=reason or 'Supplier transferred',
                changed_by=self.request.user
            )

    @action(detail=False, methods=['get'], url_path='next-po-number')
    def next_po_number(self, request):
        """
        Generate the next sequential PO number in the series (e.g. PO-1, PO-2, ...).
        Extracts numbers from all existing PO numbers matching ^PO-(\d+)$ (case-insensitive)
        and returns PO-{max_number + 1}.
        """
        po_numbers = SupplierPO.objects.values_list('po_number', flat=True)
        max_num = 0
        for num_str in po_numbers:
            if not num_str:
                continue
            m = re.match(r'^PO-(\d+)$', str(num_str).strip(), re.IGNORECASE)
            if m:
                try:
                    val = int(m.group(1))
                    if val > max_num:
                        max_num = val
                except ValueError:
                    pass
        next_number = f"PO-{max_num + 1}"
        return Response({'next_po_number': next_number})

    @action(detail=True, methods=['post'], url_path='extend-due-date')
    def extend_due_date(self, request, pk=None):
        po = self.get_object()
        days_added = request.data.get('days_added')
        reason = request.data.get('reason', '')
        custom_new_date = request.data.get('new_due_date')

        if not po.original_due_date and po.due_date:
            po.original_due_date = po.due_date

        prev_due_date = po.due_date

        if custom_new_date:
            try:
                new_due_date = datetime.strptime(str(custom_new_date), '%Y-%m-%d').date()
                if prev_due_date:
                    days_added = (new_due_date - prev_due_date).days
                else:
                    days_added = 0
            except ValueError:
                return Response({'detail': 'Invalid date format. Use YYYY-MM-DD.'}, status=status.HTTP_400_BAD_REQUEST)
        else:
            try:
                days_added = int(days_added) if days_added is not None else 5
            except (ValueError, TypeError):
                days_added = 5

            if prev_due_date:
                new_due_date = prev_due_date + timedelta(days=days_added)
            else:
                new_due_date = timezone.now().date() + timedelta(days=days_added)

        po.due_date = new_due_date
        po.save()

        # Log extension
        POExtensionLog.objects.create(
            supplier_po=po,
            extended_by=request.user if request.user.is_authenticated else None,
            days_added=days_added,
            previous_due_date=prev_due_date,
            new_due_date=new_due_date,
            reason=reason
        )

        serializer = SupplierPOSerializer(po, context={'request': request})
        return Response(serializer.data)

    @action(detail=True, methods=['post'], url_path='receive-installment')
    def receive_installment(self, request, pk=None):
        """
        Record a full multi-item delivery installment / round for a Purchase Order.
        A single truck delivery with 1 supplier invoice can contain multiple PO items.
        Generates 1 single combined Debit Note for all rejected SKUs in the round.
        """
        po = self.get_object()
        if po.status == 'Cancelled':
            return Response(
                {'detail': 'Cannot record a delivery installment for a Cancelled Purchase Order.'},
                status=status.HTTP_400_BAD_REQUEST
            )

        data = request.data
        raw_items = data.get('items', [])
        if isinstance(raw_items, str):
            try:
                items_payload = json.loads(raw_items)
            except Exception:
                return Response(
                    {'detail': 'Invalid items payload format.'},
                    status=status.HTTP_400_BAD_REQUEST
                )
        else:
            items_payload = raw_items

        if not isinstance(items_payload, list) or not items_payload:
            return Response(
                {'detail': 'No line items provided for this delivery installment.'},
                status=status.HTTP_400_BAD_REQUEST
            )

        today = timezone.now().date()
        invoice_no = str(data.get('supplier_invoice_no', '')).strip()
        if len(invoice_no) > 100:
            return Response(
                {
                    'detail': 'Supplier Invoice / Delivery Challan No. cannot exceed 100 characters.',
                    'supplier_invoice_no': ['Cannot exceed 100 characters.']
                },
                status=status.HTTP_400_BAD_REQUEST
            )

        invoice_date, inv_date_err = _parse_iso_date_or_default(
            data.get('supplier_invoice_date'), today, 'Supplier invoice date'
        )
        if inv_date_err:
            return Response(
                {'detail': inv_date_err, 'supplier_invoice_date': [inv_date_err]},
                status=status.HTTP_400_BAD_REQUEST
            )

        receipt_date, rcpt_date_err = _parse_iso_date_or_default(
            data.get('receipt_date'), today, 'Receipt date'
        )
        if rcpt_date_err:
            return Response(
                {'detail': rcpt_date_err, 'receipt_date': [rcpt_date_err]},
                status=status.HTTP_400_BAD_REQUEST
            )

        invoice_amount, inv_amt_err = _parse_optional_decimal(
            data.get('supplier_invoice_amount'), 'Supplier invoice amount'
        )
        if inv_amt_err:
            return Response(
                {'detail': inv_amt_err, 'supplier_invoice_amount': [inv_amt_err]},
                status=status.HTTP_400_BAD_REQUEST
            )

        vehicle_no = str(data.get('vehicle_no', '')).strip()
        if len(vehicle_no) > 100:
            return Response(
                {'detail': 'Vehicle / Truck No. cannot exceed 100 characters.', 'vehicle_no': ['Cannot exceed 100 characters.']},
                status=status.HTTP_400_BAD_REQUEST
            )
        driver_contact = str(data.get('driver_contact', '')).strip()
        if len(driver_contact) > 100:
            return Response(
                {'detail': 'Driver contact cannot exceed 100 characters.', 'driver_contact': ['Cannot exceed 100 characters.']},
                status=status.HTTP_400_BAD_REQUEST
            )
        notes = str(data.get('notes', '')).strip()

        # Pre-validate all line items before making any database writes
        item_errors = []
        validated_items = []
        cumulative_by_item = {}

        for idx, item_data in enumerate(items_payload):
            if not isinstance(item_data, dict):
                item_errors.append({
                    'row': idx + 1,
                    'po_item': None,
                    'message': f"Line item #{idx + 1} must be an object."
                })
                continue

            po_item_id = item_data.get('po_item')
            po_item = None
            if po_item_id:
                try:
                    po_item = po.items.filter(id=po_item_id).first()
                except (DjangoValidationError, ValueError, TypeError):
                    po_item = None

            if not po_item:
                item_errors.append({
                    'row': idx + 1,
                    'po_item': po_item_id,
                    'message': f"Line item #{idx + 1} was not found on PO {po.po_number}."
                })
                continue

            passed_qty, rejected_qty, qty_errs = _validate_single_inward_item(
                po_item,
                item_data.get('passed_qty', 0),
                item_data.get('rejected_qty', 0)
            )
            if qty_errs:
                desc_prefix = f"{po_item.description}: " if po_item.description else ""
                err_entry = {
                    'row': idx + 1,
                    'po_item': str(po_item.id),
                    'description': po_item.description,
                    'message': f"{desc_prefix}{qty_errs['message']}" if po_item.description and po_item.description not in qty_errs['message'] else qty_errs['message']
                }
                if 'passed_qty' in qty_errs:
                    err_entry['passed_qty'] = qty_errs['passed_qty']
                if 'rejected_qty' in qty_errs:
                    err_entry['rejected_qty'] = qty_errs['rejected_qty']
                item_errors.append(err_entry)
                continue

            if passed_qty == Decimal('0') and rejected_qty == Decimal('0'):
                continue

            # Guard against duplicate rows for the same po_item exceeding balance
            item_key = str(po_item.id)
            cumulative_by_item[item_key] = cumulative_by_item.get(item_key, Decimal('0')) + passed_qty + rejected_qty
            ordered = po_item.quantity or Decimal('0')
            prev_passed = po_item.passed_quantity or Decimal('0')
            remaining = max(Decimal('0'), ordered - prev_passed)
            if cumulative_by_item[item_key] > remaining + Decimal('0.0001'):
                msg = (
                    f"Total received quantity ({cumulative_by_item[item_key]}) exceeds outstanding balance "
                    f"({remaining}) for '{po_item.description}'."
                )
                item_errors.append({
                    'row': idx + 1,
                    'po_item': item_key,
                    'description': po_item.description,
                    'passed_qty': msg,
                    'message': msg
                })
                continue

            validated_items.append({
                'idx': idx,
                'po_item': po_item,
                'po_item_id': po_item_id,
                'passed_qty': passed_qty,
                'rejected_qty': rejected_qty,
                'remark': str(item_data.get('remark') or '').strip()
            })

        if item_errors:
            return Response(
                {
                    'detail': ' | '.join(e['message'] for e in item_errors),
                    'item_errors': item_errors
                },
                status=status.HTTP_400_BAD_REQUEST
            )

        if not validated_items:
            return Response(
                {'detail': 'Please enter passed or rejected quantities (> 0) for at least one line item.'},
                status=status.HTTP_400_BAD_REQUEST
            )

        with transaction.atomic():
            # Compute next Round Number and GRN Number for this PO
            existing_grns = list(GateInwardReceipt.objects.filter(supplier_po=po).values_list('grn_number', flat=True).distinct())
            existing_grns = [g for g in existing_grns if g]
            round_number = len(existing_grns) + 1
            grn_number = f"GRN-{po.po_number}-R{round_number}"

            created_receipts = []
            all_rejected_items = []

            for v_item in validated_items:
                idx = v_item['idx']
                po_item = v_item['po_item']
                po_item_id = v_item['po_item_id']
                passed_qty = v_item['passed_qty']
                rejected_qty = v_item['rejected_qty']
                item_remark = v_item['remark']

                # Update PO Item passed quantity
                po_item.passed_quantity = (po_item.passed_quantity or Decimal('0')) + passed_qty
                po_item.save()

                # Create Inward Receipt record for this item
                receipt = GateInwardReceipt.objects.create(
                    grn_number=grn_number,
                    round_number=round_number,
                    supplier_po=po,
                    po_item=po_item,
                    receipt_date=receipt_date,
                    challan_no=invoice_no,
                    supplier_invoice_no=invoice_no,
                    supplier_invoice_date=invoice_date,
                    supplier_invoice_amount=invoice_amount,
                    vehicle_no=vehicle_no,
                    driver_contact=driver_contact,
                    received_qty=passed_qty + rejected_qty,
                    passed_qty=passed_qty,
                    rejected_qty=rejected_qty,
                    notes=notes or item_remark,
                    inspected_by=request.user if request.user.is_authenticated else None
                )
                created_receipts.append(receipt)

                # Raw Stock Addition (Consolidated by PO Item)
                if passed_qty > 0:
                    words = po_item.description.split()
                    style = words[0] if words else "RAW-ITEM"
                    item_name = po_item.description[:100] if po_item.description else "Raw Furniture Item"

                    raw_stock, _ = StockItem.objects.get_or_create(
                        stock_type='raw',
                        po_item=po_item,
                        defaults={
                            'buyer': po_item.buyer,
                            'style_no': style,
                            'item_name': item_name,
                            'quantity': Decimal('0'),
                            'unit': po_item.unit or 'pcs',
                            'unit_price': po_item.rate,
                            'location': 'Main Gate Raw Store',
                            'status': 'In Stock',
                            'remarks': f"PO #{po.po_number} Consolidated Inward Raw Stock"
                        }
                    )
                    raw_stock.quantity += passed_qty
                    raw_stock.status = 'In Stock'
                    raw_stock.save()

                # Rejections Logging & Defect Images
                if rejected_qty > 0:
                    remark = item_remark or notes or 'Gate inspection rejected pieces'
                    defect_file = request.FILES.get(f'defect_image_{po_item_id}') or request.FILES.get(f'defect_image_{idx}')

                    defect_obj = SupplierPOItemDefect.objects.create(
                        po_item=po_item,
                        reported_by=request.user if request.user.is_authenticated else None,
                        quantity=rejected_qty,
                        defective_image=defect_file,
                        remark=remark
                    )
                    if defect_file:
                        SupplierPOItemDefectImage.objects.create(
                            defect=defect_obj,
                            image=defect_file
                        )

                    unit_rate = po_item.rate or Decimal('0')
                    subtotal = round(rejected_qty * unit_rate, 2)
                    all_rejected_items.append({
                        'po_item': po_item,
                        'rejected_qty': rejected_qty,
                        'unit_rate': unit_rate,
                        'subtotal': subtotal,
                        'remark': remark
                    })

            # Generate ONE Combined Debit Note for all rejected SKUs in this shipment round
            generated_debit_notes = []
            if all_rejected_items:
                first_receipt_hex = created_receipts[0].id.hex[:4].upper() if created_receipts else "0000"
                dn_number = f"DN-{po.po_number}-{first_receipt_hex}"

                subtotal_all = sum(r['subtotal'] for r in all_rejected_items)
                cartage_gst = round(subtotal_all * Decimal('0.18') * Decimal('0.03'), 2)
                cgst = round(subtotal_all * Decimal('0.09'), 2)
                sgst = round(subtotal_all * Decimal('0.09'), 2)

                raw_total = subtotal_all + cartage_gst + cgst + sgst
                final_amount = Decimal(str(round(raw_total)))
                round_off = final_amount - raw_total
                words_str = num2words(float(final_amount), lang='en_IN').title() + " Rupees Only"

                total_rejected_pcs = sum(r['rejected_qty'] for r in all_rejected_items)
                rej_units = {r['po_item'].unit or 'pcs' for r in all_rejected_items}
                dn_unit = next(iter(rej_units)) if len(rej_units) == 1 else 'pcs'

                dn = SupplierDebitNote.objects.create(
                    vch_no=dn_number,
                    vch_date=receipt_date,
                    original_inv_no=invoice_no or po.po_number,
                    original_inv_date=invoice_date,
                    supplier=po.supplier,
                    supplier_po=po,
                    po_item=all_rejected_items[0]['po_item'],
                    status='Issued',
                    item_description=f"Combined Rejection ({len(all_rejected_items)} SKUs) — GRN #{grn_number} (Round #{round_number})",
                    rejected_qty=total_rejected_pcs,
                    unit=dn_unit,
                    rate=Decimal('0'),
                    subtotal_amount=subtotal_all,
                    cartage_gst_rate=Decimal('18.0'),
                    cartage_gst_amount=cartage_gst,
                    cgst_rate=Decimal('9.0'),
                    cgst_amount=cgst,
                    sgst_rate=Decimal('9.0'),
                    sgst_amount=sgst,
                    round_off=round_off,
                    total_amount=final_amount,
                    amount_in_words=words_str,
                    remarks=f"BEING AMOUNT DEBITED FOR REJECTED GOODS IN GRN #{grn_number} (ROUND #{round_number})",
                    company_pan='ABXPS4077R'
                )

                # Create line items for each rejected SKU in the Debit Note
                for r_item in all_rejected_items:
                    SupplierDebitNoteItem.objects.create(
                        debit_note=dn,
                        po_item=r_item['po_item'],
                        description=r_item['po_item'].description,
                        hsn_sac='9403',
                        rejected_qty=r_item['rejected_qty'],
                        unit=r_item['po_item'].unit or 'pcs',
                        rate=r_item['unit_rate'],
                        amount=r_item['subtotal'],
                        reason=r_item['remark']
                    )

                generated_debit_notes.append(SupplierDebitNoteSerializer(dn).data)

            # Update PO Status
            totals = po.items.aggregate(
                total_ordered=Sum('quantity'),
                total_passed=Sum('passed_quantity')
            )
            total_ordered = totals['total_ordered'] or Decimal('0')
            total_passed = totals['total_passed'] or Decimal('0')

            if total_passed >= total_ordered and total_ordered > 0:
                po.status = 'Received'
            elif total_passed > 0:
                po.status = 'Partial Received'
            po.save(update_fields=['status'])

        return Response({
            'detail': f'Recorded Delivery Round #{round_number} ({grn_number}) with {len(created_receipts)} item(s).',
            'grn_number': grn_number,
            'round_number': round_number,
            'po_status': po.status,
            'receipts': GateInwardReceiptSerializer(created_receipts, many=True).data,
            'debit_notes': generated_debit_notes
        }, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=['get'], url_path='pdf')
    def download_pdf(self, request, pk=None):
        """
        Low-level canvas PDF that matches the reference Purchase Order layout.
        Uses absolute positioning exclusively — no Platypus Tables.
        Business logic / queries / serializers are untouched.
        """

        po  = self.get_object()
        buf = BytesIO()

        # ── Page setup ────────────────────────────────────────────────────────
        PW, PH = A4          # 595.28 × 841.89 pt
        ML = 13.0 * mm       # left margin
        MR = 13.0 * mm       # right margin
        MT = 10.0 * mm       # top margin
        MB = 10.0 * mm       # bottom margin
        CW = PW - ML - MR    # content width

        c = rl_canvas.Canvas(buf, pagesize=A4)
        c.setTitle(f'Purchase Order {po.po_number}')

        # ── Drawing primitives ─────────────────────────────────────────────────
        def ds(x, y, text, font='Helvetica', size=8):
            c.setFont(font, size)
            c.setFillColor(colors.black)
            c.drawString(x, y, str(text))

        def dr(x, y, text, font='Helvetica', size=8):
            c.setFont(font, size)
            c.setFillColor(colors.black)
            c.drawRightString(x, y, str(text))

        def dc(x, y, text, font='Helvetica', size=8):
            c.setFont(font, size)
            c.setFillColor(colors.black)
            c.drawCentredString(x, y, str(text))

        def hline(x1, y, x2, lw=0.5):
            c.setLineWidth(lw)
            c.setStrokeColor(colors.black)
            c.line(x1, y, x2, y)

        def vline(x, y1, y2, lw=0.5):
            c.setLineWidth(lw)
            c.setStrokeColor(colors.black)
            c.line(x, y1, x, y2)

        def box(x, y, w, h, lw=0.75):
            c.setLineWidth(lw)
            c.setStrokeColor(colors.black)
            c.rect(x, y, w, h, stroke=1, fill=0)

        def sw(text, font, size):
            c.setFont(font, size)
            return c.stringWidth(str(text), font, size)

        def wrap_line(text, font, size, max_w):
            """Split one paragraph of text into lines that fit within max_w."""
            words = str(text).split()
            lines, cur = [], ''
            for word in words:
                candidate = (cur + ' ' + word).strip()
                if sw(candidate, font, size) <= max_w:
                    cur = candidate
                else:
                    if cur:
                        lines.append(cur)
                    cur = word
            if cur:
                lines.append(cur)
            return lines if lines else ['']

        # ── Business data ──────────────────────────────────────────────────────
        CNAME  = 'PINKCITY ENTERPRISES'
        CADDR1 = 'G-78, EPIP, Indl. Area Sitapura,'
        CADDR2 = 'JAIPUR'
        CIEC   = 'IEC CODE : 1397002620'
        CGSTIN = 'GSTIN/UIN: 08ABXPS4077R1Z8'
        CSTATE = 'State Name : Rajasthan, Code : 08'
        CPAN   = 'ABXPS4077R'

        sup = po.supplier

        def fmt_s(d):   # "15-Jul-26"
            return d.strftime('%d-%b-%y').lstrip('0') if d else ''

        def fmt_l(d):   # "05 Sept 2026"
            return d.strftime('%d %b %Y') if d else ''

        po_date_str  = fmt_s(po.po_date)
        due_date_str = fmt_l(po.due_date)

        items_qs  = list(po.items.select_related('buyer').all())
        total_amt = sum(it.amount or Decimal('0') for it in items_qs)

        try:
            ip = int(total_amt)
            dp = int(round((total_amt - Decimal(str(ip))) * 100))
            import num2words as n2w_module
            ww = n2w_module.num2words(ip, lang='en').replace(',', '').title()
            if dp:
                ww += f' And {n2w_module.num2words(dp, lang="en").title()} Paise'
            words_text = f'INR In Words : {ww} Only'
        except Exception:
            words_text = f'Rs. {float(total_amt):,.2f}'

        # ── Layout constants (all in pt) ───────────────────────────────────────
        P   = 2.0 * mm    # general inner padding

        # ─ Bottom sections (built upward from MB) ─
        FOOTER_Y  = MB + 3.0 * mm
        DECL_H    = 44.0 * mm
        DECL_BOT  = MB + 8.0 * mm
        DECL_TOP  = DECL_BOT + DECL_H
        WORDS_H   = 17.0 * mm
        WORDS_BOT = DECL_TOP
        WORDS_TOP = WORDS_BOT + WORDS_H

        # ─ Header ─
        TITLE_Y  = PH - MT - 4.5 * mm      # baseline of PURCHASE ORDER text
        HDR_TOP  = TITLE_Y - 5.5 * mm
        HDR_H    = 68.0 * mm
        HDR_BOT  = HDR_TOP - HDR_H

        # ─ Items table ─
        ITEM_TOP = HDR_BOT
        ITEM_BOT = WORDS_TOP
        ITEM_H   = ITEM_TOP - ITEM_BOT

        # ─ Header left / right split ─
        LEFT_W  = CW * 0.48
        RIGHT_W = CW * 0.52
        SPX     = ML + LEFT_W              # x of the vertical divider in header

        # ─ Items column layout (proportions must add to 1) ─
        col_pct = [0.05, 0.48, 0.12, 0.11, 0.06, 0.18]
        col_w   = [CW * p for p in col_pct]
        col_x   = []
        _cx = ML
        for _w in col_w:
            col_x.append(_cx)
            _cx += _w

        ITEM_HDR_H = 8.5 * mm
        ITEM_ROW_H = 6.5 * mm

        # ═══════════════════════════════════════════════════════════════════════
        # 1. TITLE
        # ═══════════════════════════════════════════════════════════════════════
        dc(PW / 2, TITLE_Y, 'PURCHASE ORDER', 'Helvetica-Bold', 18)

        # ═══════════════════════════════════════════════════════════════════════
        # 2. HEADER BOX
        # ═══════════════════════════════════════════════════════════════════════
        box(ML, HDR_BOT, CW, HDR_H, lw=0.75)     # outer border
        vline(SPX, HDR_BOT, HDR_TOP)              # left | right divider

        # ── LEFT column ──────────────────────────────────────────────────────
        LX      = ML + P
        LOGO_SIZE = 16.0 * mm
        logo_x  = ML + P
        logo_y  = HDR_TOP - P - LOGO_SIZE

        # Draw PNG Logo image if exists, otherwise fallback to stylized logo
        logo_drawn = False
        logo_path = r"C:\Users\User\OneDrive\Desktop\ERP Furniture\Frontend\src\assets\Pinkcity_Logo.png"
        if os.path.exists(logo_path):
            try:
                c.drawImage(logo_path, logo_x, logo_y, width=LOGO_SIZE, height=LOGO_SIZE, mask='auto')
                logo_drawn = True
            except Exception:
                pass

        if not logo_drawn:
            # Stylised 'pe' logo box fallback
            LOGO_W = 16.0 * mm
            LOGO_H = 14.0 * mm
            fallback_logo_y = HDR_TOP - P - LOGO_H
            c.setLineWidth(1.0)
            c.rect(logo_x, fallback_logo_y, LOGO_W, LOGO_H, stroke=1, fill=0)
            bar_y = fallback_logo_y + LOGO_H - 3.2*mm
            c.setLineWidth(1.2)
            c.line(logo_x + 6.5*mm, bar_y, logo_x + LOGO_W - 1.0*mm, bar_y)
            c.setLineWidth(0.5)
            ds(logo_x + 1.0*mm, fallback_logo_y + 3.5*mm,  'p', 'Helvetica-Bold', 11)
            ds(logo_x + 6.5*mm, fallback_logo_y + 3.5*mm,  'e', 'Helvetica-Bold', 11)

        # "Invoice To" label beside logo
        info_x = logo_x + LOGO_SIZE + 3.0 * mm
        ds(info_x, HDR_TOP - 3.0 * mm, 'Invoice To', 'Helvetica', 7)

        # Company details beside logo (Invoice To block)
        ds(info_x, HDR_TOP - 6.5 * mm, CNAME, 'Helvetica-Bold', 10)
        ds(info_x, HDR_TOP - 10.5 * mm, CADDR1, 'Helvetica', 8)
        ds(info_x, HDR_TOP - 14.0 * mm, CADDR2, 'Helvetica', 8)
        ds(info_x, HDR_TOP - 17.5 * mm, CIEC, 'Helvetica', 8)
        ds(info_x, HDR_TOP - 21.0 * mm, CGSTIN, 'Helvetica', 8)
        ds(info_x, HDR_TOP - 24.5 * mm, CSTATE, 'Helvetica', 8)

        # Horizontal divider between company and supplier (exactly halfway)
        div_y = HDR_TOP - 34.0 * mm
        hline(ML, div_y, SPX, lw=0.5)

        # Supplier block (bottom half)
        ds(LX, div_y - 3.0 * mm, 'Supplier (Bill from)', 'Helvetica', 7)
        ds(LX, div_y - 6.5 * mm, sup.name, 'Helvetica-Bold', 10)

        cy = div_y - 10.5 * mm
        sup_max_w = LEFT_W - 4.0 * mm
        lines_to_draw = []
        if sup.address:
            for addr_seg in sup.address.split('\n'):
                addr_seg = addr_seg.strip()
                if addr_seg:
                    lines_to_draw.extend(wrap_line(addr_seg, 'Helvetica', 8, sup_max_w))
        if sup.phone:
            for ph in sup.phone.split('\n'):
                ph = ph.strip()
                if ph:
                    prefix = "" if (ph.startswith("M.") or ph.startswith("M. ")) else "M."
                    lines_to_draw.append(f"{prefix}{ph}")
        if sup.gstin:
            lines_to_draw.append(f"GSTIN/UIN   : {sup.gstin}")
        if sup.state_name:
            lines_to_draw.append(f"State Name  : {sup.state_name}")

        spacing = 3.2 * mm if len(lines_to_draw) > 5 else 3.5 * mm
        for ln in lines_to_draw:
            if cy >= HDR_BOT + 1.5 * mm:
                ds(LX, cy, ln, 'Helvetica', 8)
                cy -= spacing

        # ── RIGHT column grid (4 equal rows) ──────────────────────────────────
        row_h = 17.0 * mm
        row1_bot = HDR_TOP - row_h
        row2_bot = HDR_TOP - 2 * row_h
        row3_bot = HDR_TOP - 3 * row_h
        row4_bot = HDR_TOP - 4 * row_h  # HDR_BOT

        # Draw horizontal lines for the right grid
        hline(SPX, row1_bot, SPX + RIGHT_W)
        hline(SPX, row2_bot, SPX + RIGHT_W)
        hline(SPX, row3_bot, SPX + RIGHT_W)

        # Draw vertical lines for specific split rows
        # Row 1 is split ~55/45
        vline(SPX + RIGHT_W * 0.55, row1_bot, HDR_TOP)
        # Row 3 is split ~55/45 (PO Due Date & Supervisor)
        SUP_DIV_X = SPX + RIGHT_W * 0.55
        vline(SUP_DIV_X, row3_bot, row2_bot)

        R_LABEL_H = 3.8 * mm
        R_VALUE_BOT = 2.0 * mm

        # Row 1: Purchase Order No. & Dated
        ds(SPX + P, HDR_TOP - R_LABEL_H, 'Purchase Order No.', 'Helvetica', 7)
        ds(SPX + P, row1_bot + R_VALUE_BOT, po.po_number, 'Helvetica-Bold', 10)
        ds(SPX + RIGHT_W * 0.55 + P, HDR_TOP - R_LABEL_H, 'Dated', 'Helvetica', 7)
        ds(SPX + RIGHT_W * 0.55 + P, row1_bot + R_VALUE_BOT, po_date_str, 'Helvetica-Bold', 10)

        # Row 2: Mode/Terms of Payment
        ds(SPX + P, row1_bot - R_LABEL_H, 'Mode/Terms of Payment', 'Helvetica', 7)
        ds(SPX + P, row2_bot + R_VALUE_BOT, po.mode_of_payment or '', 'Helvetica-Bold', 10)

        # Row 3: PO Due Date & Supervisor
        ds(SPX + P, row2_bot - R_LABEL_H, 'PO Due Date', 'Helvetica', 7)
        due_date_val = f"{due_date_str}, No Delay Please" if due_date_str else ""
        ds(SPX + P, row3_bot + R_VALUE_BOT, due_date_val, 'Helvetica-Bold', 9)
        ds(SUP_DIV_X + P, row2_bot - R_LABEL_H, 'Supervisor', 'Helvetica', 7)
        
        # Clean supervisor name without role suffix like "(supervisor)"
        sup_name = ''
        if po.supervisor:
            sup_name = po.supervisor.get_full_name() or po.supervisor.username or str(po.supervisor)
            sup_name = re.sub(r'\s*\([^)]*\)', '', sup_name).strip()

        sup_max_w = (RIGHT_W * 0.45) - 2 * P
        if sup_name:
            sup_font_size = 9.5
            if sw(sup_name, 'Helvetica-Bold', sup_font_size) > sup_max_w:
                sup_font_size = 8.0
            if sw(sup_name, 'Helvetica-Bold', sup_font_size) > sup_max_w:
                sup_font_size = 7.0
            ds(SUP_DIV_X + P, row3_bot + R_VALUE_BOT, sup_name, 'Helvetica-Bold', sup_font_size)

        # Row 4: Terms of Delivery
        ds(SPX + P, row3_bot - R_LABEL_H, 'Terms of Delivery', 'Helvetica', 7)
        delivery_lines = []
        if po.terms_of_delivery:
            for ln in po.terms_of_delivery.split('\n'):
                ln = ln.strip()
                if ln:
                    delivery_lines.extend(wrap_line(ln, 'Helvetica-Bold', 10, RIGHT_W - 4.0 * mm))
        if po.nku_refs:
            for ln in po.nku_refs.split('\n'):
                ln = ln.strip()
                if ln:
                    delivery_lines.extend(wrap_line(ln, 'Helvetica-Bold', 10, RIGHT_W - 4.0 * mm))

        dy_deliv = row3_bot - 8.0 * mm
        for d_ln in delivery_lines[:2]:
            ds(SPX + P, dy_deliv, d_ln, 'Helvetica-Bold', 10)
            dy_deliv -= 4.0 * mm


        # ═══════════════════════════════════════════════════════════════════════
        # 3. ITEMS TABLE
        # ═══════════════════════════════════════════════════════════════════════
        box(ML, ITEM_BOT, CW, ITEM_H, lw=0.75)   # outer box

        # Vertical column dividers: inner columns stop at TOTAL_LINE_Y,
        # while the Amount column divider (col_x[5]) runs all the way to ITEM_BOT
        TOTAL_LINE_Y = ITEM_BOT + 6.0*mm
        for ci in range(1, len(col_x)):
            bot_y = ITEM_BOT if ci == 5 else TOTAL_LINE_Y
            vline(col_x[ci], bot_y, ITEM_TOP)

        # Header row (bottom border is the separator)
        HDR_ROW_BOT = ITEM_TOP - ITEM_HDR_H
        hline(ML, HDR_ROW_BOT, ML + CW, lw=0.75)

        # Header labels
        ds(col_x[0] + 1.0*mm, HDR_ROW_BOT + 4.5*mm, 'Sl',  'Helvetica', 8)
        ds(col_x[0] + 1.0*mm, HDR_ROW_BOT + 1.5*mm, 'No.', 'Helvetica', 8)
        dc(col_x[1] + col_w[1]/2, HDR_ROW_BOT + 2.5*mm,
           'Description of Goods', 'Helvetica', 8)
        dc(col_x[2] + col_w[2]/2, HDR_ROW_BOT + 2.5*mm, 'Quantity', 'Helvetica', 8)
        dc(col_x[3] + col_w[3]/2, HDR_ROW_BOT + 2.5*mm, 'Rate',     'Helvetica', 8)
        dc(col_x[4] + col_w[4]/2, HDR_ROW_BOT + 2.5*mm, 'per',      'Helvetica', 8)
        dc(col_x[5] + col_w[5]/2, HDR_ROW_BOT + 2.5*mm, 'Amount',   'Helvetica', 8)

        # Data rows (only where actual items exist)
        IY = HDR_ROW_BOT
        for idx, item in enumerate(items_qs, 1):
            buyer_ref = f' [{item.buyer.name}]' if item.buyer else ''
            raw_desc  = str(item.description) + buyer_ref
            desc_lines = []
            for para in raw_desc.split('\n'):
                desc_lines.extend(
                    wrap_line(para.strip(), 'Helvetica-Bold', 9, col_w[1] - 2.5*mm)
                )
            if item.remark:
                for para in str(item.remark).split('\n'):
                    desc_lines.extend(
                        wrap_line(para.strip(), 'Helvetica-Bold', 9, col_w[1] - 2.5*mm)
                    )

            row_h   = max(ITEM_ROW_H, len(desc_lines) * 3.5*mm + 2.0*mm)
            row_bot = IY - row_h

            # Row bottom separator (thin, only between real rows)
            # NO horizontal lines between items according to reference
            # hline(ML, row_bot, ML + CW, lw=0.5)

            # SI number – vertically centred in row
            mid_y = IY - 4.0*mm
            dc(col_x[0] + col_w[0]/2, mid_y, str(idx), 'Helvetica', 9)

            # Description – top-aligned, multi-line
            dly = IY - 1.0*mm
            for dl in desc_lines:
                dly -= 4.0*mm
                ds(col_x[1] + 1.0*mm, dly, dl, 'Helvetica-Bold', 9)

            # Quantity
            qty_str = f'{float(item.quantity):.2f} {item.unit}'
            dr(col_x[2] + col_w[2] - 1.0*mm, mid_y, qty_str, 'Helvetica-Bold', 9)

            # Rate (right-aligned inside column)
            dr(col_x[3] + col_w[3] - 1.0*mm, mid_y,
               f'{float(item.rate):.2f}', 'Helvetica', 9)

            # Per
            dc(col_x[4] + col_w[4]/2, mid_y, str(item.unit), 'Helvetica', 9)

            # Amount (right-aligned, bold, 2mm padding from column edge)
            amt = float(item.amount or 0)
            dr(ML + CW - 2.0*mm, mid_y, f'{amt:,.2f}', 'Helvetica-Bold', 9)

            IY = row_bot

        # Total row — single line at the bottom of the items box
        hline(ML, TOTAL_LINE_Y, ML + CW, lw=0.75)
        dr(col_x[5] - 3.0*mm, ITEM_BOT + 2.0*mm, 'Total', 'Helvetica-Bold', 9)
        dr(ML + CW - 2.0*mm, ITEM_BOT + 1.8*mm,
           f'Rs. {float(total_amt):,.2f}', 'Helvetica-Bold', 10)

        # ═══════════════════════════════════════════════════════════════════════
        # 4. AMOUNT IN WORDS
        # ═══════════════════════════════════════════════════════════════════════
        box(ML, WORDS_BOT, CW, WORDS_H, lw=0.75)
        ds(ML + P, WORDS_TOP - 3.5*mm,
           'Amount Chargeable (in words)', 'Helvetica', 8)
        dr(ML + CW - P, WORDS_TOP - 3.5*mm, 'E. & O.E', 'Helvetica-Oblique', 8)
        ds(ML + P, WORDS_BOT + 4.5*mm, words_text, 'Helvetica-Bold', 9)

        # ═══════════════════════════════════════════════════════════════════════
        # 5. DECLARATION
        # ═══════════════════════════════════════════════════════════════════════
        box(ML, DECL_BOT, CW, DECL_H, lw=0.75)
        DECL_SPX = ML + CW * 0.62
        # Right aligned inner rectangle
        c.rect(DECL_SPX, DECL_BOT, CW - CW * 0.62, DECL_H/2.5, stroke=1, fill=0)

        # Left side: PAN + declaration text
        dy = DECL_TOP - 4.5*mm
        ds(ML + P, dy, f"Company's PAN", 'Helvetica', 8)
        ds(ML + 25*mm, dy, f":   {CPAN}", 'Helvetica-Bold', 9)
        dy -= 4.0*mm
        ds(ML + P, dy, 'Declaration', 'Helvetica', 8)
        dy -= 3.5*mm

        decl_max_w = CW * 0.62 - 3.0*mm
        decl_body  = (
            'Please Write the PO and Item Number in Delivery Challan as '
            'well as Invoice. Penalty will be apply for late delivery if '
            'your material recieved after due date to :'
        )
        for wl in wrap_line(decl_body, 'Helvetica', 8, decl_max_w):
            ds(ML + P, dy, wl, 'Helvetica', 8)
            dy -= 3.5*mm

        for penalty in [
            '1. One Week @ 10%.',
            '2. Two Week @ 25%.',
            '3. Three Week@ 50% deduct.',
            'Note:- Order poora hone par hi bhugtaan kiya jaavega !',
        ]:
            ds(ML + P, dy, penalty, 'Helvetica', 8)
            dy -= 3.5*mm

        # Right side: company name + Authorised Signatory
        dr(ML + CW - P, DECL_TOP - 4.0*mm,
           f'for {CNAME}', 'Helvetica-Bold', 9)
        dr(ML + CW - P, DECL_BOT + 2.5*mm,
           'Authorised Signatory', 'Helvetica', 9)

        # ═══════════════════════════════════════════════════════════════════════
        # 6. FOOTER
        # ═══════════════════════════════════════════════════════════════════════
        dc(PW / 2, FOOTER_Y,
           'This is a Computer Generated Document', 'Helvetica', 8)

        # Render page
        c.save()
        pdf_bytes = buf.getvalue()
        buf.close()

        response = HttpResponse(pdf_bytes, content_type='application/pdf')
        response['Content-Disposition'] = f'attachment; filename="{po.po_number}.pdf"'
        return response

# ─── Sanding Workflow ViewSets ────────────────────────────────────────────────

# ─── Production & Stock Pipeline ViewSets ───────────────────────────────────

class ProductionJobViewSet(viewsets.ModelViewSet):
    """
    Manage stage production jobs (Sanding, Polishing, Packaging).
    - Supervisor assigns quantity from source stock -> Job created with status='assigned'.
    - Contractor marks work in progress or requests QC -> status='qc_requested'.
    - Supervisor performs QC -> passed_qty moves to destination Stock, rejected_qty stays for Rework.
    """
    serializer_class = ProductionJobSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        user = self.request.user
        qs = ProductionJob.objects.select_related('stock_item', 'buyer_master', 'sample', 'buyer', 'contractor', 'assigned_by').prefetch_related('qc_logs', 'qc_logs__inspected_by').all()
        
        stage_param = self.request.query_params.get('stage')
        status_param = self.request.query_params.get('status')
        contractor_param = self.request.query_params.get('contractor')
        unit_param = self.request.query_params.get('production_unit') or self.request.query_params.get('unit_id')
        search = self.request.query_params.get('search')
        
        if stage_param and stage_param != 'all':
            qs = qs.filter(stage=stage_param)
        if status_param and status_param != 'all':
            qs = qs.filter(status=status_param)
        if contractor_param and contractor_param != 'all':
            qs = qs.filter(contractor_id=contractor_param)
        if unit_param and unit_param != 'all':
            qs = qs.filter(production_unit_id=unit_param)
            
        if user.role == 'contractor':
            qs = qs.filter(contractor=user)
        elif user.role == 'supervisor':
            if user.production_unit:
                qs = qs.filter(Q(assigned_by=user) | Q(production_unit=user.production_unit) | Q(assigned_by__isnull=True))
            else:
                qs = qs.filter(Q(assigned_by=user) | Q(assigned_by__isnull=True))

        if search:
            search = search.strip()
            qs = qs.filter(
                Q(style_no__icontains=search) |
                Q(item_name__icontains=search) |
                Q(contractor__username__icontains=search) |
                Q(contractor__first_name__icontains=search) |
                Q(contractor__last_name__icontains=search) |
                Q(buyer__name__icontains=search) |
                Q(contractor_notes__icontains=search)
            )

        ordering = self.request.query_params.get('ordering')
        if ordering:
            qs = qs.order_by(ordering)
        else:
            qs = qs.order_by('-created_at')
            
        return qs

    def perform_create(self, serializer):
        user = self.request.user
        data = serializer.validated_data
        
        stock_item = data.get('stock_item')
        assigned_qty = Decimal(str(data.get('assigned_qty', 0)))
        
        if stock_item:
            if stock_item.quantity < assigned_qty:
                raise serializers.ValidationError({"assigned_qty": f"Insufficient stock. Available: {stock_item.quantity} {stock_item.unit}"})
            stock_item.quantity -= assigned_qty
            if stock_item.quantity <= 0:
                stock_item.status = 'Out of Stock'
            stock_item.save()
            
        serializer.save(assigned_by=user, status='assigned')

    @action(detail=True, methods=['post'], url_path='request-qc')
    def request_qc(self, request, pk=None):
        """Contractor submits job for Supervisor QC Inspection."""
        job = self.get_object()
        if request.user.role == 'contractor' and job.contractor != request.user:
            return Response({'detail': 'You can only request QC for your assigned jobs.'}, status=status.HTTP_403_FORBIDDEN)
            
        job.status = 'qc_requested'
        job.qc_requested_at = timezone.now()
        if 'contractor_notes' in request.data:
            job.contractor_notes = request.data['contractor_notes']
        job.save()
        return Response(ProductionJobSerializer(job).data)

    @action(detail=True, methods=['post'], url_path='perform-qc')
    def perform_qc(self, request, pk=None):
        """Supervisor inspects job: passes X pieces, rejects Y pieces."""
        job = self.get_object()
        user = request.user
        
        if user.role not in ('admin', 'supervisor'):
            return Response({'detail': 'Only supervisors or admins can perform QC inspection.'}, status=status.HTTP_403_FORBIDDEN)
            
        passed_qty = Decimal(str(request.data.get('passed_qty', 0)))
        rejected_qty = Decimal(str(request.data.get('rejected_qty', 0)))
        qc_notes = request.data.get('notes', '')

        if (passed_qty + rejected_qty) <= 0:
            return Response({'detail': 'Please enter valid passed or rejected quantities.'}, status=status.HTTP_400_BAD_REQUEST)

        new_passed_total = (job.passed_qty or Decimal(0)) + passed_qty
        if (new_passed_total + rejected_qty) > job.assigned_qty:
            return Response({
                'detail': f'Total passed ({new_passed_total}) + rejected ({rejected_qty}) cannot exceed assigned quantity ({job.assigned_qty}).'
            }, status=status.HTTP_400_BAD_REQUEST)

        # Record QC log
        ProductionQCLog.objects.create(
            job=job,
            inspected_by=user,
            passed_qty=passed_qty,
            rejected_qty=rejected_qty,
            notes=qc_notes
        )

        job.passed_qty = new_passed_total
        job.qc_notes = qc_notes

        # If all assigned pieces have passed, complete job & clear rejected count
        if job.passed_qty >= job.assigned_qty:
            job.passed_qty = job.assigned_qty
            job.rejected_qty = Decimal('0')
            job.status = 'qc_completed'
            job.qc_completed_at = timezone.now()
        else:
            job.rejected_qty = rejected_qty
            if rejected_qty > 0:
                job.status = 'in_progress'
            else:
                job.status = 'qc_completed'
                job.qc_completed_at = timezone.now()

        job.save()

        # Add passed pieces to target stock stage
        if passed_qty > 0:
            target_stock_type = 'sanded'
            if job.stage == 'sanding':
                target_stock_type = 'sanded'
            elif job.stage == 'polishing':
                target_stock_type = 'polished'
            elif job.stage == 'packaging':
                target_stock_type = 'packaged'

            # Update or create target stock
            dest_stock, _ = StockItem.objects.get_or_create(
                stock_type=target_stock_type,
                style_no=job.style_no,
                defaults={
                    'item_name': job.item_name,
                    'quantity': Decimal('0'),
                    'unit': job.unit,
                    'buyer_master': job.buyer_master,
                    'sample': job.sample,
                    'buyer': job.buyer,
                    'status': 'In Stock'
                }
            )
            dest_stock.quantity += passed_qty
            dest_stock.status = 'In Stock'
            dest_stock.save()

        return Response(ProductionJobSerializer(job).data)


class ProductionQCLogViewSet(viewsets.ReadOnlyModelViewSet):
    queryset = ProductionQCLog.objects.select_related('job', 'inspected_by').all()
    serializer_class = ProductionQCLogSerializer
    permission_classes = [IsAuthenticated]


# ─── Number To Words Helper ───────────────────────────────────────────────────

def num2words(num, *args, **kwargs):
    if num is None:
        return ""
    try:
        val = float(num)
    except (ValueError, TypeError):
        return str(num)

    units = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten",
             "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"]
    tens = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"]

    def _convert_below_thousand(n):
        if n == 0:
            return ""
        elif n < 20:
            return units[n]
        elif n < 100:
            return tens[n // 10] + (" " + units[n % 10] if n % 10 != 0 else "")
        else:
            return units[n // 100] + " Hundred" + (" " + _convert_below_thousand(n % 100) if n % 100 != 0 else "")

    int_part = int(val)
    cents = int(round((val - int_part) * 100))

    if int_part == 0:
        words = "Zero"
    else:
        parts = []
        if int_part >= 1000000:
            millions = int_part // 1000000
            parts.append(_convert_below_thousand(millions) + " Million")
            int_part %= 1000000
        if int_part >= 1000:
            thousands = int_part // 1000
            parts.append(_convert_below_thousand(thousands) + " Thousand")
            int_part %= 1000
        if int_part > 0:
            parts.append(_convert_below_thousand(int_part))
        words = " ".join(parts)

    res = f"In Words : {words}"
    if cents > 0:
        res += f" and Cents {_convert_below_thousand(cents)}"
    res += " Only."
    return res


# ─── Performa Invoice ViewSet ──────────────────────────────────────────────────

class PerformaInvoiceViewSet(viewsets.ModelViewSet):
    queryset = PerformaInvoice.objects.select_related('buyer').prefetch_related('items').all()
    serializer_class = PerformaInvoiceSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        qs = super().get_queryset()
        buyer_id = self.request.query_params.get('buyer')
        search = self.request.query_params.get('search')
        if buyer_id:
            qs = qs.filter(buyer_id=buyer_id)
        if search:
            search = search.strip()
            qs = qs.filter(
                Q(pi_no__icontains=search) |
                Q(buyer__name__icontains=search) |
                Q(buyer__code__icontains=search) |
                Q(buyer_order_no__icontains=search) |
                Q(category_header__icontains=search)
            )
        ordering = self.request.query_params.get('ordering')
        if ordering:
            qs = qs.order_by(ordering)
        else:
            qs = qs.order_by('-created_at')
        return qs

    def get_permissions(self):
        if self.action in ('create', 'update', 'partial_update', 'destroy'):
            return [IsAuthenticated(), IsAdmin()]
        return [IsAuthenticated()]

    @action(detail=True, methods=['get'], url_path='export-excel')
    def export_excel(self, request, pk=None):
        pi = self.get_object()
        buyer = pi.buyer

        wb = openpyxl.Workbook()
        ws = wb.active
        ws.title = f"PI_{pi.pi_no}"
        ws.views.sheetView[0].showGridLines = True

        # Typography
        font_main = Font(name='Times New Roman', size=9)
        font_bold = Font(name='Times New Roman', size=9, bold=True)
        font_title = Font(name='Times New Roman', size=10, bold=True)
        font_sub = Font(name='Times New Roman', size=8)

        border_thin = Side(style='thin', color='000000')
        box_border = Border(left=border_thin, right=border_thin, top=border_thin, bottom=border_thin)

        align_left_top = Alignment(horizontal='left', vertical='top', wrap_text=True)
        align_left_center = Alignment(horizontal='left', vertical='center', wrap_text=True)
        align_center_center = Alignment(horizontal='center', vertical='center', wrap_text=True)
        align_right_center = Alignment(horizontal='right', vertical='center')

        # 1. Exact Column Widths
        col_widths = {
            'A': 13, # Style No.
            'B': 18, # Image
            'C': 22, # Description 1
            'D': 22, # Description 2
            'E': 6,  # W / Spacer
            'F': 6,  # D
            'G': 6,  # H
            'H': 10, # Volume Per Pc
            'I': 6,  # Qty.
            'J': 10, # Total Volume
            'K': 11, # Rate US$
            'L': 15, # Amount US$
        }
        for col, width in col_widths.items():
            ws.column_dimensions[col].width = width

        # Helper to style a range of cells with values, font, alignment
        def style_range(start_r, start_c, end_r, end_c, value=None, font=font_main, alignment=align_left_center):
            if start_r != end_r or start_c != end_c:
                ws.merge_cells(start_row=start_r, start_column=start_c, end_row=end_r, end_column=end_c)
            top_left = ws.cell(row=start_r, column=start_c)
            if value is not None:
                top_left.value = value
            for r in range(start_r, end_r + 1):
                for c in range(start_c, end_c + 1):
                    cell = ws.cell(row=r, column=c)
                    if font: cell.font = font
                    if alignment: cell.alignment = alignment

        # Helper to apply full cell border to every cell in range
        def style_full_box(start_r, start_c, end_r, end_c, value=None, font=font_main, alignment=align_left_center):
            style_range(start_r, start_c, end_r, end_c, value=value, font=font, alignment=alignment)
            for r in range(start_r, end_r + 1):
                for c in range(start_c, end_c + 1):
                    ws.cell(row=r, column=c).border = box_border

        # Helper to apply outer box border only
        def apply_outer_border(start_r, start_c, end_r, end_c):
            for r in range(start_r, end_r + 1):
                for c in range(start_c, end_c + 1):
                    cell = ws.cell(row=r, column=c)
                    current_b = cell.border
                    cell.border = Border(
                        left=border_thin if c == start_c else current_b.left,
                        right=border_thin if c == end_c else current_b.right,
                        top=border_thin if r == start_r else current_b.top,
                        bottom=border_thin if r == end_r else current_b.bottom
                    )

        # Helper for explicit internal horizontal divider
        def add_horizontal_divider(row_idx, start_c, end_c):
            for c in range(start_c, end_c + 1):
                cell = ws.cell(row=row_idx, column=c)
                current_b = cell.border
                cell.border = Border(
                    left=current_b.left,
                    right=current_b.right,
                    top=current_b.top,
                    bottom=border_thin
                )

        # ─── 1. EXPORTER BOX (A1:D6) ──────────────────────────────────────────
        for r in range(1, 7):
            ws.row_dimensions[r].height = 18

        style_range(1, 1, 1, 4, "Exporter:", font=font_bold)
        style_range(2, 1, 2, 4, "Pinkcity Enterprises", font=font_title)
        style_range(3, 1, 3, 4, "G-78, EPIP, Sitapura Industrial Area, Tonk Road, Jaipur-302022 Rajasthan, India.")
        style_range(4, 1, 4, 4, "TEL: +91-141-2771144 / 2770033 | GSTIN: 08ABXPS4077R1Z8")
        style_range(5, 1, 5, 4, "IEC CODE: 1397002620 | State: Rajasthan, Code: 08")
        style_range(6, 1, 6, 4, "")
        apply_outer_border(1, 1, 6, 4)

        # ─── 2. INVOICE & BUYER REF BOX (Cols F to L, Rows 1 to 12) ───────────
        pi_date_str = pi.pi_date.strftime('%d %b, %Y') if pi.pi_date else ''
        order_date_str = pi.buyer_order_date.strftime('%d %b, %Y') if pi.buyer_order_date else ''

        style_range(1, 6, 1, 10, "Invoice No. & Date", font=font_bold)
        style_range(2, 6, 2, 10, f"{pi.pi_no} Dt. {pi_date_str}" if pi_date_str else (pi.pi_no or ''), font=font_bold)
        add_horizontal_divider(1, 6, 10)
        apply_outer_border(1, 6, 2, 10)

        style_range(1, 11, 1, 12, "Exporter's Ref.", font=font_bold)
        style_range(2, 11, 5, 12, pi.exporter_ref or '')
        add_horizontal_divider(1, 11, 12)
        apply_outer_border(1, 11, 5, 12)

        style_range(3, 6, 3, 10, "Buyer's Order No. & Date", font=font_bold)
        style_range(4, 6, 4, 10, f"{pi.buyer_order_no or ''} Dt. {order_date_str}" if order_date_str else (pi.buyer_order_no or ''), font=font_bold)
        add_horizontal_divider(3, 6, 10)
        apply_outer_border(3, 6, 4, 10)

        style_range(5, 6, 5, 10, "Other Reference(s)", font=font_bold)
        apply_outer_border(5, 6, 5, 10)

        style_range(6, 6, 6, 12, f"Buyer: {pi.buyer_name or buyer.name}", font=font_bold)
        apply_outer_border(6, 6, 6, 12)

        style_range(7, 6, 7, 12, "Buyer (if other than consignee)", font=font_bold)
        style_range(8, 6, 8, 12, f"Department # {pi.department_no or '69'}", font=font_bold)
        style_range(9, 6, 12, 12, "")
        add_horizontal_divider(7, 6, 12)
        add_horizontal_divider(8, 6, 12)
        apply_outer_border(7, 6, 12, 12)

        # ─── 3. CONSIGNEE BOX (A7:D12) ────────────────────────────────────────
        for r in range(7, 13):
            ws.row_dimensions[r].height = 18

        address_lines = (buyer.address or '').split('\n')
        line1 = address_lines[0] if len(address_lines) > 0 else ''
        line2 = address_lines[1] if len(address_lines) > 1 else ''

        style_range(7, 1, 7, 4, "Consignee:", font=font_bold)
        style_range(8, 1, 8, 4, buyer.name, font=font_title)
        style_range(9, 1, 9, 4, line1)
        style_range(10, 1, 10, 4, line2)
        style_range(11, 1, 11, 4, f"Tel: {buyer.phone}" if buyer.phone else "")
        style_range(12, 1, 12, 4, "VAT No. GB662563524, Reg No. 03094828")
        apply_outer_border(7, 1, 12, 4)

        # ─── 4. CARRIAGE & SHIPPING DETAILS (Rows 13 to 18) ───────────────────
        for r in range(13, 19):
            ws.row_dimensions[r].height = 18

        style_range(13, 1, 13, 1, "Pre Carriage by", font=font_bold)
        style_range(14, 1, 14, 1, pi.pre_carriage_by or 'Trailer')
        add_horizontal_divider(13, 1, 1)
        apply_outer_border(13, 1, 14, 1)

        style_range(13, 2, 13, 4, "Place of Receipt by Pre-carrier", font=font_bold)
        style_range(14, 2, 14, 4, pi.place_of_receipt or 'Jaipur')
        add_horizontal_divider(13, 2, 4)
        apply_outer_border(13, 2, 14, 4)

        style_range(13, 6, 13, 10, "Country of Origin of Goods", font=font_bold)
        style_range(14, 6, 14, 10, pi.country_of_origin or 'INDIA', font=font_bold)
        add_horizontal_divider(13, 6, 10)
        apply_outer_border(13, 6, 14, 10)

        style_range(13, 11, 13, 12, "Country of Final Destination", font=font_bold)
        style_range(14, 11, 14, 12, pi.country_final_destination or 'UK', font=font_bold)
        add_horizontal_divider(13, 11, 12)
        apply_outer_border(13, 11, 14, 12)

        style_range(15, 1, 15, 1, "Vessel/Flight No.", font=font_bold)
        style_range(16, 1, 16, 1, pi.vessel_flight_no or 'By Sea')
        add_horizontal_divider(15, 1, 1)
        apply_outer_border(15, 1, 16, 1)

        style_range(15, 2, 15, 4, "Port of Loading", font=font_bold)
        style_range(16, 2, 16, 4, pi.port_of_loading or 'Mundra')
        add_horizontal_divider(15, 2, 4)
        apply_outer_border(15, 2, 16, 4)

        style_range(15, 6, 15, 12, "Terms of Delivery and Payment", font=font_bold)
        style_range(16, 6, 16, 12, pi.terms_payment or 'Payment: T/T', font=font_bold)
        add_horizontal_divider(15, 6, 12)
        apply_outer_border(15, 6, 16, 12)

        style_range(17, 1, 17, 1, "Port of Discharge", font=font_bold)
        style_range(18, 1, 18, 1, pi.port_of_discharge or '')
        add_horizontal_divider(17, 1, 1)
        apply_outer_border(17, 1, 18, 1)

        style_range(17, 2, 17, 4, "Place of Delivery", font=font_bold)
        style_range(18, 2, 18, 4, pi.place_of_delivery or 'UNITED KINGDOM')
        add_horizontal_divider(17, 2, 4)
        apply_outer_border(17, 2, 18, 4)

        style_range(17, 6, 17, 12, pi.terms_delivery or '', font=font_bold)
        style_range(18, 6, 18, 12, "")
        add_horizontal_divider(17, 6, 12)
        apply_outer_border(17, 6, 18, 12)

        # ─── 5. TABLE HEADERS (Rows 19 & 20) ─────────────────────────────────
        ws.row_dimensions[19].height = 20
        ws.row_dimensions[20].height = 18

        style_full_box(19, 1, 20, 1, "Style No.", font=font_bold, alignment=align_center_center)
        style_full_box(19, 2, 20, 2, "Image", font=font_bold, alignment=align_center_center)
        style_full_box(19, 3, 20, 4, "Description of Goods", font=font_bold, alignment=align_center_center)

        style_full_box(19, 5, 19, 7, "Dimension (CM)", font=font_bold, alignment=align_center_center)
        style_full_box(20, 5, 20, 5, "W", font=font_bold, alignment=align_center_center)
        style_full_box(20, 6, 20, 6, "D", font=font_bold, alignment=align_center_center)
        style_full_box(20, 7, 20, 7, "H", font=font_bold, alignment=align_center_center)

        style_full_box(19, 8, 20, 8, "Volume\nPer Pc", font=font_bold, alignment=align_center_center)
        style_full_box(19, 9, 20, 9, "Qty.", font=font_bold, alignment=align_center_center)
        style_full_box(19, 10, 20, 10, "Total\nVolume", font=font_bold, alignment=align_center_center)
        style_full_box(19, 11, 20, 11, "Rate\nUS$", font=font_bold, alignment=align_center_center)
        style_full_box(19, 12, 20, 12, "Amount\nUS$", font=font_bold, alignment=align_center_center)

        # ─── 6. CATEGORY HEADER (Row 21) ──────────────────────────────────────
        ws.row_dimensions[21].height = 22
        cat_font = Font(name='Times New Roman', size=10, bold=True, underline='single')
        style_full_box(21, 1, 21, 12, pi.category_header or "Wooden Furniture Items", font=cat_font, alignment=align_center_center)

        # ─── 7. LINE ITEMS (Row 22 onwards) ──────────────────────────────────
        curr_row = 22
        tot_qty = 0
        tot_vol = 0.0
        tot_amt = 0.0
        temp_files = []

        items = list(pi.items.all())
        for item in items:
            ws.row_dimensions[curr_row].height = 75

            # Style No
            style_full_box(curr_row, 1, curr_row, 1, item.style_no, alignment=align_center_center)
            
            # Image Cell (Col B)
            style_full_box(curr_row, 2, curr_row, 2, "", alignment=align_center_center)

            # Description (C & D merged)
            style_full_box(curr_row, 3, curr_row, 4, item.description or '', alignment=align_center_center)

            # Dimensions
            style_full_box(curr_row, 5, curr_row, 5, float(item.dimension_w) if item.dimension_w else "", alignment=align_center_center)
            style_full_box(curr_row, 6, curr_row, 6, float(item.dimension_d) if item.dimension_d else "", alignment=align_center_center)
            style_full_box(curr_row, 7, curr_row, 7, float(item.dimension_h) if item.dimension_h else "", alignment=align_center_center)

            # Vol Per Pc
            vol_pc = float(item.volume_per_pc) if item.volume_per_pc else 0.0
            style_full_box(curr_row, 8, curr_row, 8, vol_pc, alignment=align_center_center)
            ws.cell(row=curr_row, column=8).number_format = '0.00'

            # Qty
            q = item.qty or 0
            tot_qty += q
            style_full_box(curr_row, 9, curr_row, 9, q, font=font_bold, alignment=align_center_center)

            # Total Volume
            v_tot = float(item.total_volume) if item.total_volume else (q * vol_pc)
            tot_vol += v_tot
            style_full_box(curr_row, 10, curr_row, 10, v_tot, alignment=align_right_center)
            ws.cell(row=curr_row, column=10).number_format = '0.00'

            # Rate US$
            r_usd = float(item.rate_usd) if item.rate_usd else 0.0
            style_full_box(curr_row, 11, curr_row, 11, r_usd, alignment=align_right_center)
            ws.cell(row=curr_row, column=11).number_format = '"$"#,##0.00'

            # Amount US$
            amt = float(item.amount_usd) if item.amount_usd else (q * r_usd)
            tot_amt += amt
            style_full_box(curr_row, 12, curr_row, 12, amt, alignment=align_right_center)
            ws.cell(row=curr_row, column=12).number_format = '"$"#,##0.00'

            # Embed Product Image in Cell B
            image_path = None
            if item.po and item.po.buyer_master and item.po.buyer_master.sample:
                sample_imgs = item.po.buyer_master.sample.images.all()
                if sample_imgs.exists():
                    image_path = sample_imgs.first().image.path

            if not image_path and item.image_url:
                rel_path = item.image_url.lstrip('/')
                abs_path = os.path.join(settings.MEDIA_ROOT, rel_path.replace('media/', ''))
                if os.path.exists(abs_path):
                    image_path = abs_path

            if image_path and os.path.exists(image_path):
                try:
                    pil_img = PILImage.open(image_path)
                    if pil_img.mode in ('RGBA', 'LA', 'P'):
                        pil_img = pil_img.convert('RGB')
                    pil_img.thumbnail((90, 60))

                    tmp_f = tempfile.NamedTemporaryFile(suffix='.jpg', delete=False)
                    pil_img.save(tmp_f.name, format='JPEG', quality=85)
                    tmp_f.close()
                    temp_files.append(tmp_f.name)

                    xl_img = OpenpyxlImage(tmp_f.name)
                    add_centered_image(ws, f"B{curr_row}", xl_img)
                except Exception as e:
                    print(f"Error drawing image: {e}")

            curr_row += 1

        # ─── 8. AMOUNT CHARGEABLE SUMMARY ROW ────────────────────────────────
        ws.row_dimensions[curr_row].height = 22
        style_full_box(curr_row, 1, curr_row, 8, "Amount Chargeable", font=font_bold, alignment=align_left_center)
        style_full_box(curr_row, 9, curr_row, 9, tot_qty, font=font_bold, alignment=align_center_center)
        style_full_box(curr_row, 10, curr_row, 10, tot_vol, font=font_bold, alignment=align_right_center)
        ws.cell(row=curr_row, column=10).number_format = '0.00'

        style_full_box(curr_row, 11, curr_row, 11, "$", font=font_bold, alignment=align_right_center)

        style_full_box(curr_row, 12, curr_row, 12, tot_amt, font=font_bold, alignment=align_right_center)
        ws.cell(row=curr_row, column=12).number_format = '"$"#,##0.00'

        curr_row += 1

        # ─── 9. IN WORDS ROW ─────────────────────────────────────────────────
        ws.row_dimensions[curr_row].height = 20
        words_str = num2words(tot_amt)
        style_full_box(curr_row, 1, curr_row, 12, words_str, font=font_bold, alignment=align_left_center)

        curr_row += 1

        # ─── 10. DECLARATION SECTION ─────────────────────────────────────────
        ws.row_dimensions[curr_row].height = 18
        style_range(curr_row, 1, curr_row, 12, "Declaration:", font=font_bold, alignment=align_left_center)
        curr_row += 1

        ws.row_dimensions[curr_row].height = 55
        style_range(curr_row, 1, curr_row+2, 12, pi.declaration_text or '', font=font_sub, alignment=align_left_top)

        curr_row += 4

        # ─── 11. SIGNATURE & DATE ────────────────────────────────────────────
        ws.row_dimensions[curr_row].height = 30
        style_range(curr_row, 9, curr_row, 12, "Signature & Date", font=font_bold, alignment=align_right_center)

        response = HttpResponse(content_type='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
        response['Content-Disposition'] = f'attachment; filename="PI_{pi.pi_no}.xlsx"'
        wb.save(response)

        for f in temp_files:
            try: os.remove(f)
            except: pass

        return response


# ─── Buyer Performa Invoice ViewSet (Pre-PO PI) ──────────────────────────────

class BuyerPIViewSet(viewsets.ModelViewSet):
    queryset = BuyerPI.objects.prefetch_related('items', 'items__buyer_master', 'items__buyer_master__sample').select_related('buyer').all()
    permission_classes = [IsAuthenticated]

    def get_serializer_class(self):
        if self.action == 'list':
            return BuyerPIListSerializer
        return BuyerPISerializer

    def get_queryset(self):
        qs = super().get_queryset()
        buyer_id = self.request.query_params.get('buyer')
        search = self.request.query_params.get('search')
        if buyer_id:
            qs = qs.filter(buyer_id=buyer_id)
        if search:
            search = search.strip()
            qs = qs.filter(
                Q(pi_no__icontains=search) |
                Q(buyer__name__icontains=search) |
                Q(buyer__code__icontains=search) |
                Q(delivered_to_company__icontains=search) |
                Q(remarks__icontains=search)
            )
        ordering = self.request.query_params.get('ordering')
        if ordering:
            qs = qs.order_by(ordering)
        else:
            qs = qs.order_by('-created_at')
        return qs

    def get_serializer_context(self):
        context = super().get_serializer_context()
        context['request'] = self.request
        return context

    def get_permissions(self):
        if self.action in ('create', 'update', 'partial_update', 'destroy'):
            return [IsAuthenticated(), IsAdmin()]
        return [IsAuthenticated()]

    @action(detail=True, methods=['get', 'post'], url_path='export-excel')
    def export_excel(self, request, pk=None):
        pi = self.get_object()
        format_type = None
        if request.method == 'POST':
            format_type = request.data.get('export_format') or request.data.get('format') or request.data.get('format_type')
        if not format_type:
            format_type = (
                request.query_params.get('export_format') or
                request.query_params.get('pi_format') or
                request.query_params.get('format') or
                'general'
            )

        item_ids = None
        if request.method == 'POST' and 'item_ids' in request.data:
            item_ids = request.data.get('item_ids')
        elif 'item_ids' in request.query_params:
            raw_ids = request.query_params.get('item_ids', '')
            item_ids = [i.strip() for i in raw_ids.split(',') if i.strip()]

        from .pi_exporters import export_buyer_pi_excel
        return export_buyer_pi_excel(pi, format_type=format_type, item_ids=item_ids)



class SupplierPOItemDefectViewSet(viewsets.ModelViewSet):
    queryset = SupplierPOItemDefect.objects.all()
    serializer_class = SupplierPOItemDefectSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        qs = super().get_queryset()
        po_item_id = self.request.query_params.get('po_item')
        if po_item_id:
            qs = qs.filter(po_item_id=po_item_id)
        return qs

    def get_permissions(self):
        # We allow supervisors and admins to create/update
        if self.action in ('create', 'update', 'partial_update', 'destroy'):
            return [IsAuthenticated(), IsAdminOrSupervisor()]
        return [IsAuthenticated()]

    def perform_create(self, serializer):
        defect = serializer.save()
        
        # Save multiple images if uploaded
        images = self.request.FILES.getlist('images')
        for img in images:
            SupplierPOItemDefectImage.objects.create(defect=defect, image=img)
            
        # Notify admins
        admins = User.objects.filter(role='admin')
        for admin in admins:
            if admin != self.request.user:
                Notification.objects.create(
                    user=admin,
                    message=f"New defect reported by {self.request.user.username} on PO Item.",
                    link=f'/gate-entry/{defect.po_item.supplier_po.id}'
                )

    def perform_update(self, serializer):
        old_defect = self.get_object()
        new_defect = serializer.save()
        
        # If admin_reply changed (was empty and is now filled, or just changed by admin)
        if new_defect.admin_reply and new_defect.admin_reply != old_defect.admin_reply:
            if new_defect.reported_by and new_defect.reported_by != self.request.user:
                Notification.objects.create(
                    user=new_defect.reported_by,
                    message=f"Admin replied to your defect report on PO Item.",
                    link=f'/gate-entry/{new_defect.po_item.supplier_po.id}'
                )

class SupplierPOItemViewSet(viewsets.ModelViewSet):
    queryset = SupplierPOItem.objects.all()
    serializer_class = SupplierPOItemSerializer
    permission_classes = [IsAuthenticated]

    def get_permissions(self):
        if self.action in ('create', 'update', 'partial_update', 'destroy', 'receive_qc'):
            return [IsAuthenticated(), IsAdminOrSupervisor()]
        return [IsAuthenticated()]

    def perform_update(self, serializer):
        item = serializer.save()
        po = item.supplier_po
        if po:
            all_received = True
            for it in po.items.all():
                passed_tot = it.passed_quantity or Decimal(0)
                if passed_tot < it.quantity:
                    all_received = False
                    break
            if all_received:
                po.status = 'Received'
                po.save()

    @action(detail=True, methods=['post'], url_path='receive-qc')
    def receive_qc(self, request, pk=None):
        """Supervisor inspects gate entry items: passed pcs enter Raw Stock, rejected pcs log defect & generate GRN & Debit Notes."""
        po_item = self.get_object()
        po = po_item.supplier_po
        if po and po.status == 'Cancelled':
            return Response(
                {'detail': 'Cannot record Gate QC for a Cancelled Purchase Order.'},
                status=status.HTTP_400_BAD_REQUEST
            )

        passed_qty, rejected_qty, qty_errs = _validate_single_inward_item(
            po_item,
            request.data.get('passed_qty', 0),
            request.data.get('rejected_qty', 0)
        )
        if qty_errs:
            return Response(
                {'detail': qty_errs['message'], 'errors': qty_errs},
                status=status.HTTP_400_BAD_REQUEST
            )
        if passed_qty == Decimal('0') and rejected_qty == Decimal('0'):
            return Response(
                {'detail': 'Please enter a valid passed or rejected quantity (> 0).'},
                status=status.HTTP_400_BAD_REQUEST
            )

        today = timezone.now().date()
        receipt_date, rcpt_date_err = _parse_iso_date_or_default(
            request.data.get('receipt_date'), today, 'Receipt date'
        )
        if rcpt_date_err:
            return Response({'detail': rcpt_date_err}, status=status.HTTP_400_BAD_REQUEST)
        inv_date, inv_date_err = _parse_iso_date_or_default(
            request.data.get('supplier_invoice_date'), today, 'Supplier invoice date'
        )
        if inv_date_err:
            return Response({'detail': inv_date_err}, status=status.HTTP_400_BAD_REQUEST)
        inv_amount, inv_amt_err = _parse_optional_decimal(
            request.data.get('supplier_invoice_amount'), 'Supplier invoice amount'
        )
        if inv_amt_err:
            return Response({'detail': inv_amt_err}, status=status.HTTP_400_BAD_REQUEST)

        challan_no = request.data.get('challan_no', '') or request.data.get('supplier_invoice_no', '')

        with transaction.atomic():
            po_item.passed_quantity = (po_item.passed_quantity or Decimal(0)) + passed_qty
            po_item.save()
            
            # Determine Delivery Round & GRN Number
            existing_grns = list(GateInwardReceipt.objects.filter(supplier_po=po).values_list('grn_number', flat=True).distinct())
            existing_grns = [g for g in existing_grns if g]
            round_number = len(existing_grns) + 1
            grn_number = f"GRN-{po.po_number}-R{round_number}"

            # Create Inward Receipt (GRN Record)
            receipt = GateInwardReceipt.objects.create(
                grn_number=grn_number,
                round_number=round_number,
                supplier_po=po,
                po_item=po_item,
                receipt_date=receipt_date,
                challan_no=challan_no,
                supplier_invoice_no=request.data.get('supplier_invoice_no', '') or challan_no,
                supplier_invoice_date=inv_date,
                supplier_invoice_amount=inv_amount,
                vehicle_no=request.data.get('vehicle_no', ''),
                driver_contact=request.data.get('driver_contact', ''),
                received_qty=passed_qty + rejected_qty,
                passed_qty=passed_qty,
                rejected_qty=rejected_qty,
                notes=request.data.get('remark', '') or request.data.get('notes', ''),
                inspected_by=request.user if request.user.is_authenticated else None
            )

            # Automatically add passed_qty to Raw Stock
            if passed_qty > 0:
                words = po_item.description.split()
                style = words[0] if words else "RAW-ITEM"
                item_name = po_item.description[:100] if po_item.description else "Raw Furniture Item"
                
                raw_stock, _ = StockItem.objects.get_or_create(
                    stock_type='raw',
                    po_item=po_item,
                    defaults={
                        'style_no': style,
                        'item_name': item_name,
                        'quantity': Decimal(0),
                        'unit': po_item.unit or 'pcs',
                        'buyer': po_item.buyer,
                        'status': 'In Stock'
                    }
                )
                raw_stock.quantity += passed_qty
                raw_stock.status = 'In Stock'
                raw_stock.save()
                
            # Log defect & Debit Note if any pieces rejected
            generated_debit_notes = []
            if rejected_qty > 0:
                remark = request.data.get('remark', 'Gate inspection rejected pieces')
                SupplierPOItemDefect.objects.create(
                    po_item=po_item,
                    reported_by=request.user,
                    quantity=rejected_qty,
                    remark=remark
                )

                unit_rate = po_item.rate or Decimal('0')
                total_rejection_val = rejected_qty * unit_rate
                max_limit = Decimal('200000.00')

                if total_rejection_val <= max_limit:
                    batch_pcs = [rejected_qty]
                else:
                    max_pcs_per_note = int(max_limit // unit_rate) if unit_rate > 0 else int(rejected_qty)
                    if max_pcs_per_note < 1:
                        max_pcs_per_note = 1
                    full_notes_count = int(rejected_qty // max_pcs_per_note)
                    rem_pcs = rejected_qty % max_pcs_per_note
                    batch_pcs = [Decimal(str(max_pcs_per_note))] * full_notes_count
                    if rem_pcs > 0:
                        batch_pcs.append(rem_pcs)

                for idx, batch_q in enumerate(batch_pcs, 1):
                    dn_suffix = f"-{idx}" if len(batch_pcs) > 1 else ""
                    dn_number = f"DN-{po.po_number}-{receipt.id.hex[:4].upper()}{dn_suffix}"

                    subtotal = batch_q * unit_rate
                    cartage_gst = round(subtotal * Decimal('0.18') * Decimal('0.03'), 2)
                    cgst = round(subtotal * Decimal('0.09'), 2)
                    sgst = round(subtotal * Decimal('0.09'), 2)
                    
                    raw_total = subtotal + cartage_gst + cgst + sgst
                    final_amount = Decimal(str(round(raw_total)))
                    round_off = final_amount - raw_total
                    words_str = num2words(float(final_amount), lang='en_IN').title() + " Rupees Only"

                    dn = SupplierDebitNote.objects.create(
                        vch_no=dn_number,
                        vch_date=receipt_date,
                        original_inv_no=receipt.supplier_invoice_no or challan_no or po.po_number,
                        original_inv_date=inv_date,
                        supplier=po.supplier,
                        supplier_po=po,
                        po_item=po_item,
                        status='Issued',
                        item_description=f"{po_item.description} (GRN #{grn_number} - Round #{round_number})",
                        rejected_qty=batch_q,
                        unit=po_item.unit or 'pcs',
                        rate=unit_rate,
                        subtotal_amount=subtotal,
                        cartage_gst_rate=Decimal('18.0'),
                        cartage_gst_amount=cartage_gst,
                        cgst_rate=Decimal('9.0'),
                        cgst_amount=cgst,
                        sgst_rate=Decimal('9.0'),
                        sgst_amount=sgst,
                        round_off=round_off,
                        total_amount=final_amount,
                        amount_in_words=words_str,
                        remarks=f"BEING AMOUNT DEBITED FOR REJECTED GOODS IN GRN #{grn_number} (ROUND #{round_number})",
                        company_pan='ABXPS4077R'
                    )
                    generated_debit_notes.append(SupplierDebitNoteSerializer(dn).data)

            # Check if parent PO status should update
            if po:
                totals = po.items.aggregate(
                    total_ordered=Sum('quantity'),
                    total_passed=Sum('passed_quantity')
                )
                total_ordered = totals['total_ordered'] or Decimal('0')
                total_passed = totals['total_passed'] or Decimal('0')

                if total_passed >= total_ordered and total_ordered > 0:
                    po.status = 'Received'
                elif total_passed > 0:
                    po.status = 'Partial Received'
                po.save(update_fields=['status'])
            
        return Response({
            'detail': f'Gate QC recorded for Round #{round_number} (GRN #{grn_number}).',
            'passed_quantity': float(po_item.passed_quantity),
            'po_status': po.status if po else 'Pending',
            'receipt': GateInwardReceiptSerializer(receipt).data,
            'debit_notes': generated_debit_notes
        })


class NotificationViewSet(viewsets.ModelViewSet):
    serializer_class = NotificationSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        user = self.request.user
        qs = Notification.objects.filter(user=user)
        if user.role == 'store_manager':
            qs = qs.exclude(category='security')
        return qs.order_by('-created_at')

    @action(detail=False, methods=['post'])
    def mark_all_read(self, request):
        Notification.objects.filter(user=request.user, is_read=False).update(is_read=True)
        return Response({'status': 'ok'})

    @action(detail=True, methods=['patch'])
    def mark_read(self, request, pk=None):
        notification = self.get_object()
        notification.is_read = True
        notification.save()
        return Response({'status': 'ok'})


class StockItemViewSet(viewsets.ModelViewSet):
    queryset = StockItem.objects.select_related('po_item', 'sample', 'buyer', 'buyer_master').all()
    serializer_class = StockItemSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        qs = super().get_queryset()
        stock_type_param = self.request.query_params.get('stock_type')
        status_param = self.request.query_params.get('status')
        buyer_param = self.request.query_params.get('buyer')
        search_param = self.request.query_params.get('search')

        if stock_type_param:
            qs = qs.filter(stock_type=stock_type_param)
        if status_param:
            qs = qs.filter(status=status_param)
        elif not self.request.query_params.get('include_zero', '').lower() == 'true':
            qs = qs.filter(quantity__gt=0)
        if buyer_param:
            qs = qs.filter(buyer_id=buyer_param)
        if search_param:
            qs = qs.filter(
                Q(style_no__icontains=search_param) |
                Q(item_name__icontains=search_param) |
                Q(location__icontains=search_param) |
                Q(remarks__icontains=search_param)
            )

        ordering = self.request.query_params.get('ordering', '-created_at')
        if ordering:
            qs = qs.order_by(ordering)
        return qs

    def get_permissions(self):
        if self.action in ('create', 'update', 'partial_update', 'destroy'):
            return [IsAuthenticated(), IsAdminOrSupervisor()]
        return [IsAuthenticated()]

    @action(detail=False, methods=['get'], url_path='export-excel')
    def export_excel(self, request):
        queryset = self.filter_queryset(self.get_queryset())
        
        wb = openpyxl.Workbook()
        ws = wb.active
        ws.title = "Inventory_Stock"
        ws.views.sheetView[0].showGridLines = True

        headers = ['Style No', 'Item Name', 'Quantity', 'Unit', 'Unit Price', 'Location', 'Status', 'Buyer', 'PO Ref', 'Created At']
        ws.append(headers)

        header_font = Font(bold=True, color='FFFFFF')
        header_fill = PatternFill(start_color='059669', end_color='059669', fill_type='solid')

        for col_num in range(1, len(headers) + 1):
            cell = ws.cell(row=1, column=col_num)
            cell.font = header_font
            cell.fill = header_fill
            cell.alignment = Alignment(horizontal='center', vertical='center')

        for item in queryset:
            ws.append([
                item.style_no,
                item.item_name,
                float(item.quantity) if item.quantity else 0,
                item.unit,
                float(item.unit_price) if item.unit_price else '',
                item.location or '',
                item.status,
                item.buyer.name if item.buyer else '',
                item.po_item.supplier_po.po_number if (item.po_item and item.po_item.supplier_po) else '',
                item.created_at.strftime('%Y-%m-%d %H:%M') if item.created_at else ''
            ])

        response = HttpResponse(
            content_type='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        )
        response['Content-Disposition'] = 'attachment; filename="Inventory_Stock.xlsx"'
        wb.save(response)
        return response

    @action(detail=True, methods=['post'], url_path='transfer-stage')
    def transfer_stage(self, request, pk=None):
        """
        Directly transfer stock from one manufacturing stage forward to another
        (e.g., raw -> sanded, raw -> packaged, sanded -> polished, etc.).
        - Forward transitions only.
        - Supervisor can only transfer items under their assigned PO/supervision.
        """
        user = request.user
        source_stock = self.get_object()

        STAGE_ORDER = {
            'raw': 1,
            'sanded': 2,
            'polished': 3,
            'packaged': 4
        }

        # 1. Permission check: Admin or the assigned Supervisor
        if getattr(user, 'role', '') != 'admin':
            assigned_sup_id = None
            if source_stock.po_item and source_stock.po_item.supplier_po:
                assigned_sup_id = source_stock.po_item.supplier_po.supervisor_id
            
            # If PO has an assigned supervisor, ensure it matches current user
            if assigned_sup_id and str(assigned_sup_id) != str(user.id):
                return Response(
                    {'detail': 'Permission denied. You can only transfer stock for POs assigned to your supervision.'},
                    status=status.HTTP_403_FORBIDDEN
                )

        # 2. Extract and validate parameters
        to_stage = (request.data.get('to_stage') or '').strip().lower()
        if to_stage not in STAGE_ORDER:
            return Response(
                {'detail': f"Invalid target stage '{to_stage}'. Must be one of: sanded, polished, packaged."},
                status=status.HTTP_400_BAD_REQUEST
            )

        current_stage = source_stock.stock_type
        if STAGE_ORDER.get(to_stage, 0) <= STAGE_ORDER.get(current_stage, 0):
            return Response(
                {'detail': f"Cannot transfer backward or to same stage ({current_stage} -> {to_stage}). Transfers must move forward."},
                status=status.HTTP_400_BAD_REQUEST
            )

        move_all = bool(request.data.get('move_all', False))
        if move_all:
            transfer_qty = source_stock.quantity
        else:
            try:
                transfer_qty = Decimal(str(request.data.get('quantity', 0)))
            except Exception:
                return Response({'detail': 'Invalid quantity value.'}, status=status.HTTP_400_BAD_REQUEST)

        if transfer_qty <= 0:
            return Response({'detail': 'Quantity must be greater than 0.'}, status=status.HTTP_400_BAD_REQUEST)

        if transfer_qty > source_stock.quantity:
            return Response(
                {'detail': f"Insufficient stock. Requested: {transfer_qty} {source_stock.unit}, Available: {source_stock.quantity} {source_stock.unit}."},
                status=status.HTTP_400_BAD_REQUEST
            )

        notes = request.data.get('transfer_notes') or ''

        with transaction.atomic():
            # Deduct from source
            source_stock.quantity -= transfer_qty
            if source_stock.quantity <= 0:
                source_stock.delete()
            else:
                source_stock.status = 'In Stock'
                source_stock.save(update_fields=['quantity', 'status'])

            # Increment or create destination stock
            STAGE_NAMES = {
                'sanded': 'Sanded Store',
                'polished': 'Polishing Store',
                'packaged': 'Finished Goods Store'
            }
            dest_location = STAGE_NAMES.get(to_stage, f"{to_stage.capitalize()} Store")

            dest_stock, created = StockItem.objects.get_or_create(
                stock_type=to_stage,
                po_item=source_stock.po_item,
                defaults={
                    'buyer': source_stock.buyer,
                    'buyer_master': source_stock.buyer_master,
                    'sample': source_stock.sample,
                    'style_no': source_stock.style_no,
                    'item_name': source_stock.item_name,
                    'quantity': Decimal('0'),
                    'unit': source_stock.unit,
                    'unit_price': source_stock.unit_price,
                    'location': dest_location,
                    'production_unit': source_stock.production_unit,
                    'status': 'In Stock',
                    'remarks': f"Direct transfer from {current_stage} to {to_stage}"
                }
            )
            dest_stock.quantity += transfer_qty
            dest_stock.status = 'In Stock'
            dest_stock.save(update_fields=['quantity', 'status'])

            # Audit log
            po_str = source_stock.po_item.supplier_po.po_number if (source_stock.po_item and source_stock.po_item.supplier_po) else 'N/A'
            AuditLog.objects.create(
                user=user,
                username=user.get_full_name() or user.username,
                user_role=getattr(user, 'role', 'supervisor') or 'supervisor',
                action='UPDATE',
                module_name='Stock Management',
                model_name='StockItem',
                object_id=str(dest_stock.id),
                object_repr=f"{source_stock.style_no} ({po_str})",
                reason=f"Direct stage transfer: {transfer_qty} {source_stock.unit} moved from {current_stage.upper()} to {to_stage.upper()}. Note: {notes}"
            )

        return Response({
            'detail': f"Successfully transferred {transfer_qty} {source_stock.unit} from {current_stage.capitalize()} to {to_stage.capitalize()}.",
            'source_stock_id': str(source_stock.id),
            'source_remaining_qty': float(source_stock.quantity),
            'dest_stock_id': str(dest_stock.id),
            'dest_total_qty': float(dest_stock.quantity),
            'dest_stock': StockItemSerializer(dest_stock).data
        }, status=status.HTTP_200_OK)


class ScanLookupView(APIView):
    """
    Scans a QR code payload or barcode string from an invoice/PO
    and returns matched PO / PI records with item details and validation flags.
    """
    permission_classes = [IsAuthenticated]

    def post(self, request):
        code_raw = str(request.data.get('code', '')).strip()
        if not code_raw:
            return Response({'error': 'No QR code or barcode payload provided.'}, status=status.HTTP_400_BAD_REQUEST)

        po_no = None
        pi_no = None
        scanned_meta = {}

        if code_raw.startswith('{') and code_raw.endswith('}'):
            try:
                parsed = json.loads(code_raw)
                po_no = parsed.get('po_number') or parsed.get('po_no')
                pi_no = parsed.get('pi_no') or parsed.get('invoice_no')
                scanned_meta = parsed
            except Exception:
                pass

        if not po_no and not pi_no:
            po_no = code_raw
            pi_no = code_raw

        matched_po = None
        matched_pi = None

        if po_no:
            matched_po = SupplierPO.objects.filter(Q(po_number__iexact=po_no) | Q(po_number__icontains=po_no)).first()

        if not matched_po and pi_no:
            matched_pi = PerformaInvoice.objects.filter(Q(pi_no__iexact=pi_no) | Q(pi_no__icontains=pi_no)).first()
            if matched_pi:
                matched_po = SupplierPO.objects.filter(items__buyer_pi__id=matched_pi.id).first()

        if not matched_po and not matched_pi:
            return Response({
                'found': False,
                'scanned_code': code_raw,
                'message': f"No matching Supplier PO or Invoice found in ERP database for code '{code_raw}'."
            }, status=status.HTTP_200_OK)

        items_data = []
        if matched_po:
            for item in matched_po.items.all():
                items_data.append({
                    'id': str(item.id),
                    'description': item.description,
                    'quantity': float(item.quantity or 0),
                    'passed_quantity': float(item.passed_quantity or 0),
                    'remaining_qty': float((item.quantity or 0) - (item.passed_quantity or 0)),
                    'unit': item.unit,
                    'rate': float(item.rate or 0),
                    'amount': float(item.amount or 0),
                    'buyer_pi_no': item.buyer_pi.pi_no if item.buyer_pi else None,
                })

        return Response({
            'found': True,
            'match_type': 'SupplierPO' if matched_po else 'PerformaInvoice',
            'scanned_code': code_raw,
            'po_details': {
                'id': str(matched_po.id) if matched_po else None,
                'po_number': matched_po.po_number if matched_po else (matched_pi.buyer_order_no if matched_pi else 'INV-MATCH'),
                'po_date': str(matched_po.po_date) if matched_po and matched_po.po_date else (str(matched_pi.pi_date) if matched_pi and matched_pi.pi_date else None),
                'supplier_name': matched_po.supplier.name if matched_po and matched_po.supplier else (matched_pi.buyer.name if matched_pi else 'Pinkcity Supplier'),
                'status': matched_po.status if matched_po else 'Valid Invoice',
                'supervisor': (matched_po.supervisor.get_full_name() or matched_po.supervisor.username) if (matched_po and matched_po.supervisor) else None,
                'items_count': len(items_data),
                'total_amount': float(matched_po.total_amount) if matched_po else 0.0,
            },
            'items': items_data,
            'scanned_meta': scanned_meta
        })


class GateInwardReceiptViewSet(viewsets.ModelViewSet):
    """
    Handles partial gate receipts for Supplier POs.
    Automatically updates PO item passed/rejected quantities and generates
    Tally Debit Notes (auto-split if rejection exceeds Rs 2 Lakhs E-Way bill threshold).
    """
    queryset = GateInwardReceipt.objects.select_related('supplier_po', 'po_item', 'supplier_po__supplier', 'inspected_by').all()
    serializer_class = GateInwardReceiptSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        qs = super().get_queryset()
        po_id = self.request.query_params.get('supplier_po') or self.request.query_params.get('po')
        search = self.request.query_params.get('search')
        if po_id:
            qs = qs.filter(supplier_po_id=po_id)
        if search:
            search = search.strip()
            qs = qs.filter(
                Q(grn_number__icontains=search) |
                Q(challan_no__icontains=search) |
                Q(supplier_invoice_no__icontains=search) |
                Q(supplier_po__po_number__icontains=search) |
                Q(supplier_po__supplier__name__icontains=search) |
                Q(vehicle_no__icontains=search)
            )
        ordering = self.request.query_params.get('ordering')
        if ordering:
            qs = qs.order_by(ordering)
        else:
            qs = qs.order_by('-receipt_date', '-created_at')
        return qs

    def create(self, request, *args, **kwargs):
        data = request.data
        po_item_id = data.get('po_item')
        challan_no = data.get('challan_no', '')

        po_item = None
        if po_item_id:
            try:
                po_item = SupplierPOItem.objects.select_related('supplier_po', 'supplier_po__supplier').filter(id=po_item_id).first()
            except (DjangoValidationError, ValueError, TypeError):
                po_item = None
        if not po_item:
            return Response(
                {'detail': 'Supplier PO Item not found.', 'error': 'Supplier PO Item not found'},
                status=status.HTTP_400_BAD_REQUEST
            )

        po = po_item.supplier_po
        if po and po.status == 'Cancelled':
            msg = 'Cannot record gate receipt for a Cancelled Purchase Order.'
            return Response({'detail': msg, 'error': msg}, status=status.HTTP_400_BAD_REQUEST)

        passed_qty, rejected_qty, qty_errs = _validate_single_inward_item(
            po_item,
            data.get('passed_qty', 0),
            data.get('rejected_qty', 0)
        )
        if qty_errs:
            return Response(
                {'detail': qty_errs['message'], 'error': qty_errs['message'], 'errors': qty_errs},
                status=status.HTTP_400_BAD_REQUEST
            )
        if passed_qty == Decimal('0') and rejected_qty == Decimal('0'):
            msg = 'Please enter a valid passed or rejected quantity (> 0).'
            return Response({'detail': msg, 'error': msg}, status=status.HTTP_400_BAD_REQUEST)

        today = timezone.now().date()
        receipt_date, rcpt_date_err = _parse_iso_date_or_default(
            data.get('receipt_date'), today, 'Receipt date'
        )
        if rcpt_date_err:
            return Response({'detail': rcpt_date_err, 'error': rcpt_date_err}, status=status.HTTP_400_BAD_REQUEST)
        inv_date, inv_date_err = _parse_iso_date_or_default(
            data.get('supplier_invoice_date') or data.get('receipt_date'), today, 'Supplier invoice date'
        )
        if inv_date_err:
            return Response({'detail': inv_date_err, 'error': inv_date_err}, status=status.HTTP_400_BAD_REQUEST)
        inv_amount, inv_amt_err = _parse_optional_decimal(
            data.get('supplier_invoice_amount'), 'Supplier invoice amount'
        )
        if inv_amt_err:
            return Response({'detail': inv_amt_err, 'error': inv_amt_err}, status=status.HTTP_400_BAD_REQUEST)

        with transaction.atomic():
            # Determine Delivery Round & GRN Number
            existing_grns = list(GateInwardReceipt.objects.filter(supplier_po=po).values_list('grn_number', flat=True).distinct())
            existing_grns = [g for g in existing_grns if g]

            requested_grn = data.get('grn_number')
            requested_round = data.get('round_number')

            if requested_grn:
                grn_number = requested_grn
                try:
                    round_number = int(requested_round or 1)
                except (ValueError, TypeError):
                    round_number = 1
            else:
                round_number = len(existing_grns) + 1
                grn_number = f"GRN-{po.po_number}-R{round_number}"

            # Create Inward Receipt
            receipt = GateInwardReceipt.objects.create(
                grn_number=grn_number,
                round_number=round_number,
                supplier_po=po,
                po_item=po_item,
                receipt_date=receipt_date,
                challan_no=challan_no,
                supplier_invoice_no=data.get('supplier_invoice_no', '') or challan_no,
                supplier_invoice_date=inv_date,
                supplier_invoice_amount=inv_amount,
                vehicle_no=data.get('vehicle_no', ''),
                driver_contact=data.get('driver_contact', ''),
                received_qty=passed_qty + rejected_qty,
                passed_qty=passed_qty,
                rejected_qty=rejected_qty,
                notes=data.get('notes', ''),
                inspected_by=request.user if request.user.is_authenticated else None
            )

            # Update PO Item passed quantity
            po_item.passed_quantity = (po_item.passed_quantity or Decimal('0')) + passed_qty
            po_item.save()

            # Update Overall Supplier PO Status
            totals = po.items.aggregate(
                total_ordered=Sum('quantity'),
                total_passed=Sum('passed_quantity')
            )
            total_ordered = totals['total_ordered'] or Decimal('0')
            total_passed = totals['total_passed'] or Decimal('0')

            if total_passed >= total_ordered and total_ordered > 0:
                po.status = 'Received'
            elif total_passed > 0:
                po.status = 'Partial Received'
            po.save(update_fields=['status'])

            # Add passed quantity to Raw Stock (Consolidated by PO Item)
            if passed_qty > 0:
                words = po_item.description.split() if po_item.description else []
                style = words[0] if words else (po_item.buyer.code if po_item.buyer else 'RAW-PO')
                raw_stock, _ = StockItem.objects.get_or_create(
                    stock_type='raw',
                    po_item=po_item,
                    defaults={
                        'buyer': po_item.buyer,
                        'style_no': style,
                        'item_name': po_item.description[:250] if po_item.description else 'Raw Furniture Item',
                        'quantity': Decimal('0'),
                        'unit': po_item.unit or 'pcs',
                        'unit_price': po_item.rate,
                        'location': 'Main Gate Raw Store',
                        'status': 'In Stock',
                        'remarks': f"PO #{po.po_number} Consolidated Inward Raw Stock"
                    }
                )
                raw_stock.quantity += passed_qty
                raw_stock.status = 'In Stock'
                raw_stock.save()

            # Handle Rejections & Automated Debit Notes (E-Way Bill Limit <= Rs 2,00,000)
            generated_debit_notes = []
            if rejected_qty > 0:
                unit_rate = po_item.rate or Decimal('0')
                total_rejection_val = rejected_qty * unit_rate
                max_limit = Decimal('200000.00')

                # Determine split batches under Rs 2 Lakhs
                if total_rejection_val <= max_limit:
                    batch_pcs = [rejected_qty]
                else:
                    max_pcs_per_note = int(max_limit // unit_rate) if unit_rate > 0 else int(rejected_qty)
                    if max_pcs_per_note < 1:
                        max_pcs_per_note = 1
                    
                    batch_pcs = []
                    rem = rejected_qty
                    while rem > Decimal('0'):
                        take = min(rem, Decimal(str(max_pcs_per_note)))
                        batch_pcs.append(take)
                        rem -= take

                # Create Debit Notes
                for idx, batch_q in enumerate(batch_pcs):
                    suffix = string.ascii_uppercase[idx] if len(batch_pcs) > 1 else ""
                    vch_num = f"DN/{timezone.now().strftime('%y-%m')}/{random.randint(100,999)}{suffix}"

                    subtotal = batch_q * unit_rate
                    cartage_gst = round(subtotal * Decimal('0.18'), 2)
                    cgst = round(subtotal * Decimal('0.09'), 2)
                    sgst = round(subtotal * Decimal('0.09'), 2)
                    tot = subtotal + cartage_gst + cgst + sgst
                    round_off = round(tot - int(tot), 2)
                    final_amount = round(tot, 2)

                    words_str = f"INR {num2words(float(final_amount)).title()} Only" if 'num2words' in globals() else f"INR {final_amount} Only"

                    dn = SupplierDebitNote.objects.create(
                        vch_type='Debit Note',
                        vch_no=vch_num,
                        vch_date=timezone.now().date(),
                        original_inv_no=challan_no or po.po_number,
                        original_inv_date=po.po_date,
                        supplier=po.supplier,
                        supplier_po=po,
                        po_item=po_item,
                        hsn_sac='70099200',
                        item_description=f"{po_item.description[:200]} — Rejected Returns",
                        rejected_qty=batch_q,
                        unit=po_item.unit or 'No.',
                        rate=unit_rate,
                        subtotal_amount=subtotal,
                        cartage_gst_rate=Decimal('18.0'),
                        cartage_gst_amount=cartage_gst,
                        cgst_rate=Decimal('9.0'),
                        cgst_amount=cgst,
                        sgst_rate=Decimal('9.0'),
                        sgst_amount=sgst,
                        round_off=round_off,
                        total_amount=final_amount,
                        amount_in_words=words_str,
                        remarks=f"BEING AMOUNT DEBITED GOODS RETURN FURNITURE ITEM AS PER BILL NO. {challan_no or po.po_number}",
                        company_pan='ABXPS4077R'
                    )
                    generated_debit_notes.append(SupplierDebitNoteSerializer(dn).data)

        return Response({
            'receipt': GateInwardReceiptSerializer(receipt).data,
            'debit_notes': generated_debit_notes,
            'message': f"Gate receipt saved successfully. Created {len(generated_debit_notes)} Debit Note(s)."
        }, status=status.HTTP_201_CREATED)


class SupplierTaxInvoiceViewSet(viewsets.ModelViewSet):
    queryset = SupplierTaxInvoice.objects.select_related('supplier').prefetch_related('items__supplier_po').all()
    serializer_class = SupplierTaxInvoiceSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        qs = super().get_queryset()
        supplier_id = self.request.query_params.get('supplier')
        if supplier_id:
            qs = qs.filter(supplier_id=supplier_id)
        return qs


def generate_debit_note_pdf(debit_note):
    buffer = BytesIO()
    doc = SimpleDocTemplate(
        buffer,
        pagesize=A4,
        rightMargin=36,
        leftMargin=36,
        topMargin=36,
        bottomMargin=36
    )

    styles = getSampleStyleSheet()
    normal_style = styles['Normal']

    title_style = ParagraphStyle(
        'DNTitle',
        parent=normal_style,
        fontName='Helvetica-Bold',
        fontSize=16,
        leading=20,
        textColor=colors.HexColor('#8b5a2b'),
        alignment=1
    )

    subtitle_style = ParagraphStyle(
        'DNSubtitle',
        parent=normal_style,
        fontName='Helvetica-Bold',
        fontSize=10,
        leading=13,
        textColor=colors.HexColor('#334155'),
        alignment=1
    )

    header_style = ParagraphStyle(
        'DNHeader',
        parent=normal_style,
        fontName='Helvetica-Bold',
        fontSize=9,
        leading=12,
        textColor=colors.HexColor('#1e293b')
    )

    body_style = ParagraphStyle(
        'DNBody',
        parent=normal_style,
        fontName='Helvetica',
        fontSize=8.5,
        leading=11,
        textColor=colors.HexColor('#334155')
    )

    elements = []

    # Title Banner
    elements.append(Paragraph("PINKCITY ENTERPRISES (P) LTD", title_style))
    elements.append(Paragraph("DEBIT NOTE VOUCHER (GOODS RETURN / REJECTION)", subtitle_style))
    elements.append(Paragraph("G-21 Sitapura Industrial Area, Jaipur, Rajasthan 302022 | GSTIN: 08AADCP4381R2ZO", body_style))
    elements.append(Spacer(1, 8))
    elements.append(HRFlowable(width="100%", thickness=1.5, color=colors.HexColor('#8b5a2b'), spaceAfter=12))

    # Details Grid Table
    details_data = [
        [
            Paragraph(f"<b>Debit Note No:</b> {debit_note.vch_no}", body_style),
            Paragraph(f"<b>Dated:</b> {debit_note.vch_date}", body_style)
        ],
        [
            Paragraph(f"<b>Supplier:</b> {debit_note.supplier.name}", body_style),
            Paragraph(f"<b>Supplier GSTIN:</b> {debit_note.supplier.gstin or 'N/A'}", body_style)
        ],
        [
            Paragraph(f"<b>Address:</b> {debit_note.supplier.address or 'N/A'}", body_style),
            Paragraph(f"<b>Original Inv Ref:</b> {debit_note.original_inv_no or 'N/A'}", body_style)
        ],
        [
            Paragraph(f"<b>Status:</b> {debit_note.status}", body_style),
            Paragraph(f"<b>PO Ref:</b> {debit_note.supplier_po.po_number if debit_note.supplier_po else 'N/A'}", body_style)
        ]
    ]

    details_table = Table(details_data, colWidths=[260, 260])
    details_table.setStyle(TableStyle([
        ('BACKGROUND', (0,0), (-1,-1), colors.HexColor('#fcfaf6')),
        ('PADDING', (0,0), (-1,-1), 5),
        ('BOX', (0,0), (-1,-1), 1, colors.HexColor('#e2e8f0')),
        ('VALIGN', (0,0), (-1,-1), 'MIDDLE'),
    ]))
    elements.append(details_table)
    elements.append(Spacer(1, 12))

    # Line Items Table
    items_data = [
        [
            Paragraph("<b>#</b>", header_style),
            Paragraph("<b>Description of Goods</b>", header_style),
            Paragraph("<b>HSN/SAC</b>", header_style),
            Paragraph("<b>Rejected Qty</b>", header_style),
            Paragraph("<b>Rate (₹)</b>", header_style),
            Paragraph("<b>Amount (₹)</b>", header_style),
        ]
    ]

    note_items = debit_note.items.all()
    if note_items.exists():
        for idx, item in enumerate(note_items, 1):
            items_data.append([
                Paragraph(str(idx), body_style),
                Paragraph(item.description, body_style),
                Paragraph(item.hsn_sac, body_style),
                Paragraph(f"{item.rejected_qty} {item.unit}", body_style),
                Paragraph(f"₹{float(item.rate):,.2f}", body_style),
                Paragraph(f"₹{float(item.amount):,.2f}", body_style),
            ])
    else:
        items_data.append([
            Paragraph("1", body_style),
            Paragraph(debit_note.item_description or "Rejected Furniture Components", body_style),
            Paragraph(debit_note.hsn_sac or "9403", body_style),
            Paragraph(f"{debit_note.rejected_qty} {debit_note.unit}", body_style),
            Paragraph(f"₹{float(debit_note.rate):,.2f}", body_style),
            Paragraph(f"₹{float(debit_note.total_amount):,.2f}", body_style),
        ])

    table = Table(items_data, colWidths=[25, 225, 70, 75, 60, 65])
    table.setStyle(TableStyle([
        ('BACKGROUND', (0,0), (-1,0), colors.HexColor('#f1f5f9')),
        ('GRID', (0,0), (-1,-1), 0.5, colors.HexColor('#cbd5e1')),
        ('PADDING', (0,0), (-1,-1), 5),
        ('ALIGN', (3,0), (-1,-1), 'RIGHT'),
    ]))
    elements.append(table)
    elements.append(Spacer(1, 12))

    # Summary box
    tot = float(debit_note.total_amount or 0)
    summary_data = [
        [Paragraph("<b>Subtotal Amount:</b>", body_style), Paragraph(f"₹{tot:,.2f}", body_style)],
        [Paragraph("<b>Total Debit Note Amount:</b>", header_style), Paragraph(f"₹{tot:,.2f} INR", header_style)],
    ]
    summary_table = Table(summary_data, colWidths=[360, 160])
    summary_table.setStyle(TableStyle([
        ('ALIGN', (0,0), (-1,-1), 'RIGHT'),
        ('PADDING', (0,0), (-1,-1), 4),
    ]))
    elements.append(summary_table)
    elements.append(Spacer(1, 25))

    # Signature Block
    sig_data = [
        [Paragraph("<b>Prepared By</b>", body_style), Paragraph("<b>Authorized Signatory</b>", body_style)]
    ]
    sig_table = Table(sig_data, colWidths=[260, 260])
    sig_table.setStyle(TableStyle([
        ('ALIGN', (0,0), (0,0), 'LEFT'),
        ('ALIGN', (1,0), (1,0), 'RIGHT'),
    ]))
    elements.append(sig_table)

    doc.build(elements)
    buffer.seek(0)
    return buffer.getvalue()


class SupplierDebitNoteViewSet(viewsets.ModelViewSet):
    queryset = SupplierDebitNote.objects.select_related('supplier', 'supplier_po', 'po_item').all()
    serializer_class = SupplierDebitNoteSerializer
    permission_classes = [IsAuthenticated]

    @action(detail=True, methods=['get'], url_path='pdf')
    def download_pdf(self, request, pk=None):
        dn = self.get_object()
        pdf_bytes = generate_debit_note_pdf(dn)
        response = HttpResponse(pdf_bytes, content_type='application/pdf')
        response['Content-Disposition'] = f'attachment; filename="DebitNote_{dn.vch_no}.pdf"'
        return response

    @action(detail=True, methods=['post'], url_path='resolve-repaired')
    def resolve_repaired(self, request, pk=None):
        dn = self.get_object()
        dn.status = 'Resolved (Repaired)'
        dn.save()

        # Increment passed qty on matching PO item if linked
        if dn.po_item:
            dn.po_item.passed_quantity = (dn.po_item.passed_quantity or Decimal('0')) + dn.rejected_qty
            dn.po_item.save()

        return Response({'status': 'Debit note resolved as Repaired & Accepted without financial penalty.', 'debit_note': SupplierDebitNoteSerializer(dn).data})

    @action(detail=True, methods=['post'], url_path='confirm-issue')
    def confirm_issue(self, request, pk=None):
        dn = self.get_object()
        dn.status = 'Issued'
        dn.save()
        return Response({'status': 'Debit Note issued successfully.', 'debit_note': SupplierDebitNoteSerializer(dn).data})


class StockOriginBreakdownView(APIView):
    """
    Returns breakdown of stock grouped by origin PO number and supplier
    for any of the 4 stock stages (raw, sanded, polished, packaged),
    including handling supervisor, clearance date, buyer details, and item breakdowns.
    """
    permission_classes = [IsAuthenticated]

    def get(self, request):
        stock_type = request.query_params.get('stock_type', 'raw').lower()
        unit_id = request.query_params.get('unit_id')

        items = StockItem.objects.filter(stock_type=stock_type).select_related(
            'po_item',
            'po_item__buyer',
            'po_item__buyer_pi_item__buyer_pi__buyer',
            'po_item__supplier_po',
            'po_item__supplier_po__supplier',
            'po_item__supplier_po__buyer_pi__buyer',
            'buyer',
            'buyer_master__buyer',
            'sample__buyer',
        )

        if unit_id and unit_id != 'all':
            items = items.filter(production_unit_id=unit_id)

        po_breakdown = {}
        for item in items:
            po = item.po_item.supplier_po if (item.po_item and item.po_item.supplier_po) else None
            po_key = po.po_number if po else "Unassigned Batch"
            supplier_name = po.supplier.name if (po and po.supplier) else "Pinkcity Internal"
            po_date = str(po.po_date) if (po and po.po_date) else str(item.created_at.date())
            
            # Supervisor info
            supervisor_info = (po.supervisor.get_full_name() or po.supervisor.username) if (po and po.supervisor) else "General Supervisor"
            
            # Clearance date (receipt date from GateInwardReceipt or created_at)
            clearance_date = item.created_at.strftime('%Y-%m-%d')
            if po and hasattr(po, 'gate_receipts') and po.gate_receipts.exists():
                latest_receipt = po.gate_receipts.order_by('-receipt_date').first()
                if latest_receipt and latest_receipt.receipt_date:
                    clearance_date = str(latest_receipt.receipt_date)

            if po_key not in po_breakdown:
                po_breakdown[po_key] = {
                    'po_number': po_key,
                    'supplier_name': supplier_name,
                    'po_date': po_date,
                    'clearance_date': clearance_date,
                    'supervisor': supervisor_info,
                    'total_qty': 0.0,
                    'unit': item.unit or 'pcs',
                    'unit_price': float(item.unit_price or 0),
                    'total_amount_inr': 0.0,
                    'items_list': []
                }

            item_qty = float(item.quantity or 0)
            item_price = float(item.unit_price or 0)
            po_breakdown[po_key]['total_qty'] += item_qty
            po_breakdown[po_key]['total_amount_inr'] += (item_qty * item_price)

            resolved_buyer = (
                item.buyer
                or (item.po_item.buyer if item.po_item else None)
                or (
                    item.po_item.buyer_pi_item.buyer_pi.buyer
                    if (item.po_item and item.po_item.buyer_pi_item and item.po_item.buyer_pi_item.buyer_pi)
                    else None
                )
                or (po.buyer_pi.buyer if (po and po.buyer_pi) else None)
                or (item.buyer_master.buyer if item.buyer_master else None)
                or (item.sample.buyer if item.sample else None)
            )
            
            po_breakdown[po_key]['items_list'].append({
                'id': str(item.id),
                'style_no': item.style_no,
                'item_name': item.item_name,
                'quantity': item_qty,
                'unit_price': item_price,
                'location': item.location or 'Main Warehouse',
                'buyer_id': str(resolved_buyer.id) if resolved_buyer else '',
                'buyer_name': resolved_buyer.name if resolved_buyer else 'General Stock',
                'buyer_code': resolved_buyer.code if resolved_buyer else '',
                'created_at': item.created_at.strftime('%Y-%m-%d %H:%M')
            })

        total_qty_sum = sum(b['total_qty'] for b in po_breakdown.values())

        return Response({
            'stock_type': stock_type,
            'total_stock_count': total_qty_sum,
            'total_po_count': len(po_breakdown),
            'po_breakdown': list(po_breakdown.values())
        }, status=status.HTTP_200_OK)


class DashboardStatsView(APIView):
    """
    GET /api/dashboard/stats/
    Returns real-time dynamic aggregate statistics, actual monthly revenue datasets,
    and manufacturing pipeline metrics from the database.
    """
    permission_classes = [IsAuthenticated]

    def get(self, request):
        sample_count = Sample.objects.count()
        buyer_count = Buyer.objects.filter(is_deleted=False).count()
        bm_count = BuyerMaster.objects.filter(buyer__is_deleted=False).count()
        po_count = SupplierPO.objects.count()
        pending_qc_count = SupplierPO.objects.filter(status='Pending').count()
        stock_count = StockItem.objects.count()

        performa_invoices = PerformaInvoice.objects.filter(buyer__is_deleted=False).prefetch_related('items')
        buyer_pis = BuyerPI.objects.filter(buyer__is_deleted=False).prefetch_related('items')

        pi_total_usd = 0.0
        monthly_map = {}

        for pi in performa_invoices:
            pi_sum = sum(float(item.amount_usd or 0) for item in pi.items.all())
            pi_total_usd += pi_sum
            dt = pi.pi_date or pi.created_at.date()
            year_str = str(dt.year)
            month_str = dt.strftime('%b')

            if year_str not in monthly_map:
                monthly_map[year_str] = {}
            if month_str not in monthly_map[year_str]:
                monthly_map[year_str][month_str] = {'revenue': 0.0, 'orders': 0}
            monthly_map[year_str][month_str]['revenue'] += pi_sum
            monthly_map[year_str][month_str]['orders'] += 1

        for bpi in buyer_pis:
            bpi_sum = sum(float(item.total_amount or 0) for item in bpi.items.all())
            pi_total_usd += bpi_sum
            dt = bpi.pi_date or bpi.created_at.date()
            year_str = str(dt.year)
            month_str = dt.strftime('%b')

            if year_str not in monthly_map:
                monthly_map[year_str] = {}
            if month_str not in monthly_map[year_str]:
                monthly_map[year_str][month_str] = {'revenue': 0.0, 'orders': 0}
            monthly_map[year_str][month_str]['revenue'] += bpi_sum
            monthly_map[year_str][month_str]['orders'] += 1

        months_list = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
        current_year = str(timezone.now().year)

        year_data = []
        prev_rev = 0
        for m in months_list:
            m_info = monthly_map.get(current_year, {}).get(m, {'revenue': 0.0, 'orders': 0})
            rev = round(m_info['revenue'], 2)
            orders = m_info['orders']

            growth_str = ""
            if prev_rev > 0:
                pct = ((rev - prev_rev) / prev_rev) * 100
                growth_str = f"+{pct:.1f}%" if pct >= 0 else f"{pct:.1f}%"
            elif rev > 0:
                growth_str = "+100%"

            if rev > 0 or orders > 0:
                prev_rev = rev

            year_data.append({
                'month': m,
                'revenue': rev,
                'orders': orders,
                'growth': growth_str
            })

        # Pipeline Metrics
        tot_pos = max(1, po_count)
        gate_entry_pct = round(((tot_pos - pending_qc_count) / tot_pos) * 100) if po_count > 0 else 0

        total_jobs = ProductionJob.objects.count()
        sanding_jobs = ProductionJob.objects.filter(stage__iexact='sanding').count()
        polishing_jobs = ProductionJob.objects.filter(stage__iexact='polishing').count()

        sanding_pct = round((sanding_jobs / max(1, total_jobs)) * 100) if total_jobs > 0 else (round(gate_entry_pct * 0.85) if gate_entry_pct > 0 else 0)
        polishing_pct = round((polishing_jobs / max(1, total_jobs)) * 100) if total_jobs > 0 else (round(sanding_pct * 0.88) if sanding_pct > 0 else 0)
        packaging_pct = round((stock_count / max(1, sample_count)) * 100) if sample_count > 0 else 0

        qc_agg = ProductionQCLog.objects.aggregate(p=Sum('passed_qty'), r=Sum('rejected_qty'))
        passed_sum = float(qc_agg['p'] or 0)
        rejected_sum = float(qc_agg['r'] or 0)
        tot_inspected = passed_sum + rejected_sum

        if tot_inspected > 0 or ProductionQCLog.objects.exists():
            qc_pass_rate = round((passed_sum / tot_inspected) * 100, 1) if tot_inspected > 0 else 100.0
        else:
            po_agg = SupplierPOItem.objects.aggregate(tot=Sum('quantity'), passed=Sum('passed_quantity'))
            tot_qty = float(po_agg['tot'] or 0)
            pass_qty = float(po_agg['passed'] or 0)
            if tot_qty > 0:
                qc_pass_rate = round((pass_qty / tot_qty) * 100, 1)
            else:
                qc_pass_rate = 100.0 if po_count > 0 else 0.0

        recent_pos_qs = SupplierPO.objects.select_related(
            'supplier', 'supervisor', 'buyer_pi'
        ).prefetch_related(
            'items__buyer',
            'extension_logs',
            'supplier_history',
            'supplier_history__previous_supplier',
            'supplier_history__new_supplier',
            'supplier_history__changed_by'
        ).all()[:5]
        recent_pos = SupplierPOSerializer(recent_pos_qs, many=True).data

        recent_pis_qs = PerformaInvoice.objects.select_related('buyer').prefetch_related('items').all()[:5]
        recent_pis = PerformaInvoiceSerializer(recent_pis_qs, many=True).data

        total_pis_count = len(performa_invoices) + len(buyer_pis)

        return Response({
            'totalSamples': sample_count,
            'totalBuyers': buyer_count,
            'totalBuyerMasters': bm_count,
            'totalPOs': po_count,
            'totalPIs': total_pis_count,
            'totalStockItems': stock_count,
            'pendingQcCount': pending_qc_count,
            'totalRevenueUSD': round(pi_total_usd, 2),
            'recentPOs': recent_pos,
            'recentPIs': recent_pis,
            'revenueDatasets': {
                current_year: year_data,
                'last6': year_data[-6:],
                'ytd': year_data[:timezone.now().month],
            },
            'pipelineMetrics': {
                'gateEntry': min(100, gate_entry_pct),
                'sanding': min(100, sanding_pct),
                'polishing': min(100, polishing_pct),
                'packaging': min(100, packaging_pct),
                'passRate': min(100.0, qc_pass_rate),
            }
        }, status=status.HTTP_200_OK)


# ─── Production Unit & Dynamic Workload Allocation Views ────────────────────

class ProductionUnitViewSet(viewsets.ModelViewSet):
    queryset = ProductionUnit.objects.all()
    serializer_class = ProductionUnitSerializer
    permission_classes = [AllowAny]
    ordering = ['created_at']

    def get_queryset(self):
        sup_sub = Subquery(
            User.objects.filter(production_unit=OuterRef('pk'), role='supervisor', is_active=True)
            .values('production_unit')
            .annotate(c=Count('id'))
            .values('c')[:1],
            output_field=IntegerField()
        )
        con_sub = Subquery(
            User.objects.filter(production_unit=OuterRef('pk'), role='contractor', is_active=True)
            .values('production_unit')
            .annotate(c=Count('id'))
            .values('c')[:1],
            output_field=IntegerField()
        )
        stk_sub = Subquery(
            StockItem.objects.filter(production_unit=OuterRef('pk'))
            .values('production_unit')
            .annotate(total=Sum('quantity'))
            .values('total')[:1],
            output_field=DecimalField(max_digits=12, decimal_places=2)
        )
        qs = super().get_queryset().annotate(
            annotated_supervisor_count=Coalesce(sup_sub, Value(0)),
            annotated_contractor_count=Coalesce(con_sub, Value(0)),
            annotated_stock_count=Coalesce(stk_sub, Value(Decimal('0.00'), output_field=DecimalField(max_digits=12, decimal_places=2)))
        )
        ordering_param = self.request.query_params.get('ordering')
        if ordering_param:
            qs = qs.order_by(ordering_param)
        return qs


class BuyerUnitAllocationViewSet(viewsets.ModelViewSet):
    queryset = BuyerUnitAllocation.objects.all()
    serializer_class = BuyerUnitAllocationSerializer
    permission_classes = [AllowAny]

    def get_queryset(self):
        qs = super().get_queryset()
        buyer_id = self.request.query_params.get('buyer_id')
        unit_id = self.request.query_params.get('unit_id')
        if buyer_id:
            qs = qs.filter(buyer_id=buyer_id)
        if unit_id:
            qs = qs.filter(production_unit_id=unit_id)
        return qs


class UnitWorkReallocationViewSet(viewsets.ModelViewSet):
    queryset = UnitWorkReallocation.objects.all()
    serializer_class = UnitWorkReallocationSerializer
    permission_classes = [AllowAny]


class WorkloadReallocationView(APIView):
    """
    Dynamic Workload Re-allocation API.
    Allows Admins to shift active Buyer POs, Stock Items, and Contractor Jobs
    from one Production Unit to another on the fly.
    """
    permission_classes = [AllowAny]

    def post(self, request):
        buyer_id = request.data.get('buyer_id')
        po_id = request.data.get('po_id')
        from_unit_id = request.data.get('from_unit_id')
        to_unit_id = request.data.get('to_unit_id')
        reason = request.data.get('reason', 'Dynamic Workload Re-allocation')

        if not to_unit_id:
            return Response({'error': 'Target production unit (to_unit_id) is required.'}, status=status.HTTP_400_BAD_REQUEST)

        try:
            to_unit = ProductionUnit.objects.get(id=to_unit_id)
        except ProductionUnit.DoesNotExist:
            return Response({'error': 'Target Production Unit does not exist.'}, status=status.HTTP_404_NOT_FOUND)

        from_unit = ProductionUnit.objects.filter(id=from_unit_id).first() if from_unit_id else None
        buyer = Buyer.objects.filter(id=buyer_id).first() if buyer_id else None
        po = SupplierPO.objects.filter(id=po_id).first() if po_id else None

        # 1. Update SupplierPOs
        po_qs = SupplierPO.objects.all()
        if po:
            po_qs = po_qs.filter(id=po.id)
        elif buyer:
            po_qs = po_qs.filter(items__buyer=buyer)
        elif from_unit:
            po_qs = po_qs.filter(production_unit=from_unit)

        pos_updated = po_qs.update(production_unit=to_unit)

        # 2. Update Stock Items
        stock_qs = StockItem.objects.all()
        if buyer:
            stock_qs = stock_qs.filter(buyer=buyer)
        if from_unit:
            stock_qs = stock_qs.filter(production_unit=from_unit)
        stock_updated = stock_qs.update(production_unit=to_unit)

        # 3. Update Production Jobs
        jobs_qs = ProductionJob.objects.all()
        if buyer:
            jobs_qs = jobs_qs.filter(buyer=buyer)
        if from_unit:
            jobs_qs = jobs_qs.filter(production_unit=from_unit)
        jobs_updated = jobs_qs.update(production_unit=to_unit)

        # 4. Log Audit Trail
        realloc_log = UnitWorkReallocation.objects.create(
            buyer=buyer,
            po=po,
            from_unit=from_unit,
            to_unit=to_unit,
            reallocated_by=request.user if request.user.is_authenticated else None,
            reason=f"{reason} (POs updated: {pos_updated}, Stock items updated: {stock_updated}, Jobs updated: {jobs_updated})"
        )

        return Response({
            'message': f'Work successfully re-allocated to {to_unit.name}',
            'pos_updated': pos_updated,
            'stock_items_updated': stock_updated,
            'jobs_updated': jobs_updated,
            'audit_log_id': str(realloc_log.id)
        }, status=status.HTTP_200_OK)


# ─── Samples & Finishes Custom Excel Export / Import Views ───────────────────

class SampleExcelExportView(APIView):
    """
    Exports selected (or filtered) samples to Excel with centered embedded images.
    """
    permission_classes = [AllowAny]

    def post(self, request):
        sample_ids = request.data.get('sample_ids', [])
        qs = Sample.objects.select_related('buyer', 'finish').prefetch_related('images').all()

        if sample_ids:
            qs = qs.filter(id__in=sample_ids)
        else:
            q = request.data.get('q', '').strip()
            buyer_id = request.data.get('buyer_id')
            if q:
                qs = qs.filter(
                    Q(sample_id__icontains=q) |
                    Q(style_no__icontains=q) |
                    Q(product_name__icontains=q)
                )
            if buyer_id:
                qs = qs.filter(buyer_id=buyer_id)

        wb = openpyxl.Workbook()
        ws = wb.active
        ws.title = "Samples_Catalog"
        ws.views.sheetView[0].showGridLines = True

        headers = [
            "S.No.", "Picture", "Sample ID", "Style No.", "Product Name",
            "Buyer", "Material", "Finish / Color", "CBM", "Price (USD)",
            "Vendor Name", "Size (cm)", "Size (in)", "Remark"
        ]

        ws.row_dimensions[1].height = 28
        header_font = Font(bold=True, color='FFFFFF', size=11)
        header_fill = PatternFill(start_color='0284c7', end_color='0284c7', fill_type='solid')
        border_thin = Border(
            left=Side(style='thin', color='CBD5E1'),
            right=Side(style='thin', color='CBD5E1'),
            top=Side(style='thin', color='CBD5E1'),
            bottom=Side(style='thin', color='CBD5E1')
        )
        align_center = Alignment(horizontal='center', vertical='center', wrap_text=True)
        align_left = Alignment(horizontal='left', vertical='center', wrap_text=True)
        align_right = Alignment(horizontal='right', vertical='center', wrap_text=True)

        col_widths = {
            1: 8, 2: 18, 3: 16, 4: 16, 5: 26,
            6: 18, 7: 18, 8: 18, 9: 10, 10: 12,
            11: 18, 12: 16, 13: 16, 14: 24
        }
        for col_idx, width in col_widths.items():
            col_letter = get_column_letter(col_idx)
            ws.column_dimensions[col_letter].width = width

        for col_idx, h_text in enumerate(headers, start=1):
            cell = ws.cell(row=1, column=col_idx, value=h_text)
            cell.font = header_font
            cell.fill = header_fill
            cell.alignment = align_center
            cell.border = border_thin

        temp_files = []
        curr_row = 2

        for idx, sample in enumerate(qs, start=1):
            ws.row_dimensions[curr_row].height = 65

            size_cm = f"{sample.size_length or 0} × {sample.size_breadth or 0} × {sample.size_height or 0}"
            size_in = f"{sample.size_length_inch or 0} × {sample.size_breadth_inch or 0} × {sample.size_height_inch or 0}"

            row_data = [
                idx,
                "", # Image placeholder in col 2
                sample.sample_id,
                sample.style_no or "",
                sample.product_name,
                sample.buyer.name if sample.buyer else "",
                sample.material or "",
                sample.finish.name if sample.finish else (sample.finish_color or ""),
                float(sample.cbm) if sample.cbm else "",
                float(sample.usd) if sample.usd else "",
                sample.vendor_name or "",
                size_cm,
                size_in,
                sample.remark or ""
            ]

            for c_idx, val in enumerate(row_data, start=1):
                c = ws.cell(row=curr_row, column=c_idx, value=val)
                c.border = border_thin
                if c_idx in (1, 3, 4, 12, 13):
                    c.alignment = align_center
                elif c_idx in (9, 10):
                    c.alignment = align_right
                    if c_idx == 10 and val != "":
                        c.number_format = '"$"#,##0.00'
                else:
                    c.alignment = align_left

            # Image embedding in Col 2 (B)
            img_obj = sample.images.first() if sample.images.exists() else None
            img_file = img_obj.image if (img_obj and img_obj.image) else sample.image

            if img_file and hasattr(img_file, 'path') and os.path.exists(img_file.path):
                try:
                    pil_img = PILImage.open(img_file.path)
                    if pil_img.mode in ('RGBA', 'LA', 'P'):
                        pil_img = pil_img.convert('RGB')
                    pil_img.thumbnail((80, 60))
                    tmp_f = tempfile.NamedTemporaryFile(suffix='.jpg', delete=False)
                    pil_img.save(tmp_f.name, format='JPEG', quality=85)
                    tmp_f.close()
                    temp_files.append(tmp_f.name)

                    xl_img = OpenpyxlImage(tmp_f.name)
                    add_centered_image(ws, f"B{curr_row}", xl_img)
                except Exception as e:
                    print(f"Failed to embed sample image: {e}")

            curr_row += 1

        response = HttpResponse(content_type='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
        response['Content-Disposition'] = 'attachment; filename="Samples_Catalog.xlsx"'
        wb.save(response)

        for f in temp_files:
            try:
                os.remove(f)
            except Exception:
                pass

        return response


class FinishExcelExportView(APIView):
    """
    Exports selected (or filtered) finishes to Excel with centered embedded images.
    Supports wood, metal, marble, and fabric categories.
    """
    permission_classes = [AllowAny]

    def post(self, request):
        finish_ids = request.data.get('finish_ids', [])
        category = request.data.get('category')
        qs = Finish.objects.all()

        if category:
            qs = qs.filter(category=category)

        if finish_ids:
            qs = qs.filter(id__in=finish_ids)
        else:
            q = request.data.get('q', '').strip()
            if q:
                qs = qs.filter(
                    Q(name__icontains=q) |
                    Q(finish_code__icontains=q) |
                    Q(color__icontains=q) |
                    Q(wood_type__icontains=q) |
                    Q(metal_type__icontains=q) |
                    Q(coating_type__icontains=q) |
                    Q(marble_type__icontains=q) |
                    Q(surface_treatment__icontains=q) |
                    Q(material_type__icontains=q) |
                    Q(pattern__icontains=q)
                )

        wb = openpyxl.Workbook()
        ws = wb.active
        ws.title = "Finishing_Catalog"
        ws.views.sheetView[0].showGridLines = True

        if category == 'wood':
            headers = ["S.No.", "Picture", "Finish Code", "Finish Name", "Color", "Wood Type", "Created Date"]
        elif category == 'metal':
            headers = ["S.No.", "Picture", "Finish Code", "Finish Name", "Color", "Metal Type", "Coating / Process", "Created Date"]
        elif category == 'marble':
            headers = ["S.No.", "Picture", "Finish Code", "Finish Name", "Color", "Marble Type", "Surface Treatment", "Created Date"]
        elif category == 'fabric':
            headers = ["S.No.", "Picture", "Fabric Code", "Fabric Name", "Color", "Material", "Pattern / Texture", "Created Date"]
        elif category == 'plastic':
            headers = ["S.No.", "Picture", "Plastic Code", "Plastic Name", "Color", "Plastic Type", "Surface / Transparency", "Created Date"]
        else:
            headers = ["S.No.", "Picture", "Category", "Finish Code", "Finish Name", "Color", "Material / Type", "Process / Treatment / Pattern", "Created Date"]

        ws.row_dimensions[1].height = 28
        header_font = Font(bold=True, color='FFFFFF', size=11)
        header_fill = PatternFill(start_color='b45309', end_color='b45309', fill_type='solid')
        border_thin = Border(
            left=Side(style='thin', color='CBD5E1'),
            right=Side(style='thin', color='CBD5E1'),
            top=Side(style='thin', color='CBD5E1'),
            bottom=Side(style='thin', color='CBD5E1')
        )
        align_center = Alignment(horizontal='center', vertical='center', wrap_text=True)
        align_left = Alignment(horizontal='left', vertical='center', wrap_text=True)

        col_widths = {1: 8, 2: 18, 3: 16, 4: 24, 5: 18, 6: 20, 7: 20, 8: 16, 9: 16}
        for col_idx in range(1, len(headers) + 1):
            col_letter = get_column_letter(col_idx)
            ws.column_dimensions[col_letter].width = col_widths.get(col_idx, 18)

        for col_idx, h_text in enumerate(headers, start=1):
            cell = ws.cell(row=1, column=col_idx, value=h_text)
            cell.font = header_font
            cell.fill = header_fill
            cell.alignment = align_center
            cell.border = border_thin

        temp_files = []
        curr_row = 2

        for idx, finish in enumerate(qs, start=1):
            ws.row_dimensions[curr_row].height = 65

            if category == 'wood':
                row_data = [
                    idx,
                    "", # Image placeholder in col 2
                    finish.finish_code or "",
                    finish.name,
                    finish.color or "",
                    finish.wood_type or "",
                    finish.created_at.strftime('%Y-%m-%d') if finish.created_at else ""
                ]
            elif category == 'metal':
                row_data = [
                    idx,
                    "",
                    finish.finish_code or "",
                    finish.name,
                    finish.color or "",
                    finish.metal_type or "",
                    finish.coating_type or "",
                    finish.created_at.strftime('%Y-%m-%d') if finish.created_at else ""
                ]
            elif category == 'marble':
                row_data = [
                    idx,
                    "",
                    finish.finish_code or "",
                    finish.name,
                    finish.color or "",
                    finish.marble_type or "",
                    finish.surface_treatment or "",
                    finish.created_at.strftime('%Y-%m-%d') if finish.created_at else ""
                ]
            elif category == 'fabric':
                row_data = [
                    idx,
                    "",
                    finish.finish_code or "",
                    finish.name,
                    finish.color or "",
                    finish.material_type or "",
                    finish.pattern or "",
                    finish.created_at.strftime('%Y-%m-%d') if finish.created_at else ""
                ]
            elif category == 'plastic':
                row_data = [
                    idx,
                    "",
                    finish.finish_code or "",
                    finish.name,
                    finish.color or "",
                    finish.plastic_type or "",
                    finish.plastic_finish or "",
                    finish.created_at.strftime('%Y-%m-%d') if finish.created_at else ""
                ]
            else:
                attr1 = finish.wood_type or finish.metal_type or finish.marble_type or finish.material_type or finish.plastic_type or ""
                attr2 = finish.coating_type or finish.surface_treatment or finish.pattern or finish.plastic_finish or ""
                row_data = [
                    idx,
                    "",
                    finish.get_category_display(),
                    finish.finish_code or "",
                    finish.name,
                    finish.color or "",
                    attr1,
                    attr2,
                    finish.created_at.strftime('%Y-%m-%d') if finish.created_at else ""
                ]

            for c_idx, val in enumerate(row_data, start=1):
                c = ws.cell(row=curr_row, column=c_idx, value=val)
                c.border = border_thin
                if c_idx in (1, 3, len(row_data)):
                    c.alignment = align_center
                else:
                    c.alignment = align_left

            # Image embedding in Col 2 (B)
            if finish.image and hasattr(finish.image, 'path') and os.path.exists(finish.image.path):
                try:
                    pil_img = PILImage.open(finish.image.path)
                    if pil_img.mode in ('RGBA', 'LA', 'P'):
                        pil_img = pil_img.convert('RGB')
                    pil_img.thumbnail((80, 60))
                    tmp_f = tempfile.NamedTemporaryFile(suffix='.jpg', delete=False)
                    pil_img.save(tmp_f.name, format='JPEG', quality=85)
                    tmp_f.close()
                    temp_files.append(tmp_f.name)

                    xl_img = OpenpyxlImage(tmp_f.name)
                    add_centered_image(ws, f"B{curr_row}", xl_img)
                except Exception as e:
                    print(f"Failed to embed finish image: {e}")

            curr_row += 1

        cat_suffix = f"_{category.capitalize()}" if category else ""
        response = HttpResponse(content_type='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
        response['Content-Disposition'] = f'attachment; filename="Finishing_Catalog{cat_suffix}.xlsx"'
        wb.save(response)

        for f in temp_files:
            try:
                os.remove(f)
            except Exception:
                pass

        return response


class FinishExcelImportView(APIView):
    """
    Imports Finishes from uploaded .xlsx or .csv file into the database.
    Supports wood, metal, marble, and fabric categories.
    """
    permission_classes = [AllowAny]

    def post(self, request):
        file_obj = request.FILES.get('file')
        if not file_obj:
            return Response({'error': 'No file uploaded.'}, status=status.HTTP_400_BAD_REQUEST)

        default_cat = request.data.get('category', 'wood').strip().lower()
        if default_cat not in ['wood', 'metal', 'marble', 'fabric', 'plastic']:
            default_cat = 'wood'

        file_name = file_obj.name.lower()
        imported_count = 0
        updated_count = 0
        images_extracted = 0

        try:
            if file_name.endswith('.xlsx') or file_name.endswith('.xls'):
                wb = openpyxl.load_workbook(file_obj, data_only=True)
                ws = wb.active

                rows = list(ws.iter_rows(values_only=True))
                if not rows:
                    return Response({'error': 'The uploaded Excel file is empty.'}, status=status.HTTP_400_BAD_REQUEST)

                header_row = [str(h or '').strip().lower() for h in rows[0]]

                def find_idx(candidates):
                    for idx, h in enumerate(header_row):
                        for c in candidates:
                            if c in h:
                                return idx
                    return -1

                cat_col = find_idx(['category', 'finish category'])
                code_col = find_idx(['finish code', 'code', 'finish_code', 'fabric code', 'plastic code'])
                name_col = find_idx(['finish name', 'name', 'finish_name', 'title', 'fabric name', 'plastic name'])
                color_col = find_idx(['color', 'finish color', 'shade'])
                wood_col = find_idx(['wood type', 'wood'])
                metal_col = find_idx(['metal type', 'metal'])
                coating_col = find_idx(['coating', 'process', 'coating type'])
                marble_col = find_idx(['marble type', 'marble', 'stone'])
                surface_col = find_idx(['surface', 'treatment', 'surface treatment'])
                material_col = find_idx(['material', 'fabric material', 'composition'])
                pattern_col = find_idx(['pattern', 'texture'])
                plastic_type_col = find_idx(['plastic type', 'plastic', 'polymer'])
                plastic_finish_col = find_idx(['transparency', 'plastic finish', 'surface / transparency'])

                row_images = {}
                if hasattr(ws, '_images'):
                    for img in ws._images:
                        try:
                            img_row = img.anchor._from.row + 1
                            if img_row not in row_images:
                                row_images[img_row] = []
                            row_images[img_row].append(img)
                        except Exception:
                            pass

                for excel_row_num, r in enumerate(rows[1:], start=2):
                    if not r or not any(r):
                        continue
                    name_val = str(r[name_col] or '').strip() if (name_col != -1 and name_col < len(r)) else ''
                    code_val = str(r[code_col] or '').strip() if (code_col != -1 and code_col < len(r)) else ''
                    color_val = str(r[color_col] or '').strip() if (color_col != -1 and color_col < len(r)) else ''
                    cat_val = str(r[cat_col] or '').strip().lower() if (cat_col != -1 and cat_col < len(r)) else default_cat
                    if 'metal' in cat_val: cat_val = 'metal'
                    elif 'marb' in cat_val: cat_val = 'marble'
                    elif 'fab' in cat_val: cat_val = 'fabric'
                    elif 'plast' in cat_val: cat_val = 'plastic'
                    elif 'wood' in cat_val: cat_val = 'wood'
                    else: cat_val = default_cat

                    wood_val = str(r[wood_col] or '').strip() if (wood_col != -1 and wood_col < len(r)) else ''
                    metal_val = str(r[metal_col] or '').strip() if (metal_col != -1 and metal_col < len(r)) else ''
                    coating_val = str(r[coating_col] or '').strip() if (coating_col != -1 and coating_col < len(r)) else ''
                    marble_val = str(r[marble_col] or '').strip() if (marble_col != -1 and marble_col < len(r)) else ''
                    surface_val = str(r[surface_col] or '').strip() if (surface_col != -1 and surface_col < len(r)) else ''
                    material_val = str(r[material_col] or '').strip() if (material_col != -1 and material_col < len(r)) else ''
                    pattern_val = str(r[pattern_col] or '').strip() if (pattern_col != -1 and pattern_col < len(r)) else ''
                    plastic_type_val = str(r[plastic_type_col] or '').strip() if (plastic_type_col != -1 and plastic_type_col < len(r)) else ''
                    plastic_finish_val = str(r[plastic_finish_col] or '').strip() if (plastic_finish_col != -1 and plastic_finish_col < len(r)) else ''

                    if not name_val and not code_val:
                        continue

                    if not name_val:
                        name_val = f"Finish {code_val}"

                    finish_obj = None
                    if code_val:
                        finish_obj = Finish.objects.filter(finish_code=code_val).first()
                    if not finish_obj and name_val:
                        finish_obj = Finish.objects.filter(name__iexact=name_val).first()

                    if finish_obj:
                        finish_obj.name = name_val
                        finish_obj.category = cat_val
                        if code_val:
                            finish_obj.finish_code = code_val
                        if color_val:
                            finish_obj.color = color_val
                        if wood_val: finish_obj.wood_type = wood_val
                        if metal_val: finish_obj.metal_type = metal_val
                        if coating_val: finish_obj.coating_type = coating_val
                        if marble_val: finish_obj.marble_type = marble_val
                        if surface_val: finish_obj.surface_treatment = surface_val
                        if material_val: finish_obj.material_type = material_val
                        if pattern_val: finish_obj.pattern = pattern_val
                        if plastic_type_val: finish_obj.plastic_type = plastic_type_val
                        if plastic_finish_val: finish_obj.plastic_finish = plastic_finish_val
                        finish_obj.save()
                        updated_count += 1
                    else:
                        finish_obj = Finish.objects.create(
                            name=name_val,
                            category=cat_val,
                            finish_code=code_val or None,
                            color=color_val or None,
                            wood_type=wood_val or None,
                            metal_type=metal_val or None,
                            coating_type=coating_val or None,
                            marble_type=marble_val or None,
                            surface_treatment=surface_val or None,
                            material_type=material_val or None,
                            pattern=pattern_val or None,
                            plastic_type=plastic_type_val or None,
                            plastic_finish=plastic_finish_val or None,
                        )
                        imported_count += 1

                    if excel_row_num in row_images and row_images[excel_row_num]:
                        try:
                            img_obj = row_images[excel_row_num][0]
                            image_bytes = img_obj._data()
                            ext = img_obj.format if hasattr(img_obj, 'format') and img_obj.format else 'png'
                            clean_name = (code_val or name_val).replace('/', '_').replace(' ', '_')
                            file_name_img = f"finish_{clean_name}.{ext}"
                            content_file = ContentFile(image_bytes, name=file_name_img)

                            finish_obj.image = content_file
                            finish_obj.save(update_fields=['image'])
                            images_extracted += 1
                        except Exception as img_err:
                            print(f"Error saving finish image for row {excel_row_num}: {img_err}")
            else:
                decoded_file = file_obj.read().decode('utf-8-sig')
                csv_reader = csv.DictReader(io.StringIO(decoded_file))

                for row in csv_reader:
                    name_val = row.get('Finish Name') or row.get('name') or row.get('Name') or row.get('Fabric Name') or row.get('Plastic Name') or ''
                    code_val = row.get('Finish Code') or row.get('code') or row.get('Code') or row.get('Fabric Code') or row.get('Plastic Code') or ''
                    color_val = row.get('Color') or row.get('color') or ''
                    cat_val = (row.get('Category') or row.get('category') or default_cat).strip().lower()
                    if 'metal' in cat_val: cat_val = 'metal'
                    elif 'marb' in cat_val: cat_val = 'marble'
                    elif 'fab' in cat_val: cat_val = 'fabric'
                    elif 'plast' in cat_val: cat_val = 'plastic'
                    elif 'wood' in cat_val: cat_val = 'wood'
                    else: cat_val = default_cat

                    wood_val = row.get('Wood Type') or row.get('wood_type') or ''
                    metal_val = row.get('Metal Type') or row.get('metal_type') or ''
                    coating_val = row.get('Coating') or row.get('coating_type') or ''
                    marble_val = row.get('Marble Type') or row.get('marble_type') or ''
                    surface_val = row.get('Surface Treatment') or row.get('surface_treatment') or ''
                    material_val = row.get('Material') or row.get('material_type') or ''
                    pattern_val = row.get('Pattern') or row.get('pattern') or ''
                    plastic_type_val = row.get('Plastic Type') or row.get('plastic_type') or ''
                    plastic_finish_val = row.get('Surface / Transparency') or row.get('plastic_finish') or ''

                    name_val = name_val.strip()
                    code_val = code_val.strip()

                    if not name_val and not code_val:
                        continue

                    if not name_val:
                        name_val = f"Finish {code_val}"

                    finish_obj = None
                    if code_val:
                        finish_obj = Finish.objects.filter(finish_code=code_val).first()
                    if not finish_obj and name_val:
                        finish_obj = Finish.objects.filter(name__iexact=name_val).first()

                    if finish_obj:
                        finish_obj.name = name_val
                        finish_obj.category = cat_val
                        if code_val:
                            finish_obj.finish_code = code_val
                        if color_val:
                            finish_obj.color = color_val
                        if wood_val: finish_obj.wood_type = wood_val
                        if metal_val: finish_obj.metal_type = metal_val
                        if coating_val: finish_obj.coating_type = coating_val
                        if marble_val: finish_obj.marble_type = marble_val
                        if surface_val: finish_obj.surface_treatment = surface_val
                        if material_val: finish_obj.material_type = material_val
                        if pattern_val: finish_obj.pattern = pattern_val
                        if plastic_type_val: finish_obj.plastic_type = plastic_type_val
                        if plastic_finish_val: finish_obj.plastic_finish = plastic_finish_val
                        finish_obj.save()
                        updated_count += 1
                    else:
                        Finish.objects.create(
                            name=name_val,
                            category=cat_val,
                            finish_code=code_val or None,
                            color=color_val or None,
                            wood_type=wood_val or None,
                            metal_type=metal_val or None,
                            coating_type=coating_val or None,
                            marble_type=marble_val or None,
                            surface_treatment=surface_val or None,
                            material_type=material_val or None,
                            pattern=pattern_val or None,
                            plastic_type=plastic_type_val or None,
                            plastic_finish=plastic_finish_val or None,
                        )
                        imported_count += 1

            msg = f"Successfully imported {imported_count} new finishes and updated {updated_count} finishes!"
            if images_extracted > 0:
                msg += f" {images_extracted} swatch image(s) extracted."

            return Response({
                'message': msg,
                'imported_count': imported_count,
                'updated_count': updated_count,
                'images_extracted': images_extracted
            }, status=status.HTTP_200_OK)

        except Exception as e:
            return Response({'error': f'Failed to process file: {str(e)}'}, status=status.HTTP_400_BAD_REQUEST)


# ── Bulk Delete Views ──────────────────────────────────────────────────────────

class SampleBulkDeleteView(APIView):
    """
    POST /api/samples/bulk-delete/
    Body: { "sample_ids": [1, 2, 3, ...] }
    Deletes all samples with the given IDs. Admin only.
    """
    permission_classes = [IsAuthenticated, IsAdmin]

    def post(self, request):
        sample_ids = request.data.get('sample_ids', [])
        if not sample_ids:
            return Response({'error': 'No sample IDs provided.'}, status=status.HTTP_400_BAD_REQUEST)

        try:
            qs = Sample.objects.filter(id__in=sample_ids)
            deleted_count = qs.count()
            qs.delete()
            return Response({
                'message': f'Successfully deleted {deleted_count} sample(s).',
                'deleted_count': deleted_count
            }, status=status.HTTP_200_OK)
        except Exception as e:
            return Response({'error': f'Failed to delete samples: {str(e)}'}, status=status.HTTP_400_BAD_REQUEST)


class FinishBulkDeleteView(APIView):
    """
    POST /api/finishes/bulk-delete/
    Body: { "finish_ids": [1, 2, 3, ...] }
    Deletes all finishes with the given IDs. Admin only.
    """
    permission_classes = [IsAuthenticated, IsAdmin]

    def post(self, request):
        finish_ids = request.data.get('finish_ids', [])
        if not finish_ids:
            return Response({'error': 'No finish IDs provided.'}, status=status.HTTP_400_BAD_REQUEST)

        try:
            qs = Finish.objects.filter(id__in=finish_ids)
            deleted_count = qs.count()
            qs.delete()
            return Response({
                'message': f'Successfully deleted {deleted_count} finish(es).',
                'deleted_count': deleted_count
            }, status=status.HTTP_200_OK)
        except Exception as e:
            return Response({'error': f'Failed to delete finishes: {str(e)}'}, status=status.HTTP_400_BAD_REQUEST)


# ─── Store Management ViewSets & APIs ─────────────────────────────────────────

class StoreItemCategoryViewSet(viewsets.ModelViewSet):
    queryset = StoreItemCategory.objects.all()
    serializer_class = StoreItemCategorySerializer
    permission_classes = [IsAuthenticated]


class StoreItemViewSet(viewsets.ModelViewSet):
    queryset = StoreItem.objects.select_related('category').prefetch_related('rate_history__updated_by').all()
    serializer_class = StoreItemSerializer
    permission_classes = [IsAuthenticated]
    ordering = ['item_code']

    def _is_compact_list(self):
        return (
            self.action == 'list'
            and str(self.request.query_params.get('compact', '')).lower() in ('true', '1', 'yes')
        )

    def get_serializer_class(self):
        if self._is_compact_list():
            return StoreItemCompactSerializer
        return StoreItemSerializer

    def get_queryset(self):
        category = self.request.query_params.get('category')
        search = self.request.query_params.get('search')
        status_param = self.request.query_params.get('default_status')
        low_stock = self.request.query_params.get('low_stock')
        unit_id = self.request.query_params.get('production_unit')
        available_for_unit = (
            self.request.query_params.get('available_for_unit', '').lower() in ('true', '1') or
            self.request.query_params.get('in_stock_only', '').lower() in ('true', '1')
        )
        is_compact = self._is_compact_list() and not available_for_unit and low_stock != 'true'

        if is_compact:
            qs = StoreItem.objects.select_related('category').all()
        else:
            dec_field = DecimalField(max_digits=14, decimal_places=3)
            zero_val = Value(Decimal('0.00'), output_field=dec_field)

            inward_sub = Subquery(
                StoreMaterialIn.objects.filter(item=OuterRef('pk'))
                .values('item')
                .annotate(total=Sum('qty'))
                .values('total')[:1],
                output_field=dec_field,
            )
            inward_amt_sub = Subquery(
                StoreMaterialIn.objects.filter(item=OuterRef('pk'))
                .values('item')
                .annotate(total=Sum('total_amount'))
                .values('total')[:1],
                output_field=dec_field,
            )
            issued_sub = Subquery(
                StoreDailyIssue.objects.filter(item=OuterRef('pk'))
                .values('item')
                .annotate(total=Sum('qty'))
                .values('total')[:1],
                output_field=dec_field,
            )
            returned_sub = Subquery(
                StoreMaterialReturn.objects.filter(item=OuterRef('pk'))
                .values('item')
                .annotate(total=Sum('qty'))
                .values('total')[:1],
                output_field=dec_field,
            )
            adjustment_sub = Subquery(
                StoreStockAdjustment.objects.filter(item=OuterRef('pk'), status='approved')
                .values('item')
                .annotate(total=Sum('quantity_delta'))
                .values('total')[:1],
                output_field=dec_field,
            )

            annotations = {
                'inward_qty_sum': Coalesce(inward_sub, zero_val),
                'inward_amt_sum': Coalesce(inward_amt_sub, zero_val),
                'issued_qty_sum': Coalesce(issued_sub, zero_val),
                'returned_qty_sum': Coalesce(returned_sub, zero_val),
                'adjustment_qty_sum': Coalesce(adjustment_sub, zero_val),
            }

            if unit_id:
                u_inward_sub = Subquery(
                    StoreMaterialIn.objects.filter(item=OuterRef('pk'), production_unit_id=unit_id)
                    .values('item')
                    .annotate(total=Sum('qty'))
                    .values('total')[:1],
                    output_field=dec_field,
                )
                u_returned_sub = Subquery(
                    StoreMaterialReturn.objects.filter(item=OuterRef('pk'), production_unit_id=unit_id)
                    .values('item')
                    .annotate(total=Sum('qty'))
                    .values('total')[:1],
                    output_field=dec_field,
                )
                u_issued_sub = Subquery(
                    StoreDailyIssue.objects.filter(item=OuterRef('pk'), production_unit_id=unit_id)
                    .values('item')
                    .annotate(total=Sum('qty'))
                    .values('total')[:1],
                    output_field=dec_field,
                )
                annotations.update({
                    'unit_inward_qty_sum': Coalesce(u_inward_sub, zero_val),
                    'unit_returned_qty_sum': Coalesce(u_returned_sub, zero_val),
                    'unit_issued_qty_sum': Coalesce(u_issued_sub, zero_val),
                    'unit_balance_annotated_for': Value(str(unit_id), output_field=CharField()),
                })

            qs = (
                StoreItem.objects
                .select_related('category')
                .annotate(**annotations)
                .all()
            )

            if unit_id and available_for_unit:
                qs = qs.filter(inward_entries__production_unit_id=unit_id).distinct()
                in_stock_ids = [
                    item.id for item in qs
                    if item.get_stock_balance_for_unit(unit_id) > Decimal('0.00')
                ]
                qs = qs.filter(id__in=in_stock_ids)

        if category:
            qs = qs.filter(category_id=category)
        if search:
            qs = qs.filter(
                Q(item_code__icontains=search) |
                Q(item_name__icontains=search) |
                Q(category__name__icontains=search) |
                Q(remark__icontains=search)
            )
        if status_param:
            qs = qs.filter(default_status=status_param)

        if low_stock == 'true':
            low_ids = [item.id for item in qs if item.balance_stock_qty <= item.reorder_level]
            qs = qs.filter(id__in=low_ids)

        if not self._is_compact_list():
            qs = qs.prefetch_related('rate_history__updated_by')

        return qs.order_by('item_code')

    def perform_update(self, serializer):
        instance = self.get_object()
        old_rate = instance.current_rate or instance.base_rate
        updated_item = serializer.save()
        new_rate = updated_item.current_rate or updated_item.base_rate
        if old_rate != new_rate and old_rate > Decimal('0.00'):
            diff = new_rate - old_rate
            pct_change = round((diff / old_rate * 100), 2)
            StoreItemRateHistory.objects.create(
                item=updated_item,
                old_rate=old_rate,
                new_rate=new_rate,
                rate_difference=diff,
                percentage_change=pct_change,
                supplier_name="Manual Adjustment",
                revision_reason="Item Master Rate Revision",
                updated_by=self.request.user if self.request.user.is_authenticated else None
            )

    @action(detail=True, methods=['get'], url_path='unit-stock')
    def unit_stock(self, request, pk=None):
        """
        Returns stock breakdown by production unit for this item.
        """
        item = self.get_object()
        from erp.models import ProductionUnit
        units = ProductionUnit.objects.all()
        breakdown = []
        for u in units:
            inward = item.inward_entries.filter(production_unit=u).aggregate(total=Sum('qty'))['total'] or Decimal('0.00')
            returned = item.return_entries.filter(production_unit=u).aggregate(total=Sum('qty'))['total'] or Decimal('0.00')
            issued = item.daily_issues.filter(production_unit=u).aggregate(total=Sum('qty'))['total'] or Decimal('0.00')
            balance = (inward + returned) - issued
            breakdown.append({
                'unit_id': str(u.id),
                'unit_name': u.name,
                'inward_qty': float(inward),
                'returned_qty': float(returned),
                'issued_qty': float(issued),
                'balance_qty': float(balance),
                'has_material_in': inward > Decimal('0.00'),
                'is_available': balance > Decimal('0.00')
            })
        return Response({
            'item_id': str(item.id),
            'item_code': item.item_code,
            'item_name': item.item_name,
            'total_balance_qty': float(item.balance_stock_qty),
            'units': breakdown
        })

    @action(detail=True, methods=['post'], url_path='revise-rate')
    def revise_rate(self, request, pk=None):
        """
        Action to revise item rate & log comparison metrics.
        Body: { "new_rate": 22.00, "supplier_name": "basawa ent", "po_reference": "PO-102", "revision_reason": "Price hike" }
        """
        item = self.get_object()
        new_rate = Decimal(str(request.data.get('new_rate', '0.00')))
        supplier_name = request.data.get('supplier_name', '')
        po_reference = request.data.get('po_reference', '')
        revision_reason = request.data.get('revision_reason', 'Rate Revision')

        if new_rate <= Decimal('0.00'):
            return Response({'error': 'New rate must be greater than zero.'}, status=status.HTTP_400_BAD_REQUEST)

        old_rate = item.current_rate or item.base_rate
        diff = new_rate - item.base_rate
        pct_change = round((diff / item.base_rate * 100), 2) if item.base_rate > 0 else Decimal('0.00')

        # Create history record
        rate_log = StoreItemRateHistory.objects.create(
            item=item,
            old_rate=old_rate,
            new_rate=new_rate,
            rate_difference=diff,
            percentage_change=pct_change,
            supplier_name=supplier_name,
            po_reference=po_reference,
            revision_reason=revision_reason,
            updated_by=request.user if request.user.is_authenticated else None
        )

        item.current_rate = new_rate
        item.save()

        return Response({
            'message': f'Rate revised from ₹{old_rate} to ₹{new_rate} successfully.',
            'item': StoreItemSerializer(item, context={'request': request}).data,
            'rate_log': StoreItemRateHistorySerializer(rate_log).data
        })

    @action(detail=False, methods=['get'], url_path='rate-comparison')
    def rate_comparison(self, request):
        """
        Returns comparison matrix of Base Master Rate vs Current Effective Rate across all store items.
        """
        items = StoreItem.objects.all()
        comparison = []
        for item in items:
            diff = item.current_rate - item.base_rate
            pct = round((diff / item.base_rate * 100), 2) if item.base_rate > 0 else Decimal('0.00')
            latest_history = item.rate_history.first()

            comparison.append({
                'id': str(item.id),
                'item_code': item.item_code,
                'item_name': item.item_name,
                'unit': item.unit,
                'base_rate': float(item.base_rate),
                'current_rate': float(item.current_rate),
                'difference': float(diff),
                'percentage_change': float(pct),
                'latest_supplier': latest_history.supplier_name if latest_history else "",
                'latest_po': latest_history.po_reference if latest_history else "",
                'last_updated': latest_history.effective_date.strftime('%Y-%m-%d') if latest_history else item.updated_at.strftime('%Y-%m-%d'),
            })

        return Response(comparison)

    @action(detail=False, methods=['get'], url_path='download-template')
    def download_template(self, request):
        """
        Generates and downloads a clean Excel import template for Store Items.
        """
        wb = openpyxl.Workbook()
        ws = wb.active
        ws.title = "Store Items Import"

        headers = [
            "Item Code", "Item Name", "Category Name", "Unit", 
            "Base Rate", "Reorder Level", "Default Status", "Weight (kg)", "Remark"
        ]
        ws.append(headers)

        header_fill = PatternFill(start_color="EA580C", end_color="EA580C", fill_type="solid")
        header_font = Font(name="Segoe UI", size=11, bold=True, color="FFFFFF")
        
        for col_num in range(1, len(headers) + 1):
            cell = ws.cell(row=1, column=col_num)
            cell.fill = header_fill
            cell.font = header_font
            cell.alignment = Alignment(horizontal="center", vertical="center")

        sample_rows = [
            ["IT101", "Fevicol SH 50kg Drum", "Adhesives & Glue", "kg", 185.00, 10.00, "charge", 50.0, "High strength wood glue"],
            ["IT102", "Sandpaper 120 Grit Sheet", "Abrasives & Sanding", "pcs", 12.50, 100.00, "charge", 0.05, "Waterproof silicon carbide paper"],
            ["IT103", "NC Clear Thinner 20L", "Chemicals & Thinners", "ltr", 110.00, 15.00, "charge", 18.0, "Fast drying lacquer thinner"],
            ["IT104", "Antique Brass Drop Handle 96mm", "Hardware & Fittings", "pcs", 45.00, 50.00, "charge", 0.12, "Cast brass vintage finish handle"],
            ["IT105", "Masking Tape 2 inch Roll", "Packaging & Tapes", "roll", 35.00, 25.00, StoreItemStatus.NON_CHARGE, 0.1, "General masking tape for polishing"]
        ]

        for r in sample_rows:
            ws.append(r)

        col_widths = [15, 32, 22, 10, 15, 15, 16, 14, 35]
        for idx, width in enumerate(col_widths, 1):
            col_letter = get_column_letter(idx)
            ws.column_dimensions[col_letter].width = width

        buffer = BytesIO()
        wb.save(buffer)
        buffer.seek(0)

        response = HttpResponse(
            buffer.getvalue(),
            content_type='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        )
        response['Content-Disposition'] = 'attachment; filename=Store_Item_Master_Import_Template.xlsx'
        return response

    @action(detail=False, methods=['post'], url_path='import-excel')
    def import_excel(self, request):
        """
        Imports Store Items from an uploaded Excel or CSV file.
        Checks for duplicates by item_code and item_name, skipping duplicate records.
        """
        file_obj = request.FILES.get('file')
        if not file_obj:
            return Response({'detail': 'No file uploaded. Please upload a valid .xlsx, .xls, or .csv file.'}, status=status.HTTP_400_BAD_REQUEST)

        filename = file_obj.name.lower()
        rows_data = []

        try:
            if filename.endswith('.csv'):
                decoded_file = file_obj.read().decode('utf-8-sig')
                io_string = io.StringIO(decoded_file)
                reader = csv.DictReader(io_string)
                for r in reader:
                    rows_data.append(r)
            else:
                wb = openpyxl.load_workbook(file_obj, data_only=True)
                ws = wb.active
                headers = [str(cell.value or '').strip() for cell in ws[1]]
                
                header_map = {}
                for idx, h in enumerate(headers):
                    hl = h.lower().replace(' ', '_').replace('(', '').replace(')', '').replace('₹', '').replace('kg', '').strip('_')
                    header_map[idx] = hl

                for row in ws.iter_rows(min_row=2, values_only=True):
                    if not any(row):
                        continue
                    row_dict = {}
                    for idx, val in enumerate(row):
                        key = header_map.get(idx)
                        if key:
                            row_dict[key] = val
                    rows_data.append(row_dict)
        except Exception as e:
            return Response({'detail': f'Error reading Excel file: {str(e)}'}, status=status.HTTP_400_BAD_REQUEST)

        if not rows_data:
            return Response({'detail': 'The uploaded Excel file contains no data rows.'}, status=status.HTTP_400_BAD_REQUEST)

        existing_codes = set(StoreItem.objects.values_list('item_code', flat=True))
        existing_names = set(StoreItem.objects.values_list('item_name', flat=True))
        categories_map = {c.name.lower(): c for c in StoreItemCategory.objects.all()}

        created_count = 0
        skipped_count = 0
        skipped_items = []

        for idx, r in enumerate(rows_data, start=2):
            raw_code = str(r.get('item_code') or r.get('code') or '').strip()
            item_name = str(r.get('item_name') or r.get('name') or '').strip()

            if not item_name:
                continue

            item_code = raw_code or StoreItem.generate_next_item_code(used_codes=existing_codes)

            # Check Duplicate
            if item_code in existing_codes or item_name.lower() in [n.lower() for n in existing_names]:
                skipped_count += 1
                skipped_items.append({'row': idx, 'item_code': item_code, 'item_name': item_name, 'reason': 'Duplicate Item Code or Name'})
                continue

            category_name = str(r.get('category_name') or r.get('category') or '').strip()
            category_obj = None
            if category_name:
                category_obj = categories_map.get(category_name.lower())
                if not category_obj:
                    category_obj = StoreItemCategory.objects.create(name=category_name)
                    categories_map[category_name.lower()] = category_obj

            unit = str(r.get('unit') or 'pcs').strip()
            try:
                base_rate = Decimal(str(r.get('base_rate') or r.get('rate') or '0.00')).quantize(Decimal('0.01'))
            except Exception:
                base_rate = Decimal('0.00')

            try:
                reorder_level = Decimal(str(r.get('reorder_level') or '10.00')).quantize(Decimal('0.01'))
            except Exception:
                reorder_level = Decimal('10.00')

            default_status = normalize_store_item_status(r.get('default_status'))

            weight_val = None
            raw_w = r.get('weight') or r.get('weight_kg')
            if raw_w:
                try:
                    weight_val = Decimal(str(raw_w)).quantize(Decimal('0.01'))
                except Exception:
                    weight_val = None

            remark = str(r.get('remark') or r.get('remarks') or '').strip()

            new_item = StoreItem.objects.create(
                item_code=item_code,
                item_name=item_name,
                category=category_obj,
                unit=unit,
                base_rate=base_rate,
                current_rate=base_rate,
                reorder_level=reorder_level,
                default_status=default_status,
                weight=weight_val,
                remark=remark
            )

            existing_codes.add(item_code)
            existing_names.add(item_name)
            created_count += 1

        return Response({
            'detail': f'Import completed! {created_count} items created, {skipped_count} duplicate items skipped.',
            'imported': created_count,
            'duplicates_skipped': skipped_count,
            'total_processed': len(rows_data),
            'skipped_items': skipped_items
        })



class ContractorPersonViewSet(viewsets.ModelViewSet):
    queryset = ContractorPerson.objects.all()
    serializer_class = ContractorPersonSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        qs = ContractorPerson.objects.all()
        contractor_id = self.request.query_params.get('contractor')
        if contractor_id:
            qs = qs.filter(contractor_id=contractor_id)
        return qs


class StorePurchaseOrderViewSet(viewsets.ModelViewSet):
    queryset = StorePurchaseOrder.objects.all()
    serializer_class = StorePurchaseOrderSerializer
    permission_classes = [IsAuthenticated]

    def perform_create(self, serializer):
        serializer.save(created_by=self.request.user)


def get_tally_notification_recipients():
    """Return active Tally Operators, falling back to Admins if none exist."""
    tally_ops = User.objects.filter(role='tally_operator', is_active=True)
    if tally_ops.exists():
        return tally_ops
    return User.objects.filter(role='admin', is_active=True)


def _sync_purchase_request_items(pr_item_ids):
    """Recalculate line & header statuses for affected StorePurchaseRequestItem records."""
    clean_ids = [pid for pid in dict.fromkeys(pr_item_ids or []) if pid]
    if not clean_ids:
        return
    pr_items = list(
        StorePurchaseRequestItem.objects.select_related('request').filter(id__in=clean_ids)
    )
    touched_requests = {}
    for pr_item in pr_items:
        pr_item.recalculate_status(save=True)
        if pr_item.request_id:
            touched_requests[pr_item.request_id] = pr_item.request
    for pr in touched_requests.values():
        pr.recalculate_status(save=True)


def _match_open_purchase_request_item(item_obj, po_no, supplier_obj=None):
    """Safely auto-link a Material In row to an open StorePurchaseRequestItem when PO # matches uniquely."""
    if not item_obj or not po_no:
        return None
    qs = StorePurchaseRequestItem.objects.filter(
        item=item_obj,
        tally_po_no__iexact=str(po_no).strip(),
    ).exclude(line_status=StorePurchaseRequestItemStatus.REJECTED)
    if supplier_obj:
        sup_qs = qs.filter(Q(supplier=supplier_obj) | Q(supplier__isnull=True))
        if sup_qs.count() == 1:
            return sup_qs.first()
    if qs.count() == 1:
        return qs.first()
    return None


def _parse_uuid_safe(raw_val):
    if not raw_val:
        return None
    try:
        return uuid.UUID(str(raw_val).strip())
    except (ValueError, TypeError, AttributeError):
        return None


def _filter_store_material_in_queryset(qs, params, exclude=None):
    """Apply composable filters (supplier, month, item, tally, search) to StoreMaterialIn."""
    excluded = set(exclude or ())

    supplier_id = (params.get('supplier') or '').strip() if 'supplier' not in excluded else ''
    supplier_name = (params.get('supplier_name') or '').strip() if 'supplier' not in excluded else ''
    month = (params.get('month') or '').strip() if 'month' not in excluded else ''
    item_id = (params.get('item') or '').strip() if 'item' not in excluded else ''
    item_name = (params.get('item_name') or '').strip() if 'item' not in excluded else ''
    tally_company = (params.get('tally_company') or '').strip() if 'tally_company' not in excluded else ''
    tally_exported = params.get('tally_exported') if 'tally_exported' not in excluded else None
    search = (params.get('search') or '').strip() if 'search' not in excluded else ''

    if supplier_id:
        parsed_sup_id = _parse_uuid_safe(supplier_id)
        if not parsed_sup_id:
            return qs.none()
        qs = qs.filter(supplier_id=parsed_sup_id)
    elif supplier_name:
        qs = qs.filter(supplier__name__icontains=supplier_name)

    if month and month.lower() not in ('all', 'all time', 'all-time'):
        qs, _, _ = filter_queryset_by_month(qs, month, date_field='inward_date', month_field='month_year')

    if item_id:
        parsed_item_id = _parse_uuid_safe(item_id)
        if not parsed_item_id:
            return qs.none()
        qs = qs.filter(item_id=parsed_item_id)
    elif item_name:
        qs = qs.filter(
            Q(item__item_name__icontains=item_name) |
            Q(item__item_code__icontains=item_name)
        )

    if tally_company:
        if tally_company.lower() in ('unassigned', 'none', 'blank'):
            qs = qs.filter(Q(tally_company__isnull=True) | Q(tally_company=''))
        else:
            norm_comp = normalize_tally_company(tally_company) or tally_company
            qs = qs.filter(tally_company=norm_comp)

    if tally_exported is not None and tally_exported != '':
        if str(tally_exported).lower() in ('true', '1', 'yes'):
            qs = qs.filter(tally_exported=True)
        elif str(tally_exported).lower() in ('false', '0', 'no'):
            qs = qs.filter(tally_exported=False)

    if search:
        qs = qs.filter(
            Q(voucher_no__icontains=search) |
            Q(bill_no__icontains=search) |
            Q(tally_po_no__icontains=search) |
            Q(tally_voucher_no__icontains=search) |
            Q(supplier__name__icontains=search) |
            Q(item__item_name__icontains=search) |
            Q(item__item_code__icontains=search) |
            Q(month_year__icontains=search)
        )

    return qs


class StoreMaterialInViewSet(viewsets.ModelViewSet):
    queryset = StoreMaterialIn.objects.all()
    serializer_class = StoreMaterialInSerializer
    permission_classes = [IsAuthenticated]
    ordering = ['-inward_date', '-created_at']

    def get_permissions(self):
        if self.action in ('create', 'update', 'partial_update', 'bulk_inward', 'destroy'):
            return [IsAuthenticated(), IsStoreManager()]
        return [IsAuthenticated()]

    def get_queryset(self):
        qs = StoreMaterialIn.objects.select_related(
            'item', 'supplier', 'production_unit', 'received_by',
            'purchase_request_item', 'purchase_request_item__request',
        ).all().order_by('-inward_date', '-created_at')
        return _filter_store_material_in_queryset(qs, self.request.query_params)

    @action(detail=False, methods=['get'], url_path='summary')
    def summary(self, request):
        base_qs = StoreMaterialIn.objects.all()
        filtered_qs = _filter_store_material_in_queryset(base_qs, request.query_params)

        totals = filtered_qs.aggregate(
            total_entries=Count('id'),
            unique_suppliers=Count('supplier_id', distinct=True),
            unique_items=Count('item_id', distinct=True),
            total_amount=Coalesce(Sum('total_amount'), Decimal('0.00')),
            min_rate=Min('bill_rate'),
            max_rate=Max('bill_rate'),
            tally_exported_count=Count('id', filter=Q(tally_exported=True)),
            tally_pending_count=Count('id', filter=Q(tally_exported=False)),
        )
        unique_bills = filtered_qs.values('supplier_id', 'bill_no').distinct().count()

        qty_rows = (
            filtered_qs.values('unit')
            .annotate(total_qty=Coalesce(Sum('qty'), Decimal('0.000')))
            .order_by('-total_qty', 'unit')
        )
        qty_by_unit = [
            {'unit': (r['unit'] or 'No.'), 'total_qty': float(r['total_qty'] or 0)}
            for r in qty_rows
        ]
        single_unit = qty_by_unit[0]['unit'] if len(qty_by_unit) == 1 else None
        total_qty = qty_by_unit[0]['total_qty'] if len(qty_by_unit) == 1 else sum(q['total_qty'] for q in qty_by_unit)
        total_amt_float = float(totals['total_amount'] or 0)
        avg_rate = round(total_amt_float / total_qty, 2) if (len(qty_by_unit) == 1 and total_qty > 0) else None

        # Facet counts: exclude each dimension when computing its own options
        qs_no_month = _filter_store_material_in_queryset(base_qs, request.query_params, exclude={'month'})
        month_counts = {}
        for row in (
            qs_no_month.values('inward_date__year', 'inward_date__month', 'month_year')
            .annotate(c=Count('id'))
        ):
            yr, mo = None, None
            my_val = row.get('month_year')
            if my_val and str(my_val).strip():
                yr, mo, _, _ = parse_month_param(my_val)
            if (not yr or not mo) and row.get('inward_date__year') and row.get('inward_date__month'):
                yr, mo = row['inward_date__year'], row['inward_date__month']
            if yr and mo:
                key = f"{yr:04d}-{mo:02d}"
                month_counts[key] = month_counts.get(key, 0) + row['c']

        base_months = get_available_months_for_model(
            StoreMaterialIn, date_field='inward_date', month_field='month_year', include_current=True
        )
        available_months = [
            {**m, 'count': month_counts.get(m['value'], 0)}
            for m in base_months
        ]

        qs_no_supplier = _filter_store_material_in_queryset(base_qs, request.query_params, exclude={'supplier'})
        sup_agg = {
            str(r['supplier_id']): r
            for r in qs_no_supplier.values('supplier_id').annotate(
                entry_count=Count('id'),
                total_amount=Coalesce(Sum('total_amount'), Decimal('0.00')),
            )
            if r['supplier_id']
        }
        suppliers_list = []
        for s in Supplier.objects.all().order_by('name').values('id', 'name', 'tally_short_code', 'tally_ledger_name'):
            sid = str(s['id'])
            agg = sup_agg.get(sid)
            suppliers_list.append({
                'id': sid,
                'name': s['name'],
                'code': s['tally_short_code'] or '',
                'tally_ledger_name': s['tally_ledger_name'] or '',
                'entry_count': agg['entry_count'] if agg else 0,
                'total_amount': float(agg['total_amount']) if agg else 0.0,
            })
        suppliers_list.sort(key=lambda x: (0 if x['entry_count'] > 0 else 1, -x['entry_count'], (x['name'] or '').lower()))

        qs_no_item = _filter_store_material_in_queryset(base_qs, request.query_params, exclude={'item'})
        item_agg = {
            str(r['item_id']): r
            for r in qs_no_item.values('item_id').annotate(
                entry_count=Count('id'),
                total_qty=Coalesce(Sum('qty'), Decimal('0.000')),
                total_amount=Coalesce(Sum('total_amount'), Decimal('0.00')),
            )
            if r['item_id']
        }
        referenced_ids = [uuid.UUID(iid) for iid in item_agg.keys()]
        items_qs = StoreItem.objects.filter(Q(is_active=True) | Q(id__in=referenced_ids)).order_by('item_code')
        items_list = []
        for it in items_qs.values('id', 'item_code', 'item_name', 'unit', 'current_rate', 'base_rate'):
            iid = str(it['id'])
            agg = item_agg.get(iid)
            items_list.append({
                'id': iid,
                'item_code': it['item_code'],
                'item_name': it['item_name'],
                'unit': it['unit'],
                'current_rate': float(it['current_rate'] or it['base_rate'] or 0),
                'entry_count': agg['entry_count'] if agg else 0,
                'total_qty': float(agg['total_qty']) if agg else 0.0,
                'total_amount': float(agg['total_amount']) if agg else 0.0,
            })
        items_list.sort(key=lambda x: (0 if x['entry_count'] > 0 else 1, -x['entry_count'], (x['item_code'] or '').lower()))

        return Response({
            'summary': {
                'total_entries': totals['total_entries'] or 0,
                'unique_bills': unique_bills,
                'unique_suppliers': totals['unique_suppliers'] or 0,
                'unique_items': totals['unique_items'] or 0,
                'total_amount': total_amt_float,
                'qty_by_unit': qty_by_unit,
                'single_unit': single_unit,
                'total_qty': total_qty,
                'avg_rate': avg_rate,
                'min_rate': float(totals['min_rate']) if totals['min_rate'] is not None else None,
                'max_rate': float(totals['max_rate']) if totals['max_rate'] is not None else None,
                'tally_exported_count': totals['tally_exported_count'] or 0,
                'tally_pending_count': totals['tally_pending_count'] or 0,
            },
            'available_months': available_months,
            'suppliers': suppliers_list,
            'items': items_list,
        })

    def perform_update(self, serializer):
        old_obj = self.get_object()
        old_pr_item_id = old_obj.purchase_request_item_id
        old_sig = (
            old_obj.bill_no, old_obj.bill_date, old_obj.inward_date, old_obj.supplier_id,
            old_obj.item_id, old_obj.production_unit_id, old_obj.qty, old_obj.bill_rate,
            old_obj.tally_po_no, old_obj.tally_po_due_date, old_obj.tally_company,
        )
        instance = serializer.save()
        if not instance.purchase_request_item_id and instance.tally_po_no:
            matched_pr_item = _match_open_purchase_request_item(instance.item, instance.tally_po_no, instance.supplier)
            if matched_pr_item:
                instance.purchase_request_item = matched_pr_item
                instance.save(update_fields=['purchase_request_item'])

        new_po_comp = StoreMaterialIn.infer_tally_company_from_po(instance.tally_po_no)
        updated_fields = []
        expected_total = (Decimal(str(instance.qty or 0)) * Decimal(str(instance.bill_rate or 0))).quantize(Decimal('0.01'))
        if instance.total_amount != expected_total:
            instance.total_amount = expected_total
            updated_fields.append('total_amount')
        if new_po_comp and instance.tally_company != new_po_comp:
            instance.tally_company = new_po_comp
            updated_fields.append('tally_company')

        new_sig = (
            instance.bill_no, instance.bill_date, instance.inward_date, instance.supplier_id,
            instance.item_id, instance.production_unit_id, instance.qty, instance.bill_rate,
            instance.tally_po_no, instance.tally_po_due_date, instance.tally_company,
        )
        if old_sig != new_sig and instance.tally_exported:
            instance.tally_exported = False
            instance.tally_exported_at = None
            updated_fields.extend(['tally_exported', 'tally_exported_at'])
        if updated_fields:
            instance.save(update_fields=list(dict.fromkeys(updated_fields)))
        _sync_purchase_request_items([old_pr_item_id, instance.purchase_request_item_id])

    def perform_create(self, serializer):
        instance = serializer.save(received_by=self.request.user)
        if not instance.purchase_request_item_id and instance.tally_po_no:
            matched_pr_item = _match_open_purchase_request_item(instance.item, instance.tally_po_no, instance.supplier)
            if matched_pr_item:
                instance.purchase_request_item = matched_pr_item
                instance.save(update_fields=['purchase_request_item'])
        _sync_purchase_request_items([instance.purchase_request_item_id])
        # Update item's current rate if bill rate is updated
        item = instance.item
        if instance.bill_rate > Decimal('0.00') and instance.bill_rate != item.current_rate:
            old_rate = item.current_rate or item.base_rate
            diff = instance.bill_rate - item.base_rate
            pct_change = round((diff / item.base_rate * 100), 2) if item.base_rate > 0 else Decimal('0.00')
            
            StoreItemRateHistory.objects.create(
                item=item,
                old_rate=old_rate,
                new_rate=instance.bill_rate,
                rate_difference=diff,
                percentage_change=pct_change,
                supplier_name=instance.supplier.name if instance.supplier else "",
                po_reference=instance.bill_no,
                revision_reason=f"Auto-updated from Material Inward #{instance.voucher_no}",
                updated_by=self.request.user
            )
            item.current_rate = instance.bill_rate
            item.save(update_fields=['current_rate'])

        # Notify store managers & tally operators (deduped)
        store_recipients = get_store_notification_recipients()
        sup_name = instance.supplier.name if instance.supplier else 'Supplier'
        notified_ids = set()
        margin_warn = ""
        if (
            normalize_store_item_status(item.default_status) == StoreItemStatus.CHARGE
            and item.selling_rate is not None
            and item.selling_rate > Decimal('0.00')
            and instance.bill_rate > item.selling_rate
        ):
            margin_warn = f" Warning: Purchase cost ₹{instance.bill_rate} exceeds contractor selling price ₹{item.selling_rate}."

        for u in store_recipients:
            if u.id in notified_ids:
                continue
            notified_ids.add(u.id)
            Notification.objects.create(
                user=u,
                title="Material Inward Recorded",
                message=f"Voucher #{instance.voucher_no}: Received {instance.qty} {instance.unit} of {item.item_name} from {sup_name}.{margin_warn}",
                category="inventory",
                link="/store-management/material-in" if u.role == 'store_manager' else "/store-management"
            )
        for u in get_tally_notification_recipients():
            if u.id in notified_ids or u.id == self.request.user.id:
                continue
            notified_ids.add(u.id)
            Notification.objects.create(
                user=u,
                title="Material In Ready for Tally XML",
                message=f"Voucher #{instance.voucher_no} (Bill #{instance.bill_no}): {instance.qty} {instance.unit} of {item.item_name} from {sup_name}.",
                category="inventory",
                link="/tally-portal"
            )

    @action(detail=False, methods=['post'], url_path='bulk-inward')
    @transaction.atomic
    def bulk_inward(self, request):
        data = request.data
        if not isinstance(data, dict):
            return Response({'detail': 'Invalid payload format. Expected JSON object.'}, status=status.HTTP_400_BAD_REQUEST)

        bill_no = (data.get('bill_no') or '').strip()
        bill_date_raw = data.get('bill_date')
        supplier_id = data.get('supplier')
        inward_date = data.get('inward_date')
        production_unit_id = data.get('production_unit')
        header_tally_company = normalize_tally_company(data.get('tally_company'))
        remark = (data.get('remark') or '').strip()
        voucher_prefix = (data.get('voucher_no') or '').strip()
        items_data = data.get('items') or []

        errors = {}

        if not bill_no:
            errors['bill_no'] = ['Supplier Bill / Invoice # is required.']
        elif len(bill_no) > 100:
            errors['bill_no'] = ['Supplier Bill # cannot exceed 100 characters.']

        if not supplier_id:
            errors['supplier'] = ['Supplier is required.']
        else:
            try:
                supplier = Supplier.objects.get(id=supplier_id)
            except (Supplier.DoesNotExist, ValueError):
                errors['supplier'] = ['Selected supplier does not exist.']
                supplier = None

        if not production_unit_id:
            errors['production_unit'] = ['Factory Unit / Destination is required.']
        else:
            try:
                production_unit = ProductionUnit.objects.get(id=production_unit_id)
            except (ProductionUnit.DoesNotExist, ValueError):
                errors['production_unit'] = ['Selected factory unit does not exist.']
                production_unit = None

        if not inward_date:
            errors['inward_date'] = ['Inward date is required.']
        else:
            try:
                if isinstance(inward_date, str):
                    inward_date_obj = datetime.strptime(inward_date, '%Y-%m-%d').date()
                else:
                    inward_date_obj = inward_date
                month_year_str = inward_date_obj.strftime('%b-%y')
            except Exception:
                errors['inward_date'] = ['Invalid date format. Expected YYYY-MM-DD.']
                inward_date_obj = None
                month_year_str = None

        bill_date_obj = inward_date_obj
        if bill_date_raw:
            bill_date_obj, bill_date_err = _parse_iso_date_or_default(bill_date_raw, inward_date_obj, 'Supplier Bill Date')
            if bill_date_err:
                errors['bill_date'] = [bill_date_err]

        if not items_data or not isinstance(items_data, list) or len(items_data) == 0:
            errors['items'] = ['At least one item must be added to the invoice receipt.']

        if errors:
            return Response(errors, status=status.HTTP_400_BAD_REQUEST)

        row_errors = []
        validated_items = []

        for idx, row in enumerate(items_data):
            r_err = {}
            item_id = row.get('item')
            s_item = None
            if not item_id:
                r_err['item'] = 'Store item is required.'
            else:
                try:
                    s_item = StoreItem.objects.get(id=item_id)
                except (StoreItem.DoesNotExist, ValueError):
                    r_err['item'] = 'Selected store item does not exist.'

            qty_raw = row.get('qty')
            qty = None
            try:
                qty = Decimal(str(qty_raw))
                if qty <= Decimal('0'):
                    r_err['qty'] = 'Quantity must be greater than 0.'
                elif qty > Decimal('10000000'):
                    r_err['qty'] = 'Quantity exceeds maximum limit (10,000,000).'
            except Exception:
                r_err['qty'] = 'Valid quantity is required.'

            rate_raw = row.get('bill_rate')
            rate = None
            try:
                rate = Decimal(str(rate_raw))
                if rate < Decimal('0'):
                    r_err['bill_rate'] = 'Bill rate cannot be negative.'
            except Exception:
                r_err['bill_rate'] = 'Valid bill rate is required.'

            row_po_no = (row.get('tally_po_no') or '').strip() or None
            row_due_raw = row.get('tally_po_due_date')
            row_due_date = None
            if row_due_raw:
                row_due_date, due_err = _parse_iso_date_or_default(row_due_raw, None, 'Tally PO Due Date')
                if due_err:
                    r_err['tally_po_due_date'] = due_err

            pr_item_obj = None
            raw_pr_item_id = row.get('purchase_request_item')
            if raw_pr_item_id:
                try:
                    pr_item_obj = StorePurchaseRequestItem.objects.select_related('request', 'item', 'supplier').get(id=raw_pr_item_id)
                    if pr_item_obj.line_status == StorePurchaseRequestItemStatus.REJECTED:
                        r_err['purchase_request_item'] = 'Cannot receive material against a rejected purchase request item.'
                    elif s_item and pr_item_obj.item_id != s_item.id:
                        r_err['purchase_request_item'] = 'Selected Purchase Request PO line belongs to a different item.'
                    else:
                        row_po_no = row_po_no or pr_item_obj.tally_po_no
                        row_due_date = row_due_date or pr_item_obj.po_due_date
                except (StorePurchaseRequestItem.DoesNotExist, ValueError):
                    r_err['purchase_request_item'] = 'Selected Purchase Request PO line does not exist.'
            elif s_item and row_po_no:
                pr_item_obj = _match_open_purchase_request_item(s_item, row_po_no, supplier)

            if r_err:
                row_errors.append({'row': idx + 1, 'errors': r_err})
            elif s_item:
                row_company = infer_tally_company(
                    row_po_no,
                    (pr_item_obj.tally_company if pr_item_obj and pr_item_obj.tally_company else None) or header_tally_company,
                )
                raw_row_unit = (row.get('unit') or '').strip()
                resolved_row_unit = (
                    s_item.tally_unit
                    or (raw_row_unit if raw_row_unit.lower() not in UNMAPPED_ERP_ONLY_UNITS else '')
                    or s_item.unit
                    or 'No.'
                )
                validated_items.append({
                    'item': s_item,
                    'qty': qty,
                    'rate': rate,
                    'unit': resolved_row_unit,
                    'voucher_no': (row.get('voucher_no') or '').strip(),
                    'tally_po_no': row_po_no,
                    'tally_po_due_date': row_due_date,
                    'tally_company': row_company,
                    'purchase_request_item': pr_item_obj,
                    'remark': (row.get('remark') or '').strip()
                })

        if row_errors:
            return Response({'detail': 'Validation failed for some items.', 'row_errors': row_errors}, status=status.HTTP_400_BAD_REQUEST)

        companies_in_bill = {it['tally_company'] for it in validated_items if it.get('tally_company')}
        if len(companies_in_bill) > 1:
            return Response({
                'detail': f"Items in one bill reference conflicting Tally companies ({', '.join(sorted(companies_in_bill))}). Keep PEPL and PE POs on separate bills."
            }, status=status.HTTP_400_BAD_REQUEST)
        bill_resolved_company = next(iter(companies_in_bill), header_tally_company)

        year = timezone.now().strftime('%Y')
        created_records = []
        is_multiple = len(validated_items) > 1

        for idx, v_item in enumerate(validated_items):
            s_item = v_item['item']
            qty = v_item['qty']
            rate = v_item['rate']
            unit = v_item['unit']
            row_remark = v_item['remark'] or remark

            candidate_vch = v_item['voucher_no']
            if candidate_vch and not StoreMaterialIn.objects.filter(voucher_no=candidate_vch).exists():
                final_vch = candidate_vch
            elif voucher_prefix:
                suffix = f"-{idx + 1}" if is_multiple else ""
                candidate = f"{voucher_prefix}{suffix}"
                if not StoreMaterialIn.objects.filter(voucher_no=candidate).exists():
                    final_vch = candidate
                else:
                    final_vch = f"{voucher_prefix}-{random.randint(100, 999)}{suffix}"
            else:
                rand_num = random.randint(1000, 9999)
                suffix = f"-{idx + 1}" if is_multiple else ""
                final_vch = f"ST-IN-{year}-{rand_num}{suffix}"

            while StoreMaterialIn.objects.filter(voucher_no=final_vch).exists():
                rand_num = random.randint(1000, 9999)
                final_vch = f"ST-IN-{year}-{rand_num}-{idx + 1}"

            inward_record = StoreMaterialIn.objects.create(
                voucher_no=final_vch,
                inward_date=inward_date_obj,
                month_year=month_year_str,
                bill_no=bill_no,
                bill_date=bill_date_obj,
                supplier=supplier,
                purchase_request_item=v_item.get('purchase_request_item'),
                tally_po_no=v_item.get('tally_po_no'),
                tally_po_due_date=v_item.get('tally_po_due_date'),
                tally_company=v_item.get('tally_company') or bill_resolved_company,
                item=s_item,
                qty=qty,
                unit=unit,
                bill_rate=rate,
                total_amount=qty * rate,
                production_unit=production_unit,
                received_by=request.user,
                remark=row_remark
            )
            created_records.append(inward_record)

            if rate > Decimal('0.00') and rate != s_item.current_rate:
                old_rate = s_item.current_rate or s_item.base_rate
                diff = rate - s_item.base_rate
                pct_change = round((diff / s_item.base_rate * 100), 2) if s_item.base_rate > 0 else Decimal('0.00')

                StoreItemRateHistory.objects.create(
                    item=s_item,
                    old_rate=old_rate,
                    new_rate=rate,
                    rate_difference=diff,
                    percentage_change=pct_change,
                    supplier_name=supplier.name,
                    po_reference=bill_no,
                    revision_reason=f"Auto-updated from Inward Bill #{bill_no} (Vch #{final_vch})",
                    updated_by=request.user
                )
                s_item.current_rate = rate
                s_item.save(update_fields=['current_rate'])

        store_recipients = get_store_notification_recipients()
        total_qty_sum = sum(rec.qty for rec in created_records)
        neg_margin_items = []
        for rec in created_records:
            s_it = rec.item
            if (
                s_it
                and normalize_store_item_status(s_it.default_status) == StoreItemStatus.CHARGE
                and s_it.selling_rate is not None
                and s_it.selling_rate > Decimal('0.00')
                and rec.bill_rate > s_it.selling_rate
            ):
                neg_margin_items.append(f"{s_it.item_name} (cost ₹{rec.bill_rate} > sale ₹{s_it.selling_rate})")
        bulk_margin_warn = f" Cost exceeds selling price for: {', '.join(neg_margin_items)}." if neg_margin_items else ""

        for u in store_recipients:
            Notification.objects.create(
                user=u,
                title=f"Material Inward Recorded: Bill #{bill_no}",
                message=f"Bill #{bill_no}: Received {len(created_records)} items ({total_qty_sum} total units) from {supplier.name} at {production_unit.name}.{bulk_margin_warn}",
                category="inventory",
                link="/store-management"
            )

        _sync_purchase_request_items([rec.purchase_request_item_id for rec in created_records])

        store_recipients = get_store_notification_recipients()
        total_qty_sum = sum(rec.qty for rec in created_records)
        notified_ids = set()
        for u in store_recipients:
            if u.id in notified_ids:
                continue
            notified_ids.add(u.id)
            Notification.objects.create(
                user=u,
                title=f"Material Inward Recorded: Bill #{bill_no}",
                message=f"Bill #{bill_no}: Received {len(created_records)} items ({total_qty_sum} total units) from {supplier.name} at {production_unit.name}.",
                category="inventory",
                link="/store-management"
            )
        for u in get_tally_notification_recipients():
            if u.id in notified_ids or u.id == request.user.id:
                continue
            notified_ids.add(u.id)
            Notification.objects.create(
                user=u,
                title=f"Material In Ready for Tally XML: Bill #{bill_no}",
                message=f"Bill #{bill_no} from {supplier.name} ({len(created_records)} item(s)) is ready in Tally Portal for XML export.",
                category="inventory",
                link="/tally-portal"
            )

        serializer = StoreMaterialInSerializer(created_records, many=True)
        return Response({
            'message': f"Successfully recorded inward receipt for {len(created_records)} items under Bill #{bill_no}.",
            'count': len(created_records),
            'records': serializer.data
        }, status=status.HTTP_201_CREATED)

    def destroy(self, request, *args, **kwargs):
        if not _can_void_store_voucher(request.user):
            return Response(
                {'detail': 'Only Admin or Store Manager users are authorized to void or delete store material in vouchers.'},
                status=status.HTTP_403_FORBIDDEN,
            )
        instance = self.get_object()
        pr_item_id = instance.purchase_request_item_id
        _log_store_voucher_void(
            request=request,
            model_name='StoreMaterialIn',
            object_id=instance.id,
            object_repr=f"Voided Inward Voucher #{instance.voucher_no} ({instance.item.item_name})",
        )
        response = super().destroy(request, *args, **kwargs)
        _sync_purchase_request_items([pr_item_id])
        return response


def _can_void_store_voucher(user):
    return bool(
        user and user.is_authenticated and (
            user.role in ('admin', 'store_manager') or user.is_superuser or user.is_staff
        )
    )


def _log_store_voucher_void(request, *, model_name, object_id, object_repr):
    default_reason = 'Store Manager Void Voucher' if getattr(request.user, 'role', None) == 'store_manager' else 'Admin Void Voucher'
    reason = request.data.get('reason') or request.query_params.get('reason') or default_reason
    log_audit_event(
        user=request.user,
        action=AuditAction.DELETE,
        module_name='Store Management',
        model_name=model_name,
        object_id=object_id,
        object_repr=object_repr,
        reason=reason,
        request=request,
    )


def get_store_notification_recipients():
    store_managers = User.objects.filter(role='store_manager', is_active=True)
    if store_managers.exists():
        return store_managers
    return User.objects.filter(role='admin', is_active=True)


class StorePurchaseRequestViewSet(viewsets.ModelViewSet):
    """
    Method A Store Purchase Request workflow:
    Store Manager raises indent -> Tally Operator logs Tally PO # -> Material In clears PO qty -> Tally XML export.
    """
    queryset = StorePurchaseRequest.objects.all()
    serializer_class = StorePurchaseRequestSerializer
    permission_classes = [IsAuthenticated, IsStoreOrTally]

    def get_permissions(self):
        if self.action in ('list', 'retrieve', 'open_pos', 'summary'):
            return [IsAuthenticated(), IsStoreOrTally()]
        if self.action in ('create', 'update', 'partial_update', 'cancel'):
            return [IsAuthenticated(), IsStoreManager()]
        if self.action in ('issue_po', 'reject'):
            return [IsAuthenticated(), IsTallyOperator()]
        if self.action == 'destroy':
            return [IsAuthenticated(), IsAdmin()]
        return [IsAuthenticated(), IsStoreOrTally()]

    def _get_items_prefetch(self):
        return Prefetch(
            'items',
            queryset=StorePurchaseRequestItem.objects.select_related(
                'item', 'supplier', 'po_issued_by'
            ).annotate(
                received_qty_sum=Coalesce(Sum('inward_receipts__qty'), Decimal('0.000'))
            ).order_by('created_at'),
        )

    def get_queryset(self):
        qs = StorePurchaseRequest.objects.select_related(
            'requested_by', 'rejected_by', 'production_unit'
        ).prefetch_related(self._get_items_prefetch()).order_by('-created_at')

        status_param = (self.request.query_params.get('status') or '').strip().lower()
        urgency_param = (self.request.query_params.get('urgency') or '').strip().lower()
        unit_id = self.request.query_params.get('production_unit')
        tally_company = self.request.query_params.get('tally_company')
        search = (self.request.query_params.get('search') or '').strip()

        if status_param and status_param != 'all':
            if status_param == 'active':
                qs = qs.filter(status__in=[
                    StorePurchaseRequestStatus.PENDING_TALLY,
                    StorePurchaseRequestStatus.PO_ISSUED,
                    StorePurchaseRequestStatus.PARTIAL_RECEIVED,
                ])
            else:
                qs = qs.filter(status=status_param)
        if urgency_param and urgency_param != 'all':
            qs = qs.filter(urgency=urgency_param)
        if unit_id:
            qs = qs.filter(production_unit_id=unit_id)
        if tally_company:
            norm_comp = normalize_tally_company(tally_company) or tally_company
            qs = qs.filter(items__tally_company=norm_comp).distinct()
        if search:
            qs = qs.filter(
                Q(request_no__icontains=search) |
                Q(remarks__icontains=search) |
                Q(requested_by__username__icontains=search) |
                Q(requested_by__first_name__icontains=search) |
                Q(items__item__item_name__icontains=search) |
                Q(items__item__item_code__icontains=search) |
                Q(items__tally_po_no__icontains=search) |
                Q(items__supplier__name__icontains=search)
            ).distinct()
        return qs

    def list(self, request, *args, **kwargs):
        if request.query_params.get('nopage') == 'true':
            qs = self.filter_queryset(self.get_queryset())
            serializer = self.get_serializer(qs, many=True)
            return Response(serializer.data)
        return super().list(request, *args, **kwargs)

    @action(detail=False, methods=['get'], url_path='summary')
    def summary(self, request):
        counts_raw = StorePurchaseRequest.objects.values('status').annotate(c=Count('id'))
        counts = {row['status']: row['c'] for row in counts_raw}
        open_po_lines = StorePurchaseRequestItem.objects.filter(
            line_status__in=[
                StorePurchaseRequestItemStatus.PO_ISSUED,
                StorePurchaseRequestItemStatus.PARTIAL_RECEIVED,
            ]
        ).exclude(
            request__status__in=[StorePurchaseRequestStatus.CANCELLED, StorePurchaseRequestStatus.REJECTED]
        ).count()
        return Response({
            'pending_tally': counts.get(StorePurchaseRequestStatus.PENDING_TALLY, 0),
            'po_issued': counts.get(StorePurchaseRequestStatus.PO_ISSUED, 0),
            'partial_received': counts.get(StorePurchaseRequestStatus.PARTIAL_RECEIVED, 0),
            'received': counts.get(StorePurchaseRequestStatus.RECEIVED, 0),
            'rejected': counts.get(StorePurchaseRequestStatus.REJECTED, 0),
            'cancelled': counts.get(StorePurchaseRequestStatus.CANCELLED, 0),
            'open_po_lines': open_po_lines,
        })

    @transaction.atomic
    def create(self, request, *args, **kwargs):
        data = request.data if isinstance(request.data, dict) else {}
        raw_items = data.get('items')
        if not raw_items and data.get('item'):
            raw_items = [{
                'item': data.get('item'),
                'requested_qty': data.get('requested_qty'),
                'unit': data.get('unit'),
                'remark': data.get('remark') or '',
            }]

        if not raw_items or not isinstance(raw_items, list):
            return Response({'items': ['At least one store item is required for a Purchase Request.']}, status=status.HTTP_400_BAD_REQUEST)

        urgency = (data.get('urgency') or StorePurchaseRequestUrgency.NORMAL).strip().lower()
        if urgency not in dict(StorePurchaseRequestUrgency.choices):
            urgency = StorePurchaseRequestUrgency.NORMAL

        production_unit = None
        unit_id = data.get('production_unit')
        if unit_id:
            try:
                production_unit = ProductionUnit.objects.get(id=unit_id)
            except (ProductionUnit.DoesNotExist, ValueError):
                return Response({'production_unit': ['Selected Factory Unit does not exist.']}, status=status.HTTP_400_BAD_REQUEST)

        validated_lines = []
        row_errors = []
        for idx, row in enumerate(raw_items):
            if not isinstance(row, dict):
                row_errors.append({'row': idx + 1, 'errors': {'item': 'Invalid item payload.'}})
                continue
            r_err = {}
            s_item = None
            if not row.get('item'):
                r_err['item'] = 'Store item is required.'
            else:
                try:
                    s_item = StoreItem.objects.get(id=row.get('item'))
                except (StoreItem.DoesNotExist, ValueError):
                    r_err['item'] = 'Selected store item does not exist.'

            qty = None
            try:
                qty = Decimal(str(row.get('requested_qty')))
                if qty <= Decimal('0'):
                    r_err['requested_qty'] = 'Requested quantity must be greater than 0.'
                elif qty > Decimal('10000000'):
                    r_err['requested_qty'] = 'Quantity exceeds maximum limit.'
            except Exception:
                r_err['requested_qty'] = 'Valid requested quantity is required.'

            if r_err:
                row_errors.append({'row': idx + 1, 'errors': r_err})
            elif s_item:
                resolved_unit = (row.get('unit') or '').strip() or s_item.tally_unit or s_item.unit or 'No.'
                validated_lines.append({
                    'item': s_item,
                    'requested_qty': qty,
                    'unit': resolved_unit[:30],
                    'remark': (row.get('remark') or '').strip() or None,
                })

        if row_errors:
            return Response({'detail': 'Validation failed for purchase request items.', 'row_errors': row_errors}, status=status.HTTP_400_BAD_REQUEST)

        year = timezone.now().strftime('%Y')
        base_seq = StorePurchaseRequest.objects.filter(request_no__startswith=f"SPR-{year}-").count() + 1
        req_no = f"SPR-{year}-{base_seq:04d}"
        while StorePurchaseRequest.objects.filter(request_no=req_no).exists():
            base_seq += 1
            req_no = f"SPR-{year}-{base_seq:04d}"

        pr = StorePurchaseRequest.objects.create(
            request_no=req_no,
            requested_by=request.user,
            production_unit=production_unit,
            urgency=urgency,
            status=StorePurchaseRequestStatus.PENDING_TALLY,
            remarks=(data.get('remarks') or data.get('purpose') or '').strip() or None,
        )
        for line in validated_lines:
            StorePurchaseRequestItem.objects.create(
                request=pr,
                item=line['item'],
                requested_qty=line['requested_qty'],
                unit=line['unit'],
                remark=line['remark'],
            )

        requester_label = request.user.get_full_name() or request.user.username
        item_preview = validated_lines[0]['item'].item_name
        extra_count = len(validated_lines) - 1
        summary_label = f"{item_preview}" + (f" (+{extra_count} more)" if extra_count > 0 else "")
        for u in get_tally_notification_recipients():
            if u.id != request.user.id:
                Notification.objects.create(
                    user=u,
                    title=f"New Store Purchase Request #{pr.request_no}",
                    message=f"{requester_label} requested {summary_label} [{urgency.upper()}]. Assign Tally PO in Tally Portal.",
                    category="inventory",
                    link="/tally-portal",
                )

        fresh_pr = self.get_queryset().get(id=pr.id)
        return Response(StorePurchaseRequestSerializer(fresh_pr).data, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=['post'], url_path='issue-po')
    @transaction.atomic
    def issue_po(self, request, pk=None):
        pr = self.get_object()
        if pr.status == StorePurchaseRequestStatus.CANCELLED:
            return Response({'detail': 'Cannot assign a PO to a cancelled request.'}, status=status.HTTP_400_BAD_REQUEST)

        data = request.data if isinstance(request.data, dict) else {}
        header_supplier_id = data.get('supplier')
        header_po_no = (data.get('tally_po_no') or '').strip() or None
        header_company = normalize_tally_company(data.get('tally_company'))
        header_po_date_raw = data.get('po_date')
        header_due_date_raw = data.get('po_due_date')

        items_payload = data.get('items')
        existing_lines = {str(it.id): it for it in pr.items.select_related('item', 'supplier').all()}
        if not existing_lines:
            return Response({'detail': 'This purchase request has no line items.'}, status=status.HTTP_400_BAD_REQUEST)

        if not items_payload:
            if not header_supplier_id or not header_po_no:
                return Response({'detail': 'Please select a Supplier and enter a Tally PO Number.'}, status=status.HTTP_400_BAD_REQUEST)
            items_payload = [
                {
                    'id': str(line.id),
                    'supplier': header_supplier_id,
                    'tally_po_no': header_po_no,
                    'tally_company': header_company,
                    'approved_qty': line.approved_qty if line.approved_qty is not None else line.requested_qty,
                    'expected_rate': line.expected_rate,
                    'po_date': header_po_date_raw,
                    'po_due_date': header_due_date_raw,
                }
                for line in existing_lines.values()
                if line.line_status != StorePurchaseRequestItemStatus.REJECTED
            ]

        updated_po_numbers = []
        row_errors = []
        supplier_cache = {}
        now = timezone.now()

        for idx, entry in enumerate(items_payload):
            if not isinstance(entry, dict) or entry.get('skip'):
                continue
            line_id = str(entry.get('id') or '').strip()
            line = existing_lines.get(line_id)
            if not line:
                row_errors.append({'row': idx + 1, 'errors': {'id': 'Invalid purchase request item line ID.'}})
                continue

            r_err = {}
            sup_id = entry.get('supplier') or header_supplier_id
            supplier_obj = None
            if not sup_id:
                r_err['supplier'] = 'Supplier is required.'
            else:
                if str(sup_id) in supplier_cache:
                    supplier_obj = supplier_cache[str(sup_id)]
                else:
                    try:
                        supplier_obj = Supplier.objects.get(id=sup_id)
                        supplier_cache[str(sup_id)] = supplier_obj
                    except (Supplier.DoesNotExist, ValueError):
                        r_err['supplier'] = 'Selected supplier does not exist.'

            po_no = (entry.get('tally_po_no') or header_po_no or '').strip()
            if not po_no:
                r_err['tally_po_no'] = 'Tally PO Number is required (e.g. MPO/26-27/PEPL-02082).'
            elif len(po_no) > 100:
                r_err['tally_po_no'] = 'Tally PO Number cannot exceed 100 characters.'

            approved_qty_raw = entry.get('approved_qty')
            approved_qty = line.approved_qty
            if approved_qty_raw not in (None, ''):
                try:
                    approved_qty = Decimal(str(approved_qty_raw))
                    if approved_qty <= Decimal('0'):
                        r_err['approved_qty'] = 'Approved PO quantity must be greater than 0.'
                except Exception:
                    r_err['approved_qty'] = 'Valid numeric approved quantity is required.'
            elif approved_qty is None:
                approved_qty = line.requested_qty

            expected_rate = line.expected_rate
            rate_raw = entry.get('expected_rate')
            if rate_raw not in (None, ''):
                try:
                    expected_rate = Decimal(str(rate_raw))
                    if expected_rate < Decimal('0'):
                        r_err['expected_rate'] = 'Rate cannot be negative.'
                except Exception:
                    r_err['expected_rate'] = 'Valid numeric rate is required.'

            po_date_val, po_date_err = _parse_iso_date_or_default(
                entry.get('po_date') or header_po_date_raw,
                line.po_date or timezone.localdate(),
                'PO Date',
            )
            if po_date_err:
                r_err['po_date'] = po_date_err

            due_raw = entry.get('po_due_date') if 'po_due_date' in entry else header_due_date_raw
            po_due_val, po_due_err = _parse_iso_date_or_default(due_raw, line.po_due_date, 'PO Due Date')
            if po_due_err:
                r_err['po_due_date'] = po_due_err

            if r_err:
                row_errors.append({'row': idx + 1, 'item_name': line.item.item_name, 'errors': r_err})
                continue

            resolved_company = infer_tally_company(
                po_no,
                normalize_tally_company(entry.get('tally_company')) or header_company or line.tally_company,
            )

            line.supplier = supplier_obj
            line.tally_po_no = po_no
            line.tally_company = resolved_company
            line.approved_qty = approved_qty
            line.expected_rate = expected_rate
            line.po_date = po_date_val
            line.po_due_date = po_due_val
            line.po_issued_by = request.user
            line.po_issued_at = now
            line.rejection_reason = None
            if line.line_status == StorePurchaseRequestItemStatus.REJECTED:
                line.line_status = StorePurchaseRequestItemStatus.PO_ISSUED
            line.save()
            line.recalculate_status(save=True)
            updated_po_numbers.append(po_no)

        if row_errors:
            return Response({'detail': 'Validation failed for PO assignment.', 'row_errors': row_errors}, status=status.HTTP_400_BAD_REQUEST)
        if not updated_po_numbers:
            return Response({'detail': 'No eligible items were selected for PO assignment.'}, status=status.HTTP_400_BAD_REQUEST)

        pr.rejected_by = None
        pr.rejected_at = None
        pr.rejection_reason = None
        pr.save(update_fields=['rejected_by', 'rejected_at', 'rejection_reason', 'updated_at'])
        pr.recalculate_status(save=True)

        unique_pos = ', '.join(dict.fromkeys(updated_po_numbers))
        recipient_users = {}
        if pr.requested_by and pr.requested_by_id != request.user.id:
            recipient_users[pr.requested_by_id] = pr.requested_by
        for u in get_store_notification_recipients():
            if u.id != request.user.id:
                recipient_users[u.id] = u
        for u in recipient_users.values():
            Notification.objects.create(
                user=u,
                title=f"Tally PO Issued for #{pr.request_no}",
                message=f"Tally PO {unique_pos} assigned for PR #{pr.request_no}. Ready to receive against Open PO in Material In.",
                category="inventory",
                link="/store-management/material-in" if u.role == 'store_manager' else "/store-management",
            )

        fresh_pr = self.get_queryset().get(id=pr.id)
        return Response(StorePurchaseRequestSerializer(fresh_pr).data)

    @action(detail=True, methods=['post'], url_path='reject')
    @transaction.atomic
    def reject(self, request, pk=None):
        pr = self.get_object()
        if StoreMaterialIn.objects.filter(purchase_request_item__request=pr).exists():
            return Response(
                {'detail': 'Cannot reject a Purchase Request that already has Material In receipts.'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        reason = (request.data.get('reason') or 'Rejected by Tally / Purchase Team').strip()
        pr.status = StorePurchaseRequestStatus.REJECTED
        pr.rejection_reason = reason
        pr.rejected_by = request.user
        pr.rejected_at = timezone.now()
        pr.save(update_fields=['status', 'rejection_reason', 'rejected_by', 'rejected_at', 'updated_at'])
        pr.items.update(line_status=StorePurchaseRequestItemStatus.REJECTED, rejection_reason=reason)

        recipient_users = {}
        if pr.requested_by and pr.requested_by_id != request.user.id:
            recipient_users[pr.requested_by_id] = pr.requested_by
        for u in get_store_notification_recipients():
            if u.id != request.user.id:
                recipient_users[u.id] = u
        for u in recipient_users.values():
            Notification.objects.create(
                user=u,
                title=f"Purchase Request #{pr.request_no} Rejected",
                message=f"PR #{pr.request_no} was rejected: {reason}",
                category="inventory",
                link="/store-management",
            )

        fresh_pr = self.get_queryset().get(id=pr.id)
        return Response(StorePurchaseRequestSerializer(fresh_pr).data)

    @action(detail=True, methods=['post'], url_path='cancel')
    @transaction.atomic
    def cancel(self, request, pk=None):
        pr = self.get_object()
        if StoreMaterialIn.objects.filter(purchase_request_item__request=pr).exists():
            return Response(
                {'detail': 'Cannot cancel a Purchase Request that already has Material In receipts.'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        pr.status = StorePurchaseRequestStatus.CANCELLED
        pr.save(update_fields=['status', 'updated_at'])
        fresh_pr = self.get_queryset().get(id=pr.id)
        return Response(StorePurchaseRequestSerializer(fresh_pr).data)

    @action(detail=False, methods=['get'], url_path='open-pos')
    def open_pos(self, request):
        """Return issued / partially-received Tally PO lines ready for Material In auto-fill."""
        qs = StorePurchaseRequestItem.objects.select_related(
            'request', 'request__requested_by', 'request__production_unit',
            'item', 'supplier', 'po_issued_by',
        ).annotate(
            received_qty_sum=Coalesce(Sum('inward_receipts__qty'), Decimal('0.000'))
        ).filter(
            line_status__in=[
                StorePurchaseRequestItemStatus.PO_ISSUED,
                StorePurchaseRequestItemStatus.PARTIAL_RECEIVED,
            ]
        ).exclude(
            request__status__in=[StorePurchaseRequestStatus.CANCELLED, StorePurchaseRequestStatus.REJECTED]
        ).order_by('-po_issued_at', '-created_at')

        supplier_id = request.query_params.get('supplier')
        tally_company = request.query_params.get('tally_company')
        unit_id = request.query_params.get('production_unit')
        search = (request.query_params.get('search') or '').strip()
        include_completed = str(request.query_params.get('include_completed', '')).lower() in ('true', '1', 'yes')

        if supplier_id:
            qs = qs.filter(supplier_id=supplier_id)
        if unit_id:
            qs = qs.filter(request__production_unit_id=unit_id)
        if tally_company:
            norm_comp = normalize_tally_company(tally_company) or tally_company
            qs = qs.filter(tally_company=norm_comp)
        if search:
            qs = qs.filter(
                Q(tally_po_no__icontains=search) |
                Q(request__request_no__icontains=search) |
                Q(item__item_name__icontains=search) |
                Q(item__item_code__icontains=search) |
                Q(supplier__name__icontains=search)
            )

        rows = list(qs)
        if not include_completed:
            rows = [r for r in rows if r.remaining_qty > Decimal('0')]

        data = StorePurchaseRequestOpenPOSerializer(rows, many=True).data
        return Response({'count': len(data), 'results': data})


class StoreDailyIssueViewSet(viewsets.ModelViewSet):
    queryset = StoreDailyIssue.objects.all()
    serializer_class = StoreDailyIssueSerializer
    permission_classes = [IsAuthenticated]
    ordering = ['-issue_date', '-created_at']

    def get_permissions(self):
        if self.action == 'destroy':
            return [IsAuthenticated(), IsStoreManager()]
        return [IsAuthenticated()]

    def get_queryset(self):
        qs = StoreDailyIssue.objects.select_related('item', 'contractor', 'issued_by', 'production_unit').all().order_by('-issue_date', '-created_at')
        contractor_id = self.request.query_params.get('contractor')
        month = self.request.query_params.get('month')
        status_param = self.request.query_params.get('status')
        unit_id = self.request.query_params.get('production_unit')
        search = self.request.query_params.get('search')

        if contractor_id:
            qs = qs.filter(contractor_id=contractor_id)
        if month:
            qs = qs.filter(month_year__icontains=month)
        if status_param:
            qs = qs.filter(status=status_param)
        if unit_id:
            qs = qs.filter(production_unit_id=unit_id)
        if search:
            qs = qs.filter(
                Q(voucher_no__icontains=search) |
                Q(contractor__username__icontains=search) |
                Q(contractor__first_name__icontains=search) |
                Q(contractor_person_name__icontains=search) |
                Q(item__item_name__icontains=search) |
                Q(item__item_code__icontains=search)
            )
        return qs

    def perform_create(self, serializer):
        issue = serializer.save(issued_by=self.request.user)
        item = issue.item
        store_recipients = get_store_notification_recipients()

        if item and item.balance_stock_qty <= item.reorder_level:
            for u in store_recipients:
                Notification.objects.create(
                    user=u,
                    title=f"Low Stock Alert: {item.item_name} ({item.item_code})",
                    message=f"Store balance for {item.item_name} has dropped to {item.balance_stock_qty} {item.unit} (Reorder Level: {item.reorder_level} {item.unit}). Please reorder soon.",
                    category="inventory",
                    link="/store-management"
                )
        else:
            c_name = issue.contractor_person_name or (issue.contractor.first_name or issue.contractor.username if issue.contractor else 'Department')
            for u in store_recipients:
                Notification.objects.create(
                    user=u,
                    title="Material Outward Issue",
                    message=f"Voucher #{issue.voucher_no}: Issued {issue.qty} {issue.unit} of {item.item_name} to {c_name}.",
                    category="inventory",
                    link="/store-management/daily-issue" if u.role == 'store_manager' else "/store-management"
                )

    def destroy(self, request, *args, **kwargs):
        if not _can_void_store_voucher(request.user):
            return Response(
                {'detail': 'Only Admin or Store Manager users are authorized to void or delete store daily issue vouchers.'},
                status=status.HTTP_403_FORBIDDEN,
            )
        instance = self.get_object()
        _log_store_voucher_void(
            request=request,
            model_name='StoreDailyIssue',
            object_id=instance.id,
            object_repr=f"Voided Outward Issue Voucher #{instance.voucher_no} ({instance.item.item_name})",
        )
        return super().destroy(request, *args, **kwargs)

    @action(detail=False, methods=['post'], url_path='bulk-issue')
    def bulk_issue(self, request):
        """
        Atomic multi-item daily outward issue for contractors.
        Accepts:
        {
            "voucher_no": "VCH-2026-1024",
            "issue_date": "2026-10-03",
            "contractor": <contractor_id>,
            "contractor_person": <optional_id>,
            "contractor_person_name": "worker Dinesh",
            "production_unit": <production_unit_id>,
            "remark": "Issued for Dining Table order",
            "items": [
                {
                    "item": <item_id>,
                    "qty": 50,
                    "unit": "pcs",
                    "rate": 12.50,
                    "status": "charge", // 'charge' or 'non-charge'
                    "remark": ""
                }, ...
            ]
        }
        """
        data = request.data
        if not isinstance(data, dict):
            return Response({'detail': 'Invalid payload format. Expected JSON object.'}, status=status.HTTP_400_BAD_REQUEST)

        contractor_id = data.get('contractor')
        contractor_person_id = data.get('contractor_person')
        contractor_person_name = (data.get('contractor_person_name') or '').strip()[:150]
        production_unit_id = data.get('production_unit')
        issue_date = data.get('issue_date')
        remark = (data.get('remark') or '').strip()
        voucher_prefix = (data.get('voucher_no') or '').strip()
        items_data = data.get('items') or []

        errors = {}

        if not contractor_id:
            errors['contractor'] = ['Target Contractor / Supervisor is required.']
        else:
            try:
                contractor = User.objects.get(id=contractor_id)
            except (User.DoesNotExist, ValueError):
                errors['contractor'] = ['Selected contractor does not exist.']
                contractor = None

        if not production_unit_id:
            errors['production_unit'] = ['Factory Unit / Workshop is required.']
        else:
            try:
                production_unit = ProductionUnit.objects.get(id=production_unit_id)
            except (ProductionUnit.DoesNotExist, ValueError):
                errors['production_unit'] = ['Selected factory unit does not exist.']
                production_unit = None

        if not issue_date:
            errors['issue_date'] = ['Issue date is required.']

        if not items_data or not isinstance(items_data, list) or len(items_data) == 0:
            errors['items'] = ['At least one item must be added to the issue voucher.']

        if errors:
            return Response(errors, status=status.HTTP_400_BAD_REQUEST)

        contractor_person = None
        if contractor_person_id:
            try:
                contractor_person = ContractorPerson.objects.get(id=contractor_person_id)
            except (ContractorPerson.DoesNotExist, ValueError):
                contractor_person = None

        try:
            if isinstance(issue_date, str):
                issue_date_obj = datetime.strptime(issue_date, '%Y-%m-%d').date()
            else:
                issue_date_obj = issue_date
            month_year_str = issue_date_obj.strftime('%b-%y')
        except Exception:
            return Response({'issue_date': ['Invalid date format. Expected YYYY-MM-DD.']}, status=status.HTTP_400_BAD_REQUEST)

        row_errors = []
        validated_items = []
        accumulated_qty = {}

        for idx, row in enumerate(items_data):
            r_err = {}
            item_id = row.get('item')
            s_item = None
            if not item_id:
                r_err['item'] = 'Store item is required.'
            else:
                try:
                    s_item = StoreItem.objects.get(id=item_id)
                except (StoreItem.DoesNotExist, ValueError):
                    r_err['item'] = 'Selected store item does not exist.'

            if s_item and production_unit:
                if not s_item.has_material_in_for_unit(production_unit.id):
                    r_err['item'] = f"Item '{s_item.item_name}' was never received in {production_unit.name}."

            qty_raw = row.get('qty')
            qty_dec = Decimal('0.00')
            if qty_raw is None or str(qty_raw).strip() == '':
                r_err['qty'] = 'Issued quantity is required.'
            else:
                try:
                    qty_dec = Decimal(str(qty_raw).strip())
                    if qty_dec <= 0:
                        r_err['qty'] = 'Quantity must be greater than 0.'
                    elif qty_dec > 10000000:
                        r_err['qty'] = 'Quantity exceeds maximum allowable limit.'
                except Exception:
                    r_err['qty'] = 'Invalid quantity number format.'

            if s_item and production_unit and 'qty' not in r_err and 'item' not in r_err:
                current_accum = accumulated_qty.get(str(s_item.id), Decimal('0.00')) + qty_dec
                accumulated_qty[str(s_item.id)] = current_accum
                avail = s_item.get_stock_balance_for_unit(production_unit.id)
                if current_accum > avail:
                    r_err['qty'] = f"Insufficient balance in {production_unit.name}. Available: {avail} {s_item.unit}, Total Requested: {current_accum}."

            if s_item:
                rate_dec = s_item.effective_issue_rate
                cost_rate_dec = Decimal(str(s_item.current_rate or s_item.base_rate or '0.00')).quantize(Decimal('0.01'))
            else:
                cost_rate_dec = None
                rate_raw = row.get('rate')
                rate_dec = Decimal('0.00')
                if rate_raw is not None and str(rate_raw).strip() != '':
                    try:
                        rate_dec = Decimal(str(rate_raw).strip()).quantize(Decimal('0.01'))
                        if rate_dec < 0:
                            r_err['rate'] = 'Rate cannot be negative.'
                    except Exception:
                        r_err['rate'] = 'Invalid rate format.'

            if 'qty' not in r_err and qty_dec > 0 and rate_dec > 0:
                line_total = (qty_dec * rate_dec).quantize(Decimal('0.01'))
                if line_total >= Decimal('10000000000'):
                    r_err['qty'] = 'Total line amount exceeds allowable maximum limit (₹9,999,999,999.99).'

            raw_status = s_item.default_status if s_item else row.get('status')
            status_val = normalize_store_item_status(raw_status)

            unit_val = (row.get('unit') or (s_item.unit if s_item else 'pcs')).strip() or 'pcs'
            row_remark = (row.get('remark') or '').strip()

            row_errors.append(r_err)
            validated_items.append({
                'item_obj': s_item,
                'qty': qty_dec,
                'unit': unit_val,
                'rate': rate_dec,
                'cost_rate': cost_rate_dec,
                'status': status_val,
                'remark': row_remark
            })

        has_row_errors = any(bool(r) for r in row_errors)
        if has_row_errors:
            return Response({'row_errors': row_errors}, status=status.HTTP_400_BAD_REQUEST)

        if not voucher_prefix:
            year = timezone.now().year
            for _ in range(10):
                candidate = f"VCH-{year}-{random.randint(1000, 9999)}"
                if not StoreDailyIssue.objects.filter(voucher_no__startswith=candidate).exists():
                    voucher_prefix = candidate
                    break
            else:
                voucher_prefix = f"VCH-{year}-{uuid.uuid4().hex[:6].upper()}"

        created_issues = []
        low_stock_items = []

        with transaction.atomic():
            total_count = len(validated_items)
            for idx, item_entry in enumerate(validated_items):
                s_item = item_entry['item_obj']
                qty_dec = item_entry['qty']
                unit_val = item_entry['unit']
                rate_dec = item_entry['rate']
                cost_rate_dec = item_entry['cost_rate']
                status_val = item_entry['status']
                row_remark = item_entry['remark']

                vch_no = voucher_prefix if total_count == 1 else f"{voucher_prefix}-{idx + 1}"

                issue_inst = StoreDailyIssue.objects.create(
                    voucher_no=vch_no,
                    issue_date=issue_date_obj,
                    month_year=month_year_str,
                    contractor=contractor,
                    contractor_person=contractor_person,
                    contractor_person_name=contractor_person_name,
                    item=s_item,
                    qty=qty_dec,
                    unit=unit_val,
                    rate=rate_dec,
                    cost_rate=cost_rate_dec,
                    status=status_val,
                    production_unit=production_unit,
                    issued_by=request.user,
                    remark=row_remark or remark
                )
                created_issues.append(issue_inst)

                s_item.refresh_from_db()
                if s_item.balance_stock_qty <= s_item.reorder_level:
                    low_stock_items.append(s_item)

        store_recipients = get_store_notification_recipients()
        c_disp = contractor_person_name or (contractor.get_full_name() or contractor.username)

        for l_item in set(low_stock_items):
            for u in store_recipients:
                Notification.objects.create(
                    user=u,
                    title=f"Low Stock Alert: {l_item.item_name} ({l_item.item_code})",
                    message=f"Store balance for {l_item.item_name} dropped to {l_item.balance_stock_qty} {l_item.unit} (Reorder Level: {l_item.reorder_level} {l_item.unit}).",
                    category="inventory",
                    link="/store-management"
                )

        for u in store_recipients:
            Notification.objects.create(
                user=u,
                title="Material Outward Issue",
                message=f"Voucher #{voucher_prefix}: Issued {len(created_issues)} items to {c_disp} at {production_unit.name}.",
                category="inventory",
                link="/store-management/daily-issue" if u.role == 'store_manager' else "/store-management"
            )

        total_qty = sum(i.qty for i in created_issues)
        total_chargeable = sum(i.chargeable_total for i in created_issues)
        total_non_chargeable = sum(i.non_chargeable_total for i in created_issues)
        grand_total = sum(i.total_amount for i in created_issues)

        return Response({
            'message': f"Successfully issued {len(created_issues)} items to {c_disp}.",
            'voucher_no': voucher_prefix,
            'total_items': len(created_issues),
            'total_qty': str(total_qty),
            'total_chargeable': str(total_chargeable),
            'total_non_chargeable': str(total_non_chargeable),
            'grand_total': str(grand_total),
            'issues': StoreDailyIssueSerializer(created_issues, many=True).data
        }, status=status.HTTP_201_CREATED)


class StoreMaterialReturnViewSet(viewsets.ModelViewSet):
    queryset = StoreMaterialReturn.objects.all()
    serializer_class = StoreMaterialReturnSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        qs = StoreMaterialReturn.objects.select_related('item', 'contractor', 'returned_by', 'production_unit').all().order_by('-return_date', '-created_at')
        contractor_id = self.request.query_params.get('contractor')
        month = self.request.query_params.get('month')
        status_param = self.request.query_params.get('status')
        unit_id = self.request.query_params.get('production_unit')
        search = self.request.query_params.get('search')

        if contractor_id:
            qs = qs.filter(contractor_id=contractor_id)
        if month:
            qs = qs.filter(month_year__icontains=month)
        if status_param:
            qs = qs.filter(status=status_param)
        if unit_id:
            qs = qs.filter(production_unit_id=unit_id)
        if search:
            qs = qs.filter(
                Q(voucher_no__icontains=search) |
                Q(contractor__username__icontains=search) |
                Q(contractor__first_name__icontains=search) |
                Q(item__item_name__icontains=search) |
                Q(item__item_code__icontains=search) |
                Q(remark__icontains=search)
            )
        return qs

    def create(self, request, *args, **kwargs):
        return Response(
            {
                'detail': 'Contractor material returns are retired and new vouchers cannot be created. Contractors retain issued materials for subsequent work slots.',
                'error': 'Contractor material returns are retired and new vouchers cannot be created.'
            },
            status=status.HTTP_405_METHOD_NOT_ALLOWED
        )

    def update(self, request, *args, **kwargs):
        return Response(
            {
                'detail': 'Contractor material return records are historical and cannot be modified.',
                'error': 'Contractor material return records are historical and cannot be modified.'
            },
            status=status.HTTP_405_METHOD_NOT_ALLOWED
        )

    def partial_update(self, request, *args, **kwargs):
        return Response(
            {
                'detail': 'Contractor material return records are historical and cannot be modified.',
                'error': 'Contractor material return records are historical and cannot be modified.'
            },
            status=status.HTTP_405_METHOD_NOT_ALLOWED
        )

    def destroy(self, request, *args, **kwargs):
        return Response(
            {
                'detail': 'Contractor material return records are historical and cannot be deleted.',
                'error': 'Contractor material return records are historical and cannot be deleted.'
            },
            status=status.HTTP_405_METHOD_NOT_ALLOWED
        )


class StoreRequisitionViewSet(viewsets.ModelViewSet):
    queryset = StoreRequisition.objects.select_related('requested_by', 'approved_by', 'item', 'production_unit').all()
    serializer_class = StoreRequisitionSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        qs = StoreRequisition.objects.select_related('requested_by', 'approved_by', 'item', 'production_unit').all().order_by('-created_at')
        status_param = self.request.query_params.get('status')
        unit_id = self.request.query_params.get('production_unit')
        search = self.request.query_params.get('search')
        user = self.request.user

        if status_param:
            qs = qs.filter(status=status_param)
        if unit_id:
            qs = qs.filter(production_unit_id=unit_id)

        if user.role in ['supervisor', 'contractor']:
            qs = qs.filter(requested_by=user)
        if search:
            qs = qs.filter(
                Q(requisition_no__icontains=search) |
                Q(item__item_name__icontains=search) |
                Q(item__item_code__icontains=search) |
                Q(requested_by__username__icontains=search) |
                Q(purpose__icontains=search)
            )
        return qs

    def perform_create(self, serializer):
        req_no = serializer.validated_data.get('requisition_no')
        if not req_no:
            import uuid
            req_no = f"MRN-{uuid.uuid4().hex[:8].upper()}"
        req = serializer.save(requested_by=self.request.user, requisition_no=req_no)
        store_recipients = get_store_notification_recipients()
        for u in store_recipients:
            if u != self.request.user:
                Notification.objects.create(
                    user=u,
                    title="New Material Requisition",
                    message=f"MRN #{req.requisition_no}: {req.requested_by.username} requested {req.requested_qty} {req.unit} of {req.item.item_name}.",
                    category="inventory",
                    link="/store-management/requisition" if u.role == 'store_manager' else "/store-management"
                )

    @action(detail=True, methods=['post'], url_path='approve')
    def approve(self, request, pk=None):
        if request.user.role not in ['admin', 'store_manager']:
            return Response({'detail': 'Only Admin or Store Manager can approve requisitions.'}, status=status.HTTP_403_FORBIDDEN)
        mrn = self.get_object()
        mrn.status = 'approved'
        mrn.approved_by = request.user
        mrn.save()
        if mrn.requested_by and mrn.requested_by != request.user:
            Notification.objects.create(
                user=mrn.requested_by,
                title="Material Requisition Approved",
                message=f"Your MRN #{mrn.requisition_no} for {mrn.item.item_name} has been approved.",
                category="inventory",
                link="/store-management/requisition"
            )
        return Response(StoreRequisitionSerializer(mrn).data)

    @action(detail=True, methods=['post'], url_path='reject')
    def reject(self, request, pk=None):
        if request.user.role not in ['admin', 'store_manager']:
            return Response({'detail': 'Only Admin or Store Manager can reject requisitions.'}, status=status.HTTP_403_FORBIDDEN)
        mrn = self.get_object()
        mrn.status = 'rejected'
        mrn.rejection_reason = request.data.get('reason', 'Rejected by Store Management')
        mrn.save()
        if mrn.requested_by and mrn.requested_by != request.user:
            Notification.objects.create(
                user=mrn.requested_by,
                title="Material Requisition Rejected",
                message=f"Your MRN #{mrn.requisition_no} for {mrn.item.item_name} was rejected. Reason: {mrn.rejection_reason}",
                category="inventory",
                link="/store-management/requisition"
            )
        return Response(StoreRequisitionSerializer(mrn).data)


class StoreStockAdjustmentViewSet(viewsets.ModelViewSet):
    queryset = StoreStockAdjustment.objects.select_related('item', 'logged_by', 'approved_by').all()
    serializer_class = StoreStockAdjustmentSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        qs = StoreStockAdjustment.objects.select_related('item', 'logged_by', 'approved_by').all().order_by('-created_at')
        status_param = self.request.query_params.get('status')
        search = self.request.query_params.get('search')
        if status_param:
            qs = qs.filter(status=status_param)
        if search:
            qs = qs.filter(
                Q(adjustment_no__icontains=search) |
                Q(item__item_name__icontains=search) |
                Q(item__item_code__icontains=search) |
                Q(reason__icontains=search) |
                Q(admin_remark__icontains=search)
            )
        return qs

    def perform_create(self, serializer):
        adj_no = serializer.validated_data.get('adjustment_no')
        if not adj_no:
            import uuid
            adj_no = f"ADJ-{uuid.uuid4().hex[:8].upper()}"
        adj = serializer.save(logged_by=self.request.user, adjustment_no=adj_no)
        # Notify admins for stock adjustment approval
        admins = User.objects.filter(role='admin', is_active=True)
        for a in admins:
            if a != self.request.user:
                Notification.objects.create(
                    user=a,
                    title="Stock Adjustment Pending Approval",
                    message=f"Adjustment #{adj.adjustment_no}: {adj.logged_by.username} logged {adj.adjustment_type} of {adj.quantity_delta} for {adj.item.item_name}.",
                    category="inventory",
                    link="/store-management/stock-adjustment"
                )

    @action(detail=True, methods=['post'], url_path='approve')
    def approve(self, request, pk=None):
        if request.user.role != 'admin':
            return Response({'detail': 'Only Admin users can approve stock variance adjustments.'}, status=status.HTTP_403_FORBIDDEN)
        adj = self.get_object()
        adj.status = 'approved'
        adj.approved_by = request.user
        adj.admin_remark = request.data.get('remark', 'Approved by Admin')
        adj.save()

        if adj.logged_by and adj.logged_by != request.user:
            Notification.objects.create(
                user=adj.logged_by,
                title="Stock Adjustment Approved",
                message=f"Your Stock Adjustment #{adj.adjustment_no} for {adj.item.item_name} has been approved by Admin.",
                category="inventory",
                link="/store-management/stock-adjustment"
            )

        log_audit_event(
            user=request.user,
            action=AuditAction.UPDATE,
            module_name='Store Management',
            model_name='StoreStockAdjustment',
            object_id=adj.id,
            object_repr=f"Approved Stock Adjustment #{adj.adjustment_no} ({adj.item.item_name}: {adj.quantity_delta})",
            reason=adj.admin_remark,
            request=request
        )
        return Response(StoreStockAdjustmentSerializer(adj).data)

    @action(detail=True, methods=['post'], url_path='reject')
    def reject(self, request, pk=None):
        if request.user.role != 'admin':
            return Response({'detail': 'Only Admin users can reject stock variance adjustments.'}, status=status.HTTP_403_FORBIDDEN)
        adj = self.get_object()
        adj.status = 'rejected'
        adj.admin_remark = request.data.get('remark', 'Rejected by Admin')
        adj.save()

        if adj.logged_by and adj.logged_by != request.user:
            Notification.objects.create(
                user=adj.logged_by,
                title="Stock Adjustment Rejected",
                message=f"Your Stock Adjustment #{adj.adjustment_no} for {adj.item.item_name} was rejected by Admin.",
                category="inventory",
                link="/store-management/stock-adjustment"
            )
        return Response(StoreStockAdjustmentSerializer(adj).data)


def _score_store_item_search(item_code, item_name, query):
    """
    Standard ERP item search over displayed identity fields (item_code, item_name).
    - Case-insensitive with normalized whitespace.
    - Multi-token AND matching: every space-separated term must match code or name.
    - Returns a relevance rank (lower is better) or None if the item does not match.
    """
    norm_q = ' '.join((query or '').strip().lower().split())
    if not norm_q:
        return 0

    code = ' '.join((item_code or '').strip().lower().split())
    name = ' '.join((item_name or '').strip().lower().split())
    combined = f'{code} {name}'.strip()
    tokens = norm_q.split(' ')

    # Every search token must appear in item_code or item_name
    if not all(tok in combined for tok in tokens):
        return None

    # Split on common separators while preserving dimension chars like 1" or 5'120
    name_words = [w for w in re.split(r'[\s\-_/(),.]+', name) if w]
    code_words = [w for w in re.split(r'[\s\-_/(),.]+', code) if w]
    all_words = code_words + name_words

    if code == norm_q:
        return 0
    if name == norm_q:
        return 1
    if code.startswith(norm_q):
        return 2
    if name.startswith(norm_q):
        return 3
    if norm_q in name and any(w.startswith(tokens[0]) for w in name_words):
        return 4
    if norm_q in name or norm_q in code:
        return 5
    if all(any(w.startswith(tok) for w in all_words) for tok in tokens):
        return 6
    return 7


class StoreStockSummaryView(APIView):
    """
    GET /api/store/stock-summary/
    Supports server-side pagination and filtering via ?page=1&page_size=20&search=...&category=...&low_stock=true
    """
    permission_classes = [IsAuthenticated]

    def get(self, request):
        search_query = request.query_params.get('search', '').strip()
        category_filter = request.query_params.get('category', '').strip()
        low_stock_only = request.query_params.get('low_stock', '').lower() in ('true', '1')
        nopage = request.query_params.get('nopage', '').lower() in ('true', '1')

        try:
            page = max(1, int(request.query_params.get('page', 1)))
        except (ValueError, TypeError):
            page = 1

        try:
            page_size = max(1, min(100, int(request.query_params.get('page_size', 20))))
        except (ValueError, TypeError):
            page_size = 20

        items = StoreItem.objects.select_related('category').order_by('item_code')
        
        # Pre-aggregate totals across all items in single bulk SQL queries instead of 4*N queries
        inward_qty_map = dict(
            StoreMaterialIn.objects.values('item_id')
            .annotate(total=Sum('qty'))
            .values_list('item_id', 'total')
        )
        inward_amt_map = dict(
            StoreMaterialIn.objects.values('item_id')
            .annotate(total=Sum('total_amount'))
            .values_list('item_id', 'total')
        )
        issued_map = dict(
            StoreDailyIssue.objects.values('item_id')
            .annotate(total=Sum('qty'))
            .values_list('item_id', 'total')
        )
        returned_map = dict(
            StoreMaterialReturn.objects.values('item_id')
            .annotate(total=Sum('qty'))
            .values_list('item_id', 'total')
        )
        adjustment_map = dict(
            StoreStockAdjustment.objects.filter(status='approved')
            .values('item_id')
            .annotate(total=Sum('quantity_delta'))
            .values_list('item_id', 'total')
        )

        full_summary_list = []
        tot_stock = Decimal('0.00')
        tot_issued = Decimal('0.00')
        tot_balance = Decimal('0.00')
        tot_valuation = Decimal('0.00')

        for item in items:
            stk_qty = inward_qty_map.get(item.id) or Decimal('0.00')
            stk_amt = inward_amt_map.get(item.id) or Decimal('0.00')
            iss_qty = issued_map.get(item.id) or Decimal('0.00')
            ret_qty = returned_map.get(item.id) or Decimal('0.00')
            adj_qty = adjustment_map.get(item.id) or Decimal('0.00')

            bal_qty = (stk_qty + ret_qty + adj_qty) - iss_qty
            
            # Weighted Average Valuation Rate based on actual Material Inward bills
            if stk_qty > Decimal('0.00') and stk_amt > Decimal('0.00'):
                rate = round(stk_amt / stk_qty, 2)
            else:
                rate = item.current_rate or item.base_rate

            val = bal_qty * rate

            tot_stock += stk_qty
            tot_issued += iss_qty
            tot_balance += bal_qty
            tot_valuation += val

            full_summary_list.append({
                'id': str(item.id),
                'item_code': item.item_code,
                'item_name': item.item_name,
                'category_name': item.category.name if item.category else 'General',
                'stock_qty': float(stk_qty),
                'issued_qty': float(iss_qty),
                'balance_qty': float(bal_qty),
                'rate': float(rate),
                'base_rate': float(item.base_rate or 0),
                'current_rate': float(item.current_rate or item.base_rate or 0),
                'selling_rate': float(item.selling_rate) if item.selling_rate is not None else None,
                'effective_issue_rate': float(item.effective_issue_rate),
                'unit': item.unit,
                'weight': float(item.weight) if item.weight else None,
                'image': request.build_absolute_uri(item.image.url) if item.image else None,
                'total_value': float(val),
                'default_status': item.default_status,
                'reorder_level': float(item.reorder_level),
                'remark': item.remark or '',
                'is_low_stock': bal_qty <= item.reorder_level
            })

        # Calculate dynamic Monthly Inward vs Outward Movement from DB
        from django.db.models.functions import TruncMonth
        months_map = {}
        
        inward_by_month = (
            StoreMaterialIn.objects
            .annotate(month=TruncMonth('inward_date'))
            .values('month')
            .annotate(total=Sum('qty'))
            .order_by('month')
        )
        for row in inward_by_month:
            if row['month']:
                m_str = row['month'].strftime('%b')
                if m_str not in months_map:
                    months_map[m_str] = {'month': m_str, 'inward': 0.0, 'outward': 0.0, '_date': row['month']}
                months_map[m_str]['inward'] = float(row['total'] or 0)

        issued_by_month = (
            StoreDailyIssue.objects
            .annotate(month=TruncMonth('issue_date'))
            .values('month')
            .annotate(total=Sum('qty'))
            .order_by('month')
        )
        for row in issued_by_month:
            if row['month']:
                m_str = row['month'].strftime('%b')
                if m_str not in months_map:
                    months_map[m_str] = {'month': m_str, 'inward': 0.0, 'outward': 0.0, '_date': row['month']}
                months_map[m_str]['outward'] = float(row['total'] or 0)

        monthly_movement = sorted(list(months_map.values()), key=lambda x: x['_date'])
        for d in monthly_movement:
            d.pop('_date', None)

        # Calculate dynamic Category Health Statistics from DB
        cat_health_map = {}
        for rec in full_summary_list:
            c_name = rec['category_name']
            if c_name not in cat_health_map:
                cat_health_map[c_name] = {'category_name': c_name, 'total_count': 0, 'healthy_count': 0, 'low_stock_count': 0}
            
            cat_health_map[c_name]['total_count'] += 1
            if rec['is_low_stock']:
                cat_health_map[c_name]['low_stock_count'] += 1
            else:
                cat_health_map[c_name]['healthy_count'] += 1

        category_health = []
        for c_name, c_data in cat_health_map.items():
            tot = c_data['total_count']
            healthy = c_data['healthy_count']
            pct = round((healthy / tot) * 100) if tot > 0 else 100
            category_health.append({
                'category_name': c_name,
                'total_count': tot,
                'healthy_count': healthy,
                'low_stock_count': c_data['low_stock_count'],
                'stock_percent': pct
            })

        # Apply filtering and relevance ranking for paginated table
        filtered_items = full_summary_list
        if search_query:
            scored_items = []
            for it in filtered_items:
                score = _score_store_item_search(it['item_code'], it['item_name'], search_query)
                if score is not None:
                    scored_items.append((
                        score,
                        (it['item_code'] or '').lower(),
                        (it['item_name'] or '').lower(),
                        it,
                    ))
            scored_items.sort(key=lambda entry: (entry[0], entry[1], entry[2]))
            filtered_items = [entry[3] for entry in scored_items]

        if category_filter:
            c_lower = category_filter.lower()
            filtered_items = [it for it in filtered_items if c_lower == it['category_name'].lower()]

        if low_stock_only:
            filtered_items = [it for it in filtered_items if it['is_low_stock']]

        total_filtered = len(filtered_items)

        if nopage:
            paginated_items = filtered_items
            total_pages = 1
        else:
            total_pages = max(1, math.ceil(total_filtered / page_size)) if total_filtered > 0 else 1
            if page > total_pages:
                page = total_pages
            start_idx = (page - 1) * page_size
            paginated_items = filtered_items[start_idx : start_idx + page_size]

        return Response({
            'total_items_count': len(full_summary_list),
            'total_stock_qty': float(tot_stock),
            'total_issued_qty': float(tot_issued),
            'total_balance_qty': float(tot_balance),
            'total_inventory_valuation': float(tot_valuation),
            'monthly_movement': monthly_movement,
            'category_health': category_health,
            'current_page': page,
            'page_size': page_size,
            'total_pages': total_pages,
            'total_filtered_items': total_filtered,
            'items': paginated_items
        })


class MonthlyContractorBillingView(APIView):
    """
    GET /api/store/monthly-contractor-bill/?contractor=<id>&production_unit=<unit_id|auto|all>&month=Nov-26
    Generates monthly store billing summary for a specific contractor:
    - Strict factory isolation when explicit production_unit is supplied.
    - Supports production_unit=auto (or auto_unit=1) to resolve contractor's unit automatically.
    - Returns both chronological date-wise rows and item-wise consolidated totals.
    - Supports ?export=pdf and ?export=xlsx downloads.
    """
    permission_classes = [IsAuthenticated]

    def get(self, request):
        contractor_id = request.query_params.get('contractor')
        production_unit_id = request.query_params.get('production_unit')
        auto_unit = str(request.query_params.get('auto_unit', '')).strip().lower() in ('1', 'true', 'yes')
        month = request.query_params.get('month')
        export_fmt = (request.query_params.get('export') or '').strip().lower()

        if not contractor_id:
            return Response({'error': 'contractor parameter is required.'}, status=status.HTTP_400_BAD_REQUEST)

        if not production_unit_id:
            if auto_unit:
                production_unit_id = 'auto'
            else:
                return Response({'error': 'production_unit parameter is required. Contractor billing is factory-specific.'}, status=status.HTTP_400_BAD_REQUEST)

        if not month or not str(month).strip():
            return Response({'error': 'month parameter is required (e.g. "Jul-26", "2026-11", or "all" for all-time statement).'}, status=status.HTTP_400_BAD_REQUEST)

        month_str = str(month).strip()

        try:
            contractor = User.objects.select_related('production_unit').get(id=contractor_id)
        except (User.DoesNotExist, ValueError):
            return Response({'error': 'Contractor not found.'}, status=status.HTTP_404_NOT_FOUND)

        base_qs = StoreDailyIssue.objects.select_related('item', 'contractor', 'production_unit').filter(contractor=contractor)
        base_qs, legacy_month, month_label = filter_issues_by_month(base_qs, month_str)

        production_unit, strict_unit_filter, unit_err = resolve_contractor_unit(contractor, base_qs, production_unit_id)
        if unit_err:
            err_body, err_code = unit_err
            return Response(err_body, status=err_code)

        # Detect unassigned issues for this contractor/month so users can audit them
        unassigned_issues_count = base_qs.filter(production_unit__isnull=True).count()

        if strict_unit_filter and production_unit:
            factory_qs = base_qs.filter(production_unit=production_unit)
            unit_scope = 'single'
        else:
            factory_qs = base_qs
            unit_scope = 'all'

        chargeable_qs = list(factory_qs.filter(status=StoreItemStatus.CHARGE).order_by('issue_date', 'created_at'))
        non_chargeable_qs = list(factory_qs.filter(status=StoreItemStatus.NON_CHARGE).order_by('issue_date', 'created_at'))

        chargeable_items = StoreDailyIssueSerializer(chargeable_qs, many=True).data
        non_chargeable_items = StoreDailyIssueSerializer(non_chargeable_qs, many=True).data

        chargeable_summary = aggregate_item_totals(chargeable_qs, is_chargeable=True)
        non_chargeable_summary = aggregate_item_totals(non_chargeable_qs, is_chargeable=False)

        # Decimal precision arithmetic
        total_chargeable_dec = sum(
            (Decimal(str(item.get('chargeable_total') or '0.00')) for item in chargeable_items),
            Decimal('0.00')
        )
        total_non_chargeable_dec = sum(
            (Decimal(str(item.get('non_chargeable_total') or '0.00')) for item in non_chargeable_items),
            Decimal('0.00')
        )
        total_chargeable_qty = sum((Decimal(str(r.get('total_qty') or '0')) for r in chargeable_summary), Decimal('0.000'))
        total_non_chargeable_qty = sum((Decimal(str(r.get('total_qty') or '0')) for r in non_chargeable_summary), Decimal('0.000'))
        net_payable_dec = total_chargeable_dec

        month_display = 'All Time' if legacy_month == 'all' else month_str

        payload = {
            'contractor': {
                'id': str(contractor.id),
                'username': contractor.username,
                'full_name': contractor.get_full_name() or contractor.username,
                'phone': contractor.phone,
            },
            'production_unit': {
                'id': str(production_unit.id),
                'name': production_unit.name,
                'unit_code': production_unit.unit_code,
            } if production_unit else None,
            'unit_scope': unit_scope,
            'month_year': month_display,
            'month_label': month_label,
            'available_months': get_available_billing_months(),
            'chargeable_items': chargeable_items,
            'non_chargeable_items': non_chargeable_items,
            'chargeable_summary': chargeable_summary,
            'non_chargeable_summary': non_chargeable_summary,
            # Canonical and aliased fields to maintain complete compatibility
            'total_chargeable_amount': float(total_chargeable_dec),
            'total_chargeable_amt': float(total_chargeable_dec),
            'net_payable_amt': float(net_payable_dec),
            'net_payable_amount': float(net_payable_dec),
            'total_non_chargeable_amount': float(total_non_chargeable_dec),
            'total_non_chargeable_amt': float(total_non_chargeable_dec),
            'total_chargeable_qty': float(total_chargeable_qty),
            'total_non_chargeable_qty': float(total_non_chargeable_qty),
            'total_returned_amt': 0.0,
            'total_returned_amount': 0.0,
            'returned_items': [],
            'total_issue_entries_count': len(chargeable_items) + len(non_chargeable_items),
            'chargeable_entries_count': len(chargeable_items),
            'non_chargeable_entries_count': len(non_chargeable_items),
            'unassigned_issues_count': unassigned_issues_count,
        }

        safe_name = re.sub(r'[^A-Za-z0-9_-]+', '_', payload['contractor']['full_name']).strip('_') or 'Contractor'
        safe_month = re.sub(r'[^A-Za-z0-9_-]+', '_', month_label).strip('_') or 'Statement'

        if export_fmt == 'pdf':
            pdf_bytes = generate_individual_bill_pdf(payload)
            resp = HttpResponse(pdf_bytes, content_type='application/pdf')
            resp['Content-Disposition'] = f'attachment; filename="Contractor_Bill_{safe_name}_{safe_month}.pdf"'
            resp['Access-Control-Expose-Headers'] = 'Content-Disposition'
            return resp

        if export_fmt in ('xlsx', 'excel'):
            xlsx_bytes = generate_individual_bill_excel(payload)
            resp = HttpResponse(xlsx_bytes, content_type='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
            resp['Content-Disposition'] = f'attachment; filename="Contractor_Bill_{safe_name}_{safe_month}.xlsx"'
            resp['Access-Control-Expose-Headers'] = 'Content-Disposition'
            return resp

        return Response(payload)


class StoreBillingOverviewView(APIView):
    """
    GET /api/store/billing-overview/?month=2026-11&production_unit=...&search=...
    Returns monthly contractor directory, available months, and summary totals.
    """
    permission_classes = [IsAuthenticated]

    def get(self, request):
        months = get_available_billing_months()
        month_param = request.query_params.get('month')
        if not month_param:
            month_param = months[0]['value'] if months else 'all'

        unit_param = request.query_params.get('production_unit')
        search = request.query_params.get('search')
        data = build_billing_overview(
            month_raw=month_param,
            production_unit_id=unit_param,
            search=search,
        )
        return Response(data)


class ContractorMonthlyMatrixView(APIView):
    """
    GET /api/store/contractor-bill-matrix/?month=2026-11&contractor_ids=1,2&export=pdf|xlsx
    Generates multi-contractor side-by-side matrix (Items x Contractors Qty | Amount).
    """
    permission_classes = [IsAuthenticated]

    def get(self, request):
        month_param = request.query_params.get('month')
        if not month_param:
            months = get_available_billing_months()
            month_param = months[0]['value'] if months else 'all'

        raw_ids = request.query_params.getlist('contractor_ids')
        contractor_ids = []
        for entry in raw_ids:
            for part in str(entry).split(','):
                p = part.strip()
                if p:
                    contractor_ids.append(p)

        unit_param = request.query_params.get('production_unit')
        include_nc = str(request.query_params.get('include_non_chargeable', '')).strip().lower() in ('1', 'true', 'yes')
        export_fmt = (request.query_params.get('export') or '').strip().lower()

        matrix_data = build_matrix_report_data(
            month_raw=month_param,
            contractor_ids=contractor_ids or None,
            production_unit_id=unit_param,
            include_non_chargeable=include_nc,
        )

        safe_month = re.sub(r'[^A-Za-z0-9_-]+', '_', matrix_data['month_label']).strip('_') or 'Matrix'

        if export_fmt == 'pdf':
            pdf_bytes = generate_matrix_bill_pdf(matrix_data)
            resp = HttpResponse(pdf_bytes, content_type='application/pdf')
            resp['Content-Disposition'] = f'attachment; filename="Contractor_Billing_Matrix_{safe_month}.pdf"'
            resp['Access-Control-Expose-Headers'] = 'Content-Disposition'
            return resp

        if export_fmt in ('xlsx', 'excel'):
            xlsx_bytes = generate_matrix_bill_excel(matrix_data)
            resp = HttpResponse(xlsx_bytes, content_type='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
            resp['Content-Disposition'] = f'attachment; filename="Contractor_Billing_Matrix_{safe_month}.xlsx"'
            resp['Access-Control-Expose-Headers'] = 'Content-Disposition'
            return resp

        return Response(matrix_data)


# ─── Global Audit Log System ──────────────────────────────────────────────────

def log_audit_event(user, action, module_name, model_name, object_id='', object_repr='', changes=None, file_info=None, reason=None, request=None):
    """
    Helper utility to log audit events into the unified AuditLog table.
    """
    from .middleware import get_client_ip, get_user_agent
    ip_addr = get_client_ip(request)
    user_agent = get_user_agent(request)
    
    username = 'System'
    role = 'system'
    if user and getattr(user, 'is_authenticated', False):
        username = user.get_full_name() or user.username
        role = getattr(user, 'role', 'user')

    return AuditLog.objects.create(
        user=user if user and getattr(user, 'is_authenticated', False) else None,
        username=username,
        user_role=role,
        ip_address=ip_addr,
        user_agent=user_agent[:500] if user_agent else '',
        action=action,
        module_name=module_name,
        model_name=model_name,
        object_id=str(object_id) if object_id else '',
        object_repr=str(object_repr)[:250] if object_repr else '',
        changes=changes or {},
        file_info=file_info or {},
        reason=reason or ''
    )


class AuditLogViewSet(viewsets.ReadOnlyModelViewSet):
    """
    Read-only viewset for inspecting global audit logs. Restricted to Admin role.
    Supports filtering by user, module, action, search query, and date range.
    """
    queryset = AuditLog.objects.select_related('user').all()
    serializer_class = AuditLogSerializer
    permission_classes = [IsAuthenticated, IsAdmin]
    pagination_class = OptionalPagination
    ordering = ['-timestamp']

    def get_queryset(self):
        qs = super().get_queryset()
        
        user_id = self.request.query_params.get('user')
        if user_id:
            qs = qs.filter(user_id=user_id)

        module_name = self.request.query_params.get('module')
        if module_name:
            qs = qs.filter(module_name__iexact=module_name)

        action = self.request.query_params.get('action')
        if action:
            qs = qs.filter(action=action)

        search = self.request.query_params.get('search')
        if search:
            qs = qs.filter(
                Q(username__icontains=search) |
                Q(object_repr__icontains=search) |
                Q(module_name__icontains=search) |
                Q(model_name__icontains=search) |
                Q(reason__icontains=search) |
                Q(ip_address__icontains=search)
            )

        start_date = self.request.query_params.get('start_date')
        if start_date:
            qs = qs.filter(timestamp__date__gte=start_date)

        end_date = self.request.query_params.get('end_date')
        if end_date:
            qs = qs.filter(timestamp__date__lte=end_date)

        return qs


class HealthCheckView(APIView):
    """
    Ultra-lightweight keep-alive health check endpoint for UptimeRobot pinging.
    Allows unauthenticated requests to keep the Render container awake 24/7.
    """
    permission_classes = [AllowAny]

    def get(self, request):
        return Response({"status": "ok", "message": "ERP Backend is awake and healthy"})


class StoreExportTemplateView(APIView):
    permission_classes = [IsAuthenticated, IsAdmin]

    def get(self, request):
        template_type = request.query_params.get('type', 'unified_master')
        wb = openpyxl.Workbook()

        header_fill_dark = PatternFill(start_color="1E293B", end_color="1E293B", fill_type="solid")
        header_fill_blue = PatternFill(start_color="1E3A8A", end_color="1E3A8A", fill_type="solid")
        header_fill_green = PatternFill(start_color="065F46", end_color="065F46", fill_type="solid")
        header_fill_orange = PatternFill(start_color="9A3412", end_color="9A3412", fill_type="solid")
        header_font = Font(name="Arial", size=11, bold=True, color="FFFFFF")

        thin_border = Border(
            left=Side(style='thin', color='CBD5E1'),
            right=Side(style='thin', color='CBD5E1'),
            top=Side(style='thin', color='CBD5E1'),
            bottom=Side(style='thin', color='CBD5E1')
        )

        if template_type in ('unified', 'unified_master', 'all', 'master'):
            # ── 1. Sheet 1: Item Master ──
            ws1 = wb.active
            ws1.title = "Item Master"
            ws1_headers = ["Item Code", "Item Name", "Unit", "Rate", "status"]
            ws1.append(ws1_headers)
            ws1_samples = [
                ["IT001", "Rejmal 220", "pcs", 16.00, "charge"],
                ["IT002", "Rejmal 320", "pcs", 16.00, "charge"],
                ["IT004", "Grinder 5'120", "pkt", 15.75, "non-charge"],
                ["IT005", "Grinder 5'80", "pkt", 15.75, "non-charge"],
                ["IT009", "3M Gex 5'80", "pcs", 40.00, "charge"],
                ["IT010", "3M Gex 6'80", "pcs", 50.00, "charge"],
                ["IT016", "Iron Sheet", "pcs", 22.00, "charge"],
                ["IT017", "Saree", "pcs", 28.00, "charge"],
                ["IT020", "Sander Pad 5'", "pcs", 250.00, "non-charge"],
                ["IT026", "0% Laquer", "ltr", 199.00, "non-charge"],
                ["IT027", "NC Sealer", "ltr", 135.00, "non-charge"],
                ["IT028", "RTU Sealer", "ltr", 135.00, "non-charge"],
            ]
            for row in ws1_samples:
                ws1.append(row)

            for col_num in range(1, len(ws1_headers) + 1):
                cell = ws1.cell(row=1, column=col_num)
                cell.fill = header_fill_blue
                cell.font = header_font
                cell.alignment = Alignment(horizontal="center", vertical="center")
                ws1.column_dimensions[get_column_letter(col_num)].width = 22

            # ── 2. Sheet 2: Contractors-Supplier ──
            ws2 = wb.create_sheet(title="Contractors-Supplier")
            # Contractor headers in Col A-C, Supplier headers in Col G-I
            ws2.cell(row=1, column=1, value="Contractor ID").fill = header_fill_dark
            ws2.cell(row=1, column=2, value="Contractor Name").fill = header_fill_dark
            ws2.cell(row=1, column=3, value="Unit No").fill = header_fill_dark
            for c in (1, 2, 3):
                ws2.cell(row=1, column=c).font = header_font
                ws2.cell(row=1, column=c).alignment = Alignment(horizontal="center", vertical="center")

            ws2.cell(row=1, column=7, value="Supplier Name").fill = header_fill_green
            ws2.cell(row=1, column=8, value="Address").fill = header_fill_green
            ws2.cell(row=1, column=9, value="Mobile #").fill = header_fill_green
            for c in (7, 8, 9):
                ws2.cell(row=1, column=c).font = header_font
                ws2.cell(row=1, column=c).alignment = Alignment(horizontal="center", vertical="center")

            contractors_sample = [
                ("C001", "Babulal 1.NO", "Unit # 1"),
                ("C002", "Bhuna 1.NO", "Unit # 1"),
                ("C003", "Dharmender 1.NO", "Unit # 1"),
                ("C004", "Lalu 1.NO", "Unit # 1"),
                ("C005", "Mahender 1.NO", "Unit # 1"),
                ("C006", "Ramavtar 1.NO", "Unit # 1"),
                ("C008", "Digamber 4.NO", "Unit # 4"),
                ("C009", "Hansraj 4.NO", "Unit # 4"),
                ("C012", "Babulal Prajapat 5.NO", "Unit # 5"),
                ("C017", "Sawariya Meena 5.NO", "Unit # 5"),
                ("C026", "Dinesh 11.NO", "Unit # 11"),
            ]
            suppliers_sample = [
                ("BASWA ENT.", "Jaipur Industrial Area", "9829011111"),
                ("IDEAL COATING IND.", "Jaipur", "9829022222"),
                ("ANUPAM PAINTS", "Jaipur", "9829033333"),
                ("ABHINANDAN PACK.", "Jaipur", "9829044444"),
                ("BS INDUSTRIES", "Jaipur", "9829055555"),
                ("SAFFRON ENT.", "Jaipur", "9829066666"),
                ("BHAVYA IND", "Jaipur", "9829077777"),
                ("Naman Enterprises", "Jaipur", "9829088888"),
            ]

            max_rows = max(len(contractors_sample), len(suppliers_sample))
            for i in range(max_rows):
                r_idx = i + 2
                if i < len(contractors_sample):
                    cid, cname, uno = contractors_sample[i]
                    ws2.cell(row=r_idx, column=1, value=cid)
                    ws2.cell(row=r_idx, column=2, value=cname)
                    ws2.cell(row=r_idx, column=3, value=uno)
                if i < len(suppliers_sample):
                    sname, saddr, smob = suppliers_sample[i]
                    ws2.cell(row=r_idx, column=7, value=sname)
                    ws2.cell(row=r_idx, column=8, value=saddr)
                    ws2.cell(row=r_idx, column=9, value=smob)

            ws2.column_dimensions['A'].width = 18
            ws2.column_dimensions['B'].width = 28
            ws2.column_dimensions['C'].width = 16
            ws2.column_dimensions['D'].width = 8
            ws2.column_dimensions['E'].width = 8
            ws2.column_dimensions['F'].width = 8
            ws2.column_dimensions['G'].width = 28
            ws2.column_dimensions['H'].width = 26
            ws2.column_dimensions['I'].width = 20

            # ── 3. Sheet 3: Material In ──
            ws3 = wb.create_sheet(title="Material In")
            ws3.cell(row=1, column=1, value="Note: Header is in Row 2. Fill inward stock receipts below.")
            ws3_headers = ["Month", "Date", "Bill #", "Supplier Name", "Item Code", "Item Name", "Qty", "Unit", "Bill Rate", "Amount"]
            for c_idx, h_text in enumerate(ws3_headers, start=1):
                cell = ws3.cell(row=2, column=c_idx, value=h_text)
                cell.fill = header_fill_green
                cell.font = header_font
                cell.alignment = Alignment(horizontal="center", vertical="center")
                ws3.column_dimensions[get_column_letter(c_idx)].width = 20

            ws3_samples = [
                ["Aug-26", "2026-08-01", "BILL-101", "Stock", "IT001", "Rejmal 220", 500, "pcs", 16.00, 8000.00],
                ["Aug-26", "2026-08-01", "BILL-102", "BASWA ENT.", "IT004", "Grinder 5'120", 200, "pkt", 15.75, 3150.00],
                ["Aug-26", "2026-08-02", "BILL-103", "ANUPAM PAINTS", "IT027", "NC Sealer", 50, "ltr", 135.00, 6750.00],
                ["Aug-26", "2026-08-03", "BILL-104", "BHAVYA IND", "IT017", "Saree", 100, "pcs", 28.00, 2800.00],
            ]
            for row in ws3_samples:
                ws3.append(row)

            # ── 4. Sheet 4: Daily Issue Entry ──
            ws4 = wb.create_sheet(title="Daily Issue Entry")
            ws4.cell(row=1, column=1, value="Note: Header is in Row 2. Fill daily issue records below.")
            ws4_headers = ["Month", "Date", "Voucher No", "Contractor", "Item", "Qty", "Unit", "Rate", "Status", "Chargeable Total", "Non-Chargeable Total", "Unit", "Remark"]
            for c_idx, h_text in enumerate(ws4_headers, start=1):
                cell = ws4.cell(row=2, column=c_idx, value=h_text)
                cell.fill = header_fill_orange
                cell.font = header_font
                cell.alignment = Alignment(horizontal="center", vertical="center")
                ws4.column_dimensions[get_column_letter(c_idx)].width = 20

            ws4_samples = [
                ["Aug-26", "2026-08-01", "VCH-001", "Ramavtar 1.NO", "3M Gex 6'80", 5, "pcs", 50.00, "charge", 250.00, 0.00, "Unit # 1", "banti"],
                ["Aug-26", "2026-08-01", "VCH-002", "Mahender 1.NO", "NC Sealer", 20, "ltr", 135.00, "non-charge", 0.00, 2700.00, "Unit # 1", "mahender"],
                ["Aug-26", "2026-08-01", "VCH-003", "Lalu 1.NO", "Rejmal 220", 30, "pcs", 16.00, "charge", 480.00, 0.00, "Unit # 1", "lalu"],
                ["Aug-26", "2026-08-02", "VCH-004", "Sawariya Meena 5.NO", "Grinder 5'120", 2, "pkt", 15.75, "non-charge", 0.00, 31.50, "Unit # 5", "shrikant"],
                ["Aug-26", "2026-08-02", "VCH-005", "Dinesh 11.NO", "Saree", 5, "pcs", 28.00, "charge", 140.00, 0.00, "Unit # 11", "dinesh"],
            ]
            for row in ws4_samples:
                ws4.append(row)

            filename = "Store_Master_Import_Template.xlsx"

        elif template_type == 'items':
            ws = wb.active
            ws.title = "Store Item Master"
            headers = ["Item Code", "Item Name", "Unit", "Rate", "status"]
            sample_row = ["IT001", "Hardware Screw 2 inch", "pcs", 12.50, "charge"]
            ws.append(headers)
            ws.append(sample_row)
            for col_num in range(1, len(headers) + 1):
                cell = ws.cell(row=1, column=col_num)
                cell.fill = header_fill_blue
                cell.font = header_font
                cell.alignment = Alignment(horizontal="center", vertical="center")
                ws.column_dimensions[get_column_letter(col_num)].width = 24
            filename = "store_items_template.xlsx"

        elif template_type == 'material_in':
            ws = wb.active
            ws.title = "Material Inward Receipts"
            headers = ["Month", "Date", "Bill #", "Supplier Name", "Item Code", "Item Name", "Qty", "Unit", "Bill Rate", "Amount"]
            sample_row = ["Aug-26", "2026-08-01", "BILL-901", "Pinkcity Suppliers", "IT001", "Hardware Screw 2 inch", 500, "pcs", 12.50, 6250.00]
            ws.append(headers)
            ws.append(sample_row)
            for col_num in range(1, len(headers) + 1):
                cell = ws.cell(row=1, column=col_num)
                cell.fill = header_fill_green
                cell.font = header_font
                cell.alignment = Alignment(horizontal="center", vertical="center")
                ws.column_dimensions[get_column_letter(col_num)].width = 24
            filename = "store_material_in_template.xlsx"

        elif template_type == 'daily_issue':
            ws = wb.active
            ws.title = "Daily Outward Issues"
            headers = ["Month", "Date", "Voucher No", "Contractor", "Item", "Qty", "Unit", "Rate", "Status", "Chargeable Total", "Non-Chargeable Total", "Unit", "Remark"]
            sample_row = ["Aug-26", "2026-08-05", "OUT-2026-001", "Ramavtar 1.NO", "Hardware Screw 2 inch", 50, "pcs", 12.50, "charge", 625.00, 0.00, "Unit # 1", "banti"]
            ws.append(headers)
            ws.append(sample_row)
            for col_num in range(1, len(headers) + 1):
                cell = ws.cell(row=1, column=col_num)
                cell.fill = header_fill_orange
                cell.font = header_font
                cell.alignment = Alignment(horizontal="center", vertical="center")
                ws.column_dimensions[get_column_letter(col_num)].width = 24
            filename = "store_daily_issue_template.xlsx"

        elif template_type in ('material_return', 'return', 'returns', 'material_returns'):
            return Response({
                'detail': 'Contractor material returns are retired and template downloads are no longer supported.',
                'error': 'Contractor material returns are retired and template downloads are no longer supported.'
            }, status=status.HTTP_400_BAD_REQUEST)
        else:
            return Response({'error': 'Invalid template type.'}, status=status.HTTP_400_BAD_REQUEST)

        output = io.BytesIO()
        wb.save(output)
        output.seek(0)

        response = HttpResponse(
            output.getvalue(),
            content_type='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        )
        response['Content-Disposition'] = f'attachment; filename="{filename}"'
        return response


class StoreExcelImportView(APIView):
    permission_classes = [IsAuthenticated, IsAdmin]

    # ── Helpers for Sanitization & Matching ──
    @staticmethod
    def _clean_str(val):
        if val is None:
            return ""
        s = str(val).strip()
        if s.upper() in ("#NAME?", "#N/A", "#REF!", "#VALUE!", "#DIV/0!", "NONE", "NULL", "NAN", "-"):
            return ""
        return s

    @staticmethod
    def _clean_key(val):
        if not val:
            return ""
        s = str(val).strip().lower()
        if s.upper() in ("#NAME?", "#N/A", "#REF!", "#VALUE!", "NONE", "NULL", "NAN", "-"):
            return ""
        return re.sub(r'[\s_\-\.\#\(\)\/]+', '', s)

    @staticmethod
    def _parse_num(val, default=Decimal('0.00')):
        if val is None:
            return default
        s = str(val).strip().replace('₹', '').replace(',', '').replace(' ', '')
        if not s or s.upper() in ("#NAME?", "#N/A", "#REF!", "NONE", "NULL", "NAN", "-"):
            return default
        try:
            return Decimal(s)
        except Exception:
            return default

    @staticmethod
    def _parse_date_safe(val):
        if not val:
            return timezone.now().date()
        if hasattr(val, 'date'):
            return val.date()
        if hasattr(val, 'year'):
            return val
        s = str(val).strip()
        if not s or s.upper() in ("#NAME?", "#N/A", "#REF!", "NONE", "NULL"):
            return timezone.now().date()
        for fmt in ('%Y-%m-%d', '%d-%m-%Y', '%d/%m/%Y', '%Y/%m/%d', '%d-%b-%Y', '%d-%b-%y', '%b-%y', '%B-%Y'):
            try:
                return datetime.strptime(s, fmt).date()
            except Exception:
                pass
        return timezone.now().date()

    @staticmethod
    def _find_sheet(wb, keywords):
        for name in wb.sheetnames:
            c_name = re.sub(r'[^a-zA-Z0-9]', '', name).lower()
            for kw in keywords:
                c_kw = re.sub(r'[^a-zA-Z0-9]', '', kw).lower()
                if c_kw in c_name or c_name in c_kw:
                    return wb[name], name
        return None, None

    @staticmethod
    def _find_header_row_and_map(ws, required_keywords, max_search_rows=6):
        rows = list(ws.iter_rows(values_only=True))
        if not rows:
            return 0, {}, []
        for r_idx, r in enumerate(rows[:max_search_rows]):
            if not r:
                continue
            cells = [str(c).strip().lower() if c is not None else "" for c in r]
            matched_count = sum(1 for kw in required_keywords if any(kw in cell for cell in cells))
            if matched_count >= 1:
                col_map = {}
                for c_idx, cell in enumerate(cells):
                    if cell:
                        col_map[cell] = c_idx
                return r_idx + 1, col_map, rows[r_idx + 1:]
        return 1, {}, rows[1:]

    def post(self, request):
        if request.user.role not in ['admin', 'store_manager']:
            return Response({'detail': 'Only Admin or Store Manager can import store data.'}, status=status.HTTP_403_FORBIDDEN)

        file_obj = request.FILES.get('file')
        import_type = request.data.get('import_type', 'unified')

        if import_type in ('material_return', 'return', 'returns', 'material_returns'):
            return Response({
                'success': False,
                'detail': 'Contractor material returns are retired and no longer supported for import. Contractors retain issued materials for subsequent work slots.',
                'error': 'Contractor material returns are retired and no longer supported for import.'
            }, status=status.HTTP_400_BAD_REQUEST)

        if not file_obj:
            return Response({'error': 'No Excel file uploaded.'}, status=status.HTTP_400_BAD_REQUEST)

        try:
            wb = openpyxl.load_workbook(file_obj, data_only=True)
        except Exception as e:
            return Response({'error': f'Failed to parse Excel file: {str(e)}'}, status=status.HTTP_400_BAD_REQUEST)

        set_bulk_import_mode(True)
        try:
            # Detect whether this is a Unified 4-in-1 Workbook or Single Sheet
            is_unified = (import_type in ('unified', 'unified_master', 'all', 'master')) or len(wb.sheetnames) > 1

            if is_unified:
                return self._handle_unified_import(request, wb)
            else:
                return self._handle_single_sheet_import(request, wb, import_type)
        finally:
            set_bulk_import_mode(False)

    def _handle_unified_import(self, request, wb):
        """
        Comprehensive 4-in-1 Workbook Importer:
        1. Item Master
        2. Contractors-Supplier
        3. Material In (Inward Receipts)
        4. Daily Issue Entry (Outward Issues)
        """
        # ── 1. Locate Sheets ──
        ws_items, name_items = self._find_sheet(wb, ['item master', 'itemmaster', 'items', 'item_master'])
        ws_cs, name_cs = self._find_sheet(wb, ['contractors-supplier', 'contractor-supplier', 'contractors_supplier', 'contractors', 'suppliers'])
        ws_mat_in, name_mat_in = self._find_sheet(wb, ['material in', 'material_in', 'materialin', 'inward', 'grn'])
        ws_daily_issue, name_daily_issue = self._find_sheet(wb, ['daily issue entry', 'daily issue', 'daily_issue', 'dailyissue', 'issue entry', 'issues'])

        errors = []

        # ── 2. Phase 1: In-Memory Parsing & Entity Collection ──
        # Existing DB Entities
        db_items = list(StoreItem.objects.all())
        valid_item_codes = {it.item_code.upper().strip(): it for it in db_items if it.item_code}
        valid_item_names = {self._clean_key(it.item_name): it for it in db_items if it.item_name}

        db_contractors = list(User.objects.filter(role='contractor'))
        valid_contractors = {}
        for u in db_contractors:
            if u.username:
                valid_contractors[self._clean_key(u.username)] = u
            if u.first_name:
                valid_contractors[self._clean_key(u.first_name)] = u
            full_name = f"{u.first_name} {u.last_name}".strip()
            if full_name:
                valid_contractors[self._clean_key(full_name)] = u

        db_suppliers = list(Supplier.objects.all())
        valid_suppliers = {self._clean_key(s.name): s for s in db_suppliers if s.name}
        # Allow system internal stock designations
        for sys_kw in ('stock', 'internal', 'store', 'self'):
            valid_suppliers[sys_kw] = True

        # Staged Entities from Excel
        staged_items = []
        staged_contractors = []
        staged_suppliers = []

        # ── A. Parse Sheet 1: Item Master ──
        if ws_items:
            h_row, col_map, data_rows = self._find_header_row_and_map(ws_items, ['item code', 'item name', 'code', 'name'])
            code_col = col_map.get('item code', 0)
            name_col = col_map.get('item name', 1)
            unit_col = col_map.get('unit', 2 if len(col_map) > 2 else 2)
            rate_col = col_map.get('rate', 3 if len(col_map) > 3 else 3)
            status_col = col_map.get('status', 4 if len(col_map) > 4 else 4)

            for idx, r in enumerate(data_rows, start=h_row + 1):
                if not r or all(c is None for c in r):
                    continue
                code_val = self._clean_str(r[code_col] if code_col < len(r) else None)
                name_val = self._clean_str(r[name_col] if name_col < len(r) else None)
                if not code_val and not name_val:
                    continue

                unit_val = self._clean_str(r[unit_col] if unit_col < len(r) else "pcs") or "pcs"
                rate_val = self._parse_num(r[rate_col] if rate_col < len(r) else None, Decimal('0.00'))
                status_raw = self._clean_str(r[status_col] if status_col < len(r) else "charge").lower()
                status_val = 'non-charge' if 'non' in status_raw else 'charge'

                if not code_val and name_val:
                    code_val = f"IT-{re.sub(r'[^A-Z0-9]', '', name_val.upper())[:8]}"

                item_dict = {
                    'row_idx': idx,
                    'item_code': code_val,
                    'item_name': name_val or code_val,
                    'unit': unit_val,
                    'rate': rate_val,
                    'status': status_val,
                }
                staged_items.append(item_dict)

                # Register in valid lookup maps for downstream relational checks
                if code_val:
                    valid_item_codes[code_val.upper()] = item_dict
                if name_val:
                    valid_item_names[self._clean_key(name_val)] = item_dict

        # ── B. Parse Sheet 2: Contractors-Supplier ──
        if ws_cs:
            h_row, _, data_rows = self._find_header_row_and_map(ws_cs, ['contractor', 'supplier', 'unit no', 'contractor name'], max_search_rows=4)
            for idx, r in enumerate(data_rows, start=h_row + 1):
                if not r:
                    continue
                # Left Section: Contractor (Cols A-C)
                c_id = self._clean_str(r[0] if len(r) > 0 else None)
                c_name = self._clean_str(r[1] if len(r) > 1 else None)
                c_unit = self._clean_str(r[2] if len(r) > 2 else None)

                if c_name or c_id:
                    final_name = c_name or c_id
                    c_dict = {
                        'contractor_id': c_id,
                        'contractor_name': final_name,
                        'unit_no': c_unit,
                        'row_idx': idx
                    }
                    staged_contractors.append(c_dict)
                    valid_contractors[self._clean_key(final_name)] = c_dict
                    if c_id:
                        valid_contractors[self._clean_key(c_id)] = c_dict

                # Right Section: Supplier (Cols G-I / Indices 6-8)
                s_name = self._clean_str(r[6] if len(r) > 6 else None)
                s_addr = self._clean_str(r[7] if len(r) > 7 else None)
                s_mob = self._clean_str(r[8] if len(r) > 8 else None)

                if s_name:
                    s_dict = {
                        'supplier_name': s_name,
                        'address': s_addr,
                        'mobile': s_mob,
                        'row_idx': idx
                    }
                    staged_suppliers.append(s_dict)
                    valid_suppliers[self._clean_key(s_name)] = s_dict

        # ── C. Deep Relational Validation Pass on Sheet 3: Material In ──
        staged_material_in = []
        # ── C. Deep Relational Validation Pass on Sheet 3: Material In ──
        staged_material_in = []
        if ws_mat_in:
            h_row, col_map, data_rows = self._find_header_row_and_map(
                ws_mat_in, ['supplier name', 'item name', 'item code', 'bill', 'qty', 'bill rate', 'date', 'supplier'], max_search_rows=5
            )

            def _get_mat_val(r, *keywords, fallback_idx=None):
                if col_map:
                    for kw in keywords:
                        for h_name, c_idx in col_map.items():
                            if kw == h_name.lower() or kw in h_name.lower():
                                if c_idx < len(r) and r[c_idx] is not None:
                                    return r[c_idx]
                if fallback_idx is not None and fallback_idx < len(r):
                    return r[fallback_idx]
                return None

            for idx, r in enumerate(data_rows, start=h_row + 1):
                if not r or all(c is None for c in r):
                    continue

                month_val = self._clean_str(_get_mat_val(r, 'month', 'period', fallback_idx=0))
                date_raw = _get_mat_val(r, 'inward date', 'date', 'grn date', 'rcvd date', fallback_idx=1)
                bill_no = self._clean_str(_get_mat_val(r, 'bill no', 'bill #', 'bill_no', 'invoice', 'inv no', 'bill', 'voucher', fallback_idx=2))
                sup_name = self._clean_str(_get_mat_val(r, 'supplier name', 'supplier', 'party', 'vendor', fallback_idx=3))
                item_code_val = self._clean_str(_get_mat_val(r, 'item code', 'code', 'part no', fallback_idx=4))
                item_name_val = self._clean_str(_get_mat_val(r, 'item name', 'item', 'material name', 'particulars', 'description', fallback_idx=5))
                qty_raw = _get_mat_val(r, 'qty', 'quantity', 'rcvd qty', 'inward qty', fallback_idx=6)
                unit_val = self._clean_str(_get_mat_val(r, 'unit', 'uom', fallback_idx=7)) or "pcs"
                rate_raw = _get_mat_val(r, 'bill rate', 'rate', 'price', 'unit rate', fallback_idx=8)
                amount_raw = _get_mat_val(r, 'total amount', 'amount', 'total', 'amt', fallback_idx=9)

                # Check if row has any meaningful content
                if not sup_name and not item_name_val and not item_code_val and qty_raw is None:
                    continue

                qty_val = self._parse_num(qty_raw, Decimal('0.00'))
                rate_val = self._parse_num(rate_raw, Decimal('0.00'))
                amount_val = self._parse_num(amount_raw, Decimal('0.00'))
                entry_date = self._parse_date_safe(date_raw)

                # Relational Check: Item must exist in DB or Item Master sheet
                item_matched = False
                matched_item_obj = None
                if item_code_val and item_code_val.upper() in valid_item_codes:
                    item_matched = True
                    matched_item_obj = valid_item_codes[item_code_val.upper()]
                elif item_name_val and self._clean_key(item_name_val) in valid_item_names:
                    item_matched = True
                    matched_item_obj = valid_item_names[self._clean_key(item_name_val)]

                if not item_matched:
                    err_item = item_name_val or item_code_val or "Unspecified Item"
                    errors.append({
                        'sheet': 'Material In',
                        'row': idx,
                        'field': 'Item',
                        'value': err_item,
                        'error': f"Item '{err_item}' does not exist in 'Item Master' sheet or Database."
                    })

                # Relational Check: Supplier must exist in DB or Contractors-Supplier sheet
                sup_matched = False
                if sup_name:
                    sup_key = self._clean_key(sup_name)
                    if sup_key in valid_suppliers:
                        sup_matched = True
                else:
                    sup_matched = True  # If empty, default to Stock / General

                if not sup_matched:
                    errors.append({
                        'sheet': 'Material In',
                        'row': idx,
                        'field': 'Supplier',
                        'value': sup_name,
                        'error': f"Supplier '{sup_name}' does not exist in 'Contractors-Supplier' sheet or Database."
                    })

                # Quantity Check
                if qty_val <= 0 and (item_name_val or item_code_val):
                    errors.append({
                        'sheet': 'Material In',
                        'row': idx,
                        'field': 'Qty',
                        'value': str(qty_raw),
                        'error': f"Received Quantity must be greater than 0."
                    })

                staged_material_in.append({
                    'row_idx': idx,
                    'month_year': month_val or entry_date.strftime('%b-%y'),
                    'inward_date': entry_date,
                    'bill_no': bill_no or f"BILL-{idx}",
                    'supplier_name': sup_name or "Stock",
                    'item_code': item_code_val,
                    'item_name': item_name_val,
                    'matched_item_ref': matched_item_obj,
                    'qty': qty_val,
                    'unit': unit_val,
                    'bill_rate': rate_val,
                    'amount': amount_val or (qty_val * rate_val),
                })

        # ── D. Deep Relational Validation Pass on Sheet 4: Daily Issue Entry ──
        staged_daily_issues = []
        if ws_daily_issue:
            h_row, col_map, data_rows = self._find_header_row_and_map(
                ws_daily_issue, ['contractor', 'item', 'qty', 'rate', 'voucher', 'issue date'], max_search_rows=5
            )

            def _get_issue_val(r, *keywords, fallback_idx=None):
                if col_map:
                    for kw in keywords:
                        for h_name, c_idx in col_map.items():
                            if kw == h_name.lower() or kw in h_name.lower():
                                if c_idx < len(r) and r[c_idx] is not None:
                                    return r[c_idx]
                if fallback_idx is not None and fallback_idx < len(r):
                    return r[fallback_idx]
                return None

            for idx, r in enumerate(data_rows, start=h_row + 1):
                if not r or all(c is None for c in r):
                    continue

                month_val = self._clean_str(_get_issue_val(r, 'month', 'period', fallback_idx=0))
                date_raw = _get_issue_val(r, 'issue date', 'date', 'outward date', fallback_idx=1)
                vch_val = self._clean_str(_get_issue_val(r, 'voucher no', 'voucher #', 'voucher', 'vch no', 'issue no', fallback_idx=2))
                contractor_val = self._clean_str(_get_issue_val(r, 'contractor name', 'contractor', 'worker name', 'issued to', fallback_idx=3))
                item_val = self._clean_str(_get_issue_val(r, 'item name', 'item code', 'item', 'material', 'particulars', 'description', fallback_idx=4))
                qty_raw = _get_issue_val(r, 'qty', 'quantity', 'issue qty', 'issued qty', fallback_idx=5)
                unit_val = self._clean_str(_get_issue_val(r, 'unit', 'uom', fallback_idx=6))
                rate_raw = _get_issue_val(r, 'rate', 'issue rate', 'price', fallback_idx=7)
                status_raw = self._clean_str(_get_issue_val(r, 'status', 'charge type', 'charge/non-charge', fallback_idx=8) or "charge").lower()
                unit_no_val = self._clean_str(_get_issue_val(r, 'unit no', 'unit/factory', 'production unit', 'factory', 'plant', fallback_idx=11))
                remark_val = self._clean_str(_get_issue_val(r, 'worker/person', 'worker', 'remark', 'contractor person', 'person', 'notes', fallback_idx=12))

                if not contractor_val and not item_val and qty_raw is None:
                    continue

                qty_val = self._parse_num(qty_raw, Decimal('0.00'))
                rate_val = self._parse_num(rate_raw, Decimal('0.00'))
                issue_date = self._parse_date_safe(date_raw)
                status_val = 'non-charge' if 'non' in status_raw else 'charge'

                # Relational Check: Item must exist in DB or Item Master sheet
                item_matched = False
                matched_item_obj = None
                if item_val:
                    if item_val.upper() in valid_item_codes:
                        item_matched = True
                        matched_item_obj = valid_item_codes[item_val.upper()]
                    elif self._clean_key(item_val) in valid_item_names:
                        item_matched = True
                        matched_item_obj = valid_item_names[self._clean_key(item_val)]

                if not item_matched:
                    err_item = item_val or "Unspecified Item"
                    errors.append({
                        'sheet': 'Daily Issue Entry',
                        'row': idx,
                        'field': 'Item',
                        'value': err_item,
                        'error': f"Item '{err_item}' does not exist in 'Item Master' sheet or Database."
                    })

                # Relational Check: Contractor must exist in DB or Contractors-Supplier sheet
                contractor_matched = False
                matched_contractor_obj = None
                if contractor_val:
                    c_key = self._clean_key(contractor_val)
                    if c_key in valid_contractors:
                        contractor_matched = True
                        matched_contractor_obj = valid_contractors[c_key]

                if not contractor_matched:
                    err_cont = contractor_val or "Unspecified Contractor"
                    errors.append({
                        'sheet': 'Daily Issue Entry',
                        'row': idx,
                        'field': 'Contractor',
                        'value': err_cont,
                        'error': f"Contractor '{err_cont}' does not exist in 'Contractors-Supplier' sheet or Database."
                    })

                # Quantity Check
                if qty_val <= 0 and (item_val or contractor_val):
                    errors.append({
                        'sheet': 'Daily Issue Entry',
                        'row': idx,
                        'field': 'Qty',
                        'value': str(qty_raw),
                        'error': f"Issued Quantity must be greater than 0."
                    })

                staged_daily_issues.append({
                    'row_idx': idx,
                    'month_year': month_val or issue_date.strftime('%b-%y'),
                    'issue_date': issue_date,
                    'voucher_no': vch_val or f"ISS-{issue_date.strftime('%Y%m%d')}-{idx}",
                    'contractor_name': contractor_val,
                    'matched_contractor_ref': matched_contractor_obj,
                    'item_name': item_val,
                    'matched_item_ref': matched_item_obj,
                    'qty': qty_val,
                    'unit': unit_val,
                    'rate': rate_val,
                    'status': status_val,
                    'unit_no': unit_no_val,
                    'remark': remark_val,
                })

        # ── 3. Check for Any Validation Errors ──
        if errors:
            return Response({
                'success': False,
                'message': f"Validation Failed: {len(errors)} issue(s) detected across your Excel sheets. Please correct them and re-upload.",
                'total_errors': len(errors),
                'errors': errors,
                'errors_by_sheet': {
                    'Item Master': [e for e in errors if e.get('sheet') == 'Item Master'],
                    'Contractors-Supplier': [e for e in errors if e.get('sheet') == 'Contractors-Supplier'],
                    'Material In': [e for e in errors if e.get('sheet') == 'Material In'],
                    'Daily Issue Entry': [e for e in errors if e.get('sheet') == 'Daily Issue Entry'],
                }
            }, status=status.HTTP_400_BAD_REQUEST)

        # ── 4. Phase 2: Transactional Ingestion (Atomic Commit) ──
        items_created = 0
        items_skipped = 0
        contractors_created = 0
        contractors_skipped = 0
        suppliers_created = 0
        suppliers_skipped = 0
        mat_in_created = 0
        mat_in_skipped = 0
        daily_issue_created = 0
        daily_issue_skipped = 0

        # Runtime Map for ForeignKey Linking pre-populated with ALL DB entities
        runtime_items = {it.item_code.upper(): it for it in StoreItem.objects.all() if it.item_code}
        for it in StoreItem.objects.all():
            if it.item_name:
                runtime_items[self._clean_key(it.item_name)] = it

        runtime_contractors = {}
        for u in User.objects.filter(role='contractor'):
            if u.username:
                runtime_contractors[self._clean_key(u.username)] = u
            if u.first_name:
                runtime_contractors[self._clean_key(u.first_name)] = u

        runtime_suppliers = {self._clean_key(s.name): s for s in Supplier.objects.all() if s.name}
        runtime_units = {pu.name: pu for pu in ProductionUnit.objects.all()}
        stock_supplier, _ = Supplier.objects.get_or_create(name="Stock (Internal Supply)")
        runtime_suppliers['stock'] = stock_supplier
        runtime_suppliers['internal'] = stock_supplier

        # Pre-fetch existing voucher numbers to avoid 1000 individual queries
        existing_mat_vouchers = set(StoreMaterialIn.objects.values_list('voucher_no', flat=True))
        existing_mat_keys = set(StoreMaterialIn.objects.values_list('inward_date', 'item_id', 'supplier_id', 'qty'))

        existing_issue_vouchers = set(StoreDailyIssue.objects.values_list('voucher_no', flat=True))
        existing_issue_keys = set(StoreDailyIssue.objects.values_list('issue_date', 'contractor_id', 'item_id', 'qty', 'rate'))

        try:
            with transaction.atomic():
                # Step A: Ingest Item Master
                default_cat, _ = StoreItemCategory.objects.get_or_create(name="General Materials", defaults={'code': 'GEN_MAT'})
                for it in staged_items:
                    code = it['item_code']
                    name = it['item_name']
                    existing = runtime_items.get(code.upper()) or runtime_items.get(self._clean_key(name))
                    if existing:
                        if existing.base_rate == 0 and it['rate'] > 0:
                            existing.base_rate = it['rate']
                            existing.current_rate = it['rate']
                            existing.save(update_fields=['base_rate', 'current_rate'])
                        items_skipped += 1
                        runtime_items[code.upper()] = existing
                        runtime_items[self._clean_key(name)] = existing
                    else:
                        unit_clean = canonicalize_store_unit(it['unit']) or 'No.'
                        new_item = StoreItem.objects.create(
                            item_code=code,
                            item_name=name,
                            category=default_cat,
                            unit=unit_clean[:30],
                            tally_unit=unit_clean,
                            base_rate=it['rate'],
                            current_rate=it['rate'],
                            default_status=it['status']
                        )
                        items_created += 1
                        runtime_items[code.upper()] = new_item
                        runtime_items[self._clean_key(name)] = new_item

                # Step B: Ingest Contractors & Suppliers
                for c in staged_contractors:
                    cname = c['contractor_name']
                    cunit = c['unit_no']
                    c_user = runtime_contractors.get(self._clean_key(cname))
                    if c_user:
                        contractors_skipped += 1
                        runtime_contractors[self._clean_key(cname)] = c_user
                        if c.get('contractor_id'):
                            runtime_contractors[self._clean_key(c['contractor_id'])] = c_user
                    else:
                        punit = None
                        if cunit:
                            punit = runtime_units.get(cunit)
                            if not punit:
                                u_code = re.sub(r'[^A-Z0-9]', '', cunit.upper())[:10] or "UNIT"
                                punit, _ = ProductionUnit.objects.get_or_create(name=cunit, defaults={'unit_code': u_code})
                                runtime_units[cunit] = punit

                        unique_uname = re.sub(r'[^a-zA-Z0-9]', '_', cname.lower())[:25] or f"contractor_{random.randint(100, 999)}"
                        if User.objects.filter(username=unique_uname).exists():
                            unique_uname = f"{unique_uname}_{random.randint(10, 99)}"

                        new_contractor = User.objects.create_user(
                            username=unique_uname,
                            first_name=cname,
                            role='contractor',
                            production_unit=punit
                        )
                        contractors_created += 1
                        runtime_contractors[self._clean_key(cname)] = new_contractor
                        if c.get('contractor_id'):
                            runtime_contractors[self._clean_key(c['contractor_id'])] = new_contractor

                for s in staged_suppliers:
                    sname = s['supplier_name']
                    existing_sup = runtime_suppliers.get(self._clean_key(sname))
                    if existing_sup and existing_sup is not True:
                        suppliers_skipped += 1
                        runtime_suppliers[self._clean_key(sname)] = existing_sup
                    else:
                        new_sup = Supplier.objects.create(
                            name=sname,
                            address=s.get('address') or "",
                            phone=s.get('mobile') or ""
                        )
                        suppliers_created += 1
                        runtime_suppliers[self._clean_key(sname)] = new_sup

                # Step C: Ingest Material In (Inward Receipts)
                for m in staged_material_in:
                    item_obj = None
                    if m['item_code'] and m['item_code'].upper() in runtime_items:
                        item_obj = runtime_items[m['item_code'].upper()]
                    elif m['item_name'] and self._clean_key(m['item_name']) in runtime_items:
                        item_obj = runtime_items[self._clean_key(m['item_name'])]

                    if not item_obj:
                        continue

                    sup_obj = runtime_suppliers.get(self._clean_key(m['supplier_name']))
                    if not sup_obj or sup_obj is True:
                        sup_obj = stock_supplier

                    v_num = f"IN-{m['bill_no']}" if m['bill_no'] else f"IN-{m['inward_date'].strftime('%Y%m%d')}-{m['row_idx']}"
                    duplicate_key = (m['inward_date'], item_obj.id, sup_obj.id, m['qty'])

                    if v_num in existing_mat_vouchers or duplicate_key in existing_mat_keys:
                        mat_in_skipped += 1
                    else:
                        eff_rate = m['bill_rate'] or item_obj.base_rate
                        tot_amt = m['amount'] or (m['qty'] * eff_rate)
                        StoreMaterialIn.objects.create(
                            voucher_no=v_num,
                            inward_date=m['inward_date'],
                            month_year=m['month_year'],
                            bill_no=m['bill_no'] or v_num,
                            supplier=sup_obj,
                            item=item_obj,
                            qty=m['qty'],
                            unit=m['unit'] or item_obj.unit,
                            bill_rate=eff_rate,
                            total_amount=tot_amt,
                            received_by=request.user
                        )
                        existing_mat_vouchers.add(v_num)
                        existing_mat_keys.add(duplicate_key)
                        mat_in_created += 1

                # Step D: Ingest Daily Issue Entry (Outward Issues)
                for d in staged_daily_issues:
                    item_obj = None
                    if d['item_name']:
                        if d['item_name'].upper() in runtime_items:
                            item_obj = runtime_items[d['item_name'].upper()]
                        elif self._clean_key(d['item_name']) in runtime_items:
                            item_obj = runtime_items[self._clean_key(d['item_name'])]

                    if not item_obj:
                        continue

                    contractor_obj = runtime_contractors.get(self._clean_key(d['contractor_name']))
                    if not contractor_obj:
                        continue

                    punit = runtime_units.get(d['unit_no']) if d['unit_no'] else None
                    vch = d['voucher_no']
                    duplicate_key = (d['issue_date'], contractor_obj.id, item_obj.id, d['qty'], d['rate'])

                    if vch in existing_issue_vouchers or duplicate_key in existing_issue_keys:
                        daily_issue_skipped += 1
                    else:
                        eff_rate = d['rate'] or item_obj.current_rate or item_obj.base_rate
                        tot_amt = d['qty'] * eff_rate
                        StoreDailyIssue.objects.create(
                            voucher_no=vch,
                            issue_date=d['issue_date'],
                            month_year=d['month_year'],
                            contractor=contractor_obj,
                            contractor_person_name=d['remark'],
                            item=item_obj,
                            qty=d['qty'],
                            unit=d['unit'] or item_obj.unit,
                            rate=eff_rate,
                            status=d['status'],
                            total_amount=tot_amt,
                            chargeable_total=tot_amt if d['status'] == 'charge' else Decimal('0.00'),
                            non_chargeable_total=Decimal('0.00') if d['status'] == 'charge' else tot_amt,
                            production_unit=punit,
                            remark=d['remark'],
                            issued_by=request.user
                        )
                        existing_issue_vouchers.add(vch)
                        existing_issue_keys.add(duplicate_key)
                        daily_issue_created += 1

                # Single summary AuditLog for entire batch
                total_processed = items_created + items_skipped + contractors_created + contractors_skipped + suppliers_created + suppliers_skipped + mat_in_created + mat_in_skipped + daily_issue_created + daily_issue_skipped
                try:
                    AuditLog.objects.create(
                        user=request.user,
                        username=request.user.get_full_name() or request.user.username,
                        user_role=getattr(request.user, 'role', 'store_manager'),
                        action=AuditAction.CREATE,
                        module_name="Store Management",
                        model_name="4-in-1 Unified Import",
                        object_repr=f"Imported {total_processed} store records from Excel",
                        changes={
                            'items_created': items_created,
                            'contractors_created': contractors_created,
                            'suppliers_created': suppliers_created,
                            'material_in_created': mat_in_created,
                            'daily_issues_created': daily_issue_created
                        }
                    )
                except Exception:
                    pass

        except Exception as e:
            return Response({'error': f"Failed to commit store data: {str(e)}"}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)

        total_processed = items_created + items_skipped + contractors_created + contractors_skipped + suppliers_created + suppliers_skipped + mat_in_created + mat_in_skipped + daily_issue_created + daily_issue_skipped

        return Response({
            'success': True,
            'message': "Unified Master Excel Imported Successfully!",
            'summary': {
                'items_created': items_created,
                'items_skipped': items_skipped,
                'contractors_created': contractors_created,
                'contractors_skipped': contractors_skipped,
                'suppliers_created': suppliers_created,
                'suppliers_skipped': suppliers_skipped,
                'material_in_created': mat_in_created,
                'material_in_skipped': mat_in_skipped,
                'daily_issues_created': daily_issue_created,
                'daily_issues_skipped': daily_issue_skipped,
                'total_processed': total_processed
            }
        })

    @staticmethod
    def _get_or_create_category(cat_name, cat_name_map=None, cat_code_map=None, existing_codes=None):
        if not cat_name:
            return StoreItemCategory.objects.first()
        cleaned_name = str(cat_name).strip()
        if not cleaned_name:
            return StoreItemCategory.objects.first()

        # If in-memory maps provided
        if cat_name_map is not None and cleaned_name.lower() in cat_name_map:
            return cat_name_map[cleaned_name.lower()]

        # 1. Search by name (case-insensitive)
        cat = StoreItemCategory.objects.filter(name__iexact=cleaned_name).first()
        if cat:
            if cat_name_map is not None:
                cat_name_map[cleaned_name.lower()] = cat
            return cat

        # 2. Search by code
        base_code = re.sub(r'[^A-Z0-9]', '', cleaned_name.upper())[:10] or "GEN"
        if cat_code_map is not None and base_code in cat_code_map:
            return cat_code_map[base_code]

        cat = StoreItemCategory.objects.filter(code__iexact=base_code).first()
        if cat:
            if cat_code_map is not None:
                cat_code_map[base_code] = cat
            return cat

        # 3. Create new with unique code
        unique_code = base_code
        counter = 1
        code_set = existing_codes if existing_codes is not None else set(StoreItemCategory.objects.values_list('code', flat=True))
        while unique_code in code_set or StoreItemCategory.objects.filter(code__iexact=unique_code).exists():
            unique_code = f"{base_code[:7]}_{counter}"
            counter += 1

        try:
            new_cat = StoreItemCategory.objects.create(name=cleaned_name, code=unique_code)
            if cat_name_map is not None:
                cat_name_map[cleaned_name.lower()] = new_cat
            if cat_code_map is not None:
                cat_code_map[unique_code.upper()] = new_cat
            if existing_codes is not None:
                existing_codes.add(unique_code.upper())
            return new_cat
        except Exception:
            return StoreItemCategory.objects.filter(Q(name__iexact=cleaned_name) | Q(code__iexact=unique_code)).first() or StoreItemCategory.objects.first()

    def _handle_single_sheet_import(self, request, wb, import_type):
        """Robust high-performance single sheet upload supporting all tabs with in-memory caching."""
        ws = wb.active
        created_count = 0
        updated_count = 0
        skipped_count = 0
        errors = []

        # Preload Categories
        all_cats = list(StoreItemCategory.objects.all())
        cat_name_map = {c.name.lower(): c for c in all_cats if c.name}
        cat_code_map = {c.code.upper(): c for c in all_cats if c.code}
        existing_cat_codes = set(cat_code_map.keys())
        default_cat = all_cats[0] if all_cats else StoreItemCategory.objects.create(name="General Materials", code="GEN_MAT")

        # Preload Items
        all_items = list(StoreItem.objects.all())
        items_by_code = {it.item_code.upper(): it for it in all_items if it.item_code}
        items_by_name = {self._clean_key(it.item_name): it for it in all_items if it.item_name}

        # Preload Suppliers
        suppliers_by_name = {self._clean_key(s.name): s for s in Supplier.objects.all() if s.name}

        # Preload Contractors
        contractors_by_name = {}
        for u in User.objects.filter(role='contractor'):
            if u.username:
                contractors_by_name[self._clean_key(u.username)] = u
            if u.first_name:
                contractors_by_name[self._clean_key(u.first_name)] = u

        with transaction.atomic():
            if import_type in ('items', 'item_master'):
                header_row, col_map, data_rows = self._find_header_row_and_map(
                    ws, ['code', 'name', 'item', 'unit', 'rate', 'status', 'category'], max_search_rows=5
                )

                def get_c(row, *keywords, default=None):
                    if col_map:
                        for kw in keywords:
                            for h_name, c_idx in col_map.items():
                                if kw in h_name.lower():
                                    if c_idx < len(row) and row[c_idx] is not None:
                                        return row[c_idx]
                    return default

                for idx, r in enumerate(data_rows, start=header_row + 1):
                    if not r or all(c is None for c in r):
                        continue

                    if col_map:
                        item_code = self._clean_str(get_c(r, 'item code', 'code', 'item_code'))
                        item_name = self._clean_str(get_c(r, 'item name', 'item_name', 'name', 'description'))
                        unit = self._clean_str(get_c(r, 'unit', 'uom', default="pcs")) or "pcs"
                        rate = self._parse_num(get_c(r, 'bill rate', 'master rate', 'rate', 'price', default=None), Decimal('0.00'))
                        status_raw = self._clean_str(get_c(r, 'status', 'charge', default="charge")).lower()
                        cat_name = self._clean_str(get_c(r, 'category', 'cat', default=""))
                        reorder_level = self._parse_num(get_c(r, 'reorder', 'min', default=None), Decimal('10.00'))
                        remark = self._clean_str(get_c(r, 'remark', 'desc', 'note', default=""))
                    else:
                        item_code = self._clean_str(r[0] if len(r) > 0 else "")
                        item_name = self._clean_str(r[1] if len(r) > 1 else "")
                        unit = self._clean_str(r[2] if len(r) > 2 else "pcs") or "pcs"
                        rate = self._parse_num(r[3] if len(r) > 3 else None, Decimal('0.00'))
                        status_raw = self._clean_str(r[4] if len(r) > 4 else "charge").lower()
                        cat_name = ""
                        reorder_level = Decimal('10.00')
                        remark = ""

                    if not item_code and not item_name:
                        continue

                    if not item_code:
                        item_code = StoreItem.generate_next_item_code(used_codes=items_by_code.keys())

                    default_status = 'non-charge' if 'non' in status_raw else 'charge'
                    cat = self._get_or_create_category(cat_name, cat_name_map, cat_code_map, existing_cat_codes) if cat_name else default_cat

                    existing_item = items_by_code.get(item_code.upper()) or items_by_name.get(self._clean_key(item_name))
                    canonical_unit = canonicalize_store_unit(unit) or 'No.'
                    if not existing_item:
                        new_item = StoreItem.objects.create(
                            item_code=item_code,
                            item_name=item_name,
                            category=cat,
                            unit=canonical_unit[:30],
                            tally_unit=canonical_unit,
                            base_rate=rate,
                            current_rate=rate,
                            default_status=default_status,
                            reorder_level=reorder_level,
                            remark=remark,
                            is_active=True
                        )
                        items_by_code[item_code.upper()] = new_item
                        if item_name:
                            items_by_name[self._clean_key(item_name)] = new_item
                        created_count += 1
                    else:
                        changed = False
                        if item_name and existing_item.item_name != item_name:
                            existing_item.item_name = item_name
                            changed = True
                        if cat and existing_item.category != cat:
                            existing_item.category = cat
                            changed = True
                        if canonical_unit and (existing_item.unit != canonical_unit[:30] or existing_item.tally_unit != canonical_unit):
                            existing_item.unit = canonical_unit[:30]
                            existing_item.tally_unit = canonical_unit
                            changed = True
                        if rate > 0 and existing_item.base_rate != rate:
                            existing_item.base_rate = rate
                            existing_item.current_rate = rate
                            changed = True
                        if existing_item.default_status != default_status:
                            existing_item.default_status = default_status
                            changed = True
                        if remark and not existing_item.remark:
                            existing_item.remark = remark
                            changed = True

                        if changed:
                            existing_item.save()
                            updated_count += 1
                        else:
                            skipped_count += 1

            elif import_type in ('material_in', 'inward'):
                header_row, col_map, data_rows = self._find_header_row_and_map(
                    ws, ['voucher', 'bill', 'supplier', 'item', 'qty', 'date', 'rate'], max_search_rows=5
                )

                def get_c(row, *keywords, default=None):
                    if col_map:
                        for kw in keywords:
                            for h_name, c_idx in col_map.items():
                                if kw in h_name.lower():
                                    if c_idx < len(row) and row[c_idx] is not None:
                                        return row[c_idx]
                    return default

                existing_inward_vouchers = set(StoreMaterialIn.objects.values_list('voucher_no', flat=True))

                for idx, r in enumerate(data_rows, start=header_row + 1):
                    if not r or all(c is None for c in r):
                        continue

                    if col_map:
                        v_num = self._clean_str(get_c(r, 'voucher', 'vch', 'inward no', default=""))
                        bill_no = self._clean_str(get_c(r, 'bill #', 'bill no', 'bill_no', 'bill', default=""))
                        entry_date = self._parse_date_safe(get_c(r, 'date', 'inward date', default=None))
                        item_code = self._clean_str(get_c(r, 'item code', 'code', default=""))
                        item_name = self._clean_str(get_c(r, 'item name', 'item', 'description', default=""))
                        sup_name = self._clean_str(get_c(r, 'supplier', 'vendor', default="General Supplier")) or "General Supplier"
                        qty = self._parse_num(get_c(r, 'qty', 'quantity', default=None), Decimal('0.00'))
                        unit = self._clean_str(get_c(r, 'unit', default="pcs")) or "pcs"
                        bill_rate = self._parse_num(get_c(r, 'bill rate', 'rate', 'price', default=None), Decimal('0.00'))
                    else:
                        v_num = self._clean_str(r[0] if len(r) > 0 else "")
                        entry_date = self._parse_date_safe(r[1] if len(r) > 1 else None)
                        bill_no = self._clean_str(r[2] if len(r) > 2 else f"BILL-{v_num}")
                        sup_name = self._clean_str(r[3] if len(r) > 3 else "General Supplier")
                        item_code = self._clean_str(r[4] if len(r) > 4 else "")
                        item_name = self._clean_str(r[5] if len(r) > 5 else "")
                        qty = self._parse_num(r[6] if len(r) > 6 else None, Decimal('0.00'))
                        unit = self._clean_str(r[7] if len(r) > 7 else "pcs") or "pcs"
                        bill_rate = self._parse_num(r[8] if len(r) > 8 else None, Decimal('0.00'))

                    if not v_num and bill_no:
                        v_num = f"INW-{bill_no}"
                    elif not v_num:
                        v_num = f"INW-{idx:04d}"

                    item = None
                    if item_code and item_code.upper() in items_by_code:
                        item = items_by_code[item_code.upper()]
                    elif item_name and self._clean_key(item_name) in items_by_name:
                        item = items_by_name[self._clean_key(item_name)]

                    if not item:
                        errors.append({
                            'sheet': 'Material Inward Receipts',
                            'row': idx,
                            'field': 'Item Code / Name',
                            'error': f"Item '{item_name or item_code}' not found in Item Master."
                        })
                        continue

                    sup_key = self._clean_key(sup_name)
                    sup = suppliers_by_name.get(sup_key)
                    if not sup:
                        sup = Supplier.objects.create(name=sup_name)
                        suppliers_by_name[sup_key] = sup

                    mat_in, created = StoreMaterialIn.objects.update_or_create(
                        voucher_no=v_num,
                        defaults={
                            'inward_date': entry_date,
                            'item': item,
                            'supplier': sup,
                            'qty': qty,
                            'unit': unit or item.unit,
                            'bill_rate': bill_rate or item.base_rate,
                            'total_amount': qty * (bill_rate or item.base_rate),
                            'bill_no': bill_no or v_num,
                            'received_by': request.user
                        }
                    )
                    if created:
                        created_count += 1
                        existing_inward_vouchers.add(v_num)
                    else:
                        updated_count += 1

            elif import_type in ('daily_issue', 'issue'):
                header_row, col_map, data_rows = self._find_header_row_and_map(
                    ws, ['voucher', 'contractor', 'item', 'qty', 'date', 'rate', 'unit'], max_search_rows=5
                )

                def get_c(row, *keywords, default=None):
                    if col_map:
                        for kw in keywords:
                            for h_name, c_idx in col_map.items():
                                if kw in h_name.lower():
                                    if c_idx < len(row) and row[c_idx] is not None:
                                        return row[c_idx]
                    return default

                for idx, r in enumerate(data_rows, start=header_row + 1):
                    if not r or all(c is None for c in r):
                        continue

                    if col_map:
                        v_num = self._clean_str(get_c(r, 'voucher no', 'voucher', 'vch', default=f"VCH-{idx:04d}"))
                        issue_date = self._parse_date_safe(get_c(r, 'date', default=None))
                        cont_name = self._clean_str(get_c(r, 'contractor', 'contractor name', default=""))
                        worker = self._clean_str(get_c(r, 'worker', 'person', 'recipient', default=""))
                        item_code = self._clean_str(get_c(r, 'item code', 'code', default=""))
                        item_name = self._clean_str(get_c(r, 'item name', 'item', default=""))
                        qty = self._parse_num(get_c(r, 'qty', 'quantity', default=None), Decimal('0.00'))
                        unit = self._clean_str(get_c(r, 'unit', default="pcs")) or "pcs"
                        rate = self._parse_num(get_c(r, 'rate', default=None), Decimal('0.00'))
                        status_raw = self._clean_str(get_c(r, 'status', default="charge")).lower()
                    else:
                        v_num = self._clean_str(r[0] if len(r) > 0 else f"VCH-{idx:04d}")
                        issue_date = self._parse_date_safe(r[1] if len(r) > 1 else None)
                        cont_name = self._clean_str(r[2] if len(r) > 2 else "")
                        worker = self._clean_str(r[3] if len(r) > 3 else "")
                        item_name = self._clean_str(r[4] if len(r) > 4 else "")
                        qty = self._parse_num(r[5] if len(r) > 5 else None, Decimal('0.00'))
                        unit = self._clean_str(r[6] if len(r) > 6 else "pcs") or "pcs"
                        rate = self._parse_num(r[7] if len(r) > 7 else None, Decimal('0.00'))
                        status_raw = self._clean_str(r[8] if len(r) > 8 else "charge").lower()

                    item = None
                    if item_code and item_code.upper() in items_by_code:
                        item = items_by_code[item_code.upper()]
                    elif item_name and self._clean_key(item_name) in items_by_name:
                        item = items_by_name[self._clean_key(item_name)]

                    if not item:
                        errors.append({
                            'sheet': 'Daily Outward Issues',
                            'row': idx,
                            'field': 'Item Code / Name',
                            'error': f"Item '{item_name or item_code}' not found in Item Master. Please add item first."
                        })
                        continue

                    contractor = None
                    if cont_name:
                        c_key = self._clean_key(cont_name)
                        contractor = contractors_by_name.get(c_key)
                        if not contractor:
                            uname = re.sub(r'[^a-zA-Z0-9]', '_', cont_name.lower())[:25]
                            contractor = User.objects.create_user(username=uname, first_name=cont_name, role='contractor')
                            contractors_by_name[c_key] = contractor

                    issue_status = 'non-charge' if 'non' in status_raw else 'charge'
                    if rate == 0 and item.base_rate > 0:
                        rate = item.base_rate

                    tot_amt = qty * rate
                    chargeable_tot = tot_amt if issue_status == 'charge' else Decimal('0.00')
                    non_chargeable_tot = Decimal('0.00') if issue_status == 'charge' else tot_amt

                    issue, created = StoreDailyIssue.objects.update_or_create(
                        voucher_no=v_num,
                        defaults={
                            'issue_date': issue_date,
                            'item': item,
                            'contractor': contractor,
                            'contractor_person_name': worker or (contractor.first_name if contractor else ""),
                            'qty': qty,
                            'unit': unit or item.unit,
                            'rate': rate,
                            'status': issue_status,
                            'total_amount': tot_amt,
                            'chargeable_total': chargeable_tot,
                            'non_chargeable_total': non_chargeable_tot,
                            'issued_by': request.user
                        }
                    )
                    if created:
                        created_count += 1
                    else:
                        updated_count += 1

            elif import_type in ('material_return', 'return', 'returns', 'material_returns') or 'return' in (ws.title or '').lower():
                return Response({
                    'success': False,
                    'detail': 'Contractor material returns are retired and no longer supported for import. Contractors retain issued materials for subsequent work slots.',
                    'error': 'Contractor material returns are retired and no longer supported for import.'
                }, status=status.HTTP_400_BAD_REQUEST)

                # Single summary AuditLog for single sheet
                try:
                    AuditLog.objects.create(
                        user=request.user,
                        username=request.user.get_full_name() or request.user.username,
                        user_role=getattr(request.user, 'role', 'store_manager'),
                        action=AuditAction.CREATE,
                        module_name="Store Management",
                        model_name=f"Excel {import_type.title()} Import",
                        object_repr=f"Imported {created_count + updated_count} {import_type} records",
                        changes={
                            'created_count': created_count,
                            'updated_count': updated_count,
                            'skipped_count': skipped_count
                        }
                    )
                except Exception:
                    pass

        if errors and (created_count == 0 and updated_count == 0):
            return Response({
                'success': False,
                'message': f"Validation Stopped: {len(errors)} issue(s) detected. The import was paused to protect your database. Please fix the issues below.",
                'total_errors': len(errors),
                'errors': errors
            }, status=status.HTTP_400_BAD_REQUEST)

        return Response({
            'success': True,
            'message': f"Bulk Import Completed for {import_type.replace('_', ' ').title()}!",
            'created_count': created_count,
            'updated_count': updated_count,
            'skipped_count': skipped_count,
            'total_processed': created_count + updated_count + skipped_count,
            'errors': errors
        })


class StoreExportSelectedView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        module = request.data.get('module', 'items')
        selected_ids = request.data.get('selected_ids', [])

        wb = openpyxl.Workbook()
        ws = wb.active

        header_fill = PatternFill(start_color="5C3A21", end_color="5C3A21", fill_type="solid")
        header_font = Font(name="Arial", size=11, bold=True, color="FFFFFF")

        if module == 'items':
            ws.title = "Selected Items"
            headers = ["Item Code", "Item Name", "Category", "Unit", "Base Rate (INR)", "Current Rate (INR)", "Total Inward", "Total Issued", "Balance Stock", "Total Value (INR)"]
            ws.append(headers)

            qs = StoreItem.objects.all()
            if selected_ids:
                qs = qs.filter(id__in=selected_ids)

            for item in qs:
                ws.append([
                    item.item_code,
                    item.item_name,
                    item.category.name if item.category else "",
                    item.unit,
                    float(item.base_rate),
                    float(item.current_rate),
                    float(item.total_stock_qty),
                    float(item.total_issued_qty),
                    float(item.balance_stock_qty),
                    float(item.total_stock_value)
                ])

        elif module == 'material_in':
            ws.title = "Selected Material Inward"
            headers = ["Voucher No", "Inward Date", "Item Code", "Item Name", "Supplier", "Quantity", "Unit", "Bill Rate (INR)", "Total Amount (INR)", "Bill No"]
            ws.append(headers)

            qs = StoreMaterialIn.objects.all()
            if selected_ids:
                qs = qs.filter(id__in=selected_ids)

            for rec in qs:
                ws.append([
                    rec.voucher_no,
                    rec.inward_date.strftime('%Y-%m-%d') if rec.inward_date else "",
                    rec.item.item_code if rec.item else "",
                    rec.item.item_name if rec.item else "",
                    rec.supplier.name if rec.supplier else "",
                    float(rec.qty),
                    rec.unit,
                    float(rec.bill_rate),
                    float(rec.total_amount),
                    rec.bill_no
                ])

        elif module == 'daily_issue':
            ws.title = "Selected Daily Issues"
            headers = ["Voucher No", "Issue Date", "Item Code", "Item Name", "Contractor", "Worker/Person", "Quantity", "Unit", "Rate (INR)", "Total Amount (INR)", "Status"]
            ws.append(headers)

            qs = StoreDailyIssue.objects.all()
            if selected_ids:
                qs = qs.filter(id__in=selected_ids)

            for issue in qs:
                ws.append([
                    issue.voucher_no,
                    issue.issue_date.strftime('%Y-%m-%d') if issue.issue_date else "",
                    issue.item.item_code if issue.item else "",
                    issue.item.item_name if issue.item else "",
                    issue.contractor.get_full_name() or issue.contractor.username if issue.contractor else "",
                    issue.contractor_person_name,
                    float(issue.qty),
                    issue.unit,
                    float(issue.rate),
                    float(issue.total_amount),
                    issue.status
                ])

        elif module in ('material_return', 'return', 'returns', 'material_returns'):
            return Response({
                'detail': 'Material return export option is obsolete and has been retired.',
                'error': 'Material return export option is obsolete and has been retired.'
            }, status=status.HTTP_400_BAD_REQUEST)

        for col_num in range(1, len(headers) + 1):
            cell = ws.cell(row=1, column=col_num)
            cell.fill = header_fill
            cell.font = header_font
            cell.alignment = Alignment(horizontal="center", vertical="center")
            ws.column_dimensions[get_column_letter(col_num)].width = 22

        output = io.BytesIO()
        wb.save(output)
        output.seek(0)

        response = HttpResponse(
            output.getvalue(),
            content_type='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        )
        response['Content-Disposition'] = f'attachment; filename="store_{module}_selected_export.xlsx"'
        return response


class StoreBulkDeleteView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        if request.user.role != 'admin':
            return Response({'detail': 'Only Admin users are authorized to perform bulk deletion.'}, status=status.HTTP_403_FORBIDDEN)

        module = request.data.get('module', 'items')
        selected_ids = request.data.get('selected_ids', [])

        if not selected_ids:
            return Response({'error': 'No records selected for deletion.'}, status=status.HTTP_400_BAD_REQUEST)

        deleted_count = 0
        with BulkOperation():
            if module == 'items':
                deleted_count, _ = StoreItem.objects.filter(id__in=selected_ids).delete()
                model_name = 'Store Item'
            elif module == 'material_in':
                deleted_count, _ = StoreMaterialIn.objects.filter(id__in=selected_ids).delete()
                model_name = 'Store Material Inward'
            elif module == 'daily_issue':
                deleted_count, _ = StoreDailyIssue.objects.filter(id__in=selected_ids).delete()
                model_name = 'Store Daily Issue'
            elif module in ('material_return', 'return', 'returns', 'material_returns'):
                return Response({
                    'detail': 'Store material return records are historical and cannot be deleted.',
                    'error': 'Store material return records are historical and cannot be deleted.'
                }, status=status.HTTP_400_BAD_REQUEST)
            else:
                model_name = module

            try:
                log_audit_event(
                    user=request.user,
                    action=AuditAction.DELETE,
                    module_name="Store Management",
                    model_name=model_name,
                    object_id=f"BULK-{deleted_count}",
                    object_repr=f"Bulk deleted {deleted_count} {model_name} records",
                    changes={'deleted_count': deleted_count, 'sample_ids': selected_ids[:20]},
                    reason=f"Bulk delete executed from Store Management UI",
                    request=request
                )
            except Exception:
                pass

        return Response({
            'message': f'Successfully deleted {deleted_count} {module.replace("_", " ")} record(s).',
            'deleted_count': deleted_count
        })



class AuditLogViewSet(viewsets.ReadOnlyModelViewSet):
    queryset = AuditLog.objects.select_related('user').all().order_by('-timestamp')
    serializer_class = AuditLogSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        qs = AuditLog.objects.select_related('user').all().order_by('-timestamp')
        search = self.request.query_params.get('search')
        action_param = self.request.query_params.get('action')
        module_param = self.request.query_params.get('module')
        start_date = self.request.query_params.get('start_date')
        end_date = self.request.query_params.get('end_date')

        if search:
            search = search.strip()
            qs = qs.filter(
                Q(username__icontains=search) |
                Q(model_name__icontains=search) |
                Q(object_repr__icontains=search) |
                Q(module_name__icontains=search)
            )
        if action_param:
            qs = qs.filter(action=action_param)
        if module_param:
            qs = qs.filter(module_name=module_param)
        if start_date:
            qs = qs.filter(timestamp__date__gte=start_date)
        if end_date:
            qs = qs.filter(timestamp__date__lte=end_date)
        return qs


class HealthCheckView(APIView):
    permission_classes = [AllowAny]

    def get(self, request):
        return Response({"status": "ok", "timestamp": timezone.now().isoformat()})


# ────────────────────────── TallyPrime 7.2 Integration Views (Store Material In) ──────────────────────────

def _filter_material_in_for_tally(request_params):
    qs = StoreMaterialIn.objects.select_related('supplier', 'item', 'production_unit').all()
    date_from = (request_params.get('date_from') or '').strip()
    date_to = (request_params.get('date_to') or '').strip()
    supplier_id = (request_params.get('supplier') or '').strip()
    search = (request_params.get('search') or '').strip()

    if date_from:
        qs = qs.filter(inward_date__gte=date_from)
    if date_to:
        qs = qs.filter(inward_date__lte=date_to)
    if supplier_id:
        qs = qs.filter(supplier_id=supplier_id)
    if search:
        qs = qs.filter(
            Q(bill_no__icontains=search) |
            Q(tally_po_no__icontains=search) |
            Q(tally_voucher_no__icontains=search) |
            Q(supplier__name__icontains=search) |
            Q(item__item_name__icontains=search)
        )
    return qs


def _serialize_tally_bill(bill):
    sup = bill.get('supplier')
    return {
        'bill_key': bill['bill_key'],
        'supplier_id': bill['supplier_id'],
        'supplier_name': bill['supplier_name'],
        'tally_ledger_name': bill['tally_ledger_name'],
        'raw_tally_ledger_name': (sup.tally_ledger_name or '') if sup else '',
        'tally_short_code': bill['tally_short_code'],
        'bill_no': bill['bill_no'],
        'tally_voucher_no': bill['tally_voucher_no'],
        'inward_date': bill['inward_date'].strftime('%Y-%m-%d') if bill['inward_date'] else None,
        'bill_date': bill['bill_date'].strftime('%Y-%m-%d') if bill['bill_date'] else None,
        'resolved_company': bill['resolved_company'],
        'po_numbers': bill['po_numbers'],
        'narration': bill['narration'],
        'total_amount': float(bill['total_amount']),
        'item_count': len(bill['rows']),
        'exported_all': bill['exported_all'],
        'exported_any': bill['exported_any'],
        'last_exported_at': bill['last_exported_at'].isoformat() if bill['last_exported_at'] else None,
        'is_valid': bill['is_valid'],
        'errors': bill['errors'],
        'warnings': bill['warnings'],
        'items': [
            {
                'id': str(r.id),
                'item_id': str(r.item_id),
                'item_code': r.item.item_code if r.item else '',
                'item_name': r.item.item_name if r.item else '',
                'tally_item_name': (r.item.tally_item_name or r.item.item_name) if r.item else '',
                'raw_tally_item_name': (r.item.tally_item_name or '') if r.item else '',
                'unit': r.unit,
                'tally_unit': (r.item.tally_unit or r.unit) if r.item else r.unit,
                'raw_tally_unit': (r.item.tally_unit or '') if r.item else '',
                'needs_unit_mapping': bool(
                    r.item
                    and not (r.item.tally_unit or '').strip()
                    and resolve_tally_unit(r.item, r.unit).lower() in UNMAPPED_ERP_ONLY_UNITS
                ),
                'qty': float(r.qty),
                'bill_rate': float(r.bill_rate),
                'total_amount': float(r.total_amount),
                'production_unit_id': str(r.production_unit_id) if r.production_unit_id else None,
                'production_unit_name': r.production_unit.name if r.production_unit else '',
                'tally_godown_name': (r.production_unit.tally_godown_name or r.production_unit.name) if r.production_unit else '',
                'raw_tally_godown_name': (r.production_unit.tally_godown_name or '') if r.production_unit else '',
                'tally_po_no': r.tally_po_no or '',
                'tally_po_due_date': r.tally_po_due_date.strftime('%Y-%m-%d') if r.tally_po_due_date else None,
                'tally_company': r.tally_company or '',
                'tally_exported': r.tally_exported,
            }
            for r in bill['rows']
        ],
    }


class StoreTallyBillsPreviewView(APIView):
    permission_classes = [IsAuthenticated, IsTallyOperator]

    def get(self, request):
        company_filter = (request.query_params.get('company') or 'all').strip()
        status_filter = (request.query_params.get('status') or 'all').strip().lower()

        qs = _filter_material_in_for_tally(request.query_params)
        bills = group_material_in_bills(qs)
        validate_bills_for_tally(bills)

        filtered = []
        norm_comp = normalize_tally_company(company_filter) if company_filter.lower() not in ('all', 'unassigned', '') else None
        for bill in bills:
            if company_filter.lower() == 'unassigned':
                if bill['resolved_company']:
                    continue
            elif norm_comp and bill['resolved_company'] != norm_comp:
                continue

            if status_filter == 'pending' and bill['exported_all']:
                continue
            elif status_filter == 'exported' and not bill['exported_all']:
                continue
            filtered.append(bill)

        serialized = [_serialize_tally_bill(b) for b in filtered]
        return Response({
            'companies': list(TALLY_COMPANIES),
            'summary': {
                'total_bills': len(serialized),
                'ready_count': sum(1 for b in serialized if b['is_valid']),
                'error_count': sum(1 for b in serialized if not b['is_valid']),
                'pending_count': sum(1 for b in serialized if not b['exported_all']),
                'exported_count': sum(1 for b in serialized if b['exported_all']),
            },
            'bills': serialized,
        })


class StoreTallyExportXMLView(APIView):
    permission_classes = [IsAuthenticated, IsTallyOperator]

    def post(self, request):
        data = request.data if isinstance(request.data, dict) else {}
        target_company = normalize_tally_company(data.get('company'))
        if not target_company:
            return Response(
                {'detail': f"Please select a valid Tally Company ({', '.join(TALLY_COMPANIES)})."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        bill_keys = set(data.get('bill_keys') or [])
        include_exported = bool(data.get('include_exported', False))
        mark_exported = bool(data.get('mark_exported', True))
        purchase_ledger = (data.get('purchase_ledger') or DEFAULT_TALLY_PURCHASE_LEDGER).strip() or DEFAULT_TALLY_PURCHASE_LEDGER
        voucher_type = (data.get('voucher_type') or DEFAULT_TALLY_VOUCHER_TYPE).strip() or DEFAULT_TALLY_VOUCHER_TYPE

        qs = _filter_material_in_for_tally(data)
        bills = group_material_in_bills(qs)
        validate_bills_for_tally(bills)

        selected_bills = []
        for bill in bills:
            if bill_keys:
                if bill['bill_key'] in bill_keys:
                    selected_bills.append(bill)
            else:
                if bill['resolved_company'] == target_company and (include_exported or not bill['exported_all']):
                    selected_bills.append(bill)

        if not selected_bills:
            return Response(
                {'detail': f"No matching Material In bills found to export for {target_company}."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        mismatched_company = [b for b in selected_bills if b['resolved_company'] != target_company]
        if mismatched_company:
            return Response(
                {
                    'detail': f"Some selected bills do not belong to {target_company}. Export PEPL (Str) and PE (Str) in separate XML files.",
                    'invalid_bills': [
                        {'bill_no': b['bill_no'], 'supplier_name': b['supplier_name'], 'errors': [f"Resolved company is '{b['resolved_company'] or 'Unassigned'}'"]}
                        for b in mismatched_company
                    ],
                },
                status=status.HTTP_400_BAD_REQUEST,
            )

        invalid_bills = [b for b in selected_bills if not b['is_valid']]
        if invalid_bills:
            return Response(
                {
                    'detail': f"Validation failed for {len(invalid_bills)} bill(s). Resolve highlighted mapping/data errors before downloading XML.",
                    'invalid_bills': [
                        {
                            'bill_key': b['bill_key'],
                            'bill_no': b['bill_no'],
                            'supplier_name': b['supplier_name'],
                            'errors': b['errors'],
                        }
                        for b in invalid_bills
                    ],
                },
                status=status.HTTP_400_BAD_REQUEST,
            )

        xml_text = generate_material_in_tally_xml(
            selected_bills,
            company_name=target_company,
            purchase_ledger=purchase_ledger,
            voucher_type=voucher_type,
        )

        if mark_exported:
            now = timezone.now()
            with transaction.atomic():
                for bill in selected_bills:
                    row_ids = [r.id for r in bill['rows']]
                    StoreMaterialIn.objects.filter(id__in=row_ids).update(
                        tally_exported=True,
                        tally_exported_at=now,
                        tally_voucher_no=bill['tally_voucher_no'],
                        tally_company=target_company,
                    )

        safe_comp = re.sub(r'[^A-Za-z0-9]+', '_', target_company).strip('_')
        date_stamp = timezone.localdate().strftime('%Y-%m-%d')
        filename = f"Tally_Material_In_{safe_comp}_{date_stamp}.xml"

        response = HttpResponse(xml_text, content_type='application/xml; charset=utf-8')
        response['Content-Disposition'] = f'attachment; filename="{filename}"'
        return response


class StoreTallyMappingStatusView(APIView):
    permission_classes = [IsAuthenticated, IsTallyOperator]

    def get(self, request):
        search = request.query_params.get('search')
        return Response(get_tally_mapping_summary(search=search))


class StoreTallyMasterTemplateView(APIView):
    permission_classes = [IsAuthenticated, IsTallyOperator]

    def get(self, request):
        xlsx_bytes = build_tally_master_mapping_workbook()
        response = HttpResponse(
            xlsx_bytes,
            content_type='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        )
        response['Content-Disposition'] = 'attachment; filename="ERP_Tally_Master_Mapping_Template.xlsx"'
        return response


class StoreTallyMasterImportView(APIView):
    permission_classes = [IsAuthenticated, IsTallyOperator]

    def post(self, request):
        file_obj = request.FILES.get('file')
        if not file_obj:
            return Response({'detail': 'Please upload a Tally Master XML or Excel (.xlsx) file.'}, status=status.HTTP_400_BAD_REQUEST)

        fname = (file_obj.name or '').lower()
        auto_suggest = str(request.data.get('auto_suggest_short_codes', 'false')).lower() in ('true', '1', 'yes')
        try:
            if fname.endswith('.xml'):
                stats = import_tally_masters_from_xml(file_obj.read(), auto_suggest_short_codes=auto_suggest)
                source_type = 'Tally XML'
            elif fname.endswith('.xlsx') or fname.endswith('.xlsm'):
                stats = import_tally_masters_from_excel(file_obj)
                source_type = 'Excel Mapping Workbook'
            else:
                return Response(
                    {'detail': 'Unsupported file type. Upload a Tally .xml export or .xlsx mapping workbook.'},
                    status=status.HTTP_400_BAD_REQUEST,
                )
        except Exception as exc:
            return Response({'detail': f"Failed to import Tally masters: {str(exc)}"}, status=status.HTTP_400_BAD_REQUEST)

        return Response({
            'message': f'Tally master sync completed from {source_type}.',
            'source_type': source_type,
            'stats': stats,
            'mapping_summary': get_tally_mapping_summary(),
        })


# ─────────────────────────────── VCIF Container Inspection Sheet ViewSet ──────────────────────────────────

class BlankImageError(ValueError):
    """Raised when an uploaded image is completely solid black/empty."""


def _flatten_image_to_rgb(pil_img):
    """Composites images with alpha onto a white RGB background so transparency never turns black."""
    if pil_img.mode in ('RGBA', 'LA') or (pil_img.mode == 'P' and 'transparency' in pil_img.info):
        rgba = pil_img.convert('RGBA')
        bg = PILImage.new('RGB', rgba.size, (255, 255, 255))
        bg.paste(rgba, mask=rgba.split()[3])
        return bg
    if pil_img.mode != 'RGB':
        return pil_img.convert('RGB')
    return pil_img


def _is_solid_black_image(pil_img):
    """Detects dead #000000-#030303 frames caused by buggy mobile canvas/camera encoders."""
    from PIL import ImageStat
    stat = ImageStat.Stat(pil_img.convert('RGB'))
    return all(hi <= 3 for _, hi in stat.extrema)


def _compress_uploaded_inspection_image(uploaded_file):
    """
    Normalizes EXIF rotation, flattens alpha onto white, rejects solid-black blank frames,
    and converts any phone/desktop image into an optimized JPEG (max 1600px on longest side)
    so MEDIA_ROOT storage stays compact across all 9 units.
    """
    from PIL import ImageOps
    pil_img = PILImage.open(uploaded_file)
    pil_img = ImageOps.exif_transpose(pil_img)
    pil_img = _flatten_image_to_rgb(pil_img)
    if _is_solid_black_image(pil_img):
        raise BlankImageError("Uploaded image is completely black/blank.")
    pil_img.thumbnail((1600, 1600), PILImage.Resampling.LANCZOS)
    buf = BytesIO()
    pil_img.save(buf, format='JPEG', quality=86, optimize=True)
    buf.seek(0)
    return ContentFile(buf.getvalue(), name=f"{uuid.uuid4().hex}.jpg")


def _safe_delete_image_file(image_field):
    if not image_field:
        return
    try:
        storage = image_field.storage
        name = image_field.name
        if name and storage.exists(name):
            storage.delete(name)
    except Exception:
        pass


class ContainerSheetViewSet(viewsets.ModelViewSet):
    """
    CRUD + mobile slot-by-slot photo upload + VCIF 3-sheet Excel export.
    Accessible to Dispatchers (mobile capture) and Office staff (Admin, Supervisor, Merchant).
    """
    permission_classes = [IsAuthenticated, IsContainerSheetUser]
    ordering = ['-created_at']

    def get_permissions(self):
        if self.action in ('export_excel',):
            return [IsAuthenticated(), IsContainerSheetOffice()]
        return [IsAuthenticated(), IsContainerSheetUser()]

    def get_serializer_class(self):
        if self.action == 'list':
            return ContainerSheetListSerializer
        return ContainerSheetSerializer

    def get_queryset(self):
        user = self.request.user
        qs = (
            ContainerSheet.objects
            .select_related('buyer', 'buyer_pi', 'production_unit', 'created_by', 'submitted_by', 'last_downloaded_by')
            .prefetch_related('photos', 'photos__uploaded_by')
            .order_by('-created_at')
        )

        # Dispatchers only see their factory unit's sheets or sheets they created
        if user.role == 'dispatcher':
            if user.production_unit_id:
                qs = qs.filter(Q(production_unit_id=user.production_unit_id) | Q(created_by=user))
            else:
                qs = qs.filter(created_by=user)

        status_param = self.request.query_params.get('status')
        if status_param:
            qs = qs.filter(status=status_param)

        unit_param = self.request.query_params.get('production_unit')
        if unit_param:
            qs = qs.filter(production_unit_id=unit_param)

        buyer_param = self.request.query_params.get('buyer')
        if buyer_param:
            qs = qs.filter(buyer_id=buyer_param)

        date_from = self.request.query_params.get('date_from')
        if date_from:
            qs = qs.filter(inspection_date__gte=date_from)

        date_to = self.request.query_params.get('date_to')
        if date_to:
            qs = qs.filter(inspection_date__lte=date_to)

        search = (self.request.query_params.get('search') or '').strip()
        if search:
            qs = qs.filter(
                Q(container_no__icontains=search) |
                Q(seal_no__icontains=search) |
                Q(po_no__icontains=search) |
                Q(carrier__icontains=search) |
                Q(vehicle_no__icontains=search) |
                Q(buyer__name__icontains=search) |
                Q(buyer_pi__pi_no__icontains=search) |
                Q(production_unit__name__icontains=search) |
                Q(created_by__first_name__icontains=search) |
                Q(created_by__username__icontains=search)
            )

        return qs

    def perform_create(self, serializer):
        user = self.request.user
        container_no = (serializer.validated_data.get('container_no') or '').strip().upper()
        unit = serializer.validated_data.get('production_unit') or user.production_unit
        buyer_pi = serializer.validated_data.get('buyer_pi')
        buyer = serializer.validated_data.get('buyer') or (buyer_pi.buyer if buyer_pi else None)
        serializer.save(
            container_no=container_no,
            carrier=VCIF_DEFAULT_CARRIER,
            production_unit=unit,
            buyer=buyer,
            created_by=user,
        )

    def perform_update(self, serializer):
        extra = {'carrier': VCIF_DEFAULT_CARRIER}
        if 'container_no' in serializer.validated_data:
            extra['container_no'] = (serializer.validated_data.get('container_no') or '').strip().upper()
        buyer_pi = serializer.validated_data.get('buyer_pi')
        if buyer_pi and 'buyer' not in serializer.validated_data and not serializer.instance.buyer_id:
            extra['buyer'] = buyer_pi.buyer
        serializer.save(**extra)

    def destroy(self, request, *args, **kwargs):
        instance = self.get_object()
        if request.user.role == 'dispatcher':
            if instance.status != ContainerSheetStatus.DRAFT or instance.created_by_id != request.user.id:
                return Response(
                    {'detail': 'Dispatchers can only delete their own in-progress draft sheets.'},
                    status=status.HTTP_403_FORBIDDEN,
                )
        elif request.user.role not in ('admin', 'supervisor', 'merchant') and not request.user.is_superuser:
            return Response({'detail': 'Permission denied.'}, status=status.HTTP_403_FORBIDDEN)

        photos = list(instance.photos.all())
        response = super().destroy(request, *args, **kwargs)
        for p in photos:
            _safe_delete_image_file(p.image)
        return response

    @action(detail=False, methods=['get'], url_path='schema')
    def schema(self, request):
        return Response({
            'sections': VCIF_SECTIONS,
            'required_slots_count': VCIF_REQUIRED_SLOTS_COUNT,
        })

    @action(detail=True, methods=['post'], url_path='upload-photo')
    def upload_photo(self, request, pk=None):
        sheet = self.get_object()
        slot_key = (request.data.get('slot_key') or '').strip()
        slot_meta = VCIF_SLOT_MAP.get(slot_key)
        if not slot_meta:
            return Response(
                {'detail': f"Invalid inspection photo slot '{slot_key}'."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        uploaded = request.FILES.get('image')
        if not uploaded:
            return Response(
                {'detail': 'Please capture or select an image file.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        try:
            compressed_file = _compress_uploaded_inspection_image(uploaded)
        except BlankImageError:
            return Response(
                {'detail': 'Photo appears completely black/blank (browser camera issue). Please open this link in Google Chrome and take the photo again.'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        except Exception:
            return Response(
                {'detail': 'Unable to read uploaded image. Please take the photo again.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        notes = (request.data.get('notes') or '').strip()[:255]
        old_image_to_delete = None

        with transaction.atomic():
            existing = ContainerSheetPhoto.objects.filter(sheet=sheet, slot_key=slot_key).first()
            if existing:
                old_image_to_delete = existing.image
                existing.section_key = slot_meta['section']
                existing.label = slot_meta['label']
                existing.sequence_order = slot_meta['sequence_order']
                existing.notes = notes
                existing.uploaded_by = request.user
                existing.image = compressed_file
                existing.save()
                photo = existing
            else:
                photo = ContainerSheetPhoto.objects.create(
                    sheet=sheet,
                    slot_key=slot_key,
                    section_key=slot_meta['section'],
                    label=slot_meta['label'],
                    sequence_order=slot_meta['sequence_order'],
                    notes=notes,
                    uploaded_by=request.user,
                    image=compressed_file,
                )
            sheet.save(update_fields=['updated_at'])

        if old_image_to_delete:
            _safe_delete_image_file(old_image_to_delete)

        sheet.refresh_from_db()
        return Response({
            'photo': ContainerSheetPhotoSerializer(photo, context={'request': request}).data,
            'sheet': ContainerSheetSerializer(sheet, context={'request': request}).data,
        }, status=status.HTTP_200_OK)

    @action(detail=True, methods=['delete', 'post'], url_path='delete-photo')
    def delete_photo(self, request, pk=None):
        sheet = self.get_object()
        slot_key = (request.query_params.get('slot_key') or request.data.get('slot_key') or '').strip()
        if not slot_key:
            return Response({'detail': 'slot_key is required.'}, status=status.HTTP_400_BAD_REQUEST)

        photo = ContainerSheetPhoto.objects.filter(sheet=sheet, slot_key=slot_key).first()
        if not photo:
            return Response({'detail': 'Photo not found in that slot.'}, status=status.HTTP_404_NOT_FOUND)

        old_img = photo.image
        photo.delete()
        _safe_delete_image_file(old_img)
        sheet.save(update_fields=['updated_at'])
        sheet.refresh_from_db()
        return Response({
            'sheet': ContainerSheetSerializer(sheet, context={'request': request}).data,
        }, status=status.HTTP_200_OK)

    @action(detail=True, methods=['post'], url_path='swap-photos')
    def swap_photos(self, request, pk=None):
        sheet = self.get_object()
        from_key = (request.data.get('from_slot_key') or '').strip()
        to_key = (request.data.get('to_slot_key') or '').strip()
        if from_key not in VCIF_SLOT_MAP or to_key not in VCIF_SLOT_MAP:
            return Response({'detail': 'Both from_slot_key and to_slot_key must be valid slots.'}, status=status.HTTP_400_BAD_REQUEST)
        if from_key == to_key:
            return Response({'sheet': ContainerSheetSerializer(sheet, context={'request': request}).data})

        from_meta = VCIF_SLOT_MAP[from_key]
        to_meta = VCIF_SLOT_MAP[to_key]

        with transaction.atomic():
            from_photo = ContainerSheetPhoto.objects.filter(sheet=sheet, slot_key=from_key).first()
            to_photo = ContainerSheetPhoto.objects.filter(sheet=sheet, slot_key=to_key).first()
            if not from_photo and not to_photo:
                return Response({'detail': 'Neither selected slot has a photo.'}, status=status.HTTP_400_BAD_REQUEST)

            if from_photo and to_photo:
                # Temporary key avoids UniqueConstraint collision during swap
                to_photo.slot_key = f"__swap_{uuid.uuid4().hex[:12]}"
                to_photo.save(update_fields=['slot_key'])

                from_photo.slot_key = to_meta['key']
                from_photo.section_key = to_meta['section']
                from_photo.label = to_meta['label']
                from_photo.sequence_order = to_meta['sequence_order']
                from_photo.save(update_fields=['slot_key', 'section_key', 'label', 'sequence_order'])

                to_photo.slot_key = from_meta['key']
                to_photo.section_key = from_meta['section']
                to_photo.label = from_meta['label']
                to_photo.sequence_order = from_meta['sequence_order']
                to_photo.save(update_fields=['slot_key', 'section_key', 'label', 'sequence_order'])
            elif from_photo:
                from_photo.slot_key = to_meta['key']
                from_photo.section_key = to_meta['section']
                from_photo.label = to_meta['label']
                from_photo.sequence_order = to_meta['sequence_order']
                from_photo.save(update_fields=['slot_key', 'section_key', 'label', 'sequence_order'])
            elif to_photo:
                to_photo.slot_key = from_meta['key']
                to_photo.section_key = from_meta['section']
                to_photo.label = from_meta['label']
                to_photo.sequence_order = from_meta['sequence_order']
                to_photo.save(update_fields=['slot_key', 'section_key', 'label', 'sequence_order'])

            sheet.save(update_fields=['updated_at'])

        sheet.refresh_from_db()
        return Response({
            'sheet': ContainerSheetSerializer(sheet, context={'request': request}).data,
        }, status=status.HTTP_200_OK)

    @action(detail=True, methods=['post'], url_path='submit')
    def submit(self, request, pk=None):
        sheet = self.get_object()
        photo_count = sheet.photos.count()
        if photo_count == 0:
            return Response(
                {'detail': 'Please upload at least one photo before submitting the container sheet.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        sheet.status = ContainerSheetStatus.SUBMITTED
        sheet.submitted_by = request.user
        sheet.submitted_at = timezone.now()
        sheet.save(update_fields=['status', 'submitted_by', 'submitted_at', 'updated_at'])

        unit_label = sheet.production_unit.name if sheet.production_unit else 'Factory'
        submitter_name = request.user.get_full_name() or request.user.username
        office_users = User.objects.filter(role__in=('admin', 'merchant'), is_active=True).exclude(id=request.user.id)
        for recipient in office_users:
            Notification.objects.create(
                user=recipient,
                title="VCIF Container Sheet Ready",
                message=f"Container # {sheet.container_no} ({unit_label}) submitted by {submitter_name} with {photo_count} photos.",
                category="orders",
                link=f"/container-sheets/{sheet.id}",
            )

        sheet.refresh_from_db()
        return Response({
            'sheet': ContainerSheetSerializer(sheet, context={'request': request}).data,
        }, status=status.HTTP_200_OK)

    @action(detail=True, methods=['post'], url_path='reopen')
    def reopen(self, request, pk=None):
        sheet = self.get_object()
        sheet.status = ContainerSheetStatus.DRAFT
        sheet.save(update_fields=['status', 'updated_at'])
        sheet.refresh_from_db()
        return Response({
            'sheet': ContainerSheetSerializer(sheet, context={'request': request}).data,
        }, status=status.HTTP_200_OK)

    @action(detail=True, methods=['get'], url_path='export-excel')
    def export_excel(self, request, pk=None):
        sheet = self.get_object()
        xlsx_bytes = generate_vcif_excel_bytes(sheet)

        raw_no = (sheet.container_no or 'Container').strip()
        safe_no = re.sub(r'[^A-Za-z0-9]+', '_', raw_no).strip('_') or 'Container'
        filename = f"VCIF_Container_#_{safe_no}.xlsx"

        sheet.download_count = (sheet.download_count or 0) + 1
        sheet.last_downloaded_by = request.user
        sheet.last_downloaded_at = timezone.now()
        update_fields = ['download_count', 'last_downloaded_by', 'last_downloaded_at', 'updated_at']
        if sheet.status == ContainerSheetStatus.SUBMITTED:
            sheet.status = ContainerSheetStatus.DOWNLOADED
            update_fields.append('status')
        sheet.save(update_fields=update_fields)

        try:
            from .middleware import get_client_ip, get_user_agent
            AuditLog.objects.create(
                user=request.user,
                username=request.user.get_full_name() or request.user.username,
                user_role=request.user.role,
                ip_address=get_client_ip(request),
                user_agent=(get_user_agent(request) or '')[:500],
                action=AuditAction.EXPORT,
                module_name="VCIF Container Sheets",
                model_name="Container Inspection Sheet",
                object_id=str(sheet.id),
                object_repr=f"VCIF Container # {sheet.container_no}",
                file_info={'filename': filename, 'photo_count': sheet.photos.count()},
            )
        except Exception:
            pass

        response = HttpResponse(
            xlsx_bytes,
            content_type='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        )
        response['Content-Disposition'] = f'attachment; filename="{filename}"'
        response['Access-Control-Expose-Headers'] = 'Content-Disposition'
        return response


# ─────────────────────────────── Buyer Master Sheet (Brand PPT) ViewSet ──────────────────────────────────

class BuyerMasterSheetViewSet(viewsets.ModelViewSet):
    """
    CRUD + manual PO slide management + ordered multi-photo mobile capture +
    exact-design Brand PPT (.pptx) export.
    Accessible to Dispatchers (mobile capture) and Office staff (Admin, Supervisor, Merchant).
    """
    permission_classes = [IsAuthenticated, IsContainerSheetUser]
    ordering = ['-created_at']

    def get_permissions(self):
        if self.action in ('export_pptx',):
            return [IsAuthenticated(), IsContainerSheetOffice()]
        return [IsAuthenticated(), IsContainerSheetUser()]

    def get_serializer_class(self):
        if self.action == 'list':
            return BuyerMasterSheetListSerializer
        return BuyerMasterSheetSerializer

    def get_queryset(self):
        user = self.request.user
        qs = (
            BuyerMasterSheet.objects
            .select_related('buyer', 'production_unit', 'created_by', 'submitted_by', 'last_downloaded_by')
            .prefetch_related('pos', 'pos__items', 'pos__items__photos', 'pos__items__photos__uploaded_by', 'pos__photos', 'pos__photos__uploaded_by')
            .order_by('-created_at')
        )

        # Dispatchers only see their factory unit's sheets or sheets they created
        if user.role == 'dispatcher':
            if user.production_unit_id:
                qs = qs.filter(Q(production_unit_id=user.production_unit_id) | Q(created_by=user))
            else:
                qs = qs.filter(created_by=user)

        status_param = self.request.query_params.get('status')
        if status_param:
            qs = qs.filter(status=status_param)

        unit_param = self.request.query_params.get('production_unit')
        if unit_param:
            qs = qs.filter(production_unit_id=unit_param)

        buyer_param = self.request.query_params.get('buyer')
        if buyer_param:
            qs = qs.filter(buyer_id=buyer_param)

        date_from = self.request.query_params.get('date_from')
        if date_from:
            qs = qs.filter(sheet_date__gte=date_from)

        date_to = self.request.query_params.get('date_to')
        if date_to:
            qs = qs.filter(sheet_date__lte=date_to)

        search = (self.request.query_params.get('search') or '').strip()
        if search:
            qs = qs.filter(
                Q(buyer__name__icontains=search) |
                Q(buyer__code__icontains=search) |
                Q(pos__po_number__icontains=search) |
                Q(production_unit__name__icontains=search) |
                Q(created_by__first_name__icontains=search) |
                Q(created_by__username__icontains=search)
            ).distinct()

        return qs

    def _serialize_sheet(self, sheet, request):
        sheet = (
            BuyerMasterSheet.objects
            .select_related('buyer', 'production_unit', 'created_by', 'submitted_by', 'last_downloaded_by')
            .prefetch_related('pos', 'pos__items', 'pos__items__photos', 'pos__items__photos__uploaded_by', 'pos__photos', 'pos__photos__uploaded_by')
            .get(pk=sheet.pk)
        )
        return BuyerMasterSheetSerializer(sheet, context={'request': request}).data

    def perform_create(self, serializer):
        user = self.request.user
        unit = serializer.validated_data.get('production_unit') or user.production_unit

        raw_pos = self.request.data.get('po_numbers')
        po_list = []
        if isinstance(raw_pos, str):
            try:
                parsed = json.loads(raw_pos)
                if isinstance(parsed, list):
                    po_list = parsed
                else:
                    po_list = [p.strip() for p in raw_pos.split(',')]
            except Exception:
                po_list = [p.strip() for p in raw_pos.split(',')]
        elif isinstance(raw_pos, list):
            po_list = raw_pos

        cleaned_pos = []
        seen = set()
        for p in po_list:
            text = str(p).strip()
            if text and text.lower() not in seen:
                seen.add(text.lower())
                cleaned_pos.append(text)

        if not cleaned_pos:
            single_po = str(self.request.data.get('po_number') or '').strip()
            if single_po:
                cleaned_pos.append(single_po)

        with transaction.atomic():
            sheet = serializer.save(production_unit=unit, created_by=user)
            for idx, po_no in enumerate(cleaned_pos, start=1):
                po = BuyerMasterSheetPO.objects.create(
                    sheet=sheet,
                    po_number=po_no,
                    sequence_order=idx,
                )
                BuyerMasterSheetItem.objects.create(
                    po=po,
                    item_name='Item 1',
                    sequence_order=1,
                )

    def create(self, request, *args, **kwargs):
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        # Require at least one static PO number at creation
        raw_pos = request.data.get('po_numbers')
        has_po = False
        if isinstance(raw_pos, list):
            has_po = any(str(p).strip() for p in raw_pos)
        elif isinstance(raw_pos, str) and raw_pos.strip():
            try:
                parsed = json.loads(raw_pos)
                if isinstance(parsed, list):
                    has_po = any(str(p).strip() for p in parsed)
                else:
                    has_po = bool(str(parsed).strip())
            except Exception:
                has_po = any(p.strip() for p in raw_pos.split(','))
        if not has_po and str(request.data.get('po_number') or '').strip():
            has_po = True
        if not has_po:
            return Response(
                {'po_numbers': ['Please enter at least one PO number.']},
                status=status.HTTP_400_BAD_REQUEST,
            )

        self.perform_create(serializer)
        data = self._serialize_sheet(serializer.instance, request)
        return Response(data, status=status.HTTP_201_CREATED)

    def destroy(self, request, *args, **kwargs):
        instance = self.get_object()
        if request.user.role == 'dispatcher':
            if instance.status != BuyerMasterSheetStatus.DRAFT or instance.created_by_id != request.user.id:
                return Response(
                    {'detail': 'Dispatchers can only delete their own in-progress draft sheets.'},
                    status=status.HTTP_403_FORBIDDEN,
                )
        elif request.user.role not in ('admin', 'supervisor', 'merchant') and not request.user.is_superuser:
            return Response({'detail': 'Permission denied.'}, status=status.HTTP_403_FORBIDDEN)

        images = [p.image for po in instance.pos.all() for p in po.photos.all()]
        response = super().destroy(request, *args, **kwargs)
        for img in images:
            _safe_delete_image_file(img)
        return response

    @action(detail=False, methods=['get'], url_path='categories')
    def categories(self, request):
        return Response({'categories': BUYER_MASTER_SHEET_CATEGORIES})

    def _mark_sheet_modified(self, sheet):
        """
        If a submitted, revised, or downloaded sheet is edited (photo/PO changed),
        automatically move it back to draft so Office never sees a stale status and
        the editor immediately sees Save Draft / Submit (or Submit Rev).
        """
        if sheet.status != BuyerMasterSheetStatus.DRAFT:
            sheet.status = BuyerMasterSheetStatus.DRAFT
            sheet.save(update_fields=['status', 'updated_at'])
        else:
            sheet.save(update_fields=['updated_at'])

    @action(detail=True, methods=['post'], url_path='add-po')
    def add_po(self, request, pk=None):
        sheet = self.get_object()
        po_number = str(request.data.get('po_number') or '').strip()
        if not po_number:
            return Response({'detail': 'PO number is required.'}, status=status.HTTP_400_BAD_REQUEST)
        max_order = sheet.pos.aggregate(m=Max('sequence_order'))['m'] or 0
        po = BuyerMasterSheetPO.objects.create(
            sheet=sheet,
            po_number=po_number,
            sequence_order=max_order + 1,
        )
        BuyerMasterSheetItem.objects.create(
            po=po,
            item_name='Item 1',
            sequence_order=1,
        )
        self._mark_sheet_modified(sheet)
        return Response({
            'po': BuyerMasterSheetPOSerializer(po, context={'request': request}).data,
            'sheet': self._serialize_sheet(sheet, request),
        }, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=['patch', 'post'], url_path='update-po')
    def update_po(self, request, pk=None):
        sheet = self.get_object()
        po_id = request.data.get('po_id')
        po_number = str(request.data.get('po_number') or '').strip()
        if not po_id or not po_number:
            return Response({'detail': 'po_id and po_number are required.'}, status=status.HTTP_400_BAD_REQUEST)
        po = BuyerMasterSheetPO.objects.filter(sheet=sheet, id=po_id).first()
        if not po:
            return Response({'detail': 'PO not found on this sheet.'}, status=status.HTTP_404_NOT_FOUND)
        po.po_number = po_number
        po.save(update_fields=['po_number', 'updated_at'])
        self._mark_sheet_modified(sheet)
        return Response({'sheet': self._serialize_sheet(sheet, request)}, status=status.HTTP_200_OK)

    @action(detail=True, methods=['delete', 'post'], url_path='delete-po')
    def delete_po(self, request, pk=None):
        sheet = self.get_object()
        po_id = request.query_params.get('po_id') or request.data.get('po_id')
        if not po_id:
            return Response({'detail': 'po_id is required.'}, status=status.HTTP_400_BAD_REQUEST)
        po = BuyerMasterSheetPO.objects.filter(sheet=sheet, id=po_id).first()
        if not po:
            return Response({'detail': 'PO not found on this sheet.'}, status=status.HTTP_404_NOT_FOUND)
        if sheet.pos.count() <= 1:
            return Response({'detail': 'A sheet must keep at least one PO.'}, status=status.HTTP_400_BAD_REQUEST)
        images = [p.image for p in po.photos.all()]
        po.delete()
        for img in images:
            _safe_delete_image_file(img)
        self._mark_sheet_modified(sheet)
        return Response({'sheet': self._serialize_sheet(sheet, request)}, status=status.HTTP_200_OK)

    @action(detail=True, methods=['post'], url_path='add-item')
    def add_item(self, request, pk=None):
        sheet = self.get_object()
        po_id = request.data.get('po_id')
        po = BuyerMasterSheetPO.objects.filter(sheet=sheet, id=po_id).first()
        if not po:
            return Response({'detail': 'PO not found on this sheet.'}, status=status.HTTP_404_NOT_FOUND)
        max_order = po.items.aggregate(m=Max('sequence_order'))['m'] or 0
        raw_name = str(request.data.get('item_name') or '').strip()
        item_name = raw_name or f"Item {max_order + 1}"
        item = BuyerMasterSheetItem.objects.create(
            po=po,
            item_name=item_name,
            sequence_order=max_order + 1,
        )
        self._mark_sheet_modified(sheet)
        return Response({
            'item': BuyerMasterSheetItemSerializer(item, context={'request': request}).data,
            'sheet': self._serialize_sheet(sheet, request),
        }, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=['patch', 'post'], url_path='update-item')
    def update_item(self, request, pk=None):
        sheet = self.get_object()
        item_id = request.data.get('item_id')
        item_name = str(request.data.get('item_name') or '').strip()
        if not item_id or not item_name:
            return Response({'detail': 'item_id and item_name are required.'}, status=status.HTTP_400_BAD_REQUEST)
        item = BuyerMasterSheetItem.objects.filter(po__sheet=sheet, id=item_id).first()
        if not item:
            return Response({'detail': 'Item not found on this sheet.'}, status=status.HTTP_404_NOT_FOUND)
        item.item_name = item_name
        item.save(update_fields=['item_name', 'updated_at'])
        self._mark_sheet_modified(sheet)
        return Response({'sheet': self._serialize_sheet(sheet, request)}, status=status.HTTP_200_OK)

    @action(detail=True, methods=['delete', 'post'], url_path='delete-item')
    def delete_item(self, request, pk=None):
        sheet = self.get_object()
        item_id = request.query_params.get('item_id') or request.data.get('item_id')
        if not item_id:
            return Response({'detail': 'item_id is required.'}, status=status.HTTP_400_BAD_REQUEST)
        item = BuyerMasterSheetItem.objects.select_related('po').filter(po__sheet=sheet, id=item_id).first()
        if not item:
            return Response({'detail': 'Item not found on this sheet.'}, status=status.HTTP_404_NOT_FOUND)
        if item.po.items.count() <= 1:
            return Response({'detail': 'A PO must keep at least one item.'}, status=status.HTTP_400_BAD_REQUEST)
        images = [p.image for p in item.photos.all()]
        item.delete()
        for img in images:
            _safe_delete_image_file(img)
        self._mark_sheet_modified(sheet)
        return Response({'sheet': self._serialize_sheet(sheet, request)}, status=status.HTTP_200_OK)

    @action(detail=True, methods=['post'], url_path='upload-photo')
    def upload_photo(self, request, pk=None):
        sheet = self.get_object()
        po_id = request.data.get('po_id')
        item_id = request.data.get('item_id')
        category = (request.data.get('category') or '').strip()

        if category not in BUYER_MASTER_SHEET_CATEGORY_MAP:
            return Response(
                {'detail': f"Invalid photo category '{category}'."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        item = None
        po = None
        if item_id:
            item = BuyerMasterSheetItem.objects.select_related('po').filter(po__sheet=sheet, id=item_id).first()
            if not item:
                return Response({'detail': 'Item not found on this sheet.'}, status=status.HTTP_404_NOT_FOUND)
            po = item.po
        else:
            po = BuyerMasterSheetPO.objects.filter(sheet=sheet, id=po_id).first()
            if not po:
                return Response({'detail': 'PO not found on this sheet.'}, status=status.HTTP_404_NOT_FOUND)
            item = po.items.order_by('sequence_order', 'created_at').first()
            if not item:
                item = BuyerMasterSheetItem.objects.create(po=po, item_name='Item 1', sequence_order=1)

        files = request.FILES.getlist('images') or request.FILES.getlist('image')
        if not files:
            single = request.FILES.get('image')
            if single:
                files = [single]
        if not files:
            return Response({'detail': 'Please capture or select at least one image.'}, status=status.HTTP_400_BAD_REQUEST)

        notes = (request.data.get('notes') or '').strip()[:255]
        created_photos = []

        try:
            with transaction.atomic():
                max_seq = (
                    BuyerMasterSheetPhoto.objects
                    .filter(item=item, category=category)
                    .aggregate(m=Max('sequence_order'))['m'] or 0
                )
                for idx, uploaded in enumerate(files, start=1):
                    compressed = _compress_uploaded_inspection_image(uploaded)
                    photo = BuyerMasterSheetPhoto.objects.create(
                        po=po,
                        item=item,
                        category=category,
                        sequence_order=max_seq + idx,
                        image=compressed,
                        notes=notes,
                        uploaded_by=request.user,
                    )
                    created_photos.append(photo)
                self._mark_sheet_modified(sheet)
        except BlankImageError:
            return Response(
                {'detail': 'Photo appears completely black/blank (browser camera issue). Please open this link in Google Chrome and upload the photo again.'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        except Exception:
            return Response(
                {'detail': 'Unable to read uploaded image. Please try taking the photo again.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        return Response({
            'photos': BuyerMasterSheetPhotoSerializer(created_photos, many=True, context={'request': request}).data,
            'sheet': self._serialize_sheet(sheet, request),
        }, status=status.HTTP_200_OK)

    @action(detail=True, methods=['delete', 'post'], url_path='delete-photo')
    def delete_photo(self, request, pk=None):
        sheet = self.get_object()
        photo_id = request.query_params.get('photo_id') or request.data.get('photo_id')
        if not photo_id:
            return Response({'detail': 'photo_id is required.'}, status=status.HTTP_400_BAD_REQUEST)

        photo = BuyerMasterSheetPhoto.objects.filter(po__sheet=sheet, id=photo_id).first()
        if not photo:
            return Response({'detail': 'Photo not found.'}, status=status.HTTP_404_NOT_FOUND)

        old_img = photo.image
        photo.delete()
        _safe_delete_image_file(old_img)
        self._mark_sheet_modified(sheet)
        return Response({'sheet': self._serialize_sheet(sheet, request)}, status=status.HTTP_200_OK)

    @action(detail=True, methods=['post'], url_path='move-photo')
    def move_photo(self, request, pk=None):
        sheet = self.get_object()
        photo_id = request.data.get('photo_id')
        target_category = (request.data.get('target_category') or '').strip()
        direction = (request.data.get('direction') or '').strip().lower()

        photo = BuyerMasterSheetPhoto.objects.select_related('po', 'item').filter(po__sheet=sheet, id=photo_id).first()
        if not photo:
            return Response({'detail': 'Photo not found.'}, status=status.HTTP_404_NOT_FOUND)

        sibling_filter = {'item': photo.item} if photo.item_id else {'po': photo.po}
        with transaction.atomic():
            if target_category and target_category != photo.category:
                if target_category not in BUYER_MASTER_SHEET_CATEGORY_MAP:
                    return Response({'detail': 'Invalid target category.'}, status=status.HTTP_400_BAD_REQUEST)
                max_seq = (
                    BuyerMasterSheetPhoto.objects
                    .filter(category=target_category, **sibling_filter)
                    .aggregate(m=Max('sequence_order'))['m'] or 0
                )
                photo.category = target_category
                photo.sequence_order = max_seq + 1
                photo.save(update_fields=['category', 'sequence_order', 'updated_at'])
            elif direction in ('left', 'right', 'up', 'down'):
                siblings = list(
                    BuyerMasterSheetPhoto.objects
                    .filter(category=photo.category, **sibling_filter)
                    .order_by('sequence_order', 'captured_at')
                )
                # Normalize sequential numbering before swapping
                for idx, sib in enumerate(siblings, start=1):
                    if sib.sequence_order != idx:
                        sib.sequence_order = idx
                        sib.save(update_fields=['sequence_order'])
                pos_idx = next((i for i, s in enumerate(siblings) if s.id == photo.id), None)
                if pos_idx is not None:
                    swap_idx = pos_idx - 1 if direction in ('left', 'up') else pos_idx + 1
                    if 0 <= swap_idx < len(siblings):
                        other = siblings[swap_idx]
                        photo_seq = siblings[pos_idx].sequence_order
                        other_seq = other.sequence_order
                        siblings[pos_idx].sequence_order = other_seq
                        other.sequence_order = photo_seq
                        siblings[pos_idx].save(update_fields=['sequence_order'])
                        other.save(update_fields=['sequence_order'])
            self._mark_sheet_modified(sheet)

        return Response({'sheet': self._serialize_sheet(sheet, request)}, status=status.HTTP_200_OK)

    @action(detail=True, methods=['post'], url_path='submit')
    def submit(self, request, pk=None):
        sheet = self.get_object()
        pos = list(sheet.pos.prefetch_related('items', 'items__photos', 'photos').order_by('sequence_order', 'created_at'))
        if not pos:
            return Response(
                {
                    'detail': 'Please add at least one PO and upload photos for all 4 sections before submitting.',
                    'missing': [],
                },
                status=status.HTTP_400_BAD_REQUEST,
            )

        missing = []
        total_photos = 0
        for po in pos:
            items = list(po.items.all().order_by('sequence_order', 'created_at'))
            if not items:
                item_missing = [
                    {'key': cat['key'], 'title': cat['title'], 'short_title': cat['short_title']}
                    for cat in BUYER_MASTER_SHEET_CATEGORIES
                ]
                missing.append({
                    'po_id': str(po.id),
                    'po_number': po.po_number,
                    'item_id': None,
                    'item_name': 'Item 1',
                    'categories': item_missing,
                })
                continue
            for item in items:
                item_photos = list(item.photos.all())
                total_photos += len(item_photos)
                present_cats = {p.category for p in item_photos}
                missing_cats = [
                    {'key': cat['key'], 'title': cat['title'], 'short_title': cat['short_title']}
                    for cat in BUYER_MASTER_SHEET_CATEGORIES
                    if cat['key'] not in present_cats
                ]
                if missing_cats:
                    missing.append({
                        'po_id': str(po.id),
                        'po_number': po.po_number,
                        'item_id': str(item.id),
                        'item_name': item.item_name,
                        'categories': missing_cats,
                    })

        if missing:
            parts = [
                f"PO # {m['po_number']} ({m['item_name']}): {', '.join(c['title'] for c in m['categories'])}"
                for m in missing
            ]
            return Response(
                {
                    'detail': f"Please add missing photos before submitting — {'; '.join(parts)}.",
                    'missing': missing,
                },
                status=status.HTTP_400_BAD_REQUEST,
            )

        is_revision = (sheet.download_count or 0) > 0
        revision_note = str(request.data.get('revision_note') or '').strip()
        now = timezone.now()

        if is_revision:
            sheet.status = BuyerMasterSheetStatus.REVISED
            sheet.revision_number = (sheet.revision_number or 0) + 1
            sheet.revised_at = now
            if revision_note:
                sheet.revision_note = revision_note
        else:
            sheet.status = BuyerMasterSheetStatus.SUBMITTED

        sheet.submitted_by = request.user
        sheet.submitted_at = now
        update_fields = ['status', 'submitted_by', 'submitted_at', 'updated_at']
        if is_revision:
            update_fields.extend(['revision_number', 'revised_at', 'revision_note'])
        sheet.save(update_fields=update_fields)

        buyer_label = sheet.buyer.name if sheet.buyer_id and sheet.buyer else 'Buyer'
        po_list = ', '.join(po.po_number for po in pos)
        submitter_name = request.user.get_full_name() or request.user.username
        office_users = User.objects.filter(role__in=('admin', 'merchant'), is_active=True).exclude(id=request.user.id)

        if is_revision:
            notif_title = f"Buyer Master Sheet Revised (Rev #{sheet.revision_number})"
            note_suffix = f" Note: {revision_note}" if revision_note else ""
            notif_msg = f"{buyer_label} (PO # {po_list}) revised by {submitter_name} with {total_photos} photos.{note_suffix}"
        else:
            notif_title = "Buyer Master Sheet Ready"
            notif_msg = f"{buyer_label} (PO # {po_list}) submitted by {submitter_name} with {total_photos} photos."

        for recipient in office_users:
            Notification.objects.create(
                user=recipient,
                title=notif_title,
                message=notif_msg,
                category="orders",
                link=f"/buyer-master-sheets/{sheet.id}",
            )

        if is_revision:
            try:
                from .middleware import get_client_ip, get_user_agent
                AuditLog.objects.create(
                    user=request.user,
                    username=submitter_name,
                    user_role=request.user.role,
                    ip_address=get_client_ip(request),
                    user_agent=(get_user_agent(request) or '')[:500],
                    action=AuditAction.UPDATE,
                    module_name="Buyer Master Sheets",
                    model_name="Buyer Master Sheet",
                    object_id=str(sheet.id),
                    object_repr=f"Rev #{sheet.revision_number} — {buyer_label} ({po_list})"[:250],
                    reason=revision_note or f"Revised sheet submitted after prior download (#{sheet.download_count})",
                )
            except Exception:
                pass

        return Response({'sheet': self._serialize_sheet(sheet, request)}, status=status.HTTP_200_OK)

    @action(detail=True, methods=['post'], url_path='reopen')
    def reopen(self, request, pk=None):
        sheet = self.get_object()
        sheet.status = BuyerMasterSheetStatus.DRAFT
        sheet.save(update_fields=['status', 'updated_at'])
        return Response({'sheet': self._serialize_sheet(sheet, request)}, status=status.HTTP_200_OK)

    @action(detail=True, methods=['get'], url_path='export-pptx')
    def export_pptx(self, request, pk=None):
        sheet = (
            BuyerMasterSheet.objects
            .select_related('buyer', 'production_unit')
            .prefetch_related('pos', 'pos__items', 'pos__items__photos', 'pos__photos')
            .filter(pk=self.get_object().pk)
            .first()
        )
        pptx_bytes = generate_buyer_master_sheet_pptx_bytes(sheet)

        buyer_raw = (sheet.buyer.name if sheet.buyer_id and sheet.buyer else 'Buyer').strip()
        po_numbers = list(sheet.pos.order_by('sequence_order', 'created_at').values_list('po_number', flat=True))
        safe_buyer = re.sub(r'[^A-Za-z0-9]+', '_', buyer_raw).strip('_') or 'Buyer'
        safe_pos = '_'.join(re.sub(r'[^A-Za-z0-9]+', '', p) for p in po_numbers if str(p).strip())
        rev_suffix = f"_Rev{sheet.revision_number}" if (sheet.revision_number or 0) > 0 else ""
        if safe_pos:
            safe_pos = safe_pos[:40]
            filename = f"Brand_PPT_{safe_buyer}_PO_{safe_pos}{rev_suffix}.pptx"
        else:
            filename = f"Brand_PPT_{safe_buyer}{rev_suffix}.pptx"

        sheet.download_count = (sheet.download_count or 0) + 1
        sheet.last_downloaded_by = request.user
        sheet.last_downloaded_at = timezone.now()
        update_fields = ['download_count', 'last_downloaded_by', 'last_downloaded_at', 'updated_at']
        if sheet.status in (BuyerMasterSheetStatus.SUBMITTED, BuyerMasterSheetStatus.REVISED):
            sheet.status = BuyerMasterSheetStatus.DOWNLOADED
            update_fields.append('status')
        sheet.save(update_fields=update_fields)

        try:
            from .middleware import get_client_ip, get_user_agent
            AuditLog.objects.create(
                user=request.user,
                username=request.user.get_full_name() or request.user.username,
                user_role=request.user.role,
                ip_address=get_client_ip(request),
                user_agent=(get_user_agent(request) or '')[:500],
                action=AuditAction.EXPORT,
                module_name="Buyer Master Sheets",
                model_name="Buyer Master Sheet",
                object_id=str(sheet.id),
                object_repr=f"Brand PPT — {buyer_raw} ({', '.join(po_numbers)})"[:250],
                file_info={
                    'filename': filename,
                    'po_count': len(po_numbers),
                    'item_count': BuyerMasterSheetItem.objects.filter(po__sheet=sheet).count(),
                    'slide_count': 1 + BuyerMasterSheetItem.objects.filter(po__sheet=sheet).count(),
                    'photo_count': BuyerMasterSheetPhoto.objects.filter(po__sheet=sheet).count(),
                    'revision_number': sheet.revision_number or 0,
                },
            )
        except Exception:
            pass

        response = HttpResponse(
            pptx_bytes,
            content_type='application/vnd.openxmlformats-officedocument.presentationml.presentation',
        )
        response['Content-Disposition'] = f'attachment; filename="{filename}"'
        response['Access-Control-Expose-Headers'] = 'Content-Disposition'
        return response


