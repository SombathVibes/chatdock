import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { Injectable } from '@nestjs/common';
import { EdgeService } from '../edge/edge.service.js';

const TYPES: Record<string, string> = {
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
  bin: 'application/octet-stream',
};

/** Extension for a content type (falls back to .bin). */
export function extFor(contentType: string) {
  const type = contentType.split(';')[0].trim().toLowerCase();
  if (type === 'image/jpg') return 'jpg';
  return Object.entries(TYPES).find(([, t]) => t === type)?.[0] ?? 'bin';
}

/** Matches ids made by MediaStore.save: a UUID plus a known extension. */
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.([a-z0-9]{2,4})$/;

/**
 * Keeps copies of media (on this server's disk, or in Cloudflare when EDGE_URL is set), for platforms whose file links
 * expire (Facebook) and for files we send that the platform gives no link for.
 * Stored as `mediaRef = "local:<id>"`.
 */
@Injectable()
export class MediaStore {
  private readonly dir = resolve(process.env.MEDIA_DIR ?? 'storage/media');
  private ready?: Promise<unknown>;

  constructor(private readonly edge: EdgeService) {}

  async save(body: Buffer, contentType: string) {
    const id = `${randomUUID()}.${extFor(contentType)}`;
    if (this.edge.enabled) {
      await this.edge.saveFile(id, body);
      return `local:${id}`;
    }
    this.ready ??= mkdir(this.dir, { recursive: true });
    await this.ready;
    await writeFile(join(this.dir, id), body);
    return `local:${id}`;
  }

  /** A temporary link to the file when it is stored in Cloudflare. */
  link(id: string) {
    return this.edge.enabled && ID.test(id) ? this.edge.fileUrl(id) : null;
  }

  async read(id: string) {
    const match = ID.exec(id);
    if (!match) return null;
    try {
      const body = await readFile(join(this.dir, id));
      return { body, contentType: TYPES[match[1]] ?? 'application/octet-stream' };
    } catch {
      return null;
    }
  }
}
