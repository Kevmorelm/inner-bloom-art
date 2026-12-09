import { createHmac, timingSafeEqual } from 'node:crypto';

const reply = (body, status = 200) => new Response(body, {
  status,
  headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
});

function same(a, b) {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

export default async function handler(request) {
  if (request.method === 'GET') {
    const token = process.env.WHATSAPP_VERIFY_TOKEN;
    if (!token) return reply('Not configured', 503);
    const params = new URL(request.url).searchParams;
    const challenge = params.get('hub.challenge');
    const provided = params.get('hub.verify_token');
    if (params.get('hub.mode') !== 'subscribe' || !challenge || !provided || !same(provided, token)) {
      return reply('Forbidden', 403);
    }
    return reply(challenge);
  }

  if (request.method !== 'POST') {
    return new Response('Method not allowed', { status: 405, headers: { Allow: 'GET, POST' } });
  }

  const secret = process.env.META_APP_SECRET;
  if (!secret) return reply('Not configured', 503);
  const signature = request.headers.get('x-hub-signature-256') || '';
  if (!/^sha256=[a-f0-9]{64}$/i.test(signature)) return reply('Forbidden', 403);
  const raw = Buffer.from(await request.arrayBuffer());
  const expected = 'sha256=' + createHmac('sha256', secret).update(raw).digest('hex');
  if (!same(signature.toLowerCase(), expected)) return reply('Forbidden', 403);
  let payload;
  try { payload = JSON.parse(raw.toString('utf8')); }
  catch { return reply('Invalid JSON', 400); }
  if (payload?.object !== 'whatsapp_business_account' || !Array.isArray(payload.entry)) {
    return reply('Unsupported event', 400);
  }

  // Initial connectivity validation only. No message bodies or contact data
  // are logged or stored; no messages are sent and inbox behavior is unchanged.
  let messages = 0;
  let statuses = 0;
  for (const entry of payload.entry) {
    for (const change of Array.isArray(entry?.changes) ? entry.changes : []) {
      if (change?.field !== 'messages') continue;
      const value = change.value;
      messages += Array.isArray(value?.messages) ? value.messages.length : 0;
      statuses += Array.isArray(value?.statuses) ? value.statuses.length : 0;
    }
  }
  console.info('WhatsApp webhook: verified event', { messages, statuses });
  return reply('EVENT_RECEIVED');
}
