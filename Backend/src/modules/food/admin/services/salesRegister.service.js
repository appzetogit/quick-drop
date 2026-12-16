import { ValidationError } from '../../../../core/auth/errors.js';
import { FoodOrder } from '../../orders/models/order.model.js';
import { FoodTransaction } from '../../orders/models/foodTransaction.model.js';
import { OrderGatewayFee } from '../../orders/models/orderGatewayFee.model.js';
import { paidThroughGateway } from './gatewayFees.service.js';
import { FoodRestaurant } from '../../restaurant/models/restaurant.model.js';

/**
 * The sales register: one row per delivered order, in the column order of the
 * sheet operations kept by hand ("Dec Sale.xlsx").
 *
 * Money comes from the ledger (food_transactions), the same figures settlements
 * pay from, so this page cannot disagree with them. Two things the hand sheet
 * did not have: what the rider was paid, and the profit left after it. The sheet
 * counted the delivery fee as earning without the rider's pay, so it read about
 * double the real profit.
 *
 * The Razorpay fee is what Razorpay itself reports (gatewayFees.service.js). It
 * arrives up to half an hour after delivery; until then the order is marked
 * `feePending` and its profit is before the fee.
 */

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_DAYS = 370;

const num = (value) => (Number.isFinite(Number(value)) ? Number(value) : 0);
const money = (value) => Math.round((num(value) + Number.EPSILON) * 100) / 100;

/** 'YYYY-MM-DD' to the UTC instant that day starts in India. */
const istDayStart = (value, name) => {
    const text = String(value || '').trim();
    const at = /^\d{4}-\d{2}-\d{2}$/.test(text) ? new Date(`${text}T00:00:00.000Z`) : null;
    if (!at || Number.isNaN(at.getTime()) || at.toISOString().slice(0, 10) !== text) {
        throw new ValidationError(`${name} must be a date like 2026-12-01`);
    }
    return new Date(at.getTime() - IST_OFFSET_MS);
};

const istDate = (value) => new Date(new Date(value).getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);

const receivedAs = (order) => {
    const method = String(order?.payment?.method || '').toLowerCase();
    if (method === 'cash') return 'Cash';
    if (method === 'razorpay_qr') return order?.payment?.status === 'paid' ? 'QR' : 'QR (not confirmed)';
    if (method === 'wallet') return 'Wallet';
    return method ? 'Online' : '';
};

export const toSalesRow = (order, transaction, restaurantName = '', gatewayFee = null) => {
    const pricing = order?.pricing || {};
    const bill = pricing.bill || {};
    const amounts = transaction?.amounts || null;

    const withoutTax = num(pricing.commissionableAmount ?? pricing.netItemAmount ?? pricing.subtotal);
    const inclusive = num(pricing.gstInclusiveItemAmount);
    // GST on the food alone: inside the price for an inclusive menu, on top otherwise.
    const foodTax = pricing.pricesIncludeGst && inclusive > 0
        ? num(pricing.subtotal) - withoutTax
        : withoutTax * num(pricing.gstRate) / 100;
    const keepsPackaging = !pricing.packagingMode || pricing.packagingMode === 'RESTAURANT';
    // Net of GST, plus that GST on orders where it was paid to the restaurant too.
    const packing = keepsPackaging
        ? num(pricing.netPackagingFee ?? pricing.packagingFee) + num(amounts?.restaurantPackagingGst)
        : 0;

    const tip = num(pricing.tip);
    const riderPay = amounts ? num(amounts.riderTotalPayout ?? amounts.riderShare) : null;
    const payVendor = amounts ? num(amounts.restaurantShare) : null;
    const profit = amounts ? num(amounts.platformNetProfit) : null;
    const feePending = !gatewayFee && paidThroughGateway(order.payment);
    const fee = num(gatewayFee?.fee);

    return {
        orderId: order.orderId || String(order._id),
        date: istDate(order.createdAt),
        vendor: restaurantName || 'Unknown',
        restaurantId: String(order.restaurantId || ''),
        billAmount: money(pricing.total),
        receivedAs: receivedAs(order),
        // What reaches the platform: the bill, less Razorpay's cut when it was online.
        received: feePending ? null : money(num(pricing.total) - fee),
        vendorBill: money(pricing.subtotal),
        withoutTax: money(withoutTax),
        tax: money(foodTax),
        commission: money(amounts?.restaurantCommission ?? pricing.restaurantCommission),
        payout: payVendor === null ? null : money(payVendor - packing),
        packing: money(packing),
        payVendor: payVendor === null ? null : money(payVendor),
        delivery: money(pricing.deliveryFee),
        platformFee: money(pricing.platformFee),
        platformGst: money(pricing.platformFeeGst ?? bill.platformFeeGst),
        discount: money(pricing.discount),
        discountByPlatform: pricing.discountFundedByPlatform === true,
        // The tip is inside the rider's payout and was never the platform's.
        earningBeforeRider: profit === null ? null : money(profit + riderPay - tip),
        riderPay: riderPay === null ? null : money(riderPay),
        razorpayFee: feePending ? null : money(fee),
        feePending,
        profit: profit === null ? null : money(profit - fee),
        // No ledger row: the order is listed, but has no payout or profit to show.
        missingLedger: !amounts,
    };
};

const TOTAL_FIELDS = [
    'billAmount', 'received', 'vendorBill', 'withoutTax', 'tax', 'commission', 'payout', 'packing', 'payVendor',
    'delivery', 'platformFee', 'platformGst', 'discount', 'earningBeforeRider', 'riderPay', 'razorpayFee', 'profit',
];

export const totalSalesRows = (rows) => Object.fromEntries(
    TOTAL_FIELDS.map((field) => [field, money(rows.reduce((sum, row) => sum + num(row[field]), 0))]),
);

export async function getSalesRegister(query = {}) {
    const from = istDayStart(query.from, 'from');
    const to = new Date(istDayStart(query.to, 'to').getTime() + DAY_MS);
    if (to <= from) throw new ValidationError('The end date is before the start date');
    if (to - from > MAX_DAYS * DAY_MS) throw new ValidationError('Choose a period of one year or less');

    const orders = await FoodOrder.find({
        orderStatus: 'delivered',
        createdAt: { $gte: from, $lt: to },
    })
        .select('orderId createdAt restaurantId pricing payment.method payment.status payment.razorpay.paymentId')
        .sort({ createdAt: 1 })
        .lean();

    const [transactions, restaurants, fees] = await Promise.all([
        FoodTransaction.find({ orderId: { $in: orders.map((o) => o._id) } }).select('orderId amounts').lean(),
        FoodRestaurant.find({ _id: { $in: orders.map((o) => o.restaurantId) } }).select('restaurantName').lean(),
        OrderGatewayFee.find({ orderId: { $in: orders.map((o) => o._id) } }).select('orderId fee').lean(),
    ]);
    const ledger = new Map(transactions.map((t) => [String(t.orderId), t]));
    const feeOf = new Map(fees.map((f) => [String(f.orderId), f]));
    const names = new Map(restaurants.map((r) => [String(r._id), r.restaurantName]));

    const rows = orders.map((order) =>
        toSalesRow(
            order,
            ledger.get(String(order._id)),
            names.get(String(order.restaurantId)),
            feeOf.get(String(order._id)),
        ));

    return { rows, totals: totalSalesRows(rows) };
}
