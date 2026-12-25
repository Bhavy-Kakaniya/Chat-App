export function getClientId(): string {
    let clientId = localStorage.getItem('chat_client_id');

    if (!clientId) {
        clientId = crypto.randomUUID();
        localStorage.setItem('chat_client_id', clientId);
    }
    return clientId;
}