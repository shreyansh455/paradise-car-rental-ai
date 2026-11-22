import { config } from '../../config.ts';
import { log } from '../../lib/logger.ts';
import { activeProvider } from './providers.ts';
import { ensureSimulatedTrackers, prunePositions, syncLatest } from './service.ts';

/**
 * Controlled polling of the GPS provider every GPS_POLL_SECONDS (no webhooks until the vendor documents them).
 * One request per interval for all trackers, back-off after failures (in syncLatest), and hourly pruning of old
 * history. Off when GPS_PROVIDER=none.
 */
export function startTrackingPoller(): () => void {
  const provider = activeProvider();
  if (!provider) return () => undefined;
  let stopped = false;
  let lastPrune = 0;

  const tick = async () => {
    if (stopped) return;
    try {
      await syncLatest();
      if (Date.now() - lastPrune > 3_600_000) {
        lastPrune = Date.now();
        const removed = await prunePositions();
        if (removed) log.info('gps history pruned', { removed });
      }
    } catch (err) {
      log.warn('gps poll error', { error: String(err) });
    }
  };

  void (async () => {
    try {
      await ensureSimulatedTrackers();
    } catch (err) {
      log.warn('simulated trackers not created', { error: String(err) });
    }
    await tick();
  })();
  const timer = setInterval(() => void tick(), config.GPS_POLL_SECONDS * 1000);
  timer.unref();
  log.info('gps tracking started', { provider: provider.source, everySeconds: config.GPS_POLL_SECONDS });
  return () => {
    stopped = true;
    clearInterval(timer);
  };
}
