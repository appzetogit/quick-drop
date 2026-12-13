import { Server } from 'socket.io';
import { config, isOriginAllowed } from './env.js';
import { logger } from '../utils/logger.js';
import { verifyAccessToken } from '../core/auth/token.util.js';
import { getFirebaseDB } from './firebase.js';

let io = null;

function logDeliverySocket(message, extra = {}) {
    const suffix = Object.keys(extra).length ? ` ${JSON.stringify(extra)}` : '';
    logger.info(`[DeliverySocket] ${message}${suffix}`);
}

function getTokenFromHandshake(socket) {
    const authToken = socket?.handshake?.auth?.token;
    if (typeof authToken === 'string' && authToken.trim()) return authToken.trim();
    const header = socket?.handshake?.headers?.authorization || socket?.handshake?.headers?.Authorization;
    if (typeof header === 'string' && header.startsWith('Bearer ')) return header.substring(7).trim();
    const queryToken = socket?.handshake?.query?.token;
    if (typeof queryToken === 'string' && queryToken.trim()) return queryToken.trim();
    return null;
}

function maskToken(token) {
    if (!token || typeof token !== 'string') return null;
    const trimmed = token.trim();
    if (!trimmed) return null;
    return `${trimmed.slice(0, 12)}...${trimmed.slice(-6)}`;
}

/**
 * Load the three parties to an order: customer, restaurant, assigned rider.
 *
 * Both tracking handlers need it, because role is NOT authorization here — this room
 * carries the rider's live GPS. Without an ownership check any authenticated user
 * could subscribe to any order, and any delivery partner could push spoofed
 * coordinates into an order they were never assigned.
 *
 * Returns null when the order does not exist or the id is unusable; callers treat
 * null as "deny".
 */
async function loadOrderParties(orderId) {
    try {
        const [{ FoodOrder }, { buildOrderIdentityFilter }] = await Promise.all([
            import('../modules/food/orders/models/order.model.js'),
            import('../modules/food/orders/services/order.helpers.js'),
        ]);
        const identity = buildOrderIdentityFilter(orderId);
        if (!identity) return null;
        const order = await FoodOrder.findOne(identity)
            .select('userId restaurantId dispatch.deliveryPartnerId')
            .lean();
        if (!order) return null;
        return {
            userId: String(order.userId || ''),
            restaurantId: String(order.restaurantId || ''),
            deliveryPartnerId: String(order.dispatch?.deliveryPartnerId || ''),
        };
    } catch (err) {
        logger.warn(`Order party lookup failed for ${orderId}: ${err?.message || err}`);
        return null;
    }
}

/**
 * Like {@link loadOrderParties}, but also returns the order document with the
 * fields {@link buildOrderEta} needs — status, delivery address, and the
 * restaurant's location — so the live-location handler can compute a fresh ETA
 * from the incoming GPS point in the same round trip. One findOne plus a lean
 * restaurant populate; it runs at most once per 2s per order (the broadcast
 * throttle), so the extra populate is cheap at current volume.
 */
async function loadOrderForTracking(orderId) {
    try {
        const [{ FoodOrder }, { buildOrderIdentityFilter }] = await Promise.all([
            import('../modules/food/orders/models/order.model.js'),
            import('../modules/food/orders/services/order.helpers.js'),
        ]);
        const identity = buildOrderIdentityFilter(orderId);
        if (!identity) return null;
        const order = await FoodOrder.findOne(identity)
            .select('userId restaurantId dispatch.deliveryPartnerId orderStatus deliveryAddress lastRiderLocation')
            .populate({ path: 'restaurantId', select: 'location address name' })
            .lean();
        if (!order) return null;
        const restaurant = order.restaurantId;
        return {
            userId: String(order.userId || ''),
            restaurantId: String(restaurant?._id || restaurant || ''),
            deliveryPartnerId: String(order.dispatch?.deliveryPartnerId || ''),
            order,
        };
    } catch (err) {
        logger.warn(`Order tracking lookup failed for ${orderId}: ${err?.message || err}`);
        return null;
    }
}

const roomNames = {
    restaurant: (id) => `restaurant:${String(id)}`,
    user: (id) => `user:${String(id)}`,
    delivery: (id) => `delivery:${String(id)}`,
    tracking: (orderId) => `tracking:${String(orderId)}`,
    // Support is a shared inbox: any signed-in admin should see a customer's
    // message, so admins share one room and it carries no id. This mirrors the
    // quick-commerce fork, whose chat service this module's chat is ported from.
    admin: () => 'admin:all'
};

/**
 * Initializes Socket.IO with the provided HTTP server.
 * When REDIS_ENABLED=true and REDIS_URL is set, attaches Redis adapter for horizontal scaling.
 * @param {import('http').Server} server
 * @returns {Promise<Server>}
 */
export const initSocket = async (server) => {
    io = new Server(server, {
        cors: {
            origin: (origin, callback) => {
                if (isOriginAllowed(origin)) {
                    callback(null, true);
                } else {
                    callback(null, false);
                }
            },
            methods: ['GET', 'POST'],
            credentials: true,
        }
    });

    // Socket auth middleware (Bearer token).
    io.use((socket, next) => {
        try {
            const token = getTokenFromHandshake(socket);
            if (!token) {
                logger.warn(`Socket auth failed: token missing for socket ${socket.id}`);
                logger.warn(`[DeliverySocket] Handshake auth missing`, {
                    socketId: socket.id,
                    origin: socket?.handshake?.headers?.origin || null,
                    host: socket?.handshake?.headers?.host || null,
                    userAgent: socket?.handshake?.headers?.['user-agent'] || null,
                    hasAuthToken: Boolean(socket?.handshake?.auth?.token),
                    hasAuthorizationHeader: Boolean(
                        socket?.handshake?.headers?.authorization || socket?.handshake?.headers?.Authorization
                    ),
                    hasQueryToken: Boolean(socket?.handshake?.query?.token),
                });
                return next(new Error('AUTH_MISSING'));
            }
            logger.info(`[DeliverySocket] Handshake token received`, {
                socketId: socket.id,
                origin: socket?.handshake?.headers?.origin || null,
                host: socket?.handshake?.headers?.host || null,
                transport: socket?.handshake?.query?.transport || null,
                tokenPreview: maskToken(token),
            });
            const decoded = verifyAccessToken(token);
            socket.user = { userId: decoded.userId, role: decoded.role };
            logger.info(`Socket auth success: ${decoded.role}:${decoded.userId} for socket ${socket.id}`);
            return next();
        } catch (err) {
            logger.error(`Socket auth failed for socket ${socket.id}: ${err.message}`);
            logger.error(`[DeliverySocket] Handshake auth invalid`, {
                socketId: socket.id,
                origin: socket?.handshake?.headers?.origin || null,
                host: socket?.handshake?.headers?.host || null,
                transport: socket?.handshake?.query?.transport || null,
                tokenPreview: maskToken(getTokenFromHandshake(socket)),
                errorMessage: err.message,
                errorName: err.name || null,
            });
            return next(new Error('AUTH_INVALID'));
        }
    });

    if (config.redisEnabled && config.redisUrl) {
        try {
            const { createAdapter } = await import('@socket.io/redis-adapter');
            const { createClient } = await import('redis');
            const pubClient = createClient({ url: config.redisUrl });
            const subClient = pubClient.duplicate();
            pubClient.on('error', (err) => logger.error(`Socket.IO Redis pub client: ${err.message}`));
            subClient.on('error', (err) => logger.error(`Socket.IO Redis sub client: ${err.message}`));
            await Promise.all([pubClient.connect(), subClient.connect()]);
            io.adapter(createAdapter(pubClient, subClient));
            logger.info('Socket.IO Redis adapter attached for horizontal scaling');
        } catch (err) {
            logger.warn(`Socket.IO Redis adapter skipped (using in-memory): ${err.message}`);
        }
    }

    io.on('connection', (socket) => {
        const userId = socket.user?.userId;
        const role = socket.user?.role;
        logger.info(`Socket client connected: ${socket.id} (${role || 'UNKNOWN'}:${userId || '-'})`);

        // Auto-join role rooms (lets us emit without a custom join).
        if (userId && role) {
            if (role === 'RESTAURANT') socket.join(roomNames.restaurant(userId));
            if (role === 'USER') socket.join(roomNames.user(userId));
            if (role === 'DELIVERY_PARTNER') {
                socket.join(roomNames.delivery(userId));
                logDeliverySocket('Auto-joined delivery room on connect', {
                    socketId: socket.id,
                    deliveryPartnerId: String(userId),
                    room: roomNames.delivery(userId),
                });
            }
            // Shared support inbox. Without this an admin's socket sits in no room
            // at all and every support message the chat service emits to it is lost.
            // A super admin IS an admin (same rule as requireRoles): the token carries
            // the admin document's role, so 'super_admin' joined no admin room and
            // never heard support chat, order or manual-assignment updates.
            // Spelled both ways in the admins collection ('super_admin' and
            // 'superadmin'), so compare letters only.
            if (['ADMIN', 'SUPERADMIN'].includes(String(role).toUpperCase().replace(/[^A-Z]/g, ''))) socket.join(roomNames.admin());
        }

        // Explicit join (used by existing restaurant client hook).
        socket.on('join-restaurant', (restaurantId) => {
            if (socket.user?.role !== 'RESTAURANT') return;
            // Security: only join your own restaurant room.
            if (String(socket.user?.userId) !== String(restaurantId)) return;
            socket.join(roomNames.restaurant(restaurantId));
            socket.emit('restaurant-room-joined', { room: roomNames.restaurant(restaurantId), restaurantId: String(restaurantId) });
        });

        // Explicit join (used by existing delivery client hook).
        socket.on('join-delivery', (deliveryPartnerId) => {
            if (socket.user?.role !== 'DELIVERY_PARTNER') {
                logDeliverySocket('Rejected join-delivery for non-delivery role', {
                    socketId: socket.id,
                    role: socket.user?.role || 'UNKNOWN',
                    requestedDeliveryPartnerId: String(deliveryPartnerId || ''),
                });
                return;
            }
            // Security: only join your own delivery room.
            if (String(socket.user?.userId) !== String(deliveryPartnerId)) {
                logDeliverySocket('Rejected join-delivery due to user mismatch', {
                    socketId: socket.id,
                    authDeliveryPartnerId: String(socket.user?.userId || ''),
                    requestedDeliveryPartnerId: String(deliveryPartnerId || ''),
                });
                return;
            }
            const room = roomNames.delivery(deliveryPartnerId);
            socket.join(room);
            const roomSize = io?.sockets?.adapter?.rooms?.get(room)?.size || 0;
            logDeliverySocket('Delivery room joined', {
                socketId: socket.id,
                deliveryPartnerId: String(deliveryPartnerId),
                room,
                roomSize,
            });
            socket.emit('delivery-room-joined', { room, deliveryPartnerId: String(deliveryPartnerId) });
        });

        // ─── Live Tracking Events ───────────────────────────────────────

        // Users / restaurants subscribe to an order's real-time tracking room.
        socket.on('join-tracking', async (orderId) => {
            if (!orderId) return;
            const role = socket.user?.role;
            if (role !== 'USER' && role !== 'RESTAURANT' && role !== 'DELIVERY_PARTNER') return;

            const parties = await loadOrderParties(orderId);
            if (!parties) return;
            // An unassigned order carries '' for its rider, and a token without a
            // userId also stringifies to '' — without this guard those two compare
            // equal and the check passes.
            const me = String(userId || '');
            if (!me) return;
            const isParticipant =
                (role === 'USER' && parties.userId === me) ||
                (role === 'RESTAURANT' && parties.restaurantId === me) ||
                (role === 'DELIVERY_PARTNER' && parties.deliveryPartnerId === me);
            if (!isParticipant) {
                logger.warn(`join-tracking denied: ${role}:${me} is not a participant of order ${orderId}`);
                return;
            }

            const room = roomNames.tracking(orderId);
            socket.join(room);
            logger.info(`Socket ${socket.id} (${role}:${userId}) joined tracking room ${room}`);
            socket.emit('tracking-room-joined', { room, orderId: String(orderId) });
        });

        // Delivery partner emits live GPS location for an active order.
        // Broadcasts to the tracking room so users see the bike move in real time.
        const _lastLocationBroadcast = {};
        socket.on('update-location', async (data) => {
            if (socket.user?.role !== 'DELIVERY_PARTNER') return;
            if (!data || !data.orderId) return;

            const lat = Number(data.lat);
            const lng = Number(data.lng);
            if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
            if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return;

            const heading = Number.isFinite(Number(data.heading)) ? Number(data.heading) : 0;
            const speed = Number.isFinite(Number(data.speed)) ? Number(data.speed) : 0;
            const accuracy = Number.isFinite(Number(data.accuracy)) ? Number(data.accuracy) : null;

            // Throttle: max one broadcast per 2s per orderId
            const now = Date.now();
            const lastTS = _lastLocationBroadcast[data.orderId] || 0;
            if (now - lastTS < 2000) return;
            _lastLocationBroadcast[data.orderId] = now;

            // Only the rider actually assigned to THIS order may publish its location.
            // Throttling first means the lookup cannot be used to hammer the database.
            // ponytail: one indexed findOne per order per 2s. Fine at current volume;
            // if in-flight orders reach the thousands, memoise per socket with a short
            // TTL — accepting that a reassigned rider keeps publishing for that TTL.
            // Both sides must be non-empty: an unassigned order has '' for its rider,
            // and a token without a userId is also '', so '' === '' would let an
            // unidentified socket publish to any unassigned order.
            const me = String(userId || '');
            const parties = await loadOrderForTracking(data.orderId);
            if (!me || !parties || !parties.deliveryPartnerId || parties.deliveryPartnerId !== me) {
                logDeliverySocket('Rejected update-location for unassigned order', {
                    socketId: socket.id,
                    deliveryPartnerId: String(userId || ''),
                    orderId: String(data.orderId),
                });
                return;
            }

            const payload = {
                orderId: String(data.orderId),
                deliveryPartnerId: String(userId),
                lat,
                lng,
                boy_lat: lat, // Add boy_lat/lng for compatibility
                boy_lng: lng,
                riderLocation: [lat, lng], // Add array format for safety
                heading,
                speed,
                accuracy,
                timestamp: now
            };

            // Ride a freshly-computed ETA on the frame so the customer app ticks
            // the number down with the marker, instead of waiting for its next
            // REST refetch (and for lastRiderLocation's ~30s-debounced write).
            // Measured from THIS incoming point, not the stored one.
            try {
                const { buildOrderEta } = await import('../modules/food/orders/services/orderEta.service.js');
                const eta = buildOrderEta(parties.order, { riderOverride: { lat, lng } });
                if (eta && Number.isFinite(eta.minutes)) {
                    payload.eta = {
                        minutes: eta.minutes,
                        distanceKm: eta.distanceKm,
                        source: eta.source,
                        target: eta.target,
                    };
                }
            } catch (err) {
                logger.warn(`live ETA compute failed for ${data.orderId}: ${err?.message || err}`);
            }

            logDeliverySocket('Location update received', {
                socketId: socket.id,
                deliveryPartnerId: String(userId),
                orderId: String(data.orderId),
                lat,
                lng,
                status: data.status || 'on_the_way',
            });

            // Broadcast to tracking room (all users watching this order)
            const trackingRoom = roomNames.tracking(data.orderId);
            socket.to(trackingRoom).emit('location-update', payload);

            // Fan out to the order's OWN customer and restaurant, taken from the order
            // document — not from data.userId/data.restaurantId. Those were client
            // supplied, so a rider could address any user's or restaurant's room.
            if (parties.userId) {
                socket.to(roomNames.user(parties.userId)).emit('location-update', payload);
            }

            if (parties.restaurantId) {
                socket.to(roomNames.restaurant(parties.restaurantId)).emit('location-update', payload);
            }

            // ─── Scalable Persistence (BullMQ + Redis "Hot" Buffering) ───
            try {
                const { getTrackingQueue } = await import('../queues/index.js');
                const { getRedisClient } = await import('../config/redis.js');
                const trackingQueue = getTrackingQueue();
                const redis = getRedisClient();

                if (trackingQueue && redis) {
                    const coordString = JSON.stringify({ lat, lng, timestamp: now });
                    
                    // 1. Immediately buffer the newest location in high-speed Redis Hash (HOT storage)
                    await Promise.all([
                        redis.hSet('rider:locations:hot', String(userId), coordString),
                        redis.hSet('order:locations:hot', String(data.orderId), coordString)
                    ]);

                    // 2. Schedule a deferred MongoDB write (COLD storage)
                    // jobId debulks updates: if a job is already waiting, BullMQ ignores the new add()
                    // Delay (30s) ensures we don't spam MongoDB while the rider is moving fast
                    const syncJobId = `sync:loc:${data.orderId}`;
                    trackingQueue.add('sync-hot-locations', 
                        { userId, orderId: data.orderId }, 
                        { jobId: syncJobId, delay: 30000, removeOnComplete: true }
                    ).catch(e => logger.error(`BullMQ sync schedule failed: ${e.message}`));
                }
            } catch (err) {
                logger.error(`Real-time persistence layer error: ${err.message}`);
            }

            // ─── Firebase Realtime Database Sync (Cost Optimization) ───
            try {
                const db = getFirebaseDB();
                if (db) {
                    // 1. Update order-specific tracking node
                    const orderRef = db.ref(`active_orders/${data.orderId}`);
                    orderRef.update({
                        lat,
                        lng,
                        boy_lat: lat,
                        boy_lng: lng,
                        heading,
                        speed,
                        accuracy,
                        last_updated: now,
                        status: data.status || 'on_the_way'
                    }).catch(e => logger.error(`Firebase orderRef update error: ${e.message}`));

                    // 2. Update global delivery boy status node
                    const boyRef = db.ref(`delivery_boys/${userId}`);
                    boyRef.update({
                        lat,
                        lng,
                        accuracy,
                        last_updated: now,
                        status: 'online'
                    }).catch(e => logger.error(`Firebase boyRef update error: ${e.message}`));
                }
            } catch (err) {
                // Silently skip if Firebase not initialized yet
                logger.debug(`Firebase RTDB sync skipped: ${err.message}`);
            }
        });

        // Leave tracking room on user navigation away.
        socket.on('leave-tracking', (orderId) => {
            if (!orderId) return;
            const room = roomNames.tracking(orderId);
            socket.leave(room);
        });

        socket.on('disconnect', () => {
            logger.info(`Socket client disconnected: ${socket.id}`);
            if (role === 'DELIVERY_PARTNER') {
                logDeliverySocket('Delivery socket disconnected', {
                    socketId: socket.id,
                    deliveryPartnerId: String(userId || ''),
                });
            }
        });

        // 🆕 Resync State on Reconnect
        socket.on('resync', async () => {
          try {
            if (role === 'DELIVERY_PARTNER') {
              logDeliverySocket('Resync requested', {
                socketId: socket.id,
                deliveryPartnerId: String(userId || ''),
              });
            }
            const { resyncState } = await import('../modules/food/orders/services/order.service.js');
            const state = await resyncState(userId, role);
            if (state.activeOrder) {
              const eventName = role === 'USER' ? 'order_state' : 'active_order';
              socket.emit(eventName, state.activeOrder);
              if (role === 'DELIVERY_PARTNER') {
                logDeliverySocket('Resync emitted active order', {
                  socketId: socket.id,
                  deliveryPartnerId: String(userId || ''),
                  orderId: String(
                    state.activeOrder?.orderId ||
                    state.activeOrder?.orderMongoId ||
                    ''
                  ),
                  eventName,
                });
              }
              
              // Re-emit OTP if user is in drop phase
              if (role === 'USER' && state.activeOrder.handoverOtp) {
                socket.emit('delivery_drop_otp', {
                  orderId: state.activeOrder.orderId,
                  otp: state.activeOrder.handoverOtp,
                  message: 'Share this OTP with your delivery partner.'
                });
              }
            }
            socket.emit('resync_complete', { timestamp: Date.now() });
            if (role === 'DELIVERY_PARTNER') {
              logDeliverySocket('Resync complete', {
                socketId: socket.id,
                deliveryPartnerId: String(userId || ''),
                hasActiveOrder: Boolean(state.activeOrder),
              });
            }
          } catch (err) {
            logger.error(`Resync failed for ${role}:${userId} — ${err.message}`);
          }
        });
    });

    logger.info('Socket.IO infrastructure initialized');
    return io;
};

/**
 * Socket.IO for a process with no HTTP server: the BullMQ workers.
 *
 * Dispatch retries, admin alerts and other worker jobs emit to rider, restaurant
 * and admin rooms, but the workers never called initSocket, so every one of those
 * emits hit getIO() === null and was dropped ("Socket.IO not initialized", 100+
 * times a day): a re-offered order only reached a rider whose push notifications
 * worked. A detached Server on the same Redis adapter fixes that -- its broadcasts
 * are published to Redis and the API process delivers them to the connected
 * sockets. It accepts no connections of its own.
 */
export const initSocketEmitter = async () => {
    if (io) return io;
    if (!config.redisEnabled || !config.redisUrl) {
        logger.warn('Socket emitter not started: Redis is off, so worker emits cannot reach the API');
        return null;
    }
    const { createAdapter } = await import('@socket.io/redis-adapter');
    const { createClient } = await import('redis');
    const pubClient = createClient({ url: config.redisUrl });
    const subClient = pubClient.duplicate();
    pubClient.on('error', (err) => logger.error(`Socket emitter Redis pub client: ${err.message}`));
    subClient.on('error', (err) => logger.error(`Socket emitter Redis sub client: ${err.message}`));
    await Promise.all([pubClient.connect(), subClient.connect()]);
    const emitter = new Server();
    emitter.adapter(createAdapter(pubClient, subClient));
    io = emitter;
    logger.info('Socket emitter ready: worker emits go to the API through Redis');
    return io;
};

/**
 * Returns the initialized Socket.IO instance.
 * @returns {Server | null}
 */
export const getIO = () => {
    if (!io) {
        logger.warn('Socket.IO not initialized');
    }
    return io;
};

export const rooms = roomNames;
