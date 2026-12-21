import { AlertCircle, Check, Clock, FileText, RotateCw } from 'lucide-react';
import { mediaUrl, type Message } from '@/lib/api';
import { clockTime } from '@/lib/format';
import { Avatar } from './Avatar';
import { firstLink, Linkify } from './Linkify';
import { LinkPreview } from './LinkPreview';
import { LocationCard } from './LocationCard';
import { MediaFrame } from './MediaFrame';
import { EmojiMessage, emojiOnly } from './AnimatedEmoji';
import { Sticker } from './Sticker';
import { VoicePlayer } from './VoicePlayer';

function fileSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function MessageBubble({
  message: m,
  isGroup,
  firstOfRun,
  lastOfRun,
  meId,
  onRetry,
  onOpenStickerSet,
}: {
  message: Message;
  isGroup: boolean;
  firstOfRun: boolean;
  lastOfRun: boolean;
  /** Logged-in user: their own replies are labelled "You". */
  meId?: string;
  onRetry: (m: Message) => void;
  onOpenStickerSet?: (name: string) => void;
}) {
  const out = m.direction === 'out';
  const src = mediaUrl(m);
  // Who replied: "You" for me (or a reply still sending), otherwise the teammate's name.
  const replier = out ? (!m.sentBy || m.sentBy.id === meId ? 'You' : m.sentBy.displayName) : null;
  const senderName = m.sender?.name ?? 'Unknown';
  const showAvatarColumn = isGroup && !out;

  // Tail corner only on the last bubble of a run, like iMessage/Telegram.
  const radius = out
    ? `rounded-2xl ${lastOfRun ? 'rounded-br-md' : ''} ${!firstOfRun ? 'rounded-tr-md' : ''}`
    : `rounded-2xl ${lastOfRun ? 'rounded-bl-md' : ''} ${!firstOfRun ? 'rounded-tl-md' : ''}`;

  const isSticker = m.type === 'sticker' && src;
  const bigEmoji = m.type === 'text' ? emojiOnly(m.text) : null;
  const isMedia = (m.type === 'photo' || m.type === 'video') && !!src;
  const timeLabel = (
    <>
      {replier && <span className="font-medium">{replier} ·</span>}
      {clockTime(m.sentAt)}
      {out && m.status === 'sending' && <Clock className="size-3" />}
      {out && !m.status && <Check className="size-3" />}
    </>
  );

  if (m.type === 'system') {
    return (
      <div className="my-3 flex animate-in justify-center">
        <span className="max-w-[80%] rounded-full bg-[var(--surface)]/80 px-3 py-1 text-center text-xs text-[var(--muted)] ring-1 ring-[var(--border)] backdrop-blur">
          {m.text} · {clockTime(m.sentAt)}
        </span>
      </div>
    );
  }

  return (
    <div className={`flex animate-in items-end gap-2 ${out ? 'justify-end' : 'justify-start'} ${firstOfRun ? 'mt-3' : 'mt-0.5'}`}>
      {showAvatarColumn && (
        <div className="w-7 shrink-0">{lastOfRun && <Avatar name={senderName} size="xs" />}</div>
      )}

      <div className={`group flex max-w-[86%] flex-col sm:max-w-[min(72%,560px)] ${out ? 'items-end' : 'items-start'}`}>
        {m.type === 'location' && m.meta ? (
          <>
            {isGroup && !out && firstOfRun && (
              <div className="mb-1 px-1 text-[12.5px] font-semibold text-[var(--accent)]">
                {senderName}
                {m.sender?.username && <span className="ml-1 font-normal text-[var(--muted)]">@{m.sender.username}</span>}
              </div>
            )}
            <LocationCard
              meta={m.meta}
              outgoing={out}
              footer={`${replier ? `${replier} · ` : ''}${clockTime(m.sentAt)}`}
            />
          </>
        ) : isMedia && !m.text ? (
          // Photo/video without caption: no bubble, time on the picture (Telegram style).
          <>
            {isGroup && !out && firstOfRun && (
              <div className="mb-1 px-1 text-[12.5px] font-semibold text-[var(--accent)]">{senderName}</div>
            )}
            <MediaFrame src={src!} kind={m.type as 'photo' | 'video'} time={timeLabel} />
          </>
        ) : isSticker || bigEmoji ? (
          // Stickers and emoji-only messages: no bubble, small time pill underneath (like Telegram).
          <>
            {isGroup && !out && firstOfRun && (
              <div className="mb-0.5 px-1 text-[12.5px] font-semibold text-[var(--accent)]">{senderName}</div>
            )}
            {bigEmoji ? (
              <EmojiMessage emojis={bigEmoji} />
            ) : (
              m.meta?.stickerSet && onOpenStickerSet ? (
                // Click a sticker to see (and add) its whole set, like Telegram.
                <button
                  onClick={() => onOpenStickerSet(m.meta!.stickerSet!)}
                  title="View sticker set"
                  className="rounded-2xl outline-none transition hover:scale-[1.03] focus-visible:ring-2 focus-visible:ring-[var(--accent)] active:scale-95"
                >
                  <Sticker src={src!} format={m.meta?.stickerFormat} emoji={m.text} />
                </button>
              ) : (
                <Sticker src={src!} format={m.meta?.stickerFormat} emoji={m.text} />
              )
            )}
            <span
              className={`mt-0.5 rounded-full bg-[var(--surface)]/80 px-2 py-0.5 text-[10.5px] text-[var(--muted)] tabular-nums ring-1 ring-[var(--border)] backdrop-blur ${
                m.status === 'failed' ? 'text-rose-500' : ''
              }`}
            >
              {replier ? `${replier} · ` : ''}
              {clockTime(m.sentAt)}
              {m.status === 'sending' ? ' · sending…' : m.status === 'failed' ? ' · failed' : ''}
            </span>
          </>
        ) : (
          <div
            className={`${radius} relative overflow-hidden ${isMedia ? 'max-w-[400px] px-0 pt-0 pb-2' : 'px-3.5 py-2'} text-[14.5px] leading-relaxed shadow-sm ${
              out
                ? 'bg-gradient-to-br from-[var(--accent)] to-[var(--accent-2)] text-white'
                : 'bg-[var(--bubble-in)] ring-1 ring-[var(--border)]'
            } ${m.status === 'failed' ? 'opacity-70 ring-2 ring-rose-400' : ''}`}
          >
            {isGroup && !out && firstOfRun && (
              <div className={`mb-0.5 text-[12.5px] font-semibold text-[var(--accent)] ${isMedia ? 'px-3.5 pt-2' : ''}`}>
                {senderName}
                {m.sender?.username && (
                  <span className="ml-1 font-normal text-[var(--muted)]">@{m.sender.username}</span>
                )}
              </div>
            )}

            {isMedia && <MediaFrame src={src!} kind={m.type as 'photo' | 'video'} flush />}

            {m.type === 'voice' && src && <VoicePlayer src={src} outgoing={out} />}

            {m.type === 'file' && src && (
              <a
                href={src}
                target="_blank"
                rel="noreferrer"
                className={`mb-1 flex items-center gap-2.5 rounded-xl px-2.5 py-2 ${out ? 'bg-white/15' : 'bg-[var(--surface-2)]'}`}
              >
                <span className={`flex size-9 items-center justify-center rounded-lg ${out ? 'bg-white/20' : 'bg-[var(--accent-soft)] text-[var(--accent)]'}`}>
                  <FileText className="size-4" />
                </span>
                <span className="min-w-0">
                  <span className="block max-w-[220px] truncate text-sm font-medium">{m.meta?.fileName ?? 'Download file'}</span>
                  {m.meta?.fileSize ? (
                    <span className={`block text-[11px] ${out ? 'text-white/70' : 'text-[var(--muted)]'}`}>
                      {fileSize(m.meta.fileSize)}
                    </span>
                  ) : null}
                </span>
              </a>
            )}

            {m.text && m.type !== 'location' && (
              <p className={`break-words whitespace-pre-wrap ${isMedia ? 'px-3.5 pt-1.5' : ''}`}>
                <Linkify text={m.text} outgoing={out} />
              </p>
            )}

            {m.type === 'text' && m.text && firstLink(m.text) && (
              <LinkPreview url={firstLink(m.text)!} outgoing={out} />
            )}

            <div className={`mt-0.5 flex items-center justify-end gap-1 text-[10.5px] tabular-nums ${isMedia ? 'px-3.5' : ''} ${out ? 'text-white/75' : 'text-[var(--muted)]'}`}>
              {replier && <span className="font-medium">{replier} ·</span>}
              {clockTime(m.sentAt)}
              {out && m.status === 'sending' && <Clock className="size-3" />}
              {out && !m.status && <Check className="size-3" />}
            </div>
          </div>
        )}

        {m.status === 'failed' && (
          <button
            onClick={() => onRetry(m)}
            className="mt-1 flex items-center gap-1 text-[11px] font-medium text-rose-500 hover:text-rose-600"
          >
            <AlertCircle className="size-3" /> Not sent · <RotateCw className="size-3" /> Retry
          </button>
        )}
      </div>
    </div>
  );
}
