'use client';

import { ChevronLeft, ChevronUp, FileText, Lock, Mic, Paperclip, SendHorizontal, Smile, Trash2, X } from 'lucide-react';
import { useCallback, useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react';
import type { StickerItem } from '@/lib/api';
import { StickerPicker } from './StickerPicker';

const MAX_SECONDS = 15 * 60;
const LIVE_BARS = 36;
const CANCEL_DX = -110; // slide this far left to cancel
const LOCK_DY = -70; // slide this far up to lock
const MIN_HOLD_S = 0.45; // shorter press = a tap, not a recording
const MAX_FILE = 50 * 1024 * 1024; // Telegram bot upload limit

function fmt(seconds: number) {
  const s = Math.floor(seconds);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** Best recording format this browser has. The server converts it to a Telegram voice (OGG/Opus). */
function pickMime() {
  for (const type of ['audio/ogg;codecs=opus', 'audio/webm;codecs=opus', 'audio/webm', 'audio/mp4']) {
    if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(type)) return type;
  }
  return '';
}

interface Recording {
  recorder: MediaRecorder;
  stream: MediaStream;
  audioCtx: AudioContext;
  chunks: Blob[];
  startedAt: number;
  raf: number;
  send: boolean;
}

interface Attachment {
  id: string;
  file: File;
  preview: string | null;
}

export interface ComposerHandle {
  addFiles: (files: FileList | File[]) => void;
}

type Mode = 'idle' | 'holding' | 'locked';

/**
 * Floating message bar, like Telegram.
 * - Empty box: the round button is a microphone. Hold it to record and release to send;
 *   slide left to cancel, slide up to lock (then you can let go and press send).
 * - Text or files: the button sends.
 * - 📎 attaches photos, videos and files (or paste / drop them). 😊 opens stickers.
 */
export function Composer({
  ref,
  placeholder,
  onSendText,
  onSendVoice,
  onSendMedia,
  onSendSticker,
  canSendMedia,
  canEditStickers,
}: {
  ref?: Ref<ComposerHandle>;
  placeholder: string;
  onSendText: (text: string) => void;
  onSendVoice: (audio: Blob, duration: number) => void;
  onSendMedia: (file: File, caption?: string) => void;
  /** Telegram only; without it the sticker button is hidden. */
  onSendSticker?: (sticker: StickerItem) => void;
  /** Files and voice messages. Without it only text can be sent. */
  canSendMedia: boolean;
  /** May add and remove sticker sets. */
  canEditStickers: boolean;
}) {
  const [draft, setDraft] = useState('');
  const [mode, setMode] = useState<Mode>('idle');
  const [elapsed, setElapsed] = useState(0);
  const [levels, setLevels] = useState<number[]>(() => Array(LIVE_BARS).fill(0.08));
  const [level, setLevel] = useState(0);
  const [drag, setDrag] = useState({ dx: 0, dy: 0 });
  const [hint, setHint] = useState<string | null>(null);
  const [files, setFiles] = useState<Attachment[]>([]);
  const [stickersOpen, setStickersOpen] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const rec = useRef<Recording | null>(null);
  // The click that follows a press-and-hold must not count as "send".
  const pressed = useRef(false);
  const hold = useRef<{ x: number; y: number; pressedAt: number; released: boolean; mode: Mode } | null>(null);

  useEffect(() => textareaRef.current?.focus(), []);

  useEffect(() => {
    if (!hint) return;
    const t = setTimeout(() => setHint(null), 3500);
    return () => clearTimeout(t);
  }, [hint]);

  // ---------- Attachments ----------
  const addFiles = useCallback(
    (list: FileList | File[]) => {
      if (!canSendMedia) {
        setHint('You can only send text.');
        return;
      }
      const next: Attachment[] = [];
      for (const file of Array.from(list)) {
        if (file.size > MAX_FILE) {
          setHint(`${file.name} is over 50 MB, Telegram's limit for bots.`);
          continue;
        }
        const preview = /^(image|video)\//.test(file.type) ? URL.createObjectURL(file) : null;
        next.push({ id: `${Date.now()}-${Math.random()}`, file, preview });
      }
      if (next.length) setFiles((f) => [...f, ...next].slice(0, 10));
      textareaRef.current?.focus();
    },
    [canSendMedia],
  );
  useImperativeHandle(ref, () => ({ addFiles }), [addFiles]);

  function removeFile(id: string) {
    setFiles((list) => {
      const gone = list.find((a) => a.id === id);
      if (gone?.preview) URL.revokeObjectURL(gone.preview);
      return list.filter((a) => a.id !== id);
    });
  }

  // ---------- Text ----------
  function autoGrow(el: HTMLTextAreaElement) {
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }

  function submit() {
    const text = draft.trim();
    if (files.length) {
      // Caption goes with the first file, like Telegram.
      files.forEach((a, i) => onSendMedia(a.file, i === 0 && text ? text : undefined));
      setFiles([]);
    } else if (text) {
      onSendText(text);
    } else {
      return;
    }
    setDraft('');
    requestAnimationFrame(() => {
      if (textareaRef.current) textareaRef.current.style.height = '';
    });
  }

  // ---------- Voice ----------
  const stopRecording = useCallback((send: boolean) => {
    const r = rec.current;
    if (r) {
      r.send = send;
      cancelAnimationFrame(r.raf);
      if (r.recorder.state !== 'inactive') r.recorder.stop();
    }
    hold.current = null;
    setMode('idle');
    setDrag({ dx: 0, dy: 0 });
  }, []);

  useEffect(() => () => stopRecording(false), [stopRecording]);

  // Permission to send files or voice taken away: drop what was waiting.
  useEffect(() => {
    if (canSendMedia) return;
    setFiles([]);
    setStickersOpen(false);
    stopRecording(false);
  }, [canSendMedia, stopRecording]);

  /** Opens the microphone and starts recording. Returns how long the permission step took (ms), or null on failure. */
  async function startRecording(): Promise<number | null> {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setHint('This browser can’t record audio.');
      return null;
    }
    const asked = performance.now();
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
    } catch (e) {
      setHint(
        (e as DOMException).name === 'NotAllowedError'
          ? 'Microphone is blocked. Allow it in the address bar, then try again.'
          : 'No microphone found.',
      );
      return null;
    }
    const waited = performance.now() - asked;

    const mimeType = pickMime();
    const recorder = new MediaRecorder(stream, mimeType ? { mimeType, audioBitsPerSecond: 48_000 } : undefined);
    const audioCtx = new AudioContext();
    const analyser = audioCtx.createAnalyser();
    analyser.fftSize = 1024;
    audioCtx.createMediaStreamSource(stream).connect(analyser);
    const samples = new Float32Array(analyser.fftSize);

    const r: Recording = { recorder, stream, audioCtx, chunks: [], startedAt: performance.now(), raf: 0, send: false };
    rec.current = r;
    recorder.ondataavailable = (e) => e.data.size && r.chunks.push(e.data);
    recorder.onstop = () => {
      r.stream.getTracks().forEach((t) => t.stop());
      void r.audioCtx.close();
      if (rec.current === r) rec.current = null;
      const duration = (performance.now() - r.startedAt) / 1000;
      if (!r.send) return;
      if (duration < MIN_HOLD_S + 0.2) {
        setHint('Hold to record, release to send');
        return;
      }
      onSendVoice(new Blob(r.chunks, { type: recorder.mimeType || mimeType || 'audio/webm' }), Math.round(duration));
    };
    recorder.start(250);

    let lastBar = 0;
    const tick = (now: number) => {
      const seconds = (now - r.startedAt) / 1000;
      setElapsed(seconds);
      if (seconds >= MAX_SECONDS) return stopRecording(true);
      if (now - lastBar > 90) {
        lastBar = now;
        analyser.getFloatTimeDomainData(samples);
        let sum = 0;
        for (const v of samples) sum += v * v;
        const lv = Math.min(1, Math.max(0.08, Math.sqrt(Math.sqrt(sum / samples.length)) * 1.6));
        setLevel(lv);
        setLevels((prev) => [...prev.slice(1), lv]);
      }
      r.raf = requestAnimationFrame(tick);
    };
    r.raf = requestAnimationFrame(tick);
    setElapsed(0);
    setLevels(Array(LIVE_BARS).fill(0.08));
    return waited;
  }

  async function onMicDown(e: React.PointerEvent<HTMLButtonElement>) {
    if (e.button !== 0 || mode !== 'idle') return;
    e.preventDefault();
    pressed.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    hold.current = { x: e.clientX, y: e.clientY, pressedAt: performance.now(), released: false, mode: 'holding' };
    setMode('holding');
    setDrag({ dx: 0, dy: 0 });

    const waited = await startRecording();
    const h = hold.current;
    if (waited === null) return stopRecording(false);
    if (!h) return stopRecording(false); // cancelled while the mic was opening
    if (h.released) {
      // The permission prompt took the press: keep recording hands-free.
      if (waited > 500) {
        h.mode = 'locked';
        setMode('locked');
      } else {
        stopRecording(false);
        setHint('Hold to record, release to send');
      }
    }
  }

  function onMicMove(e: React.PointerEvent<HTMLButtonElement>) {
    const h = hold.current;
    if (!h || h.mode !== 'holding' || h.released) return;
    const dx = Math.min(0, e.clientX - h.x);
    const dy = Math.min(0, e.clientY - h.y);
    if (dx < CANCEL_DX) return stopRecording(false);
    if (dy < LOCK_DY) {
      h.mode = 'locked';
      setMode('locked');
      setDrag({ dx: 0, dy: 0 });
      return;
    }
    setDrag({ dx, dy });
  }

  function onMicUp() {
    const h = hold.current;
    if (!h) return;
    h.released = true;
    if (h.mode !== 'holding' || !rec.current) return; // locked, or mic still opening
    if ((performance.now() - h.pressedAt) / 1000 < MIN_HOLD_S) {
      stopRecording(false);
      setHint('Hold to record, release to send');
    } else {
      stopRecording(true);
    }
  }

  // Locked recording: Enter sends, Esc cancels.
  useEffect(() => {
    if (mode !== 'locked') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        stopRecording(true);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        stopRecording(false);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [mode, stopRecording]);

  const recording = mode !== 'idle';
  const canSend = draft.trim().length > 0 || files.length > 0;
  const showSend = canSend || !canSendMedia;
  const cancelProgress = Math.min(1, -drag.dx / -CANCEL_DX);
  const lockProgress = Math.min(1, -drag.dy / -LOCK_DY);

  return (
    <div className="relative mx-auto flex max-w-3xl items-end gap-1.5 md:gap-2">
      {hint && (
        <div className="absolute -top-11 right-0 z-20 animate-in rounded-full bg-[var(--text)] px-3.5 py-1.5 text-xs whitespace-nowrap text-[var(--surface)] shadow-lg">
          {hint}
        </div>
      )}

      {stickersOpen && onSendSticker && (
        <StickerPicker
          canEdit={canEditStickers}
          onClose={() => setStickersOpen(false)}
          onPick={(item) => {
            onSendSticker(item);
            setStickersOpen(false);
          }}
        />
      )}

      {/* Attach, as its own round button like Telegram Desktop */}
      {canSendMedia && (
        <button
          onClick={() => fileInputRef.current?.click()}
          aria-label="Attach photo, video or file"
          title="Attach"
          disabled={recording}
          className="flex size-11 shrink-0 items-center justify-center rounded-full bg-[var(--surface)]/92 md:size-12 text-[var(--muted)] shadow-[0_4px_24px_rgba(0,0,0,0.10)] ring-1 ring-[var(--border)] backdrop-blur-xl transition hover:text-[var(--accent)] disabled:opacity-40"
        >
          <Paperclip className="size-[21px] -rotate-45" strokeWidth={1.8} />
        </button>
      )}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          if (e.target.files) addFiles(e.target.files);
          e.target.value = '';
        }}
      />
      <div className="flex min-w-0 flex-1 flex-col rounded-[24px] bg-[var(--surface)]/92 shadow-[0_4px_24px_rgba(0,0,0,0.10)] ring-1 ring-[var(--border)] backdrop-blur-xl transition focus-within:ring-[var(--accent)]/50">
        {/* Attachments waiting to be sent */}
        {files.length > 0 && !recording && (
          <div className="flex gap-2 overflow-x-auto px-3 pt-3">
            {files.map((a) => (
              <div key={a.id} className="group relative shrink-0">
                {a.preview && a.file.type.startsWith('image/') ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={a.preview}
                    alt={a.file.name}
                    className="size-20 rounded-xl object-cover ring-1 ring-[var(--border)]"
                  />
                ) : a.preview ? (
                  <video src={a.preview} muted className="size-20 rounded-xl bg-black object-cover" />
                ) : (
                  <div className="flex h-20 w-36 flex-col justify-center gap-1 rounded-xl bg-[var(--surface-2)] px-3 ring-1 ring-[var(--border)]">
                    <FileText className="size-5 text-[var(--accent)]" />
                    <span className="truncate text-xs font-medium">{a.file.name}</span>
                  </div>
                )}
                <button
                  onClick={() => removeFile(a.id)}
                  aria-label={`Remove ${a.file.name}`}
                  className="absolute -top-1.5 -right-1.5 flex size-5 items-center justify-center rounded-full bg-[var(--text)] text-[var(--surface)] shadow"
                >
                  <X className="size-3" />
                </button>
              </div>
            ))}
          </div>
        )}

        <div className="flex min-h-11 items-end md:min-h-12">
          {recording ? (
            <div className="flex h-11 flex-1 items-center gap-2 overflow-hidden pr-3 pl-2 md:h-12 md:gap-3 md:pl-2.5">
              {mode === 'locked' ? (
                <button
                  onClick={() => stopRecording(false)}
                  aria-label="Cancel recording"
                  title="Cancel (Esc)"
                  className="flex size-8 shrink-0 items-center justify-center rounded-full text-[var(--muted)] transition hover:bg-rose-500/10 hover:text-rose-500"
                >
                  <Trash2 className="size-[18px]" />
                </button>
              ) : (
                <span className="w-1" />
              )}
              <span className="size-2.5 shrink-0 animate-pulse rounded-full bg-rose-500" />
              <span className="w-10 shrink-0 text-sm font-medium tabular-nums">{fmt(elapsed)}</span>
              {mode === 'holding' ? (
                <span
                  className="flex flex-1 items-center justify-center gap-1 text-sm text-[var(--muted)] select-none"
                  style={{ transform: `translateX(${drag.dx * 0.6}px)`, opacity: 1 - cancelProgress * 0.8 }}
                >
                  <ChevronLeft className="size-4 animate-pulse" /> Slide to cancel
                </span>
              ) : (
                <div className="flex h-7 flex-1 items-center justify-end gap-[3px] overflow-hidden" aria-hidden>
                  {levels.map((v, i) => (
                    <span
                      key={i}
                      className="w-[3px] shrink-0 rounded-full bg-[var(--accent)] transition-[height] duration-100"
                      style={{ height: `${Math.round(v * 100)}%`, opacity: 0.35 + (i / LIVE_BARS) * 0.65 }}
                    />
                  ))}
                </div>
              )}
            </div>
          ) : (
            <>
              <textarea
                ref={textareaRef}
                rows={1}
                value={draft}
                onChange={(e) => {
                  setDraft(e.target.value);
                  autoGrow(e.target);
                }}
                onPaste={(e) => {
                  if (e.clipboardData.files.length) {
                    e.preventDefault();
                    addFiles(e.clipboardData.files);
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    submit();
                  }
                }}
                placeholder={files.length ? 'Add a caption…' : placeholder}
                className={`max-h-40 min-w-0 flex-1 resize-none bg-transparent py-2.5 pl-4 ${onSendSticker ? 'pr-1.5' : 'pr-4'} md:py-3 text-base leading-6 outline-none placeholder:text-[var(--muted)] md:text-[14.5px]`}
              />
              {onSendSticker && (
                <button
                  data-sticker-toggle
                  onClick={() => setStickersOpen((v) => !v)}
                  aria-label="Stickers"
                  title="Stickers"
                  className={`mr-1.5 mb-1.5 flex size-9 shrink-0 items-center justify-center rounded-full transition ${
                    stickersOpen ? 'text-[var(--accent)]' : 'text-[var(--muted)] hover:text-[var(--text)]'
                  }`}
                >
                  <Smile className="size-[23px]" strokeWidth={1.7} />
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {/* Round action button: mic (hold to record) or send. */}
      <div className="relative shrink-0">
        {mode === 'holding' && (
          <div
            className="absolute bottom-[calc(100%+14px)] left-1/2 flex w-10 -translate-x-1/2 flex-col items-center gap-1 rounded-full bg-[var(--surface)] py-2.5 text-[var(--muted)] shadow-lg ring-1 ring-[var(--border)]"
            style={{ transform: `translate(-50%, ${drag.dy * 0.5}px)`, color: lockProgress > 0.6 ? 'var(--accent)' : undefined }}
          >
            <Lock className="size-4" />
            <ChevronUp className="size-4 animate-bounce" />
          </div>
        )}
        <button
          disabled={!canSendMedia && !canSend}
          onPointerDown={canSendMedia && !canSend && mode === 'idle' ? onMicDown : undefined}
          onPointerMove={onMicMove}
          onPointerUp={onMicUp}
          onPointerCancel={() => stopRecording(false)}
          onClick={(e) => {
            if (pressed.current) {
              pressed.current = false;
              return;
            }
            if (mode === 'locked') return stopRecording(true);
            if (canSend) return submit();
            // Keyboard (Enter/Space on the button): record hands-free.
            if (e.detail === 0 && mode === 'idle') {
              hold.current = { x: 0, y: 0, pressedAt: performance.now(), released: true, mode: 'locked' };
              setMode('locked');
              void startRecording().then((w) => w === null && stopRecording(false));
            }
          }}
          onContextMenu={(e) => e.preventDefault()}
          aria-label={mode === 'locked' ? 'Send voice message' : showSend ? 'Send' : 'Hold to record a voice message'}
          title={mode === 'locked' ? 'Send (Enter)' : showSend ? 'Send (Enter)' : 'Hold to record, release to send'}
          className={`relative flex size-11 touch-none md:size-12 items-center justify-center rounded-full bg-gradient-to-br from-[var(--accent)] to-[var(--accent-2)] text-white shadow-lg shadow-violet-500/30 transition select-none active:brightness-110 disabled:opacity-50 ${
            mode === 'holding' ? 'scale-[1.35]' : 'hover:brightness-110'
          }`}
          style={
            mode === 'holding' ? { transform: `translate(${drag.dx * 0.25}px, ${drag.dy * 0.25}px) scale(1.35)` } : undefined
          }
        >
          {mode === 'holding' && (
            <span
              className="absolute inset-0 -z-10 rounded-full bg-[var(--accent)]/25 transition-transform duration-100"
              style={{ transform: `scale(${1 + level * 0.9})` }}
            />
          )}
          <span key={mode === 'locked' || showSend ? 'send' : 'mic'} className="relative animate-in">
            {mode === 'locked' || showSend ? <SendHorizontal className="size-5" /> : <Mic className="size-5" />}
          </span>
        </button>
      </div>
    </div>
  );
}
