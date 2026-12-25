export interface ChatMessage {
    id: string;
    sender: string;

    senderId: string;
    recieverId: string;

    senderUserId: string;
    recieverUserId: string;

    text: string;
    timeStamp: number;
}