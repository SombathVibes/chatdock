import { DurableObject } from 'cloudflare:workers';

// Two jobs the API cannot do on Vercel:
//  1. keep browser connections open for live updates   GET /live, POST /emit, POST /kick
//  2. store files, and take uploads over Vercel's 4.5 MB limit   GET|PUT /files/<id>
//
// Only the API knows EDGE_SECRET. Browsers get short-lived signed links from the API.

/** Workers KV's largest value. */
const MAX_FILE = 25 * 1024 * 1024;
/** Uploads waiting to be sent are deleted after an hour. */
const UPLOAD_TTL = 3600;
/** Open connections are closed after this, so the browser reconnects with a fresh login check. */
const SOCKET_MAX_AGE = 12 * 60 * 60 * 1000;
const FILE_ID = /^(up-)?[0-9a-f-]{36}\.([a-z0-9]{2,4})$/;

const TYPES = {
  jpg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  mp4: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  mp3: 'audio/mpeg',
  ogg: 'audio/ogg',
  wav: 'audio/wav',
  pdf: 'application/pdf',
};

const enc = new TextEncoder();
const hmacKey = (secret) =>
  crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);

/** Checks `?exp=…&sig=…` made by the API (see edge.service.ts). */
async function signed(secret, method, url) {
  const exp = url.searchParams.get('exp') ?? '';
  const sig = url.searchParams.get('sig') ?? '';
  if (!/^\d+$/.test(exp) || Number(exp) < Date.now() / 1000 || !/^[0-9a-f]{64}$/.test(sig)) return false;
  const bytes = Uint8Array.from(sig.match(/../g), (h) => parseInt(h, 16));
  const who = url.searchParams.get('who') ?? '';
  return crypto.subtle.verify('HMAC', await hmacKey(secret), bytes, enc.encode(`${method}\n${url.pathname}\n${who}\n${exp}`));
}

async function fromApi(secret, request) {
  const digest = (s) => crypto.subtle.digest('SHA-256', enc.encode(s));
  const [a, b] = await Promise.all([digest(request.headers.get('authorization') ?? ''), digest(`Bearer ${secret}`)]);
  return crypto.subtle.timingSafeEqual(a, b);
}

function cors(env) {
  return {
    'Access-Control-Allow-Origin': env.WEB_ORIGIN ?? 'http://localhost:3000',
    'Access-Control-Allow-Methods': 'GET, PUT',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

export default {
  async fetch(request, env) {
    if (!env.EDGE_SECRET) return new Response('EDGE_SECRET is not set', { status: 500 });
    const url = new URL(request.url);
    // Each team has its own object, so its events can only reach its own browsers.
    const live = (team) => env.LIVE.get(env.LIVE.idFromName(team ? `team:${team}` : 'inbox'));

    if (url.pathname === '/health') return Response.json({ ok: true });

    if (url.pathname === '/live') {
      if (request.headers.get('upgrade') !== 'websocket') return new Response('Expected a WebSocket', { status: 426 });
      if (request.headers.get('origin') !== (env.WEB_ORIGIN ?? 'http://localhost:3000'))
        return new Response('Forbidden', { status: 403 });
      if (!(await signed(env.EDGE_SECRET, 'GET', url))) return new Response('Forbidden', { status: 403 });
      return live(url.searchParams.get('who')?.split('.')[2]).fetch(request);
    }

    if (request.method === 'POST' && (url.pathname === '/emit' || url.pathname === '/kick')) {
      if (!(await fromApi(env.EDGE_SECRET, request))) return new Response('Forbidden', { status: 403 });
      const room = live(url.searchParams.get('team'));
      if (url.pathname === '/emit') await room.emit(await request.text());
      else await room.kick(await request.json());
      return new Response(null, { status: 204 });
    }

    const id = url.pathname.match(/^\/files\/([^/]+)$/)?.[1];
    if (id && FILE_ID.test(id)) {
      if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(env) });
      if (!(await signed(env.EDGE_SECRET, request.method, url)))
        return new Response('Forbidden', { status: 403, headers: cors(env) });
      if (request.method === 'PUT') return putFile(request, env, id);
      if (request.method === 'GET') return getFile(request, env, id);
    }
    return new Response('Not found', { status: 404 });
  },
};

async function putFile(request, env, id) {
  const size = Number(request.headers.get('content-length'));
  if (!size || !request.body) return new Response('Empty file', { status: 411, headers: cors(env) });
  if (size > MAX_FILE) return new Response('File too large', { status: 413, headers: cors(env) });
  await env.FILES.put(id, request.body, id.startsWith('up-') ? { expirationTtl: UPLOAD_TTL } : {});
  return new Response(null, { status: 204, headers: cors(env) });
}

async function getFile(request, env, id) {
  const body = await env.FILES.get(id, 'arrayBuffer');
  if (!body) return new Response('Not found', { status: 404, headers: cors(env) });
  const headers = {
    ...cors(env),
    'Content-Type': TYPES[id.split('.').pop()] ?? 'application/octet-stream',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': 'sandbox',
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'private, max-age=3600',
  };
  // Audio and video players ask for parts of the file to seek.
  const range = request.headers.get('range')?.match(/^bytes=(\d*)-(\d*)$/);
  if (range && (range[1] || range[2])) {
    const size = body.byteLength;
    const start = range[1] ? Number(range[1]) : Math.max(size - Number(range[2]), 0);
    const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    if (start >= size || start > end)
      return new Response(null, { status: 416, headers: { ...headers, 'Content-Range': `bytes */${size}` } });
    return new Response(body.slice(start, end + 1), {
      status: 206,
      headers: { ...headers, 'Content-Range': `bytes ${start}-${end}/${size}` },
    });
  }
  return new Response(body, { headers });
}

/** Close a connection. Browsers can take long to notice a close, so say it in a message first. */
function end(ws, code) {
  ws.send(JSON.stringify({ event: 'live:end', payload: { code } }));
  ws.close(code);
}

/** Holds one team's open inboxes. It sleeps between messages (hibernation), so idle connections cost nothing. */
export class Live extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    // Answered without waking the object.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  async fetch(request) {
    // Already checked by the worker: who = "<user id>.<session hash>.<team id>".
    const [userId, tokenHash] = (new URL(request.url).searchParams.get('who') ?? '').split('.');
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server, [`u:${userId}`, `s:${tokenHash}`]);
    server.serializeAttachment({ at: Date.now() });
    return new Response(null, { status: 101, webSocket: client });
  }

  /** Send an event (already JSON) to every open inbox. */
  async emit(message) {
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(message);
        if (Date.now() - (ws.deserializeAttachment()?.at ?? 0) > SOCKET_MAX_AGE) end(ws, 4000);
      } catch {
        // Closed in the meantime.
      }
    }
  }

  /** Logout, password change or a disabled account closes those connections. */
  async kick({ userId, tokenHash }) {
    for (const ws of this.ctx.getWebSockets(userId ? `u:${userId}` : `s:${tokenHash}`)) {
      try {
        end(ws, 4001);
      } catch {}
    }
  }

  async webSocketMessage() {}

  async webSocketClose(ws, code) {
    try {
      ws.close(code === 1005 || code === 1006 ? 1000 : code);
    } catch {}
  }
}
