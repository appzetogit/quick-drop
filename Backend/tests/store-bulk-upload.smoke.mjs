/**
 * Store (quick-commerce) bulk upload, end to end against the store's own
 * template.
 *
 * Run: node tests/store-bulk-upload.smoke.mjs
 *
 *  - Rows from the template upload for a grocery store and a pharmacy, with the
 *    Food Type typed loosely or left blank.
 *  - A workbook whose first sheet is not sheet id 1 (a sheet was deleted and
 *    the file re-saved) still reads -- it used to fail "worksheet missing".
 *  - An old .xls, or a file that is not a workbook at all, gets a message that
 *    says what to do instead of a server error.
 *  - Refused rows are counted as failed and listed under `errors`.
 */
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

process.env.JWT_ACCESS_SECRET ||= 'test-access-secret';
process.env.JWT_REFRESH_SECRET ||= 'test-refresh-secret';

let failed = 0;
const check = async (label, fn) => {
    try {
        await fn();
        console.log(`  PASS  ${label}`);
    } catch (err) {
        failed += 1;
        console.log(`  FAIL  ${label}\n        ${err.message}`);
    }
};
const rejects = (p) => p.then(() => null, (e) => e);

const main = async () => {
    process.env.MONGOMS_STARTUP_TIMEOUT ||= '180000';
    const replSet = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger' } });
    await mongoose.connect(replSet.getUri(), { dbName: 'store_bulk' });

    const base = '../src/modules/quickCommerce/modules/food';
    const { FoodRestaurant: Store } = await import(`${base}/restaurant/models/restaurant.model.js`);
    const { FoodItem: StoreItem } = await import(`${base}/admin/models/food.model.js`);
    const { exportBulkMenu, generateBulkMenuTemplate, processBulkMenuUpload } = await import(`${base}/restaurant/services/bulkUpload.service.js`);

    // The store's own template, filled in the way a store would.
    const fromTemplate = async (rows, { deleteFirstSheet = false } = {}) => {
        const wb = await generateBulkMenuTemplate();
        let ws = wb.worksheets[0];
        if (deleteFirstSheet) {
            // Re-create the sheet under a new id, as Excel does after a delete + re-save.
            const headers = ws.getRow(1).values.slice(1);
            wb.removeWorksheet(ws.id);
            ws = wb.addWorksheet('Products');
            ws.addRow(headers);
        }
        rows.forEach((r, i) => { ws.getRow(i + 2).values = r; });
        return Buffer.from(await wb.xlsx.writeBuffer());
    };
    // Category, Name, Description, Base Price, Food Type, Recommended, Prep Time, Image URL
    const grocery = await Store.create({ restaurantName: 'Daily Mart', ownerName: 'O', ownerPhone: '9000000021', status: 'approved', storeType: 'grocery', pureVegRestaurant: false });
    const pharmacy = await Store.create({ restaurantName: 'Care Pharmacy', ownerName: 'O', ownerPhone: '9000000022', status: 'approved', storeType: 'pharmacy', pureVegRestaurant: false });

    await check('grocery store: template rows upload, Food Type typed loosely or blank', async () => {
        const res = await processBulkMenuUpload(String(grocery._id), await fromTemplate([
            ['Staples', 'Basmati Rice 1kg', 'Long grain', 120, 'veg', 'No', '5-10 mins', ''],
            ['Dairy', 'Eggs (6 pcs)', '', 60, 'Egg', '', '5-10 mins', ''],
            ['Household', 'Dish Soap 500ml', '', 99, '', '', '', ''],
        ]));
        assert.equal(res.success, 3, JSON.stringify(res));
        assert.equal(res.failed, 0);
        const items = Object.fromEntries((await StoreItem.find({ restaurantId: grocery._id }).lean()).map((i) => [i.name, i.foodType]));
        assert.deepEqual(items, { 'Basmati Rice 1kg': 'Veg', 'Eggs (6 pcs)': 'Non-Veg', 'Dish Soap 500ml': 'Non-Veg' });
    });

    await check('catalog taxonomy is built in and completed variants survive export and reimport', async () => {
        const workbook = await generateBulkMenuTemplate({ catalog: true });
        const sheet = workbook.worksheets[0];
        assert.deepEqual(sheet.getRow(1).values.slice(1), [
            'Category Type', 'Category', 'Subcategory', 'Brand', 'SKU Name', 'Variant',
            'MRP', 'Purchase Price', 'GST (%)', 'Selling Price', 'Quantity', 'Image URL',
        ]);
        assert.equal(sheet.rowCount, 229);
        assert.deepEqual(sheet.getRow(2).values.slice(1, 4), ['Food', 'Atta, Rice & Flours', 'Wheat Atta']);
        sheet.getCell('F1').value = 'variarant ';
        const image = '/uploads/test-atta.jpg';
        sheet.getRow(2).values = ['Food', 'Atta, Rice & Flours', 'Wheat Atta', 'Test Brand', 'Test Atta', '1 kg', 95, 70, 5, 85, 12, image];
        sheet.addRow(['Food', 'Atta, Rice & Flours', 'Wheat Atta', 'Test Brand', 'Test Atta', '2 kg', 180, 130, 0, 165, 0]);
        sheet.addRow(['Non-Food', 'Atta, Rice & Flours', 'Wheat Atta', '', 'Invalid Taxonomy', '', 10, 5, 0, 8, 2]);
        const file = await workbook.xlsx.writeBuffer();
        const reopened = new ExcelJS.Workbook();
        await reopened.xlsx.load(file);
        const uploadedSheet = reopened.worksheets[0];
        assert.equal(reopened.getWorksheet('Category Options').state, 'veryHidden');
        assert.deepEqual(uploadedSheet.getCell('A1001').dataValidation.formulae, ['QC_Types']);
        assert.match(uploadedSheet.getCell('B2').dataValidation.formulae[0], /VLOOKUP\(\$A2,QC_CategoryMap/);
        assert.match(uploadedSheet.getCell('C1001').dataValidation.formulae[0], /\$A1001&"\|"&\$B1001,QC_SubcategoryMap/);
        assert.equal(uploadedSheet.getCell('K2').dataValidation, undefined);
        const result = await processBulkMenuUpload(grocery._id, file);
        assert.deepEqual([result.success, result.failed], [2, 1], JSON.stringify(result));
        assert.match(result.errors[0].error, /matching Category Type/);
        const saved = await StoreItem.findOne({ restaurantId: grocery._id, name: 'Test Atta' }).lean();
        assert.deepEqual([saved.categoryType, saved.categoryName, saved.subCategory, saved.brand],
            ['Food', 'Atta, Rice & Flours', 'Wheat Atta', 'Test Brand']);
        assert.equal(saved.image, image);
        const sizes = (doc) => doc.variants.map((v) => [v.name, v.price, v.otherPrice, v.purchasePrice, v.gstRate, v.stockQty]);
        assert.deepEqual(sizes(saved), [['1 kg', 85, 95, 70, 5, 12], ['2 kg', 165, 180, 130, 0, 0]]);
        const exported = await exportBulkMenu(grocery._id, { catalog: true });
        const roundTrip = await processBulkMenuUpload(grocery._id, await exported.xlsx.writeBuffer());
        assert.equal(roundTrip.failed, 0, JSON.stringify(roundTrip));
        assert.deepEqual(sizes(await StoreItem.findById(saved._id).lean()), sizes(saved));
        await StoreItem.deleteOne({ _id: saved._id });
    });

    await check('pharmacy: template rows upload', async () => {
        const res = await processBulkMenuUpload(String(pharmacy._id), await fromTemplate([
            ['Pain Relief', 'Paracetamol 500mg (10 tabs)', '', 30, 'Veg', '', '', ''],
            ['Personal Care', 'Hand Sanitiser 100ml', '', 50, '', '', '', ''],
        ]));
        assert.equal(res.success, 2, JSON.stringify(res));
        assert.equal(await StoreItem.countDocuments({ restaurantId: pharmacy._id }), 2);
    });

    await check('a re-saved workbook whose first sheet is not id 1 still reads', async () => {
        const res = await processBulkMenuUpload(String(grocery._id), await fromTemplate(
            [['Snacks', 'Salted Chips 50g', '', 20, 'Veg', '', '', '']],
            { deleteFirstSheet: true },
        ));
        assert.equal(res.success, 1, JSON.stringify(res));
    });

    await check('an old .xls file gets a "save as .xlsx" message, not a server error', async () => {
        const xls = Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.alloc(512)]);
        const err = await rejects(processBulkMenuUpload(String(grocery._id), xls));
        assert.equal(err?.statusCode, 400, err?.message);
        assert.match(err.message, /old-format \.xls/);
    });

    await check('a file that is not a workbook gets a clear message', async () => {
        const err = await rejects(processBulkMenuUpload(String(grocery._id), Buffer.from('name,price\nrice,120\n')));
        assert.equal(err?.statusCode, 400, err?.message);
        assert.match(err.message, /not an \.xlsx/);
    });

    await check('a refused row is counted as failed and listed under errors', async () => {
        const res = await processBulkMenuUpload(String(grocery._id), await fromTemplate([
            ['Staples', 'Wheat Flour 5kg', '', 250, 'Veg', '', '', ''],
            ['Staples', 'Mystery Item', '', 10, 'Grocery', '', '', ''],
        ]));
        assert.equal(res.success, 1, JSON.stringify(res));
        assert.equal(res.failed, 1);
        assert.equal(res.errors.length, 1);
        assert.match(res.errors[0].error, /not recognised/);
    });

    await check('sample and a 525-product export round-trip through the importer', async () => {
        const workbook = await generateBulkMenuTemplate();
        const sheet = workbook.worksheets[0];
        assert.equal(sheet.getCell('B2').value, null);
        assert.equal(workbook.worksheets[1].getCell('B2').value, 'Sample Toor Dal');
        sheet.getCell('U1').value = 'Variant 4 Name';
        sheet.getCell('V1').value = 'Variant 4 Price';
        for (let index = 0; index < 525; index++) {
            sheet.getRow(index + 2).values = [
                'Staples', `Round-trip product ${index}`, '', 85, 'Veg', 'No', '5-10 mins',
                '', 'Small', 50, 'Medium', 70, 'Large', 90, 100, index, `P${index}`,
                '00123456789', 'Brand', 'packet', 'XL', 110,
            ];
        }
        const imported = await processBulkMenuUpload(grocery._id, await workbook.xlsx.writeBuffer());
        assert.equal(imported.success, 525, JSON.stringify(imported));
        assert.equal(imported.failed, 0);
        const exported = await exportBulkMenu(grocery._id);
        const copy = new ExcelJS.Workbook();
        await copy.xlsx.load(await exported.xlsx.writeBuffer());
        const grid = copy.worksheets[0];
        const item = grid.getRows(2, grid.actualRowCount - 1).find((row) =>
            row.getCell('B').value === 'Round-trip product 0');
        assert.equal(item.getCell('O').value, 100);
        assert.equal(item.getCell('P').value, 0);
        assert.equal(item.getCell('R').value, '00123456789');
        assert.equal(item.getCell('V').value, 110);
        const count = await StoreItem.countDocuments({ restaurantId: grocery._id });
        assert.equal(grid.actualRowCount, count + 1);
        assert.equal((await processBulkMenuUpload(grocery._id, await copy.xlsx.writeBuffer())).success, count);
        assert.equal(await StoreItem.countDocuments({ restaurantId: grocery._id }), count);
        assert.equal(await StoreItem.countDocuments({ restaurantId: pharmacy._id }), 2);
    });

    await mongoose.disconnect();
    await replSet.stop();
    console.log(failed ? `\n${failed} check(s) failed\n` : '\nall checks passed\n');
    process.exit(failed ? 1 : 0);
};

main().catch((err) => { console.error('FAILED:', err); process.exit(1); });
