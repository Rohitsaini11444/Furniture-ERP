# Generated manually to unify StoreItem.unit and StoreItem.tally_unit

from django.db import migrations, models


def unify_store_units(apps, schema_editor):
    StoreItem = apps.get_model('erp', 'StoreItem')
    StoreMaterialIn = apps.get_model('erp', 'StoreMaterialIn')
    StoreDailyIssue = apps.get_model('erp', 'StoreDailyIssue')
    StoreMaterialReturn = apps.get_model('erp', 'StoreMaterialReturn')
    StorePurchaseOrderItem = apps.get_model('erp', 'StorePurchaseOrderItem')
    StoreRequisition = apps.get_model('erp', 'StoreRequisition')

    legacy_to_tally = {
        'pcs': 'No.',
        'pc': 'No.',
        'piece': 'No.',
        'pieces': 'No.',
        'meter': 'Mtr',
        'meters': 'Mtr',
        'mtr': 'Mtr',
    }
    legacy_erp_only = {'pcs', 'pc', 'piece', 'pieces', 'meter', 'meters'}

    item_unit_by_id = {}
    for item in StoreItem.objects.all().iterator():
        raw_unit = (item.unit or '').strip()
        raw_tally = (item.tally_unit or '').strip()
        if raw_tally and raw_tally.lower() not in legacy_erp_only:
            target_unit = raw_tally
        else:
            target_unit = legacy_to_tally.get(raw_unit.lower(), raw_unit) or 'No.'

        new_unit = target_unit[:30]
        new_tally = target_unit
        item_unit_by_id[item.id] = new_unit

        update_fields = []
        if item.unit != new_unit:
            item.unit = new_unit
            update_fields.append('unit')
        if item.tally_unit != new_tally:
            item.tally_unit = new_tally
            update_fields.append('tally_unit')
        if update_fields:
            item.save(update_fields=update_fields)

    for Model in (
        StoreMaterialIn,
        StoreDailyIssue,
        StoreMaterialReturn,
        StorePurchaseOrderItem,
        StoreRequisition,
    ):
        for row in Model.objects.all().iterator():
            raw_row_unit = (row.unit or '').strip()
            if raw_row_unit.lower() in legacy_erp_only:
                mapped = item_unit_by_id.get(row.item_id) or legacy_to_tally.get(raw_row_unit.lower(), 'No.')
                if mapped and row.unit != mapped:
                    row.unit = mapped
                    row.save(update_fields=['unit'])


class Migration(migrations.Migration):

    dependencies = [
        ('erp', '0050_tally_material_in_mapping'),
    ]

    operations = [
        migrations.AlterField(
            model_name='storedailyissue',
            name='unit',
            field=models.CharField(default='No.', max_length=30, verbose_name='Unit'),
        ),
        migrations.AlterField(
            model_name='storeitem',
            name='unit',
            field=models.CharField(default='No.', max_length=30, verbose_name='Unit'),
        ),
        migrations.AlterField(
            model_name='storematerialin',
            name='unit',
            field=models.CharField(default='No.', max_length=30, verbose_name='Unit'),
        ),
        migrations.AlterField(
            model_name='storematerialreturn',
            name='unit',
            field=models.CharField(default='No.', max_length=30, verbose_name='Unit'),
        ),
        migrations.AlterField(
            model_name='storepurchaseorderitem',
            name='unit',
            field=models.CharField(default='No.', max_length=30),
        ),
        migrations.AlterField(
            model_name='storerequisition',
            name='unit',
            field=models.CharField(default='No.', max_length=30, verbose_name='Unit'),
        ),
        migrations.RunPython(unify_store_units, reverse_code=migrations.RunPython.noop),
    ]
