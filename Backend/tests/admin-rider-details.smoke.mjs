/**
 * Admin can correct a delivery rider's details after sign-up.
 *
 * Run: node tests/admin-rider-details.smoke.mjs
 *
 * Before this, admin could edit only a rider's vehicle/services and wallet; a
 * misspelt name, wrong PAN or a bank account typo needed a database edit.
 */
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

process.env.JWT_ACCESS_SECRET ||= 'test-access-secret';
process.env.JWT_REFRESH_SECRET ||= 'test-refresh-secret';
process.env.REDIS_ENABLED = 'false';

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

const main = async () => {
    process.env.MONGOMS_STARTUP_TIMEOUT ||= '180000';
    const replSet = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger' } });
    await mongoose.connect(replSet.getUri(), { dbName: 'rider_details' });

    const { FoodDeliveryPartner } = await import('../src/modules/food/delivery/models/deliveryPartner.model.js');
    const { FoodDeliveryPartner: QcRider } = await import('../src/modules/quickCommerce/modules/food/delivery/models/deliveryPartner.model.js');
    const admin = await import('../src/modules/food/admin/services/admin.service.js');

    const rider = await FoodDeliveryPartner.create({ name: 'Ajay', phone: '9800000001', status: 'approved', vehicleNumber: 'HP01AA1111' });
    const qc = await QcRider.create({ name: 'Ajay', phone: '9800000001', status: 'approved' });
    const update = (id, body) => admin.updateDeliveryPartnerDetails(String(id), body)
    const reject = async (body, pattern, id = rider._id) => assert.rejects(() => update(id, body), pattern)

    await check('corrects name, address and ID numbers (cleaned and upper-cased)', async () => {
        const saved = await update(rider._id, { name: 'Ajay Kumar', city: 'Palampur', panNumber: 'abcde 1234f', aadharNumber: '1234 5678 9012', drivingLicenseNumber: 'hp01 2020 123' });
        assert.equal(saved.name, 'Ajay Kumar');
        assert.equal(saved.panNumber, 'ABCDE1234F');
        assert.equal(saved.aadharNumber, '123456789012');
        assert.equal(saved.drivingLicenseNumber, 'HP012020123');
    });

    await check('keeps the daily-needs rider record in step', async () => {
        const twin = await QcRider.findById(qc._id).lean();
        assert.equal(twin.name, 'Ajay Kumar');
        assert.equal(twin.city, 'Palampur');
    });

    await check('refuses malformed values with a reason', async () => {
        await reject({ panNumber: 'ABC123' }, /PAN must look like/);
        await reject({ aadharNumber: '1234' }, /12 digits/);
        await reject({ bankIfscCode: 'HDFC1234' }, /IFSC/);
        await reject({ email: 'not-an-email' }, /valid email/);
        await reject({ name: ' ' }, /full name/);
    });

    await check('a payout change starts the 24-hour withdrawal hold', async () => {
        const before = Date.now()
        const saved = await update(rider._id, { bankAccountHolderName: 'Ajay Kumar', bankAccountNumber: '123456789012', bankIfscCode: 'hdfc0001234' });
        assert.equal(saved.bankIfscCode, 'HDFC0001234');
        assert.ok(new Date(saved.bankDetailsChangedAt).getTime() >= before);
    });

    await check('saving the same payout details again does not restart the hold', async () => {
        await FoodDeliveryPartner.updateOne({ _id: rider._id }, { $set: { bankDetailsChangedAt: new Date('2026-01-01') } });
        const saved = await update(rider._id, { bankAccountNumber: '123456789012', name: 'Ajay Kumar' });
        assert.equal(new Date(saved.bankDetailsChangedAt).toISOString(), '2026-01-01T00:00:00.000Z');
    });

    await check('changes the sign-in phone, and the daily-needs record follows', async () => {
        const saved = await update(rider._id, { phone: '+91 98000 00009' });
        assert.equal(saved.phone, '9800000009');
        assert.equal((await QcRider.findById(qc._id).lean()).phone, '9800000009');
    });

    await check("won't take another rider's phone", async () => {
        const other = await FoodDeliveryPartner.create({ name: 'Other', phone: '9800000002', status: 'approved' });
        await reject({ phone: '9800000002' }, /Another rider already uses this phone/);
        await FoodDeliveryPartner.deleteOne({ _id: other._id });
    });

    await check('a rider linked to a taxi driver changes phone from Taxi > Drivers', async () => {
        const linked = await FoodDeliveryPartner.create({ name: 'Taxi rider', phone: '9800000003', status: 'approved', driverId: new mongoose.Types.ObjectId() });
        await reject({ phone: '9800000004' }, /Taxi > Drivers/, linked._id);
        const ok = await update(linked._id, { name: 'Taxi Rider', phone: '9800000003' });
        assert.equal(ok.name, 'Taxi Rider');
    });

    await check('clears an optional field with an empty value; rejects a non-upload photo link', async () => {
        const saved = await update(rider._id, { email: 'ajay@example.com' });
        assert.equal(saved.email, 'ajay@example.com');
        assert.equal((await update(rider._id, { email: '' })).email, undefined);
        await reject({ profilePhoto: 'javascript:alert(1)' }, /Upload the photo again/);
        assert.equal((await update(rider._id, { profilePhoto: 'https://quickdropsindia.com/uploads/p.jpg' })).profilePhoto, 'https://quickdropsindia.com/uploads/p.jpg');
    });

    await check('an unknown rider is not found', async () => {
        assert.equal(await update(new mongoose.Types.ObjectId(), { name: 'X Y' }), null);
    });

    await mongoose.disconnect();
    await replSet.stop();
    console.log(failed ? `\n${failed} failed` : '\nall passed');
    process.exit(failed ? 1 : 0);
};

main().catch((err) => {
    console.error(err);
    process.exit(1);
});
