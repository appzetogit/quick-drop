import { FoodOrder } from '../../orders/models/order.model.js';
import { OrderGatewayFee } from '../../orders/models/orderGatewayFee.model.js';
import { getRazorpayInstance } from '../../orders/helpers/razorpay.helper.js';
import { logger } from '../../../../utils/logger.js';

/**
 * Looks up the fee Razorpay charged on each online order and stores it for the
 * sales register. Reads from Razorpay only; it never creates, captures or
 * refunds anything, and no checkout or delivery step waits on it.
 */

const ONLINE_METHODS = ['razorpay', 'razorpay_qr'];
const LOOKBACK_DAYS = 14;
const rupees = (paise) => Math.round(Number(paise) || 0) / 100;

/** Whether money for this order went through Razorpay, so a fee is due. */
export const paidThroughGateway = (payment) =>
    Boolean(payment?.razorpay?.paymentId)
    || (ONLINE_METHODS.includes(payment?.method) && payment?.status === 'paid');

/** Every Razorpay payment made for an order, once each. */
async function paymentsOf(razorpay, payment) {
    const found = [];
    const paymentId = payment?.razorpay?.paymentId;
    if (paymentId) {
        found.push(await razorpay.payments.fetch(String(paymentId)));
    } else if (payment?.razorpay?.orderId && payment?.method === 'razorpay') {
        found.push(...((await razorpay.orders.fetchPayments(String(payment.razorpay.orderId)))?.items || []));
    }
    const qr = payment?.qr || {};
    for (const qrId of new Set([qr.qrId, ...(qr.previousQrIds || [])].filter((id) => String(id || '').startsWith('qr_')))) {
        found.push(...((await razorpay.qrCode.fetchAllPayments(String(qrId)))?.items || []));
    }
    return [...new Map(found.filter((p) => p?.id).map((p) => [p.id, p])).values()];
}

/** Adds the payments up, or null while Razorpay has no final fee for one of them. */
export const summarisePayments = (payments = []) => {
    // A refunded payment was still captured first, and Razorpay keeps that fee.
    const captured = payments.filter((p) => ['captured', 'refunded'].includes(String(p?.status)));
    if (!captured.length || captured.some((p) => p.fee === null || p.fee === undefined)) return null;
    const sum = (key) => captured.reduce((total, p) => total + (Number(p[key]) || 0), 0);
    return {
        paymentIds: captured.map((p) => p.id),
        amount: rupees(sum('amount')),
        fee: rupees(sum('fee')),
        gst: rupees(sum('tax')),
    };
};

/**
 * Stores the fee for delivered online orders that have none yet.
 * The scheduled run looks back two weeks; `since: null` covers every order.
 */
export async function syncGatewayFees({ since = new Date(Date.now() - LOOKBACK_DAYS * 24 * 60 * 60 * 1000), dryRun = false } = {}) {
    const result = { checked: 0, saved: 0, waiting: [], failed: [], rows: [] };
    const razorpay = getRazorpayInstance();
    if (!razorpay) return { ...result, skipped: 'Razorpay is not configured' };

    const orders = await FoodOrder.find({
        orderStatus: 'delivered',
        ...(since ? { createdAt: { $gte: since } } : {}),
        $or: [
            { 'payment.razorpay.paymentId': { $nin: [null, ''] } },
            { 'payment.method': { $in: ONLINE_METHODS }, 'payment.status': 'paid' },
        ],
    }).select('orderId payment').sort({ createdAt: 1 }).lean();
    const known = new Set((await OrderGatewayFee.find({ orderId: { $in: orders.map((o) => o._id) } })
        .select('orderId').lean()).map((row) => String(row.orderId)));

    for (const order of orders.filter((o) => !known.has(String(o._id)))) {
        result.checked += 1;
        try {
            const fee = summarisePayments(await paymentsOf(razorpay, order.payment));
            if (!fee) {
                result.waiting.push(order.orderId);
                continue;
            }
            if (dryRun) {
                result.rows.push({ orderId: order.orderId, ...fee });
            } else {
                await OrderGatewayFee.updateOne({ orderId: order._id }, { $set: fee }, { upsert: true, runValidators: true });
            }
            result.saved += 1;
        } catch (err) {
            // One bad lookup must not stop the rest; the next run tries it again.
            const message = err?.error?.description || err?.message || 'lookup failed';
            result.failed.push(`${order.orderId}: ${message}`);
        }
    }
    if (result.failed.length) {
        logger.warn(`[gateway-fees] ${result.failed.length} lookups failed, will retry: ${result.failed.slice(0, 3).join('; ')}`);
    }
    return result;
}
