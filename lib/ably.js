import Ably from 'ably';

let client = null;

export function getAbly() {
  if (client) return client;
  const key = process.env.ABLY_API_KEY;
  if (!key) throw new Error('is not set');
  client = new Ably.Rest({ key });
  return client;
}

export async function publishUserEvent(userId, event) {
  try {
    const ably = getAbly();
    await ably.channels.get(`user-${userId}`).publish('account-update', event);
    return true;
  } catch (e) {
    console.error('publishUserEvent error:', e.message);
    return false;
  }
}

export async function publishChatToggle(chatOpen) {
  try {
    const ably = getAbly();
    await ably.channels.get('majlis-settings').publish('chat-toggle', { chatOpen });
    return true;
  } catch (e) {
    console.error('publishChatToggle error:', e.message);
    return false;
  }
}
