'use client';

import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { LoaderCircle } from 'lucide-react';
import {
  PAGE_SIZE,
  api,
  type Channel,
  type ChannelItem,
  type Conversation,
  type Me,
  type Message,
  type StickerItem,
} from '@/lib/api';
import { connectLive } from '@/lib/live';
import { NewTeamDialog } from './NewTeamDialog';
import { refreshStickers } from './StickerPicker';
import { CHANNEL_META } from './Avatar';
import { ChatView } from './ChatView';
import { ChannelsPage } from './ChannelsPage';
import { ConversationList, type PageOption, type Tab } from './ConversationList';
import { EmptyState } from './EmptyState';
import { InfoPanel } from './InfoPanel';
import { Rail, type Source } from './Rail';
import { TeamPanel } from './TeamPanel';
import { Toasts, type Toast } from './Toasts';

interface Thread {
  messages: Message[];
  hasMore: boolean;
  loading: boolean;
  loadingOlder: boolean;
}

const EMPTY_THREAD: Thread = {
  messages: [],
  hasMore: false,
  loading: true,
  loadingOlder: false,
};

function byLatest(a: Conversation, b: Conversation) {
  return (b.lastMessageAt ? Date.parse(b.lastMessageAt) : 0) - (a.lastMessageAt ? Date.parse(a.lastMessageAt) : 0);
}

export function Inbox() {
  const [me, setMe] = useState<Me | null>(null);
  const [teamOpen, setTeamOpen] = useState(false);
  const [newTeamOpen, setNewTeamOpen] = useState(false);
  const [channels, setChannels] = useState<Channel[]>([]);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [loadingList, setLoadingList] = useState(true);
  // Threads are cached per conversation, so switching back is instant.
  const [threads, setThreads] = useState<Record<string, Thread>>({});
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [source, setSourceRaw] = useState<Source>('all');
  /** Facebook or Telegram view: only this Page's or account's chats (a channel id). */
  const [pageId, setPageId] = useState<string | null>(null);
  /** The Channels page (owners/admins) instead of the chat list. */
  const [view, setView] = useState<'inbox' | 'channels'>('inbox');
  /** Goes up when the server says the channel list changed. */
  const [channelsVersion, setChannelsVersion] = useState(0);
  const setSource = useCallback((s: Source) => {
    setSourceRaw(s);
    setPageId(null);
    setView('inbox');
  }, []);
  const [tab, setTab] = useState<Tab>('all');
  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query);
  const [infoOpen, setInfoOpen] = useState(false);
  const [connected, setConnected] = useState(false);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const searchRef = useRef<HTMLInputElement>(null);
  const selectedRef = useRef<string | null>(null);
  selectedRef.current = selectedId;

  const toast = useCallback((message: string) => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t.slice(-2), { id, message }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 5000);
  }, []);

  const patchThread = useCallback((id: string, fn: (t: Thread) => Thread) => {
    setThreads((all) => (all[id] ? { ...all, [id]: fn(all[id]) } : all));
  }, []);

  // Who is logged in. The API redirects to /login (or /change-password) if needed.
  useEffect(() => {
    api
      .me()
      .then((user) => (user.mustChangePassword ? window.location.replace('/change-password') : setMe(user)))
      .catch(() => {});
  }, []);

  // Back from "Connect Facebook Pages": say what happened, then clean the address bar.
  useEffect(() => {
    if (!me) return;
    const params = new URLSearchParams(window.location.search);
    const result = params.get('facebook');
    if (!result) return;
    if (result === 'connected') {
      const pages = params.get('pages');
      toast(pages ? `Facebook connected: ${pages}` : 'Facebook connected.');
      if (params.get('failed')) toast(`Could not connect: ${params.get('failed')}`);
      api
        .channels()
        .then(setChannels)
        .catch(() => {});
    } else {
      toast(params.get('message') ?? 'Facebook connection failed.');
    }
    history.replaceState(history.state, '', window.location.pathname);
  }, [me, toast]);

  // Initial load, once logged in.
  const loggedIn = !!me;
  useEffect(() => {
    if (!loggedIn) return;
    Promise.all([api.channels(), api.conversations()])
      .then(([ch, conv]) => {
        setChannels(ch);
        setConversations(conv);
      })
      .catch((e: Error) => toast(e.message))
      .finally(() => setLoadingList(false));
  }, [loggedIn, toast]);

  /** Load the newest messages of a chat, keeping any that are still being sent. */
  const loadThread = useCallback(
    (id: string) => {
      api
        .messages(id)
        .then((msgs) =>
          setThreads((all) => {
            const pending = all[id]?.messages.filter((m) => m.status) ?? [];
            return {
              ...all,
              [id]: {
                messages: [...msgs, ...pending],
                hasMore: msgs.length === PAGE_SIZE,
                loading: false,
                loadingOlder: false,
              },
            };
          }),
        )
        .catch((e: Error) => {
          toast(e.message);
          patchThread(id, (t) => ({ ...t, loading: false }));
        });
    },
    [patchThread, toast],
  );

  // Live updates.
  const meId = me?.id;
  useEffect(() => {
    if (!meId) return;
    const onMessage = ({ conversation, message }: { conversation: Conversation; message: Message }) => {
      const isOpen = selectedRef.current === conversation.id && document.visibilityState === 'visible';

      setThreads((all) => {
        const t = all[conversation.id];
        if (!t || t.messages.some((m) => m.id === message.id)) return all;
        let list = t.messages;
        // Our own reply arriving over the socket replaces its optimistic copy.
        if (message.direction === 'out') {
          const i = list.findIndex((m) => m.status === 'sending' && m.text === message.text);
          if (i !== -1) list = list.filter((_, j) => j !== i);
        }
        return {
          ...all,
          [conversation.id]: { ...t, messages: [...list, message] },
        };
      });

      if (isOpen && message.direction === 'in') void api.markRead(conversation.id);
      setConversations((prev) =>
        [
          {
            ...conversation,
            unreadCount: isOpen ? 0 : conversation.unreadCount,
          },
          ...prev.filter((c) => c.id !== conversation.id),
        ].sort(byLatest),
      );
      setChannels((prev) =>
        prev.some((c) => c.id === conversation.channel.id)
          ? prev
          : [...prev, { ...conversation.channel, externalId: '', active: true }],
      );
    };

    // A personal Telegram account was connected, approved or removed.
    const onChannels = () => {
      setChannelsVersion((v) => v + 1);
      api
        .channels()
        .then(setChannels)
        .catch(() => {});
    };

    const onRead = ({ conversationId }: { conversationId: string }) => {
      setConversations((prev) => prev.map((c) => (c.id === conversationId ? { ...c, unreadCount: 0 } : c)));
    };

    // An owner or admin changed what someone can do.
    const refreshMe = () =>
      void api
        .me()
        .then(setMe)
        .catch(() => {});
    const onAccess = ({ userId }: { userId: string }) => {
      if (userId === meId) refreshMe();
    };

    return connectLive({
      onConnect: (again) => {
        setConnected(true);
        if (!again) return;
        // Catch up on what arrived while we were disconnected.
        refreshMe();
        api
          .conversations()
          .then((list) => setConversations([...list].sort(byLatest)))
          .catch(() => {});
        const open = selectedRef.current;
        if (open) loadThread(open);
      },
      onDisconnect: () => setConnected(false),
      // Logged out, or another team was opened in this browser: load again (or go to the login page).
      onAuthRequired: () =>
        void api.session().then((user) => (user ? window.location.reload() : window.location.replace('/login'))),
      on: { 'message:new': onMessage, 'channels:changed': onChannels, 'conversation:read': onRead, 'access:changed': onAccess },
    });
  }, [meId, loadThread]);

  const openConversation = useCallback(
    (id: string) => {
      // Phones show one screen at a time: remember the chat in history so Back returns to the list.
      if (window.matchMedia('(max-width: 767px)').matches && !history.state?.dlChat) {
        history.pushState({ dlChat: true }, '');
      }
      setSelectedId(id);
      setConversations((prev) => prev.map((c) => (c.id === id ? { ...c, unreadCount: 0 } : c)));
      void api.markRead(id).catch(() => {});

      setThreads((all) => (all[id] ? all : { ...all, [id]: EMPTY_THREAD }));
      // Always refresh in the background; cached messages show immediately.
      loadThread(id);
    },
    [loadThread],
  );

  // From the Channels page: a Page shows its chats, a group opens its chat.
  const openFromChannels = useCallback(
    (item: ChannelItem) => {
      setView('inbox');
      if (item.kind !== 'telegram') {
        setSourceRaw(item.kind === 'facebook' ? 'facebook' : 'telegram');
        setPageId(item.id);
        setSelectedId(null);
      } else {
        setSourceRaw('telegram');
        setPageId(null);
        openConversation(item.id);
      }
    },
    [openConversation],
  );

  const loadOlder = useCallback(() => {
    const id = selectedRef.current;
    if (!id) return;
    const t = threads[id];
    const oldest = t?.messages.find((m) => !m.status);
    if (!t || !oldest || t.loadingOlder || !t.hasMore) return;
    patchThread(id, (x) => ({ ...x, loadingOlder: true }));
    api
      .messages(id, oldest.id)
      .then((older) =>
        patchThread(id, (x) => ({
          ...x,
          messages: [...older.filter((o) => !x.messages.some((m) => m.id === o.id)), ...x.messages],
          hasMore: older.length === PAGE_SIZE,
          loadingOlder: false,
        })),
      )
      .catch((e: Error) => {
        toast(e.message);
        patchThread(id, (x) => ({ ...x, loadingOlder: false }));
      });
  }, [threads, patchThread, toast]);

  // Optimistic send: show the bubble right away, confirm when the API answers.
  const send = useCallback(
    (conversationId: string, text: string, retryOf?: string) => {
      const tempId = retryOf ?? `tmp-${Date.now()}`;
      const temp: Message = {
        id: tempId,
        conversationId,
        direction: 'out',
        type: 'text',
        text,
        mediaRef: null,
        sentAt: new Date().toISOString(),
        sender: null,
        status: 'sending',
      };
      patchThread(conversationId, (t) => ({
        ...t,
        messages: retryOf ? t.messages.map((m) => (m.id === retryOf ? temp : m)) : [...t.messages, temp],
      }));

      api
        .send(conversationId, text)
        .then((saved) =>
          patchThread(conversationId, (t) => {
            const withoutTemp = t.messages.filter((m) => m.id !== tempId);
            return {
              ...t,
              messages: withoutTemp.some((m) => m.id === saved.id) ? withoutTemp : [...withoutTemp, saved],
            };
          }),
        )
        .catch((e: Error) => {
          toast(e.message);
          patchThread(conversationId, (t) => ({
            ...t,
            messages: t.messages.map((m) => (m.id === tempId ? { ...m, status: 'failed' } : m)),
          }));
        });
    },
    [patchThread, toast],
  );

  // Voice: same optimistic flow, playing the local recording until the upload finishes.
  const pendingVoice = useRef(new Map<string, { audio: Blob; duration: number }>());
  const sendVoice = useCallback(
    (conversationId: string, audio: Blob, duration: number, retryOf?: string) => {
      const tempId = retryOf ?? `tmp-${Date.now()}`;
      pendingVoice.current.set(tempId, { audio, duration });
      const localUrl = URL.createObjectURL(audio);
      const temp: Message = {
        id: tempId,
        conversationId,
        direction: 'out',
        type: 'voice',
        text: null,
        mediaRef: null,
        localUrl,
        sentAt: new Date().toISOString(),
        sender: null,
        status: 'sending',
      };
      patchThread(conversationId, (t) => ({
        ...t,
        messages: retryOf ? t.messages.map((m) => (m.id === retryOf ? temp : m)) : [...t.messages, temp],
      }));

      api
        .sendVoice(conversationId, audio, duration)
        .then((saved) => {
          pendingVoice.current.delete(tempId);
          patchThread(conversationId, (t) => {
            const withoutTemp = t.messages.filter((m) => m.id !== tempId);
            return {
              ...t,
              messages: withoutTemp.some((m) => m.id === saved.id) ? withoutTemp : [...withoutTemp, saved],
            };
          });
          setTimeout(() => URL.revokeObjectURL(localUrl), 10_000);
        })
        .catch((e: Error) => {
          toast(e.message);
          patchThread(conversationId, (t) => ({
            ...t,
            messages: t.messages.map((m) => (m.id === tempId ? { ...m, status: 'failed' } : m)),
          }));
        });
    },
    [patchThread, toast],
  );

  // Shared optimistic flow for photos, files and stickers: show now, swap in the saved message, mark failed on error.
  const pendingSend = useRef(new Map<string, () => Promise<Message>>());
  const sendOptimistic = useCallback(
    (
      conversationId: string,
      temp: Omit<Message, 'id' | 'conversationId' | 'direction' | 'sentAt' | 'sender' | 'status'>,
      run: () => Promise<Message>,
      retryOf?: string,
    ) => {
      const tempId = retryOf ?? `tmp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      pendingSend.current.set(tempId, run);
      const message: Message = {
        ...temp,
        id: tempId,
        conversationId,
        direction: 'out',
        sentAt: new Date().toISOString(),
        sender: null,
        status: 'sending',
      };
      patchThread(conversationId, (t) => ({
        ...t,
        messages: retryOf ? t.messages.map((m) => (m.id === retryOf ? message : m)) : [...t.messages, message],
      }));
      run()
        .then((saved) => {
          pendingSend.current.delete(tempId);
          patchThread(conversationId, (t) => {
            const withoutTemp = t.messages.filter((m) => m.id !== tempId);
            return {
              ...t,
              messages: withoutTemp.some((m) => m.id === saved.id) ? withoutTemp : [...withoutTemp, saved],
            };
          });
          if (temp.localUrl) setTimeout(() => URL.revokeObjectURL(temp.localUrl!), 30_000);
        })
        .catch((e: Error) => {
          toast(e.message);
          patchThread(conversationId, (t) => ({
            ...t,
            messages: t.messages.map((m) => (m.id === tempId ? { ...m, status: 'failed' } : m)),
          }));
        });
    },
    [patchThread, toast],
  );

  const sendMedia = useCallback(
    (conversationId: string, file: File, caption?: string) => {
      const kind: Message['type'] = /^image\/(jpeg|png|webp)$/.test(file.type)
        ? 'photo'
        : file.type === 'image/gif' || file.type.startsWith('video/')
          ? 'video'
          : file.type.startsWith('audio/')
            ? 'voice'
            : 'file';
      sendOptimistic(
        conversationId,
        {
          type: kind,
          text: caption ?? null,
          mediaRef: null,
          localUrl: URL.createObjectURL(file),
          meta: kind === 'file' ? { fileName: file.name, fileSize: file.size } : null,
        },
        () => api.sendMedia(conversationId, file, caption),
      );
    },
    [sendOptimistic],
  );

  const sendSticker = useCallback(
    (conversationId: string, sticker: StickerItem) => {
      sendOptimistic(
        conversationId,
        {
          type: 'sticker',
          text: sticker.emoji,
          mediaRef: sticker.fileId,
          meta: { stickerFormat: sticker.format },
        },
        () => api.sendSticker(conversationId, sticker.fileId).finally(refreshStickers),
      );
    },
    [sendOptimistic],
  );

  const unread = useMemo(() => {
    const counts: Record<Source, number> = { all: 0, telegram: 0, facebook: 0 };
    for (const c of conversations) {
      counts.all += c.unreadCount;
      counts[c.channel.type] += c.unreadCount;
    }
    return counts;
  }, [conversations]);

  const visible = useMemo(() => {
    const q = deferredQuery.trim().toLowerCase();
    return conversations.filter((c) => {
      if (source !== 'all' && c.channel.type !== source) return false;
      if (pageId && c.channel.id !== pageId) return false;
      if (tab === 'unread' && !c.unreadCount) return false;
      if ((tab === 'group' || tab === 'private') && c.type !== tab) return false;
      if (q && !c.title.toLowerCase().includes(q) && !c.lastMessagePreview?.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [conversations, source, pageId, tab, deferredQuery]);

  // Facebook Pages (or Telegram accounts) for the "All Pages ▾" picker, with unread counts.
  const pages = useMemo<PageOption[]>(() => {
    const unreadBy = new Map<string, number>();
    for (const c of conversations)
      if (c.channel.type === source) unreadBy.set(c.channel.id, (unreadBy.get(c.channel.id) ?? 0) + c.unreadCount);
    return channels
      .filter((ch) => ch.type === source)
      .map((ch) => ({
        id: ch.id,
        name: ch.name,
        unread: unreadBy.get(ch.id) ?? 0,
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [channels, conversations, source]);
  const canManage = !!me?.permissions.channels;
  // Permission taken away while the page was open.
  useEffect(() => {
    if (!me) return;
    if (!me.permissions.channels) setView('inbox');
    if (!me.permissions.team) setTeamOpen(false);
  }, [me]);

  const closeNewTeam = useCallback(() => setNewTeamOpen(false), []);

  const openChannels = useCallback(() => {
    setSelectedId(null);
    setInfoOpen(false);
    setView('channels');
  }, []);

  // Keyboard: ⌘K / Ctrl+K search, Alt+↑/↓ switch chat, Esc closes.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (document.querySelector('[role="dialog"]')) return; // dialogs handle their own keys
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
      } else if (e.altKey && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
        e.preventDefault();
        const i = visible.findIndex((c) => c.id === selectedRef.current);
        const next = visible[e.key === 'ArrowDown' ? i + 1 : Math.max(i - 1, 0)];
        if (next) openConversation(next.id);
      } else if (e.key === 'Escape') {
        if (document.activeElement === searchRef.current) {
          setQuery('');
          searchRef.current?.blur();
        } else if (infoOpen) setInfoOpen(false);
        else setSelectedId(null);
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [visible, openConversation, infoOpen]);

  // Unread count in the browser tab title.
  useEffect(() => {
    document.title = unread.all ? `(${unread.all}) ChatDock` : 'ChatDock';
  }, [unread.all]);

  const logout = useCallback(async () => {
    await api.logout().catch(() => {});
    window.location.replace('/login');
  }, []);

  const selected = conversations.find((c) => c.id === selectedId) ?? null;
  const thread = selectedId ? (threads[selectedId] ?? EMPTY_THREAD) : null;

  // Nothing private is rendered until the session is confirmed.
  // Back to the list (phones). Uses history when we pushed a state, so the Back gesture and button agree.
  const closeChat = useCallback(() => {
    if (history.state?.dlChat) history.back();
    else {
      setSelectedId(null);
      setInfoOpen(false);
    }
  }, []);
  useEffect(() => {
    const onPop = () => {
      setSelectedId(null);
      setInfoOpen(false);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  if (!me) {
    return (
      <div className="flex h-dvh items-center justify-center text-[var(--muted)]">
        <LoaderCircle className="size-6 animate-spin" />
      </div>
    );
  }

  return (
    <div className="flex h-dvh flex-col overflow-hidden md:flex-row">
      <Rail
        hidden={!!selected && view === 'inbox'}
        channelsOpen={view === 'channels'}
        onChannels={canManage ? openChannels : undefined}
        source={source}
        onSource={setSource}
        unread={unread}
        connected={connected}
        me={me}
        onTeam={() => setTeamOpen(true)}
        onNewTeam={() => setNewTeamOpen(true)}
        onLogout={logout}
        onError={toast}
      />
      {view === 'channels' ? (
        <ChannelsPage
          reloadKey={channelsVersion}
          onOpen={openFromChannels}
          onChanged={() =>
            api
              .channels()
              .then(setChannels)
              .catch(() => {})
          }
          onError={toast}
        />
      ) : (
        <>
          <ConversationList
            ref={searchRef}
            hidden={!!selected}
            teamName={me.teamName}
            title={source === 'all' ? 'Inbox' : CHANNEL_META[source].label}
            pages={source === 'all' ? undefined : pages}
            pageKind={source === 'all' ? undefined : source}
            pageId={pageId}
            onPage={setPageId}
            onManage={canManage ? openChannels : undefined}
            channels={channels}
            conversations={visible}
            loading={loadingList}
            selectedId={selectedId}
            onSelect={openConversation}
            tab={tab}
            onTab={setTab}
            query={query}
            onQuery={setQuery}
            unreadTotal={unread[source]}
          />
          {selected && thread ? (
            <>
              <ChatView
                meId={me.id}
                can={me.permissions}
                conversation={selected}
                messages={thread.messages}
                loading={thread.loading && thread.messages.length === 0}
                hasMore={thread.hasMore}
                loadingOlder={thread.loadingOlder}
                onLoadOlder={loadOlder}
                onSend={(text) => send(selected.id, text)}
                onSendVoice={(audio, duration) => sendVoice(selected.id, audio, duration)}
                onSendMedia={(file, caption) => sendMedia(selected.id, file, caption)}
                onSendSticker={(sticker) => sendSticker(selected.id, sticker)}
                onRetry={(m) => {
                  const voice = pendingVoice.current.get(m.id);
                  const other = pendingSend.current.get(m.id);
                  if (voice) sendVoice(selected.id, voice.audio, voice.duration, m.id);
                  else if (other) sendOptimistic(selected.id, m, other, m.id);
                  else if (m.text) send(selected.id, m.text, m.id);
                }}
                infoOpen={infoOpen}
                onToggleInfo={() => setInfoOpen((v) => !v)}
                onBack={closeChat}
              />
              {infoOpen && <InfoPanel conversation={selected} messages={thread.messages} onClose={() => setInfoOpen(false)} />}
            </>
          ) : (
            <EmptyState channels={channels} onConnect={canManage ? openChannels : undefined} />
          )}
        </>
      )}
      {teamOpen && <TeamPanel me={me} onClose={() => setTeamOpen(false)} onError={toast} />}
      {newTeamOpen && <NewTeamDialog onClose={closeNewTeam} />}
      <Toasts toasts={toasts} onDismiss={(id) => setToasts((t) => t.filter((x) => x.id !== id))} />
    </div>
  );
}
