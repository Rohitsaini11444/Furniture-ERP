"""
Canonical Buyer Master Sheet (Brand PPT) photo categories and ordering.
Follows the exact sequence requested for each PO slide:
1. Whole Item Image
2. Tags & Stickers on Item
3. Green Seal Images
4. Carton & Its Stickers
"""

BUYER_MASTER_SHEET_CATEGORIES = [
    {
        'key': 'whole_item',
        'order': 1,
        'short_title': '1. Whole Item',
        'title': 'Whole Item Image',
        'instruction': 'Take a clear photo of the full product / item first.',
        'required': True,
    },
    {
        'key': 'tags_stickers',
        'order': 2,
        'short_title': '2. Tags & Stickers',
        'title': 'Tags & Stickers on Item',
        'instruction': 'Capture hang tags (front & back), warning tags, care/law labels, fabric stickers, pouches, and felt pads.',
        'required': True,
    },
    {
        'key': 'green_seal',
        'order': 3,
        'short_title': '3. Green Seal',
        'title': 'Green Seal Images',
        'instruction': 'Capture clear front and back photos of the green seal tag.',
        'required': True,
    },
    {
        'key': 'carton_stickers',
        'order': 4,
        'short_title': '4. Carton & Stickers',
        'title': 'Carton & Its Stickers',
        'instruction': 'Capture polybag sticker, master carton, price/barcode sticker, and carton shipping mark label.',
        'required': True,
    },
]

BUYER_MASTER_SHEET_CATEGORY_MAP = {
    cat['key']: cat for cat in BUYER_MASTER_SHEET_CATEGORIES
}

BUYER_MASTER_SHEET_CATEGORY_ORDER = {
    cat['key']: cat['order'] for cat in BUYER_MASTER_SHEET_CATEGORIES
}

BUYER_MASTER_SHEET_CATEGORY_KEYS = [
    cat['key'] for cat in BUYER_MASTER_SHEET_CATEGORIES
]
