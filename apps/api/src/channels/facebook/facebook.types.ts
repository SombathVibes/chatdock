/** The parts of Messenger webhook payloads we use. */
export interface WebhookBody {
  object?: string;
  entry?: { id: string; time: number; messaging?: MessagingEvent[] }[];
}

export interface MessagingEvent {
  sender: { id: string };
  recipient: { id: string };
  timestamp: number;
  message?: {
    mid: string;
    text?: string;
    is_echo?: boolean;
    app_id?: number | string;
    sticker_id?: number;
    attachments?: Attachment[];
  };
  postback?: { title?: string; payload?: string; mid?: string };
}

export interface Attachment {
  type: 'image' | 'video' | 'audio' | 'file' | 'location' | 'fallback' | 'template' | string;
  title?: string;
  url?: string;
  payload?: {
    url?: string;
    title?: string;
    sticker_id?: number;
    coordinates?: { lat: number; long: number };
  };
}
