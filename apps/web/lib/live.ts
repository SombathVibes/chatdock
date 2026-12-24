import { io } from 'socket.io-client';
import { api, ApiError } from './api';

interface LiveOptions {
  /** `again` is true when the connection came back after a break: messages may have been missed. */
  onConnect: (again: boolean) => void;
  onDisconnect: () => void;
  /** Logged out elsewhere, password changed, or account disabled. */
  onAuthRequired: () => void;
  on: Record<string, (payload: never) => void>;
}

/**
 * Live updates. The API says where to connect: its own Socket.IO server, or the
 * Cloudflare worker when the API runs on Vercel. Returns a function that disconnects.
 */
export function connectLive(opts: LiveOptions) {
  let stopped = false;
  let close = () => {};
  let connectedBefore = false;
  let retries = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const connected = () => {
    retries = 0;
    opts.onConnect(connectedBefore);
    connectedBefore = true;
  };

  const retry = () => {
    if (stopped) return;
    // 1 s, 2 s, 4 s … up to 30 s, with some randomness so browsers don't all return at once.
    const wait = Math.min(1000 * 2 ** retries++, 30_000) * (0.75 + Math.random() / 2);
    clearTimeout(timer);
    timer = setTimeout(() => void start(), wait);
  };

  const useSocketIo = () => {
    const socket = io({ transports: ['websocket'] });
    socket.on('auth:required', opts.onAuthRequired);
    socket.on('connect', connected);
    socket.on('disconnect', opts.onDisconnect);
    for (const [event, handler] of Object.entries(opts.on)) socket.on(event, handler as (p: unknown) => void);
    close = () => socket.disconnect();
  };

  const useWorker = (url: string) => {
    const ws = new WebSocket(url);
    let alive = Date.now();
    // A laptop waking up can leave a dead connection that never reports closing.
    const ping = setInterval(() => {
      if (Date.now() - alive > 75_000) return ended(4002);
      if (ws.readyState === WebSocket.OPEN) ws.send('ping');
    }, 25_000);
    let done = false;
    const ended = (code: number) => {
      if (done) return;
      done = true;
      clearInterval(ping);
      ws.close();
      if (stopped) return;
      opts.onDisconnect();
      if (code === 4001) opts.onAuthRequired();
      else retry();
    };
    ws.onopen = connected;
    ws.onclose = (e) => ended(e.code);
    ws.onmessage = (e) => {
      alive = Date.now();
      if (e.data === 'pong') return;
      const { event, payload } = JSON.parse(e.data as string) as { event: string; payload: never };
      if (event === 'live:end') return ended((payload as { code: number }).code);
      opts.on[event]?.(payload);
    };
    close = () => ended(1000);
  };

  const start = async () => {
    try {
      // Each address works once, for a few seconds: ask for a new one every time.
      const { url } = await api.live();
      if (stopped) return;
      if (url) useWorker(url);
      else useSocketIo();
    } catch (err) {
      // 401 already sends the browser to the login page.
      if (!(err instanceof ApiError && err.status === 401)) retry();
    }
  };
  void start();

  return () => {
    stopped = true;
    clearTimeout(timer);
    close();
  };
}
