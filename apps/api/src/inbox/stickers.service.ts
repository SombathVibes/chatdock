import { BadRequestException, Inject, Injectable, Logger } from '@nestjs/common';
import { and, desc, eq, sql } from 'drizzle-orm';
import type { TelegramBot } from '../channels/telegram/telegram-bot.js';
import { TelegramService } from '../channels/telegram/telegram.service.js';
import { DB, type Db } from '../db/db.module.js';
import { conversations, messages, stickerSets, type MessageMeta } from '../db/schema.js';

export interface StickerItem {
  fileId: string;
  /** Small still picture for the picker grid (null → draw the sticker itself). */
  thumbId: string | null;
  emoji: string | null;
  format: 'static' | 'video' | 'animated';
}

export interface StickerSetView {
  name: string;
  title: string;
  stickers: StickerItem[];
}

const SET_TTL = 6 * 60 * 60 * 1000;

/** Well-known public sets offered in the picker's Discover tab (checked to exist and look fine). */
const POPULAR = [
  'UtyaDuck',
  'HotCherry',
  'MrCat',
  'Lovebirds',
  'Monkey',
  'Animals',
  'Penguin',
  'Pusheen',
  'Sloth',
  'DuckAndFriends',
  'AnimatedEmojies',
];
const NAME_RE = /^[A-Za-z0-9_]{1,64}$/;

/** Sticker picker data: recently used stickers plus whole Telegram sticker sets. */
@Injectable()
export class StickersService {
  private readonly logger = new Logger(StickersService.name);
  private readonly setCache = new Map<string, { at: number; value: Promise<StickerSetView | null> }>();

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly telegram: TelegramService,
  ) {}

  async list(teamId: string) {
    const bot = await this.telegram.forTeam(teamId);
    // Stickers are Telegram's: without a bot there is nothing to show or send.
    if (!bot) return { recent: [], sets: [] };
    const [recentRows, setRows] = await Promise.all([
      // Latest distinct stickers seen by this bot (sent or received).
      this.db.execute<{ media_ref: string; text: string | null; meta: MessageMeta | null }>(sql`
        select media_ref, text, meta from (
          select distinct on (${messages.mediaRef}) ${messages.mediaRef} as media_ref, ${messages.text} as text,
                 ${messages.meta} as meta, ${messages.sentAt} as sent_at
          from ${messages} join ${conversations} on ${conversations.id} = ${messages.conversationId}
          where ${conversations.channelId} = ${bot.channelId} and ${messages.type} = 'sticker' and ${messages.mediaRef} is not null
          order by ${messages.mediaRef}, ${messages.sentAt} desc
        ) s order by sent_at desc limit 24`),
      this.db.select().from(stickerSets).where(eq(stickerSets.teamId, teamId)).orderBy(desc(stickerSets.addedAt)),
    ]);

    const recent: StickerItem[] = recentRows.rows.map((r) => ({
      fileId: r.media_ref,
      thumbId: null,
      emoji: r.text,
      format: r.meta?.stickerFormat ?? 'static',
    }));
    const sets = (await Promise.all(setRows.map((s) => this.loadSet(bot, s.name)))).filter((s): s is StickerSetView => !!s);
    return { recent, sets };
  }

  /** File ids only work with the bot that got them, so everything is kept per bot. */
  private readonly emojiMaps = new Map<string, { at: number; value: Promise<Record<string, StickerItem>> }>();

  /**
   * Telegram's animated emoji (the "AnimatedEmojies" set): emoji → animated sticker.
   * Lets the inbox play emoji-only messages like Telegram does. Keys have no U+FE0F.
   */
  async animatedEmoji(teamId: string): Promise<Record<string, StickerItem>> {
    const bot = await this.telegram.forTeam(teamId);
    if (!bot) return {};
    const hit = this.emojiMaps.get(bot.channelId);
    if (hit && Date.now() - hit.at < SET_TTL * 2) return hit.value;
    const value = bot
      .getStickerSet('AnimatedEmojies')
      .then((set) => {
        const map: Record<string, StickerItem> = {};
        for (const s of set.stickers) {
          const key = s.emoji?.replace(/\uFE0F/g, '');
          if (!key || map[key]) continue;
          map[key] = {
            fileId: s.file_id,
            thumbId: s.thumbnail?.file_id ?? null,
            emoji: s.emoji ?? null,
            format: s.is_video ? 'video' : s.is_animated ? 'animated' : 'static',
          };
        }
        return map;
      })
      .catch((err: Error) => {
        this.logger.warn(`Animated emoji: ${err.message}`);
        this.emojiMaps.delete(bot.channelId);
        return {};
      });
    this.emojiMaps.set(bot.channelId, { at: Date.now(), value });
    return value;
  }

  private async bot(teamId: string) {
    const bot = await this.telegram.forTeam(teamId);
    if (!bot) throw new BadRequestException('Connect a Telegram bot first to use stickers.');
    return bot;
  }

  private async addedNames(teamId: string) {
    const rows = await this.db.select({ name: stickerSets.name }).from(stickerSets).where(eq(stickerSets.teamId, teamId));
    return new Set(rows.map((r) => r.name));
  }

  /** One set with whether it's already in the picker (for the "Add stickers" window). */
  async getSet(teamId: string, name: string) {
    if (!NAME_RE.test(name)) throw new BadRequestException('Invalid sticker set name');
    const set = await this.loadSet(await this.bot(teamId), name);
    if (!set) throw new BadRequestException('Telegram has no sticker set with that name');
    return { ...set, added: (await this.addedNames(teamId)).has(set.name) };
  }

  /** Popular sets with a small preview, for one-click adding. */
  async discover(teamId: string) {
    const bot = await this.bot(teamId);
    const [added, sets] = await Promise.all([this.addedNames(teamId), Promise.all(POPULAR.map((n) => this.loadSet(bot, n)))]);
    return sets
      .filter((s): s is StickerSetView => !!s)
      .map((s) => ({
        name: s.name,
        title: s.title,
        count: s.stickers.length,
        preview: s.stickers.slice(0, 5),
        added: added.has(s.name),
      }));
  }

  /** Add a set from its name or a t.me/addstickers/… link. */
  async addSet(teamId: string, input: string) {
    const name = input
      .trim()
      .replace(/^(?:https?:\/\/)?(?:t\.me|telegram\.me)\/(?:addstickers|addemoji)\//i, '')
      .replace(/[/?#].*$/, '');
    if (!NAME_RE.test(name)) throw new BadRequestException('Paste a sticker link like t.me/addstickers/Name');
    const bot = await this.bot(teamId);
    this.setCache.delete(`${bot.channelId}:${name}`);
    const set = await this.loadSet(bot, name);
    if (!set) throw new BadRequestException('Telegram has no sticker set with that name');
    await this.db
      .insert(stickerSets)
      .values({ teamId, name: set.name, title: set.title })
      .onConflictDoUpdate({ target: [stickerSets.teamId, stickerSets.name], set: { title: set.title, addedAt: new Date() } });
    return set;
  }

  async removeSet(teamId: string, name: string) {
    await this.db.delete(stickerSets).where(and(eq(stickerSets.teamId, teamId), eq(stickerSets.name, name)));
  }

  private loadSet(bot: TelegramBot, name: string): Promise<StickerSetView | null> {
    const key = `${bot.channelId}:${name}`;
    const hit = this.setCache.get(key);
    if (hit && Date.now() - hit.at < SET_TTL) return hit.value;
    const value = bot
      .getStickerSet(name)
      .then((set) => ({
        name: set.name,
        title: set.title,
        stickers: set.stickers.map((s) => ({
          fileId: s.file_id,
          thumbId: s.thumbnail?.file_id ?? null,
          emoji: s.emoji ?? null,
          format: s.is_video ? ('video' as const) : s.is_animated ? ('animated' as const) : ('static' as const),
        })),
      }))
      .catch((err: Error) => {
        this.logger.warn(`Sticker set ${name}: ${err.message}`);
        this.setCache.delete(key);
        return null;
      });
    this.setCache.set(key, { at: Date.now(), value });
    return value;
  }
}
