'use client';

import { ArrowDown, LoaderCircle, PanelRight, Users } from 'lucide-react';
import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Conversation, Message, StickerItem } from '@/lib/api';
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
}: {
  meId?: string;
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
    <section className="chat-pattern flex min-w-0 flex-1 flex-col">
      <header className="flex h-[68px] shrink-0 items-center gap-3 border-b border-[var(--border)] bg-[var(--surface)]/85 px-5 backdrop-blur">
        <Avatar name={conversation.title} size="sm" channel={conversation.channel.type} group={isGroup} />
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-[15px] font-semibold tracking-tight">{conversation.title}</h2>
          <p className="flex items-center gap-1.5 text-xs text-[var(--muted)]">
            {isGroup ? <Users className="size-3" /> : null}
            {isGroup ? 'Group' : 'Direct message'}
            <span className="opacity-50">·</span>
            <span className={meta.text}>{meta.label}</span>
            <span className="truncate">{conversation.channel.name}</span>
          </p>
        </div>
        <button
          onClick={onToggleInfo}
          title="Details"
          className={`flex size-9 items-center justify-center rounded-lg transition ${
            infoOpen ? 'bg-[var(--accent-soft)] text-[var(--accent)]' : 'text-[var(--muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]'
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
          setDragging(true);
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
          className="h-full overflow-y-auto px-6 pt-4"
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
        <footer ref={footerRef} className="pointer-events-none absolute inset-x-0 bottom-0 z-10 px-4 pt-2 pb-4 sm:px-6">
          <div className="pointer-events-auto">
            <Composer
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
              onSendSticker={(sticker) => {
                setAtBottom(true);
                onSendSticker(sticker);
              }}
            />
          </div>
        </footer>

        {openSet && (
          <StickerSetDialog
            name={openSet}
            onClose={() => setOpenSet(null)}
            onSend={(sticker) => {
              setAtBottom(true);
              onSendSticker(sticker);
            }}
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
            className="absolute right-6 z-10 flex size-10 animate-in items-center justify-center rounded-full bg-[var(--surface)] text-[var(--muted)] shadow-lg ring-1 ring-[var(--border)] hover:text-[var(--text)]"
            aria-label="Jump to latest"
          >
            <ArrowDown className="size-4" />
          </button>
        )}
      </div>

    </section>
  );
}
