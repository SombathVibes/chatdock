import 'reflect-metadata';
import compress from '@fastify/compress';
import cookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import { HttpException, HttpStatus, Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { AppModule } from './app.module.js';

try {
  process.loadEnvFile('.env');
} catch {
  // No .env file: rely on the real environment.
}

async function bootstrap() {
  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule,
    new FastifyAdapter({
      bodyLimit: 1024 * 1024,
      // The web app forwards requests from this machine; trust its X-Forwarded-For
      // so we see the real client IP. Behind another proxy, set TRUST_PROXY to its address.
      trustProxy: process.env.TRUST_PROXY ?? 'loopback',
    }),
    // rawBody: Facebook signs the exact bytes of each webhook.
    { bufferLogs: true, rawBody: true },
  );

  await app.register(cookie as never);
  // Off by default; enabled per route with @RouteConfig({ rateLimit }).
  await app.register(rateLimit as never, {
    global: false,
    hook: 'preHandler', // runs after body parsing, so the key can include the username
    keyGenerator: (req: { ip: string; body?: { username?: unknown } }) => {
      const username = typeof req.body?.username === 'string' ? req.body.username.trim().toLowerCase() : '';
      return `${req.ip}|${username}`;
    },
    // Throw a Nest HttpException so the response is a clean 429, not a 500.
    errorResponseBuilder: (_req: unknown, ctx: { ttl: number }) =>
      new HttpException(
        `Too many attempts. Try again in ${Math.ceil(ctx.ttl / 1000)} seconds.`,
        HttpStatus.TOO_MANY_REQUESTS,
      ),
  });
  // gzip only: brotli at default quality costs more CPU than it saves on JSON this size.
  await app.register(compress as never, { encodings: ['gzip', 'deflate'], threshold: 1024 });

  // The browser reaches the API through the web app (same origin), so CORS stays closed
  // except for the configured web origin.
  app.enableCors({ origin: process.env.WEB_ORIGIN ?? 'http://localhost:3000', credentials: true });
  app.setGlobalPrefix('api');

  // Voice uploads arrive as raw audio bytes (up to 20 MB, Telegram's bot upload limit for voice is higher).
  app
    .getHttpAdapter()
    .getInstance()
    .addContentTypeParser(/^audio\//, { parseAs: 'buffer', bodyLimit: 20 * 1024 * 1024 }, (_req, body, done) => done(null, body));
  // Photos, videos and files (Telegram's bot upload limit is 50 MB).
  app
    .getHttpAdapter()
    .getInstance()
    .addContentTypeParser('application/octet-stream', { parseAs: 'buffer', bodyLimit: 50 * 1024 * 1024 }, (_req, body, done) =>
      done(null, body),
    );
  app.enableShutdownHooks();

  const port = Number(process.env.PORT ?? 3001);
  // 127.0.0.1 = only this computer can connect. Use HOST=0.0.0.0 behind a reverse proxy in production.
  const host = process.env.HOST ?? '127.0.0.1';
  await app.listen(port, host);
  new Logger('Bootstrap').log(`API listening on http://${host}:${port}/api`);
}

void bootstrap();
