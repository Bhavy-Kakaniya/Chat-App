import { Server } from 'socket.io';
import express from 'express';
import { createServer } from 'node:http';

const app = express();
const server = createServer(app);

const io = new Server(server, {
    cors: {
        origin: '*',
        methods: ['GET', 'POST']
    }
});

const PORT = 5000;

const onlineUsers = new Map();

app.get('/', (req, res) => {
    res.send('<h1>Chat server running</h1>');
});

function broadcastOnlineUsers() {
    const users = Array.from(onlineUsers.entries()).map(
        ([socketId, user]) => ({
            id: socketId,
            userId: user.userId,
            name: user.name,
        })
    );
    io.emit('onlineUsers', users);
}

io.on('connection', (socket) => {
    console.log("user connected", socket.id);

    socket.on('joinRoom', (data) => {
        const { userName, userId } = data || {};
        const trimmedName = String(userName || '').trim()
        if (!trimmedName || trimmedName.length > 30 || typeof userId !== 'string' || !userId.trim()) {
            socket.emit('joinError', 'Invalid username or user ID');
            return;
        }
        if (onlineUsers.has(socket.id)) return;
        onlineUsers.set(socket.id, {
            name: trimmedName,
            userId
        })

        socket.emit('joined', {
            id: socket.id,
            name: trimmedName,
            userId
        });
        broadcastOnlineUsers();
    });

    socket.on('chatMessage', (data) => {
        const sender = onlineUsers.get(socket.id);
        if (!sender) return;

        const { recieverId, text } = data || {};
        if (typeof recieverId !== 'string' || typeof text !== 'string'
            || !text.trim() || text.trim().length > 5000 ||
            !onlineUsers.has(recieverId) || recieverId === socket.id
        ) return;

        const reciever = onlineUsers.get(recieverId);
        if(!reciever) return;

        const msg = {
            id: crypto.randomUUID(),
            sender: sender.name,
            senderId: socket.id,
            recieverId,
            senderUserId: sender.userId,
            recieverUserId: reciever.userId,
            text: text.trim(),
            timeStamp: Date.now()
        };
        io.to(recieverId).emit('chatMessage', msg);
        socket.emit('chatMessage', msg);
    });

    // private typing
    socket.on('typing', (recieverId) => {
        if (onlineUsers.has(socket.id) &&
            onlineUsers.has(recieverId) &&
            socket.id !== recieverId) {
            socket.to(recieverId).emit('typing', socket.id);
        }
    });

    // stop typing
    socket.on('stopTyping', (recieverId) => {
        if (onlineUsers.has(socket.id) &&
            onlineUsers.has(recieverId) &&
            socket.id !== recieverId) {
            socket.to(recieverId).emit('stopTyping', socket.id);
        }
    });

    // disconnect user
    socket.on('disconnect', () => {
        const user = onlineUsers.get(socket.id);
        if (user) {
            console.log(`${user.name} disconnected`)
            onlineUsers.delete(socket.id);
            socket.broadcast.emit('stopTyping', socket.id);
            broadcastOnlineUsers()
        }
    })
});

server.listen(PORT, () => {
    console.log(`server running at http://localhost:${PORT}`);
});