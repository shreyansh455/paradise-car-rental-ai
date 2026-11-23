import type { NextFunction, Request, Response } from 'express';
import type { z } from 'zod';
import { AppError, badRequest } from './errors.ts';
import type { StaffPermission, UserRole } from '../../../shared/api-types.ts';

export interface AuthContext {
  userId: string;
  sessionId: string;
  role: UserRole;
  permissions: StaffPermission[];
  /** Staff account using a temporary password: every staff API is refused until the password is changed. */
  mustChangePassword?: boolean;
}

declare module 'express-serve-static-core' {
  interface Request {
    requestId: string;
    auth?: AuthContext;
  }
}

/** Parse and validate input. Unknown keys are stripped by zod objects. */
export function parse<S extends z.ZodType>(schema: S, input: unknown): z.infer<S> {
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  const fields: Record<string, string> = {};
  for (const issue of result.error.issues) {
    const key = issue.path.join('.') || '_';
    if (!fields[key]) fields[key] = issue.message;
  }
  const first = Object.values(fields)[0] ?? 'Invalid request.';
  throw badRequest('VALIDATION_FAILED', first, fields);
}

export function requireAuth(req: Request): AuthContext {
  if (!req.auth) throw new AppError(401, 'UNAUTHORIZED', 'Please sign in to continue.');
  return req.auth;
}

export function hasPermission(auth: AuthContext | undefined, perm: StaffPermission): boolean {
  if (!auth) return false;
  if (auth.role === 'ADMIN') return true;
  return auth.role === 'STAFF' && auth.permissions.includes(perm);
}

export function requirePermission(req: Request, perm: StaffPermission): AuthContext {
  const auth = requireAuth(req);
  if (!hasPermission(auth, perm)) throw new AppError(403, 'FORBIDDEN', 'You do not have permission to do that.');
  return auth;
}

/**
 * Guard for every /v1/staff route: customers are refused outright, and a staff account that still has its
 * temporary password can do nothing until it sets its own. Individual routes still check their permission.
 */
export function staffOnly(req: Request, _res: Response, next: NextFunction): void {
  const auth = req.auth;
  if (!auth) return next(new AppError(401, 'UNAUTHORIZED', 'Please sign in to continue.'));
  if (auth.role !== 'STAFF' && auth.role !== 'ADMIN') return next(new AppError(403, 'FORBIDDEN', 'You do not have permission to do that.'));
  if (auth.mustChangePassword) return next(new AppError(403, 'PASSWORD_CHANGE_REQUIRED', 'Set a new password before using the admin tools.'));
  next();
}

export function clientIp(req: Request): string {
  return req.ip ?? req.socket.remoteAddress ?? 'unknown';
}

/**
 * The key for per-network limits: an IPv4 address, or an IPv6 /64. One home or mobile connection gets a whole IPv6 /64
 * (2^64 addresses), so limiting by full IPv6 address would let one attacker look like millions of clients.
 */
export function networkOf(ip: string): string {
  const v4 = /^(?:::ffff:)?(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(ip);
  if (v4) return v4[1]!;
  if (!ip.includes(':')) return ip;
  const [head = '', tail = ''] = ip.split('%')[0]!.toLowerCase().split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const groups = ip.includes('::') ? [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right] : left;
  return `${groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, '')).join(':')}::/64`;
}

export function networkKey(req: Request): string {
  return networkOf(clientIp(req));
}

export type Handler = (req: Request, res: Response, next: NextFunction) => unknown;
