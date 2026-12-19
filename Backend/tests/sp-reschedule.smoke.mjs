/**
 * Moving a service booking changes its time and nothing else.
 *
 * Run: node tests/sp-reschedule.smoke.mjs
 *
 * A confirmed booking used to drop to "pending" when moved. The partner search,
 * its timeout refund and the worker's "start journey" all ignore pending, so the
 * booking was stranded. The assigned worker wasn't told about the new time either.
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

const require = createRequire(import.meta.url);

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

process.env.MONGOMS_STARTUP_TIMEOUT ||= '180000';
const replSet = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger' } });
await mongoose.connect(replSet.getUri(), { dbName: 'sp_reschedule' });

const Booking = require('../src/modules/serviceProvider/models/Booking.js');
const Notification = require('../src/modules/serviceProvider/models/Notification.js');
for (const M of [Booking, Notification, require('../src/modules/serviceProvider/models/User.js'), require('../src/modules/serviceProvider/models/Transaction.js')]) {
    await M.createCollection().catch(() => {});
}
const { rescheduleBooking } = require('../src/modules/serviceProvider/controllers/bookingControllers/userBookingController.js');
const { expireTimedOutBooking } = require('../src/modules/serviceProvider/services/bookingExpiry.js');

const oid = () => new mongoose.Types.ObjectId();
const userId = oid();
let seq = 0;
const make = async (over) => {
    const _id = oid();
    await Booking.collection.insertOne({
        _id, userId, bookingNumber: `BK${++seq}`, serviceId: oid(), vendorId: null, workerId: null,
        paymentStatus: 'pending', paymentMethod: 'pay_at_home', finalAmount: 590, basePrice: 500,
        scheduledDate: new Date('2026-12-20'), scheduledTime: '10:00 AM', timeSlot: { start: '10:00 AM', end: '12:00 PM' },
        serviceName: 'AC repair', serviceCategory: 'Appliance',
        address: { type: 'home', addressLine1: '12 Road', city: 'Palampur', state: 'HP', pincode: '176061' },
        createdAt: new Date(), updatedAt: new Date(), ...over,
    });
    return _id;
};
const move = async (id) => {
    const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
    await rescheduleBooking({
        user: { id: String(userId) }, params: { id: String(id) },
        body: { scheduledDate: '2026-12-24T18:30:00.000Z', scheduledTime: '04:00 PM', timeSlot: { start: '04:00 PM', end: '06:00 PM' } },
    }, res);
    return res;
};

try {
    for (const status of ['searching', 'confirmed', 'accepted', 'assigned']) {
        await check(`a ${status} booking keeps its status and gets the new time`, async () => {
            const id = await make({ status });
            const res = await move(id);
            assert.equal(res.statusCode, 200, JSON.stringify(res.body));
            const after = await Booking.findById(id).lean();
            assert.equal(after.status, status);
            assert.equal(after.scheduledTime, '04:00 PM');
            assert.equal(after.timeSlot.end, '06:00 PM');
        });
    }
    await check('a moved confirmed booking is still picked up by the search timeout', async () => {
        const id = await make({ status: 'confirmed' });
        await move(id);
        assert.equal((await expireTimedOutBooking(id, { bookingModel: 'worker' })).cancelled, true);
    });
    await check('the assigned worker is told the new time', async () => {
        const workerId = oid();
        const id = await make({ status: 'assigned', workerId });
        await move(id);
        const n = await Notification.findOne({ workerId, relatedId: id }).lean();
        assert.match(n?.message || '', /04:00 PM - 06:00 PM on 25 Dec/);
    });
    for (const status of ['completed', 'cancelled']) {
        await check(`a ${status} booking can't be moved`, async () => {
            assert.equal((await move(await make({ status }))).statusCode, 400);
        });
    }
} finally {
    await mongoose.disconnect();
    await replSet.stop();
}
console.log(failed ? `\n${failed} FAILED` : '\nPASS');
process.exit(failed ? 1 : 0);
