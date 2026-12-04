import ExcelJS from 'exceljs';
import mongoose from 'mongoose';
import { FoodItem } from '../../admin/models/food.model.js';
import { FoodCategory } from '../../admin/models/category.model.js';
import { FoodRestaurant } from '../models/restaurant.model.js';
import { ValidationError } from '../../../../core/auth/errors.js';
import { categoryAllowsFoodType, categoryNameKey, findCategoriesByName, normalizeFoodTypeForCategory, readSheetFoodType } from '../../shared/categoryWorkflow.js';
import { isHostedUploadUrl, saveImageFromUrl } from '../../../../services/storage.service.js';
import categoryRows from './bulkUploadCategories.js';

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
const CATALOG_COLUMNS = [
    ['Category Type', 'categoryType'], ['Category', 'category'], ['Subcategory', 'subCategory'],
    ['Brand', 'brand'], ['SKU Name', 'name'], ['Variant', 'size'], ['MRP', 'mrp'],
    ['Purchase Price', 'purchasePrice'], ['GST (%)', 'gstRate'], ['Selling Price', 'price'],
    ['Quantity', 'stockQty'], ['Image URL', 'imageUrl'],
];
const catalogHeaders = new Map([
    ...CATALOG_COLUMNS.map(([header]) => [header.toLowerCase(), header]),
    ['variarant', 'Variant'],
    ['sub category', 'Subcategory'],
    ['mrp (₹)', 'MRP'],
    ['purchase price (₹)', 'Purchase Price'],
    ['selling price (₹)', 'Selling Price'],
]);
const legacyHeaders = {
    'Category*': 'Category',
    'Item Name*': 'SKU Name',
    'Base Price*': 'Selling Price',
    'Stock quantity': 'Quantity',
};
const catalogTaxonomy = new Set(categoryRows.map((values) => JSON.stringify(values)));

function addCatalogDropdowns(workbook, sheet) {
    const choices = workbook.addWorksheet('Category Options', { state: 'veryHidden' });
    const byType = new Map();
    for (const [type, category, subcategory] of categoryRows) {
        if (!byType.has(type)) byType.set(type, new Map());
        const categories = byType.get(type);
        if (!categories.has(category)) categories.set(category, []);
        categories.get(category).push(subcategory);
    }

    let nextRow = 2;
    const addList = (name, values) => {
        const start = nextRow;
        for (const value of values) choices.getCell(`A${nextRow++}`).value = value;
        workbook.definedNames.add(`'Category Options'!$A$${start}:$A$${nextRow - 1}`, name);
    };
    workbook.definedNames.add("'Category Options'!$A$1", 'QC_Empty');
    addList('QC_Types', byType.keys());
    let typeRow = 1;
    let categoryRow = 1;
    for (const [type, categories] of byType) {
        const typeList = `QC_Categories_${typeRow}`;
        choices.getCell(`C${typeRow}`).value = type;
        choices.getCell(`D${typeRow++}`).value = typeList;
        addList(typeList, categories.keys());
        for (const [category, subcategories] of categories) {
            const subcategoryList = `QC_Subcategories_${categoryRow}`;
            choices.getCell(`F${categoryRow}`).value = `${type}|${category}`;
            choices.getCell(`G${categoryRow++}`).value = subcategoryList;
            addList(subcategoryList, subcategories);
        }
    }
    workbook.definedNames.add(`'Category Options'!$C$1:$D$${typeRow - 1}`, 'QC_CategoryMap');
    workbook.definedNames.add(`'Category Options'!$F$1:$G$${categoryRow - 1}`, 'QC_SubcategoryMap');

    const validate = (formula) => ({
        type: 'list', allowBlank: true, showErrorMessage: true, errorStyle: 'stop',
        errorTitle: 'Choose a category option', error: 'Select a value from the dropdown.',
        formulae: [formula],
    });
    sheet.dataValidations.add('A2:A1001', validate('QC_Types'));
    for (let row = 2; row <= 1001; row++) {
        sheet.dataValidations.add(`B${row}`, validate(`INDIRECT(IFERROR(VLOOKUP($A${row},QC_CategoryMap,2,FALSE),"QC_Empty"))`));
        sheet.dataValidations.add(`C${row}`, validate(`INDIRECT(IFERROR(VLOOKUP($A${row}&"|"&$B${row},QC_SubcategoryMap,2,FALSE),"QC_Empty"))`));
    }
}

export async function generateBulkMenuTemplate({ sample = true, catalog = false } = {}) {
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

    if (catalog) {
        const existing = sheet.columns.map(({ header, key, width }) => ({ header, key, width }));
        const keys = new Set(CATALOG_COLUMNS.map(([, key]) => key));
        sheet.getRow(1).values = [];
        sheet.columns = [
            ...CATALOG_COLUMNS.map(([header, key]) => ({ header, key, width: key === 'category' || key === 'subCategory' ? 32 : 21 })),
            ...(!sample ? existing.filter(({ key }) => !keys.has(key)) : []),
        ];
        sheet.views = [{ state: 'frozen', ySplit: 1 }];
    }

    // Style headers
    sheet.getRow(1).font = { bold: true };
    sheet.getRow(1).fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FFE0E0E0' }
    };

    // Add Data Validations for 500 rows
    for (let i = 2; !catalog && i <= 501; i++) {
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
        if (catalog) for (const values of categoryRows) sheet.addRow(values);
        const example = workbook.addWorksheet('Sample (do not upload)');
        example.columns = sheet.columns.map(({ header, key, width }) => ({ header, key, width }));
        example.getRow(1).font = { bold: true };
        example.addRow({ category: 'Grocery', name: 'Sample Toor Dal', price: 85, mrp: 95,
            foodType: 'Veg', prepTime: '5-10 mins', stockQty: 20, sku: 'SAMPLE-500' });
        if (catalog) example.getRow(2).values = {
            categoryType: 'Food', category: 'Atta, Rice & Flours', subCategory: 'Wheat Atta',
            brand: 'Example Brand', name: 'Whole Wheat Atta', size: '1 kg', mrp: 95,
            purchasePrice: 70, gstRate: 5, price: 85, stockQty: 20,
        };
        if (catalog) addCatalogDropdowns(workbook, sheet);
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
    const sheet = workbook.worksheets.find((worksheet) => worksheet.state === 'visible' && worksheet.name !== 'Sample (do not upload)');
    if (!sheet) throw new ValidationError(describeUnreadableWorkbook(fileBuffer));

    const normalizeHeader = (value) =>
        String(value || '')
            .trim()
            .replace(/\s+/g, ' ')
            .toLowerCase();

    const columns = new Map();
    sheet.getRow(1).eachCell((cell, index) => {
        const header = normalizeHeader(cell.text);
        columns.set(normalizeHeader(catalogHeaders.get(header) || header), index);
    });
    const columnIndex = (header) => columns.get(normalizeHeader(header)) || columns.get(normalizeHeader(legacyHeaders[header]));
    const catalog = columns.has('sku name');
    const usesDropdowns = catalog && Boolean(workbook.getWorksheet('Category Options'));
    const missing = ['Category*', 'Item Name*', 'Base Price*'].filter((h) => !columnIndex(h));
    if (missing.length) throw new ValidationError('Missing Excel columns: ' + missing.join(', '));
    const cellAt = (row, header) => {
        const index = columnIndex(header);
        return index ? row.getCell(index) : null;
    };
    const variantNumbers = [...columns.keys()].map((h) => /^variant (\d+) name$/.exec(h)?.[1])
        .filter(Boolean).sort((a, b) => Number(a) - Number(b));

    const restaurant = await FoodRestaurant.findById(restaurantId).lean();
    if (!restaurant) throw new ValidationError('Restaurant not found');

    const items = [];
    const catalogProducts = new Map();
    const parsingErrors = [];
    const taxonomyHeaders = new Set(['category type', 'category', 'subcategory']);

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
            if (catalog) {
                const hasProduct = [...columns].some(([header, index]) => !taxonomyHeaders.has(header) && getTextValue(row.getCell(index)));
                if (!hasProduct) return;
                const price = getTextValue(cellAt(row, 'Selling Price'));
                if (!price || !Number.isFinite(Number(price)) || Number(price) < 0) throw new Error('Selling Price must be zero or greater');
                data.price = Number(price);
                for (const [header, key] of CATALOG_COLUMNS) {
                    if (!['categoryType', 'subCategory', 'purchasePrice', 'gstRate', 'size'].includes(key)) continue;
                    const value = getTextValue(cellAt(row, header));
                    if (!value) continue;
                    if (key === 'purchasePrice' || key === 'gstRate') {
                        const number = Number(value);
                        if (!Number.isFinite(number) || number < 0 || (key === 'gstRate' && number > 100)) throw new Error('Invalid ' + header);
                        data[key] = number;
                    } else data[key] = value;
                }
                if (usesDropdowns && !catalogTaxonomy.has(JSON.stringify([data.categoryType, data.category, data.subCategory]))) {
                    throw new Error('Choose matching Category Type, Category, and Subcategory from the dropdowns');
                }
            }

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
            const hasFoodType = Boolean(data.foodType);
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
                const variant = { name, price: Number(price) };
                for (const [suffix, field] of [['MRP', 'otherPrice'], ['Purchase Price', 'purchasePrice'], ['GST', 'gstRate'], ['Quantity', 'stockQty']]) {
                    const value = getTextValue(cellAt(row, 'Variant ' + number + ' ' + suffix));
                    if (!value) continue;
                    const numberValue = Number(value);
                    if (!Number.isFinite(numberValue) || numberValue < 0 || (field === 'gstRate' && numberValue > 100)) {
                        throw new Error('Invalid Variant ' + number + ' ' + suffix);
                    }
                    variant[field] = numberValue;
                }
                data.variants.push(variant);
            }
            if (data.size) {
                if (data.variants.length) throw new Error('Use either Variant or the numbered variant columns');
                const { mrp, purchasePrice, gstRate, stockQty } = data;
                data.variants.push({ name: data.size, price: data.price, otherPrice: mrp, purchasePrice, gstRate, stockQty });
            }

            // Backward compatibility guard:
            // Old templates had a pre-filled sample row (Paneer Tikka). Skip it automatically.
            if (isLegacyTemplateSampleRow(data)) {
                return;
            }

            if (catalog) {
                const existing = catalogProducts.get(data.name);
                if (existing) {
                    if (!existing.data.size || !data.size || categoryNameKey(existing.data.category) !== categoryNameKey(data.category) ||
                        existing.data.variants.some((v) => v.name.toLowerCase() === data.size.toLowerCase())) {
                        throw new Error('Repeated SKU names need distinct variants and the same Category');
                    }
                    existing.data.variants.push(...data.variants);
                    existing.rows.push(rowNumber);
                    return;
                }
            }
            const item = { data, rowNumber, rows: [rowNumber], hasFoodType };
            items.push(item);
            if (catalog) catalogProducts.set(data.name, item);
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

    const totalProcessedRows = items.reduce((total, item) => total + item.rows.length, parsingErrors.length);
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
    }).select('name foodType variants variantsEnabled').lean();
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
                const existing = existingByName.get(data.name);
                const keepFoodType = catalog && existing && !item.hasFoodType;
                const normalizedFoodType = normalizeFoodTypeForCategory(keepFoodType ? existing.foodType : data.foodType);
                const categoryScope = String(category?.foodTypeScope || 'Both').trim();
                if (!categoryAllowsFoodType(categoryScope, normalizedFoodType)) {
                    throw new Error(
                        `Category "${category.name}" allows only ${categoryScope} items, but row has ${normalizedFoodType}`
                    );
                }

                const currentVariants = new Map((existing?.variants || []).map((variant) => [variant.name, variant]));
                for (const variant of data.variants) {
                    const supplied = Object.fromEntries(Object.entries(variant).filter(([, value]) => value !== undefined));
                    currentVariants.set(variant.name, { ...currentVariants.get(variant.name), ...supplied });
                }
                const variants = data.size ? [...currentVariants.values()] : data.variants.map(({ name }) => currentVariants.get(name));
                bulkRows.push(item.rows.map((row) => ({ row, item: data.name })));
                bulkOps.push({
                    updateOne: {
                        filter: { name: data.name, restaurantId: restaurant._id },
                        update: {
                            $set: {
                                categoryId: category._id,
                                categoryName: category.name,
                                ...(!catalog || columns.has('description') ? { description: data.description } : {}),
                                price: data.size ? Math.min(...variants.map((v) => v.price)) : data.price,
                                ...(((!catalog && variantNumbers.length) || data.variants.length) && {
                                    variants,
                                    variantsEnabled: variants.length > 0 && (existing?.variantsEnabled ?? true),
                                }),
                                ...Object.fromEntries(EXTRA_COLUMNS
                                    .filter(([, key]) => data[key] !== undefined && (key !== 'stockQty' || !data.size))
                                    .map(([, key]) => [key, data[key]])),
                                ...Object.fromEntries(['categoryType', 'subCategory', 'purchasePrice', 'gstRate']
                                    .filter((key) => data[key] !== undefined).map((key) => [key, data[key]])),
                                ...(finalImageUrl && { image: finalImageUrl }),
                                ...(!keepFoodType ? { foodType: normalizedFoodType } : {}),
                                ...(!catalog || columns.has('recommended (yes/no)') ? { isRecommended: data.isRecommended } : {}),
                                ...(!catalog || data.prepTime ? { preparationTime: data.prepTime } : {}),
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
                results.failed += item.rows.length;
                results.details.push(...item.rows.map((row) => ({
                    row,
                    item: item?.data?.name || 'Unknown Entry',
                    error: err.message
                })));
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
                const rows = bulkRows[failure.index];
                results.failed += rows.length;
                results.details.push(...rows.map((row) => ({ ...row, error: failure.errmsg || failure.message })));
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

export async function exportBulkMenu(restaurantId, { catalog = false } = {}) {
    const items = await FoodItem.find({ restaurantId })
        .select('categoryName categoryType subCategory name description price foodType isRecommended preparationTime image variants mrp stockQty sku barcode brand unit purchasePrice gstRate')
        .sort({ categoryName: 1, name: 1, _id: 1 }).lean();
    const workbook = await generateBulkMenuTemplate({ sample: false, catalog });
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
    if (catalog) {
        for (let number = 1; number <= maxVariants; number++) {
            for (const [header, suffix] of [['MRP', 'Mrp'], ['Purchase Price', 'PurchasePrice'], ['GST', 'Gst'], ['Quantity', 'Quantity']]) {
                const column = sheet.getColumn(sheet.columns.length + 1);
                column.header = 'Variant ' + number + ' ' + header;
                column.key = 'v' + number + suffix;
                column.width = 24;
            }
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
            if (catalog) {
                row['v' + number + 'Mrp'] = variant.otherPrice;
                row['v' + number + 'PurchasePrice'] = variant.purchasePrice;
                row['v' + number + 'Gst'] = variant.gstRate;
                row['v' + number + 'Quantity'] = variant.stockQty;
            }
        });
        sheet.addRow(row);
    }
    return workbook;
}
