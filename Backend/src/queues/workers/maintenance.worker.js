import 'dotenv/config';
import { Worker, Queue } from 'bullmq';
import { config } from '../../config/env.js';
import { logger } from '../../utils/logger.js';
import { getBullMQConnection } from '../connection.js';
import { MAINTENANCE_QUEUE } from '../queue.constants.js';
import { processMaintenanceJob } from '../processors/maintenance.processor.js';

const startMaintenanceWorker = async () => {
    if (!config.bullmqEnabled) {
        logger.info('BullMQ is disabled. Maintenance worker not started.');
        return null;
    }

    const connection = getBullMQConnection();
    if (!connection) {
        logger.error('Maintenance worker: Redis connection unavailable. Exiting.');
        process.exit(1);
    }

    const worker = new Worker(MAINTENANCE_QUEUE, processMaintenanceJob, {
        connection,
        concurrency: 1,
        defaultJobOptions: {
            attempts: 3,
            backoff: { type: 'exponential', delay: 1000 }
        }
    });

    // Setup repeatable jobs
    const maintenanceQueue = new Queue(MAINTENANCE_QUEUE, { connection });
    
    // 1. Subscription Expiry Check (Every day at 3 AM)
    await maintenanceQueue.add(
        'SUBSCRIPTION_EXPIRY_CHECK',
        { type: 'SUBSCRIPTION_EXPIRY_CHECK' },
        {
            repeat: { pattern: '0 3 * * *' }, // 3:00 AM daily
            jobId: 'subscription_expiry_job'
        }
    );

    // 2. FSSAI Expiry Check (Every day at 4 AM)
    await maintenanceQueue.add(
        'FSSAI_EXPIRY_CHECK',
        { type: 'FSSAI_EXPIRY_CHECK' },
        {
            repeat: { pattern: '0 4 * * *' }, // 4:00 AM daily
            jobId: 'fssai_expiry_job'
        }
    );

    // 3. Stale sweep (every 10 minutes): unpaid QC orders, abandoned taxi rides.
    await maintenanceQueue.add(
        'STALE_SWEEP',
        { type: 'STALE_SWEEP' },
        {
            repeat: { pattern: '*/10 * * * *' },
            jobId: 'stale_sweep_job'
        }
    );

    // 4. Restaurant payout cycle: just after midnight India time (18:45 UTC)
    //    close the cycle that ended and file its automatic withdrawals
    //    (modules/food/restaurant/services/payoutCycle.service.js). Daily and
    //    idempotent, so a missed run is caught up the next day.
    await maintenanceQueue.add(
        'RESTAURANT_PAYOUT_CYCLE',
        { type: 'RESTAURANT_PAYOUT_CYCLE' },
        {
            repeat: { pattern: '45 18 * * *' },
            jobId: 'restaurant_payout_cycle_job'
        }
    );

    // 5. Restaurant auto-reopen (every 5 minutes): outlets the owner took
    //    offline during opening hours with "reopen at opening time" are brought
    //    back online once the clock re-enters their window. Idempotent — it only
    //    ever flips an outlet that still carries the opt-in flag.
    await maintenanceQueue.add(
        'RESTAURANT_AUTO_REOPEN',
        { type: 'RESTAURANT_AUTO_REOPEN' },
        {
            repeat: { pattern: '*/5 * * * *' },
            jobId: 'restaurant_auto_reopen_job'
        }
    );

    // Razorpay fees (every 30 minutes): look up what Razorpay charged on newly
    // delivered online orders, for the sales register. Reads only.
    await maintenanceQueue.add(
        'GATEWAY_FEE_SYNC',
        { type: 'GATEWAY_FEE_SYNC' },
        {
            repeat: { pattern: '*/30 * * * *' },
            jobId: 'gateway_fee_sync_job'
        }
    );

    // 6. Manual-assign expiry moved to the API process (server.js), which has the
    //    socket server its hand-back needs. Drop the repeatable this worker used to
    //    register, so Redis stops scheduling it.
    await maintenanceQueue
        .removeRepeatable('MANUAL_ASSIGN_EXPIRY', { every: 30 * 1000, jobId: 'manual_assign_expiry_job' })
        .catch(() => {});

    // The 30s expiry tick would fill the log with a line a minute; it logs its own result.
    worker.on('completed', (job) => {
        if (job?.data?.type !== 'MANUAL_ASSIGN_EXPIRY') logger.info(`Maintenance job ${job.id} completed`);
    });
    worker.on('failed', (job, err) => logger.error(`Maintenance job ${job?.id} failed: ${err.message}`));
    worker.on('error', (err) => logger.error(`Maintenance worker error: ${err.message}`));

    logger.info('Maintenance worker started with repeatable jobs (Subscription, FSSAI, stale sweep)');
    return worker;
};

const worker = await startMaintenanceWorker();

// Standalone entrypoint only. When index.js runs every worker in one process it
// sets WORKER_BUNDLE and owns shutdown for all of them -- six handlers each
// calling process.exit(0) would let the first one to finish kill the others
// mid-job.
if (worker && !process.env.WORKER_BUNDLE) {
    const shutdown = async () => {
        await worker.close();
        process.exit(0);
    };
    process.on('SIGTERM', shutdown);
    process.on('SIGINT', shutdown);
}
