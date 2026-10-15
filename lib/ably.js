import Ably from 'ably';

let client = null;

export function getAbly() {
  if (client) return client;

  const key = process.env.ABLY_API_KEY;
  if (!key) {
    throw new Error('is not set');
  }

  client = new Ably.Rest({ key });
  return client;
}
