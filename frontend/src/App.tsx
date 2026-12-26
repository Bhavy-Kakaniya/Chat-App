import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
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

const AVATAR_COLORS = [
	'#008069',
	'#1d72b8',
	'#7c3aed',
	'#c2410c',
	'#0f766e',
	'#be185d',
	'#4338ca',
	'#0369a1',
];

function getAvatarColor(seed: string): string {
	let hash = 0;
	for (let i = 0; i < seed.length; i++) {
		hash = seed.charCodeAt(i) + ((hash << 5) - hash);
	}
	return AVATAR_COLORS[Math.abs(hash) % AVATAR_COLORS.length];
}

function getDateKey(timestamp: number): string {
	const d = new Date(timestamp);
	return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

function formatDateLabel(timestamp: number): string {
	const date = new Date(timestamp);
	const now = new Date();
	const yesterday = new Date(now);
	yesterday.setDate(now.getDate() - 1);

	if (getDateKey(timestamp) === getDateKey(now.getTime())) return 'Today';
	if (getDateKey(timestamp) === getDateKey(yesterday.getTime())) return 'Yesterday';

	return date.toLocaleDateString([], {
		weekday: 'short',
		month: 'short',
		day: 'numeric',
		...(date.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}),
	});
}

function formatTime(timestamp: number): string {
	return new Date(timestamp).toLocaleTimeString([], {
		hour: '2-digit',
		minute: '2-digit',
	});
}

function formatShortTime(timestamp: number): string {
	const now = new Date();
	if (getDateKey(timestamp) === getDateKey(now.getTime())) {
		return formatTime(timestamp);
	}
	const yesterday = new Date(now);
	yesterday.setDate(now.getDate() - 1);
	if (getDateKey(timestamp) === getDateKey(yesterday.getTime())) {
		return 'Yesterday';
	}
	return new Date(timestamp).toLocaleDateString([], {
		month: 'short',
		day: 'numeric',
	});
}

function ChatLogoIcon({ size = 32 }: { size?: number }) {
	return (
		<svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
			<path
				d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5Z"
				stroke="currentColor"
				strokeWidth="1.9"
				strokeLinecap="round"
				strokeLinejoin="round"
			/>
			<path
				d="M9 10.5h.01M12.5 10.5h.01M16 10.5h.01"
				stroke="currentColor"
				strokeWidth="2.4"
				strokeLinecap="round"
			/>
		</svg>
	);
}

function DoubleCheckIcon() {
	return (
		<svg width="16" height="11" viewBox="0 0 16 11" fill="none" aria-hidden="true">
			<path
				d="M1 5.8L4.2 9L10.5 2"
				stroke="currentColor"
				strokeWidth="1.5"
				strokeLinecap="round"
				strokeLinejoin="round"
			/>
			<path
				d="M5.2 5.8L8.4 9L14.7 2"
				stroke="currentColor"
				strokeWidth="1.5"
				strokeLinecap="round"
				strokeLinejoin="round"
			/>
		</svg>
	);
}

function App() {
	const clientId = getClientId();

	const socket = useRef<Socket | null>(null);

	const typingTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
	const typingRecipient = useRef<string | null>(null);
	const registeredNameRef = useRef('');

	const messagesEndRef = useRef<HTMLDivElement | null>(null);
	const textareaRef = useRef<HTMLTextAreaElement | null>(null);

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

		if (textareaRef.current) {
			textareaRef.current.style.height = 'auto';
			textareaRef.current.style.height = `${Math.min(textareaRef.current.scrollHeight, 120)}px`;
		}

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
		if (textareaRef.current) {
			textareaRef.current.style.height = 'auto';
		}
	}

	// Select contact
	function selectContact(user: OnlineUser) {
		if (selectedUser?.id === user.id) return;

		stopPreviousTyping();
		setSelectedUser(user);
	}

	// Mobile back navigation
	function goBackToContacts() {
		stopPreviousTyping();
		setSelectedUser(null);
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

	// Count total online contacts excluding self
	const onlineOthersCount = users.filter((user) => user.id !== socket.current?.id).length;

	// Current conversation messages
	const conversationMessages = messages.filter((msg) => {
		if (!selectedUser) return false;

		return (
			(msg.senderUserId === clientId && msg.recieverUserId === selectedUser.userId)
			|| (msg.senderUserId === selectedUser.userId && msg.recieverUserId === clientId)
		);
	});

	const isSelectedUserTyping = selectedUser ? typing.includes(selectedUser.id) : false;

	// Helper to find the latest message exchanged with a contact for sidebar preview
	function getLastMessageForUser(otherUserId: string): ChatMessage | undefined {
		for (let i = messages.length - 1; i >= 0; i--) {
			const msg = messages[i];
			if (
				(msg.senderUserId === clientId && msg.recieverUserId === otherUserId)
				|| (msg.senderUserId === otherUserId && msg.recieverUserId === clientId)
			) {
				return msg;
			}
		}
		return undefined;
	}

	const selectedUserId = selectedUser?.id;

	// Keep chat scrolled to the newest message or typing indicator
	useEffect(() => {
		if (!selectedUserId) return;
		messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
	}, [selectedUserId, conversationMessages.length, isSelectedUserTyping]);

	// Username registration screen
	if (!registeredName) {
		return (
			<div className="whatsapp-app is-login">
				<main className="login-screen">
					<div className="login-card">
						<div className="whatsapp-logo" aria-hidden="true">
							<ChatLogoIcon size={34} />
						</div>

						<h1>WhatsApp Web</h1>
						<p className="login-subtitle">
							Enter your display name to join and chat in real time.
						</p>

						<div className={`connection-pill ${connected ? 'online' : 'connecting'}`}>
							<span className={`status-dot ${connected ? 'online' : 'connecting'}`} />
							{connected ? 'Connected to server' : 'Connecting to server...'}
						</div>

						<form className="login-form" onSubmit={joinChat}>
							<label htmlFor="username-input" className="input-label">
								Display name
							</label>
							<div className="login-input-wrap">
								<span className="login-input-icon" aria-hidden="true">
									<svg width="18" height="18" viewBox="0 0 24 24" fill="none">
										<circle cx="12" cy="8" r="4" stroke="currentColor" strokeWidth="1.8" />
										<path
											d="M4.5 19.5c1.6-3.2 4.3-4.8 7.5-4.8s5.9 1.6 7.5 4.8"
											stroke="currentColor"
											strokeWidth="1.8"
											strokeLinecap="round"
										/>
									</svg>
								</span>
								<input
									id="username-input"
									type="text"
									placeholder="e.g. Alex"
									value={userName}
									maxLength={30}
									autoComplete="nickname"
									autoFocus
									onChange={(e) => setUserName(e.target.value)}
								/>
							</div>

							<button
								type="submit"
								className="login-submit-btn"
								disabled={!userName.trim() || !connected}
							>
								<span>{connected ? 'Join Chat' : 'Connecting...'}</span>
								{connected && (
									<svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
										<path
											d="M5 12h14m-5-5 5 5-5 5"
											stroke="currentColor"
											strokeWidth="2"
											strokeLinecap="round"
											strokeLinejoin="round"
										/>
									</svg>
								)}
							</button>
						</form>

						{error && (
							<div className="login-error" role="alert">
								<svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
									<circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="1.8" />
									<path d="M12 8v5m0 3.2h.01" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
								</svg>
								<span>{error}</span>
							</div>
						)}

						<p className="login-hint">
							Messages are stored locally in your browser.
						</p>
					</div>
				</main>
			</div>
		);
	}

	return (
		<div className="whatsapp-app">
			<div className={`whatsapp-window ${selectedUser ? 'chat-open' : ''}`}>

				{/* Sidebar */}
				<aside className="wa-sidebar" aria-label="Contacts">
					<div className="sidebar-header">
						<div className="sidebar-brand">
							<h2>Chats</h2>
							<span className="online-count-badge">
								{onlineOthersCount} online
							</span>
						</div>

						<div className="user-pill" title={`Signed in as ${registeredName}`}>
							<span
								className="user-pill-avatar"
								style={{ backgroundColor: getAvatarColor(registeredName) }}
								aria-hidden="true"
							>
								{registeredName.charAt(0).toUpperCase()}
							</span>
							<span className="user-pill-name">{registeredName}</span>
							<span
								className={`status-dot ${connected ? 'online' : 'connecting'}`}
								aria-label={connected ? 'Connected' : 'Reconnecting'}
							/>
						</div>
					</div>

					<div className="search-box">
						<div className="search-input-wrap">
							<span className="search-icon" aria-hidden="true">
								<svg width="16" height="16" viewBox="0 0 24 24" fill="none">
									<circle cx="11" cy="11" r="7" stroke="currentColor" strokeWidth="2" />
									<path d="m20 20-3.5-3.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
								</svg>
							</span>
							<input
								type="text"
								placeholder="Search contacts..."
								value={search}
								onChange={(e) => setSearch(e.target.value)}
								aria-label="Search contacts"
							/>
							{search && (
								<button
									type="button"
									className="search-clear-btn"
									onClick={() => setSearch('')}
									aria-label="Clear search"
								>
									<svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
										<path d="M18 6 6 18M6 6l12 12" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
									</svg>
								</button>
							)}
						</div>
					</div>

					<div className="contacts-list">
						{filteredUsers.map((user) => {
							const isUserTyping = typing.includes(user.id);
							const lastMsg = getLastMessageForUser(user.userId);
							const isActive = selectedUser?.id === user.id;

							return (
								<button
									key={user.id}
									type="button"
									className={`contact-item ${isActive ? 'active-contact' : ''}`}
									onClick={() => selectContact(user)}
								>
									<div className="avatar-wrap">
										<div
											className="contact-avatar"
											style={{ backgroundColor: getAvatarColor(user.name) }}
											aria-hidden="true"
										>
											{user.name.charAt(0).toUpperCase()}
										</div>
										<span className="avatar-online-dot" aria-hidden="true" />
									</div>

									<div className="contact-details">
										<div className="contact-top-row">
											<h4>{user.name}</h4>
											{lastMsg && (
												<span className="contact-time">
													{formatShortTime(lastMsg.timeStamp)}
												</span>
											)}
										</div>
										<p className={`contact-preview ${isUserTyping ? 'is-typing' : ''}`}>
											{isUserTyping
												? 'typing...'
												: lastMsg
													? `${lastMsg.senderUserId === clientId ? 'You: ' : ''}${lastMsg.text}`
													: 'Online'}
										</p>
									</div>
								</button>
							);
						})}

						{filteredUsers.length === 0 && (
							<div className="no-contacts">
								<div className="no-contacts-icon" aria-hidden="true">
									<svg width="22" height="22" viewBox="0 0 24 24" fill="none">
										<circle cx="9" cy="8" r="3.5" stroke="currentColor" strokeWidth="1.8" />
										<path d="M2.5 19c1.4-2.8 3.6-4.2 6.5-4.2s5.1 1.4 6.5 4.2" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
										<path d="M16 11h6m-3-3v6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
									</svg>
								</div>
								<strong>{search ? 'No matching contacts' : 'No users online'}</strong>
								<span>
									{search
										? `No one matches "${search}".`
										: 'Invite a friend to open the app and start chatting.'}
								</span>
							</div>
						)}
					</div>
				</aside>

				{/* Chat section */}
				<section className="wa-chat-section" aria-label="Conversation">
					{selectedUser ? (
						<>
							{/* Header */}
							<header className="wa-header">
								<div className="header-left">
									<button
										type="button"
										className="mobile-back-btn"
										onClick={goBackToContacts}
										aria-label="Back to contacts"
									>
										<svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
											<path
												d="M15 18l-6-6 6-6"
												stroke="currentColor"
												strokeWidth="2.2"
												strokeLinecap="round"
												strokeLinejoin="round"
											/>
										</svg>
									</button>

									<div className="contact-info">
										<div className="avatar-wrap">
											<div
												className="contact-avatar sm"
												style={{ backgroundColor: getAvatarColor(selectedUser.name) }}
												aria-hidden="true"
											>
												{selectedUser.name.charAt(0).toUpperCase()}
											</div>
											<span className="avatar-online-dot" aria-hidden="true" />
										</div>

										<div className="contact-info-text">
											<h3>{selectedUser.name}</h3>
											<span className={`contact-status ${isSelectedUserTyping ? 'is-typing' : ''}`}>
												{isSelectedUserTyping ? 'typing...' : 'Online'}
											</span>
										</div>
									</div>
								</div>
							</header>

							{/* Messages */}
							<main className="wa-chat-body">
								<div className="messages-container">
									{conversationMessages.length === 0 && !isSelectedUserTyping && (
										<div className="conversation-empty">
											<p>
												No messages yet. Say hello to <strong>{selectedUser.name}</strong>!
											</p>
										</div>
									)}

									{conversationMessages.map((msg, index) => {
										const isOwnMessage = msg.senderUserId === clientId;
										const prevMsg = index > 0 ? conversationMessages[index - 1] : null;
										const currentDateKey = getDateKey(msg.timeStamp);
										const showDateDivider = !prevMsg || getDateKey(prevMsg.timeStamp) !== currentDateKey;
										const isGroupStart = showDateDivider || prevMsg?.senderUserId !== msg.senderUserId;

										return (
											<div key={msg.id}>
												{showDateDivider && (
													<div className="date-divider">
														<span>{formatDateLabel(msg.timeStamp)}</span>
													</div>
												)}
												<div
													className={`wa-message-row ${isOwnMessage ? 'sent' : 'received'} ${isGroupStart ? 'is-group-start' : ''}`}
												>
													<div className="wa-message">
														<div className="message-content">
															<div className="message-text">{msg.text}</div>
															<div className="message-time">
																<span>{formatTime(msg.timeStamp)}</span>
																{isOwnMessage && (
																	<span className="message-ticks" aria-label="Sent">
																		<DoubleCheckIcon />
																	</span>
																)}
															</div>
														</div>
													</div>
												</div>
											</div>
										);
									})}

									{isSelectedUserTyping && (
										<div className="typing-row" aria-label={`${selectedUser.name} is typing`}>
											<div className="typing-bubble">
												<i />
												<i />
												<i />
											</div>
										</div>
									)}

									<div ref={messagesEndRef} />
								</div>
							</main>

							{/* Footer */}
							<footer className="wa-footer">
								<div className="wa-input-box">
									<textarea
										ref={textareaRef}
										placeholder="Type a message"
										value={text}
										onChange={(e) => handleTextChange(e.target.value)}
										onKeyDown={handleKeyDown}
										rows={1}
										aria-label="Message input"
									/>
								</div>
								<button
									type="button"
									className="send-button"
									onClick={sendMessage}
									disabled={!text.trim() || !connected}
									aria-label="Send message"
								>
									<svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
										<path
											d="M22 2 11 13M22 2l-7 20-4-9-9-4 20-7Z"
											stroke="currentColor"
											strokeWidth="2"
											strokeLinecap="round"
											strokeLinejoin="round"
										/>
									</svg>
								</button>
							</footer>
						</>
					) : (
						<div className="empty-chat">
							<div className="empty-chat-icon" aria-hidden="true">
								<ChatLogoIcon size={40} />
							</div>
							<h2>WhatsApp Web</h2>
							<p>
								Select a contact from the sidebar to start a private, real-time conversation.
							</p>
							<div className="empty-chat-badge">
								<svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
									<rect x="5" y="11" width="14" height="10" rx="2" stroke="currentColor" strokeWidth="1.9" />
									<path d="M8 11V7a4 4 0 0 1 8 0v4" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
								</svg>
								<span>Real-time WebSocket messaging</span>
							</div>
						</div>
					)}
				</section>
			</div>
		</div>
	);
}

export default App;
