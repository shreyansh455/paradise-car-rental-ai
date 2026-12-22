/**
 * Authenticated Socket.IO real-time hub for cross-platform synchronization.
 *
 * Security model:
 * - Every connection must present a valid, non-revoked access JWT (`handshake.auth.token` or `Authorization: Bearer`).
 * - Role and permissions are read fresh from PostgreSQL via `verifyAccessToken()` on handshake.
 * - Rooms are assigned strictly by authenticated role/permission (`user:<id>`, `staff:bookings`, `staff:refunds`,
 *   `staff:fleet`, `staff:admin`).
 * - Events carry only non-sensitive identifiers/metadata — never Aadhaar/DL, phone, email, address or credentials.
 *   Clients always treat events as invalidation signals and refetch authoritative state over authenticated REST APIs.
 */
import type { Server as HttpServer } from 'node:http';
import { Server, type Socket } from 'socket.io';
import { originAllowed } from './origins.ts';
import { log } from './logger.ts';
import { verifyAccessToken } from '../modules/auth/sessions.ts';
import type { AuthContext } from './http.ts';
import type { RealtimeEvent, RealtimeEventPayload } from '../../../shared/api-types.ts';

let io: Server | null = null;

function roomsFor(auth: AuthContext): string[] {
  const rooms = [`user:${auth.userId}`];
  const isAdmin = auth.role === 'ADMIN';
  if (isAdmin) rooms.push('staff:admin');
  if (isAdmin || auth.permissions.includes('bookings:review')) rooms.push('staff:bookings');
  if (isAdmin || auth.permissions.includes('payments:refund') || auth.permissions.includes('bookings:manage')) rooms.push('staff:refunds');
  if (isAdmin || auth.permissions.includes('vehicles:manage') || auth.permissions.includes('bookings:review')) rooms.push('staff:fleet');
  return rooms;
}

function tokenFromHandshake(socket: Socket): string | null {
  const fromAuth = socket.handshake.auth?.token;
  if (typeof fromAuth === 'string' && fromAuth.trim()) return fromAuth.trim();
  const header = socket.handshake.headers.authorization;
  if (typeof header === 'string') {
    const [scheme, token] = header.split(' ');
    if (scheme === 'Bearer' && token?.trim()) return token.trim();
  }
  return null;
}

export function attachRealtime(server: HttpServer): Server {
  if (io) return io;
  io = new Server(server, {
    path: '/socket.io',
    cors: {
      origin(origin, cb) {
        // Native mobile apps omit Origin; browser origins must pass the exact same allowlist as Express.
        if (!origin || originAllowed(origin)) cb(null, true);
        else cb(new Error('ORIGIN_NOT_ALLOWED'));
      },
      credentials: true,
    },
    transports: ['websocket', 'polling'],
    pingInterval: 25_000,
    pingTimeout: 20_000,
  });

  io.use(async (socket, next) => {
    try {
      const token = tokenFromHandshake(socket);
      if (!token) return next(new Error('UNAUTHORIZED'));
      const auth = await verifyAccessToken(token);
      socket.data.auth = auth;
      next();
    } catch (err) {
      const code = (err as { code?: string })?.code ?? 'UNAUTHORIZED';
      log.warn('realtime auth rejected', { socketId: socket.id, code });
      next(new Error(code));
    }
  });

  io.on('connection', (socket) => {
    const auth = socket.data.auth as AuthContext;
    const rooms = roomsFor(auth);
    for (const room of rooms) void socket.join(room);
    log.info('realtime connected', { socketId: socket.id, role: auth.role, rooms: rooms.length });

    socket.on('disconnect', (reason) => {
      log.info('realtime disconnected', { socketId: socket.id, role: auth.role, reason });
    });
  });

  return io;
}

export interface EmitTargets {
  userId?: string | null;
  rooms?: Array<'staff:bookings' | 'staff:refunds' | 'staff:fleet' | 'staff:admin'>;
}

/**
 * Publishes an invalidation event to authorized rooms AFTER the database transaction commits.
 * Never throws so real-time issues can never fail a booking, payment or refund write.
 */
export function emitRealtime(
  event: RealtimeEvent,
  payload: Omit<RealtimeEventPayload, 'at'>,
  targets: EmitTargets,
): void {
  if (!io) return;
  try {
    const rooms: string[] = [];
    if (targets.userId) rooms.push(`user:${targets.userId}`);
    if (targets.rooms?.length) rooms.push(...targets.rooms);
    if (!rooms.length) return;
    // Socket.IO deduplicates sockets that belong to multiple target rooms automatically.
    io.to(rooms).emit(event, { ...payload, at: new Date().toISOString() } satisfies RealtimeEventPayload);
  } catch (err) {
    log.error('realtime emit failed', { event, err });
  }
}

export async function closeRealtime(): Promise<void> {
  if (!io) return;
  const current = io;
  io = null;
  await new Promise<void>((resolve) => current.close(() => resolve()));
}
