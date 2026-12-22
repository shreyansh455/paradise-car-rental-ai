import { createServer } from 'node:http';
import { config } from './config.ts';
import { createApp } from './app.ts';
import { migrate } from './db/migrate.ts';
import { pool } from './db/pool.ts';
import { startJobs } from './jobs.ts';
import { startTrackingPoller } from './modules/tracking/poller.ts';
import { attachRealtime, closeRealtime } from './lib/realtime.ts';
import { log } from './lib/logger.ts';

await migrate();
const app = createApp();
const server = createServer(app);
attachRealtime(server);
server.listen(config.PORT, config.HOST, () => {
  log.info('Paradise API listening', {
    port: config.PORT,
    host: config.HOST,
    env: config.NODE_ENV,
    payments: config.paymentsEnabled ? 'razorpay' : 'not configured',
    sms: config.SMS_PROVIDER,
    email: config.EMAIL_PROVIDER,
    push: config.FCM_SERVICE_ACCOUNT_JSON ? 'fcm' : 'not configured',
    assistant: config.assistantEnabled ? 'gemini' : 'not configured',
    realtime: 'socket.io',
  });
});
const stopJobs = config.JOBS_ENABLED === 'true' ? startJobs() : () => undefined;
const stopTracking = config.JOBS_ENABLED === 'true' ? startTrackingPoller() : () => undefined;

async function shutdown(signal: string) {
  log.info('shutting down', { signal });
  stopJobs();
  stopTracking();
  await closeRealtime();
  server.close(() => void pool.end().then(() => process.exit(0)));
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
