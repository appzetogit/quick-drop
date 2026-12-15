import { FoodUser } from './user.model.js';
import { logger } from '../../utils/logger.js';

const text = (value) => String(value || '').trim();

const toLabel = (label) => {
    const v = text(label).toLowerCase();
    if (v === 'home') return 'Home';
    if (v === 'office' || v === 'work') return 'Office';
    return 'Other';
};

/** The saved-address entry for an order's delivery address, or null if it is incomplete. */
export const toSavedAddress = (address) => {
    const coordinates = (address?.location?.coordinates || []).map(Number);
    const [lng, lat] = coordinates;
    const hasPoint = coordinates.length === 2
        && Number.isFinite(lng) && Number.isFinite(lat)
        && Math.abs(lng) <= 180 && Math.abs(lat) <= 90
        && !(lng === 0 && lat === 0);
    const street = text(address?.street);
    const city = text(address?.city);
    const state = text(address?.state);
    if (!hasPoint || !street || !city || !state) return null;

    return {
        label: toLabel(address.label),
        street,
        additionalDetails: text(address.additionalDetails),
        city,
        state,
        zipCode: text(address.zipCode),
        phone: text(address.phone),
        location: { type: 'Point', coordinates },
        isDefault: true
    };
};

/**
 * Keep an order's address on the customer's account when they have none saved.
 *
 * Ordering never saved the address; only a separate "save address" request did,
 * so 42 of 90 customers with deliveries had an empty list (15 Dec).
 *
 * Only ever fills an EMPTY list: the filter makes that atomic, so an address the
 * customer saved is never replaced. An order for someone else is skipped. Never
 * throws: the order is already placed by the time this runs.
 *
 * Quick commerce passes its own model: its customers live in `qc_users`.
 */
export const rememberOrderAddress = async (userId, order, UserModel = FoodUser) => {
    try {
        if (!userId || order?.isForSomeoneElse) return false;
        const address = toSavedAddress(order?.deliveryAddress);
        if (!address) return false;
        const result = await UserModel.updateOne(
            { _id: userId, 'addresses.0': { $exists: false } },
            { $push: { addresses: address } }
        );
        return result.modifiedCount > 0;
    } catch (err) {
        logger.warn(`Order ${order?._id}: address not saved to the customer's account: ${err.message}`);
        return false;
    }
};
