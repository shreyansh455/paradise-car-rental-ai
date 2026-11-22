import { demoMethodLabel, formatIst, formatRupees, offlineMethodLabel } from '../../lib/format.ts';
import type { BookingRow } from './service.ts';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/**
 * Printable receipt for a paid booking. Titled "Tax invoice" only when BUSINESS_GSTIN is configured;
 * confirm GST registration details and SAC code with your chartered accountant before relying on it.
 */
export function renderInvoice(
  b: BookingRow,
  vehicle: { name: string; brand: string },
  payments: { amount_paise: number; method: string | null; provider: string; provider_payment_id: string | null; captured_at: Date }[],
  refunds: { amount_paise: number; status: string; reason: string; created_at: Date }[],
): string {
  const gstin = process.env.BUSINESS_GSTIN?.trim();
  const businessName = process.env.BUSINESS_NAME?.trim() || 'Paradise Car Rental';
  const businessAddress = process.env.BUSINESS_ADDRESS?.trim() || 'Chhattisgarh, India';
  const title = gstin ? 'Tax invoice' : 'Payment receipt';
  const gstPct = (b.gst_rate_bp / 100).toFixed(b.gst_rate_bp % 100 ? 2 : 0);
  const paid = payments.reduce((s, p) => s + p.amount_paise, 0);
  const refunded = refunds.reduce((s, r) => s + r.amount_paise, 0);

  const row = (label: string, value: string, strong = false) =>
    `<tr${strong ? ' class="strong"' : ''}><td>${esc(label)}</td><td class="num">${esc(value)}</td></tr>`;

  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} ${esc(b.reference)}</title>
<style>
  body{font-family:-apple-system,Roboto,"Segoe UI",sans-serif;color:#0f172a;margin:32px;font-size:13px}
  h1{font-size:20px;margin:0 0 4px;letter-spacing:.04em}
  .brand{color:#b45309;font-weight:800;letter-spacing:.3em;font-size:11px}
  .meta{display:flex;justify-content:space-between;gap:24px;margin:20px 0;flex-wrap:wrap}
  .meta div{min-width:200px}
  .label{color:#64748b;font-size:11px;text-transform:uppercase;letter-spacing:.08em}
  table{width:100%;border-collapse:collapse;margin-top:12px}
  td{padding:8px 0;border-bottom:1px solid #e2e8f0}
  .num{text-align:right;font-variant-numeric:tabular-nums}
  .strong td{font-weight:700;border-top:2px solid #0f172a}
  footer{margin-top:28px;color:#64748b;font-size:11px}
</style></head><body>
<div class="brand">PARADISE CAR RENTAL</div>
<h1>${title}</h1>
<div class="meta">
  <div><div class="label">From</div>${esc(businessName)}<br>${esc(businessAddress)}${gstin ? `<br>GSTIN ${esc(gstin)}` : ''}</div>
  <div><div class="label">Billed to</div>${esc(b.customer_name)}<br>${esc(b.customer_phone)}${b.customer_email ? `<br>${esc(b.customer_email)}` : ''}<br>${esc(b.customer_address)}</div>
  <div><div class="label">Booking</div>${esc(b.reference)}<br>Issued ${esc(formatIst(payments[0]!.captured_at))}</div>
</div>
<table>
  ${row('Car', `${vehicle.brand} ${vehicle.name}`)}
  ${row('Pickup', `${formatIst(b.pickup_at)} · ${b.pickup_city}`)}
  ${row('Drop-off', formatIst(b.drop_at))}
  ${row(`Rental (${b.rental_days} ${b.rental_days === 1 ? 'day' : 'days'})`, formatRupees(b.rental_paise))}
  ${row(`GST ${gstPct}%`, formatRupees(b.gst_paise))}
  ${row('Refundable security deposit', formatRupees(b.deposit_paise))}
  ${row('Total paid', formatRupees(paid), true)}
  ${refunds.map((r) => row(`Refund (${r.reason}${r.status === 'PROCESSED' ? '' : ', in progress'})`, `−${formatRupees(r.amount_paise)}`)).join('')}
  ${refunds.length ? row('Net amount', formatRupees(paid - refunded), true) : ''}
</table>
<table>
  ${payments.map((p) => row(`Payment ${p.provider === 'OFFLINE' ? `at counter (${offlineMethodLabel(p.method)})` : p.provider === 'DEMO' ? `TEST payment (${demoMethodLabel(p.method)}), no money received` : `online${p.method ? ` (${p.method})` : ''}`}${p.provider_payment_id ? ` · ${p.provider_payment_id}` : ''}`, formatRupees(p.amount_paise))).join('')}
</table>
<footer>The security deposit is refunded after the car is returned, minus any documented charges. This document was generated electronically.</footer>
</body></html>`;
}
