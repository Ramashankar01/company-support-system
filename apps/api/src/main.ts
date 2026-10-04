// Load a .env file (never overrides variables already set in the environment). Order: ENV_FILE, ./.env, repo root in development.
for (const candidate of [process.env.ENV_FILE, '.env', new URL('../../../.env', import.meta.url)]) {
  if (!candidate) continue;
  try { process.loadEnvFile(candidate); break; } catch { /* try the next location */ }
}

import { configWarnings, loadConfig, processWebhookDeliveries, runAutomation, trustSystemCertificates } from '@cs/core';
import { createDataStore } from '@cs/db';
import { buildApp } from './app';
import { LocalDiskStorage } from './localStorage';

trustSystemCertificates(); // outbound HTTPS (AI providers, webhooks) behind a corporate TLS proxy; verification stays on
const cfg = loadConfig();
const store = createDataStore();
const app = await buildApp(store, cfg, { logger: true, storage: new LocalDiskStorage(process.env.UPLOAD_DIR ?? './uploads') });
for (const w of configWarnings(cfg)) app.log.warn(w);

// In-process delivery worker. Swap for BullMQ/SQS consumers by calling the same function from a queue handler.
const timer = setInterval(() => processWebhookDeliveries(store, cfg).catch((e) => app.log.error(e)), 5_000);
// SLA warnings/breaches and timed escalation. Idempotent, so any interval (or a queue worker) can drive it.
const automationTimer = setInterval(() => runAutomation(store, cfg).catch((e) => app.log.error(e)), 60_000);

const port = Number(process.env.PORT ?? 4000);
await app.listen({ port, host: process.env.HOST ?? '127.0.0.1' });
app.log.info(`API docs at http://localhost:${port}/docs`);

// Graceful shutdown: stop taking work, let in-flight requests finish, close the database. A hard exit follows if that hangs.
let stopping = false;
async function shutdown(signal: string) {
  if (stopping) return;
  stopping = true;
  app.log.info({ signal }, 'shutting down');
  const hard = setTimeout(() => process.exit(1), 15_000);
  hard.unref();
  clearInterval(timer); clearInterval(automationTimer);
  try { await app.close(); await store.disconnect(); } catch (e) { app.log.error(e); }
  process.exit(0);
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('unhandledRejection', (e) => app.log.error({ err: e }, 'unhandled rejection'));
