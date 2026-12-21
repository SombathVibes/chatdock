import { BadRequestException, Inject, Injectable, Logger } from '@nestjs/common';
import { desc, eq, sql } from 'drizzle-orm';
import { TelegramService } from '../channels/telegram/telegram.service.js';
import { DB, type Db } from '../db/db.module.js';
import { messages, stickerSets, type MessageMeta } from '../db/schema.js';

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
  'UtyaDuck', 'HotCherry', 'MrCat', 'Lovebirds', 'Monkey', 'Animals',
  'Penguin', 'Pusheen', 'Sloth', 'DuckAndFriends', 'AnimatedEmojies',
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

  async list() {
    const [recentRows, setRows] = await Promise.all([
      // Latest distinct stickers seen in any chat (sent or received).
      this.db.execute<{ media_ref: string; text: string | null; meta: MessageMeta | null }>(sql`
        select media_ref, text, meta from (
          select distinct on (${messages.mediaRef}) ${messages.mediaRef} as media_ref, ${messages.text} as text,
                 ${messages.meta} as meta, ${messages.sentAt} as sent_at
          from ${messages}
          where ${messages.type} = 'sticker' and ${messages.mediaRef} is not null
          order by ${messages.mediaRef}, ${messages.sentAt} desc
        ) s order by sent_at desc limit 24`),
      this.db.select().from(stickerSets).orderBy(desc(stickerSets.addedAt)),
    ]);

    const recent: StickerItem[] = recentRows.rows.map((r) => ({
      fileId: r.media_ref,
      thumbId: null,
      emoji: r.text,
      format: r.meta?.stickerFormat ?? 'static',
    }));
    const sets = (await Promise.all(setRows.map((s) => this.loadSet(s.name)))).filter((s): s is StickerSetView => !!s);
    return { recent, sets };
  }

  private emojiMap: { at: number; value: Promise<Record<string, StickerItem>> } | null = null;

  /**
   * Telegram's animated emoji (the "AnimatedEmojies" set): emoji → animated sticker.
   * Lets the inbox play emoji-only messages like Telegram does. Keys have no U+FE0F.
   */
  animatedEmoji(): Promise<Record<string, StickerItem>> {
    if (this.emojiMap && Date.now() - this.emojiMap.at < SET_TTL * 2) return this.emojiMap.value;
    const value = this.telegram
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
        this.emojiMap = null;
        return {};
      });
    this.emojiMap = { at: Date.now(), value };
    return value;
  }

  private async addedNames() {
    const rows = await this.db.select({ name: stickerSets.name }).from(stickerSets);
    return new Set(rows.map((r) => r.name));
  }

  /** One set with whether it's already in the picker (for the "Add stickers" window). */
  async getSet(name: string) {
    if (!NAME_RE.test(name)) throw new BadRequestException('Invalid sticker set name');
    const set = await this.loadSet(name);
    if (!set) throw new BadRequestException('Telegram has no sticker set with that name');
    return { ...set, added: (await this.addedNames()).has(set.name) };
  }

  /** Popular sets with a small preview, for one-click adding. */
  async discover() {
    const [added, sets] = await Promise.all([this.addedNames(), Promise.all(POPULAR.map((n) => this.loadSet(n)))]);
    return sets
      .filter((s): s is StickerSetView => !!s)
      .map((s) => ({ name: s.name, title: s.title, count: s.stickers.length, preview: s.stickers.slice(0, 5), added: added.has(s.name) }));
  }

  /** Add a set from its name or a t.me/addstickers/… link. */
  async addSet(input: string) {
    const name = input.trim().replace(/^(?:https?:\/\/)?(?:t\.me|telegram\.me)\/(?:addstickers|addemoji)\//i, '').replace(/[/?#].*$/, '');
    if (!NAME_RE.test(name)) throw new BadRequestException('Paste a sticker link like t.me/addstickers/Name');
    this.setCache.delete(name);
    const set = await this.loadSet(name);
    if (!set) throw new BadRequestException('Telegram has no sticker set with that name');
    await this.db
      .insert(stickerSets)
      .values({ name: set.name, title: set.title })
      .onConflictDoUpdate({ target: stickerSets.name, set: { title: set.title, addedAt: new Date() } });
    return set;
  }

  async removeSet(name: string) {
    await this.db.delete(stickerSets).where(eq(stickerSets.name, name));
    this.setCache.delete(name);
  }

  private loadSet(name: string): Promise<StickerSetView | null> {
    const hit = this.setCache.get(name);
    if (hit && Date.now() - hit.at < SET_TTL) return hit.value;
    const value = this.telegram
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
        this.setCache.delete(name);
        return null;
      });
    this.setCache.set(name, { at: Date.now(), value });
    return value;
  }
}
