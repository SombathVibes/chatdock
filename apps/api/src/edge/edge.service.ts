import { createHmac, randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { background } from '../common/background.js';

/** Largest file the Cloudflare store takes. */
export const EDGE_MAX_FILE = 25 * 1024 * 1024;

/**
 * The Cloudflare worker (apps/edge): live updates and file storage when the API runs on
 * Vercel. Off when EDGE_URL is empty: then Socket.IO and the local disk are used.
 */
@Injectable()
export class EdgeService {
  private readonly logger = new Logger(EdgeService.name);

  private get url() {
    return process.env.EDGE_URL?.trim().replace(/\/$/, '') || undefined;
  }

  private get secret() {
    const secret = process.env.EDGE_SECRET?.trim();
    if (!secret) throw new Error('EDGE_SECRET is not set');
    return secret;
  }

  get enabled() {
    return Boolean(this.url);
  }

  /** A link that only works for this action, until it expires. */
  private sign(method: 'GET' | 'PUT', path: string, ttlSeconds: number, who = '') {
    const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
    const sig = createHmac('sha256', this.secret).update(`${method}\n${path}\n${who}\n${exp}`).digest('hex');
    return `${this.url}${path}?${new URLSearchParams({ ...(who ? { who } : {}), exp: String(exp), sig })}`;
  }

  /** Address for one browser's live connection; must be used right away. */
  liveUrl(user: { id: string; teamId: string }, tokenHash: string) {
    return this.sign('GET', '/live', 30, `${user.id}.${tokenHash}.${user.teamId}`).replace(/^http/, 'ws');
  }

  emit(teamId: string, event: string, payload: unknown) {
    this.post(`/emit?team=${teamId}`, { event, payload });
  }

  kick(teamId: string, target: { userId?: string; tokenHash?: string }) {
    this.post(`/kick?team=${teamId}`, target);
  }

  private post(path: string, body: unknown) {
    background(
      fetch(`${this.url}${path}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${this.secret}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(10_000),
      })
        .then((res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
        })
        .catch((err: Error) => this.logger.error(`Live update failed (${path}): ${err.message}`)),
    );
  }

  fileUrl(id: string) {
    return this.sign('GET', `/files/${id}`, 3600);
  }

  async saveFile(id: string, body: Buffer) {
    const res = await fetch(this.sign('PUT', `/files/${id}`, 300), {
      method: 'PUT',
      body: new Uint8Array(body),
      signal: AbortSignal.timeout(60_000),
    });
    if (!res.ok) throw new Error(`File store refused the file: HTTP ${res.status}`);
  }

  /** For files too big for Vercel's request limit: the browser uploads here, then sends us the id. */
  newUpload() {
    const id = `up-${randomUUID()}.bin`;
    return { id, url: this.sign('PUT', `/files/${id}`, 600) };
  }

  async readUpload(id: string) {
    if (!/^up-[0-9a-f-]{36}\.bin$/.test(id)) return null;
    const res = await fetch(this.fileUrl(id), { signal: AbortSignal.timeout(60_000) });
    return res.ok ? Buffer.from(await res.arrayBuffer()) : null;
  }
}
