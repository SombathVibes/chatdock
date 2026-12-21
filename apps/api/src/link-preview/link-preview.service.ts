import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';
import { createGunzip, createBrotliDecompress, createInflate } from 'node:zlib';
import type { Readable } from 'node:stream';

export interface LinkPreview {
  url: string;
  title: string | null;
  description: string | null;
  image: string | null;
  siteName: string | null;
  favicon: string | null;
}

const MAX_HTML = 1536 * 1024; // only the <head> matters (YouTube puts its tags ~850KB in); stop after this
const TIMEOUT_MS = 5000;
const MAX_REDIRECTS = 4;
const CACHE_TTL = 6 * 60 * 60 * 1000;
const FAIL_TTL = 10 * 60 * 1000;
const CACHE_MAX = 1000;

/**
 * Addresses a link preview must never reach: this machine, the local network, cloud metadata, etc.
 * Without this, a chat message with http://127.0.0.1:5434 or http://192.168.x.x could make the
 * server probe its own network (SSRF).
 */
const blocked4 = new BlockList();
const blocked6 = new BlockList();
for (const [net, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) blocked4.addSubnet(net, prefix, 'ipv4');
for (const [net, prefix] of [
  ['::', 128], ['::1', 128], ['64:ff9b::', 96], ['100::', 64], ['2001:db8::', 32],
  ['fc00::', 7], ['fe80::', 10], ['ff00::', 8],
] as const) blocked6.addSubnet(net, prefix, 'ipv6');
// (Kept as two lists: Node's BlockList matches IPv4 addresses against ::ffff:0:0/96 rules.)

function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (!family) return false;
  if (family === 4) return !blocked4.check(address, 'ipv4');
  // IPv4 written as IPv6 (::ffff:127.0.0.1): judge the IPv4 part.
  const mapped = address.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i)?.[1];
  if (mapped) return !blocked4.check(mapped, 'ipv4');
  if (/^::ffff:/i.test(address)) return false;
  return !blocked6.check(address, 'ipv6');
}

/** DNS lookup that refuses private addresses. Used for the real connection, so DNS tricks can't swap the IP later. */
const safeLookup: LookupFunction = (hostname, options, callback) => {
  dnsLookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err, '', 0);
    const list = (addresses as unknown as LookupAddress[]).filter((a) => isPublicAddress(a.address));
    if (list.length === 0) return callback(new Error('blocked address'), '', 0);
    if ((options as { all?: boolean }).all) return (callback as unknown as (e: null, a: LookupAddress[]) => void)(null, list);
    callback(null, list[0].address, list[0].family);
  });
};

function checkUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new BadRequestException('Invalid URL');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new BadRequestException('Only http(s) links');
  if (url.username || url.password) throw new BadRequestException('Invalid URL');
  if (url.port && url.port !== '80' && url.port !== '443') throw new BadRequestException('Port not allowed');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (isIP(host) && !isPublicAddress(host)) throw new BadRequestException('Address not allowed');
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new BadRequestException('Address not allowed');
  }
  return url;
}

interface Fetched {
  url: URL;
  status: number;
  location?: string;
  contentType: string;
  body: string;
}

function fetchOnce(url: URL): Promise<Fetched> {
  return new Promise((resolve, reject) => {
    const lib = url.protocol === 'https:' ? https : http;
    const req = lib.request(
      url,
      {
        method: 'GET',
        lookup: safeLookup,
        timeout: TIMEOUT_MS,
        headers: {
          // Many sites only return preview tags to known link-preview bots.
          'User-Agent': 'Mozilla/5.0 (compatible; DLChatLinkPreview/1.0; TelegramBot like TwitterBot)',
          Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5',
          'Accept-Language': 'en,km;q=0.8',
          'Accept-Encoding': 'gzip, deflate, br',
        },
      },
      (res) => {
        const status = res.statusCode ?? 0;
        const contentType = String(res.headers['content-type'] ?? '');
        if (status >= 300 && status < 400 && res.headers.location) {
          res.resume();
          return resolve({ url, status, location: res.headers.location, contentType, body: '' });
        }
        if (!/text\/html|application\/xhtml/i.test(contentType)) {
          res.destroy();
          return resolve({ url, status, contentType, body: '' });
        }
        const encoding = String(res.headers['content-encoding'] ?? '').toLowerCase();
        let stream: Readable = res;
        if (encoding === 'gzip') stream = res.pipe(createGunzip());
        else if (encoding === 'br') stream = res.pipe(createBrotliDecompress());
        else if (encoding === 'deflate') stream = res.pipe(createInflate());

        const chunks: Buffer[] = [];
        let size = 0;
        const finish = () => resolve({ url, status, contentType, body: Buffer.concat(chunks).toString('utf8') });
        stream.on('data', (chunk: Buffer) => {
          chunks.push(chunk);
          size += chunk.length;
          // Enough to read the <head>: stop early.
          if (size >= MAX_HTML || chunk.includes('</head>')) {
            res.destroy();
            finish();
          }
        });
        stream.on('end', finish);
        stream.on('error', (e) => (size > 0 ? finish() : reject(e)));
      },
    );
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    req.end();
  });
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
function decode(s: string): string {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&([a-z]+);/gi, (m, n) => ENTITIES[n.toLowerCase()] ?? m)
    .replace(/\s+/g, ' ')
    .trim();
}

function attr(tag: string, name: string): string | null {
  const m = tag.match(new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i'));
  return m ? (m[2] ?? m[3] ?? m[4] ?? null) : null;
}

function parse(html: string, pageUrl: URL): Omit<LinkPreview, 'url'> {
  const head = html.slice(0, MAX_HTML);
  const meta = new Map<string, string>();
  for (const tag of head.match(/<meta\b[^>]*>/gi) ?? []) {
    const key = (attr(tag, 'property') ?? attr(tag, 'name') ?? attr(tag, 'itemprop'))?.toLowerCase();
    const content = attr(tag, 'content');
    if (key && content && !meta.has(key)) meta.set(key, decode(content));
  }
  const titleTag = head.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1];

  const absolute = (value: string | null | undefined) => {
    if (!value) return null;
    try {
      const u = new URL(value, pageUrl);
      return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : null;
    } catch {
      return null;
    }
  };

  let favicon: string | null = null;
  for (const tag of head.match(/<link\b[^>]*>/gi) ?? []) {
    const rel = attr(tag, 'rel')?.toLowerCase() ?? '';
    if (/\bicon\b/.test(rel)) {
      favicon = absolute(attr(tag, 'href') ? decode(attr(tag, 'href')!) : null);
      if (rel.includes('apple-touch-icon')) break;
    }
  }

  const clip = (s: string | null | undefined, n: number) => (s ? (s.length > n ? `${s.slice(0, n - 1)}…` : s) : null);
  return {
    title: clip(meta.get('og:title') ?? meta.get('twitter:title') ?? (titleTag ? decode(titleTag) : null), 200),
    description: clip(meta.get('og:description') ?? meta.get('twitter:description') ?? meta.get('description'), 300),
    image: absolute(meta.get('og:image:secure_url') ?? meta.get('og:image') ?? meta.get('twitter:image') ?? meta.get('twitter:image:src')),
    siteName: clip(meta.get('og:site_name') ?? meta.get('application-name') ?? pageUrl.hostname.replace(/^www\./, ''), 80),
    favicon: favicon ?? new URL('/favicon.ico', pageUrl).toString(),
  };
}

@Injectable()
export class LinkPreviewService {
  private readonly logger = new Logger(LinkPreviewService.name);
  private cache = new Map<string, { at: number; ttl: number; value: Promise<LinkPreview | null> }>();

  get(raw: string): Promise<LinkPreview | null> {
    const url = checkUrl(raw.trim());
    const key = url.toString();
    const hit = this.cache.get(key);
    if (hit && Date.now() - hit.at < hit.ttl) {
      // Refresh LRU position.
      this.cache.delete(key);
      this.cache.set(key, hit);
      return hit.value;
    }

    const entry = { at: Date.now(), ttl: CACHE_TTL, value: Promise.resolve<LinkPreview | null>(null) };
    entry.value = this.load(url)
      .catch((err: Error) => {
        this.logger.warn(`Preview failed for ${url.hostname}: ${err.message}`);
        return null;
      })
      .then((v) => {
      if (!v) entry.ttl = FAIL_TTL;
      return v;
    });
    this.cache.set(key, entry);
    if (this.cache.size > CACHE_MAX) this.cache.delete(this.cache.keys().next().value!);
    return entry.value;
  }

  private async load(start: URL): Promise<LinkPreview | null> {
    let url = start;
    for (let i = 0; i <= MAX_REDIRECTS; i++) {
      const res = await fetchOnce(url);
      if (res.location) {
        url = checkUrl(new URL(res.location, url).toString());
        continue;
      }
      if (res.status >= 400 || !res.body) return null;
      const data = parse(res.body, url);
      if (!data.title && !data.description && !data.image) return null;
      return { url: start.toString(), ...data };
    }
    return null;
  }
}
