import { one, type Db } from '../../db/pool.ts';
import type { StaffPermission, User, UserRole } from '../../../../shared/api-types.ts';

export interface UserRow {
  id: string;
  name: string | null;
  email: string | null;
  phone: string | null;
  password_hash: string | null;
  google_sub: string | null;
  role: UserRole;
  permissions: StaffPermission[];
  status: 'ACTIVE' | 'BLOCKED' | 'DELETED';
  email_verified_at: Date | null;
  phone_verified_at: Date | null;
  address: string | null;
  city_code: string | null;
  emergency_contact: string | null;
  failed_logins: number;
  locked_until: Date | null;
  must_change_password: boolean;
  totp_secret_enc: Buffer | null;
  totp_enabled_at: Date | null;
  totp_last_step: string | number | null;
  last_login_at: Date | null;
  created_at: Date;
}

export const ALL_PERMISSIONS: StaffPermission[] = [
  'bookings:review',
  'bookings:manage',
  'documents:view',
  'payments:refund',
  'vehicles:manage',
  'pricing:manage',
  'users:manage',
  'reports:view',
  'tracking:view',
  'tracking:history',
];

export function toUser(r: UserRow): User {
  return {
    id: r.id,
    name: r.name,
    email: r.email,
    phone: r.phone,
    role: r.role,
    permissions: r.role === 'ADMIN' ? ALL_PERMISSIONS : r.role === 'STAFF' ? r.permissions : [],
    phoneVerified: Boolean(r.phone_verified_at),
    emailVerified: Boolean(r.email_verified_at),
    address: r.address,
    cityCode: r.city_code,
    emergencyContact: r.emergency_contact,
    hasPassword: Boolean(r.password_hash),
    googleLinked: Boolean(r.google_sub),
    ...(r.role !== 'CUSTOMER' ? { mustChangePassword: r.must_change_password, twoFactorEnabled: Boolean(r.totp_enabled_at) } : {}),
    createdAt: r.created_at.toISOString(),
  };
}

export async function findUserById(db: Db, id: string): Promise<UserRow | undefined> {
  return one<UserRow>(db, 'SELECT * FROM users WHERE id = $1', [id]);
}

export async function findUserByPhone(db: Db, phone: string): Promise<UserRow | undefined> {
  return one<UserRow>(db, `SELECT * FROM users WHERE phone = $1 AND status <> 'DELETED'`, [phone]);
}

export async function findUserByEmail(db: Db, email: string): Promise<UserRow | undefined> {
  return one<UserRow>(db, `SELECT * FROM users WHERE email = $1 AND status <> 'DELETED'`, [email]);
}
