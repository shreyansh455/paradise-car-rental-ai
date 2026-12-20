import { z } from 'zod';
import { pool } from '../db/pool.ts';

/**
 * Business settings editable by admins at runtime (stored in the settings table).
 * Defaults apply until an admin changes them. Every value here is a business decision
 * the owner should confirm; see PROJECT-DOCUMENTATION/guides/OPERATIONS.md.
 */
export const settingsSchema = z.object({
  /** GST on the rental amount, in basis points (1800 = 18%). Confirm the correct rate with your CA. */
  gstRateBp: z.number().int().min(0).max(4000).default(1800),
  /** How long staff have to review a booking request before the hold lapses. */
  reviewWindowMinutes: z.number().int().min(15).max(24 * 60).default(120),
  /** How long the customer has to pay after approval. */
  paymentWindowMinutes: z.number().int().min(15).max(24 * 60).default(120),
  /** Cleaning/turnaround time blocked after every rental. */
  turnaroundMinutes: z.number().int().min(0).max(24 * 60).default(120),
  /** Earliest pickup, measured from now. */
  minLeadMinutes: z.number().int().min(0).max(7 * 24 * 60).default(120),
  maxRentalDays: z.number().int().min(1).max(90).default(30),
  maxAdvanceDays: z.number().int().min(1).max(365).default(180),
  quoteValidityMinutes: z.number().int().min(5).max(120).default(30),
  requireAadhaar: z.boolean().default(true),
  /** Cancellations at least this many hours before pickup get the rental fully refunded. */
  freeCancellationHours: z.number().int().min(0).max(24 * 14).default(24),
  /** Share of the rental (and its GST) refunded for later cancellations. The deposit is always refunded. */
  lateCancellationRefundPct: z.number().int().min(0).max(100).default(50),
  /** Configurable document, service and notification alert thresholds (runtime editable by admin). */
  alerts: z
    .object({
      insuranceAlertDays: z.number().int().min(1).max(180).default(30),
      pucAlertDays: z.number().int().min(1).max(180).default(30),
      fitnessAlertDays: z.number().int().min(1).max(180).default(30),
      roadTaxAlertDays: z.number().int().min(1).max(180).default(30),
      permitAlertDays: z.number().int().min(1).max(180).default(30),
      serviceAlertDays: z.number().int().min(1).max(90).default(14),
      serviceAlertKm: z.number().int().min(100).max(10000).default(1000),
      bookingConfirmationWhatsapp: z.boolean().default(false),
    })
    .prefault({}),
  pricing: z
    .object({
      weekendEnabled: z.boolean().default(true),
      /** Applies to Friday, Saturday and Sunday. */
      weekendMultiplierBp: z.number().int().min(10000).max(15000).default(11000),
      earlyBirdEnabled: z.boolean().default(true),
      earlyBirdDays: z.number().int().min(1).max(120).default(14),
      earlyBirdMultiplierBp: z.number().int().min(8000).max(10000).default(9500),
      lastMinuteEnabled: z.boolean().default(true),
      lastMinuteHours: z.number().int().min(1).max(72).default(24),
      lastMinuteMultiplierBp: z.number().int().min(10000).max(13000).default(10800),
      durationEnabled: z.boolean().default(true),
      /** Discount for trips of at least 3 days and at least 7 days. */
      duration3MultiplierBp: z.number().int().min(7000).max(10000).default(9500),
      duration7MultiplierBp: z.number().int().min(7000).max(10000).default(9000),
      /**
       * Weekend extension offer: pick up on a Friday, Saturday or Sunday (India time), book at least
       * `weekendExtensionMinDays` full days, and up to `weekendExtensionHours` extra hours are not charged
       * (3 days 12 hours is charged as 3 days). Applies to pickups on or before `weekendExtensionEndsOn`.
       */
      weekendExtensionEnabled: z.boolean().default(true),
      weekendExtensionHours: z.number().int().min(1).max(23).default(12),
      weekendExtensionMinDays: z.number().int().min(1).max(30).default(3),
      weekendExtensionEndsOn: z.iso.date().nullable().default('2026-12-31'),
      demandEnabled: z.boolean().default(true),
      demandMinBp: z.number().int().min(7000).max(10000).default(9000),
      demandMaxBp: z.number().int().min(10000).max(15000).default(12000),
      /** Default floor and ceiling relative to the base price when a vehicle has none. */
      defaultFloorBp: z.number().int().min(5000).max(10000).default(8500),
      defaultCeilingBp: z.number().int().min(10000).max(20000).default(14000),
    })
    .prefault({}),
});

export type Settings = z.infer<typeof settingsSchema>;

let cache: { value: Settings; at: number } | null = null;
const TTL_MS = 30_000;

export async function getSettings(): Promise<Settings> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.value;
  const rows = (await pool.query<{ key: string; value: unknown }>('SELECT key, value FROM settings')).rows;
  const raw: Record<string, unknown> = {};
  for (const r of rows) raw[r.key] = r.value;
  const value = settingsSchema.parse(raw);
  cache = { value, at: Date.now() };
  return value;
}

export function clearSettingsCache(): void {
  cache = null;
}
