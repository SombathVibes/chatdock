// The browser only talks to this web app; next.config.ts forwards /api and /socket.io
// to the API. One origin means the login cookie just works and CORS stays closed.

export type ChannelType = 'telegram' | 'facebook';
export type Role = 'owner' | 'admin' | 'agent';

export interface Channel {
  id: string;
  type: ChannelType;
  name: string;
  externalId: string;
}

export interface FacebookStatus {
  webhookReady: boolean;
  appIdSet: boolean;
  /** The "Connect Facebook Pages" button can be used. */
  loginReady: boolean;
  pages: { id: string; name: string; source: 'login' | 'env' }[];
}

export interface Conversation {
  id: string;
  type: 'private' | 'group';
  title: string;
  externalId: string;
  lastMessageAt: string | null;
  lastMessagePreview: string | null;
  unreadCount: number;
  channel: { id: string; type: ChannelType; name: string };
}

export interface Message {
  id: string;
  conversationId: string;
  direction: 'in' | 'out';
  type: 'text' | 'photo' | 'sticker' | 'file' | 'voice' | 'video' | 'system' | 'location' | 'other';
  text: string | null;
  mediaRef: string | null;
  /** Locations and venues: coordinates and place name. */
  meta?: {
    latitude?: number;
    longitude?: number;
    title?: string;
    address?: string;
    live?: boolean;
    stickerFormat?: 'static' | 'video' | 'animated';
    stickerSet?: string;
    fileName?: string;
    fileSize?: number;
  } | null;
  sentAt: string;
  sender: { name: string; username: string | null } | null;
  /** For replies sent from the inbox: the team member who sent it. */
  sentBy?: { id: string; displayName: string } | null;
  /** Client-only: optimistic message still being sent, or failed. */
  status?: 'sending' | 'failed';
  /** Local recording shown while a voice message is still uploading. */
  localUrl?: string;
}

export interface ChannelItem {
  kind: 'facebook' | 'telegram';
  /** Facebook: the channel id. Telegram: the group's conversation id. */
  id: string;
  externalId: string;
  name: string;
  chats: number;
  unread: number;
  lastMessageAt: string | null;
  removable: boolean;
}

export interface ChannelsOverview {
  telegram: { connected: boolean; username: string | null };
  facebook: { loginReady: boolean };
  items: ChannelItem[];
}

export interface Me {
  id: string;
  username: string;
  displayName: string;
  role: Role;
  mustChangePassword: boolean;
}

export interface TeamMember extends Me {
  disabledAt: string | null;
  lastLoginAt: string | null;
  createdAt: string;
}

export const PAGE_SIZE = 50;

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
  }
}

/** Send the browser to the right auth page when the API says so. */
function redirectForAuth(err: ApiError) {
  if (typeof window === 'undefined') return;
  const path = window.location.pathname;
  if (err.status === 401 && path !== '/login') window.location.replace('/login');
  if (err.code === 'PASSWORD_CHANGE_REQUIRED' && path !== '/change-password') {
    window.location.replace('/change-password');
  }
}

async function request<T>(path: string, init?: RequestInit & { noRedirect?: boolean }): Promise<T> {
  const res = await fetch(`/api${path}`, {
    ...init,
    // Fastify rejects an empty body labelled as JSON, so only set it when sending one.
    headers: { ...(init?.body ? { 'Content-Type': 'application/json' } : {}), ...init?.headers },
  });
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    const message = Array.isArray(body?.message) ? body.message.join(', ') : body?.message;
    const err = new ApiError(message ?? `Request failed (${res.status})`, res.status, body?.code);
    if (!init?.noRedirect) redirectForAuth(err);
    throw err;
  }
  return res.status === 204 ? (undefined as T) : res.json();
}

const post = (body?: unknown): RequestInit => ({
  method: 'POST',
  body: body === undefined ? undefined : JSON.stringify(body),
});

export interface StickerItem {
  fileId: string;
  thumbId: string | null;
  emoji: string | null;
  format: 'static' | 'video' | 'animated';
}
export interface StickerSetData {
  name: string;
  title: string;
  stickers: StickerItem[];
}
export interface DiscoverSet {
  name: string;
  title: string;
  count: number;
  preview: StickerItem[];
  added: boolean;
}
export interface StickerPickerData {
  recent: StickerItem[];
  sets: StickerSetData[];
}

export interface LinkPreviewData {
  url: string;
  title: string | null;
  description: string | null;
  image: string | null;
  siteName: string | null;
  favicon: string | null;
}

export const api = {
  linkPreview: (url: string) =>
    request<{ preview: LinkPreviewData | null }>(`/link-preview?url=${encodeURIComponent(url)}`).then((r) => r.preview),
  // Inbox
  channels: () => request<Channel[]>('/channels'),
  /** Admins only. */
  facebookStatus: () => request<FacebookStatus>('/channels/facebook/status'),
  disconnectFacebookPage: (pageId: string) =>
    request<void>(`/channels/facebook/pages/${encodeURIComponent(pageId)}`, { method: 'DELETE' }),
  /** Admins only: every connected Facebook Page and Telegram group. */
  channelsOverview: () => request<ChannelsOverview>('/channels/overview'),
  leaveTelegramGroup: (conversationId: string) =>
    request<void>(`/channels/telegram/groups/${conversationId}`, { method: 'DELETE' }),
  conversations: () => request<Conversation[]>('/conversations'),
  messages: (id: string, before?: string) =>
    request<Message[]>(`/conversations/${id}/messages?limit=${PAGE_SIZE}${before ? `&before=${before}` : ''}`),
  markRead: (id: string) => request<void>(`/conversations/${id}/read`, post()),
  send: (id: string, text: string) => request<Message>(`/conversations/${id}/messages`, post({ text })),
  sendSticker: (id: string, fileId: string) => request<Message>(`/conversations/${id}/sticker`, post({ fileId })),
  sendMedia: (id: string, file: File, caption?: string) =>
    request<Message>(
      `/conversations/${id}/media?name=${encodeURIComponent(file.name)}&type=${encodeURIComponent(file.type)}${
        caption ? `&caption=${encodeURIComponent(caption)}` : ''
      }`,
      { method: 'POST', body: file, headers: { 'Content-Type': 'application/octet-stream' } },
    ),
  stickers: () => request<StickerPickerData>('/stickers'),
  stickerSet: (name: string) => request<StickerSetData & { added: boolean }>(`/stickers/sets/${encodeURIComponent(name)}`),
  discoverStickers: () => request<DiscoverSet[]>('/stickers/discover'),
  addStickerSet: (link: string) => request<StickerSetData>('/stickers/sets', post({ link })),
  removeStickerSet: (name: string) => request<void>(`/stickers/sets/${encodeURIComponent(name)}`, { method: 'DELETE' }),
  sendVoice: (id: string, audio: Blob, duration: number) =>
    request<Message>(`/conversations/${id}/voice?duration=${duration}`, {
      method: 'POST',
      body: audio,
      headers: { 'Content-Type': audio.type || 'audio/webm' },
    }),

  // Auth
  login: (username: string, password: string) =>
    request<Me>('/auth/login', { ...post({ username, password }), noRedirect: true }),
  logout: () => request<void>('/auth/logout', { ...post(), noRedirect: true }),
  me: () => request<Me>('/auth/me'),
  changePassword: (currentPassword: string, newPassword: string) =>
    request<void>('/auth/password', post({ currentPassword, newPassword })),

  // Team
  users: () => request<TeamMember[]>('/users'),
  createUser: (input: { username: string; displayName: string; role: Role }) =>
    request<{ user: Me; temporaryPassword: string }>('/users', post(input)),
  updateUser: (id: string, patch: { displayName?: string; role?: Role; disabled?: boolean }) =>
    request<Me>(`/users/${id}`, { method: 'PATCH', body: JSON.stringify(patch) }),
  resetPassword: (id: string) => request<{ temporaryPassword: string }>(`/users/${id}/reset-password`, post()),
};

export function mediaUrl(message: Message) {
  if (message.localUrl) return message.localUrl;
  if (!message.mediaRef) return null;
  // "local:<id>" = a copy kept on our server (Facebook media); anything else is a Telegram file_id.
  if (message.mediaRef.startsWith('local:')) return `/api/media/local/${message.mediaRef.slice(6)}`;
  return `/api/media/telegram/${message.mediaRef}`;
}
