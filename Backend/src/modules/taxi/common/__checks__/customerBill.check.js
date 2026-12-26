/**
 * Self-check for the customer's ride bill.
 * Run: node src/modules/taxi/common/__checks__/customerBill.check.js
 */
import assert from 'node:assert/strict';
import { buildCustomerBill } from '../customerBill.js';

const sum = (b) =>
    Math.round((b.tripFare + b.surge + b.serviceTax + b.platformFee + b.platformFeeGst + b.rounding
        + b.waiting + b.additional + b.insurance + b.previousCancellation - b.promo) * 100) / 100;

// A real production ride: Rs 137, of which Rs 19 is not the driver's.
const snap = { platform_charges_amount: 19, service_tax_amount: 5.88, platform_fee_amount: 11.77, platform_fee_gst_amount: 2.12, ride_surge_amount: 0, promo_discount_applied: 0 };
const plain = buildCustomerBill({ fare: 137, pricingSnapshot: snap });
assert.equal(plain.tripFare, 118);
assert.equal(plain.rounding, -0.77);
assert.equal(plain.taxesIncluded, false);
assert.equal(sum(plain), 137);

// Everything at once: surge, waiting, insurance, an old cancellation fee, a promo.
const full = buildCustomerBill({
    fare: 137 + 14 + 6 + 2 + 20 - 40, waitingChargeAmount: 6, insurance_fee: 2, recovered_cancellation_due: 20,
    pricingSnapshot: { ...snap, ride_surge_amount: 14, promo_discount_applied: 40 },
});
assert.equal(full.tripFare, 118);
assert.equal(sum(full), full.total);

// A raised fare goes to the trip.
const raised = buildCustomerBill({ fare: 157, pricingSnapshot: snap });
assert.equal(raised.tripFare, 138);
assert.equal(sum(raised), 157);

// No record of the charges, and a ride covered by a pass.
const old = buildCustomerBill({ fare: 90, waitingChargeAmount: 5, pricingSnapshot: {} });
assert.deepEqual([old.taxesIncluded, old.tripFare, sum(old)], [true, 85, 90]);
const pass = buildCustomerBill({ fare: 0, pricingSnapshot: snap });
assert.deepEqual([pass.taxesIncluded, pass.tripFare, sum(pass)], [true, 0, 0]);

console.log('customerBill: all checks passed');
