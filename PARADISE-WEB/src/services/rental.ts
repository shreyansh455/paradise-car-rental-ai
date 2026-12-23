/**
 * Cars, prices, documents, bookings, payments and notifications on the central Paradise API (backend/), as in the app.
 * Uses the website's session from auth.ts (access token in memory, refresh cookie, `X-Paradise-Client: web`).
 * Every price, availability answer and booking state comes from the API; nothing is worked out here.
 */
import type {
  AppNotification,
  Booking,
  CityCode,
  CreateBookingBody,
  DiscoverCouponsResponse,
  DocumentRequirements,
  DocumentType,
  Paginated,
  Quote,
  QuoteRequest,
  UserDocument,
  Vehicle,
  VehicleSummary,
} from '../../../shared/api-types';
import { ApiError, authed, authedUpload, getConfig, publicCall } from './auth';

export { ApiError, getConfig };

/** Human message for any thrown value. */
export const errorMessage = (err: unknown) => (err instanceof ApiError ? err.message : 'Something went wrong. Please try again.');

// ---------------------------------------------------------------- cars

export interface VehicleQuery {
  city?: CityCode | null;
  pickupAt?: Date;
  dropAt?: Date;
  sort?: 'recommended' | 'price_asc' | 'price_desc' | 'popular';
  limit?: number;
}

const qs = (o: Record<string, string | number | undefined | null>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== null && v !== '') p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : '';
};

/** One page of the public car list. With pickup and drop times each car carries `availableForDates`. */
export const listVehiclesPage = (q: VehicleQuery = {}, cursor?: string) =>
  publicCall<Paginated<VehicleSummary>>(
    'GET',
    `/v1/vehicles${qs({ city: q.city, pickupAt: q.pickupAt?.toISOString(), dropAt: q.dropAt?.toISOString(), sort: q.sort, limit: q.limit ?? 50, cursor })}`,
  );

/** The whole fleet (follows the cursor; the fleet is small). */
export async function listVehicles(q: VehicleQuery = {}): Promise<VehicleSummary[]> {
  const out: VehicleSummary[] = [];
  let cursor: string | undefined;
  for (let i = 0; i < 10; i++) {
    const page = await listVehiclesPage(q, cursor);
    out.push(...page.items);
    if (!page.nextCursor) break;
    cursor = page.nextCursor;
  }
  return out;
}

export const getVehicle = (id: string) => publicCall<Vehicle>('GET', `/v1/vehicles/${encodeURIComponent(id)}`);

/** Price and live availability for a trip (sent signed in when possible, so the quote belongs to the customer). */
export const createQuote = (body: QuoteRequest) => authed<Quote>('POST', '/v1/quotes', body);

/** Automatically discovers active coupons eligible (and ineligible with reasons) for this exact trip. */
export const discoverCoupons = (body: Omit<QuoteRequest, 'couponCode'>) => authed<DiscoverCouponsResponse>('POST', '/v1/coupons/discover', body);

// ---------------------------------------------------------------- documents

export const getDocuments = () => authed<{ documents: UserDocument[]; requirements: DocumentRequirements }>('GET', '/v1/me/documents');

export function uploadDocument(type: DocumentType, file: Blob, name = `${type.toLowerCase()}.jpg`): Promise<UserDocument> {
  const form = new FormData();
  form.append('type', type);
  form.append('file', file, name);
  return authedUpload<UserDocument>('/v1/me/documents', form);
}

// ---------------------------------------------------------------- bookings and payments

export const createBooking = (body: CreateBookingBody) => authed<Booking>('POST', '/v1/bookings', body);

/** All of the customer's bookings, newest first. */
export async function listBookings(): Promise<Booking[]> {
  const out: Booking[] = [];
  let cursor: string | undefined;
  for (let i = 0; i < 10; i++) {
    const page = await authed<Paginated<Booking>>('GET', `/v1/bookings${qs({ scope: 'all', limit: 50, cursor })}`);
    out.push(...page.items);
    if (!page.nextCursor) break;
    cursor = page.nextCursor;
  }
  return out;
}

export const getBooking = (id: string) => authed<Booking>('GET', `/v1/bookings/${id}`);
export const cancelBooking = (id: string, reason: string) => authed<Booking>('POST', `/v1/bookings/${id}/cancel`, { reason });

export type DemoMethod = 'upi' | 'card' | 'netbanking';
/** TEMPORARY test checkout (development only, `demoPayments` in /v1/config; no money moves; D-027). */
export const demoPayment = (id: string, method: DemoMethod, outcome: 'SUCCESS' | 'FAILURE') =>
  authed<Booking>('POST', `/v1/bookings/${id}/demo-payment`, { method, outcome });

// ---------------------------------------------------------------- notifications

export const listNotifications = (limit = 20) => authed<Paginated<AppNotification> & { unreadCount: number }>('GET', `/v1/me/notifications?limit=${limit}`);
export const markNotificationsRead = (ids?: string[]) => authed<void>('POST', '/v1/me/notifications/read', { ids });

/** Fired on window when a new notification arrives, so an open page (the dashboard) can refresh quietly. */
export const NOTIFICATION_EVENT = 'paradise:notification';

// ---------------------------------------------------------------- labels (display only)

export const DOCUMENT_LABELS: Record<DocumentType, string> = {
  DL_FRONT: 'Driving licence · front',
  DL_BACK: 'Driving licence · back',
  AADHAAR_FRONT: 'Aadhaar · front',
  AADHAAR_BACK: 'Aadhaar · back',
};

export const STATUS_LABELS: Record<Booking['status'], string> = {
  IN_REVIEW: 'In review',
  APPROVED: 'Approved · pay now',
  CONFIRMED: 'Confirmed',
  ON_RENT: 'On trip',
  COMPLETED: 'Completed',
  REJECTED: 'Rejected',
  CANCELLED: 'Cancelled',
  EXPIRED: 'Expired',
};
