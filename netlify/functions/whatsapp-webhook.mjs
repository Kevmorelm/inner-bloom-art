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

function getFloresReply(message) {
  if (message?.type === 'interactive' && message.interactive?.type === 'nfm_reply') {
    const responseJson = message.interactive.nfm_reply?.response_json;
    if (typeof responseJson !== 'string') return null;

    let response;
    try {
      response = JSON.parse(responseJson);
    } catch {
      return null;
    }
    if (response?.interes !== 'flores_para_mi') return null;

    return {
      route: 'flores_intro',
      text: [
        '🌷 Flores para Mí es una experiencia online de meditación guiada, reflexión y pintura floral. Clau te guía paso a paso, desde el primer trazo.',
        'Son 7 módulos grabados, casi 6 horas de contenido y un año de acceso. Puedes empezar desde cero y avanzar a tu ritmo.',
        'Mira el video de Clau y conoce el curso: https://innerbloomart.com/flores-para-mi',
        'Puedes escribir PRECIO, MATERIALES, TIEMPO o CLAUDIA según lo que necesites.',
      ].join('\n\n'),
    };
  }

  if (message?.type !== 'text' || typeof message.text?.body !== 'string') return null;
  const query = message.text.body
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z ]/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
  const answers = {
    precio: {
      route: 'flores_price',
      text: '🌷 Flores para Mí cuesta $999 MXN, IVA incluido en México. Puedes inscribirte en Hotmart: https://pay.hotmart.com/K108824508I?off=u3ekk7oq&checkoutMode=10',
    },
    materiales: {
      route: 'flores_materials',
      text: 'Para empezar necesitas acrílicos, pinceles, un lienzo, hojas para practicar, agua y un plato para mezclar. Puedes usar lo que ya tengas. Los materiales se compran por separado. Guía: https://innerbloomart.com/flores-para-mi#materiales',
    },
    tiempo: {
      route: 'flores_time',
      text: 'El curso está grabado. Puedes avanzar a tu ritmo: son casi 6 horas de contenido y tienes un año de acceso.',
    },
    claudia: { route: 'human_handoff', text: null },
  };

  if (/^(cuanto cuesta|cual es el precio)( (el curso|de flores para mi|flores para mi))?$/.test(query)) {
    return answers.precio;
  }
  return Object.hasOwn(answers, query) ? answers[query] : null;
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

  // Validate routing from signed events before enabling outbound replies.
  // Log only the route counts.
  let messages = 0;
  let statuses = 0;
  const routes = {};
  for (const entry of payload.entry) {
    for (const change of Array.isArray(entry?.changes) ? entry.changes : []) {
      if (change?.field !== 'messages') continue;
      const value = change.value;
      const incoming = Array.isArray(value?.messages) ? value.messages : [];
      messages += incoming.length;
      for (const message of incoming) {
        const answer = getFloresReply(message);
        if (answer) routes[answer.route] = (routes[answer.route] ?? 0) + 1;
      }
      statuses += Array.isArray(value?.statuses) ? value.statuses.length : 0;
    }
  }
  console.info('WhatsApp webhook: verified event', { messages, statuses, routes });
  return reply('EVENT_RECEIVED');
}
