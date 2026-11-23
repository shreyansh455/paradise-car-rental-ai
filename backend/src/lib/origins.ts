import os from 'node:os';
import { config } from '../config.ts';

/*
 * Which websites may call the API from a browser (CORS).
 *
 * Production: only the exact origins in CORS_ORIGINS.
 * Development (CORS_ALLOW_OWN_HOST, default on, refused in production): also any page served by this computer itself,
 * at whatever address it has right now (home Wi-Fi, office, a phone's hotspot, IPv4 or IPv6, or its .local name). The
 * laptop's address changes with every network; a fixed list broke the site each time it moved (BUG-064).
 */
let cached = { at: 0, hosts: new Set<string>() };

function ownHosts(): Set<string> {
  if (Date.now() - cached.at < 5000) return cached.hosts;
  const hosts = new Set<string>(['localhost', '127.0.0.1', '::1']);
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list ?? []) hosts.add(a.address.split('%')[0]!.toLowerCase());
  }
  const name = os.hostname().toLowerCase().replace(/\.local$/, '');
  hosts.add(name);
  hosts.add(`${name}.local`);
  cached = { at: Date.now(), hosts };
  return hosts;
}

export function originAllowed(origin: string | undefined): origin is string {
  if (!origin) return false;
  if (config.corsOrigins.includes(origin)) return true;
  if (!config.corsOwnHost) return false;
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return false;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
  return ownHosts().has(url.hostname.replace(/^\[|\]$/g, '').toLowerCase());
}
