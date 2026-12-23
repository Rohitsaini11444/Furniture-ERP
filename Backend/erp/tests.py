import io
import openpyxl
from decimal import Decimal
import uuid
from django.core.files.uploadedfile import SimpleUploadedFile
from django.urls import reverse
from rest_framework import status
from rest_framework.test import APITestCase

from erp.models import (
    AuditLog, User, ProductionUnit, StoreItem, StoreItemCategory, StoreItemStatus,
    StoreDailyIssue, StoreMaterialReturn, StoreMaterialIn, Supplier, RoleChoices
)


class MonthlyContractorBillingTests(APITestCase):
    """
    Focused test suite for MonthlyContractorBillingView.
    Validates factory-specific isolation, parameter requirements,
    decimal accuracy, return-credit exclusion, and unassigned transaction detection.
    """

    def setUp(self):
        # Admin user for authentication
        self.admin = User.objects.create_user(
            username='admin_billing_test',
            password='testpassword123',
            role=RoleChoices.ADMIN
        )
        self.client.force_authenticate(user=self.admin)

        # Production units (factories)
        self.unit4 = ProductionUnit.objects.create(
            name='Unit 4',
            unit_code='U4_TEST'
        )
        self.unit2 = ProductionUnit.objects.create(
            name='Unit 2',
            unit_code='U2_TEST'
        )

        # Contractor
        self.contractor = User.objects.create_user(
            username='contractor_ramesh',
            first_name='Ramesh',
            last_name='Carpenter',
            role=RoleChoices.CONTRACTOR,
            production_unit=self.unit4
        )

        # Store items
        self.cat = StoreItemCategory.objects.create(name='Timber & Board')
        self.item1 = StoreItem.objects.create(
            item_code='IT-PLY-01',
            item_name='Marine Plywood 18mm',
            category=self.cat,
            unit='pcs',
            base_rate=Decimal('150.00'),
            current_rate=Decimal('150.00')
        )
        self.item2 = StoreItem.objects.create(
            item_code='IT-FVI-02',
            item_name='Fevicol SR 505',
            category=self.cat,
            unit='ltr',
            base_rate=Decimal('200.00'),
            current_rate=Decimal('200.00')
        )

        self.bill_url = reverse('store-contractor-bill')

    def test_missing_required_parameters(self):
        """API rejects missing contractor, production_unit, or month."""
        # 1. Missing all
        res = self.client.get(self.bill_url)
        self.assertEqual(res.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn('contractor parameter is required', res.data.get('error', ''))

        # 2. Missing production_unit
        res = self.client.get(self.bill_url, {'contractor': str(self.contractor.id)})
        self.assertEqual(res.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn('production_unit parameter is required', res.data.get('error', ''))

        # 3. Missing month
        res = self.client.get(self.bill_url, {
            'contractor': str(self.contractor.id),
            'production_unit': str(self.unit4.id)
        })
        self.assertEqual(res.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn('month parameter is required', res.data.get('error', ''))

    def test_invalid_contractor_or_unit_not_found(self):
        """API returns 404 for invalid UUID or non-existent entity."""
        fake_uuid = str(uuid.uuid4())
        # Invalid contractor
        res = self.client.get(self.bill_url, {
            'contractor': fake_uuid,
            'production_unit': str(self.unit4.id),
            'month': 'Jul-26'
        })
        self.assertEqual(res.status_code, status.HTTP_404_NOT_FOUND)

        # Invalid unit
        res = self.client.get(self.bill_url, {
            'contractor': str(self.contractor.id),
            'production_unit': fake_uuid,
            'month': 'Jul-26'
        })
        self.assertEqual(res.status_code, status.HTTP_404_NOT_FOUND)

    def test_unit4_billing_excludes_unit2_issues(self):
        """Factory-specific: Unit 4 bill must exclude Unit 2 issues and vice versa."""
        # Issue in Unit 4: 10 pcs @ 150.00 = 1,500.00 (Chargeable)
        StoreDailyIssue.objects.create(
            voucher_no='VCH-U4-001',
            contractor=self.contractor,
            item=self.item1,
            qty=Decimal('10.000'),
            unit='pcs',
            rate=Decimal('150.00'),
            status=StoreItemStatus.CHARGE,
            production_unit=self.unit4,
            month_year='Jul-26',
            issued_by=self.admin
        )

        # Issue in Unit 2: 5 pcs @ 200.00 = 1,000.00 (Chargeable)
        StoreDailyIssue.objects.create(
            voucher_no='VCH-U2-001',
            contractor=self.contractor,
            item=self.item2,
            qty=Decimal('5.000'),
            unit='ltr',
            rate=Decimal('200.00'),
            status=StoreItemStatus.CHARGE,
            production_unit=self.unit2,
            month_year='Jul-26',
            issued_by=self.admin
        )

        # Query Unit 4 statement
        res_u4 = self.client.get(self.bill_url, {
            'contractor': str(self.contractor.id),
            'production_unit': str(self.unit4.id),
            'month': 'Jul-26'
        })
        self.assertEqual(res_u4.status_code, status.HTTP_200_OK)
        self.assertEqual(res_u4.data['total_chargeable_amount'], 1500.00)
        self.assertEqual(res_u4.data['net_payable_amt'], 1500.00)
        self.assertEqual(len(res_u4.data['chargeable_items']), 1)
        self.assertEqual(res_u4.data['chargeable_items'][0]['voucher_no'], 'VCH-U4-001')
        self.assertEqual(res_u4.data['production_unit']['name'], 'Unit 4')

        # Query Unit 2 statement
        res_u2 = self.client.get(self.bill_url, {
            'contractor': str(self.contractor.id),
            'production_unit': str(self.unit2.id),
            'month': 'Jul-26'
        })
        self.assertEqual(res_u2.status_code, status.HTTP_200_OK)
        self.assertEqual(res_u2.data['total_chargeable_amount'], 1000.00)
        self.assertEqual(res_u2.data['net_payable_amt'], 1000.00)
        self.assertEqual(len(res_u2.data['chargeable_items']), 1)
        self.assertEqual(res_u2.data['chargeable_items'][0]['voucher_no'], 'VCH-U2-001')
        self.assertEqual(res_u2.data['production_unit']['name'], 'Unit 2')

    def test_chargeable_included_and_non_chargeable_excluded(self):
        """Chargeable issues contribute to deduction; non-chargeable issues do not."""
        # Chargeable issue: 4 pcs @ 150 = 600.00
        StoreDailyIssue.objects.create(
            voucher_no='VCH-CHG-01',
            contractor=self.contractor,
            item=self.item1,
            qty=Decimal('4.000'),
            unit='pcs',
            rate=Decimal('150.00'),
            status=StoreItemStatus.CHARGE,
            production_unit=self.unit4,
            month_year='Jul-26',
            issued_by=self.admin
        )
        # Non-chargeable issue (free consumables): 2 ltr @ 200 = 400.00
        StoreDailyIssue.objects.create(
            voucher_no='VCH-NCH-01',
            contractor=self.contractor,
            item=self.item2,
            qty=Decimal('2.000'),
            unit='ltr',
            rate=Decimal('200.00'),
            status=StoreItemStatus.NON_CHARGE,
            production_unit=self.unit4,
            month_year='Jul-26',
            issued_by=self.admin
        )

        res = self.client.get(self.bill_url, {
            'contractor': str(self.contractor.id),
            'production_unit': str(self.unit4.id),
            'month': 'Jul-26'
        })
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        # Deduction should be exactly 600.00, NOT 1000.00
        self.assertEqual(res.data['total_chargeable_amount'], 600.00)
        self.assertEqual(res.data['net_payable_amt'], 600.00)
        self.assertEqual(res.data['total_non_chargeable_amount'], 400.00)
        self.assertEqual(res.data['chargeable_entries_count'], 1)
        self.assertEqual(res.data['non_chargeable_entries_count'], 1)
        self.assertEqual(res.data['total_issue_entries_count'], 2)

    def test_response_fields_contract_and_aliases(self):
        """API provides all canonical and legacy aliased fields with matching values."""
        StoreDailyIssue.objects.create(
            voucher_no='VCH-U4-ALIASES',
            contractor=self.contractor,
            item=self.item1,
            qty=Decimal('3.000'),
            unit='pcs',
            rate=Decimal('150.00'),
            status=StoreItemStatus.CHARGE,
            production_unit=self.unit4,
            month_year='Jul-26',
            issued_by=self.admin
        )

        res = self.client.get(self.bill_url, {
            'contractor': str(self.contractor.id),
            'production_unit': str(self.unit4.id),
            'month': 'Jul-26'
        })
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        data = res.data

        # Value agreement across all field aliases
        self.assertEqual(data['total_chargeable_amount'], 450.00)
        self.assertEqual(data['total_chargeable_amt'], 450.00)
        self.assertEqual(data['net_payable_amt'], 450.00)
        self.assertEqual(data['net_payable_amount'], 450.00)

        # Zero returns contract
        self.assertEqual(data['total_returned_amt'], 0.0)
        self.assertEqual(data['total_returned_amount'], 0.0)
        self.assertEqual(data['returned_items'], [])

        # Factory metadata
        self.assertEqual(data['production_unit']['id'], str(self.unit4.id))
        self.assertEqual(data['production_unit']['name'], 'Unit 4')
        self.assertEqual(data['production_unit']['unit_code'], 'U4_TEST')

    def test_unassigned_issues_detected_and_excluded_from_factory_bill(self):
        """Issues without production_unit are counted as unassigned and excluded from factory bills."""
        # Assigned to Unit 4: 5 pcs @ 150 = 750.00
        StoreDailyIssue.objects.create(
            voucher_no='VCH-ASSIGNED-01',
            contractor=self.contractor,
            item=self.item1,
            qty=Decimal('5.000'),
            unit='pcs',
            rate=Decimal('150.00'),
            status=StoreItemStatus.CHARGE,
            production_unit=self.unit4,
            month_year='Jul-26',
            issued_by=self.admin
        )

        # Unassigned issue: 3 pcs @ 150 = 450.00 (production_unit is None)
        StoreDailyIssue.objects.create(
            voucher_no='VCH-UNASSIGNED-01',
            contractor=self.contractor,
            item=self.item1,
            qty=Decimal('3.000'),
            unit='pcs',
            rate=Decimal('150.00'),
            status=StoreItemStatus.CHARGE,
            production_unit=None,
            month_year='Jul-26',
            issued_by=self.admin
        )

        res = self.client.get(self.bill_url, {
            'contractor': str(self.contractor.id),
            'production_unit': str(self.unit4.id),
            'month': 'Jul-26'
        })
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        # Bill must strictly total 750.00, NOT 1200.00
        self.assertEqual(res.data['total_chargeable_amount'], 750.00)
        self.assertEqual(res.data['net_payable_amt'], 750.00)
        self.assertEqual(len(res.data['chargeable_items']), 1)
        self.assertEqual(res.data['chargeable_items'][0]['voucher_no'], 'VCH-ASSIGNED-01')

        # Unassigned transaction is flagged
        self.assertEqual(res.data['unassigned_issues_count'], 1)

    def test_historical_material_returns_do_not_create_credits(self):
        """Historical StoreMaterialReturn entries do not deduct from contractor material bill."""
        # Issue: 10 pcs @ 150 = 1,500.00
        StoreDailyIssue.objects.create(
            voucher_no='VCH-ISSUE-RET-TEST',
            contractor=self.contractor,
            item=self.item1,
            qty=Decimal('10.000'),
            unit='pcs',
            rate=Decimal('150.00'),
            status=StoreItemStatus.CHARGE,
            production_unit=self.unit4,
            month_year='Jul-26',
            issued_by=self.admin
        )

        # Historical return entry: 2 pcs @ 150 = 300.00
        StoreMaterialReturn.objects.create(
            voucher_no='RET-HISTORICAL-01',
            contractor=self.contractor,
            item=self.item1,
            qty=Decimal('2.000'),
            unit='pcs',
            rate=Decimal('150.00'),
            status=StoreItemStatus.CHARGE,
            production_unit=self.unit4,
            month_year='Jul-26',
            returned_by=self.admin
        )

        res = self.client.get(self.bill_url, {
            'contractor': str(self.contractor.id),
            'production_unit': str(self.unit4.id),
            'month': 'Jul-26'
        })
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        # Net payable remains 1,500.00 (Returns are NOT deducted)
        self.assertEqual(res.data['total_chargeable_amount'], 1500.00)
        self.assertEqual(res.data['net_payable_amt'], 1500.00)
        self.assertEqual(res.data['total_returned_amt'], 0.0)

    def test_all_time_statement_support(self):
        """Month parameter supports 'all' for cross-month historical statements."""
        StoreDailyIssue.objects.create(
            voucher_no='VCH-M1',
            contractor=self.contractor,
            item=self.item1,
            qty=Decimal('2.000'),
            unit='pcs',
            rate=Decimal('150.00'),
            status=StoreItemStatus.CHARGE,
            production_unit=self.unit4,
            month_year='Jul-26',
            issued_by=self.admin
        )
        StoreDailyIssue.objects.create(
            voucher_no='VCH-M2',
            contractor=self.contractor,
            item=self.item1,
            qty=Decimal('3.000'),
            unit='pcs',
            rate=Decimal('150.00'),
            status=StoreItemStatus.CHARGE,
            production_unit=self.unit4,
            month_year='Aug-26',
            issued_by=self.admin
        )

        res = self.client.get(self.bill_url, {
            'contractor': str(self.contractor.id),
            'production_unit': str(self.unit4.id),
            'month': 'all'
        })
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        self.assertEqual(res.data['total_chargeable_amount'], 750.00)
        self.assertEqual(res.data['month_year'], 'All Time')
        self.assertEqual(len(res.data['chargeable_items']), 2)

    def test_existing_store_endpoints_unbroken(self):
        """Related store endpoints continue to operate as expected."""
        res_issues = self.client.get(reverse('store-daily-issue-list'))
        self.assertEqual(res_issues.status_code, status.HTTP_200_OK)

        res_units = self.client.get(reverse('production-unit-list'))
        self.assertEqual(res_units.status_code, status.HTTP_200_OK)


class ContractorMaterialReturnRetirementTests(APITestCase):
    """
    Automated test suite verifying the complete retirement of contractor material returns:
    1. New return creation is rejected with HTTP 405.
    2. Historical returns cannot be updated or deleted via API.
    3. Historical returns remain readable for auditing.
    4. Excel import of material returns is rejected with clear validation error.
    5. Template downloads and exports for material returns are rejected.
    6. Standard 4-in-1 Excel import/export remains intact without returns.
    7. Inventory stock balance formula preserves historical return credits.
    8. Supplier debit-notes and procurement returns are completely unaffected.
    """

    def setUp(self):
        self.admin = User.objects.create_user(
            username='admin_return_audit',
            password='testpassword123',
            role=RoleChoices.ADMIN
        )
        self.client.force_authenticate(user=self.admin)

        self.unit1 = ProductionUnit.objects.create(name='Factory 1', unit_code='F1')
        self.contractor = User.objects.create_user(
            username='contractor_test',
            first_name='Dev',
            last_name='Carpenter',
            role=RoleChoices.CONTRACTOR,
            production_unit=self.unit1
        )
        self.cat = StoreItemCategory.objects.create(name='Hardware', code='HDW')
        self.item = StoreItem.objects.create(
            item_code='IT-SCRW-01',
            item_name='Wood Screw 2 inch',
            category=self.cat,
            unit='pcs',
            base_rate=Decimal('2.50'),
            current_rate=Decimal('2.50')
        )
        self.supplier = Supplier.objects.create(name='Hardware Mart')

    def test_new_contractor_return_post_rejected(self):
        """POST /api/store/material-returns/ must be rejected with HTTP 405 Method Not Allowed."""
        url = reverse('store-material-return-list')
        payload = {
            'voucher_no': 'RET-2026-999',
            'return_date': '2026-08-10',
            'contractor': self.contractor.id,
            'item': self.item.id,
            'qty': '50.00',
            'unit': 'pcs',
            'rate': '2.50',
            'production_unit': self.unit1.id,
            'remark': 'Attempt to return extra screws'
        }
        res = self.client.post(url, payload, format='json')
        self.assertEqual(res.status_code, status.HTTP_405_METHOD_NOT_ALLOWED)
        self.assertIn('retired', res.data.get('detail', '').lower())
        self.assertEqual(StoreMaterialReturn.objects.count(), 0)

    def test_historical_return_update_rejected(self):
        """PUT / PATCH /api/store/material-returns/<id>/ must be rejected with HTTP 405."""
        historical_return = StoreMaterialReturn.objects.create(
            voucher_no='RET-HIST-001',
            return_date='2026-05-15',
            month_year='May-26',
            contractor=self.contractor,
            item=self.item,
            qty=Decimal('20.00'),
            unit='pcs',
            rate=Decimal('2.50'),
            total_amount=Decimal('50.00'),
            production_unit=self.unit1,
            remark='Historical return record',
            returned_by=self.admin
        )
        detail_url = reverse('store-material-return-detail', args=[historical_return.id])

        put_res = self.client.put(detail_url, {'qty': '100.00', 'remark': 'Tampered'}, format='json')
        self.assertEqual(put_res.status_code, status.HTTP_405_METHOD_NOT_ALLOWED)
        self.assertIn('historical', put_res.data.get('detail', '').lower())

        patch_res = self.client.patch(detail_url, {'qty': '100.00'}, format='json')
        self.assertEqual(patch_res.status_code, status.HTTP_405_METHOD_NOT_ALLOWED)

        historical_return.refresh_from_db()
        self.assertEqual(historical_return.qty, Decimal('20.00'))
        self.assertEqual(historical_return.remark, 'Historical return record')

    def test_historical_return_delete_rejected(self):
        """DELETE /api/store/material-returns/<id>/ must be rejected with HTTP 405."""
        historical_return = StoreMaterialReturn.objects.create(
            voucher_no='RET-HIST-002',
            return_date='2026-05-16',
            month_year='May-26',
            contractor=self.contractor,
            item=self.item,
            qty=Decimal('15.00'),
            unit='pcs',
            rate=Decimal('2.50'),
            total_amount=Decimal('37.50'),
            production_unit=self.unit1,
            returned_by=self.admin
        )
        detail_url = reverse('store-material-return-detail', args=[historical_return.id])

        del_res = self.client.delete(detail_url)
        self.assertEqual(del_res.status_code, status.HTTP_405_METHOD_NOT_ALLOWED)
        self.assertTrue(StoreMaterialReturn.objects.filter(id=historical_return.id).exists())

    def test_historical_returns_readable_for_auditing(self):
        """GET /api/store/material-returns/ and GET /<id>/ must succeed for auditing."""
        historical_return = StoreMaterialReturn.objects.create(
            voucher_no='RET-HIST-003',
            return_date='2026-05-17',
            month_year='May-26',
            contractor=self.contractor,
            item=self.item,
            qty=Decimal('10.00'),
            unit='pcs',
            rate=Decimal('2.50'),
            total_amount=Decimal('25.00'),
            production_unit=self.unit1,
            remark='Audit check',
            returned_by=self.admin
        )

        list_res = self.client.get(reverse('store-material-return-list'))
        self.assertEqual(list_res.status_code, status.HTTP_200_OK)
        results = list_res.data.get('results', list_res.data)
        self.assertTrue(any(r['voucher_no'] == 'RET-HIST-003' for r in results))

        detail_res = self.client.get(reverse('store-material-return-detail', args=[historical_return.id]))
        self.assertEqual(detail_res.status_code, status.HTTP_200_OK)
        self.assertEqual(detail_res.data['voucher_no'], 'RET-HIST-003')

    def test_contractor_return_excel_import_rejected(self):
        """POST /api/store/import-excel/ with import_type='material_return' must be rejected with HTTP 400."""
        wb = openpyxl.Workbook()
        ws = wb.active
        ws.title = "Material Returns"
        ws.append(["Voucher", "Date", "Item", "Contractor", "Qty", "Rate"])
        ws.append(["RET-TEST-01", "2026-08-01", self.item.item_code, self.contractor.username, 10, 2.50])
        buf = io.BytesIO()
        wb.save(buf)
        buf.seek(0)

        excel_file = SimpleUploadedFile(
            'test_returns.xlsx',
            buf.getvalue(),
            content_type='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        )

        res = self.client.post(
            reverse('store-import-excel'),
            {'file': excel_file, 'import_type': 'material_return'},
            format='multipart'
        )
        self.assertEqual(res.status_code, status.HTTP_400_BAD_REQUEST)
        error_msg = res.data.get('error') or res.data.get('detail') or ''
        self.assertIn('retired', error_msg.lower())

    def test_material_return_template_and_export_rejected(self):
        """Template download and selected export for material returns must return HTTP 400."""
        tmpl_res = self.client.get(reverse('store-export-template'), {'type': 'material_return'})
        self.assertEqual(tmpl_res.status_code, status.HTTP_400_BAD_REQUEST)

        export_res = self.client.post(reverse('store-export-selected'), {'module': 'material_return'}, format='json')
        self.assertEqual(export_res.status_code, status.HTTP_400_BAD_REQUEST)

        bulk_del_res = self.client.post(
            reverse('store-bulk-delete'),
            {'module': 'material_return', 'selected_ids': [1, 2, 3]},
            format='json'
        )
        self.assertEqual(bulk_del_res.status_code, status.HTTP_400_BAD_REQUEST)

    def test_standard_4in1_template_and_export_intact(self):
        """Unified 4-in-1 template download remains intact and does NOT include returns sheet."""
        tmpl_res = self.client.get(reverse('store-export-template'), {'type': 'unified_master'})
        self.assertEqual(tmpl_res.status_code, status.HTTP_200_OK)

        wb = openpyxl.load_workbook(io.BytesIO(tmpl_res.content))
        sheet_names = wb.sheetnames
        self.assertIn('Item Master', sheet_names)
        self.assertIn('Contractors-Supplier', sheet_names)
        self.assertIn('Material In', sheet_names)
        self.assertIn('Daily Issue Entry', sheet_names)
        self.assertNotIn('Material Returns', sheet_names)
        self.assertNotIn('Returns', sheet_names)

        export_items_res = self.client.post(reverse('store-export-selected'), {'module': 'items'}, format='json')
        self.assertEqual(export_items_res.status_code, status.HTTP_200_OK)

    def test_stock_balance_formula_preserves_historical_returns(self):
        """StoreItem balance calculations continue to include historical returns in inventory balance."""
        StoreMaterialIn.objects.create(
            voucher_no='INW-STK-001',
            inward_date='2026-05-01',
            supplier=self.supplier,
            item=self.item,
            qty=Decimal('100.00'),
            unit='pcs',
            bill_rate=Decimal('2.50'),
            total_amount=Decimal('250.00'),
            received_by=self.admin
        )
        StoreMaterialReturn.objects.create(
            voucher_no='RET-STK-001',
            return_date='2026-05-10',
            contractor=self.contractor,
            item=self.item,
            qty=Decimal('15.00'),
            unit='pcs',
            rate=Decimal('2.50'),
            total_amount=Decimal('37.50'),
            production_unit=self.unit1,
            returned_by=self.admin
        )
        StoreDailyIssue.objects.create(
            voucher_no='ISS-STK-001',
            issue_date='2026-05-12',
            contractor=self.contractor,
            item=self.item,
            qty=Decimal('25.00'),
            unit='pcs',
            rate=Decimal('2.50'),
            total_amount=Decimal('62.50'),
            production_unit=self.unit1,
            issued_by=self.admin
        )

        self.item.refresh_from_db()
        self.assertEqual(self.item.total_stock_qty, Decimal('100.00'))
        self.assertEqual(self.item.total_returned_qty, Decimal('15.00'))
        self.assertEqual(self.item.total_issued_qty, Decimal('25.00'))
        # Balance = Inward (100) + Returned (15) - Issued (25) = 90
        self.assertEqual(self.item.balance_stock_qty, Decimal('90.00'))

    def test_supplier_debit_notes_and_procurement_unaffected(self):
        """Supplier debit notes and tax invoice endpoints remain unaffected."""
        dn_res = self.client.get(reverse('supplier-debit-note-list'))
        self.assertEqual(dn_res.status_code, status.HTTP_200_OK)

        ti_res = self.client.get(reverse('supplier-tax-invoice-list'))
        self.assertEqual(ti_res.status_code, status.HTTP_200_OK)

        po_res = self.client.get(reverse('supplier-po-list'))
        self.assertEqual(po_res.status_code, status.HTTP_200_OK)


class BuyerPIExportTests(APITestCase):
    """
    Test suite for Buyer PI Excel export with multiple formats and item selection:
    1. General PI format with all items.
    2. General PI format with selective item filtering.
    3. EF PI format with all items.
    4. EF PI format with selective item filtering.
    """

    def setUp(self):
        from erp.models import Buyer, BuyerPI, BuyerPIItem, BuyerMaster, Sample, Finish, FinishCategory
        self.admin = User.objects.create_user(
            username='admin_pi_export',
            password='testpassword123',
            role=RoleChoices.ADMIN
        )
        self.client.force_authenticate(user=self.admin)

        self.buyer = Buyer.objects.create(
            name="Proceed Your Commerce S.L.",
            code="PYC01",
            address="Poligono Industrial La Florida Alicante Spain",
            phone="+34 678064958",
            email="purchases04@europefurni.com"
        )

        self.finish_walnut = Finish.objects.create(
            name="Walnut Finish",
            finish_code="W01",
            category=FinishCategory.WOOD,
            color="Walnut"
        )

        self.sample1 = Sample.objects.create(
            sample_id="SMP-NIGHT-01",
            product_name="Small 1 Drawer Nightstand",
            material="Mango",
            cbm=Decimal("0.1300"),
            usd=Decimal("47.50")
        )

        self.bm1 = BuyerMaster.objects.create(
            buyer=self.buyer,
            sample=self.sample1,
            style_no="2107-005-SMALL-Walnut",
            buyer_code="158591",
            product_name="Mesita de Noche de Madera de Mango Vanila",
            description="Slein Small 1 Drawer Nightstand",
            wood_type="Mango",
            wood_finish="Walnut",
            size_length=Decimal("120.00"),
            size_breadth=Decimal("45.00"),
            size_height=Decimal("80.00"),
            price_usd=Decimal("47.50"),
            cbm=Decimal("0.1300"),
            units=300,
            net_weight=Decimal("9.500"),
            gross_weight=Decimal("12.320"),
            box_length=Decimal("53"),
            box_breadth=Decimal("55"),
            box_height=Decimal("43")
        )

        self.bm2 = BuyerMaster.objects.create(
            buyer=self.buyer,
            style_no="2411-001-Natural-Headboard",
            buyer_code="178582",
            product_name="Cabecero para Cama de Madera de Mango",
            description="Slein Queen Headboard With Frame",
            wood_type="Mango",
            wood_finish="Natural",
            size_length=Decimal("180.00"),
            size_breadth=Decimal("15.00"),
            size_height=Decimal("90.00"),
            price_usd=Decimal("81.00"),
            cbm=Decimal("0.1500"),
            units=100,
            net_weight=Decimal("18.100"),
            gross_weight=Decimal("23.000"),
            box_length=Decimal("168"),
            box_breadth=Decimal("10"),
            box_height=Decimal("88")
        )

        self.pi = BuyerPI.objects.create(
            pi_no="060",
            buyer=self.buyer,
            pi_date="2026-08-12",
            ex_factory_date="2026-10-20",
            payment_terms="30% deposit and 70% Balance payment for Telex"
        )

        self.item1 = BuyerPIItem.objects.create(
            buyer_pi=self.pi,
            buyer_master=self.bm1,
            style_no=self.bm1.style_no,
            product_name=self.bm1.product_name,
            barcode="365771",
            buyer_no="158591",
            size_length=Decimal("120.00"),
            size_breadth=Decimal("45.00"),
            size_height=Decimal("80.00"),
            cbm=Decimal("0.1300"),
            price_usd=Decimal("47.50"),
            units=300,
            total_cbm=Decimal("39.0000"),
            total_amount=Decimal("14250.00")
        )

        self.item2 = BuyerPIItem.objects.create(
            buyer_pi=self.pi,
            buyer_master=self.bm2,
            style_no=self.bm2.style_no,
            product_name=self.bm2.product_name,
            barcode="438222",
            buyer_no="178582",
            cbm=Decimal("0.1500"),
            price_usd=Decimal("81.00"),
            units=100,
            total_cbm=Decimal("15.0000"),
            total_amount=Decimal("8100.00")
        )

    def test_export_general_format_all_items(self):
        url = reverse('buyer-pi-export-excel', args=[self.pi.id])
        res = self.client.get(url, {'export_format': 'general'})
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        self.assertIn("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", res['Content-Type'])
        self.assertIn("PI_060_General.xlsx", res['Content-Disposition'])

        wb = openpyxl.load_workbook(io.BytesIO(res.content))
        ws = wb.active
        # Header + 2 items + totals row
        self.assertEqual(ws.cell(row=2, column=1).value, "S. No.")
        # Size CMs spans cols 7, 8, 9 (G=L, H=B, I=H) and Height column I must NOT be hidden
        self.assertFalse(bool(ws.column_dimensions['I'].hidden))
        self.assertEqual(ws.cell(row=3, column=7).value, 120.0)
        self.assertEqual(ws.cell(row=3, column=8).value, 45.0)
        self.assertEqual(ws.cell(row=3, column=9).value, 80.0)
        # Fallback from BuyerMaster on item2
        self.assertEqual(ws.cell(row=4, column=7).value, 180.0)
        self.assertEqual(ws.cell(row=4, column=8).value, 15.0)
        self.assertEqual(ws.cell(row=4, column=9).value, 90.0)

    def test_export_general_format_selected_items(self):
        url = reverse('buyer-pi-export-excel', args=[self.pi.id])
        res = self.client.get(url, {'export_format': 'general', 'item_ids': str(self.item1.id)})
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        self.assertIn("PI_060_General_Selected.xlsx", res['Content-Disposition'])

        wb = openpyxl.load_workbook(io.BytesIO(res.content))
        ws = wb.active
        # Total units should be 300 (only item1)
        self.assertEqual(ws.cell(row=4, column=14).value, 300)

    def test_export_ef_format_all_items(self):
        url = reverse('buyer-pi-export-excel', args=[self.pi.id])
        res = self.client.get(url, {'export_format': 'ef'})
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        self.assertIn("PI_060_EF.xlsx", res['Content-Disposition'])

        wb = openpyxl.load_workbook(io.BytesIO(res.content))
        ws = wb.active
        self.assertEqual(ws['B1'].value, "PINKCITY ENTERPRISES")
        self.assertIsNone(ws.cell(row=13, column=1).value)
        self.assertEqual(ws.cell(row=13, column=2).value, "ITEM NO.")

    def test_export_ef_format_selected_items(self):
        url = reverse('buyer-pi-export-excel', args=[self.pi.id])
        res = self.client.post(url, {'export_format': 'ef', 'item_ids': [str(self.item2.id)]}, format='json')
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        self.assertIn("PI_060_EF_Selected.xlsx", res['Content-Disposition'])

        wb = openpyxl.load_workbook(io.BytesIO(res.content))
        ws = wb.active
        # Item row 14 should have item2 style at column 2 (Column B)
        self.assertIsNone(ws.cell(row=14, column=1).value)
        self.assertEqual(ws.cell(row=14, column=2).value, self.bm2.style_no)
        # Total pcs on row 15 column 28 should be 100
        self.assertEqual(ws.cell(row=15, column=28).value, 100)


class SampleInwardIntegerValidationTests(APITestCase):
    """
    Ensure countable/sample PO items and Gate Inward endpoints reject decimal quantities
    atomically while returning descriptive API errors.
    """

    def setUp(self):
        from erp.models import Supplier, SupplierPO, SupplierPOItem
        self.admin = User.objects.create_user(
            username='admin_gate_inward_test',
            password='testpassword123',
            role=RoleChoices.ADMIN
        )
        self.client.force_authenticate(user=self.admin)

        self.supplier = Supplier.objects.create(name='BASAWA ENT.')
        self.po = SupplierPO.objects.create(
            po_number='PO-TEST-99',
            po_date='2026-12-08',
            supplier=self.supplier,
        )
        self.item_pcs_1 = SupplierPOItem.objects.create(
            supplier_po=self.po,
            description='2508-037 - ALAN - BIBLIOTHEQUE',
            quantity=Decimal('20.00'),
            unit='pcs',
            rate=Decimal('100.00'),
        )
        self.item_pcs_2 = SupplierPOItem.objects.create(
            supplier_po=self.po,
            description='2510-094 - Black - KFIR - CONSOLE 2T PLATEAU MARBRE NOIR',
            quantity=Decimal('100.00'),
            unit='pcs',
            rate=Decimal('250.00'),
        )
        self.item_mtr = SupplierPOItem.objects.create(
            supplier_po=self.po,
            description='Natural Jute Fabric',
            quantity=Decimal('50.50'),
            unit='mtr',
            rate=Decimal('80.00'),
        )

    def test_receive_installment_rejects_decimal_for_pcs_atomically(self):
        from erp.models import GateInwardReceipt, StockItem
        url = reverse('supplier-po-receive-installment', args=[self.po.id])
        payload = {
            'supplier_invoice_no': 'INV-123',
            'supplier_invoice_date': '2026-12-08',
            'receipt_date': '2026-12-08',
            'items': [
                {'po_item': str(self.item_pcs_1.id), 'passed_qty': 8, 'rejected_qty': 0, 'remark': ''},
                {'po_item': str(self.item_pcs_2.id), 'passed_qty': 79.96, 'rejected_qty': 0, 'remark': ''},
            ]
        }
        res = self.client.post(url, payload, format='json')
        self.assertEqual(res.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn('cannot be in decimals', res.data.get('detail', ''))
        self.assertEqual(len(res.data.get('item_errors', [])), 1)
        self.assertEqual(res.data['item_errors'][0]['po_item'], str(self.item_pcs_2.id))

        # Verify atomic rollback: item_pcs_1 must NOT have been partially saved
        self.item_pcs_1.refresh_from_db()
        self.item_pcs_2.refresh_from_db()
        self.assertEqual(self.item_pcs_1.passed_quantity, Decimal('0.00'))
        self.assertEqual(self.item_pcs_2.passed_quantity, Decimal('0.00'))
        self.assertEqual(GateInwardReceipt.objects.filter(supplier_po=self.po).count(), 0)
        self.assertEqual(StockItem.objects.filter(po_item__in=[self.item_pcs_1, self.item_pcs_2]).count(), 0)

    def test_receive_installment_rejects_decimal_rejected_qty_and_exceeding_balance(self):
        url = reverse('supplier-po-receive-installment', args=[self.po.id])
        res_rej = self.client.post(url, {
            'supplier_invoice_no': 'INV-124',
            'items': [{'po_item': str(self.item_pcs_2.id), 'passed_qty': 10, 'rejected_qty': 3.5, 'remark': 'crack'}]
        }, format='json')
        self.assertEqual(res_rej.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn('cannot be in decimals', res_rej.data.get('detail', ''))

        res_over = self.client.post(url, {
            'supplier_invoice_no': 'INV-125',
            'items': [{'po_item': str(self.item_pcs_1.id), 'passed_qty': 21, 'rejected_qty': 0, 'remark': ''}]
        }, format='json')
        self.assertEqual(res_over.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn('exceeds outstanding balance', res_over.data.get('detail', ''))

    def test_receive_installment_accepts_integers_for_pcs_and_decimals_for_mtr(self):
        from erp.models import GateInwardReceipt
        url = reverse('supplier-po-receive-installment', args=[self.po.id])
        res = self.client.post(url, {
            'supplier_invoice_no': 'INV-126',
            'supplier_invoice_date': '2026-12-08',
            'receipt_date': '2026-12-08',
            'items': [
                {'po_item': str(self.item_pcs_2.id), 'passed_qty': 79, 'rejected_qty': 1, 'remark': 'edge chip'},
                {'po_item': str(self.item_mtr.id), 'passed_qty': 25.5, 'rejected_qty': 0, 'remark': ''},
            ]
        }, format='json')
        self.assertEqual(res.status_code, status.HTTP_201_CREATED)
        self.assertEqual(GateInwardReceipt.objects.filter(supplier_po=self.po).count(), 2)
        self.item_pcs_2.refresh_from_db()
        self.item_mtr.refresh_from_db()
        self.assertEqual(self.item_pcs_2.passed_quantity, Decimal('79.00'))
        self.assertEqual(self.item_mtr.passed_quantity, Decimal('25.50'))

    def test_receive_qc_gate_receipt_defect_and_po_creation_integer_rules(self):
        # receive-qc
        qc_url = reverse('supplier-po-item-receive-qc', args=[self.item_pcs_1.id])
        res_qc_bad = self.client.post(qc_url, {'passed_qty': 5.25}, format='json')
        self.assertEqual(res_qc_bad.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn('cannot be in decimals', res_qc_bad.data.get('detail', ''))

        res_qc_ok = self.client.post(qc_url, {'passed_qty': 5}, format='json')
        self.assertEqual(res_qc_ok.status_code, status.HTTP_200_OK)

        # gate-inward-receipts direct create
        grn_url = reverse('gate-inward-receipt-list')
        res_grn_bad = self.client.post(grn_url, {'po_item': str(self.item_pcs_1.id), 'passed_qty': 2.5}, format='json')
        self.assertEqual(res_grn_bad.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn('cannot be in decimals', res_grn_bad.data.get('detail', ''))

        # supplier-po-defects create
        defect_url = reverse('supplier-po-defect-list')
        res_def_bad = self.client.post(defect_url, {
            'po_item': str(self.item_pcs_1.id),
            'quantity': 1.5,
            'remark': 'test'
        }, format='json')
        self.assertEqual(res_def_bad.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn('quantity', res_def_bad.data)

        # supplier-pos create with decimal pcs quantity
        po_url = reverse('supplier-po-list')
        res_po_bad = self.client.post(po_url, {
            'po_number': 'PO-DEC-BAD',
            'po_date': '2026-12-08',
            'supplier': str(self.supplier.id),
            'items': [{
                'description': 'Test Console',
                'quantity': '79.96',
                'unit': 'pcs',
                'rate': '100.00'
            }]
        }, format='json')
        self.assertEqual(res_po_bad.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn('items', res_po_bad.data)

        res_po_ok = self.client.post(po_url, {
            'po_number': 'PO-INT-OK',
            'po_date': '2026-12-08',
            'supplier': str(self.supplier.id),
            'items': [{
                'description': 'Test Console',
                'quantity': '80',
                'unit': 'pcs',
                'rate': '100.00'
            }]
        }, format='json')
        self.assertEqual(res_po_ok.status_code, status.HTTP_201_CREATED)


class UnitsDefaultAndStockBreakdownTests(APITestCase):
    def setUp(self):
        from erp.models import Buyer, BuyerPI, Supplier, SupplierPO, SupplierPOItem, StockItem
        self.admin = User.objects.create_user(
            username='admin_units_stock',
            password='testpassword123',
            role=RoleChoices.ADMIN
        )
        self.client.force_authenticate(user=self.admin)
        self.buyer = Buyer.objects.create(name="EF (PYC)", code="PYC")
        self.buyer_pi = BuyerPI.objects.create(pi_no="PI-STOCK-1", buyer=self.buyer)
        self.supplier = Supplier.objects.create(name="Raw Wood Supplier")
        self.po = SupplierPO.objects.create(
            po_number="PO-RAW-1",
            po_date="2026-12-09",
            supplier=self.supplier,
            buyer_pi=self.buyer_pi,
        )
        self.po_item = SupplierPOItem.objects.create(
            supplier_po=self.po,
            description="2407-027 Chair",
            quantity=Decimal("10"),
            unit="pcs",
            rate=Decimal("100.00"),
            buyer=None,
        )
        self.raw_stock = StockItem.objects.create(
            stock_type="raw",
            po_item=self.po_item,
            style_no="2407-027",
            item_name="Chair",
            quantity=Decimal("10"),
            unit="pcs",
            buyer=None,
        )

    def test_buyer_master_units_defaults_to_zero(self):
        url = reverse('buyer-master-list')
        res = self.client.post(url, {
            'buyer': str(self.buyer.id),
            'style_no': 'STY-DEF-0',
            'buyer_code': 'PYC',
            'product_name': 'Default Zero Chair',
            'price_usd': '50.00',
            'cbm': '0.1000',
        }, format='json')
        self.assertEqual(res.status_code, status.HTTP_201_CREATED)
        self.assertEqual(res.data['units'], 0)

        # Also accepts empty string units as 0
        res2 = self.client.post(url, {
            'buyer': str(self.buyer.id),
            'style_no': 'STY-DEF-EMPTY',
            'buyer_code': 'PYC',
            'product_name': 'Empty Units Chair',
            'units': '',
        }, format='json')
        self.assertEqual(res2.status_code, status.HTTP_201_CREATED)
        self.assertEqual(res2.data['units'], 0)

    def test_stock_origin_breakdown_resolves_buyer_fallback(self):
        url = reverse('stock-origin-breakdown')
        res = self.client.get(url, {'stock_type': 'raw'})
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        batches = res.data['po_breakdown']
        self.assertEqual(len(batches), 1)
        item_entry = batches[0]['items_list'][0]
        self.assertEqual(item_entry['buyer_name'], "EF (PYC)")
        self.assertEqual(item_entry['buyer_code'], "PYC")
        self.assertEqual(item_entry['buyer_id'], str(self.buyer.id))

    def test_po_and_pi_require_manual_numbers_no_autofill(self):
        po_url = reverse('supplier-po-list')
        # Blank or missing PO number must fail instead of auto-assigning PO-N
        res_blank_po = self.client.post(po_url, {
            'po_number': '   ',
            'po_date': '2026-12-10',
            'supplier': str(self.supplier.id),
            'items': [{
                'description': '2407-027 Chair',
                'quantity': '5',
                'unit': 'pcs',
                'rate': '100.00',
            }],
        }, format='json')
        self.assertEqual(res_blank_po.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn('po_number', res_blank_po.data)

        # Manual PO number should be trimmed and accepted
        res_manual_po = self.client.post(po_url, {
            'po_number': '  MAN-PO-901  ',
            'po_date': '2026-12-10',
            'supplier': str(self.supplier.id),
            'items': [{
                'description': '2407-027 Chair',
                'quantity': '5',
                'unit': 'pcs',
                'rate': '100.00',
            }],
        }, format='json')
        self.assertEqual(res_manual_po.status_code, status.HTTP_201_CREATED)
        self.assertEqual(res_manual_po.data['po_number'], 'MAN-PO-901')

        # Partial PATCH without po_number should still succeed
        detail_url = reverse('supplier-po-detail', args=[res_manual_po.data['id']])
        res_patch = self.client.patch(detail_url, {'remarks': 'Updated remark'}, format='json')
        self.assertEqual(res_patch.status_code, status.HTTP_200_OK)
        self.assertEqual(res_patch.data['po_number'], 'MAN-PO-901')

        # Blank BuyerPI number must fail
        pi_url = reverse('buyer-pi-list')
        res_blank_pi = self.client.post(pi_url, {
            'pi_no': '   ',
            'pi_date': '2026-12-10',
            'buyer': str(self.buyer.id),
            'items': [{
                'style_no': 'STY-1',
                'product_name': 'Chair',
                'units': 2,
                'price_usd': '25.00',
            }],
        }, format='json')
        self.assertEqual(res_blank_pi.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn('pi_no', res_blank_pi.data)


class FinishRenameSyncTests(APITestCase):
    def setUp(self):
        from erp.models import Finish, FinishCategory, Sample, Buyer, BuyerMaster
        self.Finish = Finish
        self.FinishCategory = FinishCategory
        self.Sample = Sample
        self.Buyer = Buyer
        self.BuyerMaster = BuyerMaster

        self.admin = User.objects.create_user(
            username='admin_finish_sync',
            password='testpassword123',
            role=RoleChoices.ADMIN,
        )
        self.client.force_authenticate(user=self.admin)

        self.buyer = Buyer.objects.create(name="EF", code="PYC-FS")
        self.finish_wash = Finish.objects.create(
            category=FinishCategory.WOOD,
            name="Wash Walnut",
            finish_code="FIN-123",
            wood_type="Mango Wood",
        )
        self.finish_metal = Finish.objects.create(
            category=FinishCategory.METAL,
            name="Antique Brass",
            finish_code="MET-01",
        )
        self.finish_other = Finish.objects.create(
            category=FinishCategory.WOOD,
            name="Walnut",
            finish_code="FIN-999",
        )

        self.sample_single = Sample.objects.create(
            sample_id="2310-237",
            style_no="2310-237",
            buyer=self.buyer,
            product_name="Stein 2 Drawer Console Table",
            finish=self.finish_wash,
            wood_finish="Wash Walnut",
        )
        self.sample_multi = Sample.objects.create(
            sample_id="2310-238",
            style_no="2310-238",
            buyer=self.buyer,
            product_name="Two-Tone Sideboard",
            finish=self.finish_other,
            wood_finish="Walnut / Wash Walnut",
            metal_finish="Antique Brass",
        )
        self.bm_linked = BuyerMaster.objects.create(
            buyer=self.buyer,
            sample=self.sample_single,
            style_no="2310-237",
            buyer_code="PYC-01",
            product_name="Stein 2 Drawer Console Table",
            wood_finish="Wash Walnut",
            metal_finish="Antique Brass",
        )

    def test_finish_rename_via_api_syncs_samples_and_buyer_masters(self):
        url = reverse('finish-detail', args=[self.finish_wash.id])
        res = self.client.patch(url, {'name': 'Washed Walnut'}, format='json')
        self.assertEqual(res.status_code, status.HTTP_200_OK)

        self.sample_single.refresh_from_db()
        self.sample_multi.refresh_from_db()
        self.bm_linked.refresh_from_db()

        self.assertEqual(self.sample_single.wood_finish, 'Washed Walnut')
        self.assertEqual(self.sample_single.finish_color, 'Washed Walnut')
        self.assertEqual(self.sample_multi.wood_finish, 'Walnut / Washed Walnut')
        self.assertEqual(self.sample_multi.finish_color, 'Walnut / Washed Walnut / Antique Brass')
        self.assertEqual(self.bm_linked.wood_finish, 'Washed Walnut')
        self.assertEqual(self.bm_linked.finish_color, 'Washed Walnut / Antique Brass')

    def test_finish_rename_is_token_exact_and_category_moves_sync(self):
        # Renaming "Walnut" must NOT touch "Wash Walnut"
        self.finish_other.name = "Dark Walnut"
        self.finish_other.save()

        self.sample_single.refresh_from_db()
        self.sample_multi.refresh_from_db()
        self.assertEqual(self.sample_single.wood_finish, 'Wash Walnut')
        self.assertEqual(self.sample_multi.wood_finish, 'Dark Walnut / Wash Walnut')

        # Category change + rename moves finish token cleanly across category columns
        self.finish_metal.category = self.FinishCategory.PLASTIC
        self.finish_metal.name = "Brass Polymer"
        self.finish_metal.save()

        self.sample_multi.refresh_from_db()
        self.bm_linked.refresh_from_db()
        self.assertEqual(self.sample_multi.metal_finish, '')
        self.assertEqual(self.sample_multi.plastic_type, 'Brass Polymer')
        self.assertEqual(self.sample_multi.finish_color, 'Dark Walnut / Wash Walnut / Brass Polymer')
        self.assertEqual(self.bm_linked.metal_finish, '')
        self.assertEqual(self.bm_linked.plastic_type, 'Brass Polymer')

    def test_backfill_repairs_already_stale_sample_and_buyer_master(self):
        import importlib
        from django.apps import apps
        mig = importlib.import_module('erp.migrations.0049_sync_stale_sample_finishes')

        # Simulate DB already renamed BEFORE Finish.save() sync existed
        self.Finish.objects.filter(pk=self.finish_wash.pk).update(name='Washed Walnut')

        self.sample_single.refresh_from_db()
        self.assertEqual(self.sample_single.wood_finish, 'Wash Walnut')

        mig.sync_stale_sample_finishes(apps, None)

        self.sample_single.refresh_from_db()
        self.bm_linked.refresh_from_db()
        self.assertEqual(self.sample_single.wood_finish, 'Washed Walnut')
        self.assertEqual(self.sample_single.finish_color, 'Washed Walnut')
        self.assertEqual(self.bm_linked.wood_finish, 'Washed Walnut')


class StoreManagementEnhancementsTests(APITestCase):
    """
    Verify Store Management enhancements:
    1. Store Excel Importer and template download are restricted to Admin role only.
    2. Daily Issue bulk-issue succeeds when voucher_no is omitted and auto-generates unique refs.
    """

    def setUp(self):
        self.admin = User.objects.create_user(
            username='store_admin_test',
            password='testpassword123',
            role=RoleChoices.ADMIN,
        )
        self.store_manager = User.objects.create_user(
            username='store_mgr_test',
            password='testpassword123',
            role=RoleChoices.STORE_MANAGER,
        )
        self.supervisor = User.objects.create_user(
            username='store_sup_test',
            password='testpassword123',
            role=RoleChoices.SUPERVISOR,
        )
        self.unit = ProductionUnit.objects.create(name='Unit 1', unit_code='U1')
        self.contractor = User.objects.create_user(
            username='store_contr_test',
            first_name='Rohit',
            role=RoleChoices.CONTRACTOR,
            production_unit=self.unit,
        )
        self.cat = StoreItemCategory.objects.create(name='Consumables', code='CNS')
        self.item = StoreItem.objects.create(
            item_code='IT-DHOTI-01',
            item_name='White Dhoti',
            category=self.cat,
            unit='pcs',
            base_rate=Decimal('28.00'),
            current_rate=Decimal('28.00'),
        )
        self.supplier = Supplier.objects.create(name='Textile Mart')
        StoreMaterialIn.objects.create(
            voucher_no='INW-TEST-001',
            inward_date='2026-12-01',
            supplier=self.supplier,
            item=self.item,
            qty=Decimal('100.000'),
            unit='pcs',
            bill_rate=Decimal('28.00'),
            total_amount=Decimal('2800.00'),
            production_unit=self.unit,
            received_by=self.admin,
        )

    def test_store_excel_importer_restricted_to_admin(self):
        wb = openpyxl.Workbook()
        ws = wb.active
        ws.title = 'Store Item Master'
        ws.append(['Item Code', 'Item Name', 'Unit', 'Rate', 'status'])
        ws.append(['IT-NEW-01', 'New Test Item', 'pcs', 10.00, 'charge'])
        buf = io.BytesIO()
        wb.save(buf)

        for non_admin in (self.store_manager, self.supervisor, self.contractor):
            self.client.force_authenticate(user=non_admin)
            tmpl_res = self.client.get(reverse('store-export-template'), {'type': 'unified_master'})
            self.assertEqual(tmpl_res.status_code, status.HTTP_403_FORBIDDEN)

            excel_file = SimpleUploadedFile(
                'items.xlsx',
                buf.getvalue(),
                content_type='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            )
            imp_res = self.client.post(
                reverse('store-import-excel'),
                {'file': excel_file, 'import_type': 'items'},
                format='multipart',
            )
            self.assertEqual(imp_res.status_code, status.HTTP_403_FORBIDDEN)

        self.client.force_authenticate(user=self.admin)
        admin_tmpl_res = self.client.get(reverse('store-export-template'), {'type': 'unified_master'})
        self.assertEqual(admin_tmpl_res.status_code, status.HTTP_200_OK)

    def test_daily_issue_bulk_issue_succeeds_without_voucher_no(self):
        self.client.force_authenticate(user=self.store_manager)
        url = reverse('store-daily-issue-bulk-issue')
        payload = {
            'issue_date': '2026-12-10',
            'month_year': 'Dec-26',
            'contractor': str(self.contractor.id),
            'production_unit': str(self.unit.id),
            'items': [
                {'item': str(self.item.id), 'qty': 5, 'unit': 'pcs', 'rate': 28, 'status': 'charge'},
                {'item': str(self.item.id), 'qty': 3, 'unit': 'pcs', 'rate': 28, 'status': 'charge'},
            ],
        }
        res = self.client.post(url, payload, format='json')
        self.assertEqual(res.status_code, status.HTTP_201_CREATED)
        self.assertTrue(res.data['voucher_no'].startswith('VCH-'))
        self.assertEqual(res.data['total_items'], 2)
        issues = StoreDailyIssue.objects.all()
        self.assertEqual(issues.count(), 2)
        self.assertEqual(len({i.voucher_no for i in issues}), 2)

    def test_daily_issue_preserves_non_charge_default_status(self):
        self.client.force_authenticate(user=self.admin)
        patch_res = self.client.patch(
            f"/api/store/items/{self.item.id}/",
            {'default_status': StoreItemStatus.NON_CHARGE},
            format='json',
        )
        self.assertEqual(patch_res.status_code, status.HTTP_200_OK)
        self.assertEqual(patch_res.data['default_status'], StoreItemStatus.NON_CHARGE)

        self.client.force_authenticate(user=self.store_manager)
        url = reverse('store-daily-issue-bulk-issue')
        payload = {
            'issue_date': '2026-12-10',
            'month_year': 'Dec-26',
            'contractor': str(self.contractor.id),
            'production_unit': str(self.unit.id),
            'items': [
                {'item': str(self.item.id), 'qty': 4, 'unit': 'pcs', 'rate': 28, 'status': 'non-charge'},
            ],
        }
        res = self.client.post(url, payload, format='json')
        self.assertEqual(res.status_code, status.HTTP_201_CREATED)
        issue = StoreDailyIssue.objects.get(voucher_no=res.data['voucher_no'])
        self.assertEqual(issue.status, StoreItemStatus.NON_CHARGE)
        self.assertEqual(issue.chargeable_total, Decimal('0.00'))
        self.assertEqual(issue.non_chargeable_total, Decimal('112.00'))

    def test_store_manager_can_void_vouchers_with_audit_trail_and_others_forbidden(self):
        extra_inw = StoreMaterialIn.objects.create(
            voucher_no='INW-VOID-002',
            bill_no='BILL-VOID-002',
            inward_date='2026-12-11',
            supplier=self.supplier,
            item=self.item,
            qty=Decimal('25.000'),
            unit='pcs',
            bill_rate=Decimal('28.00'),
            total_amount=Decimal('700.00'),
            production_unit=self.unit,
            received_by=self.store_manager,
        )
        issue = StoreDailyIssue.objects.create(
            voucher_no='VCH-VOID-001',
            issue_date='2026-12-11',
            contractor=self.contractor,
            item=self.item,
            qty=Decimal('10.000'),
            unit='pcs',
            rate=Decimal('28.00'),
            status=StoreItemStatus.CHARGE,
            production_unit=self.unit,
            issued_by=self.store_manager,
        )

        # Supervisor & Contractor cannot void either voucher type
        for unauthorized in (self.supervisor, self.contractor):
            self.client.force_authenticate(user=unauthorized)
            inw_forb = self.client.delete(f'/api/store/material-in/{extra_inw.id}/', {'reason': 'Attempt'}, format='json')
            iss_forb = self.client.delete(f'/api/store/daily-issues/{issue.id}/', {'reason': 'Attempt'}, format='json')
            self.assertEqual(inw_forb.status_code, status.HTTP_403_FORBIDDEN)
            self.assertEqual(iss_forb.status_code, status.HTTP_403_FORBIDDEN)

        # Store Manager can void Daily Issue voucher -> audit log recorded + stock restored
        self.client.force_authenticate(user=self.store_manager)
        iss_void = self.client.delete(
            f'/api/store/daily-issues/{issue.id}/',
            {'reason': 'Wrong contractor selection'},
            format='json',
        )
        self.assertEqual(iss_void.status_code, status.HTTP_204_NO_CONTENT)
        self.assertFalse(StoreDailyIssue.objects.filter(id=issue.id).exists())
        self.item.refresh_from_db()
        self.assertEqual(self.item.balance_stock_qty, Decimal('125.000'))
        iss_audit = AuditLog.objects.filter(model_name='StoreDailyIssue', object_id=str(issue.id)).first()
        self.assertIsNotNone(iss_audit)
        self.assertEqual(iss_audit.user_role, RoleChoices.STORE_MANAGER)
        self.assertEqual(iss_audit.reason, 'Wrong contractor selection')

        # Store Manager can void Material In voucher -> audit log recorded + stock recalculated
        inw_void = self.client.delete(f'/api/store/material-in/{extra_inw.id}/')
        self.assertEqual(inw_void.status_code, status.HTTP_204_NO_CONTENT)
        self.assertFalse(StoreMaterialIn.objects.filter(id=extra_inw.id).exists())
        self.item.refresh_from_db()
        self.assertEqual(self.item.balance_stock_qty, Decimal('100.000'))
        inw_audit = AuditLog.objects.filter(model_name='StoreMaterialIn', object_id=str(extra_inw.id)).first()
        self.assertIsNotNone(inw_audit)
        self.assertEqual(inw_audit.user_role, RoleChoices.STORE_MANAGER)
        self.assertEqual(inw_audit.reason, 'Store Manager Void Voucher')

    def test_contractor_monthly_summary_matrix_and_exports(self):
        """
        Verify:
        1. Date-wise entries + consolidated item-wise totals (e.g. Fevicol 5+10=15, Bolt 10+10=20).
        2. Non-chargeable items appear in separate ₹0 reference summary without inflating deduction.
        3. Multi-contractor monthly matrix totals and PDF/Excel export endpoints return valid files.
        """
        ram = User.objects.create_user(
            username='ram_contractor',
            first_name='Ram',
            role=RoleChoices.CONTRACTOR,
            production_unit=self.unit,
        )
        goutam = User.objects.create_user(
            username='goutam_11no',
            first_name='Goutam(11.NO)',
            role=RoleChoices.CONTRACTOR,
            production_unit=self.unit,
        )
        fevicol = StoreItem.objects.create(
            item_code='IT-FEV-01',
            item_name='Fevicol',
            category=self.cat,
            unit='ltr',
            base_rate=Decimal('200.00'),
            current_rate=Decimal('200.00'),
        )
        bolt = StoreItem.objects.create(
            item_code='IT-BLT-01',
            item_name='Bolt',
            category=self.cat,
            unit='pcs',
            base_rate=Decimal('10.00'),
            current_rate=Decimal('10.00'),
        )
        free_pad = StoreItem.objects.create(
            item_code='IT-PAD-01',
            item_name='Sander Pad',
            category=self.cat,
            unit='pcs',
            base_rate=Decimal('250.00'),
            current_rate=Decimal('250.00'),
            default_status=StoreItemStatus.NON_CHARGE,
        )

        # Ram purchases in Nov-26 across 4 date-wise entries + 1 non-chargeable entry
        StoreDailyIssue.objects.create(
            voucher_no='VCH-RAM-1', issue_date='2026-11-05', month_year='Nov-26',
            contractor=ram, item=fevicol, qty=Decimal('5'), unit='ltr', rate=Decimal('200.00'),
            status=StoreItemStatus.CHARGE, production_unit=self.unit, issued_by=self.admin,
        )
        StoreDailyIssue.objects.create(
            voucher_no='VCH-RAM-2', issue_date='2026-11-08', month_year='Nov-26',
            contractor=ram, item=bolt, qty=Decimal('10'), unit='pcs', rate=Decimal('10.00'),
            status=StoreItemStatus.CHARGE, production_unit=self.unit, issued_by=self.admin,
        )
        StoreDailyIssue.objects.create(
            voucher_no='VCH-RAM-3', issue_date='2026-11-09', month_year='Nov-26',
            contractor=ram, item=fevicol, qty=Decimal('10'), unit='ltr', rate=Decimal('200.00'),
            status=StoreItemStatus.CHARGE, production_unit=self.unit, issued_by=self.admin,
        )
        StoreDailyIssue.objects.create(
            voucher_no='VCH-RAM-4', issue_date='2026-11-10', month_year='Nov-26',
            contractor=ram, item=bolt, qty=Decimal('10'), unit='pcs', rate=Decimal('10.00'),
            status=StoreItemStatus.CHARGE, production_unit=self.unit, issued_by=self.admin,
        )
        StoreDailyIssue.objects.create(
            voucher_no='VCH-RAM-5', issue_date='2026-11-11', month_year='Nov-26',
            contractor=ram, item=free_pad, qty=Decimal('2'), unit='pcs', rate=Decimal('250.00'),
            status=StoreItemStatus.NON_CHARGE, production_unit=self.unit, issued_by=self.admin,
        )
        # Goutam purchase in Nov-26
        StoreDailyIssue.objects.create(
            voucher_no='VCH-GTM-1', issue_date='2026-11-06', month_year='Nov-26',
            contractor=goutam, item=fevicol, qty=Decimal('3'), unit='ltr', rate=Decimal('200.00'),
            status=StoreItemStatus.CHARGE, production_unit=self.unit, issued_by=self.admin,
        )

        self.client.force_authenticate(user=self.store_manager)

        # 1. Billing Overview
        ov_res = self.client.get(reverse('store-billing-overview'), {'month': '2026-11'})
        self.assertEqual(ov_res.status_code, status.HTTP_200_OK)
        self.assertEqual(ov_res.data['summary']['active_contractors_count'], 2)
        self.assertEqual(ov_res.data['summary']['total_chargeable_amount'], 3800.0)

        # 2. Individual Bill with auto_unit=1 & consolidated summary + date-wise entries
        bill_res = self.client.get(reverse('store-contractor-bill'), {
            'contractor': str(ram.id),
            'auto_unit': '1',
            'month': '2026-11',
        })
        self.assertEqual(bill_res.status_code, status.HTTP_200_OK)
        self.assertEqual(bill_res.data['total_chargeable_amount'], 3200.0)
        self.assertEqual(len(bill_res.data['chargeable_items']), 4)
        self.assertEqual(len(bill_res.data['chargeable_summary']), 2)
        summary_by_name = {r['item_name']: r for r in bill_res.data['chargeable_summary']}
        self.assertEqual(summary_by_name['Fevicol']['total_qty'], 15.0)
        self.assertEqual(summary_by_name['Fevicol']['total_amount'], 3000.0)
        self.assertEqual(summary_by_name['Bolt']['total_qty'], 20.0)
        self.assertEqual(summary_by_name['Bolt']['total_amount'], 200.0)
        self.assertEqual(len(bill_res.data['non_chargeable_summary']), 1)
        self.assertEqual(bill_res.data['non_chargeable_summary'][0]['item_name'], 'Sander Pad')

        # Individual PDF & Excel export
        ind_pdf = self.client.get(reverse('store-contractor-bill'), {
            'contractor': str(ram.id), 'auto_unit': '1', 'month': '2026-11', 'export': 'pdf',
        })
        self.assertEqual(ind_pdf.status_code, status.HTTP_200_OK)
        self.assertEqual(ind_pdf['Content-Type'], 'application/pdf')
        self.assertTrue(ind_pdf.content.startswith(b'%PDF'))

        # Inspect generated ReportLab flowables directly to verify PDF sections & 0.00 non-chargeable row
        from unittest.mock import patch
        from reportlab.platypus import Paragraph, Table
        from erp.store_billing import generate_individual_bill_pdf
        captured_elements = []
        with patch('reportlab.platypus.SimpleDocTemplate.build', lambda self_doc, elems: captured_elements.extend(elems)):
            generate_individual_bill_pdf(bill_res.data)

        extracted_texts = []
        for el in captured_elements:
            if isinstance(el, Paragraph):
                extracted_texts.append(el.text)
            elif isinstance(el, Table):
                for row in el._cellvalues:
                    for cell in row:
                        extracted_texts.append(cell.text if isinstance(cell, Paragraph) else str(cell))
        pdf_joined = "\n".join(extracted_texts)
        self.assertIn('Detailed Date-wise Issue Breakdown', pdf_joined)
        self.assertIn('Sander Pad', pdf_joined)
        self.assertIn('Non-Charge', pdf_joined)
        self.assertIn('0.00', pdf_joined)
        self.assertNotIn('Consolidated Item-wise Total Summary', pdf_joined)

        ind_xlsx = self.client.get(reverse('store-contractor-bill'), {
            'contractor': str(ram.id), 'auto_unit': '1', 'month': '2026-11', 'export': 'xlsx',
        })
        self.assertEqual(ind_xlsx.status_code, status.HTTP_200_OK)
        wb_ind = openpyxl.load_workbook(io.BytesIO(ind_xlsx.content))
        self.assertIn('Contractor Bill', wb_ind.sheetnames)
        ws_ind = wb_ind['Contractor Bill']
        self.assertGreaterEqual(ws_ind.column_dimensions['I'].width, 22)
        self.assertGreaterEqual(ws_ind.column_dimensions['C'].width, 18)

        # 3. Multi-Contractor Matrix & PDF/Excel exports
        mat_res = self.client.get(reverse('store-contractor-bill-matrix'), {'month': '2026-11'})
        self.assertEqual(mat_res.status_code, status.HTTP_200_OK)
        self.assertEqual(mat_res.data['grand_total'], 3800.0)
        totals_by_name = {c['name']: c['total_amount'] for c in mat_res.data['contractors']}
        self.assertEqual(totals_by_name['Ram'], 3200.0)
        self.assertEqual(totals_by_name['Goutam(11.NO)'], 600.0)

        mat_pdf = self.client.get(reverse('store-contractor-bill-matrix'), {'month': '2026-11', 'export': 'pdf'})
        self.assertEqual(mat_pdf.status_code, status.HTTP_200_OK)
        self.assertEqual(mat_pdf['Content-Type'], 'application/pdf')
        self.assertTrue(mat_pdf.content.startswith(b'%PDF'))

        mat_xlsx = self.client.get(reverse('store-contractor-bill-matrix'), {'month': '2026-11', 'export': 'xlsx'})
        self.assertEqual(mat_xlsx.status_code, status.HTTP_200_OK)
        wb_mat = openpyxl.load_workbook(io.BytesIO(mat_xlsx.content))
        self.assertIn('Contractor Bill Matrix', wb_mat.sheetnames)

    def test_contractor_and_supplier_deletion_guards(self):
        """
        Verify:
        1. Store Manager / Admin can delete contractor & supervisor users, but cannot self-delete or delete Admin users.
        2. Admin can delete unlinked suppliers, and linked ProtectedError suppliers return HTTP 400 cleanly.
        """
        from erp.models import SupplierPO

        # Store manager cannot delete self or admin
        self.client.force_authenticate(user=self.store_manager)
        self_del = self.client.delete(reverse('user-detail', args=[self.store_manager.id]))
        self.assertEqual(self_del.status_code, status.HTTP_400_BAD_REQUEST)

        admin_del = self.client.delete(reverse('user-detail', args=[self.admin.id]))
        self.assertEqual(admin_del.status_code, status.HTTP_403_FORBIDDEN)

        # Store manager can delete a contractor
        contr_del = self.client.delete(reverse('user-detail', args=[self.contractor.id]))
        self.assertEqual(contr_del.status_code, status.HTTP_204_NO_CONTENT)
        self.assertFalse(User.objects.filter(id=self.contractor.id).exists())

        # Store manager cannot delete a supplier
        sup_forbidden = self.client.delete(reverse('supplier-detail', args=[self.supplier.id]))
        self.assertEqual(sup_forbidden.status_code, status.HTTP_403_FORBIDDEN)

        # Admin gets 400 on ProtectedError when deleting supplier linked to a SupplierPO
        protected_sup = Supplier.objects.create(name='Protected Timber Co')
        SupplierPO.objects.create(
            po_number='PO-PROT-001',
            po_date='2026-12-01',
            supplier=protected_sup,
        )
        self.client.force_authenticate(user=self.admin)
        prot_res = self.client.delete(reverse('supplier-detail', args=[protected_sup.id]))
        self.assertEqual(prot_res.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn('Cannot delete supplier', prot_res.data['detail'])

        # Admin can delete an unlinked supplier
        unlinked_sup = Supplier.objects.create(name='Temp Test Supplier')
        ok_res = self.client.delete(reverse('supplier-detail', args=[unlinked_sup.id]))
        self.assertEqual(ok_res.status_code, status.HTTP_204_NO_CONTENT)
        self.assertFalse(Supplier.objects.filter(id=unlinked_sup.id).exists())


class TallyMaterialInSyncTests(APITestCase):
    """
    Phase 1A TallyPrime 7.2 Store Material In Integration Tests:
    - Auto company detection from Tally PO No. (PEPL (Str) vs PE (Str))
    - Option B unique voucher numbering with Supplier Short Code (VP-001 vs MS-001)
    - Multi-item / multi-PO bill grouping into single Purchase XML voucher
    - Pre-flight validation guards (missing short code, unmapped 'pcs' unit, duplicate voucher, mixed POs)
    - Native Tally XML master sync (with &#4; control char sanitization) & Excel mapping workbook sync
    """

    def setUp(self):
        self.store_manager = User.objects.create_user(
            username='store_mgr_tally',
            password='testpassword123',
            role=RoleChoices.STORE_MANAGER,
        )
        self.tally_operator = User.objects.create_user(
            username='tally_op_test',
            password='testpassword123',
            role=RoleChoices.TALLY_OPERATOR,
        )
        self.client.force_authenticate(user=self.store_manager)

        self.unit11 = ProductionUnit.objects.create(
            name='Unit 11',
            unit_code='U11',
            tally_godown_name='Unit # 11',
        )
        self.unit5 = ProductionUnit.objects.create(
            name='Unit 5',
            unit_code='U5',
            tally_godown_name='Unit # 05',
        )

        self.cat = StoreItemCategory.objects.create(name='Packaging & Foam', code='PKG_FOAM')
        self.item_corner = StoreItem.objects.create(
            item_code='PKG-001',
            item_name='Foam Corner 25mm 5x5x5',
            tally_item_name='Foam Corner 25mm 5x5x5',
            category=self.cat,
            unit='pcs',
            tally_unit='No.',
            base_rate=Decimal('6.00'),
            current_rate=Decimal('6.00'),
        )
        self.item_sofa = StoreItem.objects.create(
            item_code='PKG-002',
            item_name='Foam Sofa 30mm (150x125x125)',
            tally_item_name='Foam Sofa 30mm (150x125x125)',
            category=self.cat,
            unit='pcs',
            tally_unit='No.',
            base_rate=Decimal('16.80'),
            current_rate=Decimal('16.80'),
        )
        self.item_unmapped_unit = StoreItem.objects.create(
            item_code='RAW-UNM',
            item_name='Unmapped Hardware Screw',
            category=self.cat,
            unit='pcs',
            base_rate=Decimal('2.00'),
            current_rate=Decimal('2.00'),
        )

        self.sup_abhinandan = Supplier.objects.create(
            name='Abhinandan Packers',
            tally_ledger_name='ABHINANDAN PACKERS & MOVERS',
            tally_short_code='APM',
            state_name='Rajasthan',
            address='S1 -41,42 RIICO COMPLEX SITAPURA',
        )
        self.sup_vp = Supplier.objects.create(
            name='Vinod Packaging Pvt Ltd',
            tally_ledger_name='VINOD PACKAGING PVT LTD',
            tally_short_code='VP',
            state_name='Rajasthan',
        )
        self.sup_ms = Supplier.objects.create(
            name='Morraco Suppliers',
            tally_ledger_name='MORRACO SUPPLIERS',
            tally_short_code='MS',
            state_name='Rajasthan',
        )
        self.sup_no_code = Supplier.objects.create(
            name='Local Cash Vendor',
            state_name='Rajasthan',
        )

    def test_po_company_inference_and_supplier_short_code_uniqueness(self):
        self.assertEqual(StoreMaterialIn.infer_tally_company_from_po('MPO/26-27/PEPL-02082'), 'PEPL (Str)')
        self.assertEqual(StoreMaterialIn.infer_tally_company_from_po('MPO/26-27/PE-01859'), 'PE (Str)')
        self.assertIsNone(StoreMaterialIn.infer_tally_company_from_po('LOCAL-PO-99'))

        # Duplicate short code across suppliers must be rejected by serializer
        dup_res = self.client.post(reverse('supplier-list'), {
            'name': 'Another VP Supplier',
            'tally_short_code': 'vp',
        }, format='json')
        self.assertEqual(dup_res.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn('tally_short_code', dup_res.data)

    def test_bulk_inward_multi_po_and_tally_xml_export(self):
        import xml.etree.ElementTree as ET

        # Conflicting PEPL + PE POs in one bulk inward bill must fail cleanly
        conflict_res = self.client.post('/api/store/material-in/bulk-inward/', {
            'bill_no': '999',
            'inward_date': '2026-12-10',
            'bill_date': '2026-12-04',
            'supplier': str(self.sup_abhinandan.id),
            'production_unit': str(self.unit11.id),
            'items': [
                {'item': str(self.item_corner.id), 'qty': 10, 'bill_rate': 6.00, 'tally_po_no': 'MPO/26-27/PEPL-02082'},
                {'item': str(self.item_sofa.id), 'qty': 5, 'bill_rate': 16.80, 'tally_po_no': 'MPO/26-27/PE-01859'},
            ],
        }, format='json')
        self.assertEqual(conflict_res.status_code, status.HTTP_400_BAD_REQUEST)

        # Valid multi-item, multi-PO PEPL bill (matching Abhinandan Packers sample)
        create_res = self.client.post('/api/store/material-in/bulk-inward/', {
            'bill_no': '5225',
            'inward_date': '2026-12-10',
            'bill_date': '2026-12-04',
            'supplier': str(self.sup_abhinandan.id),
            'production_unit': str(self.unit11.id),
            'remark': 'Received against 2 POs',
            'items': [
                {'item': str(self.item_corner.id), 'qty': 2100, 'bill_rate': 6.00, 'tally_po_no': 'MPO/26-27/PEPL-02082', 'tally_po_due_date': '2026-11-30'},
                {'item': str(self.item_sofa.id), 'qty': 230, 'bill_rate': 16.80, 'tally_po_no': 'MPO/26-27/PEPL-02075', 'tally_po_due_date': '2026-11-26'},
            ],
        }, format='json')
        self.assertEqual(create_res.status_code, status.HTTP_201_CREATED)
        self.assertEqual(create_res.data['count'], 2)

        # Store Manager cannot preview or export Tally XML; switch to Tally Operator
        forbidden_prev = self.client.get(reverse('store-tally-bills-preview'), {'company': 'PEPL (Str)', 'status': 'pending'})
        self.assertEqual(forbidden_prev.status_code, status.HTTP_403_FORBIDDEN)
        self.client.force_authenticate(user=self.tally_operator)

        # Preview bills for PEPL (Str)
        prev_res = self.client.get(reverse('store-tally-bills-preview'), {'company': 'PEPL (Str)', 'status': 'pending'})
        self.assertEqual(prev_res.status_code, status.HTTP_200_OK)
        self.assertEqual(prev_res.data['summary']['ready_count'], 1)
        bill = prev_res.data['bills'][0]
        self.assertEqual(bill['tally_voucher_no'], 'APM-5225')
        self.assertEqual(bill['bill_no'], '5225')
        self.assertEqual(bill['bill_date'], '2026-12-04')
        self.assertEqual(bill['resolved_company'], 'PEPL (Str)')
        self.assertEqual(bill['total_amount'], 16464.0)

        # Export XML
        exp_res = self.client.post(reverse('store-tally-export-xml'), {
            'company': 'PEPL (Str)',
            'bill_keys': [bill['bill_key']],
            'mark_exported': True,
        }, format='json')
        self.assertEqual(exp_res.status_code, status.HTTP_200_OK)
        self.assertIn('application/xml', exp_res['Content-Type'])

        # Parse generated XML and assert exact TallyPrime 7.2 fields + Debit==Credit balance
        root = ET.fromstring(exp_res.content.decode('utf-8'))
        self.assertEqual(root.findtext('.//SVCURRENTCOMPANY'), 'PEPL (Str)')
        vouchers = root.findall('.//VOUCHER')
        self.assertEqual(len(vouchers), 1)
        vch = vouchers[0]
        self.assertEqual(vch.attrib.get('VCHTYPE'), 'Purchase')
        self.assertEqual(vch.findtext('DATE'), '20261210')
        self.assertEqual(vch.findtext('REFERENCEDATE'), '20261204')
        self.assertEqual(vch.findtext('VOUCHERNUMBER'), 'APM-5225')
        self.assertEqual(vch.findtext('REFERENCE'), '5225')
        self.assertEqual(vch.findtext('PARTYLEDGERNAME'), 'ABHINANDAN PACKERS & MOVERS')

        inv_entries = vch.findall('ALLINVENTORYENTRIES.LIST')
        self.assertEqual(len(inv_entries), 2)
        self.assertEqual(inv_entries[0].findtext('STOCKITEMNAME'), 'Foam Corner 25mm 5x5x5')
        self.assertEqual(inv_entries[0].findtext('.//GODOWNNAME'), 'Unit # 11')
        self.assertEqual(inv_entries[0].findtext('.//ORDERNO'), 'MPO/26-27/PEPL-02082')
        self.assertEqual(inv_entries[0].findtext('.//ORDERDUEDATE'), '30-Nov-26')
        self.assertEqual(inv_entries[0].findtext('.//ACCOUNTINGALLOCATIONS.LIST/LEDGERNAME'), 'Purchase')
        self.assertEqual(inv_entries[0].findtext('AMOUNT'), '-12600.00')
        self.assertEqual(inv_entries[1].findtext('.//ORDERNO'), 'MPO/26-27/PEPL-02075')
        self.assertEqual(inv_entries[1].findtext('AMOUNT'), '-3864.00')

        party_ledger = vch.find('LEDGERENTRIES.LIST')
        self.assertEqual(party_ledger.findtext('AMOUNT'), '16464.00')
        self.assertEqual(party_ledger.findtext('.//BILLALLOCATIONS.LIST/NAME'), '5225')

        # Rows in DB must now be marked exported
        self.assertEqual(StoreMaterialIn.objects.filter(bill_no='5225', tally_exported=True).count(), 2)

    def test_same_bill_number_across_two_suppliers_and_validation_guards(self):
        import xml.etree.ElementTree as ET

        # Two different suppliers both have bill_no = '001' for PE (Str)
        StoreMaterialIn.objects.create(
            voucher_no='ST-VP-001',
            inward_date='2026-12-11',
            bill_no='001',
            supplier=self.sup_vp,
            item=self.item_corner,
            qty=Decimal('10.000'),
            unit='pcs',
            bill_rate=Decimal('6.00'),
            total_amount=Decimal('60.00'),
            production_unit=self.unit5,
            tally_po_no='MPO/26-27/PE-01859',
        )
        StoreMaterialIn.objects.create(
            voucher_no='ST-MS-001',
            inward_date='2026-12-11',
            bill_no='001',
            supplier=self.sup_ms,
            item=self.item_corner,
            qty=Decimal('20.000'),
            unit='pcs',
            bill_rate=Decimal('6.00'),
            total_amount=Decimal('120.00'),
            production_unit=self.unit5,
            tally_po_no='MPO/26-27/PE-01860',
        )

        # Invalid bill: supplier without short code + unmapped 'pcs' unit
        StoreMaterialIn.objects.create(
            voucher_no='ST-BAD-001',
            inward_date='2026-12-11',
            bill_no='777',
            supplier=self.sup_no_code,
            item=self.item_unmapped_unit,
            qty=Decimal('5.000'),
            unit='pcs',
            bill_rate=Decimal('2.00'),
            total_amount=Decimal('10.00'),
            production_unit=self.unit5,
            tally_po_no='MPO/26-27/PE-01861',
        )

        self.client.force_authenticate(user=self.tally_operator)
        prev_res = self.client.get(reverse('store-tally-bills-preview'), {'company': 'PE (Str)', 'status': 'pending'})
        self.assertEqual(prev_res.status_code, status.HTTP_200_OK)
        bills_by_sup = {b['supplier_name']: b for b in prev_res.data['bills']}

        self.assertTrue(bills_by_sup['Vinod Packaging Pvt Ltd']['is_valid'])
        self.assertEqual(bills_by_sup['Vinod Packaging Pvt Ltd']['tally_voucher_no'], 'VP-001')
        self.assertTrue(bills_by_sup['Morraco Suppliers']['is_valid'])
        self.assertEqual(bills_by_sup['Morraco Suppliers']['tally_voucher_no'], 'MS-001')

        bad_bill = bills_by_sup['Local Cash Vendor']
        self.assertFalse(bad_bill['is_valid'])
        self.assertTrue(any('Short Code' in e for e in bad_bill['errors']))
        self.assertTrue(any('Tally Unit' in e for e in bad_bill['errors']))

        # Attempting to export the invalid bill must return 400
        bad_exp = self.client.post(reverse('store-tally-export-xml'), {
            'company': 'PE (Str)',
            'bill_keys': [bad_bill['bill_key']],
        }, format='json')
        self.assertEqual(bad_exp.status_code, status.HTTP_400_BAD_REQUEST)

        # Exporting the two valid bills with identical bill_no='001' succeeds cleanly
        good_keys = [
            bills_by_sup['Vinod Packaging Pvt Ltd']['bill_key'],
            bills_by_sup['Morraco Suppliers']['bill_key'],
        ]
        good_exp = self.client.post(reverse('store-tally-export-xml'), {
            'company': 'PE (Str)',
            'bill_keys': good_keys,
        }, format='json')
        self.assertEqual(good_exp.status_code, status.HTTP_200_OK)
        root = ET.fromstring(good_exp.content.decode('utf-8'))
        vch_nums = sorted([v.findtext('VOUCHERNUMBER') for v in root.findall('.//VOUCHER')])
        self.assertEqual(vch_nums, ['MS-001', 'VP-001'])

    def test_tally_master_xml_and_excel_template_import(self):
        self.client.force_authenticate(user=self.tally_operator)
        # 1. Test Tally XML master import (includes &#4; control entity and double-space item name)
        tally_master_xml = (
            '<ENVELOPE><BODY><IMPORTDATA><REQUESTDATA>'
            '<TALLYMESSAGE>'
            '<GROUP NAME="Local Store Vendors"><PARENT>Sundry Creditors</PARENT></GROUP>'
            '<LEDGER NAME="M3 ENTERPRISES"><PARENT>Local Store Vendors</PARENT><PARTYGSTIN>08DEFPC1783EZP</PARTYGSTIN><LEDSTATENAME>Rajasthan</LEDSTATENAME></LEDGER>'
            '<STOCKITEM NAME="Bosch Gax Pad  6&quot;"><PARENT>Abrasives</PARENT><BASEUNITS>No.</BASEUNITS><CSTFORMISSUETYPE>&#4; Not Applicable</CSTFORMISSUETYPE></STOCKITEM>'
            '<GODOWN NAME="Unit # 01"><PARENT>Primary</PARENT></GODOWN>'
            '</TALLYMESSAGE>'
            '</REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>'
        ).encode('utf-8')

        xml_upload = SimpleUploadedFile('TallyMasters.xml', tally_master_xml, content_type='application/xml')
        res_xml = self.client.post(reverse('store-tally-import-masters'), {
            'file': xml_upload,
            'auto_suggest_short_codes': 'true',
        }, format='multipart')
        self.assertEqual(res_xml.status_code, status.HTTP_200_OK)
        self.assertEqual(res_xml.data['stats']['suppliers_created'], 1)
        self.assertEqual(res_xml.data['stats']['items_created'], 1)

        m3 = Supplier.objects.get(tally_ledger_name='M3 ENTERPRISES')
        self.assertTrue(bool(m3.tally_short_code))
        bosch = StoreItem.objects.get(tally_item_name='Bosch Gax Pad  6"')
        self.assertEqual(bosch.tally_unit, 'No.')

        # 2. Test Pre-filled Excel Template download + re-upload mapping update
        tpl_res = self.client.get(reverse('store-tally-master-template'))
        self.assertEqual(tpl_res.status_code, status.HTTP_200_OK)
        wb = openpyxl.load_workbook(io.BytesIO(tpl_res.content))
        self.assertEqual(wb.sheetnames, ['Suppliers', 'Store Items', 'Godowns'])

        # Fill short code for sup_no_code and tally unit for item_unmapped_unit
        ws_sup = wb['Suppliers']
        for row in ws_sup.iter_rows(min_row=2):
            if row[0].value == 'Local Cash Vendor':
                row[1].value = 'LOCAL CASH VENDOR'
                row[2].value = 'LCV'

        ws_item = wb['Store Items']
        for row in ws_item.iter_rows(min_row=2):
            if row[0].value == 'RAW-UNM':
                row[4].value = 'Hardware Screw 2.5"'
                row[5].value = 'No.'

        out_buf = io.BytesIO()
        wb.save(out_buf)
        out_buf.seek(0)
        xlsx_upload = SimpleUploadedFile(
            'ERP_Tally_Master_Mapping_Template.xlsx',
            out_buf.read(),
            content_type='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        )
        res_xlsx = self.client.post(reverse('store-tally-import-masters'), {
            'file': xlsx_upload,
        }, format='multipart')
        self.assertEqual(res_xlsx.status_code, status.HTTP_200_OK)

        self.sup_no_code.refresh_from_db()
        self.item_unmapped_unit.refresh_from_db()
        self.assertEqual(self.sup_no_code.tally_short_code, 'LCV')
        self.assertEqual(self.sup_no_code.tally_ledger_name, 'LOCAL CASH VENDOR')
        self.assertEqual(self.item_unmapped_unit.tally_item_name, 'Hardware Screw 2.5"')
        self.assertEqual(self.item_unmapped_unit.tally_unit, 'No.')

    def test_inline_fix_endpoints_preserve_rates_and_support_mapping_search(self):
        # Create an inward bill with missing supplier short code and unmapped 'pcs' item unit
        inward_res = self.client.post('/api/store/material-in/bulk-inward/', {
            'bill_no': '237',
            'inward_date': '2026-12-10',
            'bill_date': '2026-12-10',
            'supplier': str(self.sup_no_code.id),
            'production_unit': str(self.unit11.id),
            'tally_company': 'PEPL (Str)',
            'items': [
                {
                    'item': str(self.item_unmapped_unit.id),
                    'qty': 10,
                    'bill_rate': 560.00,
                    'tally_po_no': '123',
                },
            ],
        }, format='json')
        self.assertEqual(inward_res.status_code, status.HTTP_201_CREATED)

        # Preview should report raw mapping state and needs_unit_mapping=True
        self.client.force_authenticate(user=self.tally_operator)
        prev_res = self.client.get(reverse('store-tally-bills-preview'), {
            'company': 'PEPL (Str)',
            'status': 'pending',
        })
        self.assertEqual(prev_res.status_code, status.HTTP_200_OK)
        self.assertEqual(len(prev_res.data['bills']), 1)
        bill = prev_res.data['bills'][0]
        self.assertFalse(bill['is_valid'])
        self.assertEqual(bill['tally_short_code'], '')
        self.assertEqual(bill['raw_tally_ledger_name'], '')
        self.assertIsNone(bill['tally_voucher_no'])
        self.assertTrue(bill['items'][0]['needs_unit_mapping'])
        self.assertEqual(bill['items'][0]['raw_tally_unit'], '')

        # Mapping status search filters results while preserving total unmapped counts
        map_res = self.client.get(reverse('store-tally-mapping-status'), {'search': 'Screw'})
        self.assertEqual(map_res.status_code, status.HTTP_200_OK)
        self.assertEqual(map_res.data['suppliers_unmapped_count'], 1)
        self.assertEqual(len(map_res.data['unmapped_suppliers']), 0)
        self.assertEqual(len(map_res.data['unmapped_items']), 1)
        self.assertEqual(map_res.data['unmapped_items'][0]['item_code'], 'RAW-UNM')

        # Patch supplier short code and item tally_unit as the Fix modal does
        sup_patch = self.client.patch(reverse('supplier-detail', args=[self.sup_no_code.id]), {
            'tally_short_code': 'lcv',
            'tally_ledger_name': None,
        }, format='json')
        self.assertEqual(sup_patch.status_code, status.HTTP_200_OK)
        self.assertEqual(sup_patch.data['tally_short_code'], 'LCV')

        self.item_unmapped_unit.reorder_level = Decimal('25.00')
        self.item_unmapped_unit.save(update_fields=['reorder_level'])

        item_patch = self.client.patch(reverse('store-item-detail', args=[self.item_unmapped_unit.id]), {
            'tally_unit': 'No.',
            'tally_item_name': None,
        }, format='json')
        self.assertEqual(item_patch.status_code, status.HTTP_200_OK)
        self.item_unmapped_unit.refresh_from_db()
        # Partial PATCH must NOT reset base_rate / current_rate / reorder_level
        # (bulk_inward updated current_rate from 2.00 to bill_rate 560.00)
        self.assertEqual(self.item_unmapped_unit.base_rate, Decimal('2.00'))
        self.assertEqual(self.item_unmapped_unit.current_rate, Decimal('560.00'))
        self.assertEqual(self.item_unmapped_unit.reorder_level, Decimal('25.00'))
        self.assertEqual(self.item_unmapped_unit.tally_unit, 'No.')
        self.assertEqual(self.item_unmapped_unit.unit, 'No.')

        # Bill should now be valid with computed Voucher No. 'LCV-237'
        fixed_res = self.client.get(reverse('store-tally-bills-preview'), {
            'company': 'PEPL (Str)',
            'status': 'pending',
        })
        self.assertEqual(fixed_res.status_code, status.HTTP_200_OK)
        fixed_bill = fixed_res.data['bills'][0]
        self.assertTrue(fixed_bill['is_valid'])
        self.assertEqual(fixed_bill['tally_voucher_no'], 'LCV-237')
        self.assertFalse(fixed_bill['items'][0]['needs_unit_mapping'])
        self.assertEqual(fixed_bill['items'][0]['raw_tally_unit'], 'No.')

    def test_unified_unit_syncs_unit_and_tally_unit_on_create_and_update(self):
        # Creating a StoreItem via API with only 'unit' auto-populates 'tally_unit'
        create_res = self.client.post(reverse('store-item-list'), {
            'item_code': 'UNI-001',
            'item_name': 'Castor Wheel Unified',
            'category': str(self.cat.id),
            'unit': 'pcs',
            'base_rate': '34.00',
        }, format='json')
        self.assertEqual(create_res.status_code, status.HTTP_201_CREATED)
        self.assertEqual(create_res.data['unit'], 'No.')
        self.assertEqual(create_res.data['tally_unit'], 'No.')

        item_id = create_res.data['id']
        # Updating 'unit' on the StoreItem form also updates 'tally_unit'
        upd_res = self.client.patch(reverse('store-item-detail', args=[item_id]), {
            'unit': 'meter',
        }, format='json')
        self.assertEqual(upd_res.status_code, status.HTTP_200_OK)
        self.assertEqual(upd_res.data['unit'], 'Mtr')
        self.assertEqual(upd_res.data['tally_unit'], 'Mtr')

        # Recording Material Inward picks up the unified Tally UOM
        inw_res = self.client.post('/api/store/material-in/bulk-inward/', {
            'bill_no': 'U-100',
            'inward_date': '2026-12-12',
            'supplier': str(self.sup_vp.id),
            'production_unit': str(self.unit11.id),
            'tally_company': 'PEPL (Str)',
            'items': [{'item': item_id, 'qty': 5, 'bill_rate': 34.00}],
        }, format='json')
        self.assertEqual(inw_res.status_code, status.HTTP_201_CREATED)
        rec = inw_res.data['records'][0]
        self.assertEqual(rec['unit'], 'Mtr')
        self.assertEqual(rec['item_tally_unit'], 'Mtr')


class StoreItemQueryPerformanceTests(APITestCase):
    """Verify /store/items/ avoids N+1 queries in both compact dropdown mode and full mode."""

    def setUp(self):
        self.user = User.objects.create_user(
            username='perf_store_mgr',
            password='testpassword123',
            role=RoleChoices.STORE_MANAGER,
        )
        self.client.force_authenticate(user=self.user)
        self.unit = ProductionUnit.objects.create(name='Unit 1', unit_code='U1_PERF')
        self.supplier = Supplier.objects.create(name='Perf Supplier')
        self.cat = StoreItemCategory.objects.create(name='Perf Cat', code='PERF_CAT')

        from erp.models import StoreItemRateHistory, StoreStockAdjustment
        for idx in range(15):
            it = StoreItem.objects.create(
                item_code=f'PERF-{idx:03d}',
                item_name=f'Perf Item {idx}',
                category=self.cat,
                unit='pcs',
                tally_unit='No.',
                base_rate=Decimal('10.00') + idx,
                current_rate=Decimal('12.00') + idx,
            )
            StoreMaterialIn.objects.create(
                voucher_no=f'VCH-PERF-{idx}',
                bill_no=f'B-{idx}',
                supplier=self.supplier,
                item=it,
                qty=Decimal('20.000'),
                unit='pcs',
                bill_rate=Decimal('12.00'),
                total_amount=Decimal('240.00'),
                production_unit=self.unit,
            )
            StoreMaterialReturn.objects.create(
                voucher_no=f'RET-PERF-{idx}',
                contractor=self.user,
                item=it,
                qty=Decimal('2.000'),
                unit='pcs',
                rate=Decimal('12.00'),
                production_unit=self.unit,
            )
            StoreStockAdjustment.objects.create(
                adjustment_no=f'ADJ-PERF-{idx}',
                item=it,
                adjustment_type='physical_audit',
                quantity_delta=Decimal('-1.000'),
                reason='Performance test variance',
                status='approved',
                logged_by=self.user,
            )
            StoreItemRateHistory.objects.create(
                item=it,
                old_rate=Decimal('10.00'),
                new_rate=Decimal('12.00'),
                rate_difference=Decimal('2.00'),
                percentage_change=Decimal('20.00'),
                updated_by=self.user,
            )

    def test_compact_dropdown_mode_constant_queries_and_payload(self):
        from django.db import connection
        from django.test.utils import CaptureQueriesContext

        with CaptureQueriesContext(connection) as ctx:
            res = self.client.get('/api/store/items/', {'nopage': 'true', 'compact': 'true'})

        self.assertEqual(res.status_code, status.HTTP_200_OK)
        self.assertEqual(len(res.data), 15)
        self.assertLessEqual(len(ctx), 2)
        sample = res.data[0]
        self.assertEqual(
            set(sample.keys()),
            {
                'id', 'item_code', 'item_name', 'category', 'category_name',
                'unit', 'tally_item_name', 'tally_unit',
                'base_rate', 'current_rate', 'selling_rate', 'effective_issue_rate',
                'default_status', 'is_active',
            },
        )

    def test_full_and_unit_filtered_lists_avoid_n_plus_1(self):
        from django.db import connection
        from django.test.utils import CaptureQueriesContext

        with CaptureQueriesContext(connection) as full_ctx:
            full_res = self.client.get('/api/store/items/', {'nopage': 'true'})

        self.assertEqual(full_res.status_code, status.HTTP_200_OK)
        self.assertEqual(len(full_res.data), 15)
        # Constant queries (main annotated query + prefetch rate_history__updated_by), not 15 * 7+
        self.assertLessEqual(len(full_ctx), 4)
        self.assertEqual(full_res.data[0]['balance_stock_qty'], 21.0)  # 20 inward + 2 returned - 1 adj

        with CaptureQueriesContext(connection) as unit_ctx:
            unit_res = self.client.get('/api/store/items/', {
                'nopage': 'true',
                'production_unit': str(self.unit.id),
                'available_for_unit': 'true',
            })

        self.assertEqual(unit_res.status_code, status.HTTP_200_OK)
        self.assertEqual(len(unit_res.data), 15)
        self.assertLessEqual(len(unit_ctx), 5)
        self.assertEqual(unit_res.data[0]['unit_balance_stock_qty'], 22.0)  # 20 inward + 2 returned in unit


class MethodAPurchaseRequestWorkflowTests(APITestCase):
    """End-to-end verification of Method A: Store PR -> Tally PO -> Open PO Material In -> Void Rollback -> Tally XML."""

    def setUp(self):
        self.admin = User.objects.create_user(
            username='method_a_admin',
            password='testpassword123',
            role=RoleChoices.ADMIN,
        )
        self.store_manager = User.objects.create_user(
            username='method_a_store_mgr',
            password='testpassword123',
            role=RoleChoices.STORE_MANAGER,
        )
        self.tally_operator = User.objects.create_user(
            username='method_a_tally_op',
            password='testpassword123',
            role=RoleChoices.TALLY_OPERATOR,
        )
        self.unit1 = ProductionUnit.objects.create(
            name='Unit # 01',
            unit_code='U1_MA',
            tally_godown_name='Unit # 01',
        )
        self.sup_vp = Supplier.objects.create(
            name='Vinod Packaging Pvt Ltd',
            tally_ledger_name='Vinod Packaging Pvt Ltd',
            tally_short_code='VP',
        )
        self.sup_ms = Supplier.objects.create(
            name='Morraco Suppliers',
            tally_ledger_name='Morraco Suppliers',
            tally_short_code='MS',
        )
        self.cat = StoreItemCategory.objects.create(name='Hardware MA', code='HW_MA')
        self.item_tape = StoreItem.objects.create(
            item_code='TAPE-01',
            item_name='Packing Tape 2 Inch',
            category=self.cat,
            unit='pcs',
            tally_item_name='Packing Tape 2 Inch',
            tally_unit='No.',
            base_rate=Decimal('45.00'),
            current_rate=Decimal('45.00'),
        )
        self.item_bolt = StoreItem.objects.create(
            item_code='BOLT-08',
            item_name='Hex Bolt 8mm',
            category=self.cat,
            unit='pcs',
            tally_item_name='Hex Bolt 8mm',
            tally_unit='No.',
            base_rate=Decimal('5.00'),
            current_rate=Decimal('5.00'),
        )

    def test_method_a_full_lifecycle_and_role_permissions(self):
        from erp.models import Notification

        # 1. Store Manager raises a 2-item Purchase Request
        self.client.force_authenticate(user=self.store_manager)
        create_pr = self.client.post('/api/store/purchase-requests/', {
            'production_unit': str(self.unit1.id),
            'urgency': 'urgent',
            'remarks': 'Need tapes and bolts for Unit # 01',
            'items': [
                {'item': str(self.item_tape.id), 'requested_qty': '100', 'unit': 'No.', 'remark': 'Clear tape'},
                {'item': str(self.item_bolt.id), 'requested_qty': '500', 'unit': 'No.'},
            ],
        }, format='json')
        self.assertEqual(create_pr.status_code, status.HTTP_201_CREATED)
        pr_id = create_pr.data['id']
        self.assertTrue(create_pr.data['request_no'].startswith('SPR-'))
        self.assertEqual(create_pr.data['status'], 'pending_tally')
        self.assertEqual(len(create_pr.data['items']), 2)

        # Tally Operator receives notification
        self.assertTrue(
            Notification.objects.filter(
                user=self.tally_operator,
                link='/tally-portal',
                title__icontains=create_pr.data['request_no'],
            ).exists()
        )

        # Store Manager CANNOT issue a Tally PO or reject request or export Tally XML
        line_tape_id = create_pr.data['items'][0]['id']
        line_bolt_id = create_pr.data['items'][1]['id']
        sm_issue = self.client.post(f'/api/store/purchase-requests/{pr_id}/issue-po/', {
            'supplier': str(self.sup_vp.id),
            'tally_po_no': 'MPO/26-27/PEPL-02100',
        }, format='json')
        self.assertEqual(sm_issue.status_code, status.HTTP_403_FORBIDDEN)
        self.assertEqual(self.client.post(f'/api/store/purchase-requests/{pr_id}/reject/', {'reason': 'No'}, format='json').status_code, status.HTTP_403_FORBIDDEN)
        self.assertEqual(self.client.post(reverse('store-tally-export-xml'), {'company': 'PEPL (Str)'}, format='json').status_code, status.HTTP_403_FORBIDDEN)

        # 2. Tally Operator cannot create Material In or raise Store Purchase Request
        self.client.force_authenticate(user=self.tally_operator)
        self.assertEqual(
            self.client.post('/api/store/purchase-requests/', {
                'items': [{'item': str(self.item_tape.id), 'requested_qty': '10'}],
            }, format='json').status_code,
            status.HTTP_403_FORBIDDEN,
        )
        self.assertEqual(
            self.client.post('/api/store/material-in/bulk-inward/', {
                'bill_no': '999',
                'supplier': str(self.sup_vp.id),
                'production_unit': str(self.unit1.id),
                'inward_date': '2026-12-10',
                'items': [{'item': str(self.item_tape.id), 'qty': 5, 'bill_rate': 45}],
            }, format='json').status_code,
            status.HTTP_403_FORBIDDEN,
        )

        # Tally Operator CAN update Supplier short code/ledger & assign PO numbers
        sup_patch = self.client.patch(reverse('supplier-detail', args=[self.sup_vp.id]), {
            'tally_short_code': 'vp',
        }, format='json')
        self.assertEqual(sup_patch.status_code, status.HTTP_200_OK)
        self.assertEqual(sup_patch.data['tally_short_code'], 'VP')

        issue_res = self.client.post(f'/api/store/purchase-requests/{pr_id}/issue-po/', {
            'items': [
                {
                    'id': line_tape_id,
                    'supplier': str(self.sup_vp.id),
                    'tally_po_no': 'MPO/26-27/PEPL-02100',
                    'approved_qty': '100',
                    'expected_rate': '46.00',
                    'po_date': '2026-12-09',
                    'po_due_date': '2026-12-15',
                },
                {
                    'id': line_bolt_id,
                    'supplier': str(self.sup_ms.id),
                    'tally_po_no': 'MPO/26-27/PE-01890',
                    'approved_qty': '500',
                    'expected_rate': '5.50',
                    'po_date': '2026-12-09',
                    'po_due_date': '2026-12-18',
                },
            ],
        }, format='json')
        self.assertEqual(issue_res.status_code, status.HTTP_200_OK)
        self.assertEqual(issue_res.data['status'], 'po_issued')
        self.assertEqual(issue_res.data['items'][0]['tally_company'], 'PEPL (Str)')
        self.assertEqual(issue_res.data['items'][1]['tally_company'], 'PE (Str)')

        # Store Manager receives notification of Tally PO
        self.assertTrue(
            Notification.objects.filter(
                user=self.store_manager,
                title__icontains='Tally PO Issued',
            ).exists()
        )

        # Open POs endpoint lists both lines
        self.client.force_authenticate(user=self.store_manager)
        open_res = self.client.get('/api/store/purchase-requests/open-pos/')
        self.assertEqual(open_res.status_code, status.HTTP_200_OK)
        self.assertEqual(open_res.data['count'], 2)

        # 3. Store Manager records PARTIAL Material In (60 of 100 Tapes) linked to PO line
        partial_inw = self.client.post('/api/store/material-in/bulk-inward/', {
            'bill_no': '001',
            'bill_date': '2026-12-10',
            'inward_date': '2026-12-10',
            'supplier': str(self.sup_vp.id),
            'production_unit': str(self.unit1.id),
            'items': [
                {
                    'item': str(self.item_tape.id),
                    'qty': 60,
                    'bill_rate': 46,
                    'purchase_request_item': line_tape_id,
                },
            ],
        }, format='json')
        self.assertEqual(partial_inw.status_code, status.HTTP_201_CREATED)
        rec_partial = partial_inw.data['records'][0]
        self.assertEqual(rec_partial['tally_po_no'], 'MPO/26-27/PEPL-02100')
        self.assertEqual(rec_partial['computed_tally_company'], 'PEPL (Str)')
        partial_inw_id = rec_partial['id']

        pr_after_partial = self.client.get(f'/api/store/purchase-requests/{pr_id}/').data
        self.assertEqual(pr_after_partial['status'], 'partial_received')
        self.assertEqual(pr_after_partial['items'][0]['line_status'], 'partial_received')
        self.assertEqual(pr_after_partial['items'][0]['received_qty'], 60.0)
        self.assertEqual(pr_after_partial['items'][0]['remaining_qty'], 40.0)

        # Notify Tally Operator about new Material In bill ready for XML export
        self.assertTrue(
            Notification.objects.filter(
                user=self.tally_operator,
                title__icontains='Bill #001',
                link='/tally-portal',
            ).exists()
        )

        # 4. Store Manager receives remaining 40 Tapes (auto-matching by PO No.!) + all 500 Bolts
        rem_inw = self.client.post('/api/store/material-in/bulk-inward/', {
            'bill_no': '002',
            'bill_date': '2026-12-11',
            'inward_date': '2026-12-11',
            'supplier': str(self.sup_vp.id),
            'production_unit': str(self.unit1.id),
            'items': [
                {
                    'item': str(self.item_tape.id),
                    'qty': 40,
                    'bill_rate': 46,
                    'tally_po_no': 'MPO/26-27/PEPL-02100',
                },
            ],
        }, format='json')
        self.assertEqual(rem_inw.status_code, status.HTTP_201_CREATED)

        bolt_inw = self.client.post('/api/store/material-in/bulk-inward/', {
            'bill_no': '001',
            'bill_date': '2026-12-11',
            'inward_date': '2026-12-11',
            'supplier': str(self.sup_ms.id),
            'production_unit': str(self.unit1.id),
            'items': [
                {
                    'item': str(self.item_bolt.id),
                    'qty': 500,
                    'bill_rate': 5.5,
                    'purchase_request_item': line_bolt_id,
                },
            ],
        }, format='json')
        self.assertEqual(bolt_inw.status_code, status.HTTP_201_CREATED)

        pr_completed = self.client.get(f'/api/store/purchase-requests/{pr_id}/').data
        self.assertEqual(pr_completed['status'], 'received')
        self.assertEqual(pr_completed['items'][0]['line_status'], 'received')
        self.assertEqual(pr_completed['items'][1]['line_status'], 'received')
        self.assertEqual(self.client.get('/api/store/purchase-requests/open-pos/').data['count'], 0)

        # 5. Tally Operator exports PEPL (Str) XML -> sees VP-001 & VP-002 with PO clearing tags
        self.client.force_authenticate(user=self.tally_operator)
        exp_pepl = self.client.post(reverse('store-tally-export-xml'), {
            'company': 'PEPL (Str)',
        }, format='json')
        self.assertEqual(exp_pepl.status_code, status.HTTP_200_OK)
        xml_str = exp_pepl.content.decode('utf-8')
        self.assertIn('<VOUCHERNUMBER>VP-001</VOUCHERNUMBER>', xml_str)
        self.assertIn('<VOUCHERNUMBER>VP-002</VOUCHERNUMBER>', xml_str)
        self.assertIn('<ORDERNO>MPO/26-27/PEPL-02100</ORDERNO>', xml_str)

        # Cannot reject a Purchase Request that already has Material In receipts
        rej_blocked = self.client.post(f'/api/store/purchase-requests/{pr_id}/reject/', {'reason': 'Late'}, format='json')
        self.assertEqual(rej_blocked.status_code, status.HTTP_400_BAD_REQUEST)

        # 6. Admin voids the partial inward voucher -> PO status cleanly rolls back to partial_received
        self.client.force_authenticate(user=self.admin)
        void_res = self.client.delete(f'/api/store/material-in/{partial_inw_id}/')
        self.assertEqual(void_res.status_code, status.HTTP_204_NO_CONTENT)

        pr_rolled_back = self.client.get(f'/api/store/purchase-requests/{pr_id}/').data
        self.assertEqual(pr_rolled_back['status'], 'partial_received')
        self.assertEqual(pr_rolled_back['items'][0]['line_status'], 'partial_received')
        self.assertEqual(pr_rolled_back['items'][0]['received_qty'], 40.0)
        self.assertEqual(pr_rolled_back['items'][0]['remaining_qty'], 60.0)

        # Summary & Open POs reflect rollback accurately
        open_after_void = self.client.get('/api/store/purchase-requests/open-pos/').data
        self.assertEqual(open_after_void['count'], 1)
        self.assertEqual(open_after_void['results'][0]['remaining_qty'], 60.0)

    def test_purchase_request_reject_and_cancel_paths(self):
        self.client.force_authenticate(user=self.store_manager)
        pr_res = self.client.post('/api/store/purchase-requests/', {
            'item': str(self.item_tape.id),
            'requested_qty': '25',
        }, format='json')
        self.assertEqual(pr_res.status_code, status.HTTP_201_CREATED)
        pr_id = pr_res.data['id']

        self.client.force_authenticate(user=self.tally_operator)
        rej_res = self.client.post(f'/api/store/purchase-requests/{pr_id}/reject/', {
            'reason': 'Stock already available in Unit 05',
        }, format='json')
        self.assertEqual(rej_res.status_code, status.HTTP_200_OK)
        self.assertEqual(rej_res.data['status'], 'rejected')
        self.assertEqual(rej_res.data['items'][0]['line_status'], 'rejected')

        # Second request cancelled cleanly by Store Manager
        self.client.force_authenticate(user=self.store_manager)
        pr2 = self.client.post('/api/store/purchase-requests/', {
            'item': str(self.item_bolt.id),
            'requested_qty': '10',
        }, format='json').data
        can_res = self.client.post(f'/api/store/purchase-requests/{pr2["id"]}/cancel/')
        self.assertEqual(can_res.status_code, status.HTTP_200_OK)
        self.assertEqual(can_res.data['status'], 'cancelled')


class StoreMaterialInFilterTests(APITestCase):
    """
    Verify composable filtering, summary KPIs, faceted dropdown options,
    ordering, and Excel export for Material In (Sheet 4).
    """

    def setUp(self):
        self.store_mgr = User.objects.create_user(
            username='matin_filter_mgr',
            password='testpassword123',
            role=RoleChoices.STORE_MANAGER,
        )
        self.client.force_authenticate(user=self.store_mgr)
        self.unit = ProductionUnit.objects.create(name='Unit Filter', unit_code='UF1')
        self.cat = StoreItemCategory.objects.create(name='Paints', code='PNT')

        self.sup_ramesh = Supplier.objects.create(name='Ramesh Paint', tally_short_code='RP')
        self.sup_marudhra = Supplier.objects.create(name='Marudhra Chemicals', tally_short_code='MC')
        self.sup_unused = Supplier.objects.create(name='Unused Hardware', tally_short_code='UH')

        self.item_black = StoreItem.objects.create(
            item_code='IT551',
            item_name='N C Matt Black Duco 20ltr 1 Balti',
            category=self.cat,
            unit='ltr',
            base_rate=Decimal('260.00'),
            current_rate=Decimal('263.95'),
        )
        self.item_white = StoreItem.objects.create(
            item_code='IT556',
            item_name='Nc Finish White 20 Ltr Balti',
            category=self.cat,
            unit='ltr',
            base_rate=Decimal('300.00'),
            current_rate=Decimal('303.00'),
        )
        self.item_sand = StoreItem.objects.create(
            item_code='IT610',
            item_name='Emery Cloth Roll 120',
            category=self.cat,
            unit='pcs',
            base_rate=Decimal('50.00'),
            current_rate=Decimal('50.00'),
        )

        # Dec-26: Ramesh Paint (Bill 4184 -> Black + White; Bill 4190 -> White)
        StoreMaterialIn.objects.create(
            voucher_no='INW-F-001',
            inward_date='2026-12-10',
            month_year='Dec-26',
            bill_no='4184',
            supplier=self.sup_ramesh,
            item=self.item_black,
            qty=Decimal('40.000'),
            unit='ltr',
            bill_rate=Decimal('263.95'),
            total_amount=Decimal('10558.00'),
            production_unit=self.unit,
        )
        StoreMaterialIn.objects.create(
            voucher_no='INW-F-002',
            inward_date='2026-12-10',
            month_year='Dec-26',
            bill_no='4184',
            supplier=self.sup_ramesh,
            item=self.item_white,
            qty=Decimal('60.000'),
            unit='ltr',
            bill_rate=Decimal('303.00'),
            total_amount=Decimal('18180.00'),
            production_unit=self.unit,
        )
        # Dec-26: Marudhra Chemicals (Bill 10978 -> White; plus Bill 4184 -> Sanding Roll pcs to test unique bills & multi-unit)
        StoreMaterialIn.objects.create(
            voucher_no='INW-F-003',
            inward_date='2026-12-09',
            month_year='Dec-26',
            bill_no='10978',
            supplier=self.sup_marudhra,
            item=self.item_white,
            qty=Decimal('40.000'),
            unit='ltr',
            bill_rate=Decimal('290.00'),
            total_amount=Decimal('11600.00'),
            production_unit=self.unit,
        )
        StoreMaterialIn.objects.create(
            voucher_no='INW-F-004',
            inward_date='2026-12-05',
            month_year='',  # intentionally blank to verify inward_date fallback
            bill_no='4184',
            supplier=self.sup_marudhra,
            item=self.item_sand,
            qty=Decimal('10.000'),
            unit='pcs',
            bill_rate=Decimal('50.00'),
            total_amount=Decimal('500.00'),
            production_unit=self.unit,
        )
        # Nov-26: Ramesh Paint (Bill 3900 -> White)
        StoreMaterialIn.objects.create(
            voucher_no='INW-F-005',
            inward_date='2026-11-18',
            month_year='Nov-26',
            bill_no='3900',
            supplier=self.sup_ramesh,
            item=self.item_white,
            qty=Decimal('20.000'),
            unit='ltr',
            bill_rate=Decimal('295.00'),
            total_amount=Decimal('5900.00'),
            production_unit=self.unit,
        )

    def test_single_and_combined_material_in_filters(self):
        # 1. Supplier only
        res_sup = self.client.get('/api/store/material-in/', {'supplier': str(self.sup_ramesh.id)})
        self.assertEqual(res_sup.status_code, status.HTTP_200_OK)
        self.assertEqual(res_sup.data['count'], 3)

        # 2. Month only (YYYY-MM) - includes blank month_year row dated Dec-26
        res_month_iso = self.client.get('/api/store/material-in/', {'month': '2026-12'})
        self.assertEqual(res_month_iso.status_code, status.HTTP_200_OK)
        self.assertEqual(res_month_iso.data['count'], 4)

        # Month only (legacy MMM-YY)
        res_month_legacy = self.client.get('/api/store/material-in/', {'month': 'Nov-26'})
        self.assertEqual(res_month_legacy.status_code, status.HTTP_200_OK)
        self.assertEqual(res_month_legacy.data['count'], 1)
        self.assertEqual(res_month_legacy.data['results'][0]['voucher_no'], 'INW-F-005')

        # 3. Item only
        res_item = self.client.get('/api/store/material-in/', {'item': str(self.item_white.id)})
        self.assertEqual(res_item.status_code, status.HTTP_200_OK)
        self.assertEqual(res_item.data['count'], 3)

        # 4. Supplier + Month
        res_sup_mo = self.client.get('/api/store/material-in/', {
            'supplier': str(self.sup_ramesh.id),
            'month': '2026-12',
        })
        self.assertEqual(res_sup_mo.status_code, status.HTTP_200_OK)
        self.assertEqual(res_sup_mo.data['count'], 2)

        # 5. Item + Month
        res_item_mo = self.client.get('/api/store/material-in/', {
            'item': str(self.item_white.id),
            'month': '2026-12',
        })
        self.assertEqual(res_item_mo.status_code, status.HTTP_200_OK)
        self.assertEqual(res_item_mo.data['count'], 2)

        # 6. Supplier + Item + Month
        res_all3 = self.client.get('/api/store/material-in/', {
            'supplier': str(self.sup_marudhra.id),
            'item': str(self.item_white.id),
            'month': '2026-12',
        })
        self.assertEqual(res_all3.status_code, status.HTTP_200_OK)
        self.assertEqual(res_all3.data['count'], 1)
        self.assertEqual(res_all3.data['results'][0]['voucher_no'], 'INW-F-003')

        # 7. Invalid UUID does not crash
        res_bad = self.client.get('/api/store/material-in/', {'supplier': 'not-a-uuid'})
        self.assertEqual(res_bad.status_code, status.HTTP_200_OK)
        self.assertEqual(res_bad.data['count'], 0)

    def test_summary_aggregates_and_faceted_counts(self):
        # All Dec-26: multi-unit (ltr + pcs), 2 suppliers sharing Bill 4184 => 3 unique (supplier, bill_no) bills
        sum_dec = self.client.get('/api/store/material-in/summary/', {'month': '2026-12'})
        self.assertEqual(sum_dec.status_code, status.HTTP_200_OK)
        s_dec = sum_dec.data['summary']
        self.assertEqual(s_dec['total_entries'], 4)
        self.assertEqual(s_dec['unique_bills'], 3)
        self.assertEqual(s_dec['unique_suppliers'], 2)
        self.assertIsNone(s_dec['single_unit'])
        self.assertEqual(len(s_dec['qty_by_unit']), 2)
        self.assertAlmostEqual(s_dec['total_amount'], 40838.00, places=2)

        # Item + Month: White Balti in Dec-26 => 100 ltr across 2 suppliers, weighted avg rate = 297.80
        sum_item_mo = self.client.get('/api/store/material-in/summary/', {
            'item': str(self.item_white.id),
            'month': '2026-12',
        })
        self.assertEqual(sum_item_mo.status_code, status.HTTP_200_OK)
        s_im = sum_item_mo.data['summary']
        self.assertEqual(s_im['total_entries'], 2)
        self.assertEqual(s_im['single_unit'], 'ltr')
        self.assertAlmostEqual(s_im['total_qty'], 100.0, places=3)
        self.assertAlmostEqual(s_im['total_amount'], 29780.0, places=2)
        self.assertAlmostEqual(s_im['avg_rate'], 297.80, places=2)
        self.assertAlmostEqual(s_im['min_rate'], 290.00, places=2)
        self.assertAlmostEqual(s_im['max_rate'], 303.00, places=2)

        # Facet check: Under Ramesh Paint + Dec-26, available_months still reports Nov-26 (1 entry for Ramesh)
        sum_sup_mo = self.client.get('/api/store/material-in/summary/', {
            'supplier': str(self.sup_ramesh.id),
            'month': '2026-12',
        })
        self.assertEqual(sum_sup_mo.status_code, status.HTTP_200_OK)
        months_map = {m['value']: m['count'] for m in sum_sup_mo.data['available_months']}
        self.assertEqual(months_map.get('2026-12'), 2)
        self.assertEqual(months_map.get('2026-11'), 1)

        # Under Ramesh + Dec-26, item_sand has 0 entries while black=1, white=1
        items_map = {it['item_code']: it['entry_count'] for it in sum_sup_mo.data['items']}
        self.assertEqual(items_map.get('IT551'), 1)
        self.assertEqual(items_map.get('IT556'), 1)
        self.assertEqual(items_map.get('IT610'), 0)

    def test_ordering_and_search(self):
        # Oldest first
        res_asc = self.client.get('/api/store/material-in/', {
            'supplier': str(self.sup_ramesh.id),
            'ordering': 'inward_date,created_at',
        })
        self.assertEqual(res_asc.status_code, status.HTTP_200_OK)
        self.assertEqual(res_asc.data['results'][0]['voucher_no'], 'INW-F-005')

        # Search combined with month filter
        res_search = self.client.get('/api/store/material-in/', {
            'month': '2026-12',
            'search': '10978',
        })
        self.assertEqual(res_search.status_code, status.HTTP_200_OK)
        self.assertEqual(res_search.data['count'], 1)
        self.assertEqual(res_search.data['results'][0]['voucher_no'], 'INW-F-003')


class StoreItemSequentialCodeTests(APITestCase):
    """Verify StoreItem sequential IT<number> code generation on create & import."""

    def setUp(self):
        self.admin = User.objects.create_user(
            username='seq_admin',
            password='testpassword123',
            role=RoleChoices.ADMIN,
        )
        self.client.force_authenticate(user=self.admin)

    def test_sequential_item_code_from_empty_and_existing_max(self):
        # Empty DB starts at IT001 -> IT002
        res1 = self.client.post('/api/store/items/', {
            'item_name': 'First Item',
            'unit': 'No.',
            'base_rate': '10.00',
        }, format='json')
        self.assertEqual(res1.status_code, status.HTTP_201_CREATED)
        self.assertEqual(res1.data['item_code'], 'IT001')

        res2 = self.client.post('/api/store/items/', {
            'item_name': 'Second Item',
            'unit': 'No.',
            'base_rate': '20.00',
        }, format='json')
        self.assertEqual(res2.status_code, status.HTTP_201_CREATED)
        self.assertEqual(res2.data['item_code'], 'IT002')

        # Non-sequential codes (TL-XYZ, IT-9999) should be ignored, IT1000 becomes max
        StoreItem.objects.create(item_code='TL-XYZ', item_name='Tally Imported Item')
        StoreItem.objects.create(item_code='IT-9999', item_name='Hyphenated Item')
        StoreItem.objects.create(item_code='IT1000', item_name='Existing Thousandth Item')

        res3 = self.client.post('/api/store/items/', {
            'item_name': 'Next After 1000',
            'unit': 'No.',
            'base_rate': '30.00',
        }, format='json')
        self.assertEqual(res3.status_code, status.HTTP_201_CREATED)
        self.assertEqual(res3.data['item_code'], 'IT1001')

        # Blank item_code on create also assigns next sequence
        res4 = self.client.post('/api/store/items/', {
            'item_code': '   ',
            'item_name': 'Next After 1001',
            'unit': 'No.',
            'base_rate': '40.00',
        }, format='json')
        self.assertEqual(res4.status_code, status.HTTP_201_CREATED)
        self.assertEqual(res4.data['item_code'], 'IT1002')

        # Editing existing item keeps code, and clearing code on PATCH is rejected
        patch_keep = self.client.patch(f"/api/store/items/{res3.data['id']}/", {
            'item_name': 'Next After 1000 Updated',
        }, format='json')
        self.assertEqual(patch_keep.status_code, status.HTTP_200_OK)
        self.assertEqual(patch_keep.data['item_code'], 'IT1001')

        patch_blank = self.client.patch(f"/api/store/items/{res3.data['id']}/", {
            'item_code': '',
        }, format='json')
        self.assertEqual(patch_blank.status_code, status.HTTP_400_BAD_REQUEST)

    def test_excel_import_missing_code_assigns_sequential_codes(self):
        StoreItem.objects.create(item_code='IT1000', item_name='Existing 1000')
        wb = openpyxl.Workbook()
        ws = wb.active
        ws.append(['Item Name', 'Unit', 'Base Rate'])
        ws.append(['Imported Item A', 'pcs', 15])
        ws.append(['Imported Item B', 'pcs', 25])
        buf = io.BytesIO()
        wb.save(buf)

        excel_file = SimpleUploadedFile(
            'items_no_code.xlsx',
            buf.getvalue(),
            content_type='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        )
        imp_res = self.client.post(
            '/api/store/items/import-excel/',
            {'file': excel_file},
            format='multipart',
        )
        self.assertEqual(imp_res.status_code, status.HTTP_200_OK)
        self.assertEqual(imp_res.data['imported'], 2)
        self.assertEqual(StoreItem.objects.get(item_name='Imported Item A').item_code, 'IT1001')
        self.assertEqual(StoreItem.objects.get(item_name='Imported Item B').item_code, 'IT1002')


class StoreSellingRateTests(APITestCase):
    """Verify separate supplier cost vs contractor selling price across inward, issue, billing, matrix, and stock valuation."""

    def setUp(self):
        self.admin = User.objects.create_user(
            username='sr_admin', password='pw', role=RoleChoices.ADMIN
        )
        self.contractor = User.objects.create_user(
            username='sr_contractor', password='pw', role=RoleChoices.CONTRACTOR,
            first_name='Ramesh', last_name='Kumar'
        )
        self.unit = ProductionUnit.objects.create(
            name='Unit 1', unit_code='U1', is_active=True
        )
        self.supplier = Supplier.objects.create(name='Test Supplier')
        self.cat = StoreItemCategory.objects.create(name='Abrasives', code='ABR')

        self.charge_item = StoreItem.objects.create(
            item_code='IT901',
            item_name="Gex 5'80 DPA/PSA",
            category=self.cat,
            unit='No.',
            base_rate=Decimal('10.00'),
            current_rate=Decimal('10.00'),
            selling_rate=Decimal('12.00'),
            default_status=StoreItemStatus.CHARGE,
        )
        self.fallback_item = StoreItem.objects.create(
            item_code='IT902',
            item_name='Iron Sheet',
            category=self.cat,
            unit='No.',
            base_rate=Decimal('10.00'),
            current_rate=Decimal('10.00'),
            selling_rate=None,
            default_status=StoreItemStatus.CHARGE,
        )
        self.free_item = StoreItem.objects.create(
            item_code='IT903',
            item_name='Free Cloth',
            category=self.cat,
            unit='No.',
            base_rate=Decimal('10.00'),
            current_rate=Decimal('10.00'),
            selling_rate=Decimal('15.00'),
            default_status=StoreItemStatus.NON_CHARGE,
        )

        # Inward stock at ₹10 purchase cost for all three items
        for idx, it in enumerate((self.charge_item, self.fallback_item, self.free_item), start=1):
            StoreMaterialIn.objects.create(
                voucher_no=f'INW-SR-{idx}',
                bill_no=f'BILL-SR-{idx}',
                inward_date='2026-12-01',
                supplier=self.supplier,
                item=it,
                qty=Decimal('100.000'),
                unit='No.',
                bill_rate=Decimal('10.00'),
                total_amount=Decimal('1000.00'),
                production_unit=self.unit,
            )

        self.client.force_authenticate(user=self.admin)

    def test_material_in_updates_cost_without_overwriting_selling_rate(self):
        # Receive new bill at ₹11.00 (cost rises; selling_rate ₹12.00 must stay untouched)
        res = self.client.post('/api/store/material-in/', {
            'voucher_no': 'INW-SR-COST-UP',
            'bill_no': 'BILL-COST-UP',
            'inward_date': '2026-12-05',
            'supplier': str(self.supplier.id),
            'item': str(self.charge_item.id),
            'qty': '10.000',
            'unit': 'No.',
            'bill_rate': '11.00',
            'production_unit': str(self.unit.id),
        }, format='json')
        self.assertEqual(res.status_code, status.HTTP_201_CREATED)
        self.charge_item.refresh_from_db()
        self.assertEqual(self.charge_item.current_rate, Decimal('11.00'))
        self.assertEqual(self.charge_item.selling_rate, Decimal('12.00'))
        self.assertEqual(self.charge_item.effective_issue_rate, Decimal('12.00'))

    def test_material_in_warns_when_cost_exceeds_selling_rate(self):
        from erp.models import Notification
        res = self.client.post('/api/store/material-in/', {
            'voucher_no': 'INW-SR-NEG',
            'bill_no': 'BILL-NEG',
            'inward_date': '2026-12-06',
            'supplier': str(self.supplier.id),
            'item': str(self.charge_item.id),
            'qty': '5.000',
            'unit': 'No.',
            'bill_rate': '13.50',
            'production_unit': str(self.unit.id),
        }, format='json')
        self.assertEqual(res.status_code, status.HTTP_201_CREATED)
        self.charge_item.refresh_from_db()
        self.assertEqual(self.charge_item.selling_rate, Decimal('12.00'))
        self.assertTrue(
            Notification.objects.filter(
                title='Material Inward Recorded',
                message__icontains='exceeds contractor selling price',
            ).exists()
        )

    def test_daily_issue_billing_matrix_pdf_and_stock_valuation(self):
        from erp.store_billing import build_matrix_report_data, generate_individual_bill_pdf

        # Bulk issue: client sends stale ₹10.00, backend must enforce ₹12.00 for charge_item
        url = reverse('store-daily-issue-bulk-issue')
        res = self.client.post(url, {
            'issue_date': '2026-12-10',
            'month_year': 'Dec-26',
            'contractor': str(self.contractor.id),
            'production_unit': str(self.unit.id),
            'items': [
                {'item': str(self.charge_item.id), 'qty': 5, 'unit': 'No.', 'rate': 10},
                {'item': str(self.fallback_item.id), 'qty': 3, 'unit': 'No.', 'rate': 1},
                {'item': str(self.free_item.id), 'qty': 2, 'unit': 'No.', 'rate': 15},
            ],
        }, format='json')
        self.assertEqual(res.status_code, status.HTTP_201_CREATED)

        iss_charge = StoreDailyIssue.objects.get(item=self.charge_item)
        iss_fallback = StoreDailyIssue.objects.get(item=self.fallback_item)
        iss_free = StoreDailyIssue.objects.get(item=self.free_item)

        self.assertEqual(iss_charge.rate, Decimal('12.00'))
        self.assertEqual(iss_charge.cost_rate, Decimal('10.00'))
        self.assertEqual(iss_charge.chargeable_total, Decimal('60.00'))

        self.assertEqual(iss_fallback.rate, Decimal('10.00'))
        self.assertEqual(iss_fallback.cost_rate, Decimal('10.00'))
        self.assertEqual(iss_fallback.chargeable_total, Decimal('30.00'))

        self.assertEqual(iss_free.status, StoreItemStatus.NON_CHARGE)
        self.assertEqual(iss_free.chargeable_total, Decimal('0.00'))

        # Individual contractor bill JSON & PDF
        bill_res = self.client.get('/api/store/monthly-contractor-bill/', {
            'contractor': str(self.contractor.id),
            'production_unit': str(self.unit.id),
            'month': '2026-12',
        })
        self.assertEqual(bill_res.status_code, status.HTTP_200_OK)
        self.assertEqual(bill_res.data['total_chargeable_amount'], 90.0)
        pdf_bytes = generate_individual_bill_pdf(bill_res.data)
        self.assertTrue(pdf_bytes.startswith(b'%PDF'))

        # Matrix report uses selling rate ₹12.00 (even when mixed rates exist)
        StoreDailyIssue.objects.create(
            voucher_no='VCH-SR-MIX',
            issue_date='2026-12-12',
            month_year='Dec-26',
            contractor=self.contractor,
            item=self.charge_item,
            qty=Decimal('1.000'),
            unit='No.',
            rate=Decimal('11.50'),
            status=StoreItemStatus.CHARGE,
            production_unit=self.unit,
        )
        matrix = build_matrix_report_data(
            month_raw='2026-12',
            contractor_ids=[str(self.contractor.id)],
            production_unit_id=str(self.unit.id),
        )
        row_charge = next(r for r in matrix['items'] if r['item_id'] == str(self.charge_item.id))
        self.assertTrue(row_charge['has_mixed_rates'])
        self.assertEqual(row_charge['rate'], 12.0)
        self.assertEqual(row_charge['row_total_amount'], 71.5)

        # Stock Summary valuation stays strictly at purchase cost (₹10.00)
        stk_res = self.client.get('/api/store/stock-summary/', {'search': 'IT901'})
        self.assertEqual(stk_res.status_code, status.HTTP_200_OK)
        stk_item = stk_res.data['items'][0]
        self.assertEqual(stk_item['rate'], 10.0)
        self.assertEqual(stk_item['selling_rate'], 12.0)
        self.assertEqual(stk_item['effective_issue_rate'], 12.0)
        self.assertEqual(stk_item['total_value'], 940.0)  # 94 remaining * ₹10 cost

    def test_toggling_status_preserves_selling_rate_and_serializer_enforces_rate(self):
        patch_res = self.client.patch(
            f'/api/store/items/{self.charge_item.id}/',
            {'default_status': StoreItemStatus.NON_CHARGE},
            format='json',
        )
        self.assertEqual(patch_res.status_code, status.HTTP_200_OK)
        self.charge_item.refresh_from_db()
        self.assertEqual(self.charge_item.selling_rate, Decimal('12.00'))
        self.assertEqual(self.charge_item.effective_issue_rate, Decimal('10.00'))

        patch_back = self.client.patch(
            f'/api/store/items/{self.charge_item.id}/',
            {'default_status': StoreItemStatus.CHARGE},
            format='json',
        )
        self.assertEqual(patch_back.status_code, status.HTTP_200_OK)
        self.charge_item.refresh_from_db()
        self.assertEqual(self.charge_item.effective_issue_rate, Decimal('12.00'))

        # Single-issue endpoint also enforces selling_rate and ignores client-supplied rate/cost_rate
        single_res = self.client.post('/api/store/daily-issues/', {
            'voucher_no': 'VCH-SR-SINGLE',
            'issue_date': '2026-12-15',
            'contractor': str(self.contractor.id),
            'item': str(self.charge_item.id),
            'qty': '4.000',
            'unit': 'No.',
            'rate': '5.00',
            'cost_rate': '1.00',
            'production_unit': str(self.unit.id),
        }, format='json')
        self.assertEqual(single_res.status_code, status.HTTP_201_CREATED)
        created = StoreDailyIssue.objects.get(voucher_no='VCH-SR-SINGLE')
        self.assertEqual(created.rate, Decimal('12.00'))
        self.assertEqual(created.cost_rate, Decimal('10.00'))
        self.assertEqual(created.chargeable_total, Decimal('48.00'))

    def test_daily_issue_ordering_uses_date_and_created_at_not_uuid(self):
        from datetime import timedelta
        from django.utils import timezone

        base_ts = timezone.now()
        old_date_new_entry = StoreDailyIssue.objects.create(
            voucher_no='VCH-ORD-1',
            issue_date='2026-11-14',
            contractor=self.contractor,
            item=self.charge_item,
            qty=Decimal('1.000'),
            unit='No.',
            rate=Decimal('12.00'),
            status=StoreItemStatus.CHARGE,
            production_unit=self.unit,
            created_at=base_ts + timedelta(minutes=2),
        )
        mid_date_mid_entry = StoreDailyIssue.objects.create(
            voucher_no='VCH-ORD-2',
            issue_date='2026-12-16',
            contractor=self.contractor,
            item=self.charge_item,
            qty=Decimal('1.000'),
            unit='No.',
            rate=Decimal('12.00'),
            status=StoreItemStatus.CHARGE,
            production_unit=self.unit,
            created_at=base_ts + timedelta(minutes=1),
        )
        new_date_old_entry = StoreDailyIssue.objects.create(
            voucher_no='VCH-ORD-3',
            issue_date='2026-12-23',
            contractor=self.contractor,
            item=self.charge_item,
            qty=Decimal('1.000'),
            unit='No.',
            rate=Decimal('12.00'),
            status=StoreItemStatus.CHARGE,
            production_unit=self.unit,
            created_at=base_ts,
        )

        # Default (no ordering param) -> Newest Date (-issue_date, -created_at)
        r_def = self.client.get('/api/store/daily-issues/', {'nopage': 'true'})
        self.assertEqual(
            [x['voucher_no'] for x in r_def.data],
            ['VCH-ORD-3', 'VCH-ORD-2', 'VCH-ORD-1'],
        )
        # Oldest Date (issue_date, created_at)
        r_old_date = self.client.get('/api/store/daily-issues/', {'nopage': 'true', 'ordering': 'issue_date,created_at'})
        self.assertEqual(
            [x['voucher_no'] for x in r_old_date.data],
            ['VCH-ORD-1', 'VCH-ORD-2', 'VCH-ORD-3'],
        )
        # Recently Created (-created_at)
        r_recent = self.client.get('/api/store/daily-issues/', {'nopage': 'true', 'ordering': '-created_at'})
        self.assertEqual(
            [x['voucher_no'] for x in r_recent.data],
            ['VCH-ORD-1', 'VCH-ORD-2', 'VCH-ORD-3'],
        )
        # Oldest Created (created_at)
        r_oldest = self.client.get('/api/store/daily-issues/', {'nopage': 'true', 'ordering': 'created_at'})
        self.assertEqual(
            [x['voucher_no'] for x in r_oldest.data],
            ['VCH-ORD-3', 'VCH-ORD-2', 'VCH-ORD-1'],
        )
        self.assertIsNotNone(old_date_new_entry.id)
        self.assertIsNotNone(mid_date_mid_entry.id)
        self.assertIsNotNone(new_date_old_entry.id)














