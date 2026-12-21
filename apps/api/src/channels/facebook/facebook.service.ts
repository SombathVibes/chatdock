import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import type { MessageMeta, MessageType } from '../../db/schema.js';
import { decrypt, encrypt, hasEncryptionKey } from '../../common/secret-box.js';
import { InboxService } from '../../inbox/inbox.service.js';
import { MediaStore } from '../../media/media-store.js';
import type { Attachment, MessagingEvent, WebhookBody } from './facebook.types.js';

const GRAPH = `${process.env.FACEBOOK_GRAPH_URL ?? 'https://graph.facebook.com'}/${process.env.FACEBOOK_GRAPH_VERSION ?? 'v23.0'}`;
/** Messenger's attachment limit. */
const MAX_FILE = 25 * 1024 * 1024;
/** Attachment links in webhooks point at Facebook's own file servers. */
const FB_HOST = /(^|\.)(fbcdn\.net|fbsbx\.com|facebook\.com|fbcdn\.com|cdninstagram\.com)$/i;
/** The big thumbs-up ("like") button in Messenger. */
const LIKE_STICKERS = new Set([369239263222822, 369239343222814, 369239383222810]);

interface Page {
  id: string;
  name: string;
  token: string;
  channelId: string;
  /** 'login': connected with the button (token saved, encrypted, in the database). 'env': FACEBOOK_PAGE_TOKEN. */
  source: 'login' | 'env';
}

/** Asked for when connecting Pages with Facebook Login. */
export const LOGIN_SCOPES = [
  'pages_show_list',
  'pages_messaging',
  'pages_manage_metadata',
  'pages_read_engagement',
  // Pages owned by a Business portfolio are only listed with this.
  'business_management',
];

/** A Graph API error, with Facebook's error code so callers can explain it. */
export class FacebookError extends Error {
  constructor(
    message: string,
    readonly code?: number,
    readonly subcode?: number,
  ) {
    super(message);
  }

  /** The customer last wrote more than 24 hours ago (Messenger's reply window). */
  get outsideWindow() {
    return this.subcode === 2018278 || (this.code === 10 && /24 hour|window/i.test(this.message));
  }
}

/**
 * Facebook Page channel (Messenger). Facebook pushes messages to our webhook,
 * so the API needs a public HTTPS address (ngrok while testing).
 *
 * Settings (apps/api/.env): FACEBOOK_APP_ID, FACEBOOK_APP_SECRET, FACEBOOK_VERIFY_TOKEN,
 * TOKEN_ENCRYPTION_KEY. Pages are connected with the "Connect Facebook Pages" button
 * (Facebook Login); FACEBOOK_PAGE_TOKEN (comma-separated) still works as a fallback.
 */
@Injectable()
export class FacebookService implements OnApplicationBootstrap {
  private readonly logger = new Logger(FacebookService.name);
  private readonly pages = new Map<string, Page>();
  private readonly names = new Map<string, string>();
  private appSecret?: string;
  private verifyToken?: string;
  private appId?: string;

  constructor(
    private readonly inbox: InboxService,
    private readonly media: MediaStore,
  ) {}

  get enabled() {
    return this.pages.size > 0;
  }

  status() {
    return {
      webhookReady: Boolean(this.appSecret && this.verifyToken),
      appIdSet: Boolean(this.appId),
      /** The "Connect Facebook Pages" button can be used. */
      loginReady: Boolean(this.appId && this.appSecret && this.verifyToken && hasEncryptionKey()),
      pages: [...this.pages.values()].map((p) => ({ id: p.id, name: p.name, source: p.source })),
    };
  }

  async onApplicationBootstrap() {
    this.appSecret = process.env.FACEBOOK_APP_SECRET?.trim() || undefined;
    this.verifyToken = process.env.FACEBOOK_VERIFY_TOKEN?.trim() || undefined;
    this.appId = process.env.FACEBOOK_APP_ID?.trim() || undefined;
    const tokens = (process.env.FACEBOOK_PAGE_TOKEN ?? '')
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);

    if (!this.appSecret || !this.verifyToken) {
      this.logger.warn('Facebook disabled: set FACEBOOK_APP_ID, FACEBOOK_APP_SECRET and FACEBOOK_VERIFY_TOKEN.');
      return;
    }

    // Pages connected with the button: tokens are in the database.
    for (const row of await this.inbox.channelsOfType('facebook')) {
      const sealed = row.config?.token;
      if (typeof sealed !== 'string') continue;
      try {
        this.pages.set(row.externalId, { id: row.externalId, name: row.name, token: decrypt(sealed), channelId: row.id, source: 'login' });
      } catch (err) {
        this.logger.error(`Could not read the saved token of "${row.name}" (was TOKEN_ENCRYPTION_KEY changed?): ${(err as Error).message}`);
      }
    }

    // Fallback: tokens pasted into .env.
    for (const token of tokens) {
      try {
        const me = await this.identify(token);
        if (this.pages.has(me.id)) continue; // already connected with the button
        const channel = await this.inbox.upsertChannel({ type: 'facebook', externalId: me.id, name: me.name });
        this.pages.set(me.id, { id: me.id, name: me.name, token, channelId: channel.id, source: 'env' });
        await this.subscribe(me.id, token);
      } catch (err) {
        this.logger.error(`Facebook Page token rejected (check FACEBOOK_PAGE_TOKEN): ${(err as Error).message}`);
      }
    }

    const names = [...this.pages.values()].map((p) => p.name);
    if (names.length) this.logger.log(`Facebook Pages connected: ${names.join(', ')}`);
    else this.logger.log('No Facebook Pages connected yet: use "Connect Facebook Pages" in the inbox.');
  }

  /** Facebook's login page, asking for the Page permissions DL Chat needs. */
  loginUrl(state: string, redirectUri: string) {
    const version = process.env.FACEBOOK_GRAPH_VERSION ?? 'v23.0';
    const params = new URLSearchParams({ client_id: this.appId ?? '', redirect_uri: redirectUri, state, response_type: 'code' });
    // "Facebook Login for Business" apps use a saved configuration instead of a scope list.
    const configId = process.env.FACEBOOK_LOGIN_CONFIG_ID?.trim();
    if (configId) {
      params.set('config_id', configId);
      params.set('override_default_response_type', 'true');
    } else {
      params.set('scope', LOGIN_SCOPES.join(','));
    }
    return `https://www.facebook.com/${version}/dialog/oauth?${params}`;
  }

  /**
   * After Facebook Login: trade the code for a lasting user token, then save the token of
   * every Page the person picked and link each Page to our webhook.
   */
  async completeLogin(code: string, redirectUri: string) {
    if (!this.appId || !this.appSecret) throw new FacebookError('FACEBOOK_APP_ID and FACEBOOK_APP_SECRET are not set.');
    const oauth = async (params: Record<string, string>) => {
      const url = new URL(`${GRAPH}/oauth/access_token`);
      for (const [k, v] of Object.entries({ client_id: this.appId!, client_secret: this.appSecret!, ...params })) url.searchParams.set(k, v);
      const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
      const data = (await res.json().catch(() => ({}))) as { access_token?: string; error?: { message?: string; code?: number } };
      if (!data.access_token) throw new FacebookError(data.error?.message ?? `HTTP ${res.status}`, data.error?.code);
      return data.access_token;
    };

    const shortToken = await oauth({ code, redirect_uri: redirectUri });
    // Page tokens made from a long-lived user token never expire.
    const userToken = await oauth({ grant_type: 'fb_exchange_token', fb_exchange_token: shortToken });

    const perms = await this.graph<{ data: { permission: string; status: string }[] }>('/me/permissions', userToken);
    const granted = new Set(perms.data.filter((p) => p.status === 'granted').map((p) => p.permission));
    const missing = ['pages_show_list', 'pages_messaging', 'pages_manage_metadata'].filter((p) => !granted.has(p));
    if (missing.length) {
      throw new FacebookError(`Facebook did not give these permissions: ${missing.join(', ')}. Connect again and allow all of them.`);
    }

    const pages: { id: string; name: string; access_token: string }[] = [];
    let next: string | undefined = '/me/accounts?fields=id,name,access_token&limit=100';
    while (next && pages.length < 1000) {
      const res: { data: typeof pages; paging?: { next?: string } } = await this.graph(next, userToken);
      pages.push(...res.data);
      next = undefined;
      if (res.paging?.next) {
        // The next-page link carries the token in the URL; we send it in the header instead.
        const u = new URL(res.paging.next);
        u.searchParams.delete('access_token');
        u.searchParams.delete('appsecret_proof');
        next = u.pathname.replace(/^\/v[\d.]+/, '') + u.search;
      }
    }
    if (!pages.length) throw new FacebookError('No Pages were shared. Connect again and tick the Pages you want in the Facebook window.');

    const connected: string[] = [];
    const failed: string[] = [];
    for (const p of pages) {
      try {
        const channel = await this.inbox.upsertChannel({
          type: 'facebook',
          externalId: p.id,
          name: p.name,
          config: { token: encrypt(p.access_token), connectedAt: new Date().toISOString() },
        });
        this.pages.set(p.id, { id: p.id, name: p.name, token: p.access_token, channelId: channel.id, source: 'login' });
        await this.subscribe(p.id, p.access_token, true);
        connected.push(p.name);
      } catch (err) {
        this.logger.error(`Could not connect Page "${p.name}": ${(err as Error).message}`);
        failed.push(p.name);
      }
    }
    this.logger.log(`Facebook Pages connected with Facebook Login: ${connected.join(', ') || 'none'}`);
    return { connected, failed };
  }

  /** Stop receiving a Page's messages. Its chat history stays in the inbox. */
  async disconnect(pageId: string) {
    const page = this.pages.get(pageId);
    if (!page) return;
    await this.graph(`/${pageId}/subscribed_apps`, page.token, { method: 'DELETE' }).catch((err: Error) =>
      this.logger.warn(`Could not unlink Page "${page.name}" from the webhook: ${err.message}`),
    );
    if (page.source === 'login') await this.inbox.setChannelConfig(page.channelId, {});
    this.pages.delete(pageId);
    this.logger.log(`Facebook Page "${page.name}" disconnected`);
  }

  /**
   * Which Page a token belongs to. Reading the Page's name needs pages_read_engagement,
   * which tokens from the Messenger settings often lack, so fall back to asking with the
   * app's own keys (debug_token), which needs no Page permission.
   */
  private async identify(token: string): Promise<{ id: string; name: string }> {
    let info: { is_valid?: boolean; profile_id?: string; scopes?: string[]; type?: string } | undefined;
    if (this.appId && this.appSecret) {
      const appToken = `${this.appId}|${this.appSecret}`;
      const res = await this.graph<{ data: NonNullable<typeof info> }>(
        `/debug_token?input_token=${encodeURIComponent(token)}`,
        appToken,
      );
      info = res.data;
      if (!info.is_valid) throw new FacebookError('The Page token is not valid (expired or revoked). Generate a new one.');
      if (info.type && info.type !== 'PAGE') throw new FacebookError(`This is a ${info.type} token, not a Page token.`);
      const missing = ['pages_messaging', 'pages_manage_metadata'].filter((p) => !info?.scopes?.includes(p));
      if (missing.length) this.logger.warn(`The Page token is missing permissions: ${missing.join(', ')}`);
    }

    try {
      return await this.graph<{ id: string; name: string }>('/me?fields=id,name', token);
    } catch (err) {
      if (!info?.profile_id) throw err;
      this.logger.warn(
        "Could not read the Page's name (needs pages_read_engagement). Set FACEBOOK_PAGE_NAME in .env to show its name.",
      );
      return { id: info.profile_id, name: process.env.FACEBOOK_PAGE_NAME?.trim() || 'Facebook Page' };
    }
  }

  /** Ask Facebook to send this Page's messages to our app's webhook. */
  private async subscribe(pageId: string, token: string, strict = false) {
    try {
      await this.graph(`/${pageId}/subscribed_apps?subscribed_fields=messages,messaging_postbacks,message_echoes`, token, {
        method: 'POST',
      });
    } catch (err) {
      if (strict) throw err;
      this.logger.warn(
        `Could not subscribe the Page to webhooks automatically (${(err as Error).message}). ` +
          'Subscribe it in the Meta app dashboard → Messenger → Webhooks.',
      );
    }
  }

  /** GET /webhooks/facebook: Facebook checks the token we gave it in the dashboard. */
  checkVerifyToken(token: string | undefined) {
    if (!this.verifyToken || !token) return false;
    const a = createHash('sha256').update(token).digest();
    const b = createHash('sha256').update(this.verifyToken).digest();
    return timingSafeEqual(a, b);
  }

  /** Every webhook is signed with the app secret; anything else is not from Facebook. */
  verifySignature(raw: Buffer | undefined, header: string | undefined) {
    if (!this.appSecret || !raw || !header?.startsWith('sha256=')) return false;
    const expected = createHmac('sha256', this.appSecret).update(raw).digest();
    const given = Buffer.from(header.slice(7), 'hex');
    return given.length === expected.length && timingSafeEqual(given, expected);
  }

  async handleWebhook(body: WebhookBody) {
    if (body.object !== 'page') return;
    for (const entry of body.entry ?? []) {
      for (const event of entry.messaging ?? []) {
        try {
          await this.handleEvent(event);
        } catch (err) {
          this.logger.error(`Facebook event failed: ${(err as Error).message}`, (err as Error).stack);
        }
      }
    }
  }

  private async handleEvent(event: MessagingEvent) {
    // Echoes are messages the Page sent (from our inbox or from Meta Business Suite).
    const echo = Boolean(event.message?.is_echo);
    const page = this.pages.get(echo ? event.sender.id : event.recipient.id);
    if (!page) return;
    const psid = echo ? event.recipient.id : event.sender.id;

    // Our own replies are already saved when we send them.
    if (echo && this.appId && String(event.message?.app_id) === this.appId) return;

    const sentAt = new Date(event.timestamp || Date.now());
    const name = await this.profileName(psid, page);
    const base = {
      channelId: page.channelId,
      direction: echo ? ('out' as const) : ('in' as const),
      conversation: { externalId: psid, type: 'private' as const, title: name },
      contact: echo ? undefined : { externalId: psid, name },
    };

    if (event.postback) {
      // A button the customer tapped (e.g. "Get Started").
      await this.inbox.ingestIncoming({
        ...base,
        message: {
          externalId: event.postback.mid ?? `postback:${psid}:${event.timestamp}`,
          type: event.postback.title === 'Get Started' ? 'system' : 'text',
          text: event.postback.title === 'Get Started' ? `${name} started a chat` : (event.postback.title ?? event.postback.payload ?? ''),
          sentAt,
        },
      });
      return;
    }

    const msg = event.message;
    if (!msg) return;

    const attachments = msg.attachments ?? [];
    if (!attachments.length) {
      if (!msg.text) return;
      await this.inbox.ingestIncoming({ ...base, message: { externalId: msg.mid, type: 'text', text: msg.text, sentAt } });
      return;
    }

    // One inbox message per attachment; the text (rare with attachments) goes on the first.
    for (const [i, attachment] of attachments.entries()) {
      const parts = await this.describe(attachment, msg.sticker_id);
      await this.inbox.ingestIncoming({
        ...base,
        message: {
          externalId: i === 0 ? msg.mid : `${msg.mid}:${i}`,
          ...parts,
          text: i === 0 && msg.text ? msg.text : parts.text,
          sentAt,
        },
      });
    }
  }

  private async describe(
    a: Attachment,
    stickerId?: number,
  ): Promise<{ type: MessageType; text?: string | null; mediaRef?: string | null; meta?: MessageMeta | null }> {
    const url = a.payload?.url ?? a.url;
    switch (a.type) {
      case 'image': {
        const sticker = a.payload?.sticker_id ?? stickerId;
        if (sticker && LIKE_STICKERS.has(sticker)) return { type: 'text', text: '👍' };
        const mediaRef = await this.download(url);
        if (sticker) return { type: 'sticker', mediaRef, meta: { stickerFormat: 'static' } };
        return { type: 'photo', mediaRef, text: mediaRef ? null : '🖼️ Photo (could not be downloaded)' };
      }
      case 'video':
        return { type: 'video', mediaRef: await this.download(url) };
      case 'audio':
        return { type: 'voice', mediaRef: await this.download(url) };
      case 'file': {
        const mediaRef = await this.download(url);
        return { type: 'file', mediaRef, meta: { fileName: fileNameFrom(url) } };
      }
      case 'location': {
        const c = a.payload?.coordinates;
        if (!c) return { type: 'other', text: '[location]' };
        return { type: 'location', text: a.title ?? null, meta: { latitude: c.lat, longitude: c.long, title: a.title } };
      }
      case 'fallback':
      default: {
        // Shared links, posts and reels arrive as a title + URL.
        const title = a.payload?.title ?? a.title;
        const text = [title, url].filter(Boolean).join('\n');
        return { type: text ? 'text' : 'other', text: text || `[${a.type}]` };
      }
    }
  }

  /** Copy an attachment to our own storage: Facebook's links stop working after a few days. */
  private async download(url: string | undefined) {
    if (!url) return null;
    try {
      const u = new URL(url);
      if (u.protocol !== 'https:' || !FB_HOST.test(u.hostname)) throw new Error(`unexpected host ${u.hostname}`);
      const res = await fetch(u, { signal: AbortSignal.timeout(30_000), redirect: 'follow' });
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
      if (Number(res.headers.get('content-length') ?? 0) > MAX_FILE) throw new Error('file too large');

      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of res.body) {
        size += chunk.length;
        if (size > MAX_FILE) throw new Error('file too large');
        chunks.push(Buffer.from(chunk));
      }
      return await this.media.save(Buffer.concat(chunks), res.headers.get('content-type') ?? 'application/octet-stream');
    } catch (err) {
      this.logger.warn(`Could not download a Facebook attachment: ${(err as Error).message}`);
      return null;
    }
  }

  /** The customer's name, looked up once per person. */
  private async profileName(psid: string, page: Page) {
    const cached = this.names.get(psid);
    if (cached) return cached;
    let name = 'Facebook user';
    try {
      const p = await this.graph<{ name?: string; first_name?: string; last_name?: string }>(
        `/${psid}?fields=name,first_name,last_name`,
        page.token,
      );
      name = p.name || [p.first_name, p.last_name].filter(Boolean).join(' ') || name;
      if (this.names.size > 5000) this.names.clear();
      this.names.set(psid, name);
    } catch (err) {
      // Usually missing permission or Advanced Access; not fatal.
      this.logger.warn(`Could not load a Facebook user's name: ${(err as Error).message}`);
    }
    return name;
  }

  private page(pageId: string) {
    const page = this.pages.get(pageId);
    if (!page) throw new FacebookError('This Facebook Page is not connected. Check FACEBOOK_PAGE_TOKEN and restart the API.');
    return page;
  }

  async sendText(pageId: string, psid: string, text: string) {
    const page = this.page(pageId);
    const res = await this.graph<{ message_id: string }>('/me/messages', page.token, {
      method: 'POST',
      json: { recipient: { id: psid }, messaging_type: 'RESPONSE', message: { text } },
    });
    return { externalId: res.message_id, sentAt: new Date() };
  }

  /** Upload a file and send it. Messenger has no captions: callers send text separately. */
  async sendAttachment(pageId: string, psid: string, file: Buffer, fileName: string, mime: string) {
    const page = this.page(pageId);
    const kind: 'image' | 'video' | 'audio' | 'file' = /^image\/(jpeg|png|gif)$/.test(mime)
      ? 'image'
      : mime.startsWith('video/')
        ? 'video'
        : mime.startsWith('audio/')
          ? 'audio'
          : 'file';

    const form = new FormData();
    form.set('recipient', JSON.stringify({ id: psid }));
    form.set('messaging_type', 'RESPONSE');
    form.set('message', JSON.stringify({ attachment: { type: kind, payload: { is_reusable: false } } }));
    form.set('filedata', new Blob([new Uint8Array(file)], { type: mime }), fileName);

    const res = await this.graph<{ message_id: string }>('/me/messages', page.token, { method: 'POST', form });
    return { externalId: res.message_id, sentAt: new Date(), kind };
  }

  private async graph<T = unknown>(
    path: string,
    token: string,
    init: { method?: 'GET' | 'POST' | 'DELETE'; json?: unknown; form?: FormData } = {},
  ): Promise<T> {
    const url = new URL(GRAPH + path);
    // Proves the call comes from our app (needed when "Require App Secret" is on).
    if (this.appSecret) url.searchParams.set('appsecret_proof', createHmac('sha256', this.appSecret).update(token).digest('hex'));

    const res = await fetch(url, {
      method: init.method ?? 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        ...(init.json ? { 'Content-Type': 'application/json' } : {}),
      },
      body: init.json ? JSON.stringify(init.json) : init.form,
      signal: AbortSignal.timeout(60_000),
    });
    const data = (await res.json().catch(() => ({}))) as T & {
      error?: { message?: string; code?: number; error_subcode?: number };
    };
    if (!res.ok || data.error) {
      const e = data.error;
      throw new FacebookError(e?.message ?? `HTTP ${res.status}`, e?.code, e?.error_subcode);
    }
    return data;
  }
}

function fileNameFrom(url: string | undefined) {
  if (!url) return undefined;
  try {
    return decodeURIComponent(new URL(url).pathname.split('/').pop() ?? '') || undefined;
  } catch {
    return undefined;
  }
}
