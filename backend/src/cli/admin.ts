/**
 * Admin account setup and recovery, run on the server by someone with shell and database access:
 *
 *   npm run admin -- create --email owner@example.com [--name "Owner"] [--phone 98xxxxxxxx] --out ~/paradise-admin.txt
 *   npm run admin -- reset-password --id owner@example.com --out ~/paradise-admin.txt
 *   npm run admin -- unlock --id owner@example.com
 *   npm run admin -- reset-2fa --id owner@example.com    (lost phone: the next sign-in sets up the authenticator again)
 *   npm run admin -- list
 *
 * There is no public admin sign-up: an admin can only be created here (or by the BOOTSTRAP_ADMIN_* seed).
 * `create` makes a Super Admin (role ADMIN, every permission). `create` and `reset-password` generate a strong
 * temporary password, sign the account out everywhere, and require a new password at the next sign-in.
 *
 * The temporary password is shown only once:
 *   - with --out <file>: written to that file (created new, readable only by you, mode 600); nothing secret is printed;
 *   - without --out: printed, but only when the output is an interactive terminal (never into a log or a pipe).
 */
import { parseArgs } from 'node:util';
import { open, unlink } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { pool, tx, one, query } from '../db/pool.ts';
import { migrate } from '../db/migrate.ts';
import { generateTemporaryPassword, hashPassword } from '../lib/security.ts';
import { normalizeEmail, tryNormalizePhone } from '../lib/format.ts';
import { audit } from '../lib/audit.ts';
import { ALL_PERMISSIONS, type UserRow } from '../modules/users/repo.ts';
import { revokeAllForUser } from '../modules/auth/sessions.ts';
import { resetTwoFactor } from '../modules/auth/staff-two-factor.ts';

const usage = `Usage:
  npm run admin -- create --email <email> [--name <name>] [--phone <mobile>] [--out <file>]
  npm run admin -- reset-password --id <email or mobile> [--out <file>]
  npm run admin -- unlock --id <email or mobile>
  npm run admin -- reset-2fa --id <email or mobile>
  npm run admin -- list`;

function fail(message: string): never {
  console.error(`\n${message}\n`);
  process.exit(1);
}

async function findStaff(id: string): Promise<UserRow> {
  const phone = tryNormalizePhone(id);
  const user = phone
    ? await one<UserRow>(pool, `SELECT * FROM users WHERE phone = $1 AND status <> 'DELETED'`, [phone])
    : await one<UserRow>(pool, `SELECT * FROM users WHERE email = $1 AND status <> 'DELETED'`, [normalizeEmail(id)]);
  if (!user || user.role === 'CUSTOMER') fail(`No staff or admin account with the ID "${id}".`);
  return user;
}

/**
 * Opens the delivery channel for one-time credentials BEFORE anything changes in the database, so a password is
 * never reset unless it can be shown: a new mode-600 file (never overwritten), or an interactive terminal only.
 */
async function openDelivery(out: string | undefined): Promise<{ write: (lines: string[]) => Promise<void>; abort: () => Promise<void> }> {
  if (out) {
    const file = path.resolve(out.replace(/^~(?=$|\/)/, homedir()));
    let handle: Awaited<ReturnType<typeof open>>;
    try {
      handle = await open(file, 'wx', 0o600); // fails if the file already exists, so nothing is overwritten
    } catch (err) {
      fail(`Could not create ${file} (${(err as NodeJS.ErrnoException).code}). Choose a new file name.`);
    }
    return {
      write: async (lines) => {
        await handle.writeFile(`${lines.join('\n')}\n`);
        await handle.close();
        console.log(`\nThe sign-in details were written to ${file} (only your user can read it).`);
        console.log('Open it, sign in, set your own password, then delete the file.\n');
      },
      // Nothing was written: remove the empty file this command just created.
      abort: async () => {
        await handle.close();
        await unlink(file).catch(() => undefined);
      },
    };
  }
  if (!process.stdout.isTTY) fail('Refusing to print a password into a pipe or log. Run this in a terminal, or pass --out <file>.');
  return { write: async (lines) => void console.log(`\n${lines.join('\n')}\n`), abort: async () => undefined };
}

function credentialLines(title: string, user: { email: string | null; phone: string | null }, password: string): string[] {
  return [
    `Paradise Car Rental: ${title}`,
    '',
    `Admin login ID:      ${user.email ?? user.phone}`,
    `Temporary password:  ${password}`,
    '',
    'Where to sign in:',
    '  Android app: on the sign-in screen, press and hold the PARADISE name, then sign in as staff.',
    '  Website:     <website address>/admin/',
    '',
    'You must set a new password right after signing in (at least 12 characters, upper- and lower-case',
    'letters and a number). The temporary password stops working at that moment.',
    'Keep this file private and delete it after you have changed the password.',
  ];
}

async function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { email: { type: 'string' }, phone: { type: 'string' }, name: { type: 'string' }, id: { type: 'string' }, out: { type: 'string' } },
  });
  const command = positionals[0];
  await migrate();

  if (command === 'create') {
    if (!values.email) fail(`--email is required.\n\n${usage}`);
    const email = normalizeEmail(values.email);
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) fail('Enter a valid email address for --email.');
    const phone = values.phone ? tryNormalizePhone(values.phone) : null;
    if (values.phone && !phone) fail('Enter a valid 10-digit Indian mobile number for --phone.');
    const existing = await one(pool, 'SELECT 1 FROM users WHERE email = $1 OR ($2::text IS NOT NULL AND phone = $2)', [email, phone]);
    if (existing) fail('An account with this email or phone already exists. Use reset-password for an existing admin.');
    const delivery = await openDelivery(values.out);
    const password = generateTemporaryPassword();
    const hash = await hashPassword(password);
    const user = await tx(async (db) => {
      const u = await one<UserRow>(
        db,
        `INSERT INTO users (name, email, phone, password_hash, role, permissions, must_change_password, email_verified_at)
         VALUES ($1, $2, $3, $4, 'ADMIN', $5, true, NULL) RETURNING *`,
        [values.name?.trim() || 'Paradise Super Admin', email, phone, hash, ALL_PERMISSIONS],
      );
      await audit(db, { actor: null, action: 'admin.created_by_setup', entityType: 'user', entityId: u!.id, after: { email, phone, role: 'ADMIN' } });
      return u!;
    }).catch(async (err) => {
      await delivery.abort();
      throw err;
    });
    await delivery.write(credentialLines('new Super Admin account', user, password));
    return;
  }

  if (command === 'reset-password') {
    if (!values.id) fail(`--id is required.\n\n${usage}`);
    const user = await findStaff(values.id);
    const delivery = await openDelivery(values.out);
    const password = generateTemporaryPassword();
    const hash = await hashPassword(password);
    await tx(async (db) => {
      await db.query(
        `UPDATE users SET password_hash = $2, must_change_password = true, failed_logins = 0, locked_until = NULL, status = CASE WHEN status = 'BLOCKED' THEN status ELSE 'ACTIVE' END, updated_at = now() WHERE id = $1`,
        [user.id, hash],
      );
      await revokeAllForUser(db, user.id, 'admin_password_reset');
      await audit(db, { actor: null, action: 'admin.password_reset_by_setup', entityType: 'user', entityId: user.id });
    }).catch(async (err) => {
      await delivery.abort();
      throw err;
    });
    await delivery.write(credentialLines('admin password reset', user, password));
    return;
  }

  if (command === 'unlock') {
    if (!values.id) fail(`--id is required.\n\n${usage}`);
    const user = await findStaff(values.id);
    await tx(async (db) => {
      await db.query('UPDATE users SET failed_logins = 0, locked_until = NULL WHERE id = $1', [user.id]);
      await db.query('DELETE FROM staff_login_failures WHERE user_id = $1', [user.id]);
      await db.query(`DELETE FROM rate_limits WHERE key LIKE $1 OR key LIKE $2 OR key = $3`, [`staff-login:id:${user.email ?? '-'}:%`, `staff-login:id:${user.phone ?? '-'}:%`, `staff-2fa:user:${user.id}`]);
      await audit(db, { actor: null, action: 'admin.unlocked_by_setup', entityType: 'user', entityId: user.id });
    });
    console.log(`\nUnlocked ${user.email ?? user.phone}. They can sign in again now.\n`);
    return;
  }

  if (command === 'reset-2fa') {
    if (!values.id) fail(`--id is required.\n\n${usage}`);
    const user = await findStaff(values.id);
    await tx(async (db) => {
      await resetTwoFactor(db, user.id);
      await revokeAllForUser(db, user.id, 'admin_2fa_reset');
      await audit(db, { actor: null, action: 'admin.2fa_reset_by_setup', entityType: 'user', entityId: user.id });
    });
    console.log(`\nTwo-step sign-in was reset for ${user.email ?? user.phone} and they were signed out everywhere.\nAt the next sign-in (password first) they scan a new QR code with their authenticator app.\n`);
    return;
  }

  if (command === 'list') {
    const rows = await query<{ id: string; name: string | null; email: string | null; phone: string | null; role: string; status: string; must_change_password: boolean; locked_until: Date | null; last_login_at: Date | null; has_password: boolean; two_step: boolean }>(
      pool,
      `SELECT id, name, email, phone, role, status, must_change_password, password_hash IS NOT NULL AS has_password, locked_until, last_login_at, totp_enabled_at IS NOT NULL AS two_step FROM users WHERE role <> 'CUSTOMER' ORDER BY role, created_at`,
    );
    console.table(
      rows.map((r) => ({
        'login ID': r.email ?? r.phone,
        name: r.name,
        role: r.role === 'ADMIN' ? 'Super Admin' : 'Staff',
        status: r.status,
        'can sign in': r.status === 'ACTIVE' && r.has_password && Boolean(r.email || r.phone),
        'must change password': r.must_change_password,
        'two-step': r.two_step ? 'on' : 'set up at next sign-in',
        locked: r.locked_until && r.locked_until.getTime() > Date.now() ? `until ${r.locked_until.toISOString()}` : 'no',
        'last sign-in': r.last_login_at?.toISOString() ?? 'never',
      })),
    );
    return;
  }

  fail(usage);
}

main()
  .then(() => pool.end())
  .catch(async (err) => {
    console.error(err instanceof Error ? err.message : err);
    await pool.end().catch(() => undefined);
    process.exit(1);
  });
