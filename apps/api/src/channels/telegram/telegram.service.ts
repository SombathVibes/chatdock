import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { Bot, GrammyError, InputFile, type Context } from 'grammy';
import type { Message } from 'grammy/types';
import type { MessageMeta, MessageType } from '../../db/schema.js';
import { InboxService } from '../../inbox/inbox.service.js';

/**
 * Telegram bot channel. Uses long polling, so it works on localhost with no
 * public URL. In groups, the bot needs privacy mode OFF (@BotFather → /setprivacy)
 * to see every message.
 */
@Injectable()
export class TelegramService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(TelegramService.name);
  private bot?: Bot;
  private token?: string;
  private channelId?: string;
  private botId?: number;
  private botUsername?: string;
  /** Groups the bot was told to leave (kept in the channel's config, so they stay hidden after restarts). */
  private readonly left = new Set<string>();

  constructor(private readonly inbox: InboxService) {}

  get enabled() {
    return Boolean(this.bot && this.channelId);
  }

  async onApplicationBootstrap() {
    this.token = process.env.TELEGRAM_BOT_TOKEN?.trim();
    if (!this.token) {
      this.logger.warn('TELEGRAM_BOT_TOKEN is empty: Telegram channel disabled.');
      return;
    }

    const bot = new Bot(this.token);
    try {
      await bot.init();
    } catch (err) {
      this.logger.error(`Telegram bot login failed (check TELEGRAM_BOT_TOKEN): ${(err as Error).message}`);
      return;
    }
    const me = bot.botInfo;
    const channel = await this.inbox.upsertChannel({
      type: 'telegram',
      externalId: String(me.id),
      name: `@${me.username}`,
    });
    this.channelId = channel.id;
    const saved = (await this.inbox.channelsOfType('telegram')).find((c) => c.id === channel.id);
    for (const id of (saved?.config.leftGroups as string[] | undefined) ?? []) this.left.add(id);
    this.botId = me.id;
    this.botUsername = me.username;
    this.bot = bot;

    if (!me.can_read_all_group_messages) {
      this.logger.warn(
        `@${me.username} has privacy mode ON: in groups it only sees commands and replies. ` +
          'Turn it off in @BotFather → /setprivacy → Disable, then re-add the bot to the group.',
      );
    }

    bot.on('message', (ctx) => this.handleMessage(ctx));
    bot.catch((err) => this.logger.error(`Telegram update failed: ${err.message}`, err.stack));

    // Don't await: start() resolves only when polling stops.
    void bot
      .start({
        allowed_updates: ['message'],
        onStart: () => this.logger.log(`Telegram bot @${me.username} is polling for messages`),
      })
      .catch((err: Error) => this.logger.error(`Telegram polling stopped: ${err.message}`));
  }

  /** For the Channels page. */
  info() {
    return { connected: this.enabled, username: this.botUsername ?? null, channelId: this.channelId ?? null };
  }

  hasLeft(chatId: string) {
    return this.left.has(chatId);
  }

  /** The bot leaves a group. Its chat history stays; adding the bot again brings the group back. */
  async leaveGroup(chatId: string) {
    if (!this.bot || !this.channelId) throw new Error('The Telegram bot is not running.');
    try {
      await this.bot.api.leaveChat(chatId);
    } catch (err) {
      // Already removed from the group, or the group is gone: that's the result we want.
      if (!(err instanceof GrammyError && (err.error_code === 400 || err.error_code === 403))) throw err;
    }
    this.left.add(chatId);
    await this.saveLeft();
  }

  private async saveLeft() {
    if (!this.channelId) return;
    const saved = (await this.inbox.channelsOfType('telegram')).find((c) => c.id === this.channelId);
    await this.inbox.setChannelConfig(this.channelId, { ...(saved?.config ?? {}), leftGroups: [...this.left] });
  }

  async onApplicationShutdown() {
    await this.bot?.stop();
  }

  private async handleMessage(ctx: Context) {
    const msg = ctx.message;
    if (!msg || !this.channelId) return;

    const chat = msg.chat;

    // Group upgraded to a supergroup: same group, new id. Keep one thread.
    if (msg.migrate_to_chat_id) {
      await this.inbox.migrateConversation(this.channelId, String(chat.id), String(msg.migrate_to_chat_id));
      return;
    }
    if (msg.migrate_from_chat_id) return;

    const isPrivate = chat.type === 'private';

    // A message from a group we left means someone added the bot back.
    if (!isPrivate && this.left.delete(String(chat.id))) await this.saveLeft();

    // "/start" is sent automatically by Telegram: when a customer presses Start,
    // and when the bot is added through the "add to group" link. Not real chat.
    const startCmd = msg.text?.match(/^\/start(?:@(\w+))?(?:\s|$)/i);
    const isStart = startCmd && (!startCmd[1] || startCmd[1].toLowerCase() === this.botUsername?.toLowerCase());
    if (isStart && !isPrivate) return;

    const title = isPrivate
      ? [chat.first_name, chat.last_name].filter(Boolean).join(' ')
      : chat.title;

    const from = msg.from;
    let { type, text, mediaRef, meta } = isStart
      ? { type: 'system' as const, text: `${msg.from ? personName(msg.from) : 'Someone'} started a chat`, mediaRef: null }
      : describe(msg, this.botId);

    // Plain locations only have coordinates: look up a readable place name once.
    if (type === 'location' && meta && !meta.title && meta.latitude !== undefined && meta.longitude !== undefined) {
      const place = await reverseGeocode(meta.latitude, meta.longitude);
      if (place) {
        meta = { ...meta, ...place };
        text = place.title;
      }
    }

    if (meta?.stickerSet) void this.inbox.rememberStickerSet(meta.stickerSet);

    await this.inbox.ingestIncoming({
      channelId: this.channelId,
      conversation: {
        externalId: String(chat.id),
        type: isPrivate ? 'private' : 'group',
        title: title || String(chat.id),
      },
      contact: from
        ? {
            externalId: String(from.id),
            name: [from.first_name, from.last_name].filter(Boolean).join(' '),
            username: from.username ?? null,
          }
        : undefined,
      message: {
        externalId: String(msg.message_id),
        type,
        text,
        mediaRef,
        meta,
        sentAt: new Date(msg.date * 1000),
      },
    });
  }

  async sendText(chatId: string, text: string) {
    if (!this.bot) throw new Error('Telegram channel is not configured');
    const sent = await this.bot.api.sendMessage(chatId, text);
    return { externalId: String(sent.message_id), sentAt: new Date(sent.date * 1000) };
  }

  /** Send an OGG/Opus voice message. Returns the Telegram file_id so the inbox can play it back. */
  async sendVoice(chatId: string, ogg: Buffer, duration?: number) {
    if (!this.bot) throw new Error('Telegram channel is not configured');
    const sent = await this.bot.api.sendVoice(chatId, new InputFile(ogg, 'voice.ogg'), duration ? { duration } : {});
    return {
      externalId: String(sent.message_id),
      sentAt: new Date(sent.date * 1000),
      mediaRef: sent.voice?.file_id ?? null,
    };
  }

  /**
   * Send a photo, video, GIF, audio file or document. Telegram limits bot uploads to 50 MB
   * (photos 10 MB). Returns what the inbox needs to show it.
   */
  async sendMedia(chatId: string, file: Buffer, fileName: string, mime: string, caption?: string) {
    if (!this.bot) throw new Error('Telegram channel is not configured');
    const input = new InputFile(file, fileName);
    const opts = caption ? { caption } : {};
    const api = this.bot.api;
    const isPhoto = /^image\/(jpeg|png|webp)$/.test(mime) && file.length <= 10 * 1024 * 1024;

    let sent;
    let type: MessageType;
    let mediaRef: string | null;
    let meta: MessageMeta | undefined;
    if (isPhoto) {
      sent = await api.sendPhoto(chatId, input, opts);
      type = 'photo';
      mediaRef = sent.photo?.at(-1)?.file_id ?? null;
    } else if (mime === 'image/gif') {
      sent = await api.sendAnimation(chatId, input, opts);
      type = 'video';
      mediaRef = sent.animation?.file_id ?? null;
    } else if (mime.startsWith('video/')) {
      sent = await api.sendVideo(chatId, input, { ...opts, supports_streaming: true });
      type = 'video';
      mediaRef = sent.video?.file_id ?? null;
    } else if (mime.startsWith('audio/')) {
      sent = await api.sendAudio(chatId, input, opts);
      type = 'voice';
      mediaRef = sent.audio?.file_id ?? null;
    } else {
      sent = await api.sendDocument(chatId, input, opts);
      type = 'file';
      mediaRef = sent.document?.file_id ?? null;
      meta = { fileName, fileSize: file.length };
    }
    return { externalId: String(sent.message_id), sentAt: new Date(sent.date * 1000), type, mediaRef, meta };
  }

  async sendSticker(chatId: string, fileId: string) {
    if (!this.bot) throw new Error('Telegram channel is not configured');
    const sent = await this.bot.api.sendSticker(chatId, fileId);
    const s = sent.sticker;
    return {
      externalId: String(sent.message_id),
      sentAt: new Date(sent.date * 1000),
      mediaRef: s?.file_id ?? fileId,
      text: s?.emoji ?? null,
      meta: {
        stickerFormat: s?.is_video ? 'video' : s?.is_animated ? 'animated' : 'static',
        ...(s?.set_name ? { stickerSet: s.set_name } : {}),
      } satisfies MessageMeta,
    };
  }

  async getStickerSet(name: string) {
    if (!this.bot) throw new Error('Telegram channel is not configured');
    return this.bot.api.getStickerSet(name);
  }

  // Recently opened media, so replays and seeking don't download from Telegram again.
  private readonly fileCache = new Map<string, { body: Buffer; contentType: string }>();
  private fileCacheBytes = 0;
  private static readonly FILE_CACHE_MAX = 100 * 1024 * 1024;

  /** Download a file by file_id (used by the media proxy). */
  async downloadFile(fileId: string) {
    const cached = this.fileCache.get(fileId);
    if (cached) {
      // Move to the end: most recently used.
      this.fileCache.delete(fileId);
      this.fileCache.set(fileId, cached);
      return cached;
    }
    const file = await this.fetchFile(fileId);
    this.fileCache.set(fileId, file);
    this.fileCacheBytes += file.body.length;
    for (const [key, value] of this.fileCache) {
      if (this.fileCacheBytes <= TelegramService.FILE_CACHE_MAX) break;
      this.fileCache.delete(key);
      this.fileCacheBytes -= value.body.length;
    }
    return file;
  }

  private async fetchFile(fileId: string) {
    if (!this.bot || !this.token) throw new Error('Telegram channel is not configured');
    const file = await this.bot.api.getFile(fileId);
    if (!file.file_path) throw new Error('File is not available');
    const res = await fetch(`https://api.telegram.org/file/bot${this.token}/${file.file_path}`);
    if (!res.ok) throw new Error(`Telegram file download failed: ${res.status}`);
    return {
      body: Buffer.from(await res.arrayBuffer()),
      // Telegram's file server often says "application/octet-stream"; browsers need the
      // real type to play audio/video inline, so derive it from the file extension.
      contentType: contentTypeFor(file.file_path) ?? res.headers.get('content-type') ?? 'application/octet-stream',
    };
  }
}

function personName(u: { first_name: string; last_name?: string }) {
  return [u.first_name, u.last_name].filter(Boolean).join(' ');
}

function describe(
  msg: Message,
  botId?: number,
): {
  type: MessageType;
  text: string | null;
  mediaRef: string | null;
  meta?: MessageMeta;
} {
  const system = (text: string) => ({ type: 'system' as const, text, mediaRef: null });
  const by = msg.from ? personName(msg.from) : 'Someone';

  // Group events (Telegram "service messages").
  if (msg.new_chat_members?.length) {
    if (msg.new_chat_members.some((m) => m.id === botId)) return system(`${by} added the bot to this group`);
    const names = msg.new_chat_members.map(personName).join(', ');
    return system(msg.new_chat_members.some((m) => m.id === msg.from?.id) ? `${names} joined` : `${by} added ${names}`);
  }
  if (msg.left_chat_member) {
    if (msg.left_chat_member.id === botId) return system(`${by} removed the bot. New messages won't arrive.`);
    return system(msg.left_chat_member.id === msg.from?.id ? `${personName(msg.left_chat_member)} left` : `${by} removed ${personName(msg.left_chat_member)}`);
  }
  if (msg.new_chat_title) return system(`${by} renamed the group to “${msg.new_chat_title}”`);
  if (msg.group_chat_created || msg.supergroup_chat_created) return system(`${by} created the group`);
  if (msg.new_chat_photo) return system(`${by} changed the group photo`);
  if (msg.pinned_message) return system(`${by} pinned a message`);

  if (msg.text) return { type: 'text', text: msg.text, mediaRef: null };
  if (msg.photo?.length) {
    const largest = msg.photo[msg.photo.length - 1];
    return { type: 'photo', text: msg.caption ?? null, mediaRef: largest.file_id };
  }
  if (msg.sticker) {
    const { sticker } = msg;
    const stickerFormat = sticker.is_video ? 'video' : sticker.is_animated ? 'animated' : 'static';
    return {
      type: 'sticker',
      text: sticker.emoji ?? null,
      mediaRef: sticker.file_id,
      meta: { stickerFormat, ...(sticker.set_name ? { stickerSet: sticker.set_name } : {}) },
    };
  }
  if (msg.voice) return { type: 'voice', text: msg.caption ?? null, mediaRef: msg.voice.file_id };
  // Music/audio files play in the same player as voice messages.
  if (msg.audio) {
    const title = [msg.audio.performer, msg.audio.title].filter(Boolean).join(' – ') || msg.audio.file_name;
    return { type: 'voice', text: msg.caption ?? title ?? null, mediaRef: msg.audio.file_id };
  }
  if (msg.video) return { type: 'video', text: msg.caption ?? null, mediaRef: msg.video.file_id };
  // Round "video messages".
  if (msg.video_note) return { type: 'video', text: null, mediaRef: msg.video_note.file_id };
  if (msg.animation) return { type: 'video', text: msg.caption ?? null, mediaRef: msg.animation.file_id };
  // A venue also carries a location, so check it first.
  if (msg.venue) {
    const { venue } = msg;
    return {
      type: 'location',
      text: venue.title,
      mediaRef: null,
      meta: { latitude: venue.location.latitude, longitude: venue.location.longitude, title: venue.title, address: venue.address },
    };
  }
  if (msg.location) {
    return {
      type: 'location',
      text: msg.location.live_period ? 'Live location' : 'Location',
      mediaRef: null,
      meta: { latitude: msg.location.latitude, longitude: msg.location.longitude, live: !!msg.location.live_period },
    };
  }
  // Photos/videos/audio sent "as a file" still display as media.
  const mime = msg.document?.mime_type ?? '';
  if (msg.document && mime.startsWith('image/') && (msg.document.file_size ?? 0) < 20_000_000) {
    return { type: 'photo', text: msg.caption ?? null, mediaRef: msg.document.file_id };
  }
  if (msg.document && mime.startsWith('video/')) {
    return { type: 'video', text: msg.caption ?? null, mediaRef: msg.document.file_id };
  }
  if (msg.document && mime.startsWith('audio/')) {
    return { type: 'voice', text: msg.caption ?? msg.document.file_name ?? null, mediaRef: msg.document.file_id };
  }
  if (msg.document) {
    return {
      type: 'file',
      text: msg.caption ?? null,
      mediaRef: msg.document.file_id,
      meta: { fileName: msg.document.file_name ?? 'file', fileSize: msg.document.file_size },
    };
  }
  return { type: 'other', text: '[unsupported message]', mediaRef: null };
}

const CONTENT_TYPES: Record<string, string> = {
  oga: 'audio/ogg',
  ogg: 'audio/ogg',
  opus: 'audio/ogg',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  wav: 'audio/wav',
  mp4: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  // Animated stickers: gzip-compressed Lottie JSON.
  tgs: 'application/x-tgsticker',
  gif: 'image/gif',
  pdf: 'application/pdf',
};

function contentTypeFor(path: string) {
  const ext = path.split('.').pop()?.toLowerCase();
  return ext ? CONTENT_TYPES[ext] : undefined;
}

/**
 * Place name for coordinates, via OpenStreetMap's Nominatim (free; max ~1 request/second,
 * which is plenty for chat locations). Returns null if it's slow or unavailable.
 */
async function reverseGeocode(lat: number, lng: number): Promise<{ title: string; address?: string } | null> {
  try {
    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=17&accept-language=km,en&lat=${lat}&lon=${lng}`;
    const res = await fetch(url, {
      headers: { 'User-Agent': 'dl-chat/0.1 (self-hosted team inbox)' },
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { name?: string; address?: Record<string, string> };
    const a = data.address ?? {};
    const title =
      data.name ||
      a.amenity || a.shop || a.building || a.road || a.village || a.hamlet || a.suburb ||
      a.town || a.city || a.county || a.state;
    if (!title) return null;
    const address = [a.road, a.village, a.suburb, a.town ?? a.city, a.county, a.state]
      .filter((part, i, all) => part && part !== title && all.indexOf(part) === i)
      .slice(0, 3)
      .join(', ');
    return { title, address: address || undefined };
  } catch {
    return null;
  }
}
