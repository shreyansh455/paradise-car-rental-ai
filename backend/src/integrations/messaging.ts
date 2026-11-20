import { config } from '../config.ts';
import { log } from '../lib/logger.ts';

/**
 * Outbound OTP delivery.
 *
 * - msg91:   production SMS through MSG91's Flow API with a DLT-registered template.
 * - resend:  production email through Resend.
 * - console: development and tests only. Codes are printed to the server console
 *            (never to the structured log) and kept in memory for automated tests.
 *            config.ts refuses to start production with console providers.
 */

export interface OutboxMessage {
  channel: 'SMS' | 'EMAIL';
  to: string;
  code: string;
  at: number;
}

const outbox: OutboxMessage[] = [];

/** Test helper: latest code sent to a destination. */
export function lastCodeFor(to: string): string | undefined {
  for (let i = outbox.length - 1; i >= 0; i--) if (outbox[i]!.to === to) return outbox[i]!.code;
  return undefined;
}

function devDeliver(channel: 'SMS' | 'EMAIL', to: string, code: string) {
  outbox.push({ channel, to, code, at: Date.now() });
  if (outbox.length > 200) outbox.shift();
  if (!config.isTest) {
    // Deliberately printed outside the JSON logger so it never reaches log storage in shared environments.
    process.stdout.write(`\n[DEV ONLY] ${channel} code for ${to}: ${code}\n\n`);
  }
}

export async function sendOtpSms(phone: string, code: string): Promise<void> {
  if (config.SMS_PROVIDER === 'console') return devDeliver('SMS', phone, code);

  const res = await fetch('https://control.msg91.com/api/v5/flow', {
    method: 'POST',
    headers: { authkey: config.MSG91_AUTH_KEY!, 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({
      template_id: config.MSG91_OTP_TEMPLATE_ID,
      short_url: '0',
      recipients: [{ mobiles: phone.replace('+', ''), [config.MSG91_OTP_VARIABLE]: code }],
    }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    log.error('msg91 send failed', { status: res.status, body: (await res.text()).slice(0, 300) });
    throw new Error('SMS delivery failed');
  }
}

export async function sendOtpEmail(email: string, code: string, purpose: string): Promise<void> {
  if (config.EMAIL_PROVIDER === 'console') return devDeliver('EMAIL', email, code);

  const subject = purpose === 'RESET_PASSWORD' ? 'Reset your Paradise password' : 'Your Paradise sign-in code';
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { authorization: `Bearer ${config.RESEND_API_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      from: config.EMAIL_FROM,
      to: [email],
      subject,
      html: `<p>Your Paradise Car Rental verification code is:</p><p style="font-size:28px;font-weight:700;letter-spacing:6px">${code}</p><p>It expires in 5 minutes. If you did not request it, ignore this email.</p>`,
      text: `Your Paradise Car Rental verification code is ${code}. It expires in 5 minutes.`,
    }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    log.error('resend send failed', { status: res.status, body: (await res.text()).slice(0, 300) });
    throw new Error('Email delivery failed');
  }
}
