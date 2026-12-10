import re
from django.db import migrations


FINISH_CATEGORY_FIELDS = {
    'wood': 'wood_finish',
    'metal': 'metal_finish',
    'marble': 'marble_finish',
    'fabric': 'fabric_type',
    'plastic': 'plastic_type',
}


def _split_tokens(val):
    if not val or not str(val).strip():
        return []
    return [t.strip() for t in re.split(r'\s*/\s*', str(val)) if t and t.strip()]


def sync_stale_sample_finishes(apps, schema_editor):
    Finish = apps.get_model('erp', 'Finish')
    Sample = apps.get_model('erp', 'Sample')
    BuyerMaster = apps.get_model('erp', 'BuyerMaster')

    active_names = {
        name.strip().lower()
        for name in Finish.objects.values_list('name', flat=True)
        if name and name.strip()
    }
    if not active_names:
        return

    all_fields = list(FINISH_CATEGORY_FIELDS.values())
    samples_to_update = []
    stale_by_sample = {}

    for sample in Sample.objects.select_related('finish').filter(finish__isnull=False):
        fin = sample.finish
        fin_name = (fin.name or '').strip() if fin else ''
        if not fin_name:
            continue

        cat_field = FINISH_CATEGORY_FIELDS.get((fin.category or 'wood').strip().lower(), 'wood_finish')
        tokens = _split_tokens(getattr(sample, cat_field))
        changed = False

        if tokens:
            stale_tokens = [t for t in tokens if t.lower() not in active_names]
            if len(stale_tokens) == 1 and fin_name.lower() not in [t.lower() for t in tokens]:
                stale_tok = stale_tokens[0]
                new_tokens = [fin_name if t == stale_tok else t for t in tokens]
                setattr(sample, cat_field, " / ".join(new_tokens))
                stale_by_sample[sample.id] = (stale_tok, fin_name)
                changed = True
        elif not any(_split_tokens(getattr(sample, f)) for f in all_fields) and sample.finish_color:
            fc_tokens = _split_tokens(sample.finish_color)
            stale_fc = [t for t in fc_tokens if t.lower() not in active_names]
            if len(stale_fc) == 1 and fin_name.lower() not in [t.lower() for t in fc_tokens]:
                stale_tok = stale_fc[0]
                setattr(sample, cat_field, fin_name)
                stale_by_sample[sample.id] = (stale_tok, fin_name)
                changed = True

        if changed:
            active_parts = [p.strip() for p in (getattr(sample, f) for f in all_fields) if p and p.strip()]
            sample.finish_color = " / ".join(active_parts) if active_parts else fin_name
            samples_to_update.append(sample)

    if samples_to_update:
        Sample.objects.bulk_update(samples_to_update, all_fields + ['finish_color'])

    if stale_by_sample:
        bms_to_update = []
        for bm in BuyerMaster.objects.filter(sample_id__in=stale_by_sample.keys()):
            stale_tok, fin_name = stale_by_sample[bm.sample_id]
            bm_changed = False
            for field_name in all_fields:
                tokens = _split_tokens(getattr(bm, field_name))
                if tokens and any(t.lower() == stale_tok.lower() for t in tokens):
                    new_tokens = [fin_name if t.lower() == stale_tok.lower() else t for t in tokens]
                    setattr(bm, field_name, " / ".join(new_tokens))
                    bm_changed = True
            if bm_changed:
                active_parts = [p.strip() for p in (getattr(bm, f) for f in all_fields) if p and p.strip()]
                if active_parts:
                    bm.finish_color = " / ".join(active_parts)
                bms_to_update.append(bm)
        if bms_to_update:
            BuyerMaster.objects.bulk_update(bms_to_update, all_fields + ['finish_color'])


class Migration(migrations.Migration):

    dependencies = [
        ('erp', '0048_alter_buyermaster_units'),
    ]

    operations = [
        migrations.RunPython(sync_stale_sample_finishes, reverse_code=migrations.RunPython.noop),
    ]
