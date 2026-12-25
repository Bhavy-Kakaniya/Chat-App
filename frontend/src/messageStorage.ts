import { getClientId } from './identity';
import type { ChatMessage } from './types';

const STORAGE_KEY = `chat_messages_${getClientId()}`;

export function getStoredMessage(): ChatMessage[] {
    try {
        const stored = localStorage.getItem(STORAGE_KEY);
        return stored ? JSON.parse(stored) : [];
    } catch {
        return [];
    }
}

export function saveMessages(messages: ChatMessage[]) {
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(messages));
    } catch (error) {
        console.error('Unable to save messages: ', error);
    }
}