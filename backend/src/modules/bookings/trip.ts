import { z } from 'zod';
import { one, type Db } from '../../db/pool.ts';
import { badRequest } from '../../lib/errors.ts';
import type { Settings } from '../../lib/settings.ts';

export const tripSchema = z.object({
  vehicleId: z.string().regex(/^[a-z0-9-]{2,64}$/, 'Choose a car.'),
  pickupCity: z.string().regex(/^[A-Z_]{2,32}$/, 'Choose a pickup city.'),
  pickupAt: z.iso.datetime({ offset: true, message: 'Choose a pickup date and time.' }),
  dropAt: z.iso.datetime({ offset: true, message: 'Choose a drop-off date and time.' }),
});

export interface Trip {
  pickupAt: Date;
  dropAt: Date;
}

/** Business rules for a trip window. The same checks run for app, website and staff bookings. */
export async function validateTrip(db: Db, input: z.infer<typeof tripSchema>, settings: Settings, opts: { staff?: boolean } = {}): Promise<Trip> {
  const pickupAt = new Date(input.pickupAt);
  const dropAt = new Date(input.dropAt);
  const now = Date.now();
  const city = await one(db, 'SELECT 1 FROM cities WHERE code = $1 AND is_active', [input.pickupCity]);
  if (!city) throw badRequest('INVALID_CITY', 'We do not serve that city yet.', { pickupCity: 'We do not serve that city yet.' });

  // Staff can record a walk-in that starts now; customers need the minimum lead time.
  const minLeadMs = opts.staff ? -15 * 60_000 : settings.minLeadMinutes * 60_000;
  if (pickupAt.getTime() < now + minLeadMs) {
    const hours = Math.round((settings.minLeadMinutes / 60) * 10) / 10;
    throw badRequest('PICKUP_TOO_SOON', `Pickup must be at least ${hours} ${hours === 1 ? 'hour' : 'hours'} from now.`, { pickupAt: `Pickup must be at least ${hours} hours from now.` });
  }
  if (pickupAt.getTime() > now + settings.maxAdvanceDays * 86_400_000) {
    throw badRequest('PICKUP_TOO_FAR', `Bookings open up to ${settings.maxAdvanceDays} days ahead.`, { pickupAt: `Bookings open up to ${settings.maxAdvanceDays} days ahead.` });
  }
  const durationMs = dropAt.getTime() - pickupAt.getTime();
  if (durationMs < 4 * 3_600_000) {
    throw badRequest('TRIP_TOO_SHORT', 'Drop-off must be at least 4 hours after pickup. Pricing is per 24 hours.', { dropAt: 'Drop-off must be at least 4 hours after pickup.' });
  }
  if (durationMs > settings.maxRentalDays * 86_400_000) {
    throw badRequest('TRIP_TOO_LONG', `Trips can be up to ${settings.maxRentalDays} days.`, { dropAt: `Trips can be up to ${settings.maxRentalDays} days.` });
  }
  return { pickupAt, dropAt };
}

/** The inventory window a trip blocks: pickup until drop-off plus cleaning/turnaround time. */
export function blockedRange(trip: Trip, settings: Settings): [Date, Date] {
  return [trip.pickupAt, new Date(trip.dropAt.getTime() + settings.turnaroundMinutes * 60_000)];
}
