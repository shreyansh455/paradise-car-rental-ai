/** The same rules the API enforces for staff passwords (backend/src/modules/auth/routes.ts, staffPasswordSchema). */
export const staffPasswordRules = (pw: string, current: string) => [
  { ok: pw.length >= 12, label: 'At least 12 characters' },
  { ok: /[A-Z]/.test(pw) && /[a-z]/.test(pw), label: 'Upper- and lower-case letters' },
  { ok: /\d/.test(pw), label: 'At least one number' },
  { ok: pw.length > 0 && pw !== current, label: 'Different from the current password' },
];
