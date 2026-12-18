/**
 * A unique-index clash answers 409 with a plain message, not a masked 500.
 *
 * Run: node tests/duplicate-key-error.smoke.mjs
 *
 * THE BUG: a rider signing up with a vehicle number another rider already had
 * hit the vehicleNumber_1 unique index; the E11000 fell through the error
 * handler as "Internal server error", so they kept resubmitting the form.
 */
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

process.env.JWT_ACCESS_SECRET ||= 'test-access-secret';
process.env.JWT_REFRESH_SECRET ||= 'test-refresh-secret';
process.env.REDIS_ENABLED = 'false';
// As in production: unexpected 5xx text is masked there.
process.env.NODE_ENV = 'production';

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

const respond = (handler, err) => {
    const res = { code: 0, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
    handler(err, { method: 'POST', originalUrl: '/api/v1/food/delivery/register', requestId: 't' }, res, () => {});
    return res;
};

const main = async () => {
    process.env.MONGOMS_STARTUP_TIMEOUT ||= '180000';
    const replSet = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger' } });
    await mongoose.connect(replSet.getUri(), { dbName: 'dup_key' });
    const { default: errorHandler } = await import('../src/middleware/errorHandler.js');
    const { FoodDeliveryPartner } = await import('../src/modules/food/delivery/models/deliveryPartner.model.js');
    await FoodDeliveryPartner.syncIndexes();

    const base = { name: 'Rider', vehicleNumber: 'HP378628', status: 'pending' };
    await FoodDeliveryPartner.create({ ...base, phone: '9000000001' });
    let clash = null;
    try {
        await FoodDeliveryPartner.create({ ...base, phone: '9000000002' });
    } catch (err) {
        clash = err;
    }

    await check('THE BUG: a second rider with the same vehicle number is refused by the index', async () => {
        assert.ok(clash, 'expected the unique index to refuse the save');
        assert.equal(clash.code, 11000);
    });

    await check('it reaches the rider as 409 naming the vehicle number, not "Internal server error"', async () => {
        const res = respond(errorHandler, clash);
        assert.equal(res.code, 409);
        assert.match(res.body.message, /This vehicle number is already registered to another account/);
        assert.ok(!/HP378628|E11000|dup key/.test(res.body.message), 'must not leak the stored value or driver text');
    });

    await check('an unnamed unique field still gets a readable message', async () => {
        const res = respond(errorHandler, Object.assign(new Error('E11000 duplicate key'), { code: 11000, keyPattern: { somethingElse: 1 } }));
        assert.equal(res.code, 409);
        assert.equal(res.body.message, 'These details are already registered to another account.');
    });

    await check('other errors are unchanged: an unknown failure is still a masked 500', async () => {
        const res = respond(errorHandler, new Error('connection string mongodb://secret'));
        assert.equal(res.code, 500);
        assert.equal(res.body.message, 'Internal server error');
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
