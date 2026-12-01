import { resolve } from 'node:path';
import { serve } from '@hono/node-server';
import { ZeloStore } from './db.js';
import { createApp } from './app.js';
import { createWebPushSender } from './push.js';
import { startNotificationWorker } from './worker.js';

const port = Number(process.env.PORT ?? 3456);
const host = process.env.HOST ?? '0.0.0.0';
const dbPath = process.env.ZELO_DB_PATH ?? resolve(process.cwd(), 'data/zelo.db');

const store = new ZeloStore(dbPath);
const pushSender = createWebPushSender(store.getVapidKeys());
const app = createApp(store, { pushSender });
const stopWorker = startNotificationWorker(store, pushSender, 15_000);

const server = serve(
  {
    fetch: app.fetch,
    port,
    hostname: host,
  },
  (info) => {
    console.log(`Zelo rodando em http://${info.address === '0.0.0.0' ? 'localhost' : info.address}:${info.port}`);
  },
);

function shutdown() {
  stopWorker();
  server.close();
  store.close();
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
