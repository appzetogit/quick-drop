import { safeRiderZoneFilter } from '../../../../core/zones/riderZones.js';
import mongoose from 'mongoose';
import { referralSettingsFor } from '../../../../core/referral/referralSettings.service.js';
import { zoneMatchFrom } from '../../../../core/admin/adminZoneScope.js';
import { shouldAutoMark99, crossedInto99Cap } from '../../shared/ninetyNineStore.js';
import { resolveSeedOtherPriceForRestaurant } from '../../shared/otherPlatformSeed.service.js';
import { getNinetyNineCap } from '../../shared/ninetyNineStoreCap.js';
import { ValidationError } from '../../../../core/auth/errors.js';
import { logger } from '../../../../utils/logger.js';
import { FoodRestaurant } from '../../restaurant/models/restaurant.model.js';
import { FoodDeliveryPartner } from '../../delivery/models/deliveryPartner.model.js';
import { DeliverySupportTicket } from '../../delivery/models/supportTicket.model.js';
import { FoodZone } from '../models/zone.model.js';
import { FoodCategory } from '../models/category.model.js';
import { FoodItem } from '../models/food.model.js';
import { FoodOffer } from '../models/offer.model.js';
import { FoodOfferUsage } from '../models/offerUsage.model.js';
import { DeliveryBonusTransaction } from '../models/deliveryBonusTransaction.model.js';
import { FoodEarningAddon } from '../models/earningAddon.model.js';
import { normalizeAvailabilityScheduleInput } from '../../shared/itemAvailability.js';
import { invalidateOrderQuantityCeilingCache } from '../../shared/orderQuantityCeiling.js';
import { FoodCommissionSchedule } from '../models/commissionSchedule.model.js';
import { normalizeScheduleInput } from '../../shared/commissionSchedule.js';
import { invalidateCommissionScheduleCache } from '../../orders/services/foodTransaction.service.js';
import { resolveItemPricingForWrite, resolveItemDisplayPricing } from '../../shared/itemDiscountPricing.js';
import { rebaseFormulationFields } from '../../shared/formulationPricing.js';
import { normalizeItemOtherPriceInput } from '../../shared/otherPlatformPricing.js';
import { FoodEarningAddonHistory } from '../models/earningAddonHistory.model.js';
import { FoodRestaurantCommission } from '../models/restaurantCommission.model.js';
import { FoodDeliveryCommissionRule } from '../models/deliveryCommissionRule.model.js';
import { FoodDeliverySurgeZone } from '../models/deliverySurgeZone.model.js';
import { FoodFeeSettings } from '../models/feeSettings.model.js';
import { FeedbackExperience } from '../models/feedbackExperience.model.js';
import { FoodUser } from '../../../../core/users/user.model.js';
import { FoodRefreshToken } from '../../../../core/refreshTokens/refreshToken.model.js';
import { FoodDeliveryCashLimit } from '../models/deliveryCashLimit.model.js';
import { FoodRestaurantWithdrawalSetting } from '../models/restaurantWithdrawalSetting.model.js';
import { FoodDeliveryEmergencyHelp } from '../models/deliveryEmergencyHelp.model.js';
import { FoodReferralSettings } from '../models/referralSettings.model.js';
import { FoodReferralLog } from '../models/referralLog.model.js';
import { FoodSafetyEmergencyReport } from '../models/safetyEmergencyReport.model.js';
import { FoodAddon } from '../../restaurant/models/foodAddon.model.js';
import { FoodSupportTicket } from '../../user/models/supportTicket.model.js';
import { FoodRestaurantSupportTicket } from '../../restaurant/models/supportTicket.model.js';
import { FoodOrder } from '../../orders/models/order.model.js';
import { FoodTransaction } from '../../orders/models/foodTransaction.model.js';
import { FoodRestaurantWithdrawal } from '../../restaurant/models/foodRestaurantWithdrawal.model.js';
import { FoodDeliveryWithdrawal } from '../../delivery/models/foodDeliveryWithdrawal.model.js';
import { FoodDeliveryWallet } from '../../delivery/models/deliveryWallet.model.js';
import { FoodDeliveryCashDeposit } from '../../delivery/models/foodDeliveryCashDeposit.model.js';
import {
    backfillLegacyCategoryWorkflow,
    categoryAllowsFoodType,
    categoryNameKey,
    normalizeCategoryFoodTypeScope,
    categoryAllowedForPureVeg,
    pureVegAllowsFoodType,
    serializeCategoryForResponse
} from '../../shared/categoryWorkflow.js';
import {
    extractRawFoodVariants,
    getFoodDisplayPrice,
    hasFoodVariants,
    normalizeFoodVariantsInput,
    serializeFoodVariants
} from './foodVariant.service.js';

const parseBooleanLike = (value, fieldName) => {
    if (typeof value === 'boolean') return value;
    if (typeof value === 'string') {
        const normalized = value.trim().toLowerCase();
        if (['true', '1', 'yes', 'y', 'on', 'active'].includes(normalized)) return true;
        if (['false', '0', 'no', 'n', 'off', 'inactive'].includes(normalized)) return false;
    }
    throw new ValidationError(`${fieldName} must be a boolean`);
};

const toFiniteNumber = (value) => {
    if (value === null || value === undefined || value === '') return null;
    const num = typeof value === 'number' ? value : Number(String(value).trim());
    return Number.isFinite(num) ? num : null;
};

const normalizeRestaurantTime = (value) => {
    const raw = String(value || '').trim();
    if (!raw) return '';

    const toHHMM = (hour, minute) => {
        const h = Number(hour);
        const m = Number(minute);
        if (!Number.isFinite(h) || !Number.isFinite(m)) return '';
        if (h < 0 || h > 23 || m < 0 || m > 59) return '';
        return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
    };

    const hhmm = raw.match(/^(\d{1,2}):(\d{2})$/);
    if (hhmm) return toHHMM(hhmm[1], hhmm[2]);

    const ampm = raw.match(/^(\d{1,2}):(\d{2})\s*([AaPp][Mm])$/);
    if (ampm) {
        let hour = Number(ampm[1]);
        const minute = Number(ampm[2]);
        const period = ampm[3].toUpperCase();
        if (!Number.isFinite(hour) || !Number.isFinite(minute)) return '';
        if (hour < 1 || hour > 12 || minute < 0 || minute > 59) return '';
        if (period === 'AM') hour = hour === 12 ? 0 : hour;
        if (period === 'PM') hour = hour === 12 ? 12 : hour + 12;
        return toHHMM(hour, minute);
    }

    const parsed = new Date(raw);
    if (!Number.isNaN(parsed.getTime())) {
        return toHHMM(parsed.getHours(), parsed.getMinutes());
    }

    return '';
};

const timeToMinutes = (value) => {
    const normalized = normalizeRestaurantTime(value);
    if (!normalized) return null;
    const [h, m] = normalized.split(':').map(Number);
    if (!Number.isFinite(h) || !Number.isFinite(m)) return null;
    return h * 60 + m;
};

const validateOpeningClosingTimes = (openingTime, closingTime) => {
    const open = timeToMinutes(openingTime);
    const close = timeToMinutes(closingTime);
    if (open === null || close === null) return;
    if (open === close) {
        throw new ValidationError('Opening time and closing time cannot be same');
    }
    if (close < open) {
        throw new ValidationError('Closing time cannot be less than opening time');
    }
};

export async function getRestaurantComplaints(query = {}) {
    const limit = Math.min(Math.max(parseInt(query.limit, 10) || 50, 1), 500);
    const page = Math.max(parseInt(query.page, 10) || 1, 1);
    const skip = (page - 1) * limit;

    const filter = { type: 'order' };
    if (query.status && query.status !== 'all') filter.status = query.status;
    if (query.complaintType && query.complaintType !== 'all') filter.issueType = query.complaintType;
    if (query.restaurantId && mongoose.Types.ObjectId.isValid(query.restaurantId)) {
        filter.restaurantId = new mongoose.Types.ObjectId(query.restaurantId);
    }
    if (query.search) {
        const searchRegex = { $regex: query.search, $options: 'i' };
        const restaurantIds = await FoodRestaurant.find({ restaurantName: searchRegex }).select('_id').lean();
        const userIds = await FoodUser.find({ name: searchRegex }).select('_id').lean();
        const orderIds = await FoodOrder.find({ orderId: searchRegex }).select('_id').lean();

        filter.$or = [
            { restaurantId: { $in: restaurantIds.map(r => r._id) } },
            { userId: { $in: userIds.map(u => u._id) } },
            { orderId: { $in: orderIds.map(o => o._id) } },
            { description: searchRegex },
            { issueType: searchRegex }
        ];
    }
    const fromDate = query.fromDate || query.startDate;
    const toDate = query.toDate || query.endDate;
    if (fromDate && toDate) {
        filter.createdAt = { $gte: new Date(fromDate), $lte: new Date(toDate) };
    }

    const [complaints, total] = await Promise.all([
        FoodSupportTicket.find(filter)
            .populate('userId', 'name phone profileImage')
            .populate('restaurantId', 'restaurantName profileImage area city')
            .populate('orderId', 'orderId orderStatus pricing createdAt')
            .sort({ createdAt: -1 })
            .skip(skip)
            .limit(limit)
            .lean(),
        FoodSupportTicket.countDocuments(filter)
    ]);

    return { complaints, total, page, limit };
}

export async function globalSearch(query = '') {
    const term = String(query).trim();
    if (!term) return [];
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = { $regex: escaped, $options: 'i' };

    const [orders, users, restaurants, items, categories, addons] = await Promise.all([
        FoodOrder.find({
            $or: [{ orderId: regex }, { orderStatus: regex }]
        })
            .limit(5)
            .select('orderId orderStatus createdAt')
            .lean(),
        FoodUser.find({
            $or: [{ name: regex }, { email: regex }, { phone: regex }],
            role: 'USER'
        })
            .limit(5)
            .select('name email phone')
            .lean(),
        FoodRestaurant.find({
            $or: [{ restaurantName: regex }, { ownerName: regex }, { city: regex }]
        })
            .limit(5)
            .select('restaurantName city area status')
            .lean(),
        FoodItem.find({
            $or: [{ name: regex }, { description: regex }]
        })
            .limit(5)
            .select('name description price')
            .lean(),
        FoodCategory.find({ name: regex })
            .limit(3)
            .select('name image')
            .lean(),
        FoodAddon.find({ name: regex })
            .limit(3)
            .select('name price')
            .lean()
    ]);

    const results = [];

    orders.forEach(o => results.push({
        id: o._id,
        type: 'Order',
        title: `#${o.orderId}`,
        description: `Status: ${o.orderStatus}`,
        path: `/admin/food/orders/all?orderId=${o._id}`
    }));

    users.forEach(u => results.push({
        id: u._id,
        type: 'User',
        title: u.name || 'Unnamed',
        description: `${u.email || u.phone || ''}`,
        path: `/admin/food/customers?userId=${u._id}`
    }));

    restaurants.forEach(r => results.push({
        id: r._id,
        type: 'Restaurant',
        title: r.restaurantName,
        description: `${r.area || ''}, ${r.city || ''} (${r.status})`,
        path: `/admin/food/restaurants?restaurantId=${r._id}`
    }));

    items.forEach(i => results.push({
        id: i._id,
        type: 'Product',
        title: i.name,
        description: `Price: ₹${i.price}`,
        path: `/admin/food/foods?productId=${i._id}`
    }));

    categories.forEach(c => results.push({
        id: c._id,
        type: 'Category',
        title: c.name,
        description: 'Menu Category',
        path: `/admin/food/categories`
    }));

    addons.forEach(a => results.push({
        id: a._id,
        type: 'Addon',
        title: a.name,
        description: `Price: ₹${a.price}`,
        path: `/admin/food/addons`
    }));

    return results;
}

export async function updateRestaurantComplaint(id, updateData) {
    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
        throw new ValidationError('Invalid complaint ID');
    }
    const update = {};
    if (updateData.status) update.status = updateData.status;
    if (updateData.adminResponse !== undefined) update.adminResponse = updateData.adminResponse;

    const updated = await FoodSupportTicket.findByIdAndUpdate(
        id,
        { $set: update },
        { new: true }
    ).lean();

    if (!updated) throw new ValidationError('Complaint not found');
    return updated;
}

export async function getRestaurants(query) {
    const limit = Math.min(Math.max(parseInt(query.limit, 10) || 100, 1), 1000);
    const page = Math.max(parseInt(query.page, 10) || 1, 1);
    const skip = (page - 1) * limit;
    const status = query.status;
    const filter = {};
    if (status && ['pending', 'approved', 'rejected'].includes(status)) {
        filter.status = status;
    }
    const zoneMatch = zoneMatchFrom(query);
    if (zoneMatch) filter.zoneId = zoneMatch;
    const [restaurants, total] = await Promise.all([
        FoodRestaurant.find(filter)
            .sort({ createdAt: -1 })
            .skip(skip)
            .limit(limit)
            // isAcceptingOrders is the operational on/off the list toggles. Left
            // out, the panel had nothing real to read and showed every outlet as
            // active whatever its true state.
            .select('restaurantName slug location area city status isAcceptingOrders ownerName ownerPhone zoneId profileImage coverImages menuImages priceIncludesGst')
            .populate('zoneId', 'name zoneName')
            .lean(),
        FoodRestaurant.countDocuments(filter)
    ]);
    return { restaurants, total, page, limit };
}

const CANCELLED_ORDER_STATUSES = ['cancelled_by_user', 'cancelled_by_restaurant', 'cancelled_by_admin'];
const PENDING_ORDER_STATUSES = ['created', 'confirmed', 'preparing', 'ready_for_pickup', 'picked_up'];

const getDateRangeByPeriod = (periodRaw) => {
    const period = String(periodRaw || 'overall').trim().toLowerCase();
    if (!period || period === 'overall' || period === 'all') return null;

    const now = new Date();
    const start = new Date(now);
    const end = new Date(now);

    if (period === 'today') {
        start.setHours(0, 0, 0, 0);
        end.setHours(23, 59, 59, 999);
        return { start, end };
    }

    if (period === 'week') {
        start.setHours(0, 0, 0, 0);
        start.setDate(start.getDate() - start.getDay());
        end.setTime(start.getTime());
        end.setDate(start.getDate() + 6);
        end.setHours(23, 59, 59, 999);
        return { start, end };
    }

    if (period === 'month') {
        const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
        const monthEnd = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999);
        return { start: monthStart, end: monthEnd };
    }

    if (period === 'year') {
        const yearStart = new Date(now.getFullYear(), 0, 1);
        const yearEnd = new Date(now.getFullYear(), 11, 31, 23, 59, 59, 999);
        return { start: yearStart, end: yearEnd };
    }

    return null;
};

const formatMonthShort = (year, monthIndex) =>
    new Date(year, monthIndex, 1).toLocaleString('en-IN', { month: 'short' });

export async function getDashboardStats(query = {}) {
    const periodRange = getDateRangeByPeriod(query.period);
    // The asked zone, or a zone-limited sub-admin's zones ($in), or none.
    const zoneId = zoneMatchFrom(query);

    const orderMatch = {
        $or: [
            { "payment.method": { $in: ["cash", "wallet"] } },
            { "payment.status": { $in: ["paid", "authorized", "captured", "settled", "refunded"] } },
        ],
    };
    if (periodRange) {
        orderMatch.createdAt = { $gte: periodRange.start, $lte: periodRange.end };
    }
    if (zoneId) {
        orderMatch.zoneId = zoneId;
    }

    const restaurantMatch = {};
    if (zoneId) {
        restaurantMatch.zoneId = zoneId;
    }

    const zoneRestaurantIds = zoneId
        ? await FoodRestaurant.find({ zoneId }).distinct('_id')
        : null;
    const zoneScopedRestaurantMatch = zoneId
        ? { restaurantId: { $in: zoneRestaurantIds || [] } }
        : {};

    const [
        orderTotalsAgg,
        monthlyAgg,
        restaurantsTotal,
        restaurantsPending,
        deliveryTotal,
        deliveryPending,
        foodsTotal,
        addonsTotal,
        customersTotal,
        recentPendingRestaurants,
        recentPendingDelivery,
        recentPendingOrders,
        recentDeliveredOrders,
        recentCancelledOrders,
        recentCustomers
    ] = await Promise.all([
        FoodOrder.aggregate([
            { $match: orderMatch },
            {
                $group: {
                    _id: null,
                    totalOrders: { $sum: 1 },
                    delivered: { $sum: { $cond: [{ $eq: ['$orderStatus', 'delivered'] }, 1, 0] } },
                    cancelled: {
                        $sum: {
                            $cond: [{ $in: ['$orderStatus', CANCELLED_ORDER_STATUSES] }, 1, 0]
                        }
                    },
                    pending: {
                        $sum: {
                            $cond: [{ $in: ['$orderStatus', PENDING_ORDER_STATUSES] }, 1, 0]
                        }
                    },
                    revenueTotal: { 
                        $sum: { 
                            $cond: [{ $eq: ['$orderStatus', 'delivered'] }, { $ifNull: ['$pricing.total', 0] }, 0] 
                        } 
                    },
                    commissionTotal: { 
                        $sum: { 
                            $cond: [{ $eq: ['$orderStatus', 'delivered'] }, { $ifNull: ['$pricing.restaurantCommission', 0] }, 0] 
                        } 
                    },
                    platformFeeTotal: { 
                        $sum: { 
                            $cond: [{ $eq: ['$orderStatus', 'delivered'] }, { $ifNull: ['$pricing.platformFee', 0] }, 0] 
                        } 
                    },
                    deliveryFeeTotal: { 
                        $sum: { 
                            $cond: [{ $eq: ['$orderStatus', 'delivered'] }, { $ifNull: ['$pricing.deliveryFee', 0] }, 0] 
                        } 
                    },
                    gstTotal: { 
                        $sum: { 
                            $cond: [{ $eq: ['$orderStatus', 'delivered'] }, { $ifNull: ['$pricing.tax', 0] }, 0] 
                        } 
                    },
                    adminNetProfit: { 
                        $sum: { 
                            $cond: [{ $eq: ['$orderStatus', 'delivered'] }, { $ifNull: ['$platformProfit', 0] }, 0] 
                        } 
                    }
                }
            }
        ]),
        FoodOrder.aggregate([
            {
                $match: {
                    ...orderMatch,
                    createdAt: {
                        $gte: new Date(new Date().getFullYear(), new Date().getMonth() - 11, 1),
                        $lte: new Date()
                    }
                }
            },
            {
                $group: {
                    _id: {
                        year: { $year: '$createdAt' },
                        month: { $month: '$createdAt' }
                    },
                    orders: { $sum: 1 },
                    revenue: { 
                        $sum: { 
                            $cond: [{ $eq: ['$orderStatus', 'delivered'] }, { $ifNull: ['$pricing.total', 0] }, 0] 
                        } 
                    },
                    commission: {
                        $sum: {
                            $cond: [
                                { $eq: ['$orderStatus', 'delivered'] },
                                { $ifNull: ['$platformProfit', { $ifNull: ['$pricing.platformFee', 0] }] },
                                0
                            ]
                        }
                    }
                }
            },
            { $sort: { '_id.year': 1, '_id.month': 1 } }
        ]),
        FoodRestaurant.countDocuments({ ...restaurantMatch, status: 'approved' }),
        FoodRestaurant.countDocuments({ ...restaurantMatch, status: 'pending' }),
        FoodDeliveryPartner.countDocuments({ status: 'approved' }),
        FoodDeliveryPartner.countDocuments({ status: 'pending' }),
        FoodItem.countDocuments({ approvalStatus: 'approved', ...zoneScopedRestaurantMatch }),
        FoodAddon.countDocuments({ approvalStatus: 'approved', isDeleted: { $ne: true }, ...zoneScopedRestaurantMatch }),
        zoneId
            ? FoodOrder.distinct('userId', { ...orderMatch, userId: { $ne: null } }).then((ids) => ids.length)
            : FoodUser.countDocuments({}),
        FoodRestaurant.find({ ...restaurantMatch, status: 'pending' }).sort({ createdAt: -1 }).limit(5).select('restaurantName createdAt').lean(),
        FoodDeliveryPartner.find({ status: 'pending' }).sort({ createdAt: -1 }).limit(5).select('name createdAt').lean(),
        FoodOrder.find({ 
            ...orderMatch,
            orderStatus: { $in: PENDING_ORDER_STATUSES },
        }).sort({ createdAt: -1 }).limit(5).select('orderId createdAt').lean(),
        FoodOrder.find({ ...orderMatch, orderStatus: 'delivered' }).sort({ updatedAt: -1 }).limit(5).select('orderId updatedAt').lean(),
        FoodOrder.find({ 
            ...orderMatch,
            orderStatus: { $in: CANCELLED_ORDER_STATUSES },
        }).sort({ updatedAt: -1 }).limit(5).select('orderId updatedAt').lean(),
        zoneId
            ? FoodOrder.aggregate([
                { $match: { ...orderMatch, userId: { $ne: null } } },
                { $sort: { createdAt: -1 } },
                {
                    $group: {
                        _id: '$userId',
                        createdAt: { $first: '$createdAt' }
                    }
                },
                { $sort: { createdAt: -1 } },
                { $limit: 5 },
                {
                    $lookup: {
                        from: 'users',
                        localField: '_id',
                        foreignField: '_id',
                        as: 'user'
                    }
                },
                { $unwind: '$user' },
                {
                    $project: {
                        _id: '$user._id',
                        name: '$user.name',
                        createdAt: 1
                    }
                }
            ])
            : FoodUser.find({}).sort({ createdAt: -1 }).limit(5).select('name createdAt').lean()
    ]);

    const liveSignals = [];
    
    (recentPendingRestaurants || []).forEach(r => {
        liveSignals.push({
            type: 'restaurant',
            title: 'New Restaurant Request',
            detail: `${r.restaurantName} is waiting for approval`,
            time: formatTimeAgo(r.createdAt),
            timestamp: r.createdAt
        });
    });

    (recentPendingDelivery || []).forEach(d => {
        liveSignals.push({
            type: 'delivery',
            title: 'New Delivery Partner',
            detail: `${d.name} requested to join`,
            time: formatTimeAgo(d.createdAt),
            timestamp: d.createdAt
        });
    });

    (recentPendingOrders || []).forEach(o => {
        liveSignals.push({
            type: 'order_pending',
            title: 'New Order Received',
            detail: `Order #${o.orderId} is pending`,
            time: formatTimeAgo(o.createdAt),
            timestamp: o.createdAt
        });
    });

    (recentDeliveredOrders || []).forEach(o => {
        liveSignals.push({
            type: 'order_delivered',
            title: 'Order Delivered',
            detail: `Order #${o.orderId} was successful`,
            time: formatTimeAgo(o.updatedAt),
            timestamp: o.updatedAt
        });
    });

    (recentCancelledOrders || []).forEach(o => {
        liveSignals.push({
            type: 'order_cancelled',
            title: 'Order Cancelled',
            detail: `Order #${o.orderId} was cancelled`,
            time: formatTimeAgo(o.updatedAt),
            timestamp: o.updatedAt
        });
    });

    (recentCustomers || []).forEach(c => {
        liveSignals.push({
            type: 'customer',
            title: 'New Customer',
            detail: `${c.name} just registered`,
            time: formatTimeAgo(c.createdAt),
            timestamp: c.createdAt
        });
    });

    // Sort by timestamp and take top 15
    liveSignals.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
    const finalLiveSignals = liveSignals.slice(0, 15);

    const totals = orderTotalsAgg?.[0] || {};

    const now = new Date();
    const monthlyMap = new Map(
        (monthlyAgg || []).map((row) => {
            const key = `${row._id?.year}-${row._id?.month}`;
            return [key, row];
        })
    );

    const monthlyData = [];
    for (let i = 11; i >= 0; i -= 1) {
        const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
        const year = d.getFullYear();
        const month = d.getMonth() + 1;
        const key = `${year}-${month}`;
        const row = monthlyMap.get(key);
        monthlyData.push({
            month: formatMonthShort(year, month - 1),
            orders: Number(row?.orders || 0),
            revenue: Number(row?.revenue || 0),
            commission: Number(row?.commission || 0)
        });
    }

    return {
        orders: {
            total: Number(totals.totalOrders || 0),
            byStatus: {
                delivered: Number(totals.delivered || 0),
                cancelled: Number(totals.cancelled || 0),
                pending: Number(totals.pending || 0)
            }
        },
        revenue: { total: Number(totals.revenueTotal || 0) },
        commission: { total: Number(totals.commissionTotal || 0) },
        platformFee: { total: Number(totals.platformFeeTotal || 0) },
        deliveryFee: { total: Number(totals.deliveryFeeTotal || 0) },
        gst: { total: Number(totals.gstTotal || 0) },
        totalAdminEarnings: Number(totals.adminNetProfit || 0) + Number(totals.gstTotal || 0),
        deliveryProfit: Number(totals.adminNetProfit || 0) - Number(totals.commissionTotal || 0) - Number(totals.platformFeeTotal || 0),
        restaurants: {
            total: Number(restaurantsTotal || 0),
            pendingRequests: Number(restaurantsPending || 0)
        },
        deliveryBoys: {
            total: Number(deliveryTotal || 0),
            pendingRequests: Number(deliveryPending || 0)
        },
        foods: { total: Number(foodsTotal || 0) },
        addons: { total: Number(addonsTotal || 0) },
        customers: { total: Number(customersTotal || 0) },
        orderStats: {
            pending: Number(totals.pending || 0),
            completed: Number(totals.delivered || 0)
        },
        monthlyData,
        liveSignals: finalLiveSignals
    };
}

function formatTimeAgo(date) {
    if (!date) return '';
    const seconds = Math.floor((new Date() - new Date(date)) / 1000);
    let interval = seconds / 31536000;
    if (interval > 1) return Math.floor(interval) + ' years ago';
    interval = seconds / 2592000;
    if (interval > 1) return Math.floor(interval) + ' months ago';
    interval = seconds / 86400;
    if (interval > 1) return Math.floor(interval) + ' days ago';
    interval = seconds / 3600;
    if (interval > 1) return Math.floor(interval) + ' hours ago';
    interval = seconds / 60;
    if (interval > 1) return Math.floor(interval) + ' minutes ago';
    return Math.floor(seconds) + ' seconds ago';
}


export async function getTransactionReport(query = {}) {
    const { fromDate, toDate, zone, restaurant, search } = query;
    const match = {};

    if (fromDate && toDate) {
        match.createdAt = { $gte: new Date(fromDate), $lte: new Date(toDate) };
    }

    if (search) {
        const searchRegex = new RegExp(String(search).trim(), "i");
        const matchingOrders = await FoodOrder.find({ orderId: { $regex: searchRegex } })
            .select('_id')
            .lean();

        match.$or = [
            { orderReadableId: { $regex: searchRegex } },
            { orderId: { $in: matchingOrders.map((order) => order._id) } }
        ];
    }

    let restaurantIds = null;
    if (zone || restaurant) {
        const restFilter = {};
        if (zone) restFilter.zoneId = zone; // Assuming zone is an ID or we need to lookup
        if (restaurant && restaurant !== 'All restaurants') {
            const restDoc = await mongoose.model('FoodRestaurant').findOne({ restaurantName: restaurant }).lean();
            if (restDoc) restFilter._id = restDoc._id;
        }
        
        if (Object.keys(restFilter).length > 0) {
            const restaurantsList = await mongoose.model('FoodRestaurant').find(restFilter).select('_id').lean();
            restaurantIds = restaurantsList.map(r => r._id);
            match.restaurantId = { $in: restaurantIds };
        }
    }

    // Include only resolved transactions for reports (or all to match orders)
    // We will query the FoodTransaction table directly as it is the ledger
    const transactionRows = await FoodTransaction.find(match)
        .populate('orderId')
        .populate('userId', 'name')
        .populate('restaurantId', 'restaurantName')
        .sort({ createdAt: -1 })
        .lean();

    const transactions = transactionRows.map((tx) => {
        const order = tx.orderId || {};
        const pricing = order.pricing || {};
        const subtotal = Number(pricing.subtotal || 0) || 0;
        const packagingFee = Number(pricing.packagingFee || 0) || 0;
        const deliveryFee = Number(pricing.deliveryFee || 0) || 0;
        const tax = Number(pricing.tax || 0) || 0;
        const discount = Number(pricing.discount || 0) || 0;
        const total = Number(pricing.total || 0) || 0;

        // "Platform fee" should come from pricing.platformFee when available.
        // For older orders where pricing.platformFee isn't stored, derive it from the pricing equation:
        // total = subtotal + packagingFee + deliveryFee + platformFee + tax - discount
        const platformFeeDerived = Math.max(
            0,
            total - subtotal - packagingFee - deliveryFee - tax + discount
        );
        const platformFee =
            pricing.platformFee !== undefined && pricing.platformFee !== null
                ? Number(pricing.platformFee || 0) || 0
                : platformFeeDerived;
        return {
            id: tx._id,
            orderId: tx.orderReadableId || order.orderId || 'N/A',
            restaurant: tx.restaurantId?.restaurantName || 'N/A',
            customerName: tx.userId?.name || 'Guest',
            totalItemAmount: subtotal,
            itemDiscount: pricing.discount || 0,
            couponDiscount: 0, // Placeholder if you add coupon logic
            referralDiscount: 0, // Placeholder
            discountedAmount: Math.max(0, (pricing.subtotal || 0) - (pricing.discount || 0)),
            vatTax: tx.amounts?.taxAmount || pricing.tax || 0,
            deliveryCharge: pricing.deliveryFee || 0,
            platformFee,
            orderAmount: tx.amounts?.totalCustomerPaid || pricing.total || 0,
            status: tx.status
        };
    });

    let completedTransaction = 0;
    let refundedTransaction = 0;
    let adminEarning = 0;
    let restaurantEarning = 0;
    let deliverymanEarning = 0;

    for (const tx of transactionRows) {
        // Calculate Summary
        if (tx.status === 'captured' || tx.status === 'settled' || (tx.orderId && tx.orderId.orderStatus === 'delivered')) {
            completedTransaction += tx.amounts?.totalCustomerPaid || 0;
            adminEarning += tx.amounts?.platformNetProfit || 0;
            restaurantEarning += tx.amounts?.restaurantShare || 0;
            deliverymanEarning += tx.amounts?.riderShare || 0;
        }
        if (tx.status === 'refunded' || (tx.orderId && tx.orderId.orderStatus === 'cancelled_by_admin')) {
            // Count number of refunded transactions according to old logic or sum them
            refundedTransaction += tx.amounts?.totalCustomerPaid || 0;
        }
    }

    const summary = {
        completedTransaction,
        refundedTransaction, // Returning amount instead of count for consistency, frontend might expect count though
        adminEarning,
        restaurantEarning,
        deliverymanEarning,
    };

    return { transactions, summary };
}

export async function getRestaurantReport(query = {}) {
    const parseTimeRange = (timeLabel) => {
        const now = new Date();
        const start = new Date(now);
        const end = new Date(now);

        const value = String(timeLabel || '').trim().toLowerCase();
        if (!value || value === 'all time') return null;

        if (value === 'today') {
            start.setHours(0, 0, 0, 0);
            end.setHours(23, 59, 59, 999);
            return { $gte: start, $lte: end };
        }

        if (value === 'this week') {
            const day = start.getDay(); // 0=Sun
            const diffToMonday = day === 0 ? 6 : day - 1;
            start.setDate(start.getDate() - diffToMonday);
            start.setHours(0, 0, 0, 0);
            end.setHours(23, 59, 59, 999);
            return { $gte: start, $lte: end };
        }

        if (value === 'this month') {
            start.setDate(1);
            start.setHours(0, 0, 0, 0);
            end.setHours(23, 59, 59, 999);
            return { $gte: start, $lte: end };
        }

        if (value === 'this year') {
            start.setMonth(0, 1);
            start.setHours(0, 0, 0, 0);
            end.setHours(23, 59, 59, 999);
            return { $gte: start, $lte: end };
        }

        return null;
    };

    const formatCurrency = (value) => `\u20B9${Number(value || 0).toFixed(2)}`;

    const limit = Math.min(Math.max(parseInt(query.limit, 10) || 1000, 1), 5000);
    const page = Math.max(parseInt(query.page, 10) || 1, 1);
    const skip = (page - 1) * limit;

    const restaurantFilter = {};
    const allFilter = String(query.all || '').trim().toLowerCase();
    if (allFilter === 'active') {
        restaurantFilter.status = 'approved';
    } else if (allFilter === 'inactive') {
        restaurantFilter.status = { $ne: 'approved' };
    }

    const zoneRaw = String(query.zone || '').trim();
    if (zoneRaw) {
        if (mongoose.Types.ObjectId.isValid(zoneRaw)) {
            restaurantFilter.zoneId = new mongoose.Types.ObjectId(zoneRaw);
        } else {
            const matchedZone = await FoodZone.findOne({
                $or: [{ name: zoneRaw }, { zoneName: zoneRaw }]
            })
                .select('_id')
                .lean();
            if (matchedZone?._id) {
                restaurantFilter.zoneId = matchedZone._id;
            } else {
                return { restaurants: [], total: 0, page, limit };
            }
        }
    }

    const typeRaw = String(query.type || '').trim().toLowerCase();
    if (typeRaw === 'commission') {
        const commissionRows = await FoodRestaurantCommission.find({ status: { $ne: false } })
            .select('restaurantId')
            .lean();
        const commissionRestaurantIds = commissionRows
            .map((row) => row?.restaurantId)
            .filter((id) => mongoose.Types.ObjectId.isValid(id))
            .map((id) => new mongoose.Types.ObjectId(id));

        if (!commissionRestaurantIds.length) {
            return { restaurants: [], total: 0, page, limit };
        }
        restaurantFilter._id = { $in: commissionRestaurantIds };
    }

    const searchRaw = String(query.search || '').trim();
    if (searchRaw) {
        const escaped = searchRaw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        restaurantFilter.$or = [
            { restaurantName: { $regex: escaped, $options: 'i' } },
            { ownerName: { $regex: escaped, $options: 'i' } },
            { ownerPhone: { $regex: escaped, $options: 'i' } },
            { city: { $regex: escaped, $options: 'i' } },
            { area: { $regex: escaped, $options: 'i' } }
        ];
    }

    const [restaurantDocs, total] = await Promise.all([
        FoodRestaurant.find(restaurantFilter)
            .sort({ createdAt: -1 })
            .skip(skip)
            .limit(limit)
            .select('restaurantName profileImage rating totalRatings status zoneId')
            .populate('zoneId', 'name zoneName')
            .lean(),
        FoodRestaurant.countDocuments(restaurantFilter)
    ]);

    const restaurantIds = restaurantDocs.map((r) => r._id).filter(Boolean);
    if (!restaurantIds.length) {
        return { restaurants: [], total, page, limit };
    }

    const orderCreatedAtFilter = parseTimeRange(query.time);
    const orderMatch = {
        restaurantId: { $in: restaurantIds },
        $or: [
            { "payment.method": { $in: ["cash", "wallet"] } },
            { "payment.status": { $in: ["paid", "authorized", "captured", "settled", "refunded"] } },
        ],
    };
    if (orderCreatedAtFilter) {
        orderMatch.createdAt = orderCreatedAtFilter;
    }

    const [foodsAgg, ordersAgg] = await Promise.all([
        FoodItem.aggregate([
            {
                $match: {
                    restaurantId: { $in: restaurantIds },
                    approvalStatus: 'approved'
                }
            },
            {
                $group: {
                    _id: '$restaurantId',
                    totalFood: { $sum: 1 }
                }
            }
        ]),
        FoodOrder.aggregate([
            { $match: orderMatch },
            {
                $group: {
                    _id: '$restaurantId',
                    totalOrder: { $sum: 1 },
                    totalOrderAmount: { $sum: { $ifNull: ['$pricing.total', 0] } },
                    totalDiscountGiven: { $sum: { $ifNull: ['$pricing.discount', 0] } },
                    totalVATTAX: { $sum: { $ifNull: ['$pricing.tax', 0] } },
                    totalAdminCommissionFromPlatformProfit: { $sum: { $ifNull: ['$platformProfit', 0] } },
                    totalAdminCommissionFromPlatformFee: { $sum: { $ifNull: ['$pricing.platformFee', 0] } }
                }
            }
        ])
    ]);

    const foodMap = new Map(foodsAgg.map((x) => [String(x._id), Number(x.totalFood || 0)]));
    const orderMap = new Map(
        ordersAgg.map((x) => [
            String(x._id),
            {
                totalOrder: Number(x.totalOrder || 0),
                totalOrderAmount: Number(x.totalOrderAmount || 0),
                totalDiscountGiven: Number(x.totalDiscountGiven || 0),
                totalVATTAX: Number(x.totalVATTAX || 0),
                totalAdminCommission:
                    Number(x.totalAdminCommissionFromPlatformProfit || 0) > 0
                        ? Number(x.totalAdminCommissionFromPlatformProfit || 0)
                        : Number(x.totalAdminCommissionFromPlatformFee || 0)
            }
        ])
    );

    const restaurants = restaurantDocs.map((restaurant, index) => {
        const key = String(restaurant._id);
        const counts = orderMap.get(key) || {
            totalOrder: 0,
            totalOrderAmount: 0,
            totalDiscountGiven: 0,
            totalVATTAX: 0,
            totalAdminCommission: 0
        };

        return {
            _id: restaurant._id,
            sl: skip + index + 1,
            icon: restaurant.profileImage || '',
            restaurantName: restaurant.restaurantName || '',
            totalFood: foodMap.get(key) || 0,
            totalOrder: counts.totalOrder,
            totalOrderAmount: formatCurrency(counts.totalOrderAmount),
            totalDiscountGiven: formatCurrency(counts.totalDiscountGiven),
            totalAdminCommission: formatCurrency(counts.totalAdminCommission),
            totalVATTAX: formatCurrency(counts.totalVATTAX),
            averageRatings: Number(restaurant.rating || 0),
            reviews: Number(restaurant.totalRatings || 0),
            status: restaurant.status || 'pending',
            zoneName: restaurant.zoneId?.name || restaurant.zoneId?.zoneName || ''
        };
    });

    return { restaurants, total, page, limit };
}

export async function getTaxReport(query = {}) {
    const { fromDate, toDate, search } = query;
    const match = {
        orderStatus: 'delivered' // Typically tax is reported on delivered/completed orders
    };

    if (fromDate && toDate) {
        match.createdAt = { $gte: new Date(fromDate), $lte: new Date(toDate) };
    }

    if (search) {
        // Search by order ID if provided
        match.orderId = { $regex: search, $options: 'i' };
    }

    // Aggregate tax by income source (Restaurants, Delivery, Platform)
    // For now, we'll group by Restaurant as the primary income source
    const taxData = await FoodOrder.aggregate([
        { $match: match },
        {
            $group: {
                _id: '$restaurantId',
                totalIncome: { $sum: { $ifNull: ['$pricing.total', 0] } },
                totalTax: { $sum: { $ifNull: ['$pricing.tax', 0] } },
                orderCount: { $sum: 1 }
            }
        },
        {
            $lookup: {
                from: 'food_restaurants',
                localField: '_id',
                foreignField: '_id',
                as: 'restaurant'
            }
        },
        { $unwind: { path: '$restaurant', preserveNullAndEmptyArrays: true } },
        {
            $project: {
                incomeSource: { $ifNull: ['$restaurant.restaurantName', 'Unknown Restaurant'] },
                totalIncome: 1,
                totalTax: 1,
                orderCount: 1
            }
        },
        { $sort: { totalTax: -1 } }
    ]);

    const stats = {
        totalIncome: 0,
        totalTax: 0
    };

    const reports = taxData.map((item, index) => {
        stats.totalIncome += item.totalIncome;
        stats.totalTax += item.totalTax;
        return {
            sl: index + 1,
            id: item._id,
            incomeSource: item.incomeSource,
            totalIncome: `\u20B9${item.totalIncome.toFixed(2)}`,
            totalTax: `\u20B9${item.totalTax.toFixed(2)}`,
            orderCount: item.orderCount
        };
    });

    return {
        reports,
        stats: {
            totalIncome: `\u20B9${stats.totalIncome.toFixed(2)}`,
            totalTax: `\u20B9${stats.totalTax.toFixed(2)}`
        }
    };
}

export async function getTaxReportDetail(restaurantId, query = {}) {
    if (!restaurantId || !mongoose.Types.ObjectId.isValid(restaurantId)) {
        throw new ValidationError('Invalid restaurant ID');
    }

    const { fromDate, toDate } = query;
    const match = {
        restaurantId: new mongoose.Types.ObjectId(restaurantId),
        orderStatus: 'delivered'
    };

    if (fromDate && toDate) {
        match.createdAt = { $gte: new Date(fromDate), $lte: new Date(toDate) };
    }

    const orders = await FoodOrder.find(match)
        .select('orderId pricing createdAt orderStatus')
        .sort({ createdAt: -1 })
        .lean();

    const restaurant = await FoodRestaurant.findById(restaurantId).select('restaurantName').lean();

    return {
        restaurantName: restaurant?.restaurantName || 'Unknown Restaurant',
        orders: orders.map(o => ({
            id: o._id,
            orderId: o.orderId,
            totalAmount: `\u20B9${(o.pricing?.total || 0).toFixed(2)}`,
            taxAmount: `\u20B9${(o.pricing?.tax || 0).toFixed(2)}`,
            date: o.createdAt
        }))
    };
}

/**
 * Food Sale Report: delivered orders, one row per order, with month-wise and
 * overall totals. Dates are read in IST so "1 October" means the Indian day.
 *
 * Filters (all optional): restaurantId, fromDate/toDate (YYYY-MM-DD),
 * month (1-12) with year, or year alone. A month/year and a date range narrow
 * each other. Each order is one FoodOrder document, so it is counted once.
 */
export async function getFoodSaleReport(query = {}) {
    const IST = '+05:30';
    const istDay = (ymd, endOfDay) => {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(String(ymd || ''))) return null;
        const d = new Date(`${ymd}T${endOfDay ? '23:59:59.999' : '00:00:00.000'}${IST}`);
        return Number.isNaN(d.getTime()) ? null : d;
    };
    const pad = (n) => String(n).padStart(2, '0');

    let from = istDay(query.fromDate, false);
    let to = istDay(query.toDate, true);

    const year = parseInt(query.year, 10);
    const month = parseInt(query.month, 10);
    if (year >= 2000 && year <= 2100) {
        const m = month >= 1 && month <= 12 ? month : null;
        const lastDay = m ? new Date(Date.UTC(year, m, 0)).getUTCDate() : 31;
        const periodFrom = istDay(`${year}-${pad(m || 1)}-01`, false);
        const periodTo = istDay(`${year}-${pad(m || 12)}-${pad(lastDay)}`, true);
        from = from && from > periodFrom ? from : periodFrom;
        to = to && to < periodTo ? to : periodTo;
    }
    if (from && to && from > to) {
        throw new ValidationError('From Date must be on or before To Date');
    }

    const match = { orderStatus: 'delivered' };
    if (from || to) {
        match.createdAt = {};
        if (from) match.createdAt.$gte = from;
        if (to) match.createdAt.$lte = to;
    }
    const restaurantId = String(query.restaurantId || '').trim();
    if (restaurantId && restaurantId !== 'all') {
        if (!mongoose.Types.ObjectId.isValid(restaurantId)) {
            throw new ValidationError('Invalid restaurant ID');
        }
        match.restaurantId = new mongoose.Types.ObjectId(restaurantId);
    }
    const zoneMatch = zoneMatchFrom(query);
    if (zoneMatch) match.zoneId = zoneMatch;

    const num = (expr) => ({ $ifNull: [expr, 0] });
    const MONEY_FIELDS = [
        'totalBillAmount', 'itemTotal', 'itemGst', 'platformFee',
        'platformFeeGst', 'deliveryCharges', 'discount', 'adminCommission'
    ];

    const orders = await FoodOrder.aggregate([
        { $match: match },
        { $sort: { createdAt: 1 } },
        {
            $lookup: {
                from: 'food_transactions',
                localField: '_id',
                foreignField: 'orderId',
                as: 'tx'
            }
        },
        {
            $project: {
                _id: 1,
                createdAt: 1,
                restaurantId: 1,
                orderId: { $ifNull: ['$order_id', '$orderId'] },
                // The bill as charged; the food line is net of GST so item
                // total + item GST + fees adds up without counting GST twice.
                totalBillAmount: num('$pricing.total'),
                itemTotal: { $ifNull: ['$pricing.netItemAmount', num('$pricing.subtotal')] },
                itemGst: num('$pricing.tax'),
                platformFee: num('$pricing.platformFee'),
                platformFeeGst: num('$pricing.platformFeeGst'),
                deliveryCharges: num('$pricing.deliveryFee'),
                discount: num('$pricing.discount'),
                adminCommission: {
                    $ifNull: [
                        { $arrayElemAt: ['$tx.amounts.restaurantCommission', 0] },
                        num('$pricing.restaurantCommission')
                    ]
                },
                istDate: { $dateToString: { format: '%d-%m-%Y', date: '$createdAt', timezone: IST } },
                istMonth: { $month: { date: '$createdAt', timezone: IST } },
                istYear: { $year: { date: '$createdAt', timezone: IST } }
            }
        }
    ]);

    const restaurantIds = [...new Set(orders.map((o) => String(o.restaurantId)))];
    const restaurantDocs = restaurantIds.length
        ? await FoodRestaurant.find({ _id: { $in: restaurantIds } }).select('restaurantName').lean()
        : [];
    const restaurantNames = new Map(restaurantDocs.map((r) => [String(r._id), r.restaurantName || 'N/A']));

    const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
    const emptyTotals = () => Object.fromEntries(MONEY_FIELDS.map((f) => [f, 0]));
    const addTo = (totals, row) => {
        for (const f of MONEY_FIELDS) totals[f] += Number(row[f]) || 0;
    };
    const roundTotals = (totals) => {
        for (const f of MONEY_FIELDS) totals[f] = round2(totals[f]);
        return totals;
    };

    const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
        'August', 'September', 'October', 'November', 'December'];
    const summary = { totalOrders: 0, ...emptyTotals() };
    const monthly = new Map();
    const monthlyCombined = new Map();

    const rows = orders.map((o, i) => {
        const restaurantName = restaurantNames.get(String(o.restaurantId)) || 'N/A';
        const row = {
            sNo: i + 1,
            id: String(o._id),
            date: o.istDate,
            orderId: o.orderId || String(o._id),
            restaurantId: String(o.restaurantId),
            restaurantName
        };
        for (const f of MONEY_FIELDS) row[f] = round2(o[f]);

        summary.totalOrders += 1;
        addTo(summary, row);

        const periodKey = `${o.istYear}-${pad(o.istMonth)}`;
        const base = { monthNumber: o.istMonth, month: MONTHS[o.istMonth - 1], year: o.istYear };
        const key = `${periodKey}|${row.restaurantId}`;
        if (!monthly.has(key)) {
            monthly.set(key, { ...base, restaurantId: row.restaurantId, restaurantName, totalOrders: 0, ...emptyTotals() });
        }
        if (!monthlyCombined.has(periodKey)) {
            monthlyCombined.set(periodKey, { ...base, restaurantName: 'All Restaurants', totalOrders: 0, ...emptyTotals() });
        }
        for (const bucket of [monthly.get(key), monthlyCombined.get(periodKey)]) {
            bucket.totalOrders += 1;
            addTo(bucket, row);
        }
        return row;
    });

    const byPeriod = (a, b) => (a.year - b.year) || (a.monthNumber - b.monthNumber)
        || String(a.restaurantName).localeCompare(String(b.restaurantName));

    return {
        filters: {
            restaurantId: match.restaurantId ? String(match.restaurantId) : 'all',
            fromDate: from ? from.toISOString() : null,
            toDate: to ? to.toISOString() : null
        },
        rows,
        monthWise: [...monthly.values()].map(roundTotals).sort(byPeriod),
        monthWiseCombined: [...monthlyCombined.values()].map(roundTotals).sort(byPeriod),
        summary: roundTotals(summary)
    };
}

// ----- Customers / Users (admin) -----
export async function getCustomers(query = {}) {
    const limit = Math.min(Math.max(parseInt(query.limit, 10) || 50, 1), 1000);
    const page = Math.max(parseInt(query.page, 10) || 1, 1);
    const skip = (page - 1) * limit;

    const filter = { role: 'USER' };

    if (query.status) {
        if (String(query.status) === 'active') filter.isActive = true;
        if (String(query.status) === 'inactive') filter.isActive = false;
    }

    if (query.joiningDate && String(query.joiningDate).trim()) {
        const d = new Date(String(query.joiningDate));
        if (!Number.isNaN(d.getTime())) {
            const start = new Date(d);
            start.setHours(0, 0, 0, 0);
            const end = new Date(d);
            end.setHours(23, 59, 59, 999);
            filter.createdAt = { $gte: start, $lte: end };
        }
    }

    if (query.search && String(query.search).trim()) {
        const raw = String(query.search).trim().slice(0, 80);
        const term = raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        filter.$or = [
            { name: { $regex: term, $options: 'i' } },
            { email: { $regex: term, $options: 'i' } },
            { phone: { $regex: term, $options: 'i' } }
        ];
    }

    const sort = {};
    const sortBy = String(query.sortBy || '').trim();
    if (sortBy === 'name-asc') sort.name = 1;
    else if (sortBy === 'name-desc') sort.name = -1;
    else sort.createdAt = -1;

    const [docs, total] = await Promise.all([
        FoodUser.find(filter)
            .sort(sort)
            .skip(skip)
            .limit(limit)
            .select('name email phone countryCode isVerified isActive createdAt profileImage isBlockedFromCOD')
            .lean(),
        FoodUser.countDocuments(filter)
    ]);

    const sanitizeUrl = (s) => {
        if (!s) return '';
        const str = String(s).trim();
        return str.replace(/^`+|`+$/g, '').trim();
    };

    const userIds = docs.map((u) => u._id).filter(Boolean);
    const orderStats = userIds.length > 0
        ? await FoodOrder.aggregate([
            { $match: { userId: { $in: userIds } } },
            {
                $group: {
                    _id: '$userId',
                    totalOrder: { $sum: 1 },
                    totalOrderAmount: { $sum: { $ifNull: ['$pricing.total', 0] } }
                }
            }
        ])
        : [];

    const orderStatsMap = new Map(
        orderStats.map((x) => [
            String(x._id),
            {
                totalOrder: Number(x.totalOrder || 0),
                totalOrderAmount: Number(x.totalOrderAmount || 0)
            }
        ])
    );

    let customers = docs.map((u) => {
        const stats = orderStatsMap.get(String(u._id)) || { totalOrder: 0, totalOrderAmount: 0 };
        return ({
        id: u._id,
        _id: u._id,
        name: u.name || 'Unnamed',
        email: u.email || '',
        phone: u.phone || '',
        profileImage: sanitizeUrl(u.profileImage || ''),
        countryCode: u.countryCode || '+91',
        status: u.isActive !== false,
        isActive: u.isActive !== false,
        isVerified: u.isVerified === true,
        totalOrder: stats.totalOrder,
        totalOrderAmount: stats.totalOrderAmount,
        joiningDate: u.createdAt,
        createdAt: u.createdAt,
        isBlockedFromCOD: u.isBlockedFromCOD === true
        });
    });

    const chooseFirst = parseInt(query.chooseFirst, 10);
    if (Number.isFinite(chooseFirst) && chooseFirst > 0) {
        customers = customers.slice(0, chooseFirst);
    }

    return { customers, total, page, limit };
}

export async function getCustomerById(id) {
    if (!id || !mongoose.Types.ObjectId.isValid(id)) return null;
    const u = await FoodUser.findById(id).select('-__v').lean();
    if (!u) return null;
    const customerObjectId = new mongoose.Types.ObjectId(id);
    const orderStats = await FoodOrder.aggregate([
        { $match: { userId: customerObjectId } },
        {
            $group: {
                _id: '$userId',
                totalOrders: { $sum: 1 },
                totalOrderAmount: { $sum: { $ifNull: ['$pricing.total', 0] } }
            }
        }
    ]);
    const stats = orderStats?.[0] || {};
    const sanitizeUrl = (s) => {
        if (!s) return '';
        const str = String(s).trim();
        return str.replace(/^`+|`+$/g, '').trim();
    };
    return {
        id: u._id,
        _id: u._id,
        name: u.name || 'Unnamed',
        email: u.email || '',
        phone: u.phone || '',
        profileImage: sanitizeUrl(u.profileImage || ''),
        countryCode: u.countryCode || '+91',
        status: u.isActive !== false,
        isActive: u.isActive !== false,
        isVerified: u.isVerified === true,
        totalOrders: Number(stats.totalOrders || 0),
        totalOrder: Number(stats.totalOrders || 0),
        totalOrderAmount: Number(stats.totalOrderAmount || 0),
        joiningDate: u.createdAt,
        createdAt: u.createdAt,
        updatedAt: u.updatedAt,
        isBlockedFromCOD: u.isBlockedFromCOD === true
    };
}

export async function updateCustomerStatus(id, isActive) {
    if (!id || !mongoose.Types.ObjectId.isValid(id)) return null;
    const updatedDoc = await FoodUser.findByIdAndUpdate(
        id,
        { $set: { isActive: Boolean(isActive) } },
        { new: true }
    );
    if (!updatedDoc) return null;
    const updated = updatedDoc.toObject();
    if (updated.isActive === false) {
        await FoodRefreshToken.deleteMany({ userId: updated._id });
    }
    return updated;
}

export async function updateCustomerCodBlockStatus(id, isBlockedFromCOD) {
    if (!id || !mongoose.Types.ObjectId.isValid(id)) return null;
    const updatedDoc = await FoodUser.findByIdAndUpdate(
        id,
        { $set: { isBlockedFromCOD: Boolean(isBlockedFromCOD) } },
        { new: true }
    );
    if (!updatedDoc) return null;
    return updatedDoc.toObject();
}

export async function getSupportTickets(query = {}) {
    const limit = Math.min(Math.max(parseInt(query.limit, 10) || 50, 1), 1000);
    const page = Math.max(parseInt(query.page, 10) || 1, 1);
    const skip = (page - 1) * limit;
    const source = String(query.source || 'all').toLowerCase();
    const search = String(query.search || '').trim();

    const userFilter = {};
    const restaurantFilter = {};
    if (query.status && ['open', 'in-progress', 'resolved'].includes(String(query.status))) {
        userFilter.status = String(query.status);
        restaurantFilter.status = String(query.status);
    }
    if (query.type && ['order', 'restaurant', 'other'].includes(String(query.type))) {
        userFilter.type = String(query.type);
    }
    if (query.category && ['orders', 'payments', 'menu', 'restaurant', 'technical', 'other'].includes(String(query.category))) {
        restaurantFilter.category = String(query.category);
    }

    const userSearchOr = [];
    const restaurantSearchOr = [];
    if (search) {
        const searchRegex = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
        userSearchOr.push(
            { issueType: searchRegex },
            { description: searchRegex }
        );
        restaurantSearchOr.push(
            { issueType: searchRegex },
            { subject: searchRegex },
            { description: searchRegex },
            { orderRef: searchRegex }
        );
        const [restaurantIds, userIds, orderIds] = await Promise.all([
            FoodRestaurant.find({ restaurantName: searchRegex }).select('_id').lean(),
            FoodUser.find({ name: searchRegex }).select('_id').lean(),
            FoodOrder.find({ orderId: searchRegex }).select('_id').lean()
        ]);
        if (restaurantIds.length) {
            const ids = restaurantIds.map((r) => r._id);
            userSearchOr.push({ restaurantId: { $in: ids } });
            restaurantSearchOr.push({ restaurantId: { $in: ids } });
        }
        if (userIds.length) {
            userSearchOr.push({ userId: { $in: userIds.map((u) => u._id) } });
        }
        if (orderIds.length) {
            userSearchOr.push({ orderId: { $in: orderIds.map((o) => o._id) } });
        }
    }
    if (userSearchOr.length) userFilter.$or = userSearchOr;
    if (restaurantSearchOr.length) restaurantFilter.$or = restaurantSearchOr;

    const shouldFetchUser = source === 'all' || source === 'user';
    const shouldFetchRestaurant = source === 'all' || source === 'restaurant';

    const [userList, userTotal, restaurantList, restaurantTotal] = await Promise.all([
        shouldFetchUser
            ? FoodSupportTicket.find(userFilter)
                  .sort({ createdAt: -1 })
                  .skip(source === 'all' ? 0 : skip)
                  .limit(source === 'all' ? limit * page : limit)
                  .populate('userId', 'name phone email')
                  .populate('restaurantId', 'restaurantName city area')
                  .populate({
                      path: 'orderId',
                      select: 'restaurantId',
                      populate: { path: 'restaurantId', select: 'restaurantName city area' }
                  })
                  .lean()
            : Promise.resolve([]),
        shouldFetchUser ? FoodSupportTicket.countDocuments(userFilter) : Promise.resolve(0),
        shouldFetchRestaurant
            ? FoodRestaurantSupportTicket.find(restaurantFilter)
                  .sort({ createdAt: -1 })
                  .skip(source === 'all' ? 0 : skip)
                  .limit(source === 'all' ? limit * page : limit)
                  .populate('restaurantId', 'restaurantName city area')
                  .lean()
            : Promise.resolve([]),
        shouldFetchRestaurant ? FoodRestaurantSupportTicket.countDocuments(restaurantFilter) : Promise.resolve(0)
    ]);

    const mappedUserTickets = userList.map((t) => {
        const user =
            t.userId && typeof t.userId === 'object' && t.userId !== null
                ? {
                      _id: t.userId._id,
                      name: t.userId.name || '',
                      phone: t.userId.phone || '',
                      email: t.userId.email || ''
                  }
                : null;
        const userId =
            t.userId && typeof t.userId === 'object' && t.userId !== null ? String(t.userId._id) : String(t.userId);

        let restaurantDoc = null;
        if (t.restaurantId && typeof t.restaurantId === 'object' && t.restaurantId !== null) {
            restaurantDoc = t.restaurantId;
        } else if (t.orderId && typeof t.orderId === 'object' && t.orderId !== null) {
            const rid = t.orderId.restaurantId;
            if (rid && typeof rid === 'object' && rid !== null) {
                restaurantDoc = rid;
            }
        }

        const restaurant =
            restaurantDoc && typeof restaurantDoc === 'object'
                ? {
                      _id: restaurantDoc._id,
                      name: restaurantDoc.restaurantName || '',
                      city: restaurantDoc.city || '',
                      area: restaurantDoc.area || ''
                  }
                : null;

        const restaurantId =
            restaurant && restaurant._id
                ? String(restaurant._id)
                : t.restaurantId
                ? String(t.restaurantId)
                : t.orderId && typeof t.orderId === 'object' && t.orderId !== null && t.orderId.restaurantId
                ? String(t.orderId.restaurantId)
                : null;

        const restaurantName = restaurant ? restaurant.name : '';

        return {
            _id: t._id,
            source: 'user',
            userId,
            type: t.type,
            orderId: t.orderId || null,
            restaurantId,
            issueType: t.issueType,
            description: t.description,
            status: t.status,
            adminResponse: t.adminResponse,
            createdAt: t.createdAt,
            updatedAt: t.updatedAt,
            user,
            restaurant,
            restaurantName
        };
    });

    const mappedRestaurantTickets = restaurantList.map((t) => {
        const restaurant =
            t.restaurantId && typeof t.restaurantId === 'object'
                ? {
                      _id: t.restaurantId._id,
                      name: t.restaurantId.restaurantName || '',
                      city: t.restaurantId.city || '',
                      area: t.restaurantId.area || ''
                  }
                : null;
        const restaurantId =
            restaurant && restaurant._id ? String(restaurant._id) : t.restaurantId ? String(t.restaurantId) : null;
        return {
            _id: t._id,
            source: 'restaurant',
            userId: null,
            type: 'restaurant-support',
            category: t.category || 'other',
            orderId: null,
            orderRef: t.orderRef || '',
            restaurantId,
            issueType: t.issueType,
            subject: t.subject || '',
            description: t.description,
            priority: t.priority || 'medium',
            status: t.status,
            adminResponse: t.adminResponse,
            createdAt: t.createdAt,
            updatedAt: t.updatedAt,
            user: null,
            restaurant,
            restaurantName: restaurant ? restaurant.name : ''
        };
    });

    let tickets = [];
    let total = 0;
    if (source === 'user') {
        tickets = mappedUserTickets;
        total = userTotal;
    } else if (source === 'restaurant') {
        tickets = mappedRestaurantTickets;
        total = restaurantTotal;
    } else {
        const merged = [...mappedUserTickets, ...mappedRestaurantTickets].sort(
            (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
        );
        tickets = merged.slice(skip, skip + limit);
        total = userTotal + restaurantTotal;
    }

    return { tickets, total, page, limit };
}

export async function updateSupportTicket(id, body = {}) {
    if (!id || !mongoose.Types.ObjectId.isValid(id)) return null;
    const source = String(body.source || 'user').toLowerCase();
    const set = {};
    if (body.status && ['open', 'in-progress', 'resolved'].includes(String(body.status))) {
        set.status = String(body.status);
    }
    if (typeof body.adminResponse === 'string') {
        set.adminResponse = body.adminResponse;
    }
    if (!Object.keys(set).length) return null;
    const model = source === 'restaurant' ? FoodRestaurantSupportTicket : FoodSupportTicket;
    const updated = await model.findByIdAndUpdate(id, { $set: set }, { new: true }).lean();
    return updated || null;
}

// ----- Restaurant Commission (admin) -----
export async function getRestaurantCommissions() {
    const list = await FoodRestaurantCommission.find({})
        .sort({ createdAt: -1 })
        .populate({ path: 'restaurantId', select: 'restaurantName' })
        .lean();

    const commissions = list.map((c, index) => ({
        _id: c._id,
        sl: index + 1,
        restaurantId: c.restaurantId?._id ? String(c.restaurantId._id) : String(c.restaurantId),
        restaurantName: c.restaurantId?.restaurantName || '',
        restaurant: c.restaurantId?._id ? { _id: c.restaurantId._id, name: c.restaurantId.restaurantName } : null,
        defaultCommission: c.defaultCommission || { type: 'percentage', value: 0 },
        notes: c.notes || '',
        status: c.status !== false
    }));

    return { commissions };
}

export async function getRestaurantCommissionBootstrap() {
    const [commissionsData, restaurantsData] = await Promise.all([
        getRestaurantCommissions(),
        getRestaurants({ status: 'approved', limit: 1000, page: 1 })
    ]);

    const commissionByRestaurantId = new Set(
        (commissionsData.commissions || []).map((c) => String(c.restaurantId))
    );

    const restaurants = (restaurantsData.restaurants || []).map((r) => ({
        _id: r._id,
        name: r.restaurantName || r.name || '',
        restaurantId: r._id ? `REST${r._id.toString().slice(-6).padStart(6, '0')}` : '',
        ownerName: r.ownerName || '',
        hasCommissionSetup: commissionByRestaurantId.has(String(r._id))
    }));

    return { commissions: commissionsData.commissions || [], restaurants };
}

export async function getRestaurantCommissionById(id) {
    if (!id || !mongoose.Types.ObjectId.isValid(id)) return null;
    const doc = await FoodRestaurantCommission.findById(id)
        .populate({ path: 'restaurantId', select: 'restaurantName' })
        .lean();
    if (!doc) return null;
    return {
        _id: doc._id,
        restaurantId: doc.restaurantId?._id ? String(doc.restaurantId._id) : String(doc.restaurantId),
        restaurant: doc.restaurantId?._id ? { _id: doc.restaurantId._id, name: doc.restaurantId.restaurantName } : null,
        restaurantName: doc.restaurantId?.restaurantName || '',
        defaultCommission: doc.defaultCommission || { type: 'percentage', value: 0 },
        notes: doc.notes || '',
        status: doc.status !== false
    };
}

export async function createRestaurantCommission(body) {
    const exists = await FoodRestaurantCommission.findOne({ restaurantId: body.restaurantId }).lean();
    if (exists) {
        throw new ValidationError('Commission already exists for this restaurant');
    }
    const created = await FoodRestaurantCommission.create({
        restaurantId: body.restaurantId,
        defaultCommission: body.defaultCommission,
        notes: body.notes || '',
        status: true
    });
    return created.toObject();
}

export async function updateRestaurantCommission(id, body) {
    if (!id || !mongoose.Types.ObjectId.isValid(id)) return null;
    const updated = await FoodRestaurantCommission.findByIdAndUpdate(
        id,
        { $set: { defaultCommission: body.defaultCommission, notes: body.notes || '' } },
        { new: true }
    ).lean();
    return updated;
}

export async function deleteRestaurantCommission(id) {
    if (!id || !mongoose.Types.ObjectId.isValid(id)) return null;
    const deleted = await FoodRestaurantCommission.findByIdAndDelete(id).lean();
    return deleted ? { id } : null;
}

export async function toggleRestaurantCommissionStatus(id) {
    if (!id || !mongoose.Types.ObjectId.isValid(id)) return null;
    const doc = await FoodRestaurantCommission.findById(id);
    if (!doc) return null;
    doc.status = !Boolean(doc.status);
    await doc.save();
    return doc.toObject();
}

// ----- Scheduled commission rates (festive / promotional periods) -----
//
// A dated override of the standing rate above. restaurantId null means every
// restaurant. The order path resolves these through
// shared/commissionSchedule.js, which is where "most specific wins" lives.

export async function listCommissionSchedules(query = {}) {
    const filter = {};
    if (query.restaurantId && mongoose.Types.ObjectId.isValid(String(query.restaurantId))) {
        filter.restaurantId = new mongoose.Types.ObjectId(String(query.restaurantId));
    }
    if (query.activeOnly === 'true' || query.activeOnly === true) {
        const now = new Date();
        filter.status = { $ne: false };
        filter.startsAt = { $lte: now };
        filter.endsAt = { $gt: now };
    }

    const schedules = await FoodCommissionSchedule.find(filter)
        .sort({ startsAt: -1 })
        .limit(200)
        .lean();

    return { schedules };
}

export async function createCommissionSchedule(body, actor = {}) {
    const payload = normalizeScheduleInput(body);
    if (payload.restaurantId && !mongoose.Types.ObjectId.isValid(payload.restaurantId)) {
        throw new ValidationError('Invalid restaurant');
    }

    const created = await FoodCommissionSchedule.create({
        ...payload,
        restaurantId: payload.restaurantId ? new mongoose.Types.ObjectId(payload.restaurantId) : null,
        createdBy: actor?.userId || actor?._id || null,
    });
    // The order path caches active schedules for a minute; drop it so a rate
    // created to start now is not ignored for the next sixty seconds.
    invalidateCommissionScheduleCache();
    return created.toObject();
}

export async function updateCommissionSchedule(id, body) {
    if (!id || !mongoose.Types.ObjectId.isValid(id)) return null;
    const doc = await FoodCommissionSchedule.findById(id);
    if (!doc) return null;

    // Validated as the merged result, so a partial edit that moves only the end
    // date is still checked against the stored start.
    const merged = normalizeScheduleInput({
        restaurantId: body.restaurantId !== undefined ? body.restaurantId : doc.restaurantId,
        label: body.label !== undefined ? body.label : doc.label,
        commission: body.commission !== undefined ? body.commission : doc.commission,
        startsAt: body.startsAt !== undefined ? body.startsAt : doc.startsAt,
        endsAt: body.endsAt !== undefined ? body.endsAt : doc.endsAt,
        status: body.status !== undefined ? body.status : doc.status,
        notes: body.notes !== undefined ? body.notes : doc.notes,
    });

    doc.restaurantId = merged.restaurantId ? new mongoose.Types.ObjectId(merged.restaurantId) : null;
    doc.label = merged.label;
    doc.commission = merged.commission;
    doc.startsAt = merged.startsAt;
    doc.endsAt = merged.endsAt;
    doc.status = merged.status;
    doc.notes = merged.notes;
    await doc.save();

    invalidateCommissionScheduleCache();
    return doc.toObject();
}

export async function deleteCommissionSchedule(id) {
    if (!id || !mongoose.Types.ObjectId.isValid(id)) return null;
    const deleted = await FoodCommissionSchedule.findByIdAndDelete(id).lean();
    invalidateCommissionScheduleCache();
    return deleted ? { id } : null;
}

// ----- Delivery Boy Commission Rule (admin) -----
export async function getDeliveryCommissionRules() {
    const list = await FoodDeliveryCommissionRule.find({}).sort({ createdAt: -1 }).lean();
    const commissions = list.map((r, index) => ({
        _id: r._id,
        sl: index + 1,
        name: r.name || '',
        minDistance: r.minDistance,
        maxDistance: r.maxDistance ?? null,
        userDeliveryFee: r.userDeliveryFee ?? r.commissionPerKm ?? 0,
        commissionPerKm: r.commissionPerKm,
        basePayout: r.basePayout,
        status: r.status !== false
    }));
    return { commissions };
}

function validateCommissionRuleSet(rules) {
    const active = (rules || []).filter((r) => r && r.status !== false);
    if (!active.length) {
        throw new ValidationError('At least one active distance slab is required');
    }
    const sorted = [...active].sort((a, b) => Number(a.minDistance || 0) - Number(b.minDistance || 0));
    for (let i = 0; i < sorted.length; i += 1) {
        const current = sorted[i];
        const min = Number(current.minDistance || 0);
        const max = current.maxDistance == null ? null : Number(current.maxDistance);
        if (max != null && max <= min) {
            throw new ValidationError('maxDistance must be greater than minDistance');
        }
        if (i > 0) {
            const prev = sorted[i - 1];
            const prevMin = Number(prev.minDistance || 0);
            const prevMax = prev.maxDistance == null ? null : Number(prev.maxDistance);
            const effectivePrevMax = prevMax == null ? Infinity : prevMax;
            if (min < effectivePrevMax) {
                throw new ValidationError('Distance slabs must not overlap');
            }
            if (min === prevMin) {
                throw new ValidationError('Distance slabs must not share the same minDistance');
            }
        }
    }
}

export async function createDeliveryCommissionRule(body) {
    const existing = await FoodDeliveryCommissionRule.find({}).lean();
    const candidate = [
        ...existing,
        {
            minDistance: body.minDistance,
            maxDistance: body.maxDistance ?? null,
            userDeliveryFee: body.userDeliveryFee ?? body.commissionPerKm ?? 0,
            commissionPerKm: body.commissionPerKm,
            basePayout: body.basePayout,
            status: body.status ?? true
        }
    ];
    validateCommissionRuleSet(candidate);
    const created = await FoodDeliveryCommissionRule.create({
        name: body.name || '',
        minDistance: body.minDistance,
        maxDistance: body.maxDistance ?? null,
        userDeliveryFee: body.userDeliveryFee ?? body.commissionPerKm ?? 0,
        commissionPerKm: body.commissionPerKm,
        basePayout: body.basePayout,
        status: body.status ?? true
    });
    return created.toObject();
}

export async function updateDeliveryCommissionRule(id, body) {
    if (!id || !mongoose.Types.ObjectId.isValid(id)) return null;
    const existing = await FoodDeliveryCommissionRule.find({}).lean();
    const candidate = existing.map((r) =>
        String(r._id) === String(id)
            ? {
                  ...r,
                  minDistance: body.minDistance,
                  maxDistance: body.maxDistance ?? null,
                  userDeliveryFee: body.userDeliveryFee ?? body.commissionPerKm ?? 0,
                  commissionPerKm: body.commissionPerKm,
                  basePayout: body.basePayout,
                  status: r.status !== false
              }
            : r
    );
    validateCommissionRuleSet(candidate);
    const updated = await FoodDeliveryCommissionRule.findByIdAndUpdate(
        id,
        {
            $set: {
                name: body.name || '',
                minDistance: body.minDistance,
                maxDistance: body.maxDistance ?? null,
                userDeliveryFee: body.userDeliveryFee ?? body.commissionPerKm ?? 0,
                commissionPerKm: body.commissionPerKm,
                basePayout: body.basePayout
            }
        },
        { new: true }
    ).lean();
    return updated;
}

export async function deleteDeliveryCommissionRule(id) {
    if (!id || !mongoose.Types.ObjectId.isValid(id)) return null;
    const deleted = await FoodDeliveryCommissionRule.findByIdAndDelete(id).lean();
    return deleted ? { id } : null;
}

export async function toggleDeliveryCommissionRuleStatus(id, status) {
    if (!id || !mongoose.Types.ObjectId.isValid(id)) return null;
    const updated = await FoodDeliveryCommissionRule.findByIdAndUpdate(
        id,
        { $set: { status: Boolean(status) } },
        { new: true }
    ).lean();
    return updated;
}

// ----- Fee Settings (admin) -----
export async function getFeeSettings() {
    const doc = await FoodFeeSettings.findOne({ isActive: true }).sort({ createdAt: -1 }).lean();
    // If not configured yet, return null so UI does not show defaults automatically.
    return { feeSettings: doc || null };
}

/**
 * How the platform currently bills restaurants, and how many it affects.
 *
 * Reported as 'commission' when nothing is configured, matching the schema
 * default and what the order path falls back to, so the screen cannot show a
 * mode the billing does not actually use.
 */
export async function getMonetizationMode() {
    const [doc, restaurantCount] = await Promise.all([
        FoodFeeSettings.findOne({ isActive: true })
            .sort({ createdAt: -1 })
            .select('monetizationMode updatedAt')
            .lean(),
        FoodRestaurant.countDocuments({ status: 'approved' }),
    ]);
    return {
        monetizationMode: doc?.monetizationMode === 'plan' ? 'plan' : 'commission',
        restaurantCount,
        updatedAt: doc?.updatedAt || null,
    };
}

/**
 * Switch every restaurant between commission billing and plan billing.
 *
 * Writes onto the single active fee-settings row, creating it if the platform
 * has none yet -- there is nowhere else for a platform-wide money setting to
 * live, and the row is created empty so no fee defaults are invented as a side
 * effect of flipping this.
 *
 * Existing per-restaurant commission rates are deliberately left untouched:
 * switching to plan billing stops them being charged, and switching back
 * restores exactly what was configured before rather than losing it.
 */
export async function setMonetizationMode(body = {}) {
    const mode = String(body?.monetizationMode || '').trim().toLowerCase();
    if (mode !== 'commission' && mode !== 'plan') {
        throw new ValidationError('Mode must be either "commission" or "plan"');
    }

    // Single active doc pattern, as in upsertFeeSettings.
    let doc = await FoodFeeSettings.findOne({ isActive: true }).sort({ createdAt: -1 });
    if (!doc) doc = new FoodFeeSettings({ isActive: true });

    const previous = doc.monetizationMode === 'plan' ? 'plan' : 'commission';
    doc.monetizationMode = mode;
    await doc.save();

    // The order path caches this for a minute; without this the switch appears
    // not to have taken, and an admin who reads that as a failed save flips it
    // again.
    const { invalidateMonetizationModeCache } = await import(
        '../../orders/services/foodTransaction.service.js'
    );
    invalidateMonetizationModeCache();

    return { monetizationMode: mode, previous, changed: previous !== mode };
}

export async function upsertFeeSettings(body) {
    if (Array.isArray(body.distanceSlabAdminDeliveryCommission) && body.distanceSlabAdminDeliveryCommission.length) {
        const ids = body.distanceSlabAdminDeliveryCommission.map((r) => r.distanceRuleId);
        const existingRules = await FoodDeliveryCommissionRule.find({ _id: { $in: ids } }).select('_id').lean();
        const found = new Set(existingRules.map((r) => String(r._id)));
        const missing = ids.find((id) => !found.has(String(id)));
        if (missing) {
            throw new ValidationError(`Distance slab rule not found for admin delivery commission: ${missing}`);
        }
    }
    // Single active doc pattern: keep only one active record.
    const existing = await FoodFeeSettings.findOne({ isActive: true }).sort({ createdAt: -1 });

    if (body.platformFee !== undefined && body.platformFee !== null) {
        if (!Number.isFinite(Number(body.platformFee)) || Number(body.platformFee) < 0) {
            throw new ValidationError('Platform fee is required and must be 0 or greater');
        }
    }
    if (body.gstRate !== undefined && body.gstRate !== null) {
        if (!Number.isFinite(Number(body.gstRate)) || Number(body.gstRate) < 0 || Number(body.gstRate) > 100) {
            throw new ValidationError('GST rate is required and must be between 0 and 100');
        }
    }
    if (existing) {
        const $set = {};
        const $unset = {};

        if (body.deliveryFee === null) $unset.deliveryFee = 1;
        else if (body.deliveryFee !== undefined) $set.deliveryFee = body.deliveryFee;

        if (body.deliveryFeeRanges !== undefined) $set.deliveryFeeRanges = body.deliveryFeeRanges;
        if (body.deliveryFeeComputationMode !== undefined) $set.deliveryFeeComputationMode = body.deliveryFeeComputationMode;
        if (body.distanceSlabAdminDeliveryCommission !== undefined) $set.distanceSlabAdminDeliveryCommission = body.distanceSlabAdminDeliveryCommission;
        if (body.deliveryPartnerIncentiveRule !== undefined) $set.deliveryPartnerIncentiveRule = body.deliveryPartnerIncentiveRule;
        // Legacy cleanup: this flow is removed, so always clear nested order-value slabs.
        $set.distanceOrderDeliveryFeeRules = [];

        if (body.freeDeliveryThreshold === null) $unset.freeDeliveryThreshold = 1;
        else if (body.freeDeliveryThreshold !== undefined) $set.freeDeliveryThreshold = body.freeDeliveryThreshold;

        // Normalised and validated before storage, so pricing never has to reason
        // about a half-filled rule.
        if (body.freeDeliveryRule !== undefined) {
            const { validateFreeDeliveryRule } = await import('../../shared/freeDeliveryRule.js');
            const verdict = validateFreeDeliveryRule(body.freeDeliveryRule);
            if (!verdict.ok) throw new ValidationError(verdict.reason);
            $set.freeDeliveryRule = verdict.rule;
        }

        if (body.platformFee === null) $unset.platformFee = 1;
        else if (body.platformFee !== undefined) $set.platformFee = body.platformFee;

        if (body.gstRate === null) $unset.gstRate = 1;
        else if (body.gstRate !== undefined) $set.gstRate = body.gstRate;

        // Clearing it falls back to the statutory 18% rather than storing 0,
        // which would silently stop charging a tax that is still owed.
        if (body.platformFeeGstRate === null) $unset.platformFeeGstRate = 1;
        else if (body.platformFeeGstRate !== undefined) $set.platformFeeGstRate = body.platformFeeGstRate;

        if (body.codOrderLimit === null) $unset.codOrderLimit = 1;
        else if (body.codOrderLimit !== undefined) $set.codOrderLimit = body.codOrderLimit;

        // Clearing it falls back to the built-in ceiling rather than storing 0,
        // which would make every item unorderable.
        if (body.maxOrderQuantityCeiling === null) $unset.maxOrderQuantityCeiling = 1;
        else if (body.maxOrderQuantityCeiling !== undefined) $set.maxOrderQuantityCeiling = body.maxOrderQuantityCeiling;

        if (body.packagingCharge !== undefined) $set.packagingCharge = body.packagingCharge;

        if (body.otherPlatformPrice !== undefined) $set.otherPlatformPrice = body.otherPlatformPrice;

        if (body.isActive !== undefined) $set.isActive = body.isActive;

        const update = {};
        if (Object.keys($set).length) update.$set = $set;
        if (Object.keys($unset).length) update.$unset = $unset;
        if (!Object.keys(update).length) return existing.toObject();

        const updated = await FoodFeeSettings.findByIdAndUpdate(existing._id, update, { new: true }).lean();
        // The ceiling is cached for 30s on the order path; drop it so an admin sees
        // their change take effect immediately rather than on the next window.
        invalidateOrderQuantityCeilingCache();

        // The free delivery rule is advertised on restaurant cards and the dish
        // feed, both cached for minutes. Without this, raising the threshold
        // would leave the old number on screen advertising an offer that no
        // longer exists. The per-restaurant save already does this; the
        // platform-wide one did not.
        try {
            const { invalidatePriceCaches } = await import('../../../../middleware/cache.js');
            await invalidatePriceCaches();
        } catch (cacheErr) {
            console.error('Cache clear after fee settings save failed:', cacheErr?.message || cacheErr);
        }
        return updated;
    }

    const payload = {
        deliveryFeeRanges: body.deliveryFeeRanges ?? [],
        deliveryFeeComputationMode: body.deliveryFeeComputationMode || 'distance_order_value',
        distanceOrderDeliveryFeeRules: [],
        distanceSlabAdminDeliveryCommission: body.distanceSlabAdminDeliveryCommission ?? [],
        deliveryPartnerIncentiveRule: body.deliveryPartnerIncentiveRule ?? {
            isEnabled: false,
            minOrderAmount: 0,
            incentivePercent: 0
        },
        platformFee: body.platformFee !== undefined && body.platformFee !== null ? body.platformFee : 0,
        gstRate: body.gstRate !== undefined && body.gstRate !== null ? body.gstRate : 0,
        isActive: body.isActive !== false
    };
    if (body.deliveryFee !== undefined && body.deliveryFee !== null) payload.deliveryFee = body.deliveryFee;
    if (body.freeDeliveryThreshold !== undefined && body.freeDeliveryThreshold !== null) payload.freeDeliveryThreshold = body.freeDeliveryThreshold;
    if (body.freeDeliveryRule !== undefined) payload.freeDeliveryRule = body.freeDeliveryRule;
    if (body.codOrderLimit !== undefined && body.codOrderLimit !== null) payload.codOrderLimit = body.codOrderLimit;
    if (body.maxOrderQuantityCeiling !== undefined && body.maxOrderQuantityCeiling !== null) payload.maxOrderQuantityCeiling = body.maxOrderQuantityCeiling;
    if (body.packagingCharge !== undefined) payload.packagingCharge = body.packagingCharge;
    if (body.otherPlatformPrice !== undefined) payload.otherPlatformPrice = body.otherPlatformPrice;
    if (body.platformFeeGstRate !== undefined && body.platformFeeGstRate !== null) {
        payload.platformFeeGstRate = body.platformFeeGstRate;
    }

    const created = await FoodFeeSettings.create(payload);
    invalidateOrderQuantityCeilingCache();
    return created.toObject();
}

// ----- Referral Settings (admin) -----
export async function getReferralSettings() {
    const doc = await FoodReferralSettings.findOne({ isActive: true }).sort({ createdAt: -1 }).lean();
    return { referralSettings: doc || null };
}

export async function upsertReferralSettings(body = {}) {
    const existing = await FoodReferralSettings.findOne({ isActive: true }).sort({ createdAt: -1 });
    if (existing) {
        const $set = {};

        if (body.referralRewardUser !== undefined) $set.referralRewardUser = Math.max(0, Number(body.referralRewardUser) || 0);
        if (body.referralRewardDelivery !== undefined) $set.referralRewardDelivery = Math.max(0, Number(body.referralRewardDelivery) || 0);
        if (body.referralLimitUser !== undefined) $set.referralLimitUser = Math.max(0, Number(body.referralLimitUser) || 0);
        if (body.referralLimitDelivery !== undefined) $set.referralLimitDelivery = Math.max(0, Number(body.referralLimitDelivery) || 0);
        if (body.isActive !== undefined) $set.isActive = Boolean(body.isActive);

        if (!Object.keys($set).length) return existing.toObject();
        const updated = await FoodReferralSettings.findByIdAndUpdate(existing._id, { $set }, { new: true }).lean();
        return updated;
    }

    const created = await FoodReferralSettings.create({
        referralRewardUser: Math.max(0, Number(body.referralRewardUser) || 0),
        referralRewardDelivery: Math.max(0, Number(body.referralRewardDelivery) || 0),
        referralLimitUser: Math.max(0, Number(body.referralLimitUser) || 0),
        referralLimitDelivery: Math.max(0, Number(body.referralLimitDelivery) || 0),
        isActive: body.isActive !== false
    });
    return created.toObject();
}

// ----- Safety / Emergency Reports (admin) -----
export async function getSafetyEmergencyReports(query = {}) {
    const limit = Math.min(Math.max(parseInt(query.limit, 10) || 10, 1), 100);
    const page = Math.max(parseInt(query.page, 10) || 1, 1);
    const skip = (page - 1) * limit;

    const filter = {};
    if (query.status && ['unread', 'read', 'urgent', 'resolved'].includes(String(query.status))) {
        filter.status = String(query.status);
    }
    if (query.priority && ['low', 'medium', 'high', 'critical'].includes(String(query.priority))) {
        filter.priority = String(query.priority);
    }
    if (query.search && String(query.search).trim()) {
        const raw = String(query.search).trim().slice(0, 120);
        const term = raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        filter.$or = [
            { userName: { $regex: term, $options: 'i' } },
            { userEmail: { $regex: term, $options: 'i' } },
            { message: { $regex: term, $options: 'i' } }
        ];
    }

    const [list, total] = await Promise.all([
        FoodSafetyEmergencyReport.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
        FoodSafetyEmergencyReport.countDocuments(filter)
    ]);

    return {
        safetyEmergencies: list || [],
        pagination: { page, limit, total, pages: Math.ceil(total / limit) || 1 }
    };
}

export async function updateSafetyEmergencyStatus(id, status) {
    if (!id || !mongoose.Types.ObjectId.isValid(id)) throw new ValidationError('Invalid report id');
    const next = String(status);
    if (!['unread', 'read', 'urgent', 'resolved'].includes(next)) throw new ValidationError('Invalid status');
    const updated = await FoodSafetyEmergencyReport.findByIdAndUpdate(
        id,
        { $set: { status: next } },
        { new: true }
    ).lean();
    return updated;
}

export async function updateSafetyEmergencyPriority(id, priority) {
    if (!id || !mongoose.Types.ObjectId.isValid(id)) throw new ValidationError('Invalid report id');
    const next = String(priority);
    if (!['low', 'medium', 'high', 'critical'].includes(next)) throw new ValidationError('Invalid priority');
    const updated = await FoodSafetyEmergencyReport.findByIdAndUpdate(
        id,
        { $set: { priority: next } },
        { new: true }
    ).lean();
    return updated;
}

export async function deleteSafetyEmergencyReport(id) {
    if (!id || !mongoose.Types.ObjectId.isValid(id)) throw new ValidationError('Invalid report id');
    const deleted = await FoodSafetyEmergencyReport.findByIdAndDelete(id).lean();
    return deleted;
}

export async function getContactMessages(query = {}) {
    const limit = Math.min(Math.max(parseInt(query.limit, 10) || 10, 1), 100);
    const page = Math.max(parseInt(query.page, 10) || 1, 1);
    const skip = (page - 1) * limit;

    // Fix old records with 'User' instead of 'FoodUser' for population to work
    await FeedbackExperience.updateMany({ userModel: 'User' }, { $set: { userModel: 'FoodUser' } });

    const filter = {};
    if (query.rating && !isNaN(query.rating)) {
        filter.rating = parseInt(query.rating);
    }

    if (query.search && String(query.search).trim()) {
        const term = String(query.search).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const searchRegex = new RegExp(term, 'i');
        
        const [users, restaurants, partners] = await Promise.all([
            FoodUser.find({
                $or: [{ name: searchRegex }, { email: searchRegex }, { phone: searchRegex }]
            }).select('_id').lean(),
            FoodRestaurant.find({
                $or: [{ restaurantName: searchRegex }, { ownerEmail: searchRegex }, { ownerPhone: searchRegex }]
            }).select('_id').lean(),
            FoodDeliveryPartner.find({
                $or: [{ name: searchRegex }, { email: searchRegex }, { phone: searchRegex }]
            }).select('_id').lean()
        ]);

        filter.$or = [
            { comment: searchRegex },
            { userId: { $in: [...users.map(u => u._id), ...restaurants.map(r => r._id), ...partners.map(p => p._id)] } }
        ];
    }

    const [list, total] = await Promise.all([
        FeedbackExperience.find(filter)
            .sort({ createdAt: -1 })
            .skip(skip)
            .limit(limit)
            .populate('userId')
            .lean(),
        FeedbackExperience.countDocuments(filter)
    ]);

    const reviews = list.map((doc) => {
        const user = (doc.userId && typeof doc.userId === 'object') ? doc.userId : {};
        return {
            _id: doc._id,
            customer: {
                name: user.name || user.restaurantName || 'Unknown',
                email: user.email || user.ownerEmail || 'N/A',
                phone: user.phone || user.ownerPhone || 'N/A'
            },
            comment: doc.comment || '',
            rating: doc.rating || 0,
            submittedAt: doc.createdAt,
            module: doc.module
        };
    });

    return {
        reviews,
        pagination: {
            total,
            page,
            limit,
            totalPages: Math.ceil(total / limit) || 1
        }
    };
}

// ----- Delivery Cash Limit (admin) -----
export async function getDeliveryCashLimitSettings() {
    const doc = await FoodDeliveryCashLimit.findOne({ isActive: true }).sort({ createdAt: -1 }).lean();
    
    // FoodFeeSettings is already imported at the top of this file
    const feeDoc = await FoodFeeSettings.findOne({ isActive: true }).sort({ createdAt: -1 }).lean();
    
    const deliveryCashLimit = Number(feeDoc?.codOrderLimit) || Number(doc?.deliveryCashLimit) || 0;
    
    return {
        deliveryCashLimit: deliveryCashLimit,
        deliveryWithdrawalLimit: Number(doc?.deliveryWithdrawalLimit) || 100,
        // 0 = security-deposit feature off (no gating / no locking).
        deliverySecurityDeposit: Math.max(0, Number(doc?.deliverySecurityDeposit) || 0)
    };
}

export async function upsertDeliveryCashLimitSettings(body = {}) {
    const existing = await FoodDeliveryCashLimit.findOne({ isActive: true }).sort({ createdAt: -1 });
    const nextCashLimit = body.deliveryCashLimit;
    const nextWithdrawalLimit = body.deliveryWithdrawalLimit;
    const nextSecurityDeposit = body.deliverySecurityDeposit;

    if (existing) {
        if (nextCashLimit !== undefined) existing.deliveryCashLimit = Math.max(0, Number(nextCashLimit) || 0);
        if (nextWithdrawalLimit !== undefined) existing.deliveryWithdrawalLimit = Math.max(0, Number(nextWithdrawalLimit) || 0);
        if (nextSecurityDeposit !== undefined) existing.deliverySecurityDeposit = Math.max(0, Number(nextSecurityDeposit) || 0);
        await existing.save();
        return {
            deliveryCashLimit: existing.deliveryCashLimit,
            deliveryWithdrawalLimit: existing.deliveryWithdrawalLimit,
            deliverySecurityDeposit: Math.max(0, Number(existing.deliverySecurityDeposit) || 0)
        };
    }

    const created = await FoodDeliveryCashLimit.create({
        deliveryCashLimit: nextCashLimit !== undefined ? Math.max(0, Number(nextCashLimit) || 0) : 0,
        deliveryWithdrawalLimit: nextWithdrawalLimit !== undefined ? Math.max(0, Number(nextWithdrawalLimit) || 0) : 100,
        deliverySecurityDeposit: nextSecurityDeposit !== undefined ? Math.max(0, Number(nextSecurityDeposit) || 0) : 0,
        isActive: true
    });

    return {
        deliveryCashLimit: created.deliveryCashLimit,
        deliveryWithdrawalLimit: created.deliveryWithdrawalLimit,
        deliverySecurityDeposit: Math.max(0, Number(created.deliverySecurityDeposit) || 0)
    };
}

export async function getRestaurantWithdrawalSettings() {
    const doc = await FoodRestaurantWithdrawalSetting.findOne({ isActive: true }).sort({ createdAt: -1 }).lean();
    const settings = doc || { minimumWithdrawalAmount: 0, isActive: true };
    return {
        minimumWithdrawalAmount: Number(settings.minimumWithdrawalAmount) || 0
    };
}

export async function upsertRestaurantWithdrawalSettings(body = {}) {
    const rawAmount = body.minimumWithdrawalAmount;
    const parsedAmount = Number(rawAmount);

    if (!Number.isInteger(parsedAmount) || parsedAmount < 0) {
        throw new ValidationError('Minimum withdrawal amount must be a whole number greater than or equal to 0');
    }

    const existing = await FoodRestaurantWithdrawalSetting.findOne({ isActive: true }).sort({ createdAt: -1 });

    if (existing) {
        existing.minimumWithdrawalAmount = parsedAmount;
        await existing.save();
        return {
            minimumWithdrawalAmount: existing.minimumWithdrawalAmount
        };
    }

    const created = await FoodRestaurantWithdrawalSetting.create({
        minimumWithdrawalAmount: parsedAmount,
        isActive: true
    });

    return {
        minimumWithdrawalAmount: created.minimumWithdrawalAmount
    };
}

// ----- Delivery Emergency Help (admin) -----
export async function getDeliveryEmergencyHelp() {
    const doc = await FoodDeliveryEmergencyHelp.findOne({ isActive: true }).sort({ createdAt: -1 }).lean();
    const data = doc || {
        medicalEmergency: '',
        accidentHelpline: '',
        contactPolice: '',
        insurance: '',
        isActive: true
    };
    return {
        medicalEmergency: data.medicalEmergency || '',
        accidentHelpline: data.accidentHelpline || '',
        contactPolice: data.contactPolice || '',
        insurance: data.insurance || ''
    };
}

export async function upsertDeliveryEmergencyHelp(body = {}) {
    const existing = await FoodDeliveryEmergencyHelp.findOne({ isActive: true }).sort({ createdAt: -1 });
    if (existing) {
        if (body.medicalEmergency !== undefined) existing.medicalEmergency = String(body.medicalEmergency || '').trim();
        if (body.accidentHelpline !== undefined) existing.accidentHelpline = String(body.accidentHelpline || '').trim();
        if (body.contactPolice !== undefined) existing.contactPolice = String(body.contactPolice || '').trim();
        if (body.insurance !== undefined) existing.insurance = String(body.insurance || '').trim();
        await existing.save();
        return {
            medicalEmergency: existing.medicalEmergency || '',
            accidentHelpline: existing.accidentHelpline || '',
            contactPolice: existing.contactPolice || '',
            insurance: existing.insurance || ''
        };
    }
    const created = await FoodDeliveryEmergencyHelp.create({
        medicalEmergency: String(body.medicalEmergency || '').trim(),
        accidentHelpline: String(body.accidentHelpline || '').trim(),
        contactPolice: String(body.contactPolice || '').trim(),
        insurance: String(body.insurance || '').trim(),
        isActive: true
    });
    return {
        medicalEmergency: created.medicalEmergency || '',
        accidentHelpline: created.accidentHelpline || '',
        contactPolice: created.contactPolice || '',
        insurance: created.insurance || ''
    };
}

export async function getRestaurantReviews(query = {}) {
    const limit = Math.min(Math.max(parseInt(query.limit, 10) || 50, 1), 1000);
    const page = Math.max(parseInt(query.page, 10) || 1, 1);
    const skip = (page - 1) * limit;

    const filter = {
        'ratings.restaurant.rating': { $exists: true, $ne: null }
    };

    if (query.search && String(query.search).trim()) {
        const term = String(query.search).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const searchRegex = new RegExp(term, 'i');
        
        const restaurants = await FoodRestaurant.find({
            $or: [{ restaurantName: searchRegex }]
        }).select('_id').lean();
        
        const customers = await FoodUser.find({
            $or: [{ name: searchRegex }, { email: searchRegex }]
        }).select('_id').lean();

        filter.$or = [
            { orderId: searchRegex },
            { 'ratings.restaurant.comment': searchRegex },
            { restaurantId: { $in: restaurants.map(r => r._id) } },
            { userId: { $in: customers.map(c => c._id) } }
        ];
    }

    const [docs, total] = await Promise.all([
        FoodOrder.find(filter)
            .sort({ createdAt: -1 })
            .skip(skip)
            .limit(limit)
            .populate('userId', 'name email phone')
            .populate('restaurantId', 'restaurantName')
            .select('orderId userId restaurantId ratings.restaurant createdAt')
            .lean(),
        FoodOrder.countDocuments(filter)
    ]);

    const reviews = docs.map((doc, index) => ({
        sl: skip + index + 1,
        orderId: doc.orderId,
        restaurant: doc.restaurantId?.restaurantName || 'Unknown',
        restaurantId: doc.restaurantId?._id || 'N/A',
        customer: doc.userId?.name || 'Unknown',
        customerId: doc.userId?._id || 'N/A',
        review: doc.ratings?.restaurant?.comment || '',
        rating: doc.ratings?.restaurant?.rating || 0,
        submittedAt: doc.createdAt
    }));

    return { reviews, total, page, limit };
}

export async function getRestaurantById(id) {
    if (!id || !mongoose.Types.ObjectId.isValid(id)) return null;
    return FoodRestaurant.findById(id)
        .select('-__v')
        .populate('zoneId', 'name zoneName serviceLocation isActive')
        .lean();
}

export async function getRestaurantAnalytics(restaurantId) {
    if (!restaurantId || !mongoose.Types.ObjectId.isValid(restaurantId)) return null;
    const rId = new mongoose.Types.ObjectId(restaurantId);

    const [restaurant, commissionDoc, orders, txRows] = await Promise.all([
        FoodRestaurant.findById(rId).lean(),
        FoodRestaurantCommission.findOne({ restaurantId: rId, status: { $ne: false } }).lean(),
        FoodOrder.find({ restaurantId: rId }).lean(),
        FoodTransaction.find({ restaurantId: rId })
            .populate('orderId', 'orderStatus createdAt pricing')
            .sort({ createdAt: -1 })
            .lean(),
    ]);

    if (!restaurant) return null;

    const now = new Date();
    const currentMonth = now.getMonth();
    const currentYear = now.getFullYear();

    const completedOrders = orders.filter(o => o.orderStatus === 'delivered');
    const cancelledOrders = orders.filter(o => ['cancelled_by_user', 'cancelled_by_restaurant', 'cancelled_by_admin'].includes(o.orderStatus));

    // Money metrics should come from the ledger (FoodTransaction), not FoodOrder.
    const completedTx = (txRows || []).filter((tx) => {
        const orderStatus = tx?.orderId?.orderStatus;
        if (orderStatus) return orderStatus === 'delivered';
        return tx?.status === 'captured' || tx?.status === 'authorized' || tx?.status === 'settled';
    });

    const sum = (arr, pick) => (arr || []).reduce((s, it) => s + (Number(pick(it)) || 0), 0);

    // 1) Total order value (gross customer paid)
    const totalRevenue = sum(completedTx, (tx) => tx?.amounts?.totalCustomerPaid ?? tx?.pricing?.total ?? tx?.orderId?.pricing?.total);

    // 2) Restaurant share (payout to restaurant)
    const restaurantEarning = sum(completedTx, (tx) => tx?.amounts?.restaurantShare);

    // 3) Restaurant commission paid to admin
    const totalCommission = sum(completedTx, (tx) => tx?.amounts?.restaurantCommission ?? tx?.pricing?.restaurantCommission);

    // 4) Restaurant profit (in this system, equals restaurant share)
    const restaurantProfit = restaurantEarning;

    const monthlyOrdersList = orders.filter(o => {
        const d = new Date(o.createdAt);
        return d.getMonth() === currentMonth && d.getFullYear() === currentYear;
    });
    const monthlyCompletedTx = completedTx.filter((tx) => {
        const d = new Date(tx?.createdAt || tx?.orderId?.createdAt || 0);
        return d.getMonth() === currentMonth && d.getFullYear() === currentYear;
    });
    const monthlyProfit = sum(monthlyCompletedTx, (tx) => tx?.amounts?.restaurantShare);

    const yearlyOrdersList = orders.filter(o => {
        const d = new Date(o.createdAt);
        return d.getFullYear() === currentYear;
    });
    const yearlyCompletedTx = completedTx.filter((tx) => {
        const d = new Date(tx?.createdAt || tx?.orderId?.createdAt || 0);
        return d.getFullYear() === currentYear;
    });
    const yearlyProfit = sum(yearlyCompletedTx, (tx) => tx?.amounts?.restaurantShare);

    const totalOrdersCount = orders.length;
    const avgOrderValue = completedTx.length > 0 ? totalRevenue / completedTx.length : 0;

    const uniqueCustomers = new Set(orders.map(o => String(o.userId))).size;
    const customerOrderCounts = orders.reduce((acc, o) => {
        const uid = String(o.userId);
        acc[uid] = (acc[uid] || 0) + 1;
        return acc;
    }, {});
    const repeatCustomers = Object.values(customerOrderCounts).filter(count => count > 1).length;

    // 5) Restaurant commission percent
    const commissionType = commissionDoc?.defaultCommission?.type || 'percentage';
    const commissionValue = Number(commissionDoc?.defaultCommission?.value || 0) || 0;
    const completedSubtotal = sum(completedTx, (tx) => tx?.pricing?.subtotal ?? tx?.orderId?.pricing?.subtotal);
    const computedCommissionPercent =
        commissionType === 'percentage'
            ? commissionValue
            : (completedSubtotal > 0 ? (totalCommission / completedSubtotal) * 100 : 0);

    const analytics = {
        totalOrders: totalOrdersCount,
        cancelledOrders: cancelledOrders.length,
        completedOrders: completedOrders.length,
        averageRating: Number(restaurant.rating || 0),
        totalRatings: Number(restaurant.totalRatings || 0),
        commissionPercentage: computedCommissionPercent,
        monthlyProfit,
        yearlyProfit,
        averageOrderValue: avgOrderValue,
        totalRevenue,
        totalCommission,
        restaurantEarning, // restaurant share
        restaurantProfit,
        monthlyOrders: monthlyOrdersList.length,
        yearlyOrders: yearlyOrdersList.length,
        averageMonthlyProfit: monthlyProfit, // Placeholder: can be improved if historical data exists
        averageYearlyProfit: yearlyProfit,   // Placeholder: can be improved if historical data exists
        status: restaurant.status === 'approved' ? 'active' : 'inactive',
        joinDate: restaurant.createdAt,
        totalCustomers: uniqueCustomers,
        repeatCustomers,
        cancellationRate: totalOrdersCount > 0 ? (cancelledOrders.length / totalOrdersCount) * 100 : 0,
        completionRate: totalOrdersCount > 0 ? (completedOrders.length / totalOrdersCount) * 100 : 0
    };

    const paymentSummary = {
        // Pricing (what customer paid components)
        subtotal: sum(completedTx, (tx) => tx?.pricing?.subtotal ?? tx?.orderId?.pricing?.subtotal),
        tax: sum(completedTx, (tx) => tx?.pricing?.tax ?? tx?.amounts?.taxAmount ?? tx?.orderId?.pricing?.tax),
        packagingFee: sum(completedTx, (tx) => tx?.pricing?.packagingFee ?? tx?.orderId?.pricing?.packagingFee),
        deliveryFee: sum(completedTx, (tx) => tx?.pricing?.deliveryFee ?? tx?.orderId?.pricing?.deliveryFee),
        platformFee: sum(completedTx, (tx) => tx?.pricing?.platformFee ?? tx?.orderId?.pricing?.platformFee),
        discount: sum(completedTx, (tx) => tx?.pricing?.discount ?? tx?.orderId?.pricing?.discount),
        total: totalRevenue,
        currency: 'INR',

        // Split (who got what)
        restaurantShare: restaurantEarning,
        restaurantCommission: totalCommission,
        riderShare: sum(completedTx, (tx) => tx?.amounts?.riderShare),
        platformNetProfit: sum(completedTx, (tx) => tx?.amounts?.platformNetProfit),
    };

    return { restaurant, analytics, paymentSummary };
}

export async function getRestaurantMenuById(id) {
    if (!id || !mongoose.Types.ObjectId.isValid(id)) return null;
    const doc = await FoodRestaurant.findById(id).select('menu').lean();
    if (!doc) return null;
    return doc.menu || { sections: [] };
}

export async function updateRestaurantMenuById(id, menu) {
    if (!id || !mongoose.Types.ObjectId.isValid(id)) return null;
    const doc = await FoodRestaurant.findById(id);
    if (!doc) return null;
    const sections = Array.isArray(menu?.sections) ? menu.sections : [];
    doc.menu = { sections };
    await doc.save();
    return doc.menu || { sections: [] };
}

export async function getPendingRestaurants() {
    const restaurants = await FoodRestaurant.find({ status: { $in: ['pending', 'rejected'] } })
        .populate('zoneId', 'name zoneName')
        .sort({ createdAt: -1 })
        .lean();
    return restaurants.map((r, i) => ({
        ...r,
        sl: i + 1,
        zone: r.zoneId?.zoneName || r.zoneId?.name || null,
    }));
}

export async function updateRestaurantById(id, body = {}) {
    if (!id || !mongoose.Types.ObjectId.isValid(id)) return null;
    const doc = await FoodRestaurant.findById(id);
    if (!doc) return null;

    const toStr = (v) => (v != null ? String(v).trim() : '');
    const toFinite = (v) => {
        const n = Number(v);
        return Number.isFinite(n) ? n : undefined;
    };

    if (body.name !== undefined || body.restaurantName !== undefined) {
        const name = toStr(body.name !== undefined ? body.name : body.restaurantName);
        if (!name) throw new ValidationError('Restaurant name cannot be empty');
        doc.restaurantName = name;
    }

    if (body.ownerName !== undefined) doc.ownerName = toStr(body.ownerName);
    if (body.ownerEmail !== undefined) doc.ownerEmail = toStr(body.ownerEmail).toLowerCase();
    if (body.ownerPhone !== undefined) doc.ownerPhone = toStr(body.ownerPhone);
    if (body.primaryContactNumber !== undefined) doc.primaryContactNumber = toStr(body.primaryContactNumber);

    if (body.pureVegRestaurant !== undefined) {
        doc.pureVegRestaurant = parseBooleanLike(body.pureVegRestaurant, 'pureVegRestaurant');
    }

    if (body.isAcceptingOrders !== undefined) {
        doc.isAcceptingOrders = parseBooleanLike(body.isAcceptingOrders, 'isAcceptingOrders');
    }

    // Position in the customer app's list for this restaurant's zone; blank clears it.
    if (body.displayOrder !== undefined) {
        const raw = body.displayOrder;
        if (raw === null || raw === '') {
            doc.displayOrder = null;
        } else {
            const n = Number(raw);
            if (!Number.isInteger(n) || n < 1 || n > 9999) {
                throw new ValidationError('Display order must be a whole number from 1 to 9999, or blank');
            }
            doc.displayOrder = n;
        }
    }

    if (body.cuisines !== undefined) {
        if (Array.isArray(body.cuisines)) {
            doc.cuisines = body.cuisines
                .map((c) => toStr(c))
                .filter(Boolean)
                .slice(0, 50);
        } else if (typeof body.cuisines === 'string') {
            doc.cuisines = body.cuisines
                .split(',')
                .map((c) => toStr(c))
                .filter(Boolean)
                .slice(0, 50);
        } else {
            throw new ValidationError('cuisines must be an array or comma-separated string');
        }
    }

    if (body.openingTime !== undefined) doc.openingTime = normalizeRestaurantTime(body.openingTime) || '';
    if (body.closingTime !== undefined) doc.closingTime = normalizeRestaurantTime(body.closingTime) || '';
    validateOpeningClosingTimes(doc.openingTime, doc.closingTime);
    if (body.openDays !== undefined && Array.isArray(body.openDays)) {
        doc.openDays = body.openDays.map(d => toStr(d)).filter(Boolean);
    }
    if (body.offer !== undefined) doc.offer = toStr(body.offer);

    if (body.estimatedDeliveryTime !== undefined) {
        doc.estimatedDeliveryTime = toStr(body.estimatedDeliveryTime);
    }
    if (body.estimatedDeliveryTimeMinutes !== undefined) {
        const minutes = toFiniteNumber(body.estimatedDeliveryTimeMinutes);
        if (minutes === null) {
            doc.estimatedDeliveryTimeMinutes = undefined;
        } else if (minutes < 0) {
            throw new ValidationError('estimatedDeliveryTimeMinutes must be >= 0');
        } else {
            doc.estimatedDeliveryTimeMinutes = Math.round(minutes);
        }
    }

    // Business & Docs
    if (body.panNumber !== undefined) doc.panNumber = toStr(body.panNumber);
    if (body.nameOnPan !== undefined) doc.nameOnPan = toStr(body.nameOnPan);
    if (body.gstRegistered !== undefined) doc.gstRegistered = parseBooleanLike(body.gstRegistered, 'gstRegistered');
    if (body.gstNumber !== undefined) doc.gstNumber = toStr(body.gstNumber);
    if (body.gstLegalName !== undefined) doc.gstLegalName = toStr(body.gstLegalName);
    if (body.gstAddress !== undefined) doc.gstAddress = toStr(body.gstAddress);
    // Whether this restaurant's menu prices already include GST. Set here, by the
    // admin, and nowhere else -- the restaurant panel no longer offers it.
    if (body.priceIncludesGst !== undefined) {
        doc.priceIncludesGst = parseBooleanLike(body.priceIncludesGst, 'priceIncludesGst');
    }
    if (body.fssaiNumber !== undefined) doc.fssaiNumber = toStr(body.fssaiNumber);
    if (body.fssaiExpiry !== undefined) doc.fssaiExpiry = body.fssaiExpiry ? new Date(body.fssaiExpiry) : undefined;

    // Bank Details
    if (body.accountNumber !== undefined) doc.accountNumber = toStr(body.accountNumber);
    if (body.ifscCode !== undefined) doc.ifscCode = toStr(body.ifscCode);
    if (body.accountHolderName !== undefined) doc.accountHolderName = toStr(body.accountHolderName);
    if (body.accountType !== undefined) doc.accountType = toStr(body.accountType);

    // Featured Info
    if (body.featuredDish !== undefined) doc.featuredDish = toStr(body.featuredDish);
    if (body.featuredPrice !== undefined) doc.featuredPrice = toFinite(body.featuredPrice);

    // Images
    const getUrl = (v) => (v && typeof v === 'object' ? v.url : v);
    if (body.profileImage !== undefined) doc.profileImage = toStr(getUrl(body.profileImage)) || undefined;
    if (body.panImage !== undefined) doc.panImage = toStr(getUrl(body.panImage)) || undefined;
    if (body.gstImage !== undefined) doc.gstImage = toStr(getUrl(body.gstImage)) || undefined;
    if (body.fssaiImage !== undefined) doc.fssaiImage = toStr(getUrl(body.fssaiImage)) || undefined;

    if (body.menuImages !== undefined) {
        if (Array.isArray(body.menuImages)) {
            doc.menuImages = body.menuImages.map(m => toStr(getUrl(m))).filter(Boolean);
        } else {
            doc.menuImages = [toStr(getUrl(body.menuImages))].filter(Boolean);
        }
    }

    await doc.save();
    return FoodRestaurant.findById(id).select('-__v').populate('zoneId', 'name zoneName serviceLocation isActive').lean();
}

export async function updateRestaurantStatus(id, body = {}) {
    if (!id || !mongoose.Types.ObjectId.isValid(id)) return null;
    const raw = body.status !== undefined ? body.status : body.isActive;
    const isActive = parseBooleanLike(raw, 'status');
    const status = isActive ? 'approved' : 'rejected';

    return FoodRestaurant.findByIdAndUpdate(
        id,
        {
            $set: {
                status,
                approvedAt: isActive ? new Date() : undefined,
                rejectedAt: isActive ? undefined : new Date(),
                rejectionReason: isActive ? undefined : 'Disabled by admin'
            }
        },
        { new: true, runValidators: false }
    ).lean();
}

export async function updateRestaurantLocation(id, body = {}) {
    if (!id || !mongoose.Types.ObjectId.isValid(id)) return null;
    const doc = await FoodRestaurant.findById(id);
    if (!doc) return null;

    const source = (body.location && typeof body.location === 'object') ? body.location : body;
    const toStr = (v) => (v != null ? String(v).trim() : '');

    const coordinates = Array.isArray(source.coordinates) ? source.coordinates : [];
    const lngFromCoordinates = toFiniteNumber(coordinates[0]);
    const latFromCoordinates = toFiniteNumber(coordinates[1]);
    const latitude = toFiniteNumber(source.latitude ?? latFromCoordinates);
    const longitude = toFiniteNumber(source.longitude ?? lngFromCoordinates);

    const addressLine1 = toStr(source.addressLine1 || source.formattedAddress || source.address);
    const addressLine2 = toStr(source.addressLine2);
    const area = toStr(source.area);
    const city = toStr(source.city);
    const state = toStr(source.state);
    const pincode = toStr(source.pincode || source.zipCode || source.postalCode);
    const landmark = toStr(source.landmark);
    const formattedAddress = toStr(source.formattedAddress || source.address || addressLine1);

    if (!doc.location || typeof doc.location !== 'object') {
        doc.location = { type: 'Point' };
    }
    doc.location.type = 'Point';
    if (latitude !== null && longitude !== null) {
        doc.location.latitude = latitude;
        doc.location.longitude = longitude;
        doc.location.coordinates = [longitude, latitude];
    }
    doc.location.formattedAddress = formattedAddress;
    doc.location.address = toStr(source.address || formattedAddress);
    doc.location.addressLine1 = addressLine1;
    doc.location.addressLine2 = addressLine2;
    doc.location.area = area;
    doc.location.city = city;
    doc.location.state = state;
    doc.location.pincode = pincode;
    doc.location.landmark = landmark;

    // Keep flat fields in sync for legacy readers.
    doc.addressLine1 = addressLine1;
    doc.addressLine2 = addressLine2;
    doc.area = area;
    doc.city = city;
    doc.state = state;
    doc.pincode = pincode;
    doc.landmark = landmark;

    if (body.zoneId !== undefined) {
        const zoneId = String(body.zoneId || '').trim();
        if (!zoneId) {
            doc.zoneId = undefined;
        } else if (!mongoose.Types.ObjectId.isValid(zoneId)) {
            throw new ValidationError('Invalid zoneId');
        } else {
            doc.zoneId = new mongoose.Types.ObjectId(zoneId);
        }
    }

    await doc.save();
    return FoodRestaurant.findById(id).select('-__v').populate('zoneId', 'name zoneName serviceLocation isActive').lean();
}

// ----- Categories -----
export async function getCategories(query) {
    const limit = Math.min(Math.max(parseInt(query.limit, 10) || 100, 1), 1000);
    const page = Math.max(parseInt(query.page, 10) || 1, 1);
    const skip = (page - 1) * limit;

    const filter = {};
    if (query.search && String(query.search).trim()) {
        const term = String(query.search).trim();
        filter.$or = [{ name: { $regex: term, $options: 'i' } }];
    }
    // Optional zone filter for admin list.
    // - zoneId=global => only global categories (zoneId missing)
    // - zoneId=<ObjectId> => only categories bound to that zone
    if (query.zoneId && String(query.zoneId).trim()) {
        const zid = String(query.zoneId).trim();
        if (zid === 'global') {
            filter.$or = [...(filter.$or || []), { zoneId: { $exists: false } }, { zoneId: null }];
        } else if (mongoose.Types.ObjectId.isValid(zid)) {
            filter.zoneId = new mongoose.Types.ObjectId(zid);
        }
    }
    if (query.approvalStatus) {
        const approvalStatus = String(query.approvalStatus);
        if (approvalStatus === 'pending') {
            filter.$and = [...(filter.$and || []), {
                $or: [
                    { approvalStatus: 'pending' },
                    { approvalStatus: { $exists: false }, isApproved: false }
                ]
            }];
        } else {
            filter.approvalStatus = approvalStatus;
        }
    } else if (query.isApproved !== undefined) {
        if (query.isApproved === true) {
            filter.$and = [...(filter.$and || []), {
                $or: [
                    { approvalStatus: 'approved' },
                    { approvalStatus: { $exists: false }, isApproved: { $ne: false } }
                ]
            }];
        } else {
            filter.$and = [...(filter.$and || []), {
                $or: [
                    { approvalStatus: 'pending' },
                    { approvalStatus: { $exists: false }, isApproved: false }
                ]
            }];
        }
    }

    const [list, total] = await Promise.all([
        FoodCategory.find(filter)
            .sort({ sortOrder: 1, createdAt: -1 })
            .skip(skip)
            .limit(limit)
            .lean(),
        FoodCategory.countDocuments(filter)
    ]);

    const statsById = await backfillLegacyCategoryWorkflow(list);
    const restaurantIds = Array.from(
        new Set(
            list
                .flatMap((category) => [category?.restaurantId, category?.createdByRestaurantId])
                .map((value) => (value ? String(value) : ''))
                .filter(Boolean)
        )
    );
    const restaurants = restaurantIds.length
        ? await FoodRestaurant.find({ _id: { $in: restaurantIds } })
            .select('restaurantName ownerName ownerPhone')
            .lean()
        : [];
    const restaurantMap = new Map(restaurants.map((restaurant) => [String(restaurant._id), restaurant]));

    const hydratedList = list.map((category) => ({
        ...category,
        restaurantId: category?.restaurantId ? restaurantMap.get(String(category.restaurantId)) || category.restaurantId : category.restaurantId,
        createdByRestaurantId: category?.createdByRestaurantId ? restaurantMap.get(String(category.createdByRestaurantId)) || category.createdByRestaurantId : category.createdByRestaurantId
    }));
    const categories = hydratedList.map((category) => serializeCategoryForResponse(category, { includeCounts: true, statsById }));

    return { categories, total, page, limit };
}

export async function createCategory(body) {
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (!name) throw new ValidationError('Category name is required');
    const doc = new FoodCategory({
        name,
        image: typeof body.image === 'string' ? body.image.trim() : '',
        type: typeof body.type === 'string' ? body.type.trim() : '',
        foodTypeScope: normalizeCategoryFoodTypeScope(body.foodTypeScope, 'Both'),
        zoneId:
            body.zoneId && String(body.zoneId).trim()
                ? (() => {
                    const zid = String(body.zoneId).trim();
                    if (zid === 'global') return undefined;
                    if (!mongoose.Types.ObjectId.isValid(zid)) throw new ValidationError('Invalid zoneId');
                    return new mongoose.Types.ObjectId(zid);
                })()
                : undefined,
        isActive: body.isActive !== false,
        sortOrder: Number.isFinite(Number(body.sortOrder)) ? Number(body.sortOrder) : 0,
        // Admin-created categories are globally available immediately.
        approvalStatus: 'approved',
        isApproved: true,
        approvedAt: new Date(),
        rejectionReason: '',
        restaurantId: undefined,
        createdByRestaurantId: undefined
    });
    await doc.save();
    return doc.toObject();
}

export async function approveCategory(id) {
    if (!id || !mongoose.Types.ObjectId.isValid(id)) return null;
    const doc = await FoodCategory.findById(id);
    if (!doc) return null;

    if (!doc.createdByRestaurantId && doc.restaurantId) {
        doc.createdByRestaurantId = doc.restaurantId;
    }
    doc.approvalStatus = 'approved';
    doc.isApproved = true;
    doc.approvedAt = new Date();
    doc.rejectedAt = undefined;
    doc.rejectionReason = '';
    await doc.save();
    return doc.toObject();
}

export async function rejectCategory(id, reason) {
    if (!id || !mongoose.Types.ObjectId.isValid(id)) return null;
    const doc = await FoodCategory.findById(id);
    if (!doc) return null;
    if (!doc.restaurantId && !doc.createdByRestaurantId) {
        throw new ValidationError('Only restaurant-created categories can be rejected');
    }

    if (!doc.createdByRestaurantId && doc.restaurantId) {
        doc.createdByRestaurantId = doc.restaurantId;
    }
    doc.approvalStatus = 'rejected';
    doc.isApproved = false;
    doc.rejectionReason = String(reason || '').trim();
    doc.rejectedAt = new Date();
    doc.approvedAt = undefined;
    await doc.save();
    return doc.toObject();
}

export async function makeCategoryGlobal(id) {
    if (!id || !mongoose.Types.ObjectId.isValid(id)) return null;
    const doc = await FoodCategory.findById(id);
    if (!doc) return null;

    if (!doc.restaurantId && !doc.createdByRestaurantId) {
        return doc.toObject();
    }
    if (String(doc.approvalStatus || '') !== 'approved' && doc.isApproved !== true) {
        throw new ValidationError('Only approved categories can be made global');
    }

    // A global category of this name already exists (another restaurant's copy
    // was made global first): move this one's dishes into it and drop the copy,
    // rather than adding a second one every restaurant sees.
    const nameKey = categoryNameKey(doc.name);
    const twin = (await FoodCategory.find({
        _id: { $ne: doc._id },
        restaurantId: null,
        zoneId: null,
        isActive: { $ne: false },
        approvalStatus: { $ne: 'rejected' },
    }).sort({ createdAt: 1, _id: 1 }).lean()).find((c) => categoryNameKey(c.name) === nameKey);
    if (twin) {
        await FoodItem.updateMany({ categoryId: doc._id }, { $set: { categoryId: twin._id, categoryName: twin.name } });
        await FoodCategory.deleteOne({ _id: doc._id });
        return { ...twin, mergedFrom: String(doc._id) };
    }

    doc.createdByRestaurantId = doc.createdByRestaurantId || doc.restaurantId;
    doc.restaurantId = undefined;
    doc.zoneId = undefined;
    doc.approvalStatus = 'approved';
    doc.isApproved = true;
    doc.rejectionReason = '';
    doc.globalizedAt = new Date();
    doc.approvedAt = doc.approvedAt || new Date();
    await doc.save();
    return doc.toObject();
}

export async function updateCategory(id, body) {
    if (!id || !mongoose.Types.ObjectId.isValid(id)) return null;
    const doc = await FoodCategory.findById(id);
    if (!doc) return null;

    const nextFoodTypeScope = body.foodTypeScope !== undefined
        ? normalizeCategoryFoodTypeScope(body.foodTypeScope, doc.foodTypeScope || 'Both')
        : normalizeCategoryFoodTypeScope(doc.foodTypeScope, 'Both');

    if (body.foodTypeScope !== undefined && nextFoodTypeScope !== 'Both') {
        const incompatibleFoods = await FoodItem.countDocuments({
            categoryId: doc._id,
            foodType: nextFoodTypeScope === 'Veg' ? 'Non-Veg' : 'Veg'
        });
        if (incompatibleFoods > 0) {
            throw new ValidationError(`This category already has ${incompatibleFoods} food item(s) outside the selected diet scope`);
        }
    }

    if (body.name !== undefined) doc.name = String(body.name || '').trim();
    if (body.image !== undefined) doc.image = String(body.image || '').trim();
    if (body.type !== undefined) doc.type = String(body.type || '').trim();
    if (body.foodTypeScope !== undefined) doc.foodTypeScope = nextFoodTypeScope;
    if (!doc.restaurantId && doc.createdByRestaurantId) {
        doc.zoneId = undefined;
    } else if (body.zoneId !== undefined) {
        const raw = String(body.zoneId || '').trim();
        if (!raw || raw === 'global') {
            doc.zoneId = undefined;
        } else {
            if (!mongoose.Types.ObjectId.isValid(raw)) throw new ValidationError('Invalid zoneId');
            doc.zoneId = new mongoose.Types.ObjectId(raw);
        }
    }
    if (body.isActive !== undefined) doc.isActive = body.isActive !== false;
    if (body.sortOrder !== undefined) doc.sortOrder = Number(body.sortOrder) || 0;
    if (!doc.createdByRestaurantId && doc.restaurantId) {
        doc.createdByRestaurantId = doc.restaurantId;
    }
    await doc.save();
    return doc.toObject();
}

export async function deleteCategory(id) {
    if (!id || !mongoose.Types.ObjectId.isValid(id)) return null;
    const inUse = await FoodItem.countDocuments({ categoryId: id });
    if (inUse > 0) {
        throw new ValidationError('Cannot delete category while it has items');
    }
    const deleted = await FoodCategory.findByIdAndDelete(id).lean();
    return deleted ? { id } : null;
}

export async function toggleCategoryStatus(id) {
    if (!id || !mongoose.Types.ObjectId.isValid(id)) return null;
    const doc = await FoodCategory.findById(id);
    if (!doc) return null;
    doc.isActive = !doc.isActive;
    if (!doc.createdByRestaurantId && doc.restaurantId) {
        doc.createdByRestaurantId = doc.restaurantId;
    }
    await doc.save();
    return doc.toObject();
}

// ----- Restaurant Add-ons approval (admin) -----
export async function getRestaurantAddonsAdmin(query = {}) {
    const limit = Math.min(Math.max(parseInt(query.limit, 10) || 50, 1), 200);
    const page = Math.max(parseInt(query.page, 10) || 1, 1);
    const skip = (page - 1) * limit;

    const filter = { isDeleted: { $ne: true } };

    const approvalStatus = String(query.approvalStatus || '').trim();
    if (approvalStatus && ['pending', 'approved', 'rejected'].includes(approvalStatus)) {
        filter.approvalStatus = approvalStatus;
    }

    if (query.restaurantId && mongoose.Types.ObjectId.isValid(String(query.restaurantId))) {
        filter.restaurantId = new mongoose.Types.ObjectId(String(query.restaurantId));
    }

    if (query.search && String(query.search).trim()) {
        const raw = String(query.search).trim().slice(0, 80);
        const term = raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const matchingRestaurantIds = await FoodRestaurant.find({
            restaurantName: { $regex: term, $options: 'i' }
        })
            .select('_id')
            .lean();

        filter.$or = [
            { 'draft.name': { $regex: term, $options: 'i' } },
            { restaurantId: { $in: matchingRestaurantIds.map((restaurant) => restaurant._id) } }
        ];
    }

    const [list, total] = await Promise.all([
        FoodAddon.find(filter)
            .sort({ requestedAt: -1, createdAt: -1 })
            .skip(skip)
            .limit(limit)
            .populate('restaurantId', 'restaurantName ownerName ownerPhone')
            .lean(),
        FoodAddon.countDocuments(filter)
    ]);

    const addons = list.map((a) => ({
        id: a._id,
        _id: a._id,
        restaurantId: a.restaurantId?._id ? String(a.restaurantId._id) : String(a.restaurantId),
        restaurant: a.restaurantId?._id
            ? {
                _id: a.restaurantId._id,
                name: a.restaurantId.restaurantName || '',
                ownerName: a.restaurantId.ownerName || '',
                ownerPhone: a.restaurantId.ownerPhone || ''
            }
            : null,
        approvalStatus: a.approvalStatus || 'pending',
        rejectionReason: a.rejectionReason || '',
        requestedAt: a.requestedAt,
        approvedAt: a.approvedAt,
        rejectedAt: a.rejectedAt,
        isAvailable: a.isAvailable !== false,
        draft: a.draft || null,
        published: a.published || null,
        createdAt: a.createdAt,
        updatedAt: a.updatedAt
    }));

    return { addons, total, page, limit };
}

export async function updateRestaurantAddonAdmin(addonId, body) {
    if (!addonId || !mongoose.Types.ObjectId.isValid(String(addonId))) return null;
    const _id = new mongoose.Types.ObjectId(String(addonId));
    
    const addon = await FoodAddon.findOne({ _id, isDeleted: { $ne: true } });
    if (!addon) return null;

    const updatePayload = {};
    if (body.name !== undefined) updatePayload.name = String(body.name || '').trim();
    if (body.description !== undefined) updatePayload.description = String(body.description || '').trim();
    if (body.price !== undefined) {
        const p = Number(body.price);
        if (!Number.isFinite(p) || p < 0) throw new ValidationError('Price must be a valid positive number');
        updatePayload.price = p;
    }
    if (body.image !== undefined) updatePayload.image = String(body.image || '').trim();
    if (body.images !== undefined && Array.isArray(body.images)) {
        updatePayload.images = body.images.map(img => typeof img === 'string' ? img : img?.url).filter(Boolean);
    } else if (updatePayload.image) {
        updatePayload.images = [updatePayload.image];
    }

    // Update draft fields
    if (addon.draft) {
        Object.assign(addon.draft, updatePayload);
    } else {
        addon.draft = updatePayload;
    }

    // If already approved, update published state as well
    if (addon.approvalStatus === 'approved') {
        if (addon.published) {
            Object.assign(addon.published, updatePayload);
        } else {
            addon.published = updatePayload;
        }
    }

    if (body.isAvailable !== undefined) {
        addon.isAvailable = body.isAvailable === true;
    }

    await addon.save();
    // An approved add-on's price is live: the picker's cached list has to drop
    // it now, or the customer is shown the old price while charged the new one.
    await clearAddonCaches();
    return addon.toObject();
}

/** Clears every cached response carrying an add-on's price, never throwing. */
async function clearAddonCaches() {
    try {
        const { invalidateMenuCaches } = await import('../../../../middleware/cache.js');
        await invalidateMenuCaches();
    } catch (err) {
        console.error('Failed to invalidate caches after an add-on change:', err);
    }
}

/**
 * Soft-delete an add-on from the admin panel.
 * Soft, not hard: approved add-ons may already be referenced by placed orders,
 * and the list queries all filter on `isDeleted`.
 */
export async function deleteRestaurantAddonAdmin(addonId) {
    if (!addonId || !mongoose.Types.ObjectId.isValid(String(addonId))) return null;
    const _id = new mongoose.Types.ObjectId(String(addonId));
    const deleted = await FoodAddon.findOneAndUpdate(
        { _id, isDeleted: { $ne: true } },
        { $set: { isDeleted: true, isAvailable: false } },
        { new: true }
    ).lean();
    // A deleted add-on must leave the picker now, not when its cache expires.
    if (deleted) await clearAddonCaches();
    return deleted;
}

export async function approveRestaurantAddon(addonId) {
    if (!addonId || !mongoose.Types.ObjectId.isValid(String(addonId))) return null;
    const _id = new mongoose.Types.ObjectId(String(addonId));

    // Use update pipeline to copy draft -> published atomically.
    const updated = await FoodAddon.findOneAndUpdate(
        { _id, isDeleted: { $ne: true } },
        [
            {
                $set: {
                    published: '$draft',
                    approvalStatus: 'approved',
                    approvedAt: '$$NOW',
                    rejectedAt: null,
                    rejectionReason: ''
                }
            }
        ],
        { new: true }
    ).lean();

    if (updated?.restaurantId) {
        try {
            const { notifyOwnersSafely } = await import('../../../../core/notifications/firebase.service.js');
            await notifyOwnersSafely(
                [{ ownerType: 'RESTAURANT', ownerId: updated.restaurantId }],
                {
                    title: 'Addon Approved! âœ…',
                    body: `Your addon "${updated.published?.name || 'New Addon'}" has been approved and is now live.`,
                    image: 'https://i.ibb.co/5GzXz7r/Quick Drop-Brand-Image.png',
                    data: {
                        type: 'addon_approved',
                        addonId: String(updated._id),
                        restaurantId: String(updated.restaurantId)
                    }
                }
            );
        } catch (e) {
            console.error('Failed to send addon approval notification:', e);
        }
    }

    // Approval publishes the draft's price; the picker must stop serving the old one.
    if (updated) await clearAddonCaches();
    return updated || null;
}

export async function rejectRestaurantAddon(addonId, reason) {
    if (!addonId || !mongoose.Types.ObjectId.isValid(String(addonId))) return null;
    const _id = new mongoose.Types.ObjectId(String(addonId));
    const rejectionReason = String(reason || '').trim();
    if (!rejectionReason) {
        throw new ValidationError('Rejection reason is required');
    }
    const updated = await FoodAddon.findOneAndUpdate(
        { _id, isDeleted: { $ne: true } },
        {
            $set: {
                approvalStatus: 'rejected',
                rejectionReason,
                rejectedAt: new Date()
            }
        },
        { new: true }
    ).lean();

    if (updated?.restaurantId) {
        try {
            const { notifyOwnersSafely } = await import('../../../../core/notifications/firebase.service.js');
            await notifyOwnersSafely(
                [{ ownerType: 'RESTAURANT', ownerId: updated.restaurantId }],
                {
                    title: 'Addon Rejected âŒ',
                    body: `Your addon request for "${updated.draft?.name || 'New Addon'}" was rejected. Reason: ${rejectionReason}`,
                    image: 'https://i.ibb.co/5GzXz7r/Quick Drop-Brand-Image.png',
                    data: {
                        type: 'addon_rejected',
                        addonId: String(updated._id),
                        restaurantId: String(updated.restaurantId),
                        reason: rejectionReason
                    }
                }
            );
        } catch (e) {
            console.error('Failed to send addon rejection notification:', e);
        }
    }

    return updated || null;
}

// ----- Foods (separate collection) -----
export async function getFoods(query) {
    const limit = Math.min(Math.max(parseInt(query.limit, 10) || 100, 1), 1000);
    const page = Math.max(parseInt(query.page, 10) || 1, 1);
    const skip = (page - 1) * limit;
    const filter = {};

    if (query.restaurantId && mongoose.Types.ObjectId.isValid(query.restaurantId)) {
        filter.restaurantId = query.restaurantId;
    }
    if (query.search && String(query.search).trim()) {
        const term = String(query.search).trim();
        filter.$or = [
            { name: { $regex: term, $options: 'i' } },
            { categoryName: { $regex: term, $options: 'i' } }
        ];
    }
    if (query.approvalStatus && ['pending', 'approved', 'rejected'].includes(String(query.approvalStatus))) {
        filter.approvalStatus = String(query.approvalStatus);
    }

    const [list, total] = await Promise.all([
        FoodItem.find(filter)
            .sort({ createdAt: -1 })
            .skip(skip)
            .limit(limit)
            .lean(),
        FoodItem.countDocuments(filter)
    ]);

    const restaurantIds = Array.from(new Set(list.map((f) => String(f.restaurantId)).filter(Boolean)));
    const restaurants = restaurantIds.length
        ? await FoodRestaurant.find({ _id: { $in: restaurantIds } }).select('restaurantName').lean()
        : [];
    const restaurantMap = new Map(restaurants.map((r) => [String(r._id), r.restaurantName]));

    const foods = list.map((f) => ({
        id: f._id,
        _id: f._id,
        restaurantId: f.restaurantId,
        restaurantName: restaurantMap.get(String(f.restaurantId)) || 'Unknown Restaurant',
        categoryId: f.categoryId || null,
        categoryName: f.categoryName || '',
        name: f.name,
        description: f.description || '',
        price: getFoodDisplayPrice(f),
        // Everything the admin food form SENDS has to come back here too.
        // These were written by the form but not returned, so the fields
        // rendered blank on every edit and the next save cleared whatever the
        // restaurant had set -- a silent round-trip that destroyed data rather
        // than merely failing to show it.
        basePrice: f.basePrice ?? getFoodDisplayPrice(f),
        discountPercent: Number(f.discountPercent) || 0,
        otherPrice: Number(f.otherPrice) || 0,
        /*
         * The formulation figures, resolved rather than read raw, so a dish the
         * backfill has not reached yet reports the percent it is effectively
         * being sold at instead of a bare 0. The admin panel edits against
         * these, and a panel showing 0% on a dish that is visibly discounted is
         * how the last round of pricing confusion started.
         */
        ...(() => {
            const derived = resolveItemDisplayPricing({ ...f, price: getFoodDisplayPrice(f) });
            return {
                formulationPercent: derived.formulationPercent,
                formulationPrice: derived.formulationPrice,
                strikePrice: derived.strikePrice,
            };
        })(),
        availabilitySchedule: f.availabilitySchedule || null,
        variants: serializeFoodVariants(f.variants),
        // The toggle, tri-state on old rows: absent means "sell by variants if"
        // "any exist", which is what those rows always did. Serialised as the
        // resolved boolean so no client re-derives the legacy rule.
        variantsEnabled: f.variantsEnabled !== false,
        variations: serializeFoodVariants(f.variants),
        image: f.image || '',
        foodType: f.foodType || 'Non-Veg',
        isAvailable: f.isAvailable !== false,
        preparationTime: f.preparationTime || '',
        // The dish's own "goes well with" picks, which the admin form edits and
        // posts back. Not returned, the next admin save would clear them.
        suggestedItemIds: (f.suggestedItemIds || []).map((x) => String(x)),
        /*
         * The shelf and free-delivery flags, which the admin form ticks and
         * posts back. They were never returned, so every dish opened with both
         * boxes clear and the next save took it off the shelf -- and recorded
         * that as the admin deliberately excluding it.
         */
        showIn99Store: f.showIn99Store === true,
        ninetyNineStoreExcluded: f.ninetyNineStoreExcluded === true,
        freeDelivery: f.freeDelivery === true,
        // Restaurant-mode packaging: amount per block of units (shared/packagingCharge.js).
        packagingCharge: {
            isEnabled: f.packagingCharge?.isEnabled === true,
            amount: Math.max(0, Number(f.packagingCharge?.amount) || 0),
            unitsPerCharge: Math.max(1, Number(f.packagingCharge?.unitsPerCharge) || 1)
        },
        approvalStatus: f.approvalStatus || 'approved',
        createdAt: f.createdAt,
        updatedAt: f.updatedAt
    }));

    return { foods, total, page, limit };
}

const resolveAdminFoodCategory = async ({ categoryId, categoryName, foodType, pureVegRestaurant }) => {
    let resolvedCategoryId = null;
    let resolvedCategoryName = typeof categoryName === 'string' ? categoryName.trim() : '';
    let categoryDoc = null;

    if (categoryId) {
        if (!mongoose.Types.ObjectId.isValid(categoryId)) {
            throw new ValidationError('Invalid category id');
        }
        categoryDoc = await FoodCategory.findById(categoryId)
            .select('name foodTypeScope')
            .lean();
        if (!categoryDoc?._id) {
            throw new ValidationError('Category not found');
        }
        resolvedCategoryId = categoryDoc._id;
        resolvedCategoryName = categoryDoc.name || resolvedCategoryName;
    }

    if (!resolvedCategoryName) {
        throw new ValidationError('Category is required');
    }

    if (categoryDoc?.foodTypeScope) {
        if (pureVegRestaurant && !categoryAllowedForPureVeg(categoryDoc.foodTypeScope)) {
            throw new ValidationError('Pure veg restaurants can only use veg or mixed categories');
        }
        if (pureVegRestaurant && !pureVegAllowsFoodType(foodType)) {
            throw new ValidationError('Pure veg restaurants can only add veg food');
        }
        if (!categoryAllowsFoodType(categoryDoc.foodTypeScope, foodType)) {
            throw new ValidationError(`This ${categoryDoc.foodTypeScope} category cannot accept ${foodType} food`);
        }
    }

    return {
        categoryId: resolvedCategoryId,
        categoryName: resolvedCategoryName
    };
};

/**
 * Same toggle semantics as the restaurant service: variantsEnabled decides
 * which price is charged, and the flag falls back to "has variants" for callers
 * that predate it. Duplicated logic here is the price of the two panels having
 * separate write paths; both lean on the same shared validators underneath.
 */
const resolveAdminVariantsEnabled = (body = {}, existing = null) => {
    if (body.variantsEnabled !== undefined) {
        return body.variantsEnabled === true || body.variantsEnabled === 'true';
    }
    if (existing && existing.variantsEnabled !== undefined && existing.variantsEnabled !== null) {
        return existing.variantsEnabled === true;
    }
    const touched = body.variants !== undefined || body.variations !== undefined;
    if (touched) {
        return normalizeFoodVariantsInput(extractRawFoodVariants(body)).length > 0;
    }
    return existing ? hasFoodVariants(existing) : false;
};

const getAdminFoodCreatePricing = (body = {}) => {
    const variants = normalizeFoodVariantsInput(extractRawFoodVariants(body));
    const variantsEnabled = resolveAdminVariantsEnabled(body);

    if (variantsEnabled) {
        if (variants.length === 0) {
            throw new ValidationError('Add at least one variant, or switch variants off');
        }
        const from = getFoodDisplayPrice({ variants });
        return { price: from, basePrice: from, discountPercent: 0, variants, variantsEnabled: true };
    }

    let pricing;
    try {
        pricing = resolveItemPricingForWrite({ body, existing: {}, requirePositive: true });
    } catch (error) {
        throw new ValidationError(error.message);
    }
    if (!pricing) throw new ValidationError('Price must be greater than 0');

    return {
        price: pricing.price,
        basePrice: pricing.basePrice,
        discountPercent: pricing.discountPercent,
        formulationPercent: pricing.formulationPercent ?? 0,
        formulationPrice: pricing.formulationPrice ?? pricing.basePrice,
        variants,
        variantsEnabled: false,
    };
};

/** The lowest base among a dish's sizes -- the base behind its "from" price. */
const cheapestVariantBase = (variants = []) => {
    const bases = (Array.isArray(variants) ? variants : [])
        .map((v) => Number(v?.basePrice))
        .filter((n) => Number.isFinite(n) && n > 0);
    return bases.length ? Math.min(...bases) : null;
};

const getAdminFoodUpdatedPricing = (existing = {}, body = {}) => {
    const variantsTouched = body.variants !== undefined || body.variations !== undefined;
    const update = {};

    const variants = variantsTouched
        // `existing` lets the normalizer tell an untouched selling price from a
        // deliberate reprice, so an ordinary save cannot walk a size's base down.
        ? normalizeFoodVariantsInput(extractRawFoodVariants(body), { existing })
        : (existing.variants || []);
    if (variantsTouched) update.variants = variants;

    const variantsEnabled = resolveAdminVariantsEnabled(body, existing);
    if (body.variantsEnabled !== undefined || variantsTouched) {
        update.variantsEnabled = variantsEnabled;
    }

    if (variantsEnabled) {
        if (variants.length === 0) {
            throw new ValidationError('Add at least one variant, or switch variants off');
        }
        /*
         * The dish's own figures mirror its cheapest size -- the "from" price a
         * listing shows. `price` is the cheapest CHARGED price and `basePrice` the
         * cheapest BASE, which are different numbers on a discounted dish.
         *
         * Both used to be set to the charged one. On Margherita Pizza, bases
         * 120/270/390 with 10% off, that wrote the dish's base as 108 on every
         * save, and the next save took it lower again.
         */
        update.price = getFoodDisplayPrice({ variants });
        update.basePrice = cheapestVariantBase(variants) ?? update.price;
        update.discountPercent = 0;
        // The headline's struck figure follows its new cheapest base; a strike
        // stored against the old base wins on the menu and can sit under the price.
        const rebasedHeadline = rebaseFormulationFields(existing, update.basePrice);
        if (rebasedHeadline) update.formulationStrikePrice = rebasedHeadline.formulationStrikePrice;
        return update;
    }

    const mentionsPrice = body.price !== undefined || body.basePrice !== undefined || body.discountPercent !== undefined;
    if (!mentionsPrice && body.variantsEnabled === undefined && !variantsTouched) return update;

    let pricing;
    try {
        pricing = resolveItemPricingForWrite({
            /*
             * `price` is forwarded as `price`, never renamed to `basePrice`.
             *
             * Renaming it made every caller that knows only about a selling price
             * -- older clients, bulk upload -- silently redefine the base as the
             * discounted figure, so each save walked the base down by the discount.
             * The resolver knows how to read a selling price against the dish's
             * standing discount; it only gets the chance if the field arrives under
             * its own name.
             */
            body: {
                ...(body.basePrice !== undefined
                    ? { basePrice: body.basePrice }
                    : body.price !== undefined
                        ? { price: body.price }
                        : { basePrice: existing.basePrice ?? existing.price }),
                discountPercent: body.discountPercent,
            },
            existing,
            requirePositive: true,
        });
    } catch (error) {
        throw new ValidationError(error.message);
    }
    if (!pricing) {
        throw new ValidationError('Enter a base price, or switch variants on');
    }
    update.price = pricing.price;
    update.basePrice = pricing.basePrice;
    update.discountPercent = pricing.discountPercent;
    /*
     * Rewritten with the base, never independently. formulationPrice is derived
     * from basePrice, so a base edit that left it alone would leave the dish
     * advertising a figure computed from a price it no longer has. The percent
     * is carried over rather than reset: it belongs to the platform's global
     * adjustment, not to this form.
     */
    if (pricing.formulationPercent !== undefined) update.formulationPercent = pricing.formulationPercent;
    if (pricing.formulationPrice !== undefined) update.formulationPrice = pricing.formulationPrice;
    // Both accumulators and the struck figure, re-worked for the new base. The
    // strike is the figure the menu shows; leaving the old one hid a hike.
    for (const key of ['formulationMarkupPercent', 'formulationDiscountPercent', 'formulationStrikePrice']) {
        if (pricing[key] !== undefined) update[key] = pricing[key];
    }
    return update;
};

export async function createFood(body) {
    const restaurantId = body.restaurantId;
    if (!restaurantId || !mongoose.Types.ObjectId.isValid(restaurantId)) {
        throw new ValidationError('Valid restaurantId is required');
    }
    const restaurant = await FoodRestaurant.findById(restaurantId)
        .select('pureVegRestaurant')
        .lean();
    if (!restaurant?._id) {
        throw new ValidationError('Restaurant not found');
    }
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (!name) throw new ValidationError('Food name is required');
    const foodType = body.foodType === 'Veg' ? 'Veg' : 'Non-Veg';
    if (restaurant.pureVegRestaurant === true && foodType !== 'Veg') {
        throw new ValidationError('Pure veg restaurants can only use veg foods');
    }
    const { price, basePrice, discountPercent, formulationPercent, formulationPrice, variants, variantsEnabled } = getAdminFoodCreatePricing(body);

    let categoryName = typeof body.categoryName === 'string' ? body.categoryName.trim() : '';
    if (!categoryName && typeof body.category === 'string') categoryName = body.category.trim();
    const { categoryId, categoryName: resolvedCategoryName } = await resolveAdminFoodCategory({
        categoryId: body.categoryId,
        categoryName,
        foodType,
        pureVegRestaurant: restaurant.pureVegRestaurant === true
    });

    const availabilitySchedule = normalizeAvailabilityScheduleInput(body.availabilitySchedule);
    const { normalizeSuggestedItemIdsInput } = await import('../../shared/suggestedItems.js');
    const suggestedUpdate = await normalizeSuggestedItemIdsInput(FoodItem, restaurantId, body);

    /*
     * Start the comparison figure where this restaurant's other dishes sit.
     *
     * Global adjustments move the stored otherPrice only on dishes that exist
     * when they run, so a dish added later would fall back to the blanket
     * markup and advertise a smaller saving than everything beside it. Seeded
     * only when the caller supplied none -- an explicit figure always wins.
     */
    const seededOtherPrice = normalizeItemOtherPriceInput(body)
        ? undefined
        : await resolveSeedOtherPriceForRestaurant(restaurantId, price);

    const doc = new FoodItem({
        restaurantId,
        ...(seededOtherPrice > 0 && { otherPrice: seededOtherPrice }),
        categoryId,
        categoryName: resolvedCategoryName,
        name,
        description: typeof body.description === 'string' ? body.description.trim() : '',
        price,
        basePrice,
        discountPercent,
        formulationPercent,
        formulationPrice,
        variantsEnabled,
        ...(normalizeItemOtherPriceInput(body) || {}),
        variants,
        image: typeof body.image === 'string' ? body.image.trim() : '',
        foodType,
        isAvailable: body.isAvailable !== false,
        preparationTime: typeof body.preparationTime === 'string' ? body.preparationTime.trim() : '',
        ...(availabilitySchedule ? { availabilitySchedule } : {}),
        ...(suggestedUpdate || {}),
        approvalStatus: 'approved'
    });
    // Born approved, so the approval hook never sees it: decide the shelf here.
    // An admin who unticked the box while creating it has decided, so that is
    // kept and remembered; otherwise an eligible dish joins the shelf.
    if (body.showIn99Store === false || body.showIn99Store === 'false') {
        doc.showIn99Store = false;
        doc.ninetyNineStoreExcluded = shouldAutoMark99(doc, await getNinetyNineCap());
    } else if (shouldAutoMark99(doc, await getNinetyNineCap())) {
        doc.showIn99Store = true;
    }
    {
        // Packaging charge, the same rules as the restaurant's own form.
        const { normalizeItemPackagingChargeInput } = await import('../../shared/packagingCharge.js');
        const packaging = normalizeItemPackagingChargeInput(body.packagingCharge, { label: doc.name || 'This item' });
        if (packaging) doc.packagingCharge = { unitsPerCharge: 1, ...packaging };
    }
    if (body.freeDelivery !== undefined) {
        doc.freeDelivery = body.freeDelivery === true || body.freeDelivery === 'true';
    }
    await doc.save();
    /*
     * The public menu and cross-restaurant feed are cached for minutes. Writing
     * without clearing them served customers the old dish -- old price, old
     * name, still orderable after it was switched off. See middleware/cache.js.
     */
    try {
        const { invalidateMenuCaches } = await import('../../../../middleware/cache.js');
        await invalidateMenuCaches();
    } catch (cacheErr) {
        console.error('Failed to invalidate menu caches after a food write:', cacheErr);
    }

    return doc.toObject();
}

export async function updateFood(id, body) {
    if (!id || !mongoose.Types.ObjectId.isValid(id)) return null;
    const doc = await FoodItem.findById(id);
    if (!doc) return null;
    const restaurant = await FoodRestaurant.findById(doc.restaurantId)
        .select('pureVegRestaurant')
        .lean();
    if (!restaurant?._id) {
        throw new ValidationError('Restaurant not found');
    }
    if (body.name !== undefined) doc.name = String(body.name || '').trim();
    if (body.description !== undefined) doc.description = String(body.description || '').trim();
    const targetFoodType = body.foodType !== undefined ? (body.foodType === 'Veg' ? 'Veg' : 'Non-Veg') : (doc.foodType === 'Veg' ? 'Veg' : 'Non-Veg');
    if (restaurant.pureVegRestaurant === true && targetFoodType !== 'Veg') {
        throw new ValidationError('Pure veg restaurants can only use veg foods');
    }
    // Snapshot the effective price before the edit, so a change can be judged
    // as a transition rather than a state.
    const priceStateBefore = doc.toObject();
    const pricingUpdate = getAdminFoodUpdatedPricing(doc.toObject(), body);
    if (pricingUpdate.price !== undefined) doc.price = pricingUpdate.price;
    if (pricingUpdate.basePrice !== undefined) doc.basePrice = pricingUpdate.basePrice;
    if (pricingUpdate.variantsEnabled !== undefined) doc.variantsEnabled = pricingUpdate.variantsEnabled;
    if (pricingUpdate.discountPercent !== undefined) doc.discountPercent = pricingUpdate.discountPercent;
    if (pricingUpdate.formulationPercent !== undefined) doc.formulationPercent = pricingUpdate.formulationPercent;
    if (pricingUpdate.formulationPrice !== undefined) doc.formulationPrice = pricingUpdate.formulationPrice;
    for (const key of ['formulationMarkupPercent', 'formulationDiscountPercent', 'formulationStrikePrice']) {
        if (pricingUpdate[key] !== undefined) doc[key] = pricingUpdate[key];
    }
    // Comparison figure only. Global price adjustment moves this; it never
    // moves what the customer is charged.
    const otherPriceUpdate = normalizeItemOtherPriceInput(body);
    if (otherPriceUpdate) doc.otherPrice = otherPriceUpdate.otherPrice;
    // Rs 99 store shelf. Admin-only: the restaurant panel never sends this, so a
    // restaurant cannot put its own dish on the shelf.
    if (body.showIn99Store !== undefined) {
        const wanted = body.showIn99Store === true || body.showIn99Store === 'true';
        doc.showIn99Store = wanted;
        // Remember the decision itself, not just its result. Taking a dish off
        // the shelf by hand has to survive a later cap rise, and `false` alone
        // cannot be told apart from "never been eligible".
        doc.ninetyNineStoreExcluded = !wanted;
    }
    if (body.packagingCharge !== undefined) {
        // Packaging charge, the same rules as the restaurant's own form; a form
        // that does not send "units per charge" keeps the stored one.
        const { normalizeItemPackagingChargeInput } = await import('../../shared/packagingCharge.js');
        const packaging = normalizeItemPackagingChargeInput(body.packagingCharge, { label: doc.name || 'This item' });
        if (packaging) {
            doc.packagingCharge = {
                unitsPerCharge: Math.max(1, Number(doc.packagingCharge?.unitsPerCharge) || 1),
                ...packaging,
            };
        }
    }
    // Free delivery. Admin-only for the same reason: the platform absorbs it.
    if (body.freeDelivery !== undefined) {
        doc.freeDelivery = body.freeDelivery === true || body.freeDelivery === 'true';
    }
    if (pricingUpdate.variants !== undefined) doc.variants = pricingUpdate.variants;
    if (body.image !== undefined) doc.image = String(body.image || '').trim();
    if (body.foodType !== undefined) doc.foodType = targetFoodType;
    if (body.isAvailable !== undefined) doc.isAvailable = body.isAvailable !== false;
    if (body.preparationTime !== undefined) doc.preparationTime = String(body.preparationTime || '').trim();
    if (body.availabilitySchedule !== undefined) {
        doc.availabilitySchedule = normalizeAvailabilityScheduleInput(body.availabilitySchedule);
    }
    const { normalizeSuggestedItemIdsInput } = await import('../../shared/suggestedItems.js');
    const suggestedUpdate = await normalizeSuggestedItemIdsInput(FoodItem, doc.restaurantId, body, doc._id);
    if (suggestedUpdate) doc.suggestedItemIds = suggestedUpdate.suggestedItemIds;

    if (body.categoryId !== undefined || body.categoryName !== undefined || body.category !== undefined || body.foodType !== undefined) {
        const nextCategoryName = body.categoryName !== undefined
            ? String(body.categoryName || '').trim()
            : (body.category !== undefined ? String(body.category || '').trim() : doc.categoryName);
        const { categoryId, categoryName } = await resolveAdminFoodCategory({
            categoryId: body.categoryId !== undefined ? body.categoryId : doc.categoryId,
            categoryName: nextCategoryName,
            foodType: targetFoodType,
            pureVegRestaurant: restaurant.pureVegRestaurant === true
        });
        doc.categoryId = categoryId;
        doc.categoryName = categoryName;
    }
    // Rs 99 store: only a price crossing INTO the cap auto-ticks the flag.
    // Checking "is it under 99 now" instead would re-tick a dish the admin had
    // deliberately cleared, on every unrelated save.
    if (doc.approvalStatus === 'approved' && crossedInto99Cap(priceStateBefore, doc, await getNinetyNineCap())) {
        doc.showIn99Store = true;
        // A price the admin moved into the cap is a fresh decision; it clears an
        // older exclusion rather than being blocked by it.
        doc.ninetyNineStoreExcluded = false;
    }

    await doc.save();

    // Availability may have changed; a combo containing this dish must follow it
    // off the menu, and back on again when it returns.
    try {
        const { syncComboAvailability } = await import('../../shared/combo.service.js');
        await syncComboAvailability(doc.restaurantId);
    } catch (e) {
        console.error('Combo availability sync failed:', e?.message || e);
    }

    // Public menu responses are cached for up to five minutes, so an edited
    // price stays invisible to the apps for that long without this -- the
    // same reason a bulk adjustment looked like it had done nothing.
    const { invalidatePriceCaches } = await import('../../../../middleware/cache.js');
    await invalidatePriceCaches();

    /*
     * The public menu and cross-restaurant feed are cached for minutes. Writing
     * without clearing them served customers the old dish -- old price, old
     * name, still orderable after it was switched off. See middleware/cache.js.
     */
    try {
        const { invalidateMenuCaches } = await import('../../../../middleware/cache.js');
        await invalidateMenuCaches();
    } catch (cacheErr) {
        console.error('Failed to invalidate menu caches after a food write:', cacheErr);
    }

    return doc.toObject();
}

export async function deleteFood(id) {
    if (!id || !mongoose.Types.ObjectId.isValid(id)) return null;
    const deleted = await FoodItem.findByIdAndDelete(id).lean();
    /*
     * The public menu and cross-restaurant feed are cached for minutes. Writing
     * without clearing them served customers the old dish -- old price, old
     * name, still orderable after it was switched off. See middleware/cache.js.
     */
    try {
        const { invalidateMenuCaches } = await import('../../../../middleware/cache.js');
        await invalidateMenuCaches();
    } catch (cacheErr) {
        console.error('Failed to invalidate menu caches after a food write:', cacheErr);
    }

    return deleted ? { id } : null;
}

/** Admin creates a restaurant (JSON body with image URLs already uploaded). Single API. */
export async function createRestaurantByAdmin(body) {
    const loc = body.location || {};
    const toStr = (v) => (v != null && v !== undefined ? String(v).trim() : '');
    const toUrl = (v) => (v && (typeof v === 'string' ? v : v.url)) ? (typeof v === 'string' ? v : v.url) : undefined;
    const coordinates = Array.isArray(loc.coordinates) ? loc.coordinates : [];
    const lngFromCoordinates = toFiniteNumber(coordinates[0]);
    const latFromCoordinates = toFiniteNumber(coordinates[1]);
    const latitude = toFiniteNumber(loc.latitude ?? latFromCoordinates);
    const longitude = toFiniteNumber(loc.longitude ?? lngFromCoordinates);
    const menuUrls = Array.isArray(body.menuImages)
        ? body.menuImages.map((m) => toUrl(m)).filter(Boolean)
        : [];

    const normalizedOpeningTime = normalizeRestaurantTime(body.openingTime) || '09:00';
    const normalizedClosingTime = normalizeRestaurantTime(body.closingTime) || '22:00';
    validateOpeningClosingTimes(normalizedOpeningTime, normalizedClosingTime);

    const doc = {
        restaurantName: toStr(body.restaurantName) || toStr(body.name),
        ownerName: toStr(body.ownerName),
        ownerEmail: toStr(body.ownerEmail),
        ownerPhone: toStr(body.ownerPhone),
        primaryContactNumber: toStr(body.primaryContactNumber) || toStr(body.ownerPhone),
        pureVegRestaurant: body.pureVegRestaurant !== undefined
            ? parseBooleanLike(body.pureVegRestaurant, 'pureVegRestaurant')
            : false,
        addressLine1: toStr(loc.addressLine1),
        addressLine2: toStr(loc.addressLine2),
        area: toStr(loc.area),
        city: toStr(loc.city),
        state: toStr(loc.state),
        pincode: toStr(loc.pincode),
        landmark: toStr(loc.landmark),
        cuisines: Array.isArray(body.cuisines) ? body.cuisines : [],
        openingTime: normalizedOpeningTime,
        closingTime: normalizedClosingTime,
        openDays: Array.isArray(body.openDays) ? body.openDays : [],
        panNumber: toStr(body.panNumber),
        nameOnPan: toStr(body.nameOnPan),
        gstRegistered: Boolean(body.gstRegistered),
        gstNumber: toStr(body.gstNumber),
        gstLegalName: toStr(body.gstLegalName),
        gstAddress: toStr(body.gstAddress),
        fssaiNumber: toStr(body.fssaiNumber),
        fssaiExpiry: body.fssaiExpiry ? new Date(body.fssaiExpiry) : undefined,
        accountNumber: toStr(body.accountNumber),
        ifscCode: toStr(body.ifscCode),
        accountHolderName: toStr(body.accountHolderName),
        accountType: toStr(body.accountType),
        menuImages: menuUrls,
        profileImage: toUrl(body.profileImage),
        panImage: toUrl(body.panImage),
        gstImage: toUrl(body.gstImage),
        fssaiImage: toUrl(body.fssaiImage),
        estimatedDeliveryTime: toStr(body.estimatedDeliveryTime),
        featuredDish: toStr(body.featuredDish),
        featuredPrice: typeof body.featuredPrice === 'number' ? body.featuredPrice : (parseFloat(body.featuredPrice) || undefined),
        offer: toStr(body.offer),
        diningSettings: body.diningSettings && typeof body.diningSettings === 'object'
            ? {
                isEnabled: Boolean(body.diningSettings.isEnabled),
                maxGuests: Math.max(1, parseInt(body.diningSettings.maxGuests, 10) || 6),
                diningType: toStr(body.diningSettings.diningType) || 'family-dining'
            }
            : undefined,
        status: 'approved',
        approvedAt: new Date()
    };

    if (body.zoneId !== undefined) {
        const zoneId = String(body.zoneId || '').trim();
        if (!zoneId) {
            doc.zoneId = undefined;
        } else if (!mongoose.Types.ObjectId.isValid(zoneId)) {
            throw new ValidationError('Invalid zoneId');
        } else {
            doc.zoneId = new mongoose.Types.ObjectId(zoneId);
        }
    }

    if (latitude !== null && longitude !== null) {
        doc.location = {
            type: 'Point',
            coordinates: [longitude, latitude],
            latitude,
            longitude,
            formattedAddress: toStr(loc.formattedAddress || loc.address || loc.addressLine1),
            address: toStr(loc.address || loc.formattedAddress || loc.addressLine1),
            addressLine1: toStr(loc.addressLine1 || loc.formattedAddress || loc.address),
            addressLine2: toStr(loc.addressLine2),
            area: toStr(loc.area),
            city: toStr(loc.city),
            state: toStr(loc.state),
            pincode: toStr(loc.pincode || loc.zipCode || loc.postalCode),
            landmark: toStr(loc.landmark),
        };
    }

    if (!doc.restaurantName || !doc.ownerName) {
        throw new ValidationError('Restaurant name and owner name are required');
    }
    if (!doc.ownerPhone && !doc.primaryContactNumber) {
        throw new ValidationError('Owner phone or primary contact number is required');
    }

    const restaurant = await FoodRestaurant.create(doc);
    return restaurant.toObject();
}

export async function approveRestaurant(id) {
    if (!id || !mongoose.Types.ObjectId.isValid(id)) return null;
    const updated = await FoodRestaurant.findByIdAndUpdate(
        id,
        {
            $set: {
                status: 'approved',
                approvedAt: new Date(),
                rejectedAt: undefined,
                rejectionReason: undefined
            }
        },
        { new: true, runValidators: false }
    ).lean();

    if (updated) {
        try {
            const { notifyOwnersSafely } = await import('../../../../core/notifications/firebase.service.js');
            await notifyOwnersSafely(
                [{ ownerType: 'RESTAURANT', ownerId: updated._id }],
                {
                    title: 'Congratulations! ðŸŽ‰',
                    body: `Your restaurant "${updated.restaurantName}" has been approved. You can now start receiving orders!`,
                    image: updated.profileImage || 'https://i.ibb.co/5GzXz7r/Quick Drop-Brand-Image.png',
                    data: {
                        type: 'restaurant_approved',
                        restaurantId: String(updated._id)
                    }
                }
            );
        } catch (e) {
            console.error('Failed to send restaurant approval notification:', e);
        }
    }
    return updated;
}

/** Revoke an account's refresh tokens and drop its cached status. Never throws. */
async function signOutAccount(role, id) {
    try {
        await FoodRefreshToken.deleteMany({ userId: id });
        const { invalidateAccountCache } = await import('../../../../core/auth/auth.middleware.js');
        invalidateAccountCache(role, String(id));
    } catch (err) {
        console.error(`signOutAccount(${role}) failed:`, err?.message || err);
    }
}

export async function rejectRestaurant(id, reason) {
    if (!id || !mongoose.Types.ObjectId.isValid(id)) return null;
    const updated = await FoodRestaurant.findByIdAndUpdate(
        id,
        {
            $set: {
                status: 'rejected',
                rejectedAt: new Date(),
                rejectionReason: typeof reason === 'string' ? reason.trim() : undefined,
                approvedAt: null
            }
        },
        { new: true, runValidators: false }
    ).lean();

    if (updated) {
        await signOutAccount('RESTAURANT', updated._id);
        try {
            const { notifyOwnersSafely } = await import('../../../../core/notifications/firebase.service.js');
            await notifyOwnersSafely(
                [{ ownerType: 'RESTAURANT', ownerId: updated._id }],
                {
                    title: 'Update on Registration ðŸ“‹',
                    body: `Your restaurant registration for "${updated.restaurantName}" has been rejected. Reason: ${reason || 'Incomplete documents'}.`,
                    image: 'https://i.ibb.co/5GzXz7r/Quick Drop-Brand-Image.png',
                    data: {
                        type: 'restaurant_rejected',
                        restaurantId: String(updated._id),
                        reason: reason || ''
                    }
                }
            );
        } catch (e) {
            console.error('Failed to send restaurant rejection notification:', e);
        }
    }
    return updated;
}

// ----- Offers & Coupons -----
export async function getAllOffers(_query = {}) {
    const list = await FoodOffer.find({})
        .sort({ createdAt: -1 })
        .populate({ path: 'restaurantId', select: 'restaurantName' })
        .lean();

    const offers = list.map((o, index) => {
        const now = Date.now();
        const endTs = o.endDate ? new Date(o.endDate).getTime() : null;
        const isExpired = Boolean(endTs && now >= endTs);
        const restaurantName =
            o.restaurantScope === 'selected'
                ? (o.restaurantId?.restaurantName || 'Selected Restaurant')
                : 'All Restaurants';

        const discountPercentage = o.discountType === 'percentage' ? Number(o.discountValue) : 0;

        const originalPrice = o.discountType === 'flat-price' ? Number(o.discountValue) : 0;
        const discountedPrice = 0;

        return {
            sl: index + 1,
            offerId: String(o._id),
            dishId: 'all',
            restaurantName,
            dishName: 'All Items',
            couponCode: o.couponCode,
            customerGroup: o.customerScope === 'first-time' ? 'new' : 'all',
            discountType: o.discountType,
            discountPercentage,
            originalPrice,
            discountedPrice,
            status: isExpired ? 'inactive' : (o.status || 'active'),
            showInCart: o.showInCart !== false,
            endDate: o.endDate || null,
            // Additional info for admin UI (backward compatible)
            minOrderValue: o.minOrderValue ?? 0,
            maxDiscount: o.maxDiscount ?? null,
            usageLimit: o.usageLimit ?? null,
            usedCount: o.usedCount ?? 0,
            restaurantScope: o.restaurantScope,
            // Everything the edit form needs to open filled in.
            discountValue: Number(o.discountValue ?? 0),
            customerScope: o.customerScope || 'all',
            restaurantId: o.restaurantId?._id ? String(o.restaurantId._id) : (o.restaurantId ? String(o.restaurantId) : ''),
            perUserLimit: o.perUserLimit ?? null,
            startDate: o.startDate || null,
            isFirstOrderOnly: Boolean(o.isFirstOrderOnly),
            zoneIds: (o.zoneIds || []).map(String),
        };
    });

    return { offers };
}

export async function createAdminOffer(body) {
    const existing = await FoodOffer.findOne({ couponCode: body.couponCode }).lean();
    if (existing) {
        throw new ValidationError('Coupon code already exists');
    }

    const doc = await FoodOffer.create({
        couponCode: body.couponCode,
        discountType: body.discountType,
        discountValue: body.discountValue,
        customerScope: body.customerScope,
        restaurantScope: body.restaurantScope,
        restaurantId: body.restaurantScope === 'selected' ? body.restaurantId : undefined,
        minOrderValue: body.minOrderValue ?? 0,
        maxDiscount: body.maxDiscount ?? null,
        usageLimit: body.usageLimit ?? null,
        perUserLimit: body.perUserLimit ?? null,
        startDate: body.startDate,
        isFirstOrderOnly: body.isFirstOrderOnly ?? false,
        zoneIds: body.zoneIds ?? [],
        endDate: body.endDate,
        status: body.endDate && new Date(body.endDate).getTime() <= Date.now() ? 'inactive' : 'active',
        showInCart: true,
        createdByRole: 'ADMIN'
    });

    if (doc.restaurantScope === 'selected' && doc.restaurantId) {
        try {
            const { notifyOwnersSafely } = await import('../../../../core/notifications/firebase.service.js');
            await notifyOwnersSafely(
                [{ ownerType: 'RESTAURANT', ownerId: doc.restaurantId }],
                {
                    title: 'New Campaign Invitation! ðŸ“¢',
                    body: `You have been invited to join a new campaign: "${doc.couponCode}". Check it out now!`,
                    image: 'https://i.ibb.co/5GzXz7r/Quick Drop-Brand-Image.png',
                    data: {
                        type: 'campaign_invitation',
                        offerId: String(doc._id),
                        couponCode: doc.couponCode
                    }
                }
            );
        } catch (e) {
            console.error('Failed to send campaign invitation notification:', e);
        }
    }

    return doc.toObject();
}

/**
 * Edit a coupon. Takes the same fields as create (validated by the same
 * DTO); the times it has been used and who created it are kept. A code
 * already taken by another coupon is refused.
 */
export async function updateAdminOffer(id, body) {
    if (!id || !mongoose.Types.ObjectId.isValid(id)) return null;
    const clash = await FoodOffer.findOne({ couponCode: body.couponCode, _id: { $ne: id } }).select('_id').lean();
    if (clash) {
        throw new ValidationError('Coupon code already exists');
    }
    const selected = body.restaurantScope === 'selected';
    return FoodOffer.findByIdAndUpdate(
        id,
        {
            $set: {
                couponCode: body.couponCode,
                discountType: body.discountType,
                discountValue: body.discountValue,
                customerScope: body.customerScope,
                restaurantScope: body.restaurantScope,
                restaurantId: selected ? body.restaurantId : null,
                minOrderValue: body.minOrderValue ?? 0,
                maxDiscount: body.maxDiscount ?? null,
                usageLimit: body.usageLimit ?? null,
                perUserLimit: body.perUserLimit ?? null,
                startDate: body.startDate ?? null,
                endDate: body.endDate ?? null,
                isFirstOrderOnly: body.isFirstOrderOnly ?? false,
                ...(body.zoneIds !== undefined ? { zoneIds: body.zoneIds } : {}),
                status: body.endDate && new Date(body.endDate).getTime() <= Date.now() ? 'inactive' : 'active',
            },
        },
        { new: true, runValidators: true },
    ).lean();
}

export async function updateAdminOfferCartVisibility(offerId, itemId, showInCart) {
    if (!offerId || !mongoose.Types.ObjectId.isValid(offerId)) return null;
    if (!itemId) return null;
    const updated = await FoodOffer.findByIdAndUpdate(
        offerId,
        { $set: { showInCart: Boolean(showInCart) } },
        { new: true }
    ).lean();
    return updated;
}

export async function deleteAdminOffer(id) {
    if (!id || !mongoose.Types.ObjectId.isValid(id)) return null;
    const deleted = await FoodOffer.findByIdAndDelete(id).lean();
    if (!deleted) return null;
    await FoodOfferUsage.deleteMany({ offerId: new mongoose.Types.ObjectId(id) });
    return { id };
}

export async function expireExpiredOffers() {
    const now = new Date();
    await FoodOffer.updateMany(
        { status: 'active', endDate: { $lte: now } },
        { $set: { status: 'inactive' } }
    );
}
// ----- Delivery join requests -----
/*
 * The rider app stores vehicleType as the id of a taxi vehicle type (the
 * unified driver app offers taxi's list), so every admin screen printed a raw
 * id like "6aacf343..." where "EV Scooty" belonged. Resolved here, once per
 * page; a value that is not an id (older signups stored "bike") passes through.
 */
async function vehicleTypeNamesFor(values) {
    const ids = [...new Set((values || []).map((v) => String(v || '')).filter((v) => /^[a-f0-9]{24}$/i.test(v)))];
    if (!ids.length) return new Map();
    try {
        const { Vehicle } = await import('../../../taxi/admin/models/Vehicle.js');
        const rows = await Vehicle.find({ _id: { $in: ids } }).select('name').lean();
        return new Map(rows.map((r) => [String(r._id), r.name || '']));
    } catch {
        return new Map();
    }
}

const vehicleTypeLabel = (names, value) => names.get(String(value || '')) || value || '';

export async function getDeliveryJoinRequests(query) {
    const { status = 'pending', page = 1, limit = 1000, search, zone, vehicleType } = query;
    const filter = {};
    if (status === 'pending') filter.status = 'pending';
    else if (status === 'denied' || status === 'rejected') filter.status = 'rejected';
    else filter.status = status;

    const andParts = [];
    if (search && typeof search === 'string' && search.trim()) {
        const term = search.trim();
        andParts.push({
            $or: [
                { name: { $regex: term, $options: 'i' } },
                { phone: { $regex: term, $options: 'i' } }
            ]
        });
    }
    if (zone && zone.trim()) {
        const z = zone.trim();
        andParts.push({
            $or: [
                { city: { $regex: z, $options: 'i' } },
                { state: { $regex: z, $options: 'i' } },
                { address: { $regex: z, $options: 'i' } }
            ]
        });
    }
    if (andParts.length) filter.$and = andParts;
    if (vehicleType && vehicleType.trim()) {
        filter.vehicleType = { $regex: vehicleType.trim(), $options: 'i' };
    }

    const skip = Math.max(0, (Number(page) || 1) - 1) * Math.max(1, Math.min(1000, Number(limit) || 100));
    const limitNum = Math.max(1, Math.min(1000, Number(limit) || 100));

    // A zone-limited sub-admin sees only riders in their zones (core/zones/riderZones.js).
    const riderZone = await safeRiderZoneFilter('food', query.scopeZoneIds, FoodDeliveryPartner);
    if (riderZone) filter.$and = [...(filter.$and || []), riderZone];

    const list = await FoodDeliveryPartner.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limitNum)
        .lean();

    const { getCapabilitiesForPartners: capsFor } = await import('../../../../core/identity/driverCapabilities.service.js');
    const requestCaps = await capsFor(list);

    const vehicleNames = await vehicleTypeNamesFor(list.map((doc) => doc.vehicleType));
    // What their sign-up answer entitles them to, by the same rule dispatch
    // uses (driverClasses.js), so the approve dialog pre-ticks from the server
    // instead of keeping its own copy of the rule.
    const { capabilitiesForIntents } = await import('../../../taxi/shared/driverClasses.js');
    const requests = list.map((doc, index) => ({
        _id: doc._id,
        sl: skip + index + 1,
        name: doc.name || '',
        email: doc.email || '',
        phone: doc.phone || '',
        ...(requestCaps.get(String(doc._id)) || {}),
        driverClass: doc.driverClass || '',
        serviceIntents: Array.isArray(doc.serviceIntents) ? doc.serviceIntents : [],
        requestedCapabilities: capabilitiesForIntents(doc.serviceIntents || []),
        zone: doc.city || doc.state || doc.address || '',
        jobType: doc.jobType || '',
        vehicleType: vehicleTypeLabel(vehicleNames, doc.vehicleType),
        status: doc.status === 'rejected' ? 'denied' : doc.status,
        rejectionReason: doc.rejectionReason || undefined,
        profilePhoto: doc.profilePhoto || null,
        profileImage: doc.profilePhoto ? { url: doc.profilePhoto } : null
    }));

    return { requests };
}

export function getDeliveryWalletsStub() {
    return {
        wallets: [],
        pagination: { page: 1, limit: 100, total: 0, pages: 0 }
    };
}

// ----- Support tickets -----
export async function getSupportTicketStats() {
    const [open, inProgress, resolved, closed] = await Promise.all([
        DeliverySupportTicket.countDocuments({ status: 'open' }),
        DeliverySupportTicket.countDocuments({ status: 'in_progress' }),
        DeliverySupportTicket.countDocuments({ status: 'resolved' }),
        DeliverySupportTicket.countDocuments({ status: 'closed' })
    ]);
    return {
        total: open + inProgress + resolved + closed,
        open,
        inProgress,
        resolved,
        closed
    };
}

export async function getDeliverySupportTickets(query = {}) {
    const { status, priority, search, page = 1, limit = 100 } = query;
    const filter = {};
    if (status && String(status).trim()) filter.status = String(status).trim();
    if (priority && String(priority).trim()) filter.priority = String(priority).trim();
    if (search && typeof search === 'string' && search.trim()) {
        const term = search.trim();
        filter.$or = [
            { subject: { $regex: term, $options: 'i' } },
            { description: { $regex: term, $options: 'i' } },
            { ticketId: { $regex: term, $options: 'i' } }
        ];
    }

    const skip = Math.max(0, (Number(page) || 1) - 1) * Math.max(1, Math.min(500, Number(limit) || 100));
    const limitNum = Math.max(1, Math.min(500, Number(limit) || 100));

    const [list, total] = await Promise.all([
        DeliverySupportTicket.find(filter)
            .populate('deliveryPartnerId', 'name phone email')
            .sort({ createdAt: -1 })
            .skip(skip)
            .limit(limitNum)
            .lean(),
        DeliverySupportTicket.countDocuments(filter)
    ]);

    const tickets = list.map((t) => ({
        _id: t._id,
        ticketId: t.ticketId,
        subject: t.subject,
        description: t.description,
        category: t.category,
        priority: t.priority,
        status: t.status,
        adminResponse: t.adminResponse,
        respondedAt: t.respondedAt,
        createdAt: t.createdAt,
        updatedAt: t.updatedAt,
        deliveryPartner: t.deliveryPartnerId
            ? {
                _id: t.deliveryPartnerId._id,
                name: t.deliveryPartnerId.name || '',
                phone: t.deliveryPartnerId.phone || '',
                email: t.deliveryPartnerId.email || ''
            }
            : null
    }));

    return {
        tickets,
        pagination: {
            page: Number(page) || 1,
            limit: limitNum,
            total,
            pages: Math.ceil(total / limitNum) || 1
        }
    };
}

export async function updateDeliverySupportTicket(id, body = {}) {
    const ticket = await DeliverySupportTicket.findById(id);
    if (!ticket) return null;
    const { status, adminResponse } = body || {};
    if (status !== undefined) {
        const allowed = ['open', 'in_progress', 'resolved', 'closed'];
        if (allowed.includes(String(status))) ticket.status = String(status);
    }
    if (adminResponse !== undefined) {
        ticket.adminResponse = typeof adminResponse === 'string' ? adminResponse.trim() : '';
        if (ticket.adminResponse) ticket.respondedAt = new Date();
    }
    await ticket.save();
    return ticket.toObject();
}

// ----- Delivery partners (approved list) -----
export async function getDeliveryPartners(query) {
    const { page = 1, limit = 1000, search } = query;
    const filter = { status: 'approved' };
    if (search && typeof search === 'string' && search.trim()) {
        const term = search.trim();
        filter.$or = [
            { name: { $regex: term, $options: 'i' } },
            { phone: { $regex: term, $options: 'i' } },
            { email: { $regex: term, $options: 'i' } },
            { city: { $regex: term, $options: 'i' } },
            { state: { $regex: term, $options: 'i' } }
        ];
    }

    const skip = Math.max(0, (Number(page) || 1) - 1) * Math.max(1, Math.min(1000, Number(limit) || 100));
    const limitNum = Math.max(1, Math.min(1000, Number(limit) || 100));

    const riderZone = await safeRiderZoneFilter('food', query.scopeZoneIds, FoodDeliveryPartner);
    if (riderZone) filter.$and = [...(filter.$and || []), riderZone];

    const [list, total] = await Promise.all([
        FoodDeliveryPartner.find(filter)
            .sort({ createdAt: -1 })
            .skip(skip)
            .limit(limitNum)
            .lean(),
        FoodDeliveryPartner.countDocuments(filter)
    ]);

    const { getCapabilitiesForPartners } = await import('../../../../core/identity/driverCapabilities.service.js');
    const capsById = await getCapabilitiesForPartners(list);

    const vehicleNames = await vehicleTypeNamesFor(list.map((doc) => doc.vehicleType));
    // The list has a Total Orders column that nothing filled, so it read 0 for
    // every rider. Delivered food orders, one grouped query for the page.
    const orderCounts = new Map(
        (await FoodOrder.aggregate([
            { $match: { 'dispatch.deliveryPartnerId': { $in: list.map((d) => d._id) }, orderStatus: 'delivered' } },
            { $group: { _id: '$dispatch.deliveryPartnerId', n: { $sum: 1 } } },
        ])).map((r) => [String(r._id), r.n]),
    );
    const deliveryPartners = list.map((doc, index) => ({
        _id: doc._id,
        sl: skip + index + 1,
        totalOrders: orderCounts.get(String(doc._id)) || 0,
        name: doc.name || '',
        email: doc.email || '',
        phone: doc.phone || '',
        ...(capsById.get(String(doc._id)) || {}),
        deliveryId: doc._id ? `DP-${doc._id.toString().slice(-8).toUpperCase()}` : null,
        zone: doc.city || doc.state || doc.address || '',
        vehicleType: vehicleTypeLabel(vehicleNames, doc.vehicleType),
        status: doc.status,
        profilePhoto: doc.profilePhoto || null,
        profileImage: doc.profilePhoto ? { url: doc.profilePhoto } : null
    }));

    return {
        deliveryPartners,
        pagination: {
            page: Number(page) || 1,
            limit: limitNum,
            total,
            pages: Math.ceil(total / limitNum) || 1
        }
    };
}

// ----- Delivery partner bonus (admin) -----
function generateBonusTransactionId() {
    const n = Date.now().toString(36).slice(-6).toUpperCase();
    const r = Math.random().toString(36).slice(2, 6).toUpperCase();
    return `BON-${n}${r}`;
}

export async function getDeliveryPartnerBonusTransactions(query = {}) {
    const { page = 1, limit = 1000, search } = query;
    const filter = {};

    // For search (name/phone/email/transactionId) we do a two-step lookup to keep it simple.
    if (search && typeof search === 'string' && search.trim()) {
        const term = search.trim();
        const partnerIds = await FoodDeliveryPartner.find({
            $or: [
                { name: { $regex: term, $options: 'i' } },
                { phone: { $regex: term, $options: 'i' } },
                { email: { $regex: term, $options: 'i' } }
            ]
        }).select('_id').lean();
        filter.$or = [
            { transactionId: { $regex: term, $options: 'i' } },
            { deliveryPartnerId: { $in: partnerIds.map((p) => p._id) } }
        ];
    }

    const skip = Math.max(0, (Number(page) || 1) - 1) * Math.max(1, Math.min(1000, Number(limit) || 100));
    const limitNum = Math.max(1, Math.min(1000, Number(limit) || 100));

    const [list, total] = await Promise.all([
        DeliveryBonusTransaction.find(filter)
            .sort({ createdAt: -1 })
            .skip(skip)
            .limit(limitNum)
            .populate({ path: 'deliveryPartnerId', select: 'name phone email' })
            .lean(),
        DeliveryBonusTransaction.countDocuments(filter)
    ]);

    const transactions = list.map((t, index) => {
        const partner = t.deliveryPartnerId;
        const partnerId = partner?._id ? String(partner._id) : null;
        return {
            sl: skip + index + 1,
            transactionId: t.transactionId,
            deliveryPartnerId: partnerId,
            deliveryId: partnerId ? `DP-${partnerId.slice(-8).toUpperCase()}` : null,
            deliveryman: partner?.name || '',
            amount: t.amount,
            bonus: t.amount, // legacy compatibility
            reference: t.reference || '',
            createdAt: t.createdAt
        };
    });

    return {
        transactions,
        pagination: {
            page: Number(page) || 1,
            limit: limitNum,
            total,
            pages: Math.ceil(total / limitNum) || 1
        }
    };
}

export async function addDeliveryPartnerBonus(body, adminUser) {
    const partner = await FoodDeliveryPartner.findById(body.deliveryPartnerId).lean();
    if (!partner) {
        throw new ValidationError('Delivery partner not found');
    }
    if (partner.status !== 'approved') {
        throw new ValidationError('Delivery partner must be approved');
    }

    let transactionId = generateBonusTransactionId();
    let exists = await DeliveryBonusTransaction.findOne({ transactionId }).lean();
    while (exists) {
        transactionId = generateBonusTransactionId();
        exists = await DeliveryBonusTransaction.findOne({ transactionId }).lean();
    }

    const created = await DeliveryBonusTransaction.create({
        deliveryPartnerId: body.deliveryPartnerId,
        transactionId,
        amount: body.amount,
        reference: body.reference || '',
        createdByAdminId: adminUser?._id
    });

    try {
        const { notifyOwnerSafely } = await import('../../../../core/notifications/firebase.service.js');
        await notifyOwnerSafely(
            { ownerType: 'DELIVERY_PARTNER', ownerId: body.deliveryPartnerId },
            {
                title: 'Bonus Credited! ðŸŽŠ',
                body: `You have received a bonus of \u20B9${body.amount}. ${body.reference || 'Great job!'}`,
                image: 'https://i.ibb.co/5GzXz7r/Quick Drop-Brand-Image.png',
                data: {
                    type: 'bonus_credited',
                    amount: String(body.amount),
                    transactionId: created.transactionId
                }
            }
        );
    } catch (e) {
        console.error('Failed to send bonus notification:', e);
    }

    return created.toObject();
}

// ----- Delivery Earnings (admin) -----
export async function getDeliveryEarnings(query = {}) {
    const page = Math.max(parseInt(query.page, 10) || 1, 1);
    const limit = Math.max(1, Math.min(1000, parseInt(query.limit, 10) || 50));
    const skip = (page - 1) * limit;

    const filter = {
        'dispatch.deliveryPartnerId': { $ne: null }
    };

    // Date range filters
    const createdAtFilter = {};
    if (query.fromDate) {
        const from = new Date(query.fromDate);
        if (!Number.isNaN(from.getTime())) {
            from.setHours(0, 0, 0, 0);
            createdAtFilter.$gte = from;
        }
    }
    if (query.toDate) {
        const to = new Date(query.toDate);
        if (!Number.isNaN(to.getTime())) {
            to.setHours(23, 59, 59, 999);
            createdAtFilter.$lte = to;
        }
    }

    // Period filters (only when explicit date range is not provided)
    if (!createdAtFilter.$gte && !createdAtFilter.$lte) {
        const period = String(query.period || 'all').trim().toLowerCase();
        const now = new Date();
        if (period === 'today') {
            const start = new Date(now);
            start.setHours(0, 0, 0, 0);
            const end = new Date(now);
            end.setHours(23, 59, 59, 999);
            createdAtFilter.$gte = start;
            createdAtFilter.$lte = end;
        } else if (period === 'week') {
            const start = new Date(now);
            start.setHours(0, 0, 0, 0);
            start.setDate(start.getDate() - start.getDay()); // Sunday
            const end = new Date(start);
            end.setDate(start.getDate() + 6);
            end.setHours(23, 59, 59, 999);
            createdAtFilter.$gte = start;
            createdAtFilter.$lte = end;
        } else if (period === 'month') {
            const start = new Date(now.getFullYear(), now.getMonth(), 1);
            start.setHours(0, 0, 0, 0);
            const end = new Date(now.getFullYear(), now.getMonth() + 1, 0);
            end.setHours(23, 59, 59, 999);
            createdAtFilter.$gte = start;
            createdAtFilter.$lte = end;
        }
    }

    if (createdAtFilter.$gte || createdAtFilter.$lte) {
        filter.createdAt = createdAtFilter;
    }

    if (query.deliveryPartnerId && mongoose.Types.ObjectId.isValid(query.deliveryPartnerId)) {
        filter['dispatch.deliveryPartnerId'] = new mongoose.Types.ObjectId(query.deliveryPartnerId);
    }

    const search = String(query.search || '').trim();
    if (search) {
        const regex = new RegExp(search, 'i');

        const [partners, restaurants] = await Promise.all([
            FoodDeliveryPartner.find({
                $or: [{ name: regex }, { phone: regex }, { email: regex }]
            }).select('_id').lean(),
            FoodRestaurant.find({
                $or: [{ restaurantName: regex }, { name: regex }]
            }).select('_id').lean()
        ]);

        const partnerIds = partners.map((p) => p._id);
        const restaurantIds = restaurants.map((r) => r._id);

        filter.$or = [
            { orderId: regex },
            { 'dispatch.deliveryPartnerId': { $in: partnerIds } },
            { restaurantId: { $in: restaurantIds } }
        ];
    }

    const [orders, total, earningsAgg, distinctPartners] = await Promise.all([
        FoodOrder.find(filter)
            .sort({ createdAt: -1 })
            .skip(skip)
            .limit(limit)
            .select('orderId orderStatus createdAt pricing riderEarning deliveryPartnerSettlement dispatch.deliveryPartnerId restaurantId')
            .populate({ path: 'dispatch.deliveryPartnerId', select: 'name phone' })
            .populate({ path: 'restaurantId', select: 'restaurantName name' })
            .lean(),
        FoodOrder.countDocuments(filter),
        FoodOrder.aggregate([
            { $match: filter },
            {
                $group: {
                    _id: null,
                    totalEarnings: {
                        $sum: {
                            $ifNull: [
                                '$riderEarning',
                                {
                                    $ifNull: [
                                        '$deliveryPartnerSettlement',
                                        { $ifNull: ['$pricing.deliveryFee', 0] }
                                    ]
                                }
                            ]
                        }
                    },
                    totalOrders: { $sum: 1 }
                }
            }
        ]),
        FoodOrder.distinct('dispatch.deliveryPartnerId', filter)
    ]);

    const earnings = orders.map((order) => {
        const partner = order?.dispatch?.deliveryPartnerId;
        const amount = Number(
            order?.riderEarning ??
            order?.deliveryPartnerSettlement ??
            order?.pricing?.deliveryFee ??
            0
        ) || 0;

        return {
            transactionId: String(order._id),
            orderId: order.orderId || 'N/A',
            deliveryPartnerId: partner?._id ? String(partner._id) : null,
            deliveryPartnerName: partner?.name || 'N/A',
            deliveryPartnerPhone: partner?.phone || 'N/A',
            restaurantName: order?.restaurantId?.restaurantName || order?.restaurantId?.name || 'N/A',
            amount,
            orderTotal: Number(order?.pricing?.total || 0) || 0,
            deliveryFee: Number(order?.pricing?.deliveryFee || 0) || 0,
            orderStatus: order?.orderStatus || 'N/A',
            createdAt: order?.createdAt || null
        };
    });

    const agg = earningsAgg?.[0] || {};
    const totalDeliveryPartners = (distinctPartners || []).filter(Boolean).length;

    return {
        earnings,
        summary: {
            totalDeliveryPartners,
            totalEarnings: Number(agg.totalEarnings || 0),
            totalOrders: Number(agg.totalOrders || 0)
        },
        pagination: {
            page,
            limit,
            total,
            pages: Math.ceil(total / limit) || 1
        }
    };
}

// ----- Earning Addon Offers (admin) -----
export async function getEarningAddons() {
    const list = await FoodEarningAddon.find({})
        .sort({ createdAt: -1 })
        .lean();

    const now = Date.now();
    const earningAddons = list.map((a) => {
        const start = a.startDate ? new Date(a.startDate).getTime() : 0;
        const end = a.endDate ? new Date(a.endDate).getTime() : 0;
        const isValid = Boolean(a.status === 'active' && start && end && now >= start && now <= end);
        const isExpired = Boolean(end && now > end);

        return {
            ...a,
            isValid,
            status: isExpired ? 'expired' : (a.status || 'inactive')
        };
    });

    return { earningAddons };
}

/*
 * Earning Addon is retired. Each service's offers counted only that service's
 * orders (Food offers ignored Quick and Medical deliveries), while riders take
 * every kind. Master > Delivery Incentives replaces it: one ladder that counts
 * Food, Quick, Medical and bike-parcel orders together. Credited history stays
 * readable; no new offer is shown, created or credited.
 */
export const EARNING_ADDON_RETIRED_MESSAGE =
    'Earning Addon has been replaced by Master > Delivery Incentives, which counts every order type together.';

export async function createEarningAddon(body) {
    throw new ValidationError(EARNING_ADDON_RETIRED_MESSAGE);
    const created = await FoodEarningAddon.create({
        title: body.title,
        requiredOrders: body.requiredOrders,
        earningAmount: body.earningAmount,
        startDate: body.startDate,
        endDate: body.endDate,
        maxRedemptions: body.maxRedemptions ?? null,
        status: 'active'
    });
    return created.toObject();
}

export async function updateEarningAddon(id, body) {
    if (!id || !mongoose.Types.ObjectId.isValid(id)) return null;
    const doc = await FoodEarningAddon.findById(id);
    if (!doc) return null;
    doc.title = body.title;
    doc.requiredOrders = body.requiredOrders;
    doc.earningAmount = body.earningAmount;
    doc.startDate = body.startDate;
    doc.endDate = body.endDate;
    doc.maxRedemptions = body.maxRedemptions ?? null;
    await doc.save();
    return doc.toObject();
}

export async function deleteEarningAddon(id) {
    if (!id || !mongoose.Types.ObjectId.isValid(id)) return null;
    const deleted = await FoodEarningAddon.findByIdAndDelete(id).lean();
    return deleted ? { id } : null;
}

export async function toggleEarningAddonStatus(id, status) {
    if (String(status) === 'active') throw new ValidationError(EARNING_ADDON_RETIRED_MESSAGE);
    if (!id || !mongoose.Types.ObjectId.isValid(id)) return null;
    return FoodEarningAddon.findByIdAndUpdate(id, { $set: { status } }, { new: true }).lean();
}

// ----- Earning Addon History (admin) -----
export async function getEarningAddonHistory(query = {}) {
    const { page = 1, limit = 1000, search } = query;
    const filter = {};

    // Optional search by delivery partner name/phone/email or offer title.
    // Keep it simple and fast: only apply when search is provided.
    let partnerIds = null;
    let offerIds = null;
    if (search && typeof search === 'string' && search.trim()) {
        const term = search.trim();
        partnerIds = await FoodDeliveryPartner.find({
            $or: [
                { name: { $regex: term, $options: 'i' } },
                { phone: { $regex: term, $options: 'i' } },
                { email: { $regex: term, $options: 'i' } }
            ]
        }).select('_id').lean();
        offerIds = await FoodEarningAddon.find({ title: { $regex: term, $options: 'i' } }).select('_id').lean();
        filter.$or = [
            { deliveryPartnerId: { $in: (partnerIds || []).map((p) => p._id) } },
            { offerId: { $in: (offerIds || []).map((o) => o._id) } }
        ];
    }

    const skip = Math.max(0, (Number(page) || 1) - 1) * Math.max(1, Math.min(1000, Number(limit) || 100));
    const limitNum = Math.max(1, Math.min(1000, Number(limit) || 100));

    const [list, total] = await Promise.all([
        FoodEarningAddonHistory.find(filter)
            .sort({ completedAt: -1, createdAt: -1 })
            .skip(skip)
            .limit(limitNum)
            .populate({ path: 'deliveryPartnerId', select: 'name phone email' })
            .populate({ path: 'offerId', select: 'title requiredOrders earningAmount' })
            .lean(),
        FoodEarningAddonHistory.countDocuments(filter)
    ]);

    const history = list.map((h, index) => {
        const partner = h.deliveryPartnerId;
        const offer = h.offerId;
        const partnerId = partner?._id ? String(partner._id) : null;
        return {
            _id: h._id,
            sl: skip + index + 1,
            deliveryPartnerId: partnerId,
            deliveryId: partnerId ? `DP-${partnerId.slice(-8).toUpperCase()}` : null,
            deliveryman: partner?.name || '',
            deliveryPhone: partner?.phone || 'N/A',
            offerTitle: offer?.title || '',
            ordersCompleted: h.ordersCompleted ?? 0,
            ordersRequired: h.ordersRequired ?? offer?.requiredOrders ?? 0,
            earningAmount: h.earningAmount ?? offer?.earningAmount ?? 0,
            totalEarning: h.totalEarning ?? h.earningAmount ?? 0,
            status: h.status || 'pending',
            date: h.completedAt || h.createdAt,
            completedAt: h.completedAt || h.createdAt
        };
    });

    return {
        history,
        pagination: {
            page: Number(page) || 1,
            limit: limitNum,
            total,
            pages: Math.ceil(total / limitNum) || 1
        }
    };
}

export async function creditEarningAddonHistory(historyId, notes) {
    if (!historyId || !mongoose.Types.ObjectId.isValid(historyId)) return null;
    const doc = await FoodEarningAddonHistory.findById(historyId).populate('offerId');
    if (!doc) return null;
    if (doc.status !== 'pending') return doc.toObject();

    const amountToCredit = Number(doc.earningAmount || 0);

    // 1. Update history status
    doc.status = 'credited';
    doc.creditedAt = new Date();
    doc.creditedNotes = typeof notes === 'string' ? notes.trim() : '';
    await doc.save();

    // 2. Credit the wallet
    if (amountToCredit > 0) {
        await FoodDeliveryWallet.findOneAndUpdate(
            { deliveryPartnerId: doc.deliveryPartnerId },
            { $inc: { balance: amountToCredit, totalEarnings: amountToCredit } },
            { upsert: true }
        );

        // 3. Create a transaction for ledger
        try {
            await DeliveryBonusTransaction.create({
                deliveryPartnerId: doc.deliveryPartnerId,
                transactionId: `ADDON-${String(doc._id).slice(-8).toUpperCase()}-${Date.now().toString().slice(-4)}`,
                amount: amountToCredit,
                reference: `Earning Addon: ${doc.offerId?.title || 'Offer Reward'}`
            });
        } catch (txnError) {
            console.error('Failed to create bonus transaction:', txnError);
            // Non-blocking but should be logged.
        }
    }

    try {
        const { notifyOwnerSafely } = await import('../../../../core/notifications/firebase.service.js');
        await notifyOwnerSafely(
            { ownerType: 'DELIVERY_PARTNER', ownerId: doc.deliveryPartnerId },
            {
                title: 'Incentive Credited! ðŸŽ¯',
                body: `Your incentive for "${doc.offerId?.title || 'Earning Addon'}" has been approved and moved to your pocket.`,
                image: 'https://i.ibb.co/5GzXz7r/Quick Drop-Brand-Image.png',
                data: {
                    type: 'incentive_credited',
                    historyId: String(doc._id),
                    amount: String(doc.earningAmount || 0)
                }
            }
        );
    } catch (e) {
        console.error('Failed to send incentive credited notification:', e);
    }

    return doc.toObject();
}

export async function cancelEarningAddonHistory(historyId, reason) {
    if (!historyId || !mongoose.Types.ObjectId.isValid(historyId)) return null;
    const doc = await FoodEarningAddonHistory.findById(historyId).populate('offerId');
    if (!doc) return null;
    if (doc.status !== 'pending') return doc.toObject();
    doc.status = 'cancelled';
    doc.cancelledAt = new Date();
    doc.cancelReason = typeof reason === 'string' ? reason.trim() : '';
    await doc.save();

    try {
        const { notifyOwnerSafely } = await import('../../../../core/notifications/firebase.service.js');
        await notifyOwnerSafely(
            { ownerType: 'DELIVERY_PARTNER', ownerId: doc.deliveryPartnerId },
            {
                title: 'Incentive Update ðŸ“‹',
                body: `Your incentive request for "${doc.offerId?.title || 'Earning Addon'}" was not approved. Reason: ${doc.cancelReason || 'Ineligible'}`,
                image: 'https://i.ibb.co/5GzXz7r/Quick Drop-Brand-Image.png',
                data: {
                    type: 'incentive_rejected',
                    historyId: String(doc._id),
                    reason: doc.cancelReason
                }
            }
        );
    } catch (e) {
        console.error('Failed to send incentive rejection notification:', e);
    }

    return doc.toObject();
}

export async function checkEarningAddonCompletions(deliveryPartnerId, _force = false) {
    // Retired (see EARNING_ADDON_RETIRED_MESSAGE): nothing new is credited.
    return { completionsFound: 0, retired: true };
    const now = new Date();
    
    // Only search for active offers that are currently running.
    const activeOffers = await FoodEarningAddon.find({
        status: 'active',
        startDate: { $lte: now },
        endDate: { $gte: now }
    }).lean();

    if (activeOffers.length === 0) return { completionsFound: 0 };

    let partnerIds = [];
    if (deliveryPartnerId === 'all') {
        const partners = await FoodDeliveryPartner.find({ status: 'approved' }).select('_id').lean();
        partnerIds = partners.map(p => p._id);
    } else if (deliveryPartnerId && mongoose.Types.ObjectId.isValid(deliveryPartnerId)) {
        partnerIds = [deliveryPartnerId];
    }

    if (partnerIds.length === 0) return { completionsFound: 0 };

    let globalCompletions = 0;

    for (const pId of partnerIds) {
        for (const offer of activeOffers) {
            // Find existing history so we don't grant it twice for the same offer.
            const existing = await FoodEarningAddonHistory.findOne({
                deliveryPartnerId: pId,
                offerId: offer._id,
                status: { $in: ['pending', 'credited'] }
            }).lean();

            if (existing) continue;

            // Count orders delivered by this partner during the offer period.
            const orderCount = await FoodOrder.countDocuments({
                'dispatch.deliveryPartnerId': pId,
                orderStatus: 'delivered',
                createdAt: { $gte: offer.startDate, $lte: offer.endDate }
            });

            if (orderCount >= (offer.requiredOrders || 1)) {
                // Requirement met!
                await FoodEarningAddonHistory.create({
                    offerId: offer._id,
                    deliveryPartnerId: pId,
                    ordersCompleted: orderCount,
                    ordersRequired: offer.requiredOrders,
                    earningAmount: offer.earningAmount,
                    totalEarning: offer.earningAmount,
                    status: 'pending',
                    completedAt: now
                });
                
                // Update current redemptions in addon
                await FoodEarningAddon.findByIdAndUpdate(offer._id, { $inc: { currentRedemptions: 1 } });
                
                globalCompletions++;
            }
        }
    }

    return { completionsFound: globalCompletions };
}

export async function getDeliveryPartnerById(id) {
    const partner = await FoodDeliveryPartner.findById(id).lean();
    if (!partner) return null;
    const deliveryId = partner._id ? `DP-${partner._id.toString().slice(-8).toUpperCase()}` : null;
    const { getCapabilitiesForPartners } = await import('../../../../core/identity/driverCapabilities.service.js');
    const caps = (await getCapabilitiesForPartners([partner])).get(String(partner._id));
    const vehicleNames = await vehicleTypeNamesFor([partner.vehicleType]);
    return {
        ...partner,
        ...caps,
        email: partner.email || null,
        upiId: partner.upiId || null,
        deliveryId,
        status: partner.status === 'rejected' ? 'blocked' : partner.status,
        profileImage: partner.profilePhoto ? { url: partner.profilePhoto } : null,
        documents: {
            aadhar: (partner.aadharPhoto || partner.aadharNumber)
                ? { number: partner.aadharNumber || null, document: partner.aadharPhoto || null }
                : null,
            pan: (partner.panPhoto || partner.panNumber)
                ? { number: partner.panNumber || null, document: partner.panPhoto || null }
                : null,
            // The number was collected at signup and never passed on, so the
            // admin saw a licence photo with nothing to check it against.
            drivingLicense: (partner.drivingLicensePhoto || partner.drivingLicenseNumber)
                ? {
                    number: partner.drivingLicenseNumber || null,
                    document: partner.drivingLicensePhoto || null,
                    expiryDate: partner.drivingLicenseExpiry || null,
                }
                : null,
            vehicleRC: (partner.vehicleRcPhoto || partner.rcPhoto || partner.vehicleRcNumber)
                ? { number: partner.vehicleRcNumber || null, document: partner.vehicleRcPhoto || partner.rcPhoto || null }
                : null,
            profilePhoto: partner.profilePhoto ? { document: partner.profilePhoto } : null,
            bankDetails:
                partner.bankAccountHolderName || partner.bankAccountNumber || partner.bankIfscCode || partner.bankName
                    ? {
                        accountHolderName: partner.bankAccountHolderName || null,
                        accountNumber: partner.bankAccountNumber || null,
                        ifscCode: partner.bankIfscCode || null,
                        bankName: partner.bankName || null
                    }
                    : null
        },
        location: (partner.address || partner.city || partner.state)
            ? { addressLine1: partner.address, city: partner.city, state: partner.state }
            : null,
        vehicle: (partner.vehicleType || partner.vehicleName || partner.vehicleNumber)
            ? {
                type: vehicleTypeLabel(vehicleNames, partner.vehicleType),
                brand: partner.vehicleName,
                model: partner.vehicleName,
                number: partner.vehicleNumber
            }
            : null
    };
}

export async function getDeliverymanReviews(query = {}) {
    const limit = Math.min(Math.max(parseInt(query.limit, 10) || 50, 1), 1000);
    const page = Math.max(parseInt(query.page, 10) || 1, 1);
    const skip = (page - 1) * limit;

    const filter = {
        'ratings.deliveryPartner.rating': { $exists: true, $ne: null }
    };

    if (query.search && String(query.search).trim()) {
        const term = String(query.search).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const searchRegex = new RegExp(term, 'i');
        
        // Find delivery partners matching search
        const partners = await FoodDeliveryPartner.find({
            $or: [
                { name: searchRegex },
                { phone: searchRegex }
            ]
        }).select('_id').lean();
        
        // Find customers matching search
        const customers = await FoodUser.find({
            $or: [
                { name: searchRegex },
                { email: searchRegex }
            ]
        }).select('_id').lean();

        filter.$or = [
            { orderId: searchRegex },
            { 'ratings.deliveryPartner.comment': searchRegex },
            { 'dispatch.deliveryPartnerId': { $in: partners.map(p => p._id) } },
            { userId: { $in: customers.map(c => c._id) } }
        ];
    }

    const [docs, total] = await Promise.all([
        FoodOrder.find(filter)
            .sort({ createdAt: -1 })
            .skip(skip)
            .limit(limit)
            .populate('userId', 'name email phone')
            .populate('dispatch.deliveryPartnerId', 'name phone')
            .select('orderId userId dispatch.deliveryPartnerId ratings.deliveryPartner createdAt deliveryState.deliveredAt')
            .lean(),
        FoodOrder.countDocuments(filter)
    ]);

    const reviews = docs.map((doc, index) => ({
        sl: skip + index + 1,
        orderId: doc.orderId,
        deliveryman: doc.dispatch?.deliveryPartnerId?.name || 'Unknown',
        deliverymanId: doc.dispatch?.deliveryPartnerId?._id || 'N/A',
        deliverymanPhone: doc.dispatch?.deliveryPartnerId?.phone || 'N/A',
        customer: doc.userId?.name || 'Unknown',
        customerId: doc.userId?._id || 'N/A',
        customerPhone: doc.userId?.phone || 'N/A',
        review: doc.ratings?.deliveryPartner?.comment || '',
        rating: doc.ratings?.deliveryPartner?.rating || 0,
        submittedAt: doc.createdAt,
        deliveredAt: doc.deliveryState?.deliveredAt
    }));

    return { reviews, total, page, limit };
}

/**
 * Deactivate a delivery partner from the admin panel.
 *
 * The list's Delete button called an API that did not exist, so nothing ever
 * happened. Deactivated rather than deleted: the wallet, any cash they owe and
 * their order history stay. They go offline on every side (Food, Quick/Medical
 * through the food record, taxi/parcel through the driver record), lose their
 * push tokens, and every app call is refused (auth.middleware).
 */
export async function deactivateDeliveryPartner(id) {
    if (!mongoose.Types.ObjectId.isValid(String(id))) return null;
    const partner = await FoodDeliveryPartner.findById(id);
    if (!partner) return null;

    const onFood = await FoodOrder.exists({
        'dispatch.deliveryPartnerId': partner._id,
        'dispatch.status': 'accepted',
        orderStatus: { $nin: ['delivered', 'completed', 'rejected'], $not: /^cancel/ },
    });
    const { foodRiderHasQcJob } = await import('../../../../core/delivery/qcRiderLink.js');
    if (onFood || await foodRiderHasQcJob(partner._id).catch(() => false)) {
        throw new ValidationError('This rider is carrying an order. Reassign or finish it before deactivating them.');
    }

    partner.status = 'deactivated';
    partner.availabilityStatus = 'offline';
    partner.fcmTokens = [];
    partner.fcmTokenMobile = [];
    await partner.save();

    if (partner.driverId) {
        const { Driver } = await import('../../../taxi/driver/models/Driver.js');
        await Driver.updateOne({ _id: partner.driverId }, { $set: { isOnline: false, approve: false } }).catch(() => {});
    }
    const { syncQcRiderFromFood } = await import('../../../../core/delivery/qcRiderLink.js');
    await syncQcRiderFromFood(String(partner._id), { availabilityStatus: 'offline', status: 'deactivated' }).catch(() => {});

    return { _id: partner._id, status: partner.status };
}

/**
 * "Delete" on the rider list: removes the rider for good.
 *
 * Deleted: the Food rider, its Quick copy, its taxi driver record and hub
 * profile, its wallet records and its logins. A rider who signs up again on
 * the same number starts as a brand-new account with nothing carried over.
 *
 * Kept: past orders, rides, payouts, bonuses and cash deposits. They are the
 * platform's and the customers' records, and accounts and reports have to keep
 * adding up after a rider leaves; they point at an id that no longer exists,
 * so nothing of theirs reaches a new account.
 *
 * Money stops it once: a rider still holding platform cash, or owed a wallet
 * balance, comes back as { needsConfirm, cashInHand, walletBalance } so the
 * admin sees the amounts; `force` deletes anyway.
 */
export async function deleteDeliveryPartnerPermanently(id, { force = false, skipBusyCheck = false } = {}) {
    if (!mongoose.Types.ObjectId.isValid(String(id))) return null;
    const partner = await FoodDeliveryPartner.findById(id).lean();
    if (!partner) return null;

    if (!skipBusyCheck) {
        const onFood = await FoodOrder.exists({
            'dispatch.deliveryPartnerId': partner._id,
            'dispatch.status': 'accepted',
            orderStatus: { $nin: ['delivered', 'completed', 'rejected'], $not: /^cancel/ },
        });
        const { foodRiderHasQcJob } = await import('../../../../core/delivery/qcRiderLink.js');
        if (onFood || await foodRiderHasQcJob(partner._id).catch(() => false)) {
            throw new ValidationError('This rider is carrying an order. Reassign or finish it before deleting them.');
        }
    }

    if (!force) {
        const { getRiderFinance } = await import('../../../../core/finance/riderFinance.service.js');
        const finance = await getRiderFinance(String(partner._id)).catch(() => null);
        const cashInHand = Number(finance?.cashInHand) || 0;
        const walletBalance = Number(finance?.walletBalance) || 0;
        if (cashInHand > 0 || walletBalance > 0) {
            return { needsConfirm: true, cashInHand, walletBalance, name: partner.name || '' };
        }
    }

    await signOutAccount('DELIVERY_PARTNER', partner._id);

    const db = mongoose.connection.db;
    const last10 = String(partner.phone || '').replace(/\D/g, '').slice(-10);
    const byPhone = last10 ? [{ phone: { $regex: `${last10}$` } }] : [];
    const qcIds = (await db.collection('qc_delivery_partners').find(
        { $or: [...byPhone, ...(partner.driverId ? [{ driverId: partner.driverId }] : [])] },
        { projection: { _id: 1 } },
    ).toArray()).map((q) => q._id);
    const driverIds = (await db.collection('taxidrivers').find(
        { $or: [...(partner.driverId ? [{ _id: partner.driverId }] : []), { legacyDeliveryPartnerId: partner._id }] },
        { projection: { _id: 1 } },
    ).toArray()).map((d) => d._id);

    await Promise.all([
        db.collection('food_delivery_partners').deleteOne({ _id: partner._id }),
        db.collection('food_delivery_wallets').deleteMany({ deliveryPartnerId: partner._id }),
        qcIds.length ? db.collection('qc_delivery_partners').deleteMany({ _id: { $in: qcIds } }) : null,
        qcIds.length ? db.collection('qc_delivery_wallets').deleteMany({ deliveryPartnerId: { $in: qcIds } }) : null,
        driverIds.length ? db.collection('taxidrivers').deleteMany({ _id: { $in: driverIds } }) : null,
        db.collection('food_delivery_profiles').deleteMany({
            $or: [{ legacyDeliveryPartnerId: partner._id }, ...(driverIds.length ? [{ driverId: { $in: driverIds } }] : [])],
        }),
    ]);
    console.info(`[admin] delivery partner ${partner._id} (${partner.name || ''}) permanently deleted; quick copies ${qcIds.length}, taxi records ${driverIds.length}`);
    return { _id: partner._id, deleted: true };
}

export async function approveDeliveryPartner(id, { serviceCapabilities } = {}) {
    const partner = await FoodDeliveryPartner.findById(id);
    if (!partner) return null;

    // Which verticals this driver will be offered -- food, quick-commerce, taxi.
    // Applied BEFORE the status flips so a rejected capability list leaves the
    // request untouched rather than approved-but-unconfigured. Defaults to food
    // only: that is what a food-app signup could always be offered, and the
    // admin has to opt them into taxi or grocery explicitly.
    const { applyPartnerCapabilities } = await import('../../../../core/identity/driverCapabilities.service.js');
    // What the driver asked for at onboarding, as the starting point. An
    // explicit list from the admin still wins; this only decides what happens
    // when none is sent. Falls back to ['delivery'] for an applicant who
    // registered before the question existed and so asked for nothing.
    const { capabilitiesForIntents } = await import('../../../taxi/shared/driverClasses.js');
    const requested = capabilitiesForIntents(partner.serviceIntents || []);
    const capabilityResult = await applyPartnerCapabilities(
        partner,
        serviceCapabilities ?? (requested.length ? requested : ['delivery']),
        { approved: true },
    );

    partner.status = 'approved';
    partner.approvedAt = new Date();
    partner.rejectedAt = undefined;
    partner.rejectionReason = undefined;
    await partner.save();
    {
        const { syncQcRiderFromFood } = await import('../../../../core/delivery/qcRiderLink.js');
        await syncQcRiderFromFood(String(partner._id), { status: 'approved' }).catch(() => {});
    }

    try {
        const { notifyOwnerSafely } = await import('../../../../core/notifications/firebase.service.js');
        await notifyOwnerSafely(
            { ownerType: 'DELIVERY_PARTNER', ownerId: partner._id },
            {
                title: 'Welcome Aboard! ðŸš²',
                body: `Your delivery partner application has been approved. You can now go online and start earning!`,
                image: 'https://i.ibb.co/5GzXz7r/Quick Drop-Brand-Image.png',
                data: {
                    type: 'onboarding_approved',
                    partnerId: String(partner._id)
                }
            }
        );
    } catch (e) {
        console.error('Failed to send delivery partner approval notification:', e);
    }

    // Referral crediting: on approval, credit the referrer partner's pocket balance via DeliveryBonusTransaction.
    try {
        const referrerId = partner.referredBy ? String(partner.referredBy) : '';
        if (referrerId && mongoose.Types.ObjectId.isValid(referrerId)) {
            const already = await FoodReferralLog.findOne({ refereeId: partner._id, role: 'DELIVERY_PARTNER' }).lean();
            if (!already) {
                const settingsDoc = await referralSettingsFor('food', FoodReferralSettings);
                const reward = Math.max(0, Number(settingsDoc?.referralRewardDelivery) || 0);
                const limit = Math.max(0, Number(settingsDoc?.referralLimitDelivery) || 0);
                const referrer = await FoodDeliveryPartner.findById(referrerId).select('_id referralCount status').lean();

                if (referrer && referrer.status === 'approved' && reward > 0 && limit > 0 && Number(referrer.referralCount || 0) < limit) {
                    const log = await FoodReferralLog.create({
                        referrerId: referrer._id,
                        refereeId: partner._id,
                        role: 'DELIVERY_PARTNER',
                        rewardAmount: reward,
                        status: 'credited'
                    });

                    await Promise.all([
                        FoodDeliveryPartner.updateOne({ _id: referrer._id }, { $inc: { referralCount: 1 } }),
                        addDeliveryPartnerBonus(
                            { deliveryPartnerId: String(referrer._id), amount: reward, reference: 'Referral bonus' },
                            null
                        )
                    ]);
                } else {
                    await FoodReferralLog.create({
                        referrerId: new mongoose.Types.ObjectId(referrerId),
                        refereeId: partner._id,
                        role: 'DELIVERY_PARTNER',
                        rewardAmount: reward,
                        status: 'rejected',
                        reason: !referrer ? 'referrer_not_found' : reward <= 0 ? 'reward_disabled' : limit <= 0 ? 'limit_disabled' : 'limit_reached'
                    });
                }
            }
        }
    } catch (e) {
        // Never fail approval due to referral errors.
        // eslint-disable-next-line no-console
        console.warn('Referral crediting failed (delivery approval):', e?.message || e);
    }
    return { ...partner.toObject(), ...capabilityResult };
}

/**
 * Change which verticals an already-approved driver may work. Same mechanism
 * as approval; exists so the admin can correct a choice without re-approving.
 */
export async function updateDeliveryPartnerCapabilities(id, serviceCapabilities) {
    if (!id || !mongoose.Types.ObjectId.isValid(id)) return null;
    const partner = await FoodDeliveryPartner.findById(id);
    if (!partner) return null;

    const { applyPartnerCapabilities } = await import('../../../../core/identity/driverCapabilities.service.js');
    const result = await applyPartnerCapabilities(partner, serviceCapabilities, {
        approved: partner.status === 'approved',
    });
    return { ...partner.toObject(), ...result };
}

/**
 * Correct what a rider signed up as: the section (2 wheeler / passenger taxi /
 * parcel vehicle), the services under it, the vehicle type and its name and
 * number -- and with them the job streams the driver may work.
 *
 * There was no way to change these after sign-up. A bike rider who picked
 * "I have a vehicle for parcels" could only choose a truck there and was then
 * stuck as heavy parcel: the app only offers vehicles of the rider's section,
 * and no admin screen touched the section at all (Deepak Singh, 2026-11-19).
 *
 * The vehicle must be one the section and services allow (vehicleIconTypesFor),
 * so a bike cannot be filed under trucks the other way round. Everything is
 * then carried onto the linked driver record through applyPartnerCapabilities,
 * the same path approval uses, so dispatch follows at once.
 */
export async function updateDeliveryPartnerVehicle(id, body = {}) {
    if (!id || !mongoose.Types.ObjectId.isValid(id)) return null;
    const partner = await FoodDeliveryPartner.findById(id);
    if (!partner) return null;

    const {
        normalizeDriverClass, normalizeDriverIntents, vehicleIconTypesFor, capabilitiesForIntents, DRIVER_INTENTS,
    } = await import('../../../taxi/shared/driverClasses.js');

    const driverClass = normalizeDriverClass(body.driverClass ?? partner.driverClass);
    if (!driverClass) throw new ValidationError('Choose what the rider drives: 2 wheeler, passenger taxi or parcel vehicle');
    const intents = normalizeDriverIntents(body.serviceIntents ?? partner.serviceIntents, driverClass);
    if (!intents.length) throw new ValidationError('Choose at least one service for this vehicle');

    const vehicleId = String(body.vehicleType ?? partner.vehicleType ?? '').trim();
    if (!mongoose.Types.ObjectId.isValid(vehicleId)) throw new ValidationError('Choose the vehicle type');
    const { Vehicle } = await import('../../../taxi/admin/models/Vehicle.js');
    const vehicle = await Vehicle.findById(vehicleId).select('name icon_types').lean();
    if (!vehicle) throw new ValidationError('That vehicle type no longer exists');
    const allowed = vehicleIconTypesFor({ driverClass, intents });
    const icons = (Array.isArray(vehicle.icon_types) ? vehicle.icon_types : [vehicle.icon_types])
        .map((v) => String(v || '').trim().toLowerCase().replace(/[\s-]+/g, '_'));
    if (!icons.some((icon) => allowed.includes(icon))) {
        throw new ValidationError(`${vehicle.name} is not a vehicle for ${intents.map((k) => DRIVER_INTENTS[k].label).join(' / ')}`);
    }

    partner.driverClass = driverClass;
    partner.serviceIntents = intents;
    partner.vehicleType = String(vehicle._id);
    if (body.vehicleName !== undefined) partner.vehicleName = String(body.vehicleName || '').trim();
    if (body.vehicleNumber !== undefined) partner.vehicleNumber = String(body.vehicleNumber || '').trim().toUpperCase();
    await partner.save();

    // What the driver may be sent: the admin's ticks, else what the services grant.
    const { applyPartnerCapabilities } = await import('../../../../core/identity/driverCapabilities.service.js');
    const result = await applyPartnerCapabilities(
        partner,
        Array.isArray(body.serviceCapabilities) && body.serviceCapabilities.length
            ? body.serviceCapabilities
            : capabilitiesForIntents(intents),
        { approved: partner.status === 'approved' },
    );
    if (partner.driverId) {
        const { Driver } = await import('../../../taxi/driver/models/Driver.js');
        const iconType = Array.isArray(vehicle.icon_types)
            ? String(vehicle.icon_types[0] || '').trim()
            : String(vehicle.icon_types || '').trim();
        await Driver.updateOne(
            { _id: partner.driverId },
            {
                $set: {
                    vehicleTypeId: vehicle._id,
                    ...(iconType ? { vehicleType: iconType, vehicleIconType: iconType } : {}),
                    ...(body.vehicleNumber !== undefined ? { vehicleNumber: partner.vehicleNumber || '' } : {}),
                    'delivery.vehicleType': String(vehicle._id),
                    'delivery.vehicleName': partner.vehicleName || '',
                    'delivery.vehicleNumber': partner.vehicleNumber || '',
                },
            },
        );
    }
    try {
        const { syncQcRiderFromFood } = await import('../../../../core/delivery/qcRiderLink.js');
        await syncQcRiderFromFood(String(partner._id), {
            vehicleType: String(vehicle._id),
            vehicleName: partner.vehicleName || '',
            ...(body.vehicleNumber !== undefined ? { vehicleNumber: partner.vehicleNumber || '' } : {}),
        });
    } catch (_) {
        // Best-effort sync to QC partner mirror
    }
    return { ...partner.toObject(), ...result, vehicleTypeName: vehicle.name };
}

/*
 * A rider's own details, corrected by an admin after sign-up: name, contact,
 * address, ID numbers, payout details and document photos. Vehicle and
 * services have their own editor (updateDeliveryPartnerVehicle).
 *
 * Only fields present in the body change; an empty string clears an optional
 * field. Payout changes start the same 24-hour withdrawal hold as when the
 * rider changes them, so a wrong account cannot be paid out to straight away.
 * The rider's daily-needs record (matched by driver link or phone) is kept in
 * step for the fields it has.
 */
const RIDER_TEXT_FIELDS = ['name', 'email', 'phone', 'address', 'city', 'state', 'panNumber', 'aadharNumber', 'drivingLicenseNumber'];
const RIDER_BANK_FIELDS = ['bankAccountHolderName', 'bankAccountNumber', 'bankIfscCode', 'bankName', 'upiId'];
const RIDER_PHOTO_FIELDS = ['profilePhoto', 'aadharPhoto', 'panPhoto', 'drivingLicensePhoto'];

const riderFieldRules = {
    name: (v) => (v.length >= 2 ? null : 'Enter the rider\'s full name'),
    email: (v) => (!v || /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v) ? null : 'Enter a valid email address'),
    phone: (v) => (/^\d{10}$/.test(v) ? null : 'Phone number must be 10 digits'),
    panNumber: (v) => (!v || /^[A-Z]{5}\d{4}[A-Z]$/.test(v) ? null : 'PAN must look like ABCDE1234F'),
    aadharNumber: (v) => (!v || /^\d{12}$/.test(v) ? null : 'Aadhaar number must be 12 digits'),
    bankAccountNumber: (v) => (!v || /^\d{6,20}$/.test(v) ? null : 'Account number must be 6 to 20 digits'),
    bankIfscCode: (v) => (!v || /^[A-Z]{4}0[A-Z0-9]{6}$/.test(v) ? null : 'IFSC must look like HDFC0001234'),
    upiId: (v) => (!v || /^[\w.\-]{2,}@[a-zA-Z]{2,}$/.test(v) ? null : 'Enter a valid UPI ID, like name@bank'),
};

const cleanRiderValue = (field, value) => {
    let v = String(value ?? '').trim();
    if (field === 'phone') v = v.replace(/\D/g, '').slice(-10);
    if (field === 'aadharNumber' || field === 'bankAccountNumber') v = v.replace(/\s/g, '');
    if (['panNumber', 'drivingLicenseNumber', 'bankIfscCode'].includes(field)) v = v.replace(/\s/g, '').toUpperCase();
    if (field === 'email') v = v.toLowerCase();
    return v;
};

const photoValue = (value) => {
    const v = String(value ?? '').trim();
    if (!v) return '';
    if (!/^(https?:\/\/|\/uploads\/)/.test(v)) throw new ValidationError('Upload the photo again; that file link is not valid');
    return v;
};

export async function updateDeliveryPartnerDetails(id, body = {}) {
    if (!id || !mongoose.Types.ObjectId.isValid(id)) return null;
    const partner = await FoodDeliveryPartner.findById(id);
    if (!partner) return null;
    const oldPhone = String(partner.phone || '');

    const changes = {};
    for (const field of [...RIDER_TEXT_FIELDS, ...RIDER_BANK_FIELDS]) {
        if (body[field] === undefined) continue;
        const v = cleanRiderValue(field, body[field]);
        const problem = riderFieldRules[field]?.(v);
        if (problem) throw new ValidationError(problem);
        if (field === 'name' || field === 'phone') {
            if (!v) throw new ValidationError(field === 'name' ? 'Enter the rider\'s full name' : 'Phone number must be 10 digits');
        }
        changes[field] = v;
    }
    for (const field of RIDER_PHOTO_FIELDS) {
        if (body[field] !== undefined) changes[field] = photoValue(body[field]);
    }

    if (changes.phone && changes.phone !== oldPhone.replace(/\D/g, '').slice(-10)) {
        // The phone is how the rider signs in. A rider who also drives taxi signs
        // in there with the same number, so it is changed from Taxi > Drivers.
        if (partner.driverId) {
            throw new ValidationError('This rider is linked to a taxi driver account. Change the phone number from Taxi > Drivers so both stay the same.');
        }
        const taken = await FoodDeliveryPartner.findOne({ _id: { $ne: partner._id }, phone: { $regex: `${changes.phone}$` } }).select('_id').lean();
        if (taken) throw new ValidationError('Another rider already uses this phone number.');
    } else {
        delete changes.phone;
    }

    const bankChanged = RIDER_BANK_FIELDS.some((f) => changes[f] !== undefined && changes[f] !== String(partner[f] || ''));
    for (const [field, v] of Object.entries(changes)) {
        partner[field] = v === '' && field !== 'name' ? undefined : v;
    }
    if (bankChanged) partner.bankDetailsChangedAt = new Date();
    await partner.save();

    // Keep the daily-needs rider record in step (it has no ID or payout fields).
    try {
        const { FoodDeliveryPartner: QcRider } = await import('../../../quickCommerce/modules/food/delivery/models/deliveryPartner.model.js');
        const last10 = oldPhone.replace(/\D/g, '').slice(-10);
        const qc = (partner.driverId && await QcRider.findOne({ driverId: partner.driverId }))
            || (last10 && await QcRider.findOne({ phone: { $regex: `${last10}$` } }));
        if (qc) {
            for (const field of ['name', 'email', 'phone', 'address', 'city', 'state']) {
                if (changes[field] !== undefined) qc[field] = changes[field] === '' && field !== 'name' ? undefined : changes[field];
            }
            await qc.save();
        }
    } catch (err) {
        logger.warn(`updateDeliveryPartnerDetails: daily-needs rider not updated for ${id}: ${err.message}`);
    }

    return partner.toObject();
}


export async function rejectDeliveryPartner(id, reason) {
    if (!id || !mongoose.Types.ObjectId.isValid(id)) return null;
    const updated = await FoodDeliveryPartner.findByIdAndUpdate(
        id,
        {
            $set: {
                status: 'rejected',
                rejectedAt: new Date(),
                rejectionReason: typeof reason === 'string' ? reason.trim() : undefined,
                approvedAt: null
            }
        },
        { new: true }
    ).lean();

    if (updated) {
        // Out at once: no new tokens from the refresh token, and the per-request
        // check (core/auth/auth.middleware.js) stops using its cached "approved".
        await signOutAccount('DELIVERY_PARTNER', updated._id);
        {
            const { syncQcRiderFromFood } = await import('../../../../core/delivery/qcRiderLink.js');
            await syncQcRiderFromFood(String(updated._id), { availabilityStatus: 'offline', status: 'rejected' }).catch(() => {});
        }
        try {
            const { notifyOwnerSafely } = await import('../../../../core/notifications/firebase.service.js');
            await notifyOwnerSafely(
                { ownerType: 'DELIVERY_PARTNER', ownerId: updated._id },
                {
                    title: 'Onboarding Update ðŸ“‹',
                    body: `Your application to join as a delivery partner was rejected. Reason: ${reason || 'Incomplete documents'}.`,
                    image: 'https://i.ibb.co/5GzXz7r/Quick Drop-Brand-Image.png',
                    data: {
                        type: 'onboarding_rejected',
                        partnerId: String(updated._id),
                        reason: reason || ''
                    }
                }
            );
        } catch (e) {
            console.error('Failed to send delivery partner rejection notification:', e);
        }
    }
    return updated;
}

// ----- Zones CRUD -----
export async function getZones(query) {
    const limit = Math.min(Math.max(parseInt(query.limit, 10) || 100, 1), 1000);
    const page = Math.max(parseInt(query.page, 10) || 1, 1);
    const skip = (page - 1) * limit;
    const isActive = query.isActive;
    const search = typeof query.search === 'string' ? query.search.trim() : '';

    const filter = {};
    if (isActive !== undefined && isActive !== '') {
        filter.isActive = isActive === 'true' || isActive === '1';
    }
    if (search) {
        filter.$or = [
            { name: { $regex: search, $options: 'i' } },
            { zoneName: { $regex: search, $options: 'i' } },
            { serviceLocation: { $regex: search, $options: 'i' } },
            { country: { $regex: search, $options: 'i' } }
        ];
    }

    const [zones, total] = await Promise.all([
        FoodZone.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
        FoodZone.countDocuments(filter)
    ]);
    return { zones, total, page, limit };
}

export async function getZoneById(id) {
    return FoodZone.findById(id).lean();
}

export async function createZone(body) {
    const name = typeof body.name === 'string' ? body.name.trim() : (body.zoneName && body.zoneName.trim()) || '';
    if (!name) return { error: 'Zone name is required' };
    
    const boundary_mode = body.boundary_mode === 'circle' ? 'circle' : 'polygon';
    const coordinates = Array.isArray(body.coordinates) ? body.coordinates : [];
    
    if (boundary_mode === 'polygon' && coordinates.length < 3) {
        return { error: 'At least 3 coordinates (polygon points) are required' };
    }

    const normalized = coordinates.map((c) => ({
        latitude: Number(c.latitude) || 0,
        longitude: Number(c.longitude) || 0
    }));

    const zone = new FoodZone({
        name,
        zoneName: body.zoneName && body.zoneName.trim() ? body.zoneName.trim() : name,
        country: (body.country && body.country.trim()) || 'India',
        serviceLocation: (body.serviceLocation && body.serviceLocation.trim()) || name,
        unit: body.unit === 'miles' ? 'miles' : 'kilometer',
        boundary_mode,
        circle_center: body.circle_center,
        circle_radius_meters: body.circle_radius_meters,
        coordinates: normalized,
        isActive: body.isActive !== false
    });
    await zone.save();
    return { zone: zone.toObject() };
}

export async function updateZone(id, body) {
    const zone = await FoodZone.findById(id);
    if (!zone) return null;

    if (body.name !== undefined) zone.name = String(body.name).trim();
    if (body.zoneName !== undefined) zone.zoneName = String(body.zoneName).trim();
    if (body.country !== undefined) zone.country = String(body.country).trim();
    if (body.serviceLocation !== undefined) zone.serviceLocation = String(body.serviceLocation).trim();
    if (body.unit !== undefined) zone.unit = body.unit === 'miles' ? 'miles' : 'kilometer';
    if (body.isActive !== undefined) zone.isActive = body.isActive !== false;
    
    if (body.boundary_mode !== undefined) {
        zone.boundary_mode = body.boundary_mode === 'circle' ? 'circle' : 'polygon';
    }
    if (body.circle_center !== undefined) zone.circle_center = body.circle_center;
    if (body.circle_radius_meters !== undefined) zone.circle_radius_meters = body.circle_radius_meters;

    if (Array.isArray(body.coordinates)) {
        zone.coordinates = body.coordinates.map((c) => ({
            latitude: Number(c.latitude) || 0,
            longitude: Number(c.longitude) || 0
        }));
    }
    if (zone.name) zone.serviceLocation = zone.serviceLocation || zone.name;

    await zone.save();
    return { zone: zone.toObject() };
}

export async function deleteZone(id) {
    const zone = await FoodZone.findByIdAndDelete(id);
    return zone ? { id } : null;
}

// ----- Withdrawals (admin) -----
export async function getWithdrawals(query = {}) {
    const limit = Math.min(Math.max(parseInt(query.limit, 10) || 50, 1), 500);
    const page = Math.max(parseInt(query.page, 10) || 1, 1);
    const skip = (page - 1) * limit;

    const filter = {};
    if (query.status && query.status !== 'all') {
        filter.status = query.status.toLowerCase();
    }
    if (query.restaurantId && mongoose.Types.ObjectId.isValid(query.restaurantId)) {
        filter.restaurantId = new mongoose.Types.ObjectId(query.restaurantId);
    }

    const [withdrawals, total] = await Promise.all([
        FoodRestaurantWithdrawal.find(filter)
            .populate('restaurantId', 'restaurantName profileImage ownerName phone ownerPhone accountHolderName accountNumber ifscCode accountType upiId upiQrImage')
            .sort({ createdAt: -1 })
            .skip(skip)
            .limit(limit)
            .lean(),
        FoodRestaurantWithdrawal.countDocuments(filter)
    ]);

    // UI expects status with first letter capitalized, and data in 'requests' key
    const requests = withdrawals.map((w) => ({
        ...w,
        id: w._id,
        restaurantName: w.restaurantId?.restaurantName || 'N/A',
        restaurantIdString: w.restaurantId ? `REST${w.restaurantId._id.toString().slice(-6).padStart(6, '0')}` : 'N/A',
        restaurantBankDetails: {
            accountHolderName: w.restaurantId?.accountHolderName || '',
            accountNumber: w.restaurantId?.accountNumber || '',
            ifscCode: w.restaurantId?.ifscCode || '',
            accountType: w.restaurantId?.accountType || '',
            upiId: w.restaurantId?.upiId || '',
            upiQrImage: w.restaurantId?.upiQrImage || ''
        },
        status: w.status.charAt(0).toUpperCase() + w.status.slice(1)
    }));

    return { requests, total, page, limit };
}

/*
 * Withdrawal status changes, restaurant and rider alike, follow one rule:
 * a request is decided ONCE, pending -> approved or pending -> rejected.
 *
 * Both balances subtract approved withdrawals as paid. Letting a decided
 * request move again un-did real money: Approved -> Rejected on a PAID Rs 400
 * withdrawal put the 400 back in the balance, withdrawable a second time. And
 * findByIdAndUpdate skipped the schema validators, so a status outside the enum
 * ('processed') was stored and then fell out of the balance maths entirely.
 * Mirrors the quick-commerce updateDeliveryWithdrawalStatus, which already
 * guarded transitions and read 'processed' as 'approved'.
 *
 * The status flip is conditional on the row still being pending, so two admins
 * clicking approve and reject together cannot both win. Re-saving the same
 * status is allowed and only updates the notes (e.g. adding the bank reference).
 */
const WITHDRAWAL_STATUSES = ['pending', 'approved', 'rejected'];
const normalizeWithdrawalStatus = (status) => {
    const s = String(status || '').trim().toLowerCase();
    return s === 'processed' ? 'approved' : s;
};

export async function updateWithdrawalStatus(id, { status, adminNote, rejectionReason, transactionId }) {
    if (!id || !mongoose.Types.ObjectId.isValid(id)) throw new ValidationError('Invalid withdrawal ID');

    const nextStatus = normalizeWithdrawalStatus(status);
    if (!WITHDRAWAL_STATUSES.includes(nextStatus)) throw new ValidationError('Invalid withdrawal status');

    const existing = await FoodRestaurantWithdrawal.findById(id).lean();
    if (!existing) throw new ValidationError('Withdrawal request not found');

    const previousStatus = String(existing.status || '').toLowerCase();
    if (previousStatus !== 'pending' && previousStatus !== nextStatus) {
        throw new ValidationError(`Cannot change a ${previousStatus} withdrawal request`);
    }

    const notes = { adminNote, rejectionReason, transactionId };
    if (previousStatus === nextStatus) {
        const same = await FoodRestaurantWithdrawal.findOneAndUpdate(
            { _id: id, status: previousStatus },
            { $set: notes },
            { new: true, runValidators: true }
        ).populate('restaurantId', 'restaurantName').lean();
        if (!same) throw new ValidationError('This withdrawal request was changed by someone else. Refresh and retry.');
        return same;
    }

    const decide = async () => {
        /*
         * Approving pays money out, so the restaurant must still have it. Unpaid
         * earnings (earned - already approved) must cover this request; pending
         * rows are not subtracted, because this request is one of them and each
         * is checked again when it is approved. Two Rs 800 requests queued
         * against Rs 1000 -- what the old request race left behind -- can no
         * longer both be paid.
         */
        if (nextStatus === 'approved') {
            const { getRestaurantPayoutPosition } = await import('../../restaurant/services/restaurantFinance.service.js');
            const position = await getRestaurantPayoutPosition(existing.restaurantId);
            if (position.unpaid < Number(existing.amount || 0)) {
                throw new ValidationError(
                    `Restaurant balance is lower than this withdrawal. Unpaid earnings: Rs ${position.unpaid}`
                );
            }
        }

        const updated = await FoodRestaurantWithdrawal.findOneAndUpdate(
            { _id: id, status: 'pending' },
            { $set: { status: nextStatus, ...notes, processedAt: new Date() } },
            { new: true, runValidators: true }
        ).populate('restaurantId', 'restaurantName').lean();

        if (!updated) throw new ValidationError('This withdrawal request was already processed');
        return updated;
    };

    if (nextStatus !== 'approved') return decide();

    // Under the same lock as new requests, so a request cannot slip in between
    // the balance check and the approval.
    const { withFinanceLock, restaurantWithdrawalLockKey } = await import('../../../../core/finance/financeLock.js');
    return withFinanceLock(restaurantWithdrawalLockKey(existing.restaurantId), decide);
}

export async function getDeliveryWithdrawals(query = {}) {
    const limit = parseInt(query.limit, 10) || 100;
    const page = parseInt(query.page, 10) || 1;
    const skip = (page - 1) * limit;

    const filter = {};
    if (query.status && query.status !== 'All') {
        filter.status = query.status.toLowerCase();
    }

    if (query.search) {
        // Search by amount or placeholder for name (name requires join usually)
        if (!isNaN(query.search)) {
            filter.amount = Number(query.search);
        }
    }

    const [withdrawals, total] = await Promise.all([
        FoodDeliveryWithdrawal.find(filter)
            .sort({ createdAt: -1 })
            .skip(skip)
            .limit(limit)
            .populate('deliveryPartnerId', 'name phone profilePartnerId upiId upiQrCode')
            .lean(),
        FoodDeliveryWithdrawal.countDocuments(filter)
    ]);

    const requests = withdrawals.map((w) => ({
        ...w,
        id: w._id,
        deliveryName: w.deliveryPartnerId?.name || 'N/A',
        deliveryPhone: w.deliveryPartnerId?.phone || 'N/A',
        deliveryIdString: w.deliveryPartnerId?.profilePartnerId || 'N/A',
        status: w.status.charAt(0).toUpperCase() + w.status.slice(1)
    }));

    return { requests, total, page, limit };
}

export async function updateDeliveryWithdrawalStatus(id, { status, adminNote, rejectionReason, transactionId }) {
    if (!id || !mongoose.Types.ObjectId.isValid(id)) throw new ValidationError('Invalid withdrawal ID');

    // Same one-decision rule as updateWithdrawalStatus above.
    const nextStatus = normalizeWithdrawalStatus(status);
    if (!WITHDRAWAL_STATUSES.includes(nextStatus)) throw new ValidationError('Invalid withdrawal status');

    const existing = await FoodDeliveryWithdrawal.findById(id).lean();
    if (!existing) throw new ValidationError('Withdrawal request not found');

    const previousStatus = String(existing.status || '').toLowerCase();
    if (previousStatus !== 'pending' && previousStatus !== nextStatus) {
        throw new ValidationError(`Cannot change a ${previousStatus} withdrawal request`);
    }

    const notes = { adminNote, rejectionReason, transactionId };
    if (previousStatus === nextStatus) {
        const same = await FoodDeliveryWithdrawal.findOneAndUpdate(
            { _id: id, status: previousStatus },
            { $set: notes },
            { new: true, runValidators: true }
        ).populate('deliveryPartnerId', 'name phone profilePartnerId').lean();
        if (!same) throw new ValidationError('This withdrawal request was changed by someone else. Refresh and retry.');
        return same;
    }

    const amount = Number(existing.amount || 0);
    const deliveryPartnerId = existing.deliveryPartnerId;

    const decide = async () => {
        /*
         * Approving pays money out, so the rider must still have it -- measured on
         * the ONE balance (rides + deliveries), not the food figure alone.
         *
         * Money not yet paid out = taxi wallet + delivery earnings + bonuses -
         * approved withdrawals. That is pocketBalanceRaw (which also subtracts
         * pending) with pending added back: this request is itself pending, and
         * every other pending one is checked again when IT is approved. Two Rs 400
         * requests queued against Rs 500 -- what the old request race left
         * behind -- can no longer both be paid.
         */
        if (nextStatus === 'approved') {
            const { getRiderFinance } = await import('../../../../core/finance/riderFinance.service.js');
            const finance = await getRiderFinance(deliveryPartnerId);
            const unpaid = Math.round((
                Number(finance.breakdown?.taxi?.walletPortion || 0)
                + Number(finance.breakdown?.delivery?.pocketBalanceRaw || 0)
                + Number(finance.breakdown?.delivery?.pendingWithdrawals || 0)
            ) * 100) / 100;
            if (unpaid < amount) {
                throw new ValidationError(`Rider balance is lower than this withdrawal. Unpaid balance: Rs ${unpaid}`);
            }
        }

        const updated = await FoodDeliveryWithdrawal.findOneAndUpdate(
            { _id: id, status: 'pending' },
            { $set: { status: nextStatus, ...notes, processedAt: new Date() } },
            { new: true, runValidators: true }
        ).populate('deliveryPartnerId', 'name phone profilePartnerId').lean();

        if (!updated) throw new ValidationError('This withdrawal request was already processed');

        // The legacy stored wallet moves only on the one pending -> approved step,
        // never again for a re-save or a later flip.
        if (nextStatus === 'approved' && amount > 0) {
            await FoodDeliveryWallet.findOneAndUpdate(
                { deliveryPartnerId },
                { $inc: { balance: -amount, totalSettled: amount } }
            );
        }

        return updated;
    };

    if (nextStatus !== 'approved') return decide();

    // Under the rider's withdrawal lock, so a new request cannot slip in between
    // the balance check and the approval.
    const { withFinanceLock, riderWithdrawalLockKey } = await import('../../../../core/finance/financeLock.js');
    return withFinanceLock(await riderWithdrawalLockKey(deliveryPartnerId), decide);
}

/*
 * The rider's money as the rider app shows it: getRiderFinance, which sums
 * food, quick commerce and taxi. The admin list read the food wallet
 * document's cashInHand, which the delivery flow stopped writing when money
 * moved to the shared ledger -- so riders read Rs 0 here while their app
 * showed the real figure.
 */
export async function unifiedFinanceFor(partnerId) {
    try {
        const { getRiderFinance } = await import('../../../../core/finance/riderFinance.service.js');
        return await getRiderFinance(partnerId);
    } catch {
        return null;
    }
}

/**
 * Fetch delivery partner wallets with financial summary
 */
export async function getDeliveryWallets(query = {}) {
    const limit = parseInt(query.limit, 10) || 20;
    const page = parseInt(query.page, 10) || 1;
    const skip = (page - 1) * limit;

    const filter = { status: 'approved' };
    if (query.search) {
        filter.$or = [
            { name: new RegExp(query.search, 'i') },
            { phone: new RegExp(query.search, 'i') }
        ];
    }

    const [partners, total] = await Promise.all([
        FoodDeliveryPartner.find(filter)
            .sort({ createdAt: -1 })
            .skip(skip)
            .limit(limit)
            .lean(),
        FoodDeliveryPartner.countDocuments(filter)
    ]);

    const cashLimitSettings = await FoodDeliveryCashLimit.findOne({ isActive: true }).lean();
    const globalLimit = Number(cashLimitSettings?.deliveryCashLimit || 0);

    const wallets = await Promise.all(partners.map(async (p) => {
        const [wallet, finance] = await Promise.all([
            FoodDeliveryWallet.findOne({ deliveryPartnerId: p._id }).lean(),
            unifiedFinanceFor(p._id),
        ]);
        if (finance) {
            const d = finance.breakdown?.delivery || {};
            return {
                walletId: wallet?._id,
                deliveryId: p._id,
                name: p.name,
                deliveryIdString: p.phone,
                pocketBalance: finance.walletBalance,
                cashCollected: finance.cashInHand,
                cashLimit: finance.cashLimit,
                remainingCashLimit: finance.availableCashLimit,
                availableCashLimit: finance.availableCashLimit,
                totalEarning: Number(d.totalEarned || 0),
                bonus: Number(d.totalBonus || 0),
                totalWithdrawn: Number(d.totalWithdrawn || 0),
                isBlocked: finance.isBlocked,
            };
        }
        
        return {
            walletId: wallet?._id,
            deliveryId: p._id,
            name: p.name,
            deliveryIdString: p.phone, // Placeholder or sequential ID if available
            pocketBalance: Number(wallet?.balance || 0),
            remainingCashLimit: Math.max(0, globalLimit - Number(wallet?.cashInHand || 0)),
            cashCollected: Number(wallet?.cashInHand || 0),
            totalEarning: Number(wallet?.totalEarnings || 0),
            bonus: Number(wallet?.totalBonus || 0),
            totalWithdrawn: Number(wallet?.totalSettled || 0)
        };
    }));

    return { 
        wallets, 
        pagination: { 
            total, 
            page, 
            limit, 
            pages: Math.ceil(total / limit) || 1 
        } 
    };
}

/**
 * Fetch cash limit settlement (deposit) transactions
 */
export async function getCashLimitSettlements(query = {}) {
    const limit = parseInt(query.limit, 10) || 20;
    const page = parseInt(query.page, 10) || 1;
    const skip = (page - 1) * limit;

    const filter = {};
    if (query.search) {
        // Search by razorpay ID or find partner IDs to search by partner
        if (query.search.startsWith('pay_')) {
            filter.razorpayPaymentId = query.search;
        }
    }

    const [deposits, total] = await Promise.all([
        FoodDeliveryCashDeposit.find(filter)
            .sort({ createdAt: -1 })
            .skip(skip)
            .limit(limit)
            .populate('deliveryPartnerId', 'name phone')
            .lean(),
        FoodDeliveryCashDeposit.countDocuments(filter)
    ]);

    const transactions = deposits.map((d) => ({
        id: d._id,
        createdAt: d.createdAt,
        deliveryId: d.deliveryPartnerId?._id,
        deliveryName: d.deliveryPartnerId?.name || 'N/A',
        deliveryIdString: d.deliveryPartnerId?.phone || 'N/A',
        amount: Number(d.amount || 0),
        status: d.status,
        razorpayPaymentId: d.razorpayPaymentId || '-'
    }));

    return { 
        transactions, 
        pagination: { 
            total, 
            page, 
            limit,
            pages: Math.ceil(total / limit) || 1
        }
    };
}

/**
 * Totals for the Master menu. Food, Quick and Medical share one rider pool
 * (every rider signs up and works on the Food record; Quick keeps linked
 * copies), so riders are counted once, from Food. Taxi drivers are their own
 * pool. Customers are one collection for every app.
 */
async function masterMenuCounts() {
    try {
        const db = mongoose.connection.db;
        const notOwner = { onboarding_role: { $ne: 'owner' } };
        const [riders, riderRequests, taxiDrivers, taxiPending, customers, deletionRequests] = await Promise.all([
            FoodDeliveryPartner.countDocuments({ status: 'approved' }),
            FoodDeliveryPartner.countDocuments({ status: 'pending' }),
            db.collection('taxidrivers').countDocuments({ approve: true, deletedAt: null, ...notOwner }),
            db.collection('taxidrivers').countDocuments({ approve: false, deletedAt: null, status: { $nin: ['deactivated'] }, ...notOwner }),
            FoodUser.countDocuments({ deletedAt: null }), // same rule as Master > All Customers
            db.collection('users').countDocuments({ 'deletionRequest.status': 'pending', deletedAt: null }),
        ]);
        return {
            masterRiders: riders,
            masterRiderRequests: riderRequests,
            masterTaxiDrivers: taxiDrivers,
            masterTaxiPending: taxiPending,
            masterCustomers: customers,
            masterDeletionRequests: deletionRequests,
        };
    } catch (error) {
        console.error('Error counting master menu totals:', error);
        return {};
    }
}

export async function getSidebarBadges() {
    try {
        const [
            pendingRestaurants,
            pendingDeliveryPartners,
            pendingFoods,
            pendingAddons,
            pendingOrders,
            pendingOfflinePayments,
            pendingRestaurantWithdrawals,
            pendingDeliveryWithdrawals,
            openUserSupportTickets,
            openDeliverySupportTickets,
            pendingEarningAddons,
            pendingSafetyReports,
            pendingEmergencyHelp,
            pendingRestaurantComplaints,
            masterCounts
        ] = await Promise.all([
            FoodRestaurant.countDocuments({ status: 'pending' }),
            FoodDeliveryPartner.countDocuments({ status: 'pending' }),
            FoodItem.countDocuments({ approvalStatus: 'pending' }),
            FoodAddon.countDocuments({ approvalStatus: 'pending' }),
            FoodOrder.countDocuments({ orderStatus: 'pending' }),
            FoodOrder.countDocuments({ paymentMethod: 'offline_payment', orderStatus: 'pending' }),
            FoodRestaurantWithdrawal.countDocuments({ status: 'pending' }),
            FoodDeliveryWithdrawal.countDocuments({ status: 'pending' }),
            FoodSupportTicket.countDocuments({ status: 'open', userId: { $exists: true }, restaurantId: { $exists: false } }),
            DeliverySupportTicket.countDocuments({ status: 'open' }),
            FoodEarningAddonHistory.countDocuments({ status: 'pending' }),
            FoodSafetyEmergencyReport.countDocuments({ status: 'pending' }),
            FoodDeliveryEmergencyHelp.countDocuments({ status: 'pending' }),
            FoodSupportTicket.countDocuments({ status: 'open', restaurantId: { $exists: true } }),
            masterMenuCounts()
        ]);

        return {
            restaurants: pendingRestaurants,
            deliveryPartners: pendingDeliveryPartners,
            foods: pendingFoods + pendingAddons,
            foodApprovals: pendingFoods,
            orders: pendingOrders,
            offlinePayments: pendingOfflinePayments,
            restaurantWithdrawals: pendingRestaurantWithdrawals,
            deliveryWithdrawals: pendingDeliveryWithdrawals,
            userSupportTickets: openUserSupportTickets,
            deliverySupportTickets: openDeliverySupportTickets,
            earningAddons: pendingEarningAddons,
            safetyReports: pendingSafetyReports,
            emergencyHelp: pendingEmergencyHelp,
            restaurantComplaints: pendingRestaurantComplaints,
            ...masterCounts
        };
    } catch (error) {
        console.error('Error fetching sidebar badges:', error);
        return {};
    }
}

export async function getDeliveryZoneSurgeConfigs() {
    const [zones, configs] = await Promise.all([
        FoodZone.find({}).select('_id name zoneName isActive').sort({ createdAt: -1 }).lean(),
        FoodDeliverySurgeZone.find({}).lean()
    ]);
    const configMap = new Map(configs.map((c) => [String(c.zoneId), c]));
    const surgeConfigs = zones.map((zone) => {
        const cfg = configMap.get(String(zone._id));
        const surgeAmount = Math.round((Number(cfg?.surgeAmount || 0) * 100)) / 100;
        return {
            zoneId: zone._id,
            zoneName: zone.zoneName || zone.name || '',
            zoneActive: zone.isActive !== false,
            isEnabled: cfg?.isEnabled === true,
            surgeAmount
        };
    });
    return { surgeConfigs };
}

export async function upsertDeliveryZoneSurgeConfig(body, adminId = null) {
    const zoneExists = await FoodZone.exists({ _id: body.zoneId });
    if (!zoneExists) throw new ValidationError('Zone not found');
    const payload = {
        surgeAmount: Math.round((Number(body.surgeAmount || 0) * 100)) / 100
    };
    if (typeof body.isEnabled === 'boolean') payload.isEnabled = body.isEnabled;
    if (adminId && mongoose.Types.ObjectId.isValid(adminId)) payload.updatedBy = new mongoose.Types.ObjectId(adminId);
    const updated = await FoodDeliverySurgeZone.findOneAndUpdate(
        { zoneId: body.zoneId },
        { $set: payload, $setOnInsert: { zoneId: body.zoneId } },
        { new: true, upsert: true }
    ).populate('zoneId', 'name zoneName isActive').lean();
    return updated;
}

export async function toggleDeliveryZoneSurgeStatus(zoneId, isEnabled, adminId = null) {
    if (!zoneId || !mongoose.Types.ObjectId.isValid(zoneId)) return null;
    const update = { isEnabled: Boolean(isEnabled) };
    if (adminId && mongoose.Types.ObjectId.isValid(adminId)) update.updatedBy = new mongoose.Types.ObjectId(adminId);
    const updated = await FoodDeliverySurgeZone.findOneAndUpdate(
        { zoneId },
        { $set: update, $setOnInsert: { zoneId, surgeAmount: 0 } },
        { new: true, upsert: true }
    ).populate('zoneId', 'name zoneName isActive').lean();
    return updated;
}
export async function bulkApproveFoodItems(restaurantId) {
    const filter = { approvalStatus: 'pending', isDeleted: { $ne: true } };
    
    if (restaurantId && mongoose.Types.ObjectId.isValid(restaurantId)) {
        filter.restaurantId = new mongoose.Types.ObjectId(restaurantId);
    }

    const now = new Date();

    // 1. Bulk Approve Food Items
    const foodResult = await FoodItem.updateMany(
        filter,
        {
            $set: {
                approvalStatus: 'approved',
                approvedAt: now,
                rejectionReason: ''
            }
        }
    );

    // 2. Bulk Approve Addons
    // For addons, we need to move 'draft' to 'published'
    // UpdateMany with pipeline (if MongoDB 4.2+) or manual loop
    // To be efficient for bulk admin use, we'll use a loop if the count is small, 
    // or a direct update if we just want to set the status (though published should ideally match)
    const addonResult = await FoodAddon.updateMany(
        filter,
        [
            {
                $set: {
                    published: '$draft',
                    approvalStatus: 'approved',
                    approvedAt: now,
                    rejectionReason: ''
                }
            }
        ]
    );

    // 3. Invalidate Cache if restaurantId is provided
    if (restaurantId && mongoose.Types.ObjectId.isValid(restaurantId)) {
        try {
            const { invalidateCache } = await import('../../../../middleware/cache.js');
            await invalidateCache('restaurant_menu:*');
        } catch (cacheErr) {
            console.error('Failed to invalidate cache after bulk approval:', cacheErr);
        }
    }

    return {
        foodItems: foodResult,
        addons: addonResult,
        modifiedCount: (foodResult.modifiedCount || 0) + (addonResult.modifiedCount || 0)
    };
}

