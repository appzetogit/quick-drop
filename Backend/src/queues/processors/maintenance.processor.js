import { logger } from '../../utils/logger.js';

/**
 * BullMQ processor for automated maintenance tasks.
 * @param {import('bullmq').Job} job
 */
export const processMaintenanceJob = async (job) => {
    const data = job?.data || {};
    const type = data.type || 'unknown';

    if (type === 'MANUAL_ASSIGN_EXPIRY') {
        // Runs in the API now (server.js), where the socket server is. A tick left
        // over in Redis from before the move is ignored.
        return { processed: false, type, jobId: job.id, movedToApi: true };
    }

    logger.info(`[BullMQ:maintenance] type=${type} jobId=${job.id}`);

    if (type === 'SUBSCRIPTION_EXPIRY_CHECK') {
        logger.info('[BullMQ:maintenance] SUBSCRIPTION_EXPIRY_CHECK skipped because restaurant billing has been removed.');
    }

    if (type === 'FSSAI_EXPIRY_CHECK') {
        try {
            const { syncExpiredFssaiNotifications } = await import('../../modules/food/restaurant/services/fssaiExpiry.service.js');
            const results = await syncExpiredFssaiNotifications();
            logger.info(`[BullMQ:maintenance] FSSAI_EXPIRY_CHECK complete. Total Expired: ${results.totalExpired}, Notifications: ${results.createdCount}`);
        } catch (err) {
            logger.error(`[BullMQ:maintenance] FSSAI_EXPIRY_CHECK failed: ${err.message}`);
            throw err;
        }
    }

    if (type === 'RESTAURANT_PAYOUT_CYCLE') {
        try {
            const { runAutoWithdrawals } = await import('../../modules/food/restaurant/services/payoutCycle.service.js');
            const s = await runAutoWithdrawals();
            logger.info(`[BullMQ:maintenance] RESTAURANT_PAYOUT_CYCLE ${s.cycleLabel}: ${s.created.length} filed, Rs ${s.total}`);
        } catch (err) {
            logger.error(`[BullMQ:maintenance] RESTAURANT_PAYOUT_CYCLE failed: ${err.message}`);
            throw err;
        }
    }

    if (type === 'GATEWAY_FEE_SYNC') {
        try {
            const { syncGatewayFees } = await import('../../modules/food/admin/services/gatewayFees.service.js');
            const s = await syncGatewayFees();
            if (s.saved > 0) logger.info(`[BullMQ:maintenance] GATEWAY_FEE_SYNC stored ${s.saved} fee(s)`);
        } catch (err) {
            logger.error(`[BullMQ:maintenance] GATEWAY_FEE_SYNC failed: ${err.message}`);
            throw err;
        }
    }

    if (type === 'RESTAURANT_AUTO_REOPEN') {
        try {
            const { reopenRestaurantsAtOpeningTime } = await import('../../modules/food/restaurant/services/restaurantAutoReopen.service.js');
            const s = await reopenRestaurantsAtOpeningTime();
            if (s.reopened > 0) {
                logger.info(`[BullMQ:maintenance] RESTAURANT_AUTO_REOPEN brought ${s.reopened}/${s.checked} outlet(s) back online`);
            }
        } catch (err) {
            logger.error(`[BullMQ:maintenance] RESTAURANT_AUTO_REOPEN failed: ${err.message}`);
            throw err;
        }
    }

    if (type === 'STALE_SWEEP') {
        // Unpaid quick-commerce orders give their stock back, and abandoned taxi
        // rides stop blocking their driver and customer. Each step on its own:
        // one failing must not stop the other.
        try {
            const { expireStalePendingPaymentOrders } = await import('../../modules/quickCommerce/modules/food/orders/services/order.service.js');
            await expireStalePendingPaymentOrders();
        } catch (err) {
            logger.error(`[BullMQ:maintenance] QC pending-payment sweep failed: ${err.message}`);
        }
        try {
            const { sweepStaleRides } = await import('../../modules/taxi/services/staleRideSweep.js');
            await sweepStaleRides();
        } catch (err) {
            logger.error(`[BullMQ:maintenance] taxi stale ride sweep failed: ${err.message}`);
        }
    }

    return { processed: true, type, jobId: job.id };
};
