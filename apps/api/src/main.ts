import { Logger } from '@nestjs/common';
import { createApp } from './app.js';

const app = await createApp();
app.enableShutdownHooks();

const port = Number(process.env.PORT ?? 3001);
// 127.0.0.1 = only this computer can connect. Use HOST=0.0.0.0 behind a reverse proxy in production.
const host = process.env.HOST ?? '127.0.0.1';
await app.listen(port, host);
new Logger('Bootstrap').log(`API listening on http://${host}:${port}/api`);
