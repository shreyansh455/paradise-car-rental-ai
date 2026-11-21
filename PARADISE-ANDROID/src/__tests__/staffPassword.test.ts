import { staffPasswordRules } from '@/lib/staffPassword';

describe('staff password rules (same as the API)', () => {
  const ok = (pw: string, current = 'Temp-Pass-12345') => staffPasswordRules(pw, current).every((r) => r.ok);
  it('needs 12+ characters, upper and lower case, a digit, and a new password', () => {
    expect(ok('Owner-Secure-Pass-2026')).toBe(true);
    expect(ok('Short1Aa')).toBe(false);
    expect(ok('alllowercase123')).toBe(false);
    expect(ok('NoDigitsInThisOne')).toBe(false);
    expect(ok('Temp-Pass-12345', 'Temp-Pass-12345')).toBe(false);
  });
});
