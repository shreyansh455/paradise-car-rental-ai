/**
 * Test-only stand-in for Google's public signing keys (the JWKS endpoint), plus a helper that signs
 * ID tokens the way Google does. Production verifies against https://www.googleapis.com/oauth2/v3/certs;
 * config.ts refuses to start production with GOOGLE_JWKS_URL overridden.
 */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { SignJWT, exportJWK, generateKeyPair } from 'jose';

export const WEB_CLIENT_ID = 'test-web-client.apps.googleusercontent.com';
export const ANDROID_CLIENT_ID = 'test-android-client.apps.googleusercontent.com';

type PrivateKey = Awaited<ReturnType<typeof generateKeyPair>>['privateKey'];
let googleKey: PrivateKey;
let strangerKey: PrivateKey;

export async function startFakeGoogle(): Promise<{ jwksUrl: string; server: Server }> {
  const pair = await generateKeyPair('RS256', { extractable: true });
  googleKey = pair.privateKey;
  strangerKey = (await generateKeyPair('RS256')).privateKey;
  const jwk = { ...(await exportJWK(pair.publicKey)), kid: 'test-key-1', alg: 'RS256', use: 'sig' };
  const server = createServer((req, res) => {
    if (req.url === '/certs') res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ keys: [jwk] }));
    else res.writeHead(404).end();
  });
  server.listen(0);
  await new Promise<void>((r) => server.once('listening', () => r()));
  return { jwksUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/certs`, server };
}

export interface TokenOptions {
  sub?: string;
  email?: string;
  emailVerified?: boolean;
  name?: string;
  audience?: string;
  issuer?: string;
  /** Absolute expiry (seconds since epoch); defaults to one hour from now. */
  expiresAt?: number;
  /** Sign with a key Google never published. */
  forged?: boolean;
}

export async function googleIdToken(o: TokenOptions = {}): Promise<string> {
  return new SignJWT({ email: o.email ?? 'asha.google@example.com', email_verified: o.emailVerified ?? true, name: o.name ?? 'Asha Verma' })
    .setProtectedHeader({ alg: 'RS256', kid: 'test-key-1', typ: 'JWT' })
    .setSubject(o.sub ?? '110000000000000000001')
    .setIssuer(o.issuer ?? 'https://accounts.google.com')
    .setAudience(o.audience ?? WEB_CLIENT_ID)
    .setIssuedAt()
    .setExpirationTime(o.expiresAt ?? '1h')
    .sign(o.forged ? strangerKey : googleKey);
}
