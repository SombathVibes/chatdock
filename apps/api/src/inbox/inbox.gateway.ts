import { Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import {
  WebSocketGateway,
  WebSocketServer,
  type OnGatewayConnection,
} from '@nestjs/websockets';
import type { Subscription } from 'rxjs';
import type { Server, Socket } from 'socket.io';
import { SESSION_COOKIE } from '../auth/auth.decorators.js';
import { AuthService } from '../auth/auth.service.js';
import { EdgeService } from '../edge/edge.service.js';

const AUTHED = 'authed';

function readCookie(header: string | undefined, name: string) {
  for (const part of header?.split(';') ?? []) {
    const i = part.indexOf('=');
    if (i !== -1 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return undefined;
}

/** Pushes inbox events to logged-in browsers only. */
@WebSocketGateway({
  cors: {
    // Read at request time: decorators run before .env is loaded.
    origin: (origin: string | undefined, cb: (err: Error | null, ok?: boolean) => void) =>
      cb(null, !origin || origin === (process.env.WEB_ORIGIN ?? 'http://localhost:3000')),
    credentials: true,
  },
})
export class InboxGateway implements OnGatewayConnection, OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(InboxGateway.name);
  private sub?: Subscription;

  @WebSocketServer()
  server: Server;

  constructor(
    private readonly auth: AuthService,
    private readonly edge: EdgeService,
  ) {}

  async handleConnection(client: Socket) {
    const session = await this.auth
      .validate(readCookie(client.handshake.headers.cookie, SESSION_COOKIE))
      .catch(() => null);
    if (!session || session.user.mustChangePassword) {
      client.emit('auth:required');
      client.disconnect(true);
      return;
    }
    client.data.userId = session.user.id;
    client.data.tokenHash = session.tokenHash;
    await client.join([AUTHED, `user:${session.user.id}`]);
  }

  onModuleInit() {
    // Logout, password change or disabling an account closes that user's live connections.
    this.sub = this.auth.revoked$.subscribe(async ({ userId, tokenHash }) => {
      if (this.edge.enabled) return this.edge.kick({ userId, tokenHash });
      if (!this.server) return;
      const sockets = await this.server.in(userId ? `user:${userId}` : AUTHED).fetchSockets();
      for (const s of sockets) {
        if (userId || s.data.tokenHash === tokenHash) {
          s.emit('auth:required');
          s.disconnect(true);
        }
      }
    });
  }

  onModuleDestroy() {
    this.sub?.unsubscribe();
  }

  emit(event: string, payload: unknown) {
    if (this.edge.enabled) return this.edge.emit(event, payload);
    this.server?.to(AUTHED).emit(event, payload);
  }
}
