import io
import os
import shutil
import tempfile

import openpyxl
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import override_settings
from PIL import Image as PILImage
from rest_framework import status
from rest_framework.test import APITestCase

from .models import (
    AuditLog,
    ContainerSheet,
    ContainerSheetPhoto,
    ContainerSheetStatus,
    Notification,
    ProductionUnit,
    RoleChoices,
    User,
)


def _make_jpeg_bytes(color=(180, 120, 60), size=(600, 800)):
    img = PILImage.new('RGB', size, color=color)
    buf = io.BytesIO()
    img.save(buf, format='JPEG')
    buf.seek(0)
    return buf.getvalue()


class VCIFContainerSheetTests(APITestCase):
    def setUp(self):
        self.temp_media = tempfile.mkdtemp(prefix='vcif_test_media_')
        self.override = override_settings(MEDIA_ROOT=self.temp_media)
        self.override.enable()

        self.unit1 = ProductionUnit.objects.create(name='Unit 01', unit_code='U01')
        self.unit2 = ProductionUnit.objects.create(name='Unit 02', unit_code='U02')

        self.admin = User.objects.create_user(
            username='office_admin',
            password='password123',
            role=RoleChoices.ADMIN,
        )
        self.dispatcher1 = User.objects.create_user(
            username='disp_u1',
            password='password123',
            role=RoleChoices.DISPATCHER,
            production_unit=self.unit1,
            first_name='Ramesh',
        )
        self.dispatcher2 = User.objects.create_user(
            username='disp_u2',
            password='password123',
            role=RoleChoices.DISPATCHER,
            production_unit=self.unit2,
        )

    def tearDown(self):
        self.override.disable()
        shutil.rmtree(self.temp_media, ignore_errors=True)

    def test_login_includes_dispatcher_unit(self):
        resp = self.client.post('/api/auth/login/', {'username': 'disp_u1', 'password': 'password123'})
        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        self.assertEqual(resp.data['user']['role'], 'dispatcher')
        self.assertEqual(resp.data['user']['production_unit'], self.unit1.id)
        self.assertEqual(resp.data['user']['production_unit_name'], 'Unit 01')

    def test_dispatcher_capture_swap_submit_and_office_excel_export(self):
        # 1. Dispatcher 1 creates a new sheet (omits carrier; defaults carrier='HAPAG-LLOYD' & uppercases fields)
        self.client.force_authenticate(user=self.dispatcher1)
        create_resp = self.client.post('/api/container-sheets/', {
            'container_no': 'ecmu 749554 7',
            'seal_no': 'klik 21516184',
            'po_no': '204269',
            'vehicle_no': 'rj14 gb 1234',
            'inspection_date': '2026-12-16',
        })
        self.assertEqual(create_resp.status_code, status.HTTP_201_CREATED)
        sheet_id = create_resp.data['id']
        self.assertEqual(create_resp.data['container_no'], 'ECMU 749554 7')
        self.assertEqual(create_resp.data['seal_no'], 'KLIK 21516184')
        self.assertEqual(create_resp.data['po_no'], '204269')
        self.assertEqual(create_resp.data['vehicle_no'], 'RJ14 GB 1234')
        self.assertEqual(create_resp.data['carrier'], 'HAPAG-LLOYD')
        self.assertEqual(create_resp.data['production_unit'], self.unit1.id)

        # 2. Dispatcher 2 (different unit) cannot see Dispatcher 1's sheet
        self.client.force_authenticate(user=self.dispatcher2)
        list_u2 = self.client.get('/api/container-sheets/')
        self.assertEqual(list_u2.status_code, status.HTTP_200_OK)
        results_u2 = list_u2.data['results'] if isinstance(list_u2.data, dict) else list_u2.data
        ids_u2 = [item['id'] for item in results_u2]
        self.assertNotIn(sheet_id, ids_u2)

        # 3. Dispatcher 1 uploads photos to required & optional slots
        self.client.force_authenticate(user=self.dispatcher1)
        for slot_key, color in [
            ('overview_left', (200, 50, 50)),
            ('overview_right', (50, 200, 50)),
            ('floor_moisture_1', (50, 50, 200)),
            ('floor_moisture_7', (120, 120, 120)),
            ('stacking_gate_closed', (20, 20, 20)),
        ]:
            img_file = SimpleUploadedFile('cam.jpg', _make_jpeg_bytes(color=color), content_type='image/jpeg')
            up = self.client.post(f'/api/container-sheets/{sheet_id}/upload-photo/', {
                'slot_key': slot_key,
                'image': img_file,
            }, format='multipart')
            self.assertEqual(up.status_code, status.HTTP_200_OK)

        sheet = ContainerSheet.objects.get(id=sheet_id)
        self.assertEqual(sheet.photos.count(), 5)

        # Replacing overview_left deletes old file and updates image cleanly
        old_path = ContainerSheetPhoto.objects.get(sheet=sheet, slot_key='overview_left').image.path
        self.assertTrue(os.path.exists(old_path))
        replacement = SimpleUploadedFile('cam2.jpg', _make_jpeg_bytes(color=(10, 10, 10)), content_type='image/jpeg')
        rep_resp = self.client.post(f'/api/container-sheets/{sheet_id}/upload-photo/', {
            'slot_key': 'overview_left',
            'image': replacement,
        }, format='multipart')
        self.assertEqual(rep_resp.status_code, status.HTTP_200_OK)
        self.assertFalse(os.path.exists(old_path))

        # 4. Submit notifies admin
        sub_resp = self.client.post(f'/api/container-sheets/{sheet_id}/submit/')
        self.assertEqual(sub_resp.status_code, status.HTTP_200_OK)
        self.assertEqual(sub_resp.data['sheet']['status'], ContainerSheetStatus.SUBMITTED)
        self.assertTrue(
            Notification.objects.filter(user=self.admin, title='VCIF Container Sheet Ready').exists()
        )

        # Dispatcher cannot download office Excel directly
        forb_resp = self.client.get(f'/api/container-sheets/{sheet_id}/export-excel/')
        self.assertEqual(forb_resp.status_code, status.HTTP_403_FORBIDDEN)

        # 5. Office admin swaps two photos and downloads exact 2-sheet VCIF Excel
        self.client.force_authenticate(user=self.admin)
        swap_resp = self.client.post(f'/api/container-sheets/{sheet_id}/swap-photos/', {
            'from_slot_key': 'overview_left',
            'to_slot_key': 'overview_right',
        })
        self.assertEqual(swap_resp.status_code, status.HTTP_200_OK)

        exp_resp = self.client.get(f'/api/container-sheets/{sheet_id}/export-excel/')
        self.assertEqual(exp_resp.status_code, status.HTTP_200_OK)
        self.assertIn('VCIF_Container_#_ECMU_749554_7.xlsx', exp_resp['Content-Disposition'])

        sheet.refresh_from_db()
        self.assertEqual(sheet.status, ContainerSheetStatus.DOWNLOADED)
        self.assertEqual(sheet.download_count, 1)
        self.assertTrue(AuditLog.objects.filter(object_id=str(sheet.id), action='EXPORT').exists())

        # Verify generated 3-sheet Excel workbook structure & embedded images
        wb = openpyxl.load_workbook(io.BytesIO(exp_resp.content), rich_text=True)
        self.assertEqual(wb.sheetnames, ['Container Inspection images', '10 Point checklist', 'Help Sheet'])

        ws1 = wb['Container Inspection images']
        a1_val = ws1['A1'].value
        self.assertEqual(
            str(a1_val),
            'Container Overview Pictures - Rust/damage container received, report immediately to INBO office (QA & Sourcing)',
        )
        red_blocks = [b for b in a1_val if getattr(getattr(b, 'font', None), 'color', None) and 'FF0000' in str(b.font.color.rgb)]
        self.assertEqual(len(red_blocks), 1)
        self.assertEqual(red_blocks[0].text, 'Rust/damage container received')
        self.assertEqual(
            ws1['A4'].value,
            'Container Floor Moisture Pictures (8 images on different floor planks, acceptable range upto 16%)',
        )
        self.assertEqual(ws1['A2'].value, 'Container left side ')
        self.assertEqual(ws1['C7'].value, 'Picture 7')
        self.assertEqual(ws1['D7'].value, 'Picture 8')
        self.assertEqual(ws1['D16'].value, 'Gate Closed')
        self.assertEqual(len(ws1._images), 5)

        ws2 = wb['Help Sheet']
        self.assertEqual(ws2['A1'].value, 'FLOOR (INSIDE)')
        self.assertEqual(ws2['A4'].value, 'Key Activities')
        self.assertEqual(ws2['A22'].value, 'Goods should be delivered at destination in selable condition')
        self.assertEqual(len(ws2._images), 1)

        ws3 = wb['10 Point checklist']
        self.assertEqual(ws3['A1'].value, 'VENDOR-CONTAINER SELF INSPECTION FORM')
        self.assertEqual(ws3['C45'].value, 'Pinkcity Enterprises Pvt. Ltd. ')
        self.assertEqual(ws3['C46'].value, 'KLIK 21516184')
        self.assertEqual(ws3['C47'].value, 'HAPAG-LLOYD')
        self.assertEqual(ws3['C48'].value, 'ECMU 749554 7')
        self.assertEqual(ws3['C49'].value, '204269')
        self.assertEqual(ws3['A49'].fill.start_color.rgb, '00FFFF00')
        self.assertEqual(ws3['A50'].fill.start_color.rgb, '00FFFF00')
        self.assertEqual(ws3['C52'].value.strftime('%Y-%m-%d'), '2026-12-16')
        self.assertEqual(ws3['C52'].number_format, 'mm-dd-yy')
        self.assertEqual(len(ws3._images), 31)
        self.assertEqual(create_resp.data['total_required_slots'], 24)

    def test_pagination_20_per_page_and_newest_first(self):
        self.client.force_authenticate(user=self.admin)
        for i in range(22):
            ContainerSheet.objects.create(
                container_no=f'CONT-{i + 1:03d}',
                production_unit=self.unit1,
                created_by=self.admin,
            )

        p1 = self.client.get('/api/container-sheets/', {'page': 1, 'page_size': 20})
        self.assertEqual(p1.status_code, status.HTTP_200_OK)
        self.assertEqual(p1.data['count'], 22)
        self.assertEqual(len(p1.data['results']), 20)
        self.assertEqual(p1.data['results'][0]['container_no'], 'CONT-022')

        p2 = self.client.get('/api/container-sheets/', {'page': 2, 'page_size': 20})
        self.assertEqual(p2.status_code, status.HTTP_200_OK)
        self.assertEqual(len(p2.data['results']), 2)

        p3 = self.client.get('/api/container-sheets/', {'page': 3, 'page_size': 20})
        self.assertEqual(p3.status_code, status.HTTP_404_NOT_FOUND)

    def test_mandatory_fields_and_backend_carrier_constant(self):
        self.client.force_authenticate(user=self.dispatcher1)

        # Missing required fields (seal_no, po_no, vehicle_no, inspection_date, explicit null unit) must return 400
        bad_unit = self.client.post('/api/container-sheets/', {
            'container_no': 'TEST 111',
            'production_unit': None,
            'inspection_date': '2026-12-19',
            'seal_no': 'SEAL 1',
            'po_no': 'PO 1',
            'vehicle_no': 'RJ14 1111',
        }, format='json')
        self.assertEqual(bad_unit.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn('production_unit', bad_unit.data)

        for missing_key in ('seal_no', 'po_no', 'vehicle_no', 'inspection_date'):
            payload = {
                'container_no': 'TEST 111',
                'production_unit': self.unit1.id,
                'inspection_date': '2026-12-19',
                'seal_no': 'SEAL 1',
                'po_no': 'PO 1',
                'vehicle_no': 'RJ14 1111',
            }
            payload.pop(missing_key)
            res = self.client.post('/api/container-sheets/', payload, format='json')
            self.assertEqual(res.status_code, status.HTTP_400_BAD_REQUEST, msg=f'Expected 400 when missing {missing_key}')
            self.assertIn(missing_key, res.data)

        # Carrier is forced to HAPAG-LLOYD by backend regardless of input
        res_ok = self.client.post('/api/container-sheets/', {
            'container_no': 'TEST 222',
            'production_unit': self.unit1.id,
            'inspection_date': '2026-12-19',
            'seal_no': 'SEAL 2',
            'po_no': 'PO 2',
            'vehicle_no': 'RJ14 2222',
            'carrier': 'OTHER-LINE',
        }, format='json')
        self.assertEqual(res_ok.status_code, status.HTTP_201_CREATED)
        self.assertEqual(res_ok.data['carrier'], 'HAPAG-LLOYD')

        # PATCH partial update preserves mandatory fields and forces HAPAG-LLOYD carrier
        patch_ok = self.client.patch(f"/api/container-sheets/{res_ok.data['id']}/", {
            'remarks': 'Checked OK',
            'carrier': 'SOMETHING-ELSE',
        }, format='json')
        self.assertEqual(patch_ok.status_code, status.HTTP_200_OK)
        self.assertEqual(patch_ok.data['carrier'], 'HAPAG-LLOYD')
        self.assertEqual(patch_ok.data['remarks'], 'Checked OK')
