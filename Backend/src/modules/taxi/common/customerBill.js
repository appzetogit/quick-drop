/**
 * The bill of one ride or parcel as the customer sees it, line by line. The
 * lines always add up to `total`, which is what the ride charges.
 *
 * The trip fare is what is left once every recorded charge is taken out, so a
 * raised or accepted bid (which replaces the agreed fare) still adds up. Rides
 * booked before the taxes and platform fee were recorded, and rides that charge
 * less than those (one covered by a pass), have no split to show: their trip
 * fare then includes them and `taxesIncluded` is true.
 */
const money = (n) => Math.round((Number(n) || 0) * 100) / 100;

export function buildCustomerBill(ride) {
    const snap = ride?.pricingSnapshot || {};
    const total = money(ride?.fare);
    const charges = snap.platform_charges_amount;

    const waiting = money(ride?.waitingChargeAmount);
    const additional = money(ride?.additionalCharge);
    const insurance = money(ride?.insurance_fee);
    const previousCancellation = money(ride?.recovered_cancellation_due);
    const promo = money(snap.promo_discount_applied);
    const beforeExtras = money(total - waiting - additional - insurance - previousCancellation + promo);

    const surge = money(snap.ride_surge_amount);
    const tripFare = money(beforeExtras - surge - Number(charges || 0));
    const split = charges !== null && charges !== undefined && tripFare >= 0;

    const serviceTax = split ? money(snap.service_tax_amount) : 0;
    const platformFee = split ? money(snap.platform_fee_amount) : 0;
    const platformFeeGst = split ? money(snap.platform_fee_gst_amount) : 0;

    return {
        taxesIncluded: !split,
        tripFare: split ? tripFare : beforeExtras,
        surge: split ? surge : 0,
        serviceTax,
        platformFee,
        platformFeeGst,
        rounding: split ? money(Number(charges) - serviceTax - platformFee - platformFeeGst) : 0,
        waiting,
        additional,
        insurance,
        previousCancellation,
        promo,
        total,
    };
}
