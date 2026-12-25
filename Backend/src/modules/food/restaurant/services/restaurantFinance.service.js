import mongoose from 'mongoose';
import { FoodOrder } from '../../orders/models/order.model.js';
import { FoodTransaction } from '../../orders/models/foodTransaction.model.js';
import { FoodRestaurant } from '../models/restaurant.model.js';
import { FoodRestaurantWithdrawal } from '../models/foodRestaurantWithdrawal.model.js';
import { getRestaurantWithdrawalSettings } from '../../admin/services/admin.service.js';
import { getRestaurantCommissionSnapshot } from '../../orders/services/foodTransaction.service.js';
import { COMMISSION_SOURCES } from '../../shared/commissionSchedule.js';
import { buildRestaurantPayoutBreakdown } from '../../shared/restaurantPayout.js';
import { effectiveGstPayout, PAY_FOOD_GST_TO_ALL_RESTAURANTS } from './gstPayout.service.js';

/**
 * The restaurant's side of one order, for the payouts screen: the food net of
 * GST, the GST on it (the platform pays that to the government, so it is not
 * in the payout), the restaurant's packing charge, the commission and the
 * payout. Commission and payout are the ledger's own figures, so the screen
 * shows exactly what is credited.
 */
const round2 = (n) => Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;
function restaurantSideOfOrder(tx, order) {
    const b = buildRestaurantPayoutBreakdown(order || {}, {
        packagingGstPaid: Number(tx?.amounts?.restaurantPackagingGst) || 0,
    });
    return {
        foodValue: b.taxableFoodValue,
        // The food as listed on the order (its items' total), what the order
        // screen shows at its top.
        listedFood: b.subTotal,
        gstOnFood: b.gstOnFood,
        pricesIncludeGst: b.pricesIncludeGst,
        packaging: b.packagingCharge,
        // GST paid to a GST-registered restaurant with the food (in `payout`).
        gstPaidToRestaurant: Number(tx?.amounts?.restaurantGstPassThrough) || 0,
    };
}

function toTwoDigitYearString(dateObj) {
    const y = String(dateObj.getFullYear());
    return y.slice(-2);
}

function monthShort(monthIndex) {
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    return months[monthIndex] || 'Jan';
}

function getFixedCurrentCycleWindow(now = new Date()) {
    const startDay = 15;
    
    let year = now.getFullYear();
    let month = now.getMonth();

    // If before start day, settlement belongs to previous month cycle.
    if (now.getDate() < startDay) {
        month = month - 1;
        if (month < 0) {
            month = 11;
            year -= 1;
        }
    }

    const start = new Date(year, month, startDay, 0, 0, 0, 0);
    // End should be either fixed 21 or now, let's make it more inclusive for "Current Cycle"
    // Users want to see their active earnings, so we extend it to 'now'
    const end = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);

    return {
        start,
        end,
        startMeta: { day: String(startDay), month: monthShort(month), year: toTwoDigitYearString(new Date(year, month, startDay)) },
        endMeta: { day: String(now.getDate()), month: monthShort(now.getMonth()), year: toTwoDigitYearString(now) }
    };
}

function parseISODateParam(v) {
    if (!v) return null;
    const s = String(v).trim();
    if (!s) return null;
    const d = new Date(s);
    if (Number.isNaN(d.getTime())) return null;
    d.setHours(0, 0, 0, 0);
    return d;
}

function parseISODateParamEnd(v) {
    if (!v) return null;
    const s = String(v).trim();
    if (!s) return null;
    const d = new Date(s);
    if (Number.isNaN(d.getTime())) return null;
    d.setHours(23, 59, 59, 999);
    return d;
}

/**
 * What a restaurant has earned and what has been paid or queued against it.
 *
 * Split out of getRestaurantFinance so the admin's withdrawal approval can
 * re-check the balance from the same arithmetic the restaurant sees. It needs
 * `unpaid` (earned - approved), which the clamped `available` figure cannot
 * give back: a restaurant over-queued by a race reads available 0 either way.
 */
export async function getRestaurantPayoutPosition(restaurantId) {
    const rid = new mongoose.Types.ObjectId(String(restaurantId));

    // Global estimated payout (all unsettled transactions)
    const allUnsettledTransactions = await FoodTransaction.find({
        restaurantId: rid,
        status: { $in: ['captured', 'authorized'] },
        'settlement.isRestaurantSettled': { $ne: true }
    }).select('amounts.restaurantShare').lean();

    const globalEstimatedPayout = allUnsettledTransactions.reduce(
        (sum, tx) => sum + (Number(tx.amounts?.restaurantShare) || 0),
        0
    );

    /*
     * Money already paid out has to stay deducted.
     *
     * globalEstimatedPayout above is every unsettled transaction the restaurant
     * has ever earned on -- nothing marks a transaction settled, so it only
     * grows. Deducting pending requests alone meant the balance dropped while a
     * request sat in the queue and sprang back the moment an admin approved it:
     * a restaurant paid Rs 3000 saw Rs 3000 available again and could request
     * the same earnings indefinitely.
     *
     * Rejected requests are correctly excluded -- no money left, so nothing is
     * owed against them. This mirrors deliveryFinance.service.js, which has
     * always subtracted approved and pending separately.
     */
    const status = { $toLower: { $trim: { input: '$status' } } };
    const withdrawalsAgg = await FoodRestaurantWithdrawal.aggregate([
        { $match: { restaurantId: rid } },
        {
            $group: {
                _id: null,
                pending: { $sum: { $cond: [{ $eq: [status, 'pending'] }, '$amount', 0] } },
                approved: { $sum: { $cond: [{ $eq: [status, 'approved'] }, '$amount', 0] } },
            }
        }
    ]);
    const pending = Number(withdrawalsAgg?.[0]?.pending || 0);
    const approved = Number(withdrawalsAgg?.[0]?.approved || 0);
    const round2 = (n) => Math.round(n * 100) / 100;

    return {
        earned: round2(globalEstimatedPayout),
        pending: round2(pending),
        approved: round2(approved),
        available: Math.max(0, globalEstimatedPayout - pending - approved),
        unpaid: round2(globalEstimatedPayout - approved),
    };
}

export async function getRestaurantFinance(restaurantId, query = {}) {
    if (!restaurantId || !mongoose.Types.ObjectId.isValid(restaurantId)) return null;
    const rid = new mongoose.Types.ObjectId(restaurantId);

    // Fetch restaurant profile for header display.
    const restaurant = await FoodRestaurant.findById(rid)
        .select('restaurantName addressLine1 addressLine2 area city state pincode location gstPayout gstRegistered gstNumber')
        .lean();

    const address =
        restaurant?.location?.formattedAddress ||
        (restaurant?.addressLine1
            ? [restaurant.addressLine1, restaurant.addressLine2, restaurant.area].filter(Boolean).join(', ')
            : restaurant?.addressLine1 || '');

    /*
     * "This cycle" is the payout cycle (services/payoutCycle.service.js: 1-10,
     * 11-20, 21-end with 10 days), the same blocks the automatic withdrawal
     * closes. It used to run from the 15th of each month, which matched
     * nothing.
     */
    const nowWindow = await (async () => {
        try {
            const { loadPayoutCycleSettings, cycleContaining } = await import('./payoutCycle.service.js');
            const { cycleDays } = await loadPayoutCycleSettings();
            const c = cycleContaining(new Date(), cycleDays);
            const yy = String(c.start.getUTCFullYear()).slice(-2);
            return {
                start: c.start,
                end: c.end,
                startMeta: { ...c.startLabel, year: yy },
                endMeta: { ...c.endLabel, year: yy },
            };
        } catch {
            return getFixedCurrentCycleWindow(new Date());
        }
    })();

    // Current cycle: sum ledger payouts in the fixed window.
    const currentTransactions = await FoodTransaction.find({
        restaurantId: rid,
        status: { $in: ['captured', 'authorized'] },
        createdAt: { $gte: nowWindow.start, $lte: nowWindow.end }
    })
        .populate('orderId', 'orderId createdAt items pricing deliveryState orderStatus')
        .sort({ createdAt: -1 })
        .lean();

    const currentCycleOrders = currentTransactions.map((tx) => {
        const order = tx.orderId || {};
        const items = Array.isArray(order.items) ? order.items : [];
        const foodNames = items.map((it) => it?.name).filter(Boolean).join(', ');
        const orderTotalExclTax = Math.max(
            0,
            Number(order?.pricing?.total ?? 0) - Number(order?.pricing?.tax ?? 0) || 0
        );
        return {
            orderId: order?.orderId || tx.orderReadableId,
            createdAt: tx.createdAt,
            items,
            foodNames,
            orderTotal: orderTotalExclTax,
            // The restaurant's own bill, under the key the restaurant app shows
            // as the order's amount: the food total, the same figure the order
            // screen shows at its top. The customer's whole bill (delivery,
            // platform fee, all taxes) was shown here and matched nothing.
            totalAmount: buildRestaurantPayoutBreakdown(order || {}).subTotal,
            customerPaid: tx.amounts?.totalCustomerPaid || 0,
            payout: tx.amounts?.restaurantShare || 0,
            commission: tx.amounts?.restaurantCommission || 0,
            ...restaurantSideOfOrder(tx, order),
            paymentMethod: tx.paymentMethod || order?.payment?.method,
            orderStatus: order?.orderStatus || order?.deliveryState?.currentPhase || order?.deliveryState?.status,
            status: tx.status
        };
    });

    const currentCycleEstimatedPayout = currentCycleOrders.reduce(
        (sum, o) => sum + (Number(o.payout) || 0),
        0
    );

    // Counted from the same set getRestaurantPayoutPosition sums, so the
    // order count and the money it explains can never disagree.
    const allUnsettledOrderCount = await FoodTransaction.countDocuments({
        restaurantId: rid,
        status: { $in: ['captured', 'authorized'] },
        'settlement.isRestaurantSettled': { $ne: true },
    });

    const {
        earned: lifetimeEarnings,
        approved: totalApprovedWithdrawals,
        available: availableBalance,
        unpaid: unpaidBalance,
    } = await getRestaurantPayoutPosition(rid);
    // Every payment Quick Drop made: settlement payments and older approved
    // withdrawals are both recorded as approved withdrawals.
    const paymentsReceived = (await FoodRestaurantWithdrawal.find({ restaurantId: rid, status: 'approved' })
        .select('amount processedAt createdAt transactionId paymentMethod adminNote autoCycleLabel')
        .sort({ processedAt: -1, createdAt: -1 })
        .limit(50)
        .lean()).map((w) => {
            const fromSettlement = /^Settlement (\S+)(?: \(([^)]*)\))?/.exec(String(w.adminNote || ''));
            return {
                id: String(w._id),
                amount: w.amount,
                paidOn: w.processedAt || w.createdAt,
                reference: w.transactionId || '',
                mode: w.paymentMethod || '',
                settlementNo: fromSettlement?.[1] || '',
                period: fromSettlement?.[2] || w.autoCycleLabel || '',
            };
        });
    const withdrawalSettings = await getRestaurantWithdrawalSettings();
    const minimumWithdrawalAmount = Number(withdrawalSettings?.minimumWithdrawalAmount) || 0;

    // The rate new orders are charged, so the owner knows before the payout --
    // no live order to resolve it against here, so a bare {restaurantId} snapshot
    // stands in, same as the rate-preview usage this snapshot function already
    // supports (see its own comment on monetizationMode).
    const commissionSnapshot = await getRestaurantCommissionSnapshot({
        pricing: {},
        restaurantId: rid,
    }).catch(() => null);
    const commission = commissionSnapshot
        ? {
            type: commissionSnapshot.commissionType,
            value: commissionSnapshot.commissionValue,
            // The app only distinguishes "own" (this shop's own rate) from
            // everything else, which it labels as the platform standard.
            source:
                commissionSnapshot.commissionSource === COMMISSION_SOURCES.RESTAURANT_DEFAULT ||
                commissionSnapshot.commissionSource === COMMISSION_SOURCES.SCHEDULE_RESTAURANT
                    ? 'own'
                    : commissionSnapshot.commissionSource === COMMISSION_SOURCES.NONE
                        ? 'none'
                        : 'default',
        }
        : { type: 'percentage', value: 0, source: 'none' };

    const currentCycle = {
        start: { ...nowWindow.startMeta },
        end: { ...nowWindow.endMeta },
        totalEarnings: currentCycleEstimatedPayout, // We still show current cycle earnings label
        // Everything unsettled, ever -- which is what netAvailable below is
        // derived from. Without it the app shows a balance with no earnings
        // to account for it whenever the money was earned in an earlier
        // cycle, and a seller cannot tell a stale figure from a real one.
        lifetimeEarnings,
        lifetimeOrdersCounted: allUnsettledOrderCount,
        // Money actually paid out, not money queued for payout -- those are
        // opposite things and this line is labelled "withdrawn".
        totalWithdrawn: totalApprovedWithdrawals,
        estimatedPayout: availableBalance,
        // Same figure under the name quick-commerce uses, because the one
        // seller app reads both and must not get 0 from whichever module
        // happens to be serving it.
        withdrawableBalance: availableBalance,
        netAvailable: availableBalance,
        minimumWithdrawalAmount,
        totalOrders: currentCycleOrders.length,
        payoutDate: null,
        orders: currentCycleOrders
    };

    // Invoice Summary (derived from current cycle or broader if needed)
    const invoiceSummary = {
        count: currentCycleOrders.length,
        /*
         * The three boxes the restaurant app shows are the restaurant's own
         * bill: Subtotal is its food as listed, Taxes the GST on that food,
         * Gross the two together (for a restaurant whose prices include GST
         * the tax is already inside, so Gross = Subtotal). They held the
         * customer's whole bill before (delivery, platform fee, every tax),
         * which is not the restaurant's. What it is paid is `payout` below.
         */
        subtotal: round2(currentCycleOrders.reduce((sum, o) => sum + (Number(o.listedFood) || 0), 0)),
        taxes: round2(currentCycleOrders.reduce((sum, o) => sum + (Number(o.gstOnFood) || 0), 0)),
        gross: round2(currentCycleOrders.reduce((sum, o) => sum + (Number(o.listedFood) || 0) + (o.pricesIncludeGst ? 0 : (Number(o.gstOnFood) || 0)), 0)),
        // The restaurant's side in full: food sales net of GST, the GST on them, commission and
        // payout. foodSales + packaging - commission - restaurant coupons = payout.
        foodSales: round2(currentCycleOrders.reduce((sum, o) => sum + (Number(o.foodValue) || 0), 0)),
        gstOnFood: round2(currentCycleOrders.reduce((sum, o) => sum + (Number(o.gstOnFood) || 0), 0)),
        packaging: round2(currentCycleOrders.reduce((sum, o) => sum + (Number(o.packaging) || 0), 0)),
        commission: round2(currentCycleOrders.reduce((sum, o) => sum + (Number(o.commission) || 0), 0)),
        payout: round2(currentCycleOrders.reduce((sum, o) => sum + (Number(o.payout) || 0), 0)),
        // The part of gstOnFood paid to the restaurant (GST-registered) rather
        // than remitted by the platform. foodSales + packaging - commission
        // + gstPaidToYou - restaurant coupons = payout.
        gstPaidToYou: round2(currentCycleOrders.reduce((sum, o) => sum + (Number(o.gstPaidToRestaurant) || 0), 0))
    };

    // Past cycles: build from provided startDate/endDate query.
    const startDate = parseISODateParam(query.startDate);
    const endDate = parseISODateParamEnd(query.endDate);

    let pastCyclesResult = { orders: [], totalOrders: 0 };
    if (startDate && endDate) {
        const pastTransactions = await FoodTransaction.find({
            restaurantId: rid,
            status: { $in: ['captured', 'authorized'] },
            createdAt: { $gte: startDate, $lte: endDate }
        })
            .populate('orderId', 'orderId createdAt items pricing deliveryState orderStatus')
            .sort({ createdAt: -1 })
            .lean();

        const pastCycleOrders = pastTransactions.map((tx) => {
            const order = tx.orderId || {};
            const items = Array.isArray(order.items) ? order.items : [];
            const foodNames = items.map((it) => it?.name).filter(Boolean).join(', ');
            const orderTotalExclTax = Math.max(
                0,
                Number(order?.pricing?.total ?? 0) - Number(order?.pricing?.tax ?? 0) || 0
            );

            return {
                orderId: order?.orderId || tx.orderReadableId,
                createdAt: tx.createdAt,
                items,
                foodNames,
                orderTotal: orderTotalExclTax,
                totalAmount: buildRestaurantPayoutBreakdown(order || {}).subTotal,
                customerPaid: tx.amounts?.totalCustomerPaid || 0,
                payout: tx.amounts?.restaurantShare || 0,
                commission: tx.amounts?.restaurantCommission || 0,
                ...restaurantSideOfOrder(tx, order),
                paymentMethod: tx.paymentMethod || order?.payment?.method,
                orderStatus: order?.orderStatus || order?.deliveryState?.currentPhase || order?.deliveryState?.status,
                status: tx.status
            };
        });

        pastCyclesResult = {
            orders: pastCycleOrders,
            totalOrders: pastCycleOrders.length
        };
    }

    return {
        restaurant: {
            name: restaurant?.restaurantName || '',
            restaurantId: restaurant?._id ? `REST${restaurant._id.toString().slice(-6).padStart(6, '0')}` : 'N/A',
            address,
            // Who pays the GST on this restaurant's food on new orders (admin's choice).
            gstPayout: PAY_FOOD_GST_TO_ALL_RESTAURANTS ? 'restaurant' : restaurant ? effectiveGstPayout(restaurant) : 'platform'
        },
        // `wallet` is what the seller app parses; `currentCycle` is what this
        // module has always sent. One object, both names -- exactly the pairing
        // the quick-commerce service already publishes, and without it a food
        // seller was shown a zero balance they could not withdraw.
        wallet: currentCycle,
        currentCycle,
        // Total / Paid / Outstanding for the restaurant dashboard. The admin settles
        // what is owed; a restaurant may also ask for it (withdrawal.controller.js).
        payoutSummary: {
            totalPayable: lifetimeEarnings,
            paid: totalApprovedWithdrawals,
            outstanding: Math.max(0, Math.round((Number(unpaidBalance) || 0) * 100) / 100),
            withdrawalsEnabled: true,
        },
        paymentsReceived,
        invoiceSummary,
        pastCycles: pastCyclesResult,
        commission
    };
}

