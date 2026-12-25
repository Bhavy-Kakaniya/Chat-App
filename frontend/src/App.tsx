import { useEffect, useRef, useState, type KeyboardEvent, } from 'react';
import './App.css';
import { connectWS } from './ws';
import type { ChatMessage } from './types';
import type { Socket } from 'socket.io-client';
import { getStoredMessage, saveMessages } from './messageStorage';
import { getClientId } from './identity';

interface OnlineUser {
	id: string;
	name: string;
	userId: string;
}

function App() {
	const clientId = getClientId();

	const socket = useRef<Socket | null>(null);

	const typingTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
	const typingRecipient = useRef<string | null>(null);
	const registeredNameRef = useRef('');

	const [users, setUsers] = useState<OnlineUser[]>([]);
	const [selectedUser, setSelectedUser] = useState<OnlineUser | null>(null);

	const [messages, setMessages] = useState<ChatMessage[]>(() => getStoredMessage());
	const [typing, setTyping] = useState<string[]>([]);

	const [userName, setUserName] = useState('');
	const [registeredName, setRegisteredName] = useState('');

	const [text, setText] = useState('');
	const [search, setSearch] = useState('');

	const [error, setError] = useState('');

	const [connected, setConnected] = useState(false);

	// Socket connection and listeners
	useEffect(() => {
		const currentSocket = connectWS();
		socket.current = currentSocket;

		const handleConnect = () => {
			setConnected(true);

			// Re-register after reconnection
			if (registeredNameRef.current) {
				currentSocket.emit('joinRoom', { userName: registeredNameRef.current, userId: clientId });
			}
		};

		const handleDisconnect = () => {
			setConnected(false);
			setUsers([]);
			setSelectedUser(null);
			setTyping([]);
		};

		const handleConnectError = (err: Error) => {
			console.error('Socket connection error:', err.message);
		};

		const handleJoined = (user: OnlineUser) => {
			registeredNameRef.current = user.name;
			setRegisteredName(user.name);
			setError('');
		};

		const handleJoinError = (message: string) => {
			setError(message);
		};

		const handleOnlineUsers = (onlineUsers: OnlineUser[]) => {
			setUsers(onlineUsers);

			setSelectedUser((prev) => {
				if (!prev) return null;

				return onlineUsers.find(
					(user) => user.id === prev.id
				) || null;
			});
		};

		const handleChatMessage = (msg: ChatMessage) => {
			setMessages((prev) => {
				// Prevent duplicate messages
				if (prev.some((item) => item.id === msg.id)) {
					return prev;
				}

				return [...prev, msg];
			});
		};

		const handleTyping = (senderId: string) => {
			setTyping((prev) =>
				prev.includes(senderId)
					? prev
					: [...prev, senderId]
			);
		};

		const handleStopTyping = (senderId: string) => {
			setTyping((prev) =>
				prev.filter((id) => id !== senderId)
			);
		};

		currentSocket.on('connect', handleConnect);
		currentSocket.on('disconnect', handleDisconnect);
		currentSocket.on('connect_error', handleConnectError);
		currentSocket.on('joined', handleJoined);
		currentSocket.on('joinError', handleJoinError);
		currentSocket.on('onlineUsers', handleOnlineUsers);
		currentSocket.on('chatMessage', handleChatMessage);
		currentSocket.on('typing', handleTyping);
		currentSocket.on('stopTyping', handleStopTyping);

		return () => {
			currentSocket.off('connect', handleConnect);
			currentSocket.off('disconnect', handleDisconnect);
			currentSocket.off('connect_error', handleConnectError);
			currentSocket.off('joined', handleJoined);
			currentSocket.off('joinError', handleJoinError);
			currentSocket.off('onlineUsers', handleOnlineUsers);
			currentSocket.off('chatMessage', handleChatMessage);
			currentSocket.off('typing', handleTyping);
			currentSocket.off('stopTyping', handleStopTyping);

			if (typingTimer.current) {
				clearTimeout(typingTimer.current);
			}

			currentSocket.disconnect();
			socket.current = null;
		};
	}, []);

	useEffect(() => {
		saveMessages(messages);
	}, [messages]);

	// Refresh presence on the server before the 60s expiration window
	useEffect(() => {
		if (!connected || !registeredName) return;

		socket.current?.emit('heartbeat');
		const interval = setInterval(() => {
			socket.current?.emit('heartbeat');
		}, 20_000);

		return () => clearInterval(interval);
	}, [connected, registeredName]);

	// Register username
	function joinChat(e: React.FormEvent<HTMLFormElement>) {
		e.preventDefault();

		const name = userName.trim();
		if (!name || !socket.current?.connected) return;

		setError('');
		socket.current.emit('joinRoom', {
			userName: name, userId: getClientId()
		});
	}

	// Stop typing for previous recipient
	function stopPreviousTyping() {
		if (typingTimer.current) {
			clearTimeout(typingTimer.current);
			typingTimer.current = null;
		}

		if (typingRecipient.current) {
			socket.current?.emit('stopTyping', typingRecipient.current);
			typingRecipient.current = null;
		}
	}

	// Typing indicator
	function handleTextChange(value: string) {
		setText(value);

		if (!selectedUser) return;
		const recipientId = selectedUser.id;

		if (!value.trim()) {
			stopPreviousTyping();
			return;
		}

		if (typingRecipient.current && typingRecipient.current !== recipientId) {
			stopPreviousTyping();
		}

		typingRecipient.current = recipientId;
		socket.current?.emit('typing', recipientId);

		if (typingTimer.current) {
			clearTimeout(typingTimer.current);
		}

		typingTimer.current = setTimeout(() => {
			socket.current?.emit('stopTyping', recipientId);
			typingRecipient.current = null;
			typingTimer.current = null;
		}, 1500);
	}

	// Send message
	function sendMessage() {
		const trimmedText = text.trim();
		if (!trimmedText || !selectedUser || !socket.current?.connected) return;
		stopPreviousTyping();

		socket.current.emit('chatMessage', { recieverId: selectedUser.id, text: trimmedText });
		setText('');
	}

	// Select contact
	function selectContact(user: OnlineUser) {
		if (selectedUser?.id === user.id) return;

		stopPreviousTyping();
		setSelectedUser(user);
	}

	// Enter to send, Shift + Enter for new line
	function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
		if (e.key === 'Enter' && !e.shiftKey) {
			e.preventDefault();
			sendMessage();
		}
	}

	// Filter contacts
	const filteredUsers = users.filter((user) => {
		const isNotSelf = user.id !== socket.current?.id;
		const matchesSearch = user.name.toLowerCase().includes(search.toLowerCase());
		return isNotSelf && matchesSearch;
	});

	// Current conversation messages
	const conversationMessages = messages.filter((msg) => {
		if (!selectedUser) return false;

		return (
			(msg.senderUserId === clientId && msg.recieverUserId === selectedUser.userId)
			|| (msg.senderUserId === selectedUser.userId && msg.recieverUserId === clientId)
		);
	});

	// Username registration screen
	if (!registeredName) {
		return (
			<div className="whatsapp-window">
				<div className="empty-chat">
					<div className="empty-chat-icon">💬</div>

					<h2>WhatsApp Web</h2>
					<p>Enter your name to start chatting.</p>

					<form onSubmit={joinChat}>
						<input
							type="text"
							placeholder="Enter your username"
							value={userName}
							maxLength={30}
							onChange={(e) => setUserName(e.target.value)}
						/>

						<button type="submit" disabled={!userName.trim() || !connected}>
							{connected ? 'Join Chat' : 'Connecting...'}
						</button>
					</form>

					{error && <p>{error}</p>}
				</div>
			</div>
		);
	}

	return (
		<div className="whatsapp-window">

			{/* Sidebar */}
			<aside className="wa-sidebar">

				<div className="sidebar-header">
					<h2>Chats</h2>
					<span>👤 {registeredName}</span>
				</div>

				<div className="search-box">
					<input
						placeholder="Search contacts..."
						value={search}
						onChange={(e) => setSearch(e.target.value)}
					/>
				</div>

				<div className="contacts-list">

					{filteredUsers.map((user) => (
						<div
							key={user.id}
							className={`contact-item ${selectedUser?.id === user.id ? 'active-contact' : ''}`}
							onClick={() => selectContact(user)}
						>
							<div className="contact-avatar">{user.name.charAt(0).toUpperCase()}</div>
							<div className="contact-details">
								<h4>{user.name}</h4>
								<p>{typing.includes(user.id) ? 'typing...' : 'Online'}</p>
							</div>

							<span className="online-dot"></span>
						</div>
					))}

					{filteredUsers.length === 0 && (<p className="no-contacts">No users online</p>)}

				</div>
			</aside>

			{/* Chat section */}
			<section className="wa-chat-section">
				{selectedUser ? (
					<>
						{/* Header */}
						<header className="wa-header">
							<div className="contact-info">
								<div className="contact-avatar">{selectedUser.name.charAt(0).toUpperCase()}</div>

								<div>
									<h3>{selectedUser.name}</h3>
									<span>{typing.includes(selectedUser.id) ? 'typing...' : 'Online'}</span>
								</div>
							</div>
						</header>

						{/* Messages */}
						<main className="wa-chat-body">
							<div className="data-divider"><span>Today</span></div>
							<div className="messages-container">

								{conversationMessages.map((msg) => {
									const isOwnMessage = msg.senderUserId === clientId;
									return (
										<div key={msg.id} className={`wa-message-row ${isOwnMessage ? 'sent' : 'recieved'}`}>
											<div className="wa-message">
												{!isOwnMessage && (<div className="sender-name">{msg.sender}</div>)}
												<div className="message-text">{msg.text}</div>
												<div className="message-time">
													{new Date(msg.timeStamp).toLocaleTimeString([], {
														hour: '2-digit',
														minute: '2-digit',
													})}

													{isOwnMessage && (<span className="message-ticks">✓✓</span>)}
												</div>
											</div>
										</div>
									);
								})}
							</div>
						</main>

						{/* Footer */}
						<footer className="wa-footer">
							<div className="wa-input-box">
								<textarea
									placeholder="Type a message"
									value={text}
									onChange={(e) => handleTextChange(e.target.value)}
									onKeyDown={handleKeyDown}
									rows={1}
								/>
							</div>
							<button className="send-button" onClick={sendMessage} disabled={!text.trim() || !connected} >➤</button>
						</footer>
					</>
				) : (
					<div className="empty-chat">
						<div className="empty-chat-icon">💬</div>
						<h2>WhatsApp Web</h2>
						<p>Select a contact to start a private conversation.</p>
					</div>
				)}
			</section>
		</div>
	);
}

export default App;