'use client';

import { ArrowDown, ChevronLeft, Clock, LoaderCircle, PanelRight, Users, Eye } from 'lucide-react';
import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Conversation, Me, Message, StickerItem } from '@/lib/api';
import { dayLabel, sameDay } from '@/lib/format';
import { Avatar, CHANNEL_META } from './Avatar';
import { Composer, type ComposerHandle } from './Composer';
import { StickerSetDialog } from './StickerSetDialog';
import { MessageBubble } from './MessageBubble';

const RUN_GAP_MS = 5 * 60_000;

function sameRun(a: Message | undefined, b: Message) {
  if (!a || a.direction !== b.direction) return false;
  if (a.type === 'system' || b.type === 'system') return false;
  if (a.direction === 'in' && a.sender?.name !== b.sender?.name) return false;
  if (!sameDay(a.sentAt, b.sentAt)) return false;
  return Date.parse(b.sentAt) - Date.parse(a.sentAt) < RUN_GAP_MS;
}

export function ChatView({
  meId,
  can,
  conversation,
  messages,
  loading,
  hasMore,
  loadingOlder,
  onLoadOlder,
  onSend,
  onSendVoice,
  onSendMedia,
  onSendSticker,
  onRetry,
  infoOpen,
  onToggleInfo,
  onBack,
}: {
  meId?: string;
  /** What this person may do. */
  can: Me['permissions'];
  conversation: Conversation;
  messages: Message[];
  loading: boolean;
  hasMore: boolean;
  loadingOlder: boolean;
  onLoadOlder: () => void;
  onSend: (text: string) => void;
  onSendVoice: (audio: Blob, duration: number) => void;
  onSendMedia: (file: File, caption?: string) => void;
  onSendSticker: (sticker: StickerItem) => void;
  onRetry: (m: Message) => void;
  infoOpen: boolean;
  onToggleInfo: () => void;
  /** Phones: back to the chat list. */
  onBack: () => void;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [atBottom, setAtBottom] = useState(true);
  const meta = CHANNEL_META[conversation.channel.type];
  const isGroup = conversation.type === 'group';

  // Keep the view anchored: stick to the bottom for new messages,
  // keep position when older messages are prepended.
  const prev = useRef({ firstId: '', height: 0, count: 0 });
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const firstId = messages[0]?.id ?? '';
    const p = prev.current;
    if (p.count && firstId !== p.firstId && messages.length > p.count && el.scrollHeight > p.height) {
      el.scrollTop += el.scrollHeight - p.height; // older page prepended
    } else if (atBottom || p.count === 0) {
      el.scrollTop = el.scrollHeight;
    }
    prev.current = { firstId, height: el.scrollHeight, count: messages.length };
  }, [messages, atBottom]);

  // Images, stickers and players load after the chat opens and make it taller.
  // If we were at the bottom, stay at the bottom.
  const contentRef = useRef<HTMLDivElement>(null);
  const atBottomRef = useRef(true);
  atBottomRef.current = atBottom;
  useEffect(() => {
    const content = contentRef.current;
    const el = scrollRef.current;
    if (!content || !el) return;
    const observer = new ResizeObserver(() => {
      if (atBottomRef.current) el.scrollTop = el.scrollHeight;
    });
    observer.observe(content);
    return () => observer.disconnect();
  }, []);

  // The floating composer covers the bottom of the chat; pad the list by its height.
  const footerRef = useRef<HTMLElement>(null);
  const composerRef = useRef<ComposerHandle>(null);
  const [footerHeight, setFooterHeight] = useState(80);
  const [dragging, setDragging] = useState(false);
  const [openSet, setOpenSet] = useState<string | null>(null);
  useEffect(() => {
    const el = footerRef.current;
    if (!el) return;
    const observer = new ResizeObserver(() => {
      setFooterHeight(el.offsetHeight);
      const s = scrollRef.current;
      if (s && atBottomRef.current) requestAnimationFrame(() => (s.scrollTop = s.scrollHeight));
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // New conversation: reset and focus the composer.
  useEffect(() => {
    prev.current = { firstId: '', height: 0, count: 0 };
    setAtBottom(true);
  }, [conversation.id]);

  function onScroll() {
    const el = scrollRef.current!;
    setAtBottom(el.scrollHeight - el.scrollTop - el.clientHeight < 80);
    if (el.scrollTop < 120 && hasMore && !loadingOlder) onLoadOlder();
  }

  return (
    <section className="chat-pattern flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="flex h-14 shrink-0 items-center gap-2.5 border-b border-[var(--border)] bg-[var(--surface)]/85 pr-2 pl-1.5 backdrop-blur md:h-[68px] md:gap-3 md:px-5">
        <button
          onClick={onBack}
          aria-label="Back to chats"
          className="flex size-10 shrink-0 items-center justify-center rounded-full text-[var(--accent)] transition hover:bg-[var(--surface-2)] md:hidden"
        >
          <ChevronLeft className="size-6" />
        </button>
        <Avatar
          name={conversation.title}
          size="sm"
          channel={conversation.channel.type}
          group={isGroup}
          photo={conversation.avatarRef}
        />
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-[15px] font-semibold tracking-tight">{conversation.title}</h2>
          <p className="flex items-center gap-1.5 text-xs text-[var(--muted)]">
            {isGroup ? <Users className="size-3" /> : null}
            {isGroup ? 'Group' : 'Direct message'}
            <span className="opacity-50">·</span>
            <span className={meta.text}>{meta.label}</span>
            <span className="hidden truncate sm:inline">{conversation.channel.name}</span>
          </p>
        </div>
        <button
          onClick={onToggleInfo}
          title="Details"
          className={`flex size-9 items-center justify-center rounded-lg transition ${
            infoOpen
              ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
              : 'text-[var(--muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]'
          }`}
        >
          <PanelRight className="size-[18px]" strokeWidth={1.8} />
        </button>
      </header>

      <div
        className="relative flex-1 overflow-hidden"
        onDragOver={(e) => {
          if (!e.dataTransfer.types.includes('Files')) return;
          e.preventDefault();
          if (can.media) setDragging(true);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          if (e.dataTransfer.files.length) composerRef.current?.addFiles(e.dataTransfer.files);
        }}
      >
        <div
          ref={scrollRef}
          onScroll={onScroll}
          className="h-full overflow-y-auto overscroll-contain px-2.5 pt-3 sm:px-4 md:px-6 md:pt-4"
          style={{ paddingBottom: footerHeight + 8 }}
        >
          <div ref={contentRef} className="mx-auto max-w-3xl">
            {loadingOlder && (
              <div className="flex justify-center py-2 text-[var(--muted)]">
                <LoaderCircle className="size-4 animate-spin" />
              </div>
            )}
            {!hasMore && !loading && messages.length > 0 && (
              <p className="py-4 text-center text-xs text-[var(--muted)]">Beginning of conversation</p>
            )}
            {loading && (
              <div className="space-y-3 py-4">
                {[60, 40, 72, 35, 55].map((w, i) => (
                  <div key={i} className={`flex ${i % 3 === 2 ? 'justify-end' : ''}`}>
                    <div className="skeleton h-10 rounded-2xl" style={{ width: `${w}%` }} />
                  </div>
                ))}
              </div>
            )}

            {messages.map((m, i) => {
              const prevMsg = messages[i - 1];
              const nextMsg = messages[i + 1];
              const newDay = !prevMsg || !sameDay(prevMsg.sentAt, m.sentAt);
              return (
                <Fragment key={m.id}>
                  {newDay && (
                    <div className="sticky top-1 z-10 my-4 flex justify-center">
                      <span className="rounded-full bg-[var(--surface)]/90 px-3 py-1 text-[11px] font-medium text-[var(--muted)] shadow-sm ring-1 ring-[var(--border)] backdrop-blur">
                        {dayLabel(m.sentAt)}
                      </span>
                    </div>
                  )}
                  <MessageBubble
                    message={m}
                    meId={meId}
                    isGroup={isGroup}
                    firstOfRun={newDay || !sameRun(prevMsg, m)}
                    lastOfRun={!nextMsg || !sameRun(m, nextMsg)}
                    onRetry={onRetry}
                    onOpenStickerSet={setOpenSet}
                  />
                </Fragment>
              );
            })}
          </div>
        </div>

        {/* Floating composer: messages scroll underneath it and stay visible around it, like Telegram. */}
        <footer
          ref={footerRef}
          className="pointer-events-none absolute inset-x-0 bottom-0 z-10 px-2 pt-2 pb-[max(env(safe-area-inset-bottom),8px)] sm:px-4 md:px-6 md:pb-4"
        >
          <div className="pointer-events-auto">
            {can.reply && (conversation.channel.type === 'facebook' || conversation.channel.business) && (
              <ReplyWindowNotice
                messages={messages}
                platform={conversation.channel.type === 'facebook' ? 'Facebook' : 'Telegram'}
              />
            )}
            {!can.reply ? (
              <p className="mx-auto flex max-w-3xl items-center justify-center gap-2 rounded-[24px] bg-[var(--surface)]/92 px-4 py-3 text-center text-sm text-[var(--muted)] shadow-[0_4px_24px_rgba(0,0,0,0.10)] ring-1 ring-[var(--border)] backdrop-blur-xl">
                <Eye className="size-4 shrink-0" /> You can read this chat, but not reply.
              </p>
            ) : (
              <Composer
                canSendMedia={can.media}
                canEditStickers={can.stickers}
                ref={composerRef}
                key={conversation.id}
                placeholder={`Message ${conversation.title}`}
                onSendText={(text) => {
                  setAtBottom(true);
                  onSend(text);
                }}
                onSendVoice={(audio, duration) => {
                  setAtBottom(true);
                  onSendVoice(audio, duration);
                }}
                onSendMedia={(file, caption) => {
                  setAtBottom(true);
                  onSendMedia(file, caption);
                }}
                onSendSticker={
                  can.media && conversation.channel.type === 'telegram'
                    ? (sticker) => {
                        setAtBottom(true);
                        onSendSticker(sticker);
                      }
                    : undefined
                }
              />
            )}
          </div>
        </footer>

        {openSet && (
          <StickerSetDialog
            name={openSet}
            onClose={() => setOpenSet(null)}
            canEdit={can.stickers}
            onSend={
              can.media
                ? (sticker) => {
                    setAtBottom(true);
                    onSendSticker(sticker);
                  }
                : undefined
            }
          />
        )}

        {dragging && (
          <div className="pointer-events-none absolute inset-3 z-20 flex animate-in items-center justify-center rounded-3xl border-2 border-dashed border-[var(--accent)] bg-[var(--accent-soft)]/80 backdrop-blur-sm">
            <p className="text-sm font-semibold text-[var(--accent)]">Drop to send</p>
          </div>
        )}

        {!atBottom && (
          <button
            onClick={() => scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' })}
            style={{ bottom: footerHeight + 8 }}
            className="absolute right-3 z-10 flex md:right-6 size-10 animate-in items-center justify-center rounded-full bg-[var(--surface)] text-[var(--muted)] shadow-lg ring-1 ring-[var(--border)] hover:text-[var(--text)]"
            aria-label="Jump to latest"
          >
            <ArrowDown className="size-4" />
          </button>
        )}
      </div>
    </section>
  );
}

/**
 * Messenger only allows a Page to reply within 24 hours of the customer's last message.
 * Shows how long is left, or that the window has closed.
 */
function ReplyWindowNotice({ messages, platform }: { messages: Message[]; platform: 'Facebook' | 'Telegram' }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);

  const lastIn = [...messages].reverse().find((m) => m.direction === 'in' && !m.status);
  if (!lastIn) return null;
  const left = Date.parse(lastIn.sentAt) + 24 * 3600_000 - now;
  // Plenty of time: say nothing.
  if (left > 3 * 3600_000) return null;

  const closed = left <= 0;
  const totalMinutes = Math.max(1, Math.ceil(left / 60_000));
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return (
    <div
      className={`mx-auto mb-2 flex max-w-3xl items-start gap-2 rounded-2xl border px-3.5 py-2.5 text-[13px] shadow-sm backdrop-blur ${
        closed
          ? 'border-rose-500/25 bg-rose-50/95 text-rose-900 dark:bg-rose-950/90 dark:text-rose-100'
          : 'border-amber-500/25 bg-amber-50/95 text-amber-900 dark:bg-amber-950/90 dark:text-amber-100'
      }`}
    >
      <Clock className="mt-0.5 size-4 shrink-0" />
      <p>
        {closed ? (
          <>
            <b>Reply window closed.</b> {platform} only allows replies within 24 hours of the customer&apos;s last message. You
            can reply again when they write to you.
          </>
        ) : (
          <>
            <b>{hours > 0 ? `${hours}h${minutes ? ` ${minutes}m` : ''}` : `${minutes} min`} left to reply.</b> {platform} only
            allows replies within 24 hours of the customer&apos;s last message.
          </>
        )}
      </p>
    </div>
  );
}
