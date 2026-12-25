import { io } from 'socket.io-client';

export function connectWS() {
    return io(window.location.origin, {
        path: '/api/socket-io/socket.io',
        transports: ['websocket'],
        autoConnect: true,
        reconnection: true,
        reconnectionAttempts: Infinity,
        reconnectionDelay: 1000,
        reconnectionDelayMax: 5000
    });
}
