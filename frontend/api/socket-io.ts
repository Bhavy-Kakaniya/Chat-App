
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { Server } from 'socket.io';
import { Redis } from 'ioredis';
import { createAdapter } from '@socket.io/redis-adapter';

const httpServer = createServer();

const allowedOrigins = [
    process.env.CLIENT_URL?.replace(/\/$/, ''),
    process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : undefined,
    process.env.VERCEL_PROJECT_PRODUCTION_URL
        ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
        : undefined
].filter((origin): origin is string => Boolean(origin));

const io = new Server(httpServer, {
    path: '/api/socket-io',
    addTrailingSlash: false,
    cors: {
        origin: allowedOrigins.length > 0 ? allowedOrigins : false,
        methods: ['GET', 'POST']
    }
});

// Redis configuration
if (!process.env.REDIS_URL) {
    throw new Error('REDIS_URL is missing');
}

const pubClient = new Redis(process.env.REDIS_URL, {
    lazyConnect: true,
    maxRetriesPerRequest: null
});

const subClient = pubClient.duplicate();

pubClient.on('error', (err) => {
    console.error('Redis publisher error:', err);
});

subClient.on('error', (err) => {
    console.error('Redis subscriber error:', err);
});

// Shared Redis keys
const USERS_KEY = 'chat:users';
const PRESENCE_KEY = 'chat:presence';

// Initialize Redis adapter once per Function instance
const redisReady = Promise.all([
    pubClient.connect(),
    subClient.connect()
]).then(() => {
    io.adapter(createAdapter(pubClient, subClient));
});

// Don't accept connections until Redis is ready
io.use((_socket, next) => {
    redisReady.then(() => next()).catch(next);
});

interface OnlineUser {
    id: string;
    userId: string;
    name: string;
}

// Remove expired presence entries and return active users
async function getOnlineUsers(): Promise<OnlineUser[]> {
    const expiration = Date.now() - 60_000;

    const expiredIds = await pubClient.zrangebyscore(
        PRESENCE_KEY,
        '-inf',
        expiration
    );

    if (expiredIds.length) {
        const pipeline = pubClient.pipeline();

        for (const id of expiredIds) {
            pipeline.hdel(USERS_KEY, id);
        }

        pipeline.zremrangebyscore(
            PRESENCE_KEY,
            '-inf',
            expiration
        );

        await pipeline.exec();
    }

    const ids = await pubClient.zrange(PRESENCE_KEY, 0, -1);

    const records = await Promise.all(
        ids.map((id) => pubClient.hget(USERS_KEY, id))
    );

    return records
        .filter((record): record is string => record !== null)
        .map((record) => JSON.parse(record) as OnlineUser);
}

async function broadcastOnlineUsers() {
    const users = await getOnlineUsers();
    io.emit('onlineUsers', users);
}

io.on('connection', (socket) => {
    console.log('User connected:', socket.id);

    // Register user
    socket.on('joinRoom', async (data) => {
        try {
            const { userName, userId } = data || {};

            const trimmedName = String(userName || '').trim();

            if (
                !trimmedName ||
                trimmedName.length > 30 ||
                typeof userId !== 'string' ||
                !userId.trim() ||
                userId.length > 100
            ) {
                socket.emit('joinError', 'Invalid username or user ID');
                return;
            }

            const user: OnlineUser = {
                id: socket.id,
                userId,
                name: trimmedName
            };

            await pubClient.hset(
                USERS_KEY,
                socket.id,
                JSON.stringify(user)
            );

            await pubClient.zadd(
                PRESENCE_KEY,
                Date.now(),
                socket.id
            );

            socket.emit('joined', user);

            await broadcastOnlineUsers();
        } catch (error) {
            console.error('Join error:', error);
            socket.emit('joinError', 'Unable to join chat');
        }
    });

    // Refresh presence every 20 seconds from frontend
    socket.on('heartbeat', async () => {
        try {
            const exists = await pubClient.hexists(
                USERS_KEY,
                socket.id
            );

            if (exists) {
                await pubClient.zadd(
                    PRESENCE_KEY,
                    Date.now(),
                    socket.id
                );
            }
        } catch (error) {
            console.error('Heartbeat error:', error);
        }
    });

    // Private message
    socket.on('chatMessage', async (data) => {
        try {
            const senderData = await pubClient.hget(
                USERS_KEY,
                socket.id
            );

            if (!senderData) return;

            const sender: OnlineUser = JSON.parse(senderData);

            const { recieverId, text } = data || {};

            if (
                typeof recieverId !== 'string' ||
                typeof text !== 'string' ||
                !text.trim() ||
                text.trim().length > 5000 ||
                recieverId === socket.id
            ) {
                return;
            }

            const receiverData = await pubClient.hget(
                USERS_KEY,
                recieverId
            );

            if (!receiverData) return;

            const receiver: OnlineUser = JSON.parse(receiverData);

            const msg = {
                id: randomUUID(),
                sender: sender.name,
                senderId: socket.id,
                recieverId,
                senderUserId: sender.userId,
                recieverUserId: receiver.userId,
                text: text.trim(),
                timeStamp: Date.now()
            };

            // Redis adapter handles cross-instance delivery
            io.to(recieverId).emit('chatMessage', msg);

            // Send copy to sender
            socket.emit('chatMessage', msg);

        } catch (error) {
            console.error('Message error:', error);
        }
    });

    // Typing indicator
    socket.on('typing', (recieverId) => {
        if (typeof recieverId === 'string' && recieverId !== socket.id) {
            socket.to(recieverId).emit('typing', socket.id);
        }
    });

    // Stop typing
    socket.on('stopTyping', (recieverId) => {
        if (typeof recieverId === 'string' && recieverId !== socket.id) {
            socket.to(recieverId).emit('stopTyping', socket.id);
        }
    });

    // Disconnect
    socket.on('disconnect', async () => {
        try {
            await pubClient.hdel(USERS_KEY, socket.id);
            await pubClient.zrem(PRESENCE_KEY, socket.id);

            socket.broadcast.emit('stopTyping', socket.id);
            await broadcastOnlineUsers();

            console.log('User disconnected:', socket.id);
        } catch (error) {
            console.error('Disconnect cleanup error:', error);
        }
    });
});

export default httpServer;
