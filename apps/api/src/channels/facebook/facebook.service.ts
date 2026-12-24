import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import type { channels, MessageMeta, MessageType } from '../../db/schema.js';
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

const UNKNOWN_NAME = 'Facebook user';

interface Profile {
  name: string;
  /** Our own copy of the photo ("local:<id>"). */
  avatarUrl: string | null;
}

type ChannelRow = typeof channels.$inferSelect;

interface Page {
  id: string;
  name: string;
  token: string;
  channelId: string;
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
 * so the API needs a public HTTPS address (a Cloudflare tunnel while testing).
 *
 * Settings (apps/api/.env): FACEBOOK_APP_ID, FACEBOOK_APP_SECRET, FACEBOOK_VERIFY_TOKEN,
 * TOKEN_ENCRYPTION_KEY. Pages are connected with the "Connect Facebook Pages" button
 * (Facebook Login); their tokens are saved encrypted in the database.
 */
@Injectable()
export class FacebookService implements OnApplicationBootstrap {
  private readonly logger = new Logger(FacebookService.name);
  private readonly profiles = new Map<string, Profile>();
  private appSecret?: string;
  private verifyToken?: string;
  private appId?: string;

  constructor(
    private readonly inbox: InboxService,
    private readonly media: MediaStore,
  ) {}

  /** The "Connect Facebook Pages" button can be used. */
  get loginReady() {
    return Boolean(this.appId && this.appSecret && this.verifyToken && hasEncryptionKey());
  }

  /** For the "Connect Facebook Pages" screen. */
  async status(teamId: string) {
    const rows = await this.inbox.channelsOfType(teamId, 'facebook');
    return { loginReady: this.loginReady, pages: rows.map((r) => ({ id: r.externalId, name: r.name })) };
  }

  onApplicationBootstrap() {
    this.appSecret = process.env.FACEBOOK_APP_SECRET?.trim() || undefined;
    this.verifyToken = process.env.FACEBOOK_VERIFY_TOKEN?.trim() || undefined;
    this.appId = process.env.FACEBOOK_APP_ID?.trim() || undefined;
    if (!this.appSecret || !this.verifyToken) {
      this.logger.warn('Facebook disabled: set FACEBOOK_APP_ID, FACEBOOK_APP_SECRET and FACEBOOK_VERIFY_TOKEN.');
    }
  }

  /** A connected Page, ready to use: its token is in the database, encrypted. */
  open(row: ChannelRow): Page {
    const sealed = row.config.token;
    if (typeof sealed !== 'string') throw new FacebookError(`The Page "${row.name}" is not connected.`);
    try {
      return { id: row.externalId, name: row.name, token: decrypt(sealed), channelId: row.id };
    } catch (err) {
      this.logger.error(
        `Could not read the token of "${row.name}" (was TOKEN_ENCRYPTION_KEY changed?): ${(err as Error).message}`,
      );
      throw new FacebookError(`The Page "${row.name}" must be connected again.`);
    }
  }

  /** Facebook's login page, asking for the Page permissions ChatDock needs. */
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
  async completeLogin(teamId: string, code: string, redirectUri: string) {
    if (!this.appId || !this.appSecret) throw new FacebookError('FACEBOOK_APP_ID and FACEBOOK_APP_SECRET are not set.');
    const oauth = async (params: Record<string, string>) => {
      const url = new URL(`${GRAPH}/oauth/access_token`);
      for (const [k, v] of Object.entries({ client_id: this.appId!, client_secret: this.appSecret!, ...params }))
        url.searchParams.set(k, v);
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
      throw new FacebookError(
        `Facebook did not give these permissions: ${missing.join(', ')}. Connect again and allow all of them.`,
      );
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
    if (!pages.length)
      throw new FacebookError('No Pages were shared. Connect again and tick the Pages you want in the Facebook window.');

    const connected: string[] = [];
    const failed: string[] = [];
    for (const p of pages) {
      try {
        const used = await this.inbox.activeChannel('facebook', p.id);
        if (used && used.teamId !== teamId) {
          failed.push(`${p.name} (used by another team)`);
          continue;
        }
        await this.inbox.upsertChannel({
          teamId,
          type: 'facebook',
          externalId: p.id,
          name: p.name,
          config: { token: encrypt(p.access_token), connectedAt: new Date().toISOString() },
        });
        await this.subscribe(p.id, p.access_token);
        connected.push(p.name);
      } catch (err) {
        this.logger.error(`Could not connect Page "${p.name}": ${(err as Error).message}`);
        failed.push(p.name);
      }
    }
    this.logger.log(`Facebook Login: ${connected.length} Page(s) connected, ${failed.length} failed`);
    return { connected, failed };
  }

  /** Stop receiving a Page's messages. Its chat history stays in the inbox. */
  async disconnect(teamId: string, pageId: string) {
    const row = await this.inbox.activeChannel('facebook', pageId);
    if (!row || row.teamId !== teamId) return;
    try {
      await this.graph(`/${pageId}/subscribed_apps`, this.open(row).token, { method: 'DELETE' });
    } catch (err) {
      this.logger.warn(`Could not unlink Page "${row.name}" from the webhook: ${(err as Error).message}`);
    }
    await this.inbox.deactivateChannel(row.id);
    this.logger.log(`Facebook Page "${row.name}" disconnected`);
  }

  /** Ask Facebook to send this Page's messages to our app's webhook. */
  private async subscribe(pageId: string, token: string) {
    await this.graph(`/${pageId}/subscribed_apps?subscribed_fields=messages,messaging_postbacks,message_echoes`, token, {
      method: 'POST',
    });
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
    const row = await this.inbox.activeChannel('facebook', echo ? event.sender.id : event.recipient.id);
    if (!row) return;
    const page = this.open(row);
    const psid = echo ? event.recipient.id : event.sender.id;

    // Our own replies are already saved when we send them.
    if (echo && this.appId && String(event.message?.app_id) === this.appId) return;

    const sentAt = new Date(event.timestamp || Date.now());
    const { name, avatarUrl } = await this.profile(psid, page);
    const base = {
      channelId: page.channelId,
      direction: echo ? ('out' as const) : ('in' as const),
      conversation: { externalId: psid, type: 'private' as const, title: name },
      contact: echo ? undefined : { externalId: psid, name, avatarUrl },
    };

    if (event.postback) {
      // A button the customer tapped (e.g. "Get Started").
      await this.inbox.ingestIncoming({
        ...base,
        message: {
          externalId: event.postback.mid ?? `postback:${psid}:${event.timestamp}`,
          type: event.postback.title === 'Get Started' ? 'system' : 'text',
          text:
            event.postback.title === 'Get Started'
              ? `${name} started a chat`
              : (event.postback.title ?? event.postback.payload ?? ''),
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

  /** The customer's name and photo, looked up once per person. */
  private async profile(psid: string, page: Page): Promise<Profile> {
    // Per channel: another team that connects this Page later must get its own copy of the photo.
    const key = `${page.channelId}:${psid}`;
    const cached = this.profiles.get(key);
    if (cached) return cached;
    const saved = await this.inbox.contactOf(page.channelId, psid);
    let name = '';
    let avatarUrl = saved?.avatarUrl ?? null;
    try {
      const p = await this.graph<{
        name?: string;
        first_name?: string;
        last_name?: string;
        picture?: { data?: { url?: string; is_silhouette?: boolean } };
      }>(`/${psid}?fields=name,first_name,last_name,picture.width(200).height(200){url,is_silhouette}`, page.token);
      name = p.name || [p.first_name, p.last_name].filter(Boolean).join(' ');
      const photo = p.picture?.data;
      if (!avatarUrl && photo?.url && !photo.is_silhouette) avatarUrl = await this.download(photo.url);
    } catch {
      // Without Advanced Access, Facebook hides the profile of people who have no role in the app.
      name = await this.nameFromChat(psid, page);
    }
    name ||= saved?.name || UNKNOWN_NAME;
    const profile = { name, avatarUrl };
    if (name !== UNKNOWN_NAME) {
      if (this.profiles.size > 5000) this.profiles.clear();
      this.profiles.set(key, profile);
    }
    return profile;
  }

  /** The Page may always see who it is chatting with: the name (but no photo) is in the chat's details. */
  private async nameFromChat(psid: string, page: Page) {
    try {
      const res = await this.graph<{ data?: { participants?: { data?: { id: string; name?: string }[] } }[] }>(
        `/${page.id}/conversations?platform=messenger&user_id=${psid}&fields=participants`,
        page.token,
      );
      return res.data?.[0]?.participants?.data?.find((p) => p.id === psid)?.name ?? '';
    } catch (err) {
      this.logger.warn(`Could not load a Facebook user's name: ${(err as Error).message}`);
      return '';
    }
  }

  async sendText(page: Page, psid: string, text: string) {
    const res = await this.graph<{ message_id: string }>('/me/messages', page.token, {
      method: 'POST',
      json: { recipient: { id: psid }, messaging_type: 'RESPONSE', message: { text } },
    });
    return { externalId: res.message_id, sentAt: new Date() };
  }

  /** Upload a file and send it. Messenger has no captions: callers send text separately. */
  async sendAttachment(page: Page, psid: string, file: Buffer, fileName: string, mime: string) {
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
