import mongoose from 'mongoose';
import { env } from '../../../../config/env.js';
import { ApiError } from '../../../../utils/ApiError.js';
import { SetPrice } from '../../admin/models/SetPrice.js';
import { Driver } from '../models/Driver.js';
import { WalletTransaction } from '../models/WalletTransaction.js';
import { Ride } from '../../user/models/Ride.js';
import { getWalletSettings } from '../../services/appSettingsService.js';
import { getRiderFinance, resolveSharedCashLimit } from '../../../../core/finance/riderFinance.service.js';
import { mirrorToLedger, taxiWalletRowToEntry } from '../../../../core/finance/ledgerMirror.js';

const normalizeAmount = (value, fieldName = 'amount') => {
  const amount = Number(value);

  if (!Number.isFinite(amount)) {
    throw new ApiError(400, `${fieldName} must be a valid number`);
  }

  return Math.round(amount * 100) / 100;
};

const normalizePaymentMethod = (value) => (
  String(value || '').trim().toLowerCase() === 'cash' ? 'cash' : 'online'
);

const normalizeCommissionType = (value) => {
  const numericValue = Number(value);
  return numericValue === 1 ? 'percentage' : 'fixed';
};

const computeCommissionAmount = ({ fare, type, value }) => {
  const safeFare = normalizeAmount(fare, 'fare');
  const safeValue = Math.max(normalizeAmount(value || 0, 'commission'), 0);

  if (normalizeCommissionType(type) === 'percentage') {
    return Math.min(Math.round((safeFare * safeValue)) / 100, safeFare);
  }

  return Math.min(safeValue, safeFare);
};

/*
 * Drivers pay no commission (business decision, 29 Oct 2026). The platform
 * earns from the customer's platform fee, which is taken out of the fare
 * before the driver's share (see platformCharges in settleCompletedRideWallet),
 * so the driver is settled on the whole trip fare. The "Admin commission from
 * driver" on a price row is ignored. Set DRIVER_COMMISSION_ENABLED=true to
 * bring the per-row commission back.
 */
const NO_DRIVER_COMMISSION = { source: 'no_driver_commission', type: 1, value: 0 };

const resolveCommissionConfigForRide = async (ride, session) => {
  if (process.env.DRIVER_COMMISSION_ENABLED !== 'true') return NO_DRIVER_COMMISSION;
  if (ride?.pricingSnapshot?.admin_commission_from_driver !== undefined) {
    return {
      source: ride.pricingSnapshot?.setPriceId ? 'ride_snapshot' : 'ride_snapshot_fallback',
      type: Number(ride.pricingSnapshot?.admin_commission_type_from_driver ?? 1),
      value: Number(ride.pricingSnapshot?.admin_commission_from_driver ?? 0),
    };
  }

  if (ride?.vehicleTypeId) {
    const normalizedServiceType = String(ride?.serviceType || '').trim().toLowerCase();
    const savedTransportType = String(ride.transport_type || '').trim().toLowerCase();
    const normalizedTransportType =
      normalizedServiceType === 'parcel'
        ? (savedTransportType === 'delivery' || savedTransportType === 'both' ? savedTransportType : 'delivery')
        : (savedTransportType || 'taxi');
    const filters = [
      {
        vehicle_type: ride.vehicleTypeId,
        active: 1,
        status: 'active',
        ...(ride.service_location_id ? { service_location_id: ride.service_location_id } : {}),
        transport_type: normalizedTransportType,
      },
      {
        vehicle_type: ride.vehicleTypeId,
        active: 1,
        status: 'active',
        ...(ride.service_location_id ? { service_location_id: ride.service_location_id } : {}),
        transport_type: 'both',
      },
      {
        vehicle_type: ride.vehicleTypeId,
        active: 1,
        status: 'active',
        transport_type: normalizedTransportType,
      },
      {
        vehicle_type: ride.vehicleTypeId,
        active: 1,
        status: 'active',
        transport_type: 'both',
      },
    ];

    for (const filter of filters) {
      const setPrice = await SetPrice.findOne(filter).sort({ updatedAt: -1, createdAt: -1 }).session(session).lean();
      if (setPrice) {
        return {
          source: 'set_price_lookup',
          type: Number(setPrice.admin_commission_type_from_driver ?? 1),
          value: Number(setPrice.admin_commission_from_driver ?? 0),
          setPriceId: setPrice._id,
        };
      }
    }
  }

  return {
    source: 'env_fallback',
    type: 1,
    value: Number(env.driverWallet.commissionPercent || 0),
  };
};

const toNonNegativeNumber = (value, fallback = 0) => {
  const numericValue = Number(value);
  return Number.isFinite(numericValue) && numericValue >= 0 ? numericValue : fallback;
};

const isEnabledSetting = (value, fallback = true) => {
  if (value === undefined || value === null || value === '') {
    return fallback;
  }

  return ['1', 'true', 'yes', 'on'].includes(String(value).trim().toLowerCase());
};

const resolveWalletRules = async () => {
  const walletSettings = await getWalletSettings();
  const configuredMinimumBalance = Number(walletSettings.driver_wallet_minimum_amount_to_get_an_order);
  const minimumBalanceForOrders = Number.isFinite(configuredMinimumBalance)
    ? Math.round(configuredMinimumBalance * 100) / 100
    : -toNonNegativeNumber(env.driverWallet.defaultCashLimit, 500);

  return {
    minimumBalanceForOrders,
    cashLimit: Math.abs(Math.min(minimumBalanceForOrders, 0)),
    minimumTopUpAmount: toNonNegativeNumber(walletSettings.minimum_amount_added_to_wallet, 0),
    minimumTransferAmount: toNonNegativeNumber(walletSettings.minimum_wallet_amount_for_transfer, 0),
    isWalletEnabled: isEnabledSetting(walletSettings.show_wallet_feature_for_driver, true),
    isTransferEnabled: isEnabledSetting(walletSettings.enable_wallet_transfer_driver, true),
  };
};

const getWalletSnapshot = async (driver) => {
  const rules = await resolveWalletRules();
  const balance = Number(driver?.wallet?.balance || 0);

  return {
    balance,
    cashLimit: rules.cashLimit,
    minimumBalanceForOrders: rules.minimumBalanceForOrders,
    availableForOrders: Math.round((balance - rules.minimumBalanceForOrders) * 100) / 100,
    isBlocked: Boolean(driver?.wallet?.isBlocked),
    rules,
  };
};

/*
 * The driver app's wallet, now answered by the unified rider finance service.
 *
 * `balance` is no longer this vertical's own figure: it is ONE balance covering
 * rides, deliveries and groceries, because the person driving the taxi is the
 * person delivering the food and they were being shown two unrelated numbers.
 *
 * Every key the app already read keeps its name and meaning. What changed is
 * where the numbers come from, plus three additions -- cashInHand,
 * availableCashLimit and blockReason -- that the taxi side never had a way to
 * express. `taxiSignedBalance` is kept alongside so this vertical's own ledger
 * position is still inspectable when the unified figure is queried.
 *
 * The driver document is passed through rather than re-read: this is called from
 * inside applyDriverWalletAdjustment's transaction, where a fresh read would miss
 * the uncommitted balance and show the rider their pre-top-up figure.
 */
export const serializeDriverWallet = async (driver) => {
  const finance = await getRiderFinance(driver?._id, { driverWallet: driver?.wallet || null });

  return {
    balance: finance.walletBalance,
    cashInHand: finance.cashInHand,
    cashLimit: finance.cashLimit,
    availableCashLimit: finance.availableCashLimit,
    cashHold: finance.cashHold,
    minimumBalanceForOrders: finance.rules.minimumBalanceForOrders,
    availableForOrders: finance.availableForOrders,
    isWalletEnabled: finance.rules.isWalletEnabled,
    isTransferEnabled: finance.rules.isTransferEnabled,
    minimumTopUpAmount: finance.rules.minimumTopUpAmount,
    minimumTransferAmount: finance.rules.minimumTransferAmount,
    isBlocked: finance.isBlocked,
    blockReason: finance.blockReason,
    taxiSignedBalance: finance.breakdown.taxi.signedBalance,
    breakdown: finance.breakdown,
  };
};

export const ensureDriverWalletCanAcceptRide = async (driverOrId, { session } = {}) => {
  const driver =
    typeof driverOrId === 'object' && driverOrId?._id
      ? driverOrId
      : await Driver.findById(driverOrId).session(session);

  if (!driver) {
    throw new ApiError(404, 'Driver not found');
  }

  /*
   * Cash collected on deliveries now blocks rides.
   *
   * This is the behaviour the shared cash limit exists for: a rider over the
   * ceiling was previously refused food orders and free to keep taking rides
   * against the very same uncollected cash. getRiderFinance applies both gates --
   * this vertical's minimum-balance rule, unchanged, and the shared ceiling over
   * combined cash in hand.
   *
   * The session-loaded wallet is passed through so the check sees the same
   * balance as the surrounding transaction.
   */
  const finance = await getRiderFinance(driver._id, { driverWallet: driver?.wallet || null });

  if (finance.isBlocked) {
    await Driver.findByIdAndUpdate(driver._id, {
      'wallet.cashLimit': finance.cashLimit,
      'wallet.isBlocked': true,
      'wallet.rideMinimumWaived': Boolean(finance.rideMinimumWaived),
    });

    const messages = {
      wallet_disabled: 'Driver wallet is disabled by admin.',
      below_ride_minimum: 'Driver wallet minimum balance is not met. Please top up to accept rides.',
      cash_limit_reached: `Cash in hand of Rs ${finance.cashInHand} has reached the limit of Rs ${finance.cashLimit}. Please deposit collected cash to continue.`,
      blocked_by_admin: 'Driver wallet is blocked by admin.',
    };
    throw new ApiError(403, messages[finance.blockReason] || 'Driver wallet cannot accept rides right now.');
  }

  if (
    Number(driver?.wallet?.cashLimit) !== finance.cashLimit
    || driver?.wallet?.isBlocked
    || Boolean(driver?.wallet?.rideMinimumWaived) !== Boolean(finance.rideMinimumWaived)
  ) {
    await Driver.findByIdAndUpdate(driver._id, {
      'wallet.cashLimit': finance.cashLimit,
      'wallet.isBlocked': false,
      'wallet.rideMinimumWaived': Boolean(finance.rideMinimumWaived),
    });
  }

  return finance;
};

/**
 * Re-derives one driver's ride-offer flags from the full finance view.
 *
 * wallet.isBlocked is otherwise recomputed from the taxi balance alone, which
 * cannot see a security deposit paid on the delivery side. Call this after
 * anything that changes the deposit or the delivery wallet. Never throws.
 */
export const syncDriverRideBlock = async (driverId) => {
  try {
    const finance = await getRiderFinance(driverId);
    await Driver.updateOne(
      { _id: driverId },
      {
        $set: {
          'wallet.isBlocked': Boolean(finance.isBlocked),
          'wallet.rideMinimumWaived': Boolean(finance.rideMinimumWaived),
          'wallet.cashLimit': finance.cashLimit,
        },
      },
    );
    return finance;
  } catch (error) {
    console.error(`syncDriverRideBlock(${driverId}) failed: ${error.message}`);
    return null;
  }
};

/** Below the minimum and not waived: the cached half of riderFinance's rule. */
const belowRideMinimumExpr = (minimumBalanceForOrders) => ({
  $and: [
    { $lt: [{ $ifNull: ['$wallet.balance', 0] }, minimumBalanceForOrders] },
    { $ne: ['$wallet.rideMinimumWaived', true] },
  ],
});

/**
 * Re-derives wallet.isBlocked for every driver after the minimum changes.
 *
 * Ride offers filter on this flag and it is otherwise only written when that
 * driver's own wallet moves, so a new minimum would leave everyone on the old
 * answer: still skipped under a lower minimum, still offered under a higher one.
 */
export const refreshDriverWalletBlockFlags = async () => {
  const { isWalletEnabled, minimumBalanceForOrders } = await resolveWalletRules();
  // Delivery riders first: whether their deposit waives the minimum needs the
  // full finance view, which the bulk update below cannot compute.
  const deliveryRiders = await Driver.find({
    deletedAt: null,
    serviceCapabilities: { $in: ['delivery', 'quickCommerce'] },
  }).select('_id').lean();
  for (const { _id } of deliveryRiders) {
    await syncDriverRideBlock(_id);
  }
  const result = await Driver.updateMany(
    { _id: { $nin: deliveryRiders.map((d) => d._id) } },
    [
      {
        $set: {
          'wallet.isBlocked': isWalletEnabled ? belowRideMinimumExpr(minimumBalanceForOrders) : true,
        },
      },
    ],
  );
  return result.modifiedCount + deliveryRiders.length;
};

export const applyDriverWalletAdjustment = async ({
  driverId,
  amount,
  type,
  rideId = null,
  description = '',
  metadata = {},
  session = null,
}) => {
  const normalizedAmount = normalizeAmount(amount);

  if (!normalizedAmount) {
    throw new ApiError(400, 'Wallet adjustment amount cannot be zero');
  }

  const driver = await Driver.findById(driverId).session(session);

  if (!driver) {
    throw new ApiError(404, 'Driver not found');
  }

  const before = await getWalletSnapshot(driver);

  /*
   * wallet.cashLimit stores the SHARED ceiling, not this vertical's derived one.
   *
   * ensureDriverWalletCanAcceptRide writes the shared figure, and if this path
   * kept writing the taxi-local |min(minimumBalanceForOrders, 0)| the two writers
   * would overwrite each other on every ride and every top-up, leaving the field
   * meaning whichever ran last.
   *
   * Only the limit is fetched, not the whole finance view: this runs on every ride
   * settlement and every top-up, and the delivery aggregates behind a full
   * getRiderFinance call would be paid for on that hot path to read one number.
   */
  const { cashLimit: sharedCashLimit } = await resolveSharedCashLimit({ partnerId: driverId });

  // ponytail: compute balance AND isBlocked in one atomic aggregation-pipeline update so the
  // block flag is derived from the real post-balance. Deriving it from the pre-read snapshot
  // (then $set) lost the update under concurrent adjustments.
  //
  // Only the minimum-balance rule is applied here. The shared cash ceiling needs
  // the delivery aggregates, which an aggregation-pipeline update cannot reach --
  // so wallet.isBlocked stays this vertical's fast cache, while the authoritative
  // answer is recomputed on every read by serializeDriverWallet and enforced by
  // ensureDriverWalletCanAcceptRide before any ride is accepted.
  const walletEnabled = before.rules.isWalletEnabled;
  const minBal = before.minimumBalanceForOrders;
  const updatedDriver = await Driver.findByIdAndUpdate(
    driverId,
    [
      {
        $set: {
          'wallet.balance': {
            $round: [{ $add: [{ $ifNull: ['$wallet.balance', 0] }, normalizedAmount] }, 2],
          },
          'wallet.cashLimit': sharedCashLimit,
        },
      },
      {
        $set: {
          // Below the minimum, not at it: same rule as riderFinance.resolveBlockState.
          // A food + taxi rider whose deposit is paid (wallet.rideMinimumWaived) is not held to it.
          'wallet.isBlocked': walletEnabled ? belowRideMinimumExpr(minBal) : true,
        },
      },
    ],
    { returnDocument: 'after', session },
  );

  const balanceAfter = Math.round((updatedDriver.wallet.balance) * 100) / 100;
  const balanceBefore = Math.round((balanceAfter - normalizedAmount) * 100) / 100;
  const isBlockedAfter = Boolean(updatedDriver.wallet.isBlocked);

  const [transaction] = await WalletTransaction.create(
    [
      {
        driverId,
        rideId,
        type,
        amount: normalizedAmount,
        balanceBefore,
        balanceAfter,
        cashLimit: sharedCashLimit,
        isBlockedAfter,
        description,
        metadata,
      },
    ],
    { session },
  );

  // Dual-write to the master ledger (off unless LEDGER_DUAL_WRITE_ENABLED). Not
  // awaited, cannot throw, and inside a transaction it waits for the commit --
  // see core/finance/ledgerMirror.js.
  mirrorToLedger(taxiWalletRowToEntry(transaction), { session });

  return {
    driver: updatedDriver,
    wallet: await serializeDriverWallet(updatedDriver),
    transaction,
  };
};

export const topUpDriverWallet = async ({ driverId, amount, metadata = {} }) => {
  const session = await mongoose.startSession();

  try {
    session.startTransaction();

    const walletSettings = await getWalletSettings();
    if (!isEnabledSetting(walletSettings.show_wallet_feature_for_driver, true)) {
      throw new ApiError(403, 'Driver wallet is disabled by admin');
    }

    const minimumTopUpAmount = toNonNegativeNumber(walletSettings.minimum_amount_added_to_wallet, 0);
    const normalizedTopUpAmount = Math.abs(normalizeAmount(amount));

    if (minimumTopUpAmount > 0 && normalizedTopUpAmount < minimumTopUpAmount) {
      throw new ApiError(400, `amount must be at least ${minimumTopUpAmount}`);
    }

    const result = await applyDriverWalletAdjustment({
      driverId,
      amount: normalizedTopUpAmount,
      type: 'top_up',
      description: 'Driver wallet top-up',
      metadata: {
        ...metadata,
        minimumTopUpAmount,
      },
      session,
    });

    await session.commitTransaction();
    return result;
  } catch (error) {
    await session.abortTransaction();
    throw error;
  } finally {
    session.endSession();
  }
};

/*
 * The promo discount on this ride, which the platform funds. pricingSnapshot
 * carries it for rides booked since it existed (0 when an accepted bid
 * replaced the promo price); older rides fall back to the promo record.
 */
const resolvePlatformFundedPromoDiscount = (ride) => {
  const snapshotted = ride?.pricingSnapshot?.promo_discount_applied;
  if (snapshotted !== null && snapshotted !== undefined && Number.isFinite(Number(snapshotted))) {
    return Math.max(0, normalizeAmount(snapshotted, 'promoDiscount'));
  }

  return ride?.acceptedBidId ? 0 : Math.max(0, normalizeAmount(ride?.promo?.discount_amount || 0, 'promoDiscount'));
};

const PAID_COLLECTION_STATUSES = new Set(['paid', 'captured', 'completed']);

/*
 * Whether an online ride's fare is already in the platform's hands by a route
 * only the server writes: a subscription that covered it at booking, or a
 * driver-raised Razorpay QR / payment link that refreshDriverPaymentCollection
 * confirmed with Razorpay and that covers the fare. The driver's app can no
 * longer write an online ride's collection (rideService.updateRideLifecycle).
 */
export const isOnlineCollectionConfirmed = (ride) => {
  const collection = ride?.driverPaymentCollection || {};
  const status = String(collection.status || '').trim().toLowerCase();
  if (!PAID_COLLECTION_STATUSES.has(status)) {
    return false;
  }

  const provider = String(collection.provider || '').trim().toLowerCase();
  if (provider === 'subscription') {
    return Boolean(ride?.subscriptionUsage?.covered);
  }

  return provider === 'razorpay'
    && Boolean(String(collection.providerId || '').trim())
    && Number(collection.amount || 0) + 0.001 >= Number(ride?.fare || 0);
};

export const settleCompletedRideWallet = async ({ rideId }) => {
  const session = await mongoose.startSession();

  try {
    session.startTransaction();

    const ride = await Ride.findOneAndUpdate(
      { _id: rideId, walletSettledAt: null, driverId: { $ne: null } },
      { $set: { walletSettledAt: new Date() } },
      { returnDocument: 'after', session },
    );

    if (!ride) {
      await session.commitTransaction();
      return null;
    }

    /*
     * `fare` is everything the rider is charged: the agreed fare (after any
     * promo), waiting, an admin's extra, and a cancellation fee they owed from
     * an earlier ride (rideService.updateRideLifecycle adds it at completion).
     */
    const fare = normalizeAmount(ride.fare || 0, 'fare');

    /*
     * The recovered cancellation fee is the platform's, whichever way the
     * price row sends cancellation fees. If it goes to the admin, it is the
     * admin's. If it goes to the driver, the driver of the CANCELLED ride was
     * already paid it from the platform at cancellation
     * (dispatchService.settleUserCancellationFee), and this recovery pays the
     * platform back. The driver of this ride earns nothing on it -- and loses
     * nothing to it: he is settled on the fare net of the fee.
     */
    const recoveredDue = Math.min(fare, Math.max(0, normalizeAmount(ride.recovered_cancellation_due || 0, 'recoveredDue')));

    /*
     * A promo is funded by the platform. The promo record has no field saying
     * otherwise (admin/promotions/models/PromoCode.js), so every promo is. The
     * driver is settled on the pre-promo fare -- commission included -- and
     * the platform absorbs the discount. It used to be taken off both the
     * commissionable fare and the driver's earnings, so the driver funded it.
     */
    const promoDiscountAmount = resolvePlatformFundedPromoDiscount(ride);
    /*
     * Ride insurance is the platform's (owed to the insurer), like the
     * recovered fee: in the fare the rider pays, out of what the driver is
     * settled on. On a cash ride he hands it over with the commission.
     */
    const insuranceFee = Math.min(
      Math.max(0, fare - recoveredDue),
      Math.max(0, normalizeAmount(ride.insurance_fee || 0, 'insuranceFee')),
    );
    /*
     * Tax, the customer platform fee and GST on it are in the fare the rider
     * pays but are the platform's (the tax and GST owed on to the government).
     * They used to stay in the driver's share: on a Palampur bike ride of 37,
     * with 0% commission from the driver, the driver was credited all 37,
     * platform fee and tax included, instead of the 30 trip fare. Fixed at
     * booking; null on older rides, which keep the old settlement.
     */
    const platformCharges = Math.min(
      Math.max(0, fare - recoveredDue - insuranceFee),
      Math.max(0, normalizeAmount(ride?.pricingSnapshot?.platform_charges_amount || 0, 'platformCharges')),
    );
    const grossFare = Math.max(0, normalizeAmount(fare - recoveredDue - insuranceFee - platformCharges + promoDiscountAmount, 'grossFare'));

    const surgeAmount = Math.max(0, normalizeAmount(ride?.pricingSnapshot?.ride_surge_amount || 0, 'surgeAmount'));
    const commissionableFare = Math.max(0, normalizeAmount(grossFare - surgeAmount, 'commissionableFare'));
    const commissionConfig = await resolveCommissionConfigForRide(ride, session);
    const commissionAmount = computeCommissionAmount({
      fare: commissionableFare,
      type: commissionConfig.type,
      value: commissionConfig.value,
    });
    // A ride booked as cash that the rider paid by the driver's UPI QR (already
    // confirmed with Razorpay) is an online ride: the money is with the platform.
    const paymentMethod = isOnlineCollectionConfirmed(ride) ? 'online' : normalizePaymentMethod(ride.paymentMethod);
    const cancellationFeeGoesTo = ride?.pricingSnapshot?.cancellation_fee_goes_to === 'driver' ? 'driver' : 'admin';
    /*
     * The platform incentive, from Master > Delivery Earnings.
     *
     * Taxi drivers sat outside that engine: an admin who set an incentive for
     * "All modules" paid food and quick-commerce riders and silently paid taxi
     * drivers nothing. The fare TABLE is still taxi's own -- a ride is priced by
     * base fare, per km and per minute, which no delivery distance band can
     * express -- but the incentive is the same shape everywhere, so it is the
     * part that unifies.
     *
     * Paid on the fare the driver actually earns from, and it needs no separate
     * settlement: adding it here carries it through BOTH paths below. On cash,
     * `driverEarnings - fare` turns into a smaller debit, or a credit when the
     * incentive exceeds the commission. On online, it is part of what is
     * credited. Zero unless an admin has set a rule, so nothing changes until
     * they do.
     */
    let incentiveAmount = 0;
    try {
        const { resolveIncentive } = await import('../../../../core/finance/deliveryEarnings.service.js');
        const { taxiZoneIdOfRide } = await import('../../../../core/zones/taxiZone.js');
        // The pickup's zone: a zone's own incentive beats taxi's and the global one.
        const rule = await resolveIncentive({ vertical: 'taxi', zoneId: await taxiZoneIdOfRide(ride), legacy: null });
        if (rule.isEnabled && rule.incentivePercent > 0 && grossFare >= rule.minOrderAmount) {
            incentiveAmount = normalizeAmount(
                Math.round(grossFare * (rule.incentivePercent / 100)),
                'incentiveAmount',
            );
        }
    } catch (err) {
        // A settings read must never stop a completed ride being settled. No
        // incentive is the safe direction: the driver is paid his fare either
        // way, and an unpaid incentive is recoverable where a stuck ride is not.
        console.warn(`[taxi wallet] incentive unavailable, settling without it: ${err.message}`);
    }

    // Whole rupees, like the fare, so waiting time, a promo or a ride booked
    // before the charges were whole cannot put paise in a driver's earnings.
    const driverEarnings = Math.max(
        Math.round(normalizeAmount(grossFare - commissionAmount + incentiveAmount, 'driverEarnings')),
        0,
    );

    /*
     * Cash: the driver is holding the whole fare. His wallet moves by what he
     * earned less what he holds -- a debit of commission + recovered fee, less
     * any promo the platform owes him (a credit, when the promo is bigger).
     *
     * Online: the money is with the platform, and only once the rider has
     * actually paid. The earnings used to be credited here, at completion, so
     * a rider who never paid was paid for by the platform. They are credited
     * now when the payment is confirmed (creditOnlineRideEarnings), or here if
     * it already was: a subscription ride, or a driver QR the server has
     * confirmed with Razorpay.
     */
    const earningsSettledNow = paymentMethod === 'cash' || isOnlineCollectionConfirmed(ride);
    const amount = paymentMethod === 'cash'
      ? normalizeAmount(driverEarnings - fare, 'cashSettlement')
      : (earningsSettledNow ? driverEarnings : 0);
    const type = amount < 0 ? 'commission_deduction' : 'ride_earning';

    ride.paymentMethod = paymentMethod;
    ride.commissionAmount = commissionAmount;
    ride.driverEarnings = driverEarnings;
    // Recorded so a payout can be explained: what the ride earned and what the
    // platform added on top of it.
    ride.driverIncentiveAmount = incentiveAmount;
    // What the platform kept of the fare besides commission, for the payout explanation.
    ride.platformChargesAmount = platformCharges;
    if (earningsSettledNow) {
      ride.driverEarningsCreditedAt = new Date();
    }
    ride.pricingSnapshot = {
      ...(ride.pricingSnapshot?.toObject ? ride.pricingSnapshot.toObject() : ride.pricingSnapshot || {}),
      setPriceId: ride.pricingSnapshot?.setPriceId || commissionConfig.setPriceId || null,
      admin_commission_type_from_driver: Number(commissionConfig.type ?? ride.pricingSnapshot?.admin_commission_type_from_driver ?? 1),
      admin_commission_from_driver: Number(commissionConfig.value ?? ride.pricingSnapshot?.admin_commission_from_driver ?? 0),
      cancellation_fee_goes_to: cancellationFeeGoesTo,
      resolvedAt: ride.pricingSnapshot?.resolvedAt || new Date(),
    };
    await ride.save({ session });

    if (!amount) {
      await session.commitTransaction();
      return null;
    }

    const result = await applyDriverWalletAdjustment({
      driverId: ride.driverId,
      rideId: ride._id,
      amount,
      type,
      description: paymentMethod === 'cash'
        ? (amount > 0
          ? 'Promo discount reimbursed for cash ride'
          : (recoveredDue > 0 ? 'Commission & previous user cancellation due deducted' : 'Commission deducted for cash ride'))
        : 'Driver earning credited for online ride',
      metadata: {
        fare,
        grossFare,
        incentiveAmount,
        promoDiscountAmount,
        promoFundedBy: 'platform',
        cashCollected: paymentMethod === 'cash' ? fare : 0,
        surgeAmount,
        commissionableFare,
        commissionAmount,
        driverEarnings,
        paymentMethod,
        commissionSource: commissionConfig.source,
        commissionType: normalizeCommissionType(commissionConfig.type),
        commissionValue: Number(commissionConfig.value || 0),
        recoveredCancellationDue: recoveredDue,
        insuranceFee,
        cancellationFeeGoesTo,
      },
      session,
    });

    await session.commitTransaction();
    return {
      ...result,
      ride,
    };
  } catch (error) {
    await session.abortTransaction();
    throw error;
  } finally {
    session.endSession();
  }
};

/*
 * Pays an online ride's earnings into the driver's wallet, once the rider's
 * payment is confirmed. Called by every path that confirms one: the rider
 * app's Razorpay and wallet payments (rideController.finalizeRideCompletion)
 * and the driver's QR (driverController.refreshDriverPaymentCollection).
 *
 * Exactly once: the atomic claim on driverEarningsCreditedAt means a second
 * confirmation -- a retry, or the QR and the app both reporting -- finds
 * nothing to claim. A cash ride is claimed at settlement, so it never matches.
 * An online ride settled before this change was credited at completion; its
 * settlement transaction is found and it is not paid again.
 *
 * `requireConfirmedCollection` is for the QR path, where the payment is only
 * proven by the ride's own verified collection record.
 */
/**
 * A cash ride the rider then paid by the driver's UPI QR, after completion had
 * already settled it as cash. Cash settlement moved the driver's wallet by
 * (earnings - fare), as though he kept the fare; the platform has it instead,
 * so he is owed the fare. Credited once, and the ride is re-marked online so
 * cash-in-hand totals stop counting it.
 */
export const reclassifyCashRidePaidByQr = async ({ rideId, source = 'driver_payment_qr' }) => {
  const session = await mongoose.startSession();
  try {
    session.startTransaction();
    const current = await Ride.findById(rideId).session(session);
    if (!current || !isOnlineCollectionConfirmed(current)) {
      await session.abortTransaction();
      return null;
    }
    const ride = await Ride.findOneAndUpdate(
      {
        _id: rideId,
        driverId: { $ne: null },
        walletSettledAt: { $ne: null },
        paymentMethod: 'cash',
        'driverPaymentCollection.reclassifiedAt': null,
      },
      { $set: { paymentMethod: 'online', 'driverPaymentCollection.reclassifiedAt': new Date() } },
      { returnDocument: 'after', session },
    );
    const fare = normalizeAmount(ride?.fare || 0, 'fare');
    if (!ride || !fare) {
      await session.commitTransaction();
      return null;
    }
    const result = await applyDriverWalletAdjustment({
      driverId: ride.driverId,
      rideId: ride._id,
      amount: fare,
      type: 'ride_earning',
      description: 'Rider paid by UPI QR: fare moved from cash to online',
      metadata: {
        source,
        fare,
        driverEarnings: Number(ride.driverEarnings || 0),
        paymentMethod: 'online',
        reclassifiedFrom: 'cash',
        providerId: ride.driverPaymentCollection?.providerId || '',
      },
      session,
    });
    await session.commitTransaction();
    return result;
  } catch (error) {
    await session.abortTransaction().catch(() => {});
    throw error;
  } finally {
    session.endSession();
  }
};

export const creditOnlineRideEarnings = async ({ rideId, session = null, requireConfirmedCollection = false, source = '' }) => {
  if (!session) {
    const ownSession = await mongoose.startSession();
    try {
      ownSession.startTransaction();
      const result = await creditOnlineRideEarnings({ rideId, session: ownSession, requireConfirmedCollection, source });
      await ownSession.commitTransaction();
      return result;
    } catch (error) {
      await ownSession.abortTransaction();
      throw error;
    } finally {
      ownSession.endSession();
    }
  }

  if (requireConfirmedCollection) {
    const current = await Ride.findById(rideId).session(session);
    if (!current || !isOnlineCollectionConfirmed(current)) {
      return null;
    }
  }

  const ride = await Ride.findOneAndUpdate(
    {
      _id: rideId,
      driverId: { $ne: null },
      walletSettledAt: { $ne: null },
      driverEarningsCreditedAt: null,
    },
    { $set: { driverEarningsCreditedAt: new Date() } },
    { returnDocument: 'after', session },
  );

  if (!ride) {
    return null;
  }

  const earlierSettlement = await WalletTransaction.findOne({
    rideId: ride._id,
    type: { $in: ['ride_earning', 'commission_deduction'] },
  }).select('_id').session(session).lean();

  if (earlierSettlement) {
    return null;
  }

  const amount = Math.max(0, normalizeAmount(ride.driverEarnings || 0, 'driverEarnings'));
  if (!amount) {
    return null;
  }

  return applyDriverWalletAdjustment({
    driverId: ride.driverId,
    rideId: ride._id,
    amount,
    type: 'ride_earning',
    description: 'Driver earning credited for online ride',
    metadata: {
      source: source || 'online_ride_payment',
      fare: Number(ride.fare || 0),
      commissionAmount: Number(ride.commissionAmount || 0),
      driverEarnings: amount,
      paymentMethod: 'online',
    },
    session,
  });
};
