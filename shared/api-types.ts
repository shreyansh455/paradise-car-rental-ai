/**
 * Paradise Car Rental API contract (v1).
 *
 * Shared by the backend, the Expo mobile app (Android + iOS) and, later, the website and admin.
 * Types only: no runtime code, so every client can import it without extra dependencies.
 *
 * Conventions
 * - Money is always integer paise (₹1 = 100 paise).
 * - Timestamps are ISO-8601 strings in UTC. Clients display them in Asia/Kolkata.
 * - Calendar dates (YYYY-MM-DD) are Indian calendar dates.
 */

export type CityCode = string;

export type VehicleCategory = 'Hatchback' | 'Sedan' | 'SUV' | 'Luxury';
export type FuelType = 'Petrol' | 'Diesel' | 'Electric' | 'CNG';
export type Transmission = 'Manual' | 'Automatic';

export type UserRole = 'CUSTOMER' | 'STAFF' | 'ADMIN';

export type StaffPermission =
  | 'bookings:review'
  | 'bookings:manage'
  | 'documents:view'
  | 'payments:refund'
  | 'vehicles:manage'
  | 'pricing:manage'
  | 'users:manage'
  | 'reports:view';

export type BookingStatus =
  | 'IN_REVIEW'
  | 'APPROVED'
  | 'CONFIRMED'
  | 'ON_RENT'
  | 'COMPLETED'
  | 'REJECTED'
  | 'CANCELLED'
  | 'EXPIRED';

export type BookingChannel = 'APP' | 'WEB' | 'WALK_IN' | 'PHONE' | 'WHATSAPP';

export type DocumentType = 'DL_FRONT' | 'DL_BACK' | 'AADHAAR_FRONT' | 'AADHAAR_BACK';
export type DocumentStatus = 'PENDING' | 'VERIFIED' | 'REJECTED';

export type PaymentStatus = 'CREATED' | 'AUTHORIZED' | 'CAPTURED' | 'FAILED';
export type RefundStatus = 'PENDING' | 'PROCESSED' | 'FAILED';

export type OtpChannel = 'SMS' | 'EMAIL';
export type OtpPurpose = 'LOGIN' | 'RESET_PASSWORD' | 'VERIFY_CONTACT';

/** Error body returned with every non-2xx response. */
export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    /** Field-level validation problems, keyed by dotted path. */
    fields?: Record<string, string>;
    requestId?: string;
  };
}

export interface Paginated<T> {
  items: T[];
  nextCursor: string | null;
}

// ---------------------------------------------------------------- Auth

export interface User {
  id: string;
  name: string | null;
  email: string | null;
  phone: string | null;
  role: UserRole;
  permissions: StaffPermission[];
  phoneVerified: boolean;
  emailVerified: boolean;
  address: string | null;
  cityCode: CityCode | null;
  emergencyContact: string | null;
  hasPassword: boolean;
  /** A Google account is connected and can be used to sign in. */
  googleLinked: boolean;
  createdAt: string;
}

export interface AuthTokens {
  accessToken: string;
  /** Seconds until the access token expires. */
  expiresIn: number;
  /**
   * Present for apps. Website requests (header `X-Paradise-Client: web`) receive it only as an
   * HttpOnly cookie, so page scripts can never read it.
   */
  refreshToken?: string;
  /** ISO timestamp when the refresh token stops working if unused. */
  refreshExpiresAt: string;
}

export interface AuthResponse {
  user: User;
  tokens: AuthTokens;
  /** True when this OTP login created the account; the app should ask for a name. */
  isNewUser: boolean;
}

export interface OtpRequestBody {
  channel: OtpChannel;
  destination: string;
  purpose: OtpPurpose;
}

export interface OtpChallenge {
  challengeId: string;
  expiresAt: string;
  /** Earliest time a new code may be requested for the same destination. */
  resendAvailableAt: string;
  /** Masked destination for display, e.g. "+91 ••••• •3210". */
  maskedDestination: string;
}

export interface DeviceInfo {
  platform: 'android' | 'ios' | 'web';
  name?: string;
}

// ---------------------------------------------------------------- Catalogue

export interface City {
  code: CityCode;
  name: string;
  state: string;
}

export interface VehicleImage {
  url: string;
  alt: string | null;
}

export interface VehicleSummary {
  id: string;
  name: string;
  brand: string;
  category: VehicleCategory;
  fuel: FuelType;
  transmission: Transmission;
  seats: number;
  basePricePaise: number;
  securityDepositPaise: number;
  imageUrl: string | null;
  isFeatured: boolean;
  /** Present when the request included pickup and drop times. */
  availableForDates?: boolean;
}

export interface Vehicle extends VehicleSummary {
  features: string[];
  description: string | null;
  images: VehicleImage[];
  unitCount: number;
}

export type VehicleSort = 'recommended' | 'price_asc' | 'price_desc' | 'popular';

export interface DayAvailability {
  date: string;
  /** free: every unit free all day; partial: some hours or some units booked; booked: no unit free at any point that day. */
  status: 'free' | 'partial' | 'booked';
}

export interface HomeFeed {
  featured: VehicleSummary[];
  /** Ranked by real bookings and quotes in the last 90 days. Empty until there is activity. */
  popular: VehicleSummary[];
  recommended: VehicleSummary[];
  /** "Recommended for you" when based on the customer's own history, otherwise a neutral title. */
  recommendedTitle: string;
  offers: Offer[];
  announcements: Announcement[];
}

export interface Offer {
  id: string;
  title: string;
  body: string;
}

export interface Announcement {
  id: string;
  title: string;
  body: string;
}

// ---------------------------------------------------------------- Pricing

export interface PriceFactor {
  code: 'WEEKEND' | 'EVENT' | 'LEAD_TIME_EARLY' | 'LEAD_TIME_LAST_MINUTE' | 'DURATION' | 'DEMAND' | 'FLOOR' | 'CEILING';
  label: string;
  /** Percentage change applied, e.g. 10 for +10%, -5 for -5%. */
  percent: number;
  /** Which part of the trip it applied to, e.g. "2 of 3 days". */
  scope: string;
}

export interface PriceDay {
  date: string;
  pricePaise: number;
}

export interface PriceBreakdown {
  rentalDays: number;
  basePricePaise: number;
  baseSubtotalPaise: number;
  adjustmentsPaise: number;
  rentalPaise: number;
  gstRateBasisPoints: number;
  gstPaise: number;
  securityDepositPaise: number;
  totalPaise: number;
  /** Total due now: rental + GST + refundable deposit. */
  payablePaise: number;
  factors: PriceFactor[];
  days: PriceDay[];
  pricingVersion: string;
  demandModel: { active: boolean; note: string };
}

export interface QuoteRequest {
  vehicleId: string;
  pickupCity: CityCode;
  pickupAt: string;
  dropAt: string;
}

export interface Quote {
  id: string;
  vehicleId: string;
  pickupCity: CityCode;
  pickupAt: string;
  dropAt: string;
  available: boolean;
  breakdown: PriceBreakdown;
  expiresAt: string;
}

// ---------------------------------------------------------------- Documents

export interface UserDocument {
  id: string;
  type: DocumentType;
  status: DocumentStatus;
  rejectionReason: string | null;
  uploadedAt: string;
  reviewedAt: string | null;
}

export interface DocumentRequirements {
  required: DocumentType[];
  maxBytes: number;
  acceptedMimeTypes: string[];
}

// ---------------------------------------------------------------- Bookings

export interface BookingCustomerDetails {
  name: string;
  phone: string;
  email?: string | null;
  address: string;
  emergencyContact: string;
}

export interface CreateBookingBody {
  quoteId: string;
  customer: BookingCustomerDetails;
  acceptTerms: true;
  /** Client-generated id so retries never create a second booking. */
  clientRequestId: string;
}

export interface BookingTimelineEntry {
  status: BookingStatus;
  at: string;
  note: string | null;
}

export interface Booking {
  id: string;
  reference: string;
  status: BookingStatus;
  channel: BookingChannel;
  vehicle: VehicleSummary;
  pickupCity: CityCode;
  pickupAt: string;
  dropAt: string;
  breakdown: PriceBreakdown;
  customer: BookingCustomerDetails;
  reviewExpiresAt: string | null;
  paymentExpiresAt: string | null;
  rejectionReason: string | null;
  cancellationReason: string | null;
  canCancel: boolean;
  canPay: boolean;
  /** What the customer would get back if they cancelled now. */
  cancellationPreview: CancellationPreview | null;
  payments: Payment[];
  refunds: Refund[];
  timeline: BookingTimelineEntry[];
  createdAt: string;
}

export interface CancellationPreview {
  refundPaise: number;
  chargedPaise: number;
  policy: string;
}

export type BookingScope = 'upcoming' | 'past' | 'cancelled' | 'all';

// ---------------------------------------------------------------- Payments

export interface Payment {
  id: string;
  bookingId: string;
  bookingReference: string;
  amountPaise: number;
  status: PaymentStatus;
  method: string | null;
  providerPaymentId: string | null;
  createdAt: string;
  capturedAt: string | null;
}

export interface Refund {
  id: string;
  amountPaise: number;
  status: RefundStatus;
  reason: string;
  createdAt: string;
}

export interface PaymentOrder {
  provider: 'RAZORPAY';
  keyId: string;
  orderId: string;
  amountPaise: number;
  currency: 'INR';
  bookingReference: string;
  prefill: { name: string; email: string | null; contact: string };
}

export interface VerifyPaymentBody {
  razorpayOrderId: string;
  razorpayPaymentId: string;
  razorpaySignature: string;
}

// ---------------------------------------------------------------- Notifications & support

export interface AppNotification {
  id: string;
  type: string;
  title: string;
  body: string;
  /** Deep link path inside the app, e.g. "/booking/<id>". */
  link: string | null;
  readAt: string | null;
  createdAt: string;
}

export interface SupportTicket {
  id: string;
  subject: string;
  message: string;
  bookingReference: string | null;
  status: 'OPEN' | 'RESOLVED';
  createdAt: string;
}

// ---------------------------------------------------------------- Assistant

export interface AssistantMessage {
  role: 'user' | 'assistant';
  text: string;
}

export interface AssistantReply {
  reply: string;
  /** Vehicles the assistant referred to, so the app can show tappable cards. */
  vehicles: VehicleSummary[];
}

// ---------------------------------------------------------------- Public configuration

export interface SignInOptions {
  phoneOtp: boolean;
  emailOtp: boolean;
  password: boolean;
  /** Null until Google OAuth client ids are configured on the API. */
  google: { webClientId: string | null; androidClientId: string | null; iosClientId: string | null } | null;
}

export interface PublicConfig {
  cities: City[];
  gstRateBasisPoints: number;
  documents: DocumentRequirements;
  reviewWindowMinutes: number;
  paymentWindowMinutes: number;
  minLeadMinutes: number;
  maxRentalDays: number;
  maxAdvanceDays: number;
  cancellationPolicy: string;
  depositPolicy: string;
  paymentsEnabled: boolean;
  razorpayKeyId: string | null;
  assistantEnabled: boolean;
  /** Which sign-in methods the apps should offer. */
  signIn: SignInOptions;
  support: { phone: string | null; email: string | null; whatsapp: string | null };
}

// ---------------------------------------------------------------- Staff

export interface StaffBookingDocument extends UserDocument {
  /** Relative API path to stream the decrypted file. Requires documents:view. */
  filePath: string;
}

export interface StaffBooking extends Booking {
  userId: string;
  unitRegistration: string | null;
  documents: StaffBookingDocument[];
}

export interface ManualBookingBody {
  vehicleId: string;
  pickupCity: CityCode;
  pickupAt: string;
  dropAt: string;
  channel: Exclude<BookingChannel, 'APP' | 'WEB'>;
  customer: BookingCustomerDetails;
  /** Set when payment was collected at the counter (cash/UPI/card). */
  offlinePayment?: { method: 'CASH' | 'UPI' | 'CARD'; reference: string };
  note?: string;
}
