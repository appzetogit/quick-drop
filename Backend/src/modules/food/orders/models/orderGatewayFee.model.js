import mongoose from 'mongoose';

/**
 * What Razorpay charged on one order's online payments, as Razorpay reports it.
 *
 * Kept apart from the order and the ledger on purpose: it is learned after the
 * payment, for reporting, and nothing that moves money reads it.
 */
const orderGatewayFeeSchema = new mongoose.Schema(
    {
        orderId: { type: mongoose.Schema.Types.ObjectId, ref: 'FoodOrder', required: true, unique: true },
        paymentIds: { type: [String], default: [] },
        /** Rupees captured across those payments. */
        amount: { type: Number, required: true, min: 0 },
        /** Rupees charged by Razorpay, GST included. 0 is a real answer (free UPI). */
        fee: { type: Number, required: true, min: 0 },
        /** The GST inside `fee`. */
        gst: { type: Number, default: 0, min: 0 },
    },
    { collection: 'food_order_gateway_fees', timestamps: true },
);

export const OrderGatewayFee = mongoose.model('OrderGatewayFee', orderGatewayFeeSchema);
