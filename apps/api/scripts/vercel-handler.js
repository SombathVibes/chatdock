// Vercel's entry point: every request goes to the NestJS app.
// scripts/build-vercel.mjs packs this and the app into dist/vercel.js.
import { createApp } from '../dist/app.js';

let ready;

async function start() {
  const app = await createApp();
  await app.init();
  const fastify = app.getHttpAdapter().getInstance();
  await fastify.ready();
  return fastify;
}

export default async function handler(req, res) {
  // One app per running copy. A failed start is tried again on the next request.
  ready ??= start().catch((err) => {
    ready = undefined;
    throw err;
  });
  const fastify = await ready;
  await new Promise((resolve) => {
    res.on('close', resolve);
    fastify.server.emit('request', req, res);
  });
}
