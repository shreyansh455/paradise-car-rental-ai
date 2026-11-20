import { create } from 'zustand';
import { istParts, istToDate } from '@/lib/format';

/** The trip being searched for and the Explore filters. Shared by Home, Explore, Filters and Booking. */
export interface Filters {
  q: string;
  category?: string;
  fuel?: string;
  transmission?: string;
  seatsMin?: number;
  priceMax?: number;
  sort: 'recommended' | 'price_asc' | 'price_desc' | 'popular';
  onlyAvailable: boolean;
}

interface SearchState {
  pickupAt: Date | null;
  dropAt: Date | null;
  filters: Filters;
  setTrip: (pickupAt: Date | null, dropAt: Date | null) => void;
  setFilters: (f: Partial<Filters>) => void;
  resetFilters: () => void;
}

const DEFAULT_FILTERS: Filters = { q: '', sort: 'recommended', onlyAvailable: false };

/** Tomorrow 10:00 to the day after, 10:00 (Indian time). */
export function defaultTrip(): { pickupAt: Date; dropAt: Date } {
  const t = istParts(new Date(Date.now() + 86_400_000));
  const pickupAt = istToDate(t.y, t.m, t.d, 10, 0);
  return { pickupAt, dropAt: new Date(pickupAt.getTime() + 86_400_000) };
}

export const useSearch = create<SearchState>((set) => ({
  pickupAt: null,
  dropAt: null,
  filters: DEFAULT_FILTERS,
  setTrip: (pickupAt, dropAt) => set({ pickupAt, dropAt }),
  setFilters: (f) => set((s) => ({ filters: { ...s.filters, ...f } })),
  resetFilters: () => set((s) => ({ filters: { ...DEFAULT_FILTERS, q: s.filters.q } })),
}));

export function activeFilterCount(f: Filters): number {
  return [f.category, f.fuel, f.transmission, f.seatsMin, f.priceMax, f.sort !== 'recommended' ? 1 : undefined, f.onlyAvailable ? 1 : undefined].filter((x) => x !== undefined).length;
}
