import ExcelJS from 'exceljs';
import mongoose from 'mongoose';
import { FoodItem } from '../../admin/models/food.model.js';
import { FoodCategory } from '../../admin/models/category.model.js';
import { FoodRestaurant } from '../models/restaurant.model.js';
import { ValidationError } from '../../../../core/auth/errors.js';
import { categoryAllowsFoodType, categoryNameKey, findCategoriesByName, normalizeFoodTypeForCategory, readSheetFoodType } from '../../shared/categoryWorkflow.js';
import { isHostedUploadUrl, saveImageFromUrl } from '../../../../services/storage.service.js';

const PREP_TIME_OPTIONS = [
    '5-10 mins', '10-15 mins', '15-20 mins', '20-25 mins', 
    '25-30 mins', '30-40 mins', '40-50 mins', '50+ mins'
];

const TEMPLATE_SAMPLE_ROW_SIGNATURE = Object.freeze({
    category: 'starters',
    name: 'paneer tikka',
    description: 'spicy marinated paneer grilled to perfection',
    price: 250,
    foodType: 'veg',
    prepTime: '20-25 mins',
    imageUrl: 'https://example.com/paneer.jpg',
    variants: [
        { name: 'half', price: 150 },
        { name: 'full', price: 280 }
    ]
});

const isLegacyTemplateSampleRow = (data = {}) => {
    const normalizedVariants = Array.isArray(data.variants)
        ? data.variants.map((v) => ({
            name: String(v?.name || '').trim().toLowerCase(),
            price: Number(v?.price || 0)
        }))
        : [];

    if (normalizedVariants.length !== TEMPLATE_SAMPLE_ROW_SIGNATURE.variants.length) return false;

    const variantsMatch = TEMPLATE_SAMPLE_ROW_SIGNATURE.variants.every((sampleVariant, idx) => {
        const rowVariant = normalizedVariants[idx];
        return (
            rowVariant &&
            rowVariant.name === sampleVariant.name &&
            rowVariant.price === sampleVariant.price
        );
    });

    if (!variantsMatch) return false;

    return (
        String(data.category || '').trim().toLowerCase() === TEMPLATE_SAMPLE_ROW_SIGNATURE.category &&
        String(data.name || '').trim().toLowerCase() === TEMPLATE_SAMPLE_ROW_SIGNATURE.name &&
        String(data.description || '').trim().toLowerCase() === TEMPLATE_SAMPLE_ROW_SIGNATURE.description &&
        Number(data.price || 0) === TEMPLATE_SAMPLE_ROW_SIGNATURE.price &&
        String(data.foodType || '').trim().toLowerCase() === TEMPLATE_SAMPLE_ROW_SIGNATURE.foodType &&
        String(data.prepTime || '').trim().toLowerCase() === TEMPLATE_SAMPLE_ROW_SIGNATURE.prepTime &&
        String(data.imageUrl || '').trim().toLowerCase() === TEMPLATE_SAMPLE_ROW_SIGNATURE.imageUrl
    );
};

/**
 * Generates an Excel template for bulk menu upload.
 */
const EXTRA_COLUMNS = [
    ['MRP', 'mrp'], ['Stock quantity', 'stockQty'], ['SKU', 'sku'],
    ['Barcode', 'barcode'], ['Brand', 'brand'], ['Unit', 'unit'],
];

export async function generateBulkMenuTemplate({ sample = true } = {}) {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Menu Template');

    // Define Columns
    sheet.columns = [
        { header: 'Category*', key: 'category', width: 20 },
        { header: 'Item Name*', key: 'name', width: 30 },
        { header: 'Description', key: 'description', width: 40 },
        { header: 'Base Price*', key: 'price', width: 15 },
        { header: 'Food Type (Veg/Non-Veg)*', key: 'foodType', width: 25 },
        { header: 'Recommended (Yes/No)', key: 'isRecommended', width: 25 },
        { header: 'Preparation Time*', key: 'prepTime', width: 25 },
        { header: 'Image URL', key: 'imageUrl', width: 40 },
        { header: 'Variant 1 Name', key: 'v1Name', width: 20 },
        { header: 'Variant 1 Price', key: 'v1Price', width: 15 },
        { header: 'Variant 2 Name', key: 'v2Name', width: 20 },
        { header: 'Variant 2 Price', key: 'v2Price', width: 15 },
        { header: 'Variant 3 Name', key: 'v3Name', width: 20 },
        { header: 'Variant 3 Price', key: 'v3Price', width: 15 },
        ...EXTRA_COLUMNS.map(([header, key]) => ({ header, key, width: 20 })),
    ];

    // Style headers
    sheet.getRow(1).font = { bold: true };
    sheet.getRow(1).fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FFE0E0E0' }
    };

    // Add Data Validations for 500 rows
    for (let i = 2; i <= 501; i++) {
        // Food Type Dropdown
        sheet.getCell(`E${i}`).dataValidation = {
            type: 'list',
            allowBlank: false,
            formulae: ['"Veg,Non-Veg"']
        };

        // Recommended Dropdown
        sheet.getCell(`F${i}`).dataValidation = {
            type: 'list',
            allowBlank: true,
            formulae: ['"Yes,No"']
        };

        // Preparation Time Dropdown
        sheet.getCell(`G${i}`).dataValidation = {
            type: 'list',
            allowBlank: false,
            formulae: [`"${PREP_TIME_OPTIONS.join(',')}"`]
        };

        // Numeric Validation for Prices
        const priceCells = [`D${i}`, `J${i}`, `L${i}`, `N${i}`];
        priceCells.forEach(cell => {
            sheet.getCell(cell).dataValidation = {
                type: 'decimal',
                operator: 'greaterThanOrEqual',
                showErrorMessage: true,
                allowBlank: true,
                formulae: [0],
                errorTitle: 'Invalid Price',
                error: 'Price must be a number greater than or equal to 0'
            };
        });
    }

    if (sample) {
        const example = workbook.addWorksheet('Sample (do not upload)');
        example.columns = sheet.columns.map(({ header, key, width }) => ({ header, key, width }));
        example.getRow(1).font = { bold: true };
        example.addRow({ category: 'Grocery', name: 'Sample Toor Dal', price: 85, mrp: 95,
            foodType: 'Veg', prepTime: '5-10 mins', stockQty: 20, sku: 'SAMPLE-500' });
    }
    return workbook;
}

/**
 * Processes the uploaded bulk menu Excel file.
 */
export async function processBulkMenuUpload(restaurantId, fileBuffer, options = {}) {
    const approvalStatus = options.approvalStatus === 'approved' ? 'approved' : 'pending';
    const workbook = new ExcelJS.Workbook();
    try {
        await workbook.xlsx.load(fileBuffer);
    } catch {
        // An .xls, .ods or damaged file: say what to do rather than a 500.
        throw new ValidationError(describeUnreadableWorkbook(fileBuffer));
    }
    // By position, not getWorksheet(1): that argument is a worksheet *id*, and a
    // workbook whose first sheet carries a different id -- ordinary after sheets
    // have been deleted and the file re-saved -- came back undefined.
    const sheet = workbook.worksheets.find((worksheet) => worksheet.name !== 'Sample (do not upload)');
    if (!sheet) throw new ValidationError(describeUnreadableWorkbook(fileBuffer));

    const normalizeHeader = (value) =>
        String(value || '')
            .trim()
            .replace(/\s+/g, ' ')
            .toLowerCase();

    const columns = new Map();
    sheet.getRow(1).eachCell((cell, index) => columns.set(normalizeHeader(cell.text), index));
    const missing = ['Category*', 'Item Name*', 'Base Price*'].filter((h) => !columns.has(normalizeHeader(h)));
    if (missing.length) throw new ValidationError('Missing Excel columns: ' + missing.join(', '));
    const cellAt = (row, header) => {
        const index = columns.get(normalizeHeader(header));
        return index ? row.getCell(index) : null;
    };
    const variantNumbers = [...columns.keys()].map((h) => /^variant (\d+) name$/.exec(h)?.[1])
        .filter(Boolean).sort((a, b) => Number(a) - Number(b));

    const restaurant = await FoodRestaurant.findById(restaurantId).lean();
    if (!restaurant) throw new ValidationError('Restaurant not found');

    const items = [];
    const parsingErrors = [];

    const getNumericValue = (cell) => {
        if (!cell || cell.value === null || cell.value === undefined) return 0;
        if (typeof cell.value === 'object' && cell.value.result !== undefined) {
            return parseFloat(cell.value.result) || 0;
        }
        return parseFloat(cell.value) || 0;
    };

    const getTextValue = (cell) => {
        if (!cell || cell.value === null || cell.value === undefined) return '';
        
        // Handle Hyperlinks (often how URLs are stored in Excel)
        if (typeof cell.value === 'object') {
            if (cell.value.hyperlink) return String(cell.value.hyperlink).trim();
            if (cell.value.text) return String(cell.value.text).trim();
        }
        
        // Handle Rich Text
        if (cell.value.richText) {
            return cell.value.richText.map(rt => rt.text).join('').trim();
        }
        
        // Handle Formula Result
        if (typeof cell.value === 'object' && cell.value.result !== undefined) {
            return String(cell.value.result).trim();
        }
        
        // Handle Shared Strings / Plain Values
        return String(cell.value).trim();
    };

    sheet.eachRow((row, rowNumber) => {
        if (rowNumber === 1) return; // Skip Header

        try {
            const data = {
                category: getTextValue(cellAt(row, 'Category*')),
                name: getTextValue(cellAt(row, 'Item Name*')),
                description: getTextValue(cellAt(row, 'Description')),
                price: getNumericValue(cellAt(row, 'Base Price*')),
                foodType: getTextValue(cellAt(row, 'Food Type (Veg/Non-Veg)*')),
                isRecommended: getTextValue(cellAt(row, 'Recommended (Yes/No)')).toLowerCase() === 'yes',
                prepTime: getTextValue(cellAt(row, 'Preparation Time*')),
                imageUrl: getTextValue(cellAt(row, 'Image URL')),
                variants: []
            };

            // Mandatory Field Check
            if (!data.category || !data.name) {
                // Only report as error if row is not completely empty
                const hasAnyData = row.values.some(v => v !== null && v !== undefined && v !== '');
                if (hasAnyData) {
                    parsingErrors.push({
                        row: rowNumber,
                        item: data.name || 'Unknown Entry',
                        error: 'Category and Item Name are mandatory'
                    });
                }
                return;
            }


            // Food Type, read forgivingly (readSheetFoodType). A pure-veg
            // seller's items are veg by definition, so a blank cell there
            // means Veg and only an explicit non-veg value is refused; elsewhere
            // a blank keeps the old default of Non-Veg.
            const sheetFoodType = readSheetFoodType(data.foodType);
            if (sheetFoodType === null) {
                parsingErrors.push({ row: rowNumber, error: `Food Type "${data.foodType}" is not recognised. Use Veg or Non-Veg.` });
                return;
            }
            if (restaurant.pureVegRestaurant === true) {
                if (sheetFoodType === 'Non-Veg') {
                    parsingErrors.push({ row: rowNumber, error: 'This is a pure veg store, so it cannot add Non-Veg items' });
                    return;
                }
                data.foodType = 'Veg';
            } else {
                data.foodType = sheetFoodType || 'Non-Veg';
            }

            for (const [header, key] of EXTRA_COLUMNS) {
                const value = getTextValue(cellAt(row, header));
                if (!value) continue;
                if (key === 'mrp' || key === 'stockQty') {
                    if (!Number.isFinite(Number(value)) || Number(value) < 0) {
                        throw new Error(header + ' must be zero or greater');
                    }
                    data[key] = Number(value);
                } else {
                    data[key] = value;
                }
            }
            for (const number of variantNumbers) {
                const name = getTextValue(cellAt(row, 'Variant ' + number + ' Name'));
                const price = getTextValue(cellAt(row, 'Variant ' + number + ' Price'));
                if (!name && !price) continue;
                if (!name || !price || !Number.isFinite(Number(price)) || Number(price) < 0) {
                    throw new Error('Variant ' + number + ' needs a name and valid price');
                }
                data.variants.push({ name, price: Number(price) });
            }

            // Backward compatibility guard:
            // Old templates had a pre-filled sample row (Paneer Tikka). Skip it automatically.
            if (isLegacyTemplateSampleRow(data)) {
                return;
            }

            items.push({ data, rowNumber });
        } catch (err) {
            parsingErrors.push({
                row: rowNumber,
                item: getTextValue(cellAt(row, 'Item Name*')) || 'Unknown Entry',
                error: `Parsing error: ${err.message}`
            });
        }
    });

    if (items.length === 0 && parsingErrors.length === 0) {
        throw new ValidationError('No valid items found in the Excel sheet');
    }

    const totalProcessedRows = items.length + parsingErrors.length;
    const results = {
        success: 0,
        failed: parsingErrors.length,
        details: [...parsingErrors]
    };

    // --- OPTIMIZATION: Resolve All Categories First ---
    const categoryCache = new Map();
    const uniqueCategoryNames = [...new Set(items.map(it => it.data.category))];
    
    // Matched loosely (case, spacing, "&"/"and") against the restaurant's own
    // and the global categories it can see; a new one only when none matches.
    const existingCategories = await findCategoriesByName(FoodCategory, uniqueCategoryNames, {
        restaurantId: restaurant._id,
        zoneId: restaurant.zoneId,
    });
    for (const catName of uniqueCategoryNames) {
        const normalized = catName.trim();
        const key = categoryNameKey(normalized);
        let cat = existingCategories.get(key);

        if (!cat) {
            cat = await FoodCategory.create({
                name: normalized,
                restaurantId: restaurant._id,
                createdByRestaurantId: restaurant._id,
                approvalStatus: 'approved',
                zoneId: restaurant.zoneId,
                isActive: true
            });
            existingCategories.set(key, cat);
        }
        categoryCache.set(key, cat);
    }

    // --- OPTIMIZATION: Batch process items with concurrency ---
    const CONCURRENCY = 10;
    const itemChunks = [];
    for (let i = 0; i < items.length; i += CONCURRENCY) {
        itemChunks.push(items.slice(i, i + CONCURRENCY));
    }

    const existingItems = await FoodItem.find({
        restaurantId: restaurant._id,
        name: { $in: items.map(({ data }) => data.name) },
    }).select('name variants variantsEnabled').lean();
    const existingByName = new Map(existingItems.map((item) => [item.name, item]));
    const bulkOps = [];
    const bulkRows = [];

    for (const chunk of itemChunks) {
        const chunkPromises = chunk.map(async (item) => {
            try {
                const { data, rowNumber } = item;

                // 1. Get Pre-Resolved Category
                const category = categoryCache.get(categoryNameKey(data.category));
                if (!category) throw new Error(`Category ${data.category} could not be resolved`);

                // 2. Handle Image Parallel Upload
                let finalImageUrl = '';
                if (data.imageUrl) {
                    const trimmedUrl = data.imageUrl.trim();
                    // Keep already-hosted URLs (local VPS or legacy Cloudinary)
                    if (isHostedUploadUrl(trimmedUrl) || trimmedUrl.includes('cloudinary.com')) {
                        finalImageUrl = trimmedUrl;
                    } else if (trimmedUrl.startsWith('http') || trimmedUrl.startsWith('//')) {
                        try {
                            const urlToUpload = trimmedUrl.startsWith('//') ? `https:${trimmedUrl}` : trimmedUrl;
                            const saved = await saveImageFromUrl(
                                urlToUpload,
                                `restaurants/${restaurantId}/food`
                            );
                            finalImageUrl = saved.url;
                        } catch (imgErr) {
                            console.error(`Row ${rowNumber}: Image upload failed [${trimmedUrl}]:`, imgErr.message);
                        }
                    }
                }

                // 3. Prepare Bulk Operation
                const normalizedFoodType = normalizeFoodTypeForCategory(data.foodType);
                const categoryScope = String(category?.foodTypeScope || 'Both').trim();
                if (!categoryAllowsFoodType(categoryScope, normalizedFoodType)) {
                    throw new Error(
                        `Category "${category.name}" allows only ${categoryScope} items, but row has ${normalizedFoodType}`
                    );
                }

                const existing = existingByName.get(data.name);
                const currentVariants = new Map((existing?.variants || []).map((variant) => [variant.name, variant]));
                const variants = data.variants.map((variant) => ({ ...currentVariants.get(variant.name), ...variant }));
                bulkRows.push({ row: rowNumber, item: data.name });
                bulkOps.push({
                    updateOne: {
                        filter: { name: data.name, restaurantId: restaurant._id },
                        update: {
                            $set: {
                                categoryId: category._id,
                                categoryName: category.name,
                                description: data.description,
                                price: data.price,
                                ...(variantNumbers.length && {
                                    variants,
                                    variantsEnabled: variants.length > 0 && (existing?.variantsEnabled ?? true),
                                }),
                                ...Object.fromEntries(EXTRA_COLUMNS
                                    .filter(([, key]) => data[key] !== undefined)
                                    .map(([, key]) => [key, data[key]])),
                                ...(finalImageUrl && { image: finalImageUrl }),
                                foodType: normalizedFoodType,
                                isRecommended: data.isRecommended,
                                preparationTime: data.prepTime,
                                approvalStatus,
                                ...(approvalStatus === 'pending'
                                    ? { requestedAt: new Date(), approvedAt: null }
                                    : { approvedAt: new Date(), requestedAt: null }),
                                rejectionReason: '',
                                rejectedAt: null
                            }
                        },
                        upsert: true
                    }
                });

            } catch (err) {
                results.failed++;
                results.details.push({
                    row: item.rowNumber,
                    item: item?.data?.name || 'Unknown Entry',
                    error: err.message
                });
            }
        });

        await Promise.all(chunkPromises);
    }

    // --- OPTIMIZATION: Execute Bulk Write ---
    if (bulkOps.length > 0) {
        try {
            await FoodItem.bulkWrite(bulkOps, { ordered: false });
        } catch (bulkErr) {
            console.error('Bulk write failed:', bulkErr.message);
            if (!bulkErr.writeErrors?.length || bulkErr.result?.getWriteConcernError?.()) throw bulkErr;
            for (const failure of bulkErr.writeErrors) {
                results.failed++;
                results.details.push({ ...bulkRows[failure.index], error: failure.errmsg || failure.message });
            }
        }
    }

    results.success = Math.max(0, totalProcessedRows - results.failed);

    if (results.success > 0) {
        try {
            // Cache keys are `<prefix>:<METHOD>:<url>`, so the old
            // `restaurant_menu:<id>` matched nothing and new items reached
            // customers only when the cache expired (up to 10 minutes).
            const { invalidateCache } = await import('../../../../middleware/cache.js');
            await Promise.all(['public_foods:*', 'restaurant_menu:*', 'restaurant_detail:*', 'restaurants:*']
                .map((pattern) => invalidateCache(pattern)));
        } catch (cacheErr) {
            console.error('Failed to invalidate cache after bulk upload:', cacheErr);
        }
    }

    // The panel lists `errors`; `details` is kept for older clients.
    return { ...results, errors: results.details };
}

/** What to tell a seller whose upload is not a readable .xlsx (as the Food copy does). */
function describeUnreadableWorkbook(fileBuffer) {
    const buf = Buffer.isBuffer(fileBuffer) ? fileBuffer : Buffer.from(fileBuffer ?? []);
    // OLE2 compound-file header: the legacy .xls container.
    if (buf.subarray(0, 8).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]))) {
        return 'This is an old-format .xls file, which cannot be read. Open it in Excel, '
            + 'choose File > Save As > "Excel Workbook (.xlsx)", and upload that instead.';
    }
    // Every .xlsx is a zip, so it must start with "PK".
    if (buf.subarray(0, 2).toString('latin1') !== 'PK') {
        return 'That file is not an .xlsx workbook. Download the template, fill it in, '
            + 'and upload it without changing the format.';
    }
    return 'This file is not a readable .xlsx workbook. Open it in Excel, choose File > Save As > '
        + '"Excel Workbook (.xlsx)", and upload that.';
}

/**
 * Escapes characters for use in a regular expression.
 */
function escapeRegExp(string) {
    return string.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export async function exportBulkMenu(restaurantId) {
    const items = await FoodItem.find({ restaurantId })
        .select('categoryName name description price foodType isRecommended preparationTime image variants mrp stockQty sku barcode brand unit')
        .sort({ categoryName: 1, name: 1, _id: 1 }).lean();
    const workbook = await generateBulkMenuTemplate({ sample: false });
    const sheet = workbook.worksheets[0];
    const maxVariants = items.reduce((max, item) => Math.max(max, item.variants?.length || 0), 3);
    for (let number = 4; number <= maxVariants; number++) {
        for (const field of ['Name', 'Price']) {
            const column = sheet.getColumn(sheet.columns.length + 1);
            column.header = 'Variant ' + number + ' ' + field;
            column.key = 'v' + number + field;
            column.width = 20;
        }
    }
    for (const item of items) {
        const row = {
            ...item,
            category: item.categoryName,
            isRecommended: item.isRecommended ? 'Yes' : 'No',
            prepTime: item.preparationTime,
            imageUrl: item.image,
        };
        (item.variants || []).forEach((variant, index) => {
            const number = index + 1;
            row['v' + number + 'Name'] = variant.name;
            row['v' + number + 'Price'] = variant.price;
        });
        sheet.addRow(row);
    }
    return workbook;
}
