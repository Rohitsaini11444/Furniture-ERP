import io
import os
import shutil
import tempfile

from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import override_settings
from PIL import Image as PILImage
from pptx import Presentation
from rest_framework import status
from rest_framework.test import APITestCase

from .buyer_master_sheet_exporter import (
    SLIDE_H,
    SLIDE_W,
    _compute_row_layout,
    format_po_numbers_text,
)
from .models import (
    AuditLog,
    Buyer,
    BuyerMasterSheet,
    BuyerMasterSheetPhoto,
    BuyerMasterSheetStatus,
    Notification,
    ProductionUnit,
    RoleChoices,
    User,
)


def _make_jpeg_bytes(color=(120, 140, 180), size=(600, 800)):
    img = PILImage.new('RGB', size, color=color)
    buf = io.BytesIO()
    img.save(buf, format='JPEG')
    buf.seek(0)
    return buf.getvalue()


class BuyerMasterSheetLayoutTests(APITestCase):
    def test_format_po_numbers_text(self):
        self.assertEqual(format_po_numbers_text([]), 'PO # -')
        self.assertEqual(format_po_numbers_text(['790654']), 'PO # 790654')
        self.assertEqual(format_po_numbers_text(['790654', '790669']), 'PO # 790654 & 790669')
        self.assertEqual(format_po_numbers_text(['111', '222', '333']), 'PO # 111, 222 & 333')

    def test_row_layout_matches_sample_14_and_never_overlaps_or_overflows(self):
        # Approximate aspect ratios from the reference 14-photo Brand PPT slides
        ars_14 = [1.50, 0.72, 0.72, 0.72, 0.75, 0.58, 0.95, 0.88, 0.45, 0.55, 0.98, 1.35, 1.30, 1.25]
        usable_w = SLIDE_W - 0.40
        usable_h = SLIDE_H - 0.28

        for ars in [
            [1.5],
            [1.5, 0.75, 1.2],
            [1.5, 0.75, 0.75, 1.3, 0.8, 1.2],
            ars_14,
            ars_14 + [1.1],
            ars_14 + [1.1, 0.8, 1.2, 0.7, 1.4, 0.9],
        ]:
            rows = _compute_row_layout(ars, usable_w, usable_h)
            flat = [item for row in rows for item in row]
            self.assertEqual(len(flat), len(ars))
            self.assertEqual([item[0] for item in flat], list(range(len(ars))))

            for idx, left, top, w, h in flat:
                self.assertGreaterEqual(left, -1e-6)
                self.assertGreaterEqual(top, -1e-6)
                self.assertLessEqual(left + w, SLIDE_W + 1e-6)
                self.assertLessEqual(top + h, SLIDE_H + 1e-6)
                # Aspect ratio preserved accurately
                self.assertAlmostEqual(w / h, ars[idx], places=3)

            # Check no pairwise overlap
            for i in range(len(flat)):
                _, l1, t1, w1, h1 = flat[i]
                for j in range(i + 1, len(flat)):
                    _, l2, t2, w2, h2 = flat[j]
                    overlaps_x = l1 < l2 + w2 - 1e-6 and l1 + w1 > l2 + 1e-6
                    overlaps_y = t1 < t2 + h2 - 1e-6 and t1 + h1 > t2 + 1e-6
                    self.assertFalse(overlaps_x and overlaps_y)

        rows_14 = _compute_row_layout(ars_14, usable_w, usable_h)
        self.assertEqual([len(r) for r in rows_14], [6, 6, 2])


class BuyerMasterSheetAPITests(APITestCase):
    def setUp(self):
        self.temp_media = tempfile.mkdtemp(prefix='bms_test_media_')
        self.override = override_settings(MEDIA_ROOT=self.temp_media)
        self.override.enable()

        self.unit1 = ProductionUnit.objects.create(name='Unit 01', unit_code='U01')
        self.unit2 = ProductionUnit.objects.create(name='Unit 02', unit_code='U02')
        self.buyer = Buyer.objects.create(name='Marshalls & TJ MAXX', code='TJX')

        self.admin = User.objects.create_user(
            username='bms_admin',
            password='password123',
            role=RoleChoices.ADMIN,
        )
        self.dispatcher1 = User.objects.create_user(
            username='bms_disp1',
            password='password123',
            role=RoleChoices.DISPATCHER,
            production_unit=self.unit1,
            first_name='Suresh',
        )
        self.dispatcher2 = User.objects.create_user(
            username='bms_disp2',
            password='password123',
            role=RoleChoices.DISPATCHER,
            production_unit=self.unit2,
        )

    def tearDown(self):
        self.override.disable()
        shutil.rmtree(self.temp_media, ignore_errors=True)

    def test_full_workflow_and_exact_brand_pptx_export(self):
        # 1. Dispatcher 1 creates sheet with dynamic buyer + 2 static POs
        self.client.force_authenticate(user=self.dispatcher1)
        create_resp = self.client.post('/api/buyer-master-sheets/', {
            'buyer': str(self.buyer.id),
            'sheet_date': '2026-12-23',
            'po_numbers': ['790654', '790669'],
        }, format='json')
        self.assertEqual(create_resp.status_code, status.HTTP_201_CREATED)
        sheet_id = create_resp.data['id']
        self.assertEqual(create_resp.data['buyer_name'], 'Marshalls & TJ MAXX')
        self.assertEqual(create_resp.data['po_numbers'], ['790654', '790669'])
        self.assertEqual(len(create_resp.data['pos']), 2)
        po1_id = create_resp.data['pos'][0]['id']
        po2_id = create_resp.data['pos'][1]['id']

        # 2. Dispatcher 2 cannot see Dispatcher 1's sheet
        self.client.force_authenticate(user=self.dispatcher2)
        list_u2 = self.client.get('/api/buyer-master-sheets/')
        self.assertEqual(list_u2.status_code, status.HTTP_200_OK)
        rows_u2 = list_u2.data['results'] if isinstance(list_u2.data, dict) else list_u2.data
        self.assertNotIn(sheet_id, [r['id'] for r in rows_u2])

        # 3. Upload PO1's 14 photos OUT OF ORDER (carton first, whole_item last)
        self.client.force_authenticate(user=self.dispatcher1)
        po1_batches = [
            ('carton_stickers', [(700, 700), (900, 650), (800, 600), (850, 680)]),
            ('green_seal', [(450, 900), (500, 900)]),
            ('tags_stickers', [(600, 820), (600, 820), (600, 820), (620, 820), (500, 860), (760, 800), (720, 800)]),
            ('whole_item', [(1200, 800)]),
        ]
        for cat, sizes in po1_batches:
            files = [
                SimpleUploadedFile(f'{cat}_{idx}.jpg', _make_jpeg_bytes(size=sz, color=(idx * 30 % 255, 100, 150)), content_type='image/jpeg')
                for idx, sz in enumerate(sizes)
            ]
            up_resp = self.client.post(f'/api/buyer-master-sheets/{sheet_id}/upload-photo/', {
                'po_id': po1_id,
                'category': cat,
                'images': files,
            }, format='multipart')
            self.assertEqual(up_resp.status_code, status.HTTP_200_OK)

        # Upload PO2's 3 photos
        for cat, sz in [('whole_item', (1200, 800)), ('green_seal', (450, 900)), ('carton_stickers', (900, 650))]:
            f = SimpleUploadedFile('p2.jpg', _make_jpeg_bytes(size=sz, color=(80, 160, 90)), content_type='image/jpeg')
            up_resp = self.client.post(f'/api/buyer-master-sheets/{sheet_id}/upload-photo/', {
                'po_id': po2_id,
                'category': cat,
                'image': f,
            }, format='multipart')
            self.assertEqual(up_resp.status_code, status.HTTP_200_OK)

        # Verify canonical sequence ordering returned by API (whole_item first, carton_stickers last)
        detail = self.client.get(f'/api/buyer-master-sheets/{sheet_id}/')
        po1_cats = [p['category'] for p in detail.data['pos'][0]['photos']]
        self.assertEqual(
            po1_cats,
            ['whole_item'] * 1 + ['tags_stickers'] * 7 + ['green_seal'] * 2 + ['carton_stickers'] * 4,
        )

        # Reorder and move category check
        second_tag_id = detail.data['pos'][0]['photos'][2]['id']
        mv_resp = self.client.post(f'/api/buyer-master-sheets/{sheet_id}/move-photo/', {
            'photo_id': second_tag_id,
            'direction': 'left',
        })
        self.assertEqual(mv_resp.status_code, status.HTTP_200_OK)
        self.assertEqual(mv_resp.data['sheet']['pos'][0]['photos'][1]['id'], second_tag_id)

        # Add, rename, and delete PO3
        add_po = self.client.post(f'/api/buyer-master-sheets/{sheet_id}/add-po/', {'po_number': '999999'})
        self.assertEqual(add_po.status_code, status.HTTP_201_CREATED)
        po3_id = add_po.data['po']['id']
        ren_po = self.client.patch(f'/api/buyer-master-sheets/{sheet_id}/update-po/', {'po_id': po3_id, 'po_number': '888888'})
        self.assertEqual(ren_po.status_code, status.HTTP_200_OK)
        self.assertIn('888888', ren_po.data['sheet']['po_numbers'])
        del_po = self.client.delete(f'/api/buyer-master-sheets/{sheet_id}/delete-po/?po_id={po3_id}')
        self.assertEqual(del_po.status_code, status.HTTP_200_OK)
        self.assertEqual(del_po.data['sheet']['po_numbers'], ['790654', '790669'])

        # 4. Submitting while PO2 is missing tags_stickers must be rejected with clear detail & structured list
        bad_sub = self.client.post(f'/api/buyer-master-sheets/{sheet_id}/submit/')
        self.assertEqual(bad_sub.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn('PO # 790669', bad_sub.data['detail'])
        self.assertIn('Tags & Stickers on Item', bad_sub.data['detail'])
        self.assertEqual(bad_sub.data['missing'][0]['po_number'], '790669')
        self.assertEqual(
            [c['key'] for c in bad_sub.data['missing'][0]['categories']],
            ['tags_stickers'],
        )

        # Upload the missing tags_stickers image on PO2 so all 4 sections are complete
        miss_file = SimpleUploadedFile('p2_tag.jpg', _make_jpeg_bytes(size=(600, 820), color=(200, 120, 60)), content_type='image/jpeg')
        miss_up = self.client.post(f'/api/buyer-master-sheets/{sheet_id}/upload-photo/', {
            'po_id': po2_id,
            'category': 'tags_stickers',
            'image': miss_file,
        }, format='multipart')
        self.assertEqual(miss_up.status_code, status.HTTP_200_OK)

        # Submit now succeeds and notifies admin
        sub_resp = self.client.post(f'/api/buyer-master-sheets/{sheet_id}/submit/')
        self.assertEqual(sub_resp.status_code, status.HTTP_200_OK)
        self.assertEqual(sub_resp.data['sheet']['status'], BuyerMasterSheetStatus.SUBMITTED)
        self.assertTrue(Notification.objects.filter(user=self.admin, title='Buyer Master Sheet Ready').exists())

        # Dispatcher cannot download office PPTX
        forb = self.client.get(f'/api/buyer-master-sheets/{sheet_id}/export-pptx/')
        self.assertEqual(forb.status_code, status.HTTP_403_FORBIDDEN)

        # 5. Office admin downloads exact Brand PPT (.pptx)
        self.client.force_authenticate(user=self.admin)
        exp = self.client.get(f'/api/buyer-master-sheets/{sheet_id}/export-pptx/')
        self.assertEqual(exp.status_code, status.HTTP_200_OK)
        self.assertIn('Brand_PPT_Marshalls_TJ_MAXX_PO_790654_790669.pptx', exp['Content-Disposition'])

        sheet = BuyerMasterSheet.objects.get(id=sheet_id)
        self.assertEqual(sheet.status, BuyerMasterSheetStatus.DOWNLOADED)
        self.assertEqual(sheet.download_count, 1)
        self.assertTrue(AuditLog.objects.filter(object_id=str(sheet.id), action='EXPORT').exists())

        prs = Presentation(io.BytesIO(exp.content))
        self.assertEqual(len(prs.slides), 3)  # Cover + PO1 + PO2

        # Slide 1 Cover exact content
        s1_texts = [sh.text_frame.text for sh in prs.slides[0].shapes if sh.has_text_frame]
        joined = '\n'.join(s1_texts)
        self.assertIn('Buyer – Marshalls & TJ MAXX', joined)
        self.assertIn('PO # 790654 & 790669', joined)
        self.assertIn('Brand PPT', joined)
        self.assertEqual(len([sh for sh in prs.slides[0].shapes if sh.shape_type == 13]), 0)  # no images on cover

        # Slide 2 (PO 1): pure collage — 14 images, 0 text shapes
        s2_pics = [sh for sh in prs.slides[1].shapes if sh.shape_type == 13]
        s2_texts = [sh for sh in prs.slides[1].shapes if sh.has_text_frame]
        self.assertEqual(len(s2_pics), 14)
        self.assertEqual(len(s2_texts), 0)
        # First image is landscape whole item (width > height)
        self.assertGreater(s2_pics[0].width, s2_pics[0].height)

        # Slide 3 (PO 2): pure collage — 4 images, 0 text shapes
        s3_pics = [sh for sh in prs.slides[2].shapes if sh.shape_type == 13]
        s3_texts = [sh for sh in prs.slides[2].shapes if sh.has_text_frame]
        self.assertEqual(len(s3_pics), 4)
        self.assertEqual(len(s3_texts), 0)

        # 6. Post-download QC revision workflow: even WITHOUT clicking reopen first,
        # deleting/uploading a photo on a downloaded sheet automatically flips status to draft
        # while preserving download_count!
        self.client.force_authenticate(user=self.dispatcher1)
        rev_file = SimpleUploadedFile('p2_seal_new.jpg', _make_jpeg_bytes(size=(450, 900), color=(30, 180, 60)), content_type='image/jpeg')
        rev_up = self.client.post(f'/api/buyer-master-sheets/{sheet_id}/upload-photo/', {
            'po_id': po2_id,
            'category': 'green_seal',
            'image': rev_file,
        }, format='multipart')
        self.assertEqual(rev_up.status_code, status.HTTP_200_OK)
        self.assertEqual(rev_up.data['sheet']['status'], BuyerMasterSheetStatus.DRAFT)
        self.assertEqual(rev_up.data['sheet']['download_count'], 1)

        rev_sub = self.client.post(f'/api/buyer-master-sheets/{sheet_id}/submit/', {
            'revision_note': 'Updated green seal photo per QC',
        }, format='json')
        self.assertEqual(rev_sub.status_code, status.HTTP_200_OK)
        self.assertEqual(rev_sub.data['sheet']['status'], BuyerMasterSheetStatus.REVISED)
        self.assertEqual(rev_sub.data['sheet']['revision_number'], 1)
        self.assertEqual(rev_sub.data['sheet']['revision_note'], 'Updated green seal photo per QC')
        self.assertIsNotNone(rev_sub.data['sheet']['revised_at'])
        self.assertTrue(
            Notification.objects.filter(
                user=self.admin,
                title='Buyer Master Sheet Revised (Rev #1)',
                message__icontains='Updated green seal photo per QC',
            ).exists()
        )
        self.assertTrue(AuditLog.objects.filter(object_id=str(sheet.id), action='UPDATE').exists())

        # Admin downloads revised PPTX -> filename gets _Rev1, status becomes downloaded, slide 3 has 5 images
        self.client.force_authenticate(user=self.admin)
        exp2 = self.client.get(f'/api/buyer-master-sheets/{sheet_id}/export-pptx/')
        self.assertEqual(exp2.status_code, status.HTTP_200_OK)
        self.assertIn('Brand_PPT_Marshalls_TJ_MAXX_PO_790654_790669_Rev1.pptx', exp2['Content-Disposition'])
        sheet.refresh_from_db()
        self.assertEqual(sheet.status, BuyerMasterSheetStatus.DOWNLOADED)
        self.assertEqual(sheet.download_count, 2)
        self.assertEqual(sheet.revision_number, 1)
        prs2 = Presentation(io.BytesIO(exp2.content))
        self.assertEqual(len([sh for sh in prs2.slides[2].shapes if sh.shape_type == 13]), 5)

        # 7. Deleting sheet cleans up image files from disk
        sample_path = BuyerMasterSheetPhoto.objects.filter(po__sheet=sheet).first().image.path
        self.assertTrue(os.path.exists(sample_path))
        del_resp = self.client.delete(f'/api/buyer-master-sheets/{sheet_id}/')
        self.assertEqual(del_resp.status_code, status.HTTP_204_NO_CONTENT)
        self.assertFalse(os.path.exists(sample_path))

    def test_rejects_solid_black_image_and_flattens_alpha_to_white(self):
        self.client.force_authenticate(user=self.dispatcher1)
        create_resp = self.client.post('/api/buyer-master-sheets/', {
            'buyer': str(self.buyer.id),
            'sheet_date': '2026-12-25',
            'po_numbers': ['123456'],
        }, format='json')
        sheet_id = create_resp.data['id']
        po_id = create_resp.data['pos'][0]['id']

        # Solid black JPEG (simulating broken mobile browser canvas upload) must be rejected
        black_file = SimpleUploadedFile('black.jpg', _make_jpeg_bytes(color=(0, 0, 0), size=(600, 600)), content_type='image/jpeg')
        bad_resp = self.client.post(f'/api/buyer-master-sheets/{sheet_id}/upload-photo/', {
            'po_id': po_id,
            'category': 'whole_item',
            'image': black_file,
        }, format='multipart')
        self.assertEqual(bad_resp.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn('black/blank', bad_resp.data['detail'].lower())
        self.assertEqual(BuyerMasterSheetPhoto.objects.filter(po_id=po_id).count(), 0)

        # Transparent RGBA PNG must flatten onto white (NOT black)
        rgba = PILImage.new('RGBA', (400, 400), (0, 0, 0, 0))
        rgba.paste((220, 40, 40, 255), (150, 150, 250, 250))
        png_buf = io.BytesIO()
        rgba.save(png_buf, format='PNG')
        png_buf.seek(0)
        png_file = SimpleUploadedFile('alpha.png', png_buf.getvalue(), content_type='image/png')
        ok_resp = self.client.post(f'/api/buyer-master-sheets/{sheet_id}/upload-photo/', {
            'po_id': po_id,
            'category': 'whole_item',
            'image': png_file,
        }, format='multipart')
        self.assertEqual(ok_resp.status_code, status.HTTP_200_OK)
        saved_path = BuyerMasterSheetPhoto.objects.get(po_id=po_id).image.path
        saved_im = PILImage.open(saved_path).convert('RGB')
        corner_r, corner_g, corner_b = saved_im.getpixel((5, 5))
        self.assertGreater(corner_r, 240)
        self.assertGreater(corner_g, 240)
        self.assertGreater(corner_b, 240)

    def test_multi_item_per_po_workflow_and_slide_order(self):
        # 1. Create sheet with 2 POs (each auto-creates default 'Item 1')
        self.client.force_authenticate(user=self.dispatcher1)
        create_resp = self.client.post('/api/buyer-master-sheets/', {
            'buyer': str(self.buyer.id),
            'sheet_date': '2026-12-25',
            'po_numbers': ['790654', '790669'],
        }, format='json')
        self.assertEqual(create_resp.status_code, status.HTTP_201_CREATED)
        sheet_id = create_resp.data['id']
        po1 = create_resp.data['pos'][0]
        po2 = create_resp.data['pos'][1]
        self.assertEqual(len(po1['items']), 1)
        self.assertEqual(po1['items'][0]['item_name'], 'Item 1')
        self.assertEqual(len(po2['items']), 1)
        self.assertEqual(po2['items'][0]['item_name'], 'Item 1')

        po1_item1_id = po1['items'][0]['id']
        po2_item1_id = po2['items'][0]['id']

        # 2. Cannot delete the last remaining item in a PO
        del_last = self.client.delete(
            f'/api/buyer-master-sheets/{sheet_id}/delete-item/?item_id={po1_item1_id}'
        )
        self.assertEqual(del_last.status_code, status.HTTP_400_BAD_REQUEST)

        # 3. Add Item 2 to both POs, rename PO1 Item 2, add & delete extra Item 3 on PO2
        add_p1_i2 = self.client.post(f'/api/buyer-master-sheets/{sheet_id}/add-item/', {
            'po_id': po1['id'],
            'item_name': 'Item 2',
        }, format='json')
        self.assertEqual(add_p1_i2.status_code, status.HTTP_201_CREATED)
        po1_item2_id = add_p1_i2.data['item']['id']

        ren_p1_i2 = self.client.patch(f'/api/buyer-master-sheets/{sheet_id}/update-item/', {
            'item_id': po1_item2_id,
            'item_name': 'Side Table',
        }, format='json')
        self.assertEqual(ren_p1_i2.status_code, status.HTTP_200_OK)
        self.assertEqual(ren_p1_i2.data['sheet']['pos'][0]['items'][1]['item_name'], 'Side Table')

        add_p2_i2 = self.client.post(f'/api/buyer-master-sheets/{sheet_id}/add-item/', {
            'po_id': po2['id'],
        }, format='json')
        self.assertEqual(add_p2_i2.status_code, status.HTTP_201_CREATED)
        self.assertEqual(add_p2_i2.data['item']['item_name'], 'Item 2')
        po2_item2_id = add_p2_i2.data['item']['id']

        add_p2_i3 = self.client.post(f'/api/buyer-master-sheets/{sheet_id}/add-item/', {
            'po_id': po2['id'],
            'item_name': 'Temp Item',
        }, format='json')
        self.assertEqual(add_p2_i3.status_code, status.HTTP_201_CREATED)
        po2_item3_id = add_p2_i3.data['item']['id']

        del_p2_i3 = self.client.delete(
            f'/api/buyer-master-sheets/{sheet_id}/delete-item/?item_id={po2_item3_id}'
        )
        self.assertEqual(del_p2_i3.status_code, status.HTTP_200_OK)
        self.assertEqual(len(del_p2_i3.data['sheet']['pos'][1]['items']), 2)

        # Helper to upload photos for a specific item_id & category
        def upload_batch(item_id, category, count, color_base):
            files = [
                SimpleUploadedFile(
                    f'{category}_{i}.jpg',
                    _make_jpeg_bytes(size=(600 + i * 20, 800), color=((color_base + i * 25) % 255, 110, 140)),
                    content_type='image/jpeg',
                )
                for i in range(count)
            ]
            resp = self.client.post(f'/api/buyer-master-sheets/{sheet_id}/upload-photo/', {
                'item_id': item_id,
                'category': category,
                'images': files,
            }, format='multipart')
            self.assertEqual(resp.status_code, status.HTTP_200_OK)
            return resp.data['photos']

        # Slide counts: PO1-Item1=4, PO1-Side Table=5, PO2-Item1=6, PO2-Item2=3 (missing carton_stickers)
        upload_batch(po1_item1_id, 'whole_item', 1, 10)
        upload_batch(po1_item1_id, 'tags_stickers', 1, 20)
        upload_batch(po1_item1_id, 'green_seal', 1, 30)
        upload_batch(po1_item1_id, 'carton_stickers', 1, 40)

        upload_batch(po1_item2_id, 'whole_item', 1, 50)
        p1_i2_tags = upload_batch(po1_item2_id, 'tags_stickers', 2, 60)
        upload_batch(po1_item2_id, 'green_seal', 1, 70)
        upload_batch(po1_item2_id, 'carton_stickers', 1, 80)

        upload_batch(po2_item1_id, 'whole_item', 1, 90)
        upload_batch(po2_item1_id, 'tags_stickers', 2, 100)
        upload_batch(po2_item1_id, 'green_seal', 2, 110)
        upload_batch(po2_item1_id, 'carton_stickers', 1, 120)

        upload_batch(po2_item2_id, 'whole_item', 1, 130)
        upload_batch(po2_item2_id, 'tags_stickers', 1, 140)
        upload_batch(po2_item2_id, 'green_seal', 1, 150)

        # 4. Verify move-photo scopes strictly within the item
        first_tag_id = p1_i2_tags[0]['id']
        second_tag_id = p1_i2_tags[1]['id']
        mv_resp = self.client.post(f'/api/buyer-master-sheets/{sheet_id}/move-photo/', {
            'photo_id': second_tag_id,
            'direction': 'left',
        })
        self.assertEqual(mv_resp.status_code, status.HTTP_200_OK)
        p1_i2_photos = mv_resp.data['sheet']['pos'][0]['items'][1]['photos']
        p1_i2_tag_ids = [p['id'] for p in p1_i2_photos if p['category'] == 'tags_stickers']
        self.assertEqual(p1_i2_tag_ids, [second_tag_id, first_tag_id])
        # PO1 Item 1 still has its single tag intact
        p1_i1_tag_ids = [
            p['id'] for p in mv_resp.data['sheet']['pos'][0]['items'][0]['photos']
            if p['category'] == 'tags_stickers'
        ]
        self.assertEqual(len(p1_i1_tag_ids), 1)

        # 5. Submitting while PO2 Item 2 lacks carton_stickers returns 400 naming PO + Item + category
        bad_sub = self.client.post(f'/api/buyer-master-sheets/{sheet_id}/submit/')
        self.assertEqual(bad_sub.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn('PO # 790669 (Item 2)', bad_sub.data['detail'])
        self.assertIn('Carton & Its Stickers', bad_sub.data['detail'])
        self.assertEqual(len(bad_sub.data['missing']), 1)
        self.assertEqual(bad_sub.data['missing'][0]['po_number'], '790669')
        self.assertEqual(bad_sub.data['missing'][0]['item_id'], po2_item2_id)
        self.assertEqual(bad_sub.data['missing'][0]['item_name'], 'Item 2')
        self.assertEqual([c['key'] for c in bad_sub.data['missing'][0]['categories']], ['carton_stickers'])

        # 6. Upload 4 carton_stickers photos to PO2 Item 2 -> total 7 photos on Slide 5, 22 overall
        upload_batch(po2_item2_id, 'carton_stickers', 4, 160)

        list_resp = self.client.get('/api/buyer-master-sheets/')
        self.assertEqual(list_resp.status_code, status.HTTP_200_OK)
        rows = list_resp.data['results'] if isinstance(list_resp.data, dict) else list_resp.data
        row = next(r for r in rows if r['id'] == sheet_id)
        self.assertEqual(row['item_count'], 4)
        self.assertEqual(row['photo_count'], 22)

        sub_resp = self.client.post(f'/api/buyer-master-sheets/{sheet_id}/submit/')
        self.assertEqual(sub_resp.status_code, status.HTTP_200_OK)
        self.assertEqual(sub_resp.data['sheet']['status'], BuyerMasterSheetStatus.SUBMITTED)

        # 7. Admin exports PPTX -> 5 slides in exact order:
        # Slide 1 = Cover, Slide 2 = PO1-Item1 (4), Slide 3 = PO1-Side Table (5),
        # Slide 4 = PO2-Item1 (6), Slide 5 = PO2-Item2 (7)
        self.client.force_authenticate(user=self.admin)
        exp = self.client.get(f'/api/buyer-master-sheets/{sheet_id}/export-pptx/')
        self.assertEqual(exp.status_code, status.HTTP_200_OK)

        prs = Presentation(io.BytesIO(exp.content))
        self.assertEqual(len(prs.slides), 5)

        s1_texts = '\n'.join(sh.text_frame.text for sh in prs.slides[0].shapes if sh.has_text_frame)
        self.assertIn('Buyer – Marshalls & TJ MAXX', s1_texts)
        self.assertIn('PO # 790654 & 790669', s1_texts)
        self.assertIn('Brand PPT', s1_texts)
        self.assertEqual(len([sh for sh in prs.slides[0].shapes if sh.shape_type == 13]), 0)

        for slide_idx, expected_count in [(1, 4), (2, 5), (3, 6), (4, 7)]:
            pics = [sh for sh in prs.slides[slide_idx].shapes if sh.shape_type == 13]
            texts = [sh for sh in prs.slides[slide_idx].shapes if sh.has_text_frame]
            self.assertEqual(len(pics), expected_count, f'Slide {slide_idx + 1} picture count mismatch')
            self.assertEqual(len(texts), 0, f'Slide {slide_idx + 1} must have zero text frames')

        audit = AuditLog.objects.filter(object_id=str(sheet_id), action='EXPORT').first()
        self.assertIsNotNone(audit)
        self.assertEqual(audit.file_info.get('item_count'), 4)
        self.assertEqual(audit.file_info.get('slide_count'), 5)

        # 8. Delete sheet cleans up disk files
        sample_path = BuyerMasterSheetPhoto.objects.filter(po__sheet_id=sheet_id).first().image.path
        self.assertTrue(os.path.exists(sample_path))
        del_resp = self.client.delete(f'/api/buyer-master-sheets/{sheet_id}/')
        self.assertEqual(del_resp.status_code, status.HTTP_204_NO_CONTENT)
        self.assertFalse(os.path.exists(sample_path))
