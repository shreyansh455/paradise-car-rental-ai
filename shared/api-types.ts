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
  | 'reports:view'
  /** Live fleet map (current positions). */
  | 'tracking:view'
  /** Past routes, trips and stops of a car (more sensitive: where customers drove). */
  | 'tracking:history';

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
  /** Staff and admins only: still using a temporary password; the admin tools stay locked until it is changed. */
  mustChangePassword?: boolean;
  /** Staff and admins only: two-step sign-in (authenticator app) is set up (D-036). */
  twoFactorEnabled?: boolean;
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
  /** Staff two-step set-up only: ten one-time backup codes, shown once (D-036). */
  backupCodes?: string[];
}

/**
 * Staff sign-in step 2 (D-036). POST /v1/auth/staff/login answers a correct password with this, never with a session.
 * `verify`: ask for the 6-digit code from the authenticator app (or a backup code).
 * `enroll`: the account has no authenticator yet; show `enroll` (QR code of otpauthUrl, or the key to type in), then
 * ask for the first code. Send both to POST /v1/auth/staff/2fa/verify { challenge, code }.
 */
export interface StaffTwoFactorChallenge {
  challenge: string;
  /** `otp`: a one-time code was sent by SMS or email (D-038); type it in. */
  mode: 'verify' | 'enroll' | 'otp';
  /** `otp` only: where the code went, masked (e.g. "+91 •••••• 8534"). */
  sentTo?: string;
  /** `otp` only, development only (SMS not set up): the code itself, as in customer sign-in. */
  devCode?: string;
  /** Seconds until the challenge expires and the password must be entered again. */
  expiresIn: number;
  enroll?: { secretKey: string; otpauthUrl: string; account: string };
}

export interface StaffLoginResponse {
  twoFactor: StaffTwoFactorChallenge;
}

export interface StaffTwoFactorVerifyBody {
  challenge: string;
  /** 6 digits from the app, or a backup code like 7KQ4-M2XD. */
  code: string;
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
  /**
   * DEVELOPMENT ONLY: the code itself, returned while the API runs with console (printed) delivery
   * because no SMS/email provider is configured. Never present in production: the API refuses to
   * start in production with console delivery.
   */
  devCode?: string;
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
  code: 'WEEKEND' | 'EVENT' | 'LEAD_TIME_EARLY' | 'LEAD_TIME_LAST_MINUTE' | 'DURATION' | 'DEMAND' | 'FLOOR' | 'CEILING' | 'WEEKEND_EXTENSION' | 'COUPON';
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
  /** Present when a server-validated coupon was applied to this quote/booking. */
  coupon?: {
    id: string;
    code: string;
    name: string;
    discountType: CouponDiscountType;
    discountValue: number;
    originalRentalPaise: number;
    discountPaise: number;
    addonBenefit: string | null;
    discountIncludesTax: boolean;
  };
}

export interface QuoteRequest {
  vehicleId: string;
  pickupCity: CityCode;
  pickupAt: string;
  dropAt: string;
  couponCode?: string | null;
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
  /** Refunds asked for and the admin's decision (D-037). A PENDING one means "refund under review". */
  refundRequests: RefundRequest[];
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

/**
 * Every refund needs an admin's approval (D-037). Cancellations, deposit returns and payment errors create a request
 * with a suggested amount; an admin approves an amount (at most what is still refundable) or rejects it with a note.
 */
export type RefundRequestStatus = 'PENDING' | 'APPROVED' | 'REJECTED';
export type RefundPurpose = 'DEPOSIT' | 'CANCELLATION' | 'ADJUSTMENT';

export interface RefundRequest {
  id: string;
  purpose: RefundPurpose;
  status: RefundRequestStatus;
  suggestedPaise: number;
  approvedPaise: number | null;
  /** The admin's note with the decision (shown to the customer). */
  note: string | null;
  createdAt: string;
  decidedAt: string | null;
}

export type RealtimeEvent =
  | 'booking:created'
  | 'booking:updated'
  | 'booking:cancelled'
  | 'refund:requested'
  | 'refund:updated'
  | 'refund:approved'
  | 'refund:rejected'
  | 'payment:updated'
  | 'inventory:updated'
  | 'notification:created';

/** Non-sensitive real-time invalidation event payload. Clients refetch authoritative state over REST. */
export interface RealtimeEventPayload {
  id?: string;
  bookingId?: string;
  reference?: string;
  status?: string;
  cityCode?: string;
  vehicleId?: string;
  unitId?: string;
  type?: string;
  at: string;
}

/** The admin's view of a refund request (GET /v1/staff/refund-requests). */
export type RefundGatewayStatus = 'PENDING' | 'PROCESSED' | 'FAILED';

export interface StaffRefundRequest extends RefundRequest {
  bookingId: string;
  bookingReference: string;
  customerName: string | null;
  customerPhone: string | null;
  vehicleName: string | null;
  pickupCity?: string | null;
  purposeLabel: string;
  reason: string;
  /** Captured payments on the booking. */
  paidPaise: number;
  /** What can still be refunded now (paid minus refunds already made). */
  refundablePaise: number;
  /** Real payout/gateway status from the `refunds` table — APPROVED does not imply PROCESSED/completed. */
  gatewayStatus?: RefundGatewayStatus | null;
  /** Amount actually marked PROCESSED in the `refunds` table (paise). */
  gatewayProcessedPaise?: number;
  /** Pending counter refund ID (for offline payments that staff mark processed). */
  pendingOfflineRefundId?: string | null;
  /** "Customer", "System" or the staff member's name. */
  requestedBy: string;
  decidedBy: string | null;
}

export interface AdminBadges {
  /** Number of unreviewed booking requests (`status = 'IN_REVIEW'`); null if the signed-in user lacks `bookings:review`. */
  pendingBookings: number | null;
  /** Number of refund approval requests awaiting Admin decision (`status = 'PENDING'`); null if user lacks `payments:refund`. */
  pendingRefunds: number | null;
  generatedAt: string;
}

export interface RefundDecisionBody {
  /** Approve: the amount in paise (1 up to refundablePaise). */
  amountPaise?: number;
  /** Optional when approving; required when rejecting. Shown to the customer. */
  note?: string;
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
  /** TEMPORARY (development only): a labelled test checkout is available instead of Razorpay. No money moves. */
  demoPayments: boolean;
  razorpayKeyId: string | null;
  assistantEnabled: boolean;
  /** Which sign-in methods the apps should offer. */
  signIn: SignInOptions;
  /** DEVELOPMENT ONLY: phone number of the seeded test customer. Always null in production. */
  devSignIn: { customerPhone: string } | null;
  support: { phone: string | null; email: string | null; whatsapp: string | null };
}

// ---------------------------------------------------------------- Staff

export interface StaffBookingDocument extends UserDocument {
  /** Relative API path to stream the decrypted file. Requires documents:view. */
  filePath: string;
}

export interface StaffBooking extends Booking {
  userId: string;
  unitId: string;
  unitRegistration: string | null;
  documents: StaffBookingDocument[];
  /** Handover and return records (filled in by staff at the counter). */
  handover: BookingHandover;
}

export type FuelLevel = 'EMPTY' | 'QUARTER' | 'HALF' | 'THREE_QUARTER' | 'FULL';
export type HandoverStatus = 'PENDING' | 'COMPLETED';

export interface HandoverChecklist {
  spareTyre?: boolean;
  jackAndTools?: boolean;
  firstAidKit?: boolean;
  warningTriangle?: boolean;
  rcCopy?: boolean;
  insuranceCopy?: boolean;
  cleanInterior?: boolean;
  noNewDamage?: boolean;
}

export interface DocumentReviewBody {
  action: 'APPROVE' | 'REJECT' | 'REUPLOAD';
  reason?: string;
}

export type AppUpdateChannel = 'development' | 'staging' | 'production';
export type AppUpdateReleaseStatus = 'ACTIVE' | 'ROLLED_BACK';

export interface AppUpdateRelease {
  id: string;
  channel: AppUpdateChannel;
  runtimeVersion: string;
  updateId: string;
  releaseNotes: string;
  rolloutPercent: number;
  status: AppUpdateReleaseStatus;
  publishedBy: string | null;
  rolledBackBy: string | null;
  rolledBackReason: string | null;
  createdAt: string;
  rolledBackAt: string | null;
}

export interface AppUpdateReleaseBody {
  channel: AppUpdateChannel;
  runtimeVersion: string;
  updateId: string;
  releaseNotes?: string;
  rolloutPercent?: number;
}

export interface BookingHandover {
  odometerOutKm: number | null;
  odometerInKm: number | null;
  /** km driven on this trip, once both readings exist. */
  kmDriven: number | null;
  /** Who actually took the car (defaults to the customer). */
  drivenBy: string | null;
  /** Scheduled pickup time (preserved separately from actual handover time). */
  scheduledPickupAt?: string;
  /** Actual handover timestamp recorded by the backend. */
  actualHandoverAt?: string | null;
  /** Staff/admin name who completed handover. */
  handoverCompletedBy?: string | null;
  handoverStatus?: HandoverStatus;
  fuelLevelOut?: FuelLevel | null;
  handoverChecklist?: HandoverChecklist;
  handoverNotes?: string | null;
  handedOverAt: string | null;
  returnedAt: string | null;
  handedOverBy: string | null;
  returnedBy: string | null;
  /** Current odometer of the assigned car: the minimum allowed for the next reading. */
  unitOdometerKm: number;
  /** Vehicle condition photos taken at pickup and at return. */
  photos: BookingPhoto[];
  /** Every odometer reading recorded for this booking, newest first (single-booking responses only). */
  readings: OdometerReading[];
}

// ---------------------------------------------------------------- Fleet (admin)

/**
 * Live state of one physical car right now.
 * AVAILABLE · BOOKED (a confirmed or approved booking starts within 24 hours) · ON_RENT (rented) ·
 * OVERDUE (rented and past its drop-off time) · MAINTENANCE (blocked for servicing: cannot be booked) ·
 * RETIRED (inactive: no longer rented out).
 */
export type FleetUnitState = 'AVAILABLE' | 'BOOKED' | 'ON_RENT' | 'OVERDUE' | 'MAINTENANCE' | 'RETIRED';

/** OK, DUE_SOON (within 1,000 km or 14 days) or OVERDUE (past the due km or date). */
export type ServiceAlert = 'OK' | 'DUE_SOON' | 'OVERDUE';
export type RcStatus = 'ACTIVE' | 'PENDING' | 'EXPIRED' | 'SUSPENDED';
export type VehicleExpiryKind = 'INSURANCE' | 'PUC' | 'FITNESS' | 'ROAD_TAX' | 'PERMIT' | 'SERVICE' | 'REGISTRATION';
export type VehicleExpiryStatus = 'EXPIRED' | 'DUE_SOON' | 'MISSING' | 'OK';

export interface VehicleExpiryAlert {
  kind: VehicleExpiryKind;
  label: string;
  status: VehicleExpiryStatus;
  dueDate: string | null;
  daysLeft: number | null;
  detail: string;
}

export interface VehicleGpsSnapshot {
  trackerId: string;
  provider: 'PINPOINT' | 'SIMULATED';
  deviceId: string;
  label: string | null;
  deviceOnline: boolean | null;
  lat: number | null;
  lng: number | null;
  speedKmh: number | null;
  lastFixAt: string | null;
}

export type VehicleFieldScope = 'vehicle' | 'unit';
export type VehicleFieldGroup = 'basic' | 'odometer' | 'legal' | 'commercial' | 'maintenance' | 'operations';
export type VehicleFieldType = 'text' | 'int' | 'money_paise' | 'date' | 'bool' | 'enum' | 'list';
export type VehicleFieldRisk = 'low' | 'medium' | 'high';

export interface VehicleFieldDefinition {
  key: string;
  scope: VehicleFieldScope;
  group: VehicleFieldGroup;
  label: string;
  type: VehicleFieldType;
  unit: string | null;
  editable: boolean;
  sensitive: boolean;
  adminOnly: boolean;
  requiresMoneyPermission: boolean;
  risk: VehicleFieldRisk;
  enumValues?: string[];
  aliases: string[];
  hint?: string;
}

export type VehicleChangeSource = 'ASSISTANT' | 'WEB_ADMIN' | 'ANDROID_ADMIN' | 'API' | 'CORRECTION' | 'UNDO';

export interface VehicleChangeRecord {
  id: string;
  operationId: string;
  entityType: 'vehicle' | 'unit';
  entityId: string;
  vehicleId: string | null;
  unitId: string | null;
  fieldKey: string;
  fieldLabel: string;
  oldValue: unknown;
  newValue: unknown;
  oldDisplay: string;
  newDisplay: string;
  source: VehicleChangeSource;
  adminId: string | null;
  adminName: string | null;
  originalCommand: string | null;
  reason: string | null;
  executionStatus: 'APPLIED' | 'FAILED';
  revertedChangeId: string | null;
  verified: boolean;
  createdAt: string;
}

export interface UpdateVehicleFieldsBody {
  updates: Record<string, unknown>;
  reason?: string;
  expectedVersion?: number;
  expectedVehicleVersion?: number;
  isCorrection?: boolean;
  source?: 'WEB_ADMIN' | 'ANDROID_ADMIN' | 'API';
}

export interface UpdateVehicleFieldsResult {
  operationId: string;
  verified: boolean;
  changedFields: {
    fieldKey: string;
    label: string;
    oldDisplay: string;
    newDisplay: string;
    changeId: string;
  }[];
  warnings: string[];
  unit: FleetUnitDetail;
}

export interface FleetAlertItem {
  unitId: string;
  vehicleId: string;
  name: string;
  registrationNumber: string | null;
  homeCity: CityCode | null;
  alerts: VehicleExpiryAlert[];
}
export type ServiceType = 'ROUTINE' | 'REPAIR' | 'TYRES' | 'BATTERY' | 'ACCIDENT' | 'INSPECTION' | 'OTHER';
export type ExpenseCategory = 'INSURANCE' | 'ROAD_TAX' | 'PERMIT' | 'PUC_FITNESS' | 'FUEL' | 'CLEANING' | 'PARKING_TOLL' | 'FINE' | 'ACCESSORIES' | 'OTHER';

export interface FleetUnit {
  unitId: string;
  vehicleId: string;
  name: string;
  brand: string;
  variant: string | null;
  modelYear: number | null;
  category: string;
  fuel: string;
  transmission: string;
  seats: number;
  imageUrl: string | null;
  registrationNumber: string | null;
  fleetCode: string | null;
  nickname: string | null;
  manufacturingYear: number | null;
  registrationDate: string | null;
  chassisNumber: string | null;
  engineNumber: string | null;
  vin: string | null;
  rcDocumentPath: string | null;
  rcStatus: RcStatus | null;
  color: string | null;
  notes: string | null;
  /** Home branch of the car (used by the branch filter). */
  homeCity: CityCode | null;
  parkingLocation: string | null;
  status: 'ACTIVE' | 'RETIRED';
  odometerKm: number;
  previousOdometerKm: number | null;
  odometerUpdatedAt: string | null;
  serviceIntervalKm: number;
  lastServiceKm: number | null;
  lastServiceOn: string | null;
  nextServiceDueKm: number;
  /** Date the next service is due, when the last service set one. */
  nextServiceDueOn: string | null;
  /** km left until the next service; negative when overdue. */
  kmToService: number;
  serviceAlert: ServiceAlert;
  tyreCondition: string | null;
  batteryCondition: string | null;
  insuranceProvider: string | null;
  insurancePolicyNumber: string | null;
  insuranceStartDate: string | null;
  insuranceExpiryDate: string | null;
  pucNumber: string | null;
  pucExpiryDate: string | null;
  fitnessExpiryDate: string | null;
  roadTaxValidUntil: string | null;
  permitValidUntil: string | null;
  basePricePaise: number;
  weekendPricePaise: number | null;
  seasonalPricePaise: number | null;
  minPricePaise: number | null;
  maxPricePaise: number | null;
  securityDepositPaise: number;
  minRentalDays: number | null;
  maxRentalDays: number | null;
  isListed: boolean;
  isFeatured: boolean;
  features: string[];
  description: string | null;
  /** Commercial valuation (null without reports:view permission). */
  acquisitionCostPaise: number | null;
  estimatedValuePaise: number | null;
  /** Optimistic concurrency versions. */
  version: number;
  vehicleVersion: number;
  /** Computed expiry/compliance alerts for this vehicle. */
  expiryAlerts: VehicleExpiryAlert[];
  /** Verified GPS tracker snapshot (null if no tracker is paired). */
  gpsTracker: VehicleGpsSnapshot | null;
  state: FleetUnitState;
  /** The trip or maintenance block happening now. */
  current: { bookingId: string | null; reference: string | null; customerName: string | null; drivenBy: string | null; from: string; to: string; note: string | null; allocationId: string | null } | null;
  nextBooking: { bookingId: string; reference: string; customerName: string; pickupAt: string } | null;
  /** Paid bookings that count as earned: confirmed, on rent or completed. */
  trips: number;
  completedBookings: number;
  /** Rental days of those bookings. */
  rentalDays: number;
  /** Lifetime km driven on rentals (return minus pickup reading). */
  totalKmDriven: number;
  /** Money: rental income excluding GST and deposits, after refunds. All null without the reports:view permission. */
  revenueThisMonthPaise: number | null;
  revenueTotalPaise: number | null;
  /** Service and repair costs plus other recorded expenses (insurance, tax, ...). */
  expensesTotalPaise: number | null;
  maintenanceTotalPaise: number | null;
  /** revenueTotalPaise − expensesTotalPaise. */
  netEarningsPaise: number | null;
}

export interface BookingPhoto {
  id: string;
  stage: 'PICKUP' | 'RETURN';
  /** Relative API path that streams the image (staff only). */
  filePath: string;
  createdAt: string;
}

export interface OdometerReading {
  id: string;
  kind: 'PICKUP' | 'RETURN' | 'SERVICE' | 'CORRECTION' | 'MANUAL';
  readingKm: number;
  /** For corrections: the value it replaced. */
  previousKm: number | null;
  reason: string | null;
  bookingId: string | null;
  bookingReference: string | null;
  recordedBy: string | null;
  recordedAt: string;
}

export interface UnitBookingHistory {
  bookingId: string;
  reference: string;
  status: BookingStatus;
  channel: BookingChannel;
  customerName: string;
  customerPhone: string;
  drivenBy: string | null;
  pickupAt: string;
  dropAt: string;
  rentalDays: number;
  handedOverAt: string | null;
  returnedAt: string | null;
  odometerOutKm: number | null;
  odometerInKm: number | null;
  kmDriven: number | null;
  /** Rental excluding GST and deposit, as booked. Null without reports:view. */
  rentalPaise: number | null;
  /** What the booking actually earned after refunds (0 when cancelled, unpaid or rejected). Null without reports:view. */
  earnedPaise: number | null;
  photoCount: number;
}

export interface UnitService {
  id: string;
  unitId: string;
  serviceType: ServiceType;
  odometerKm: number;
  servicedOn: string;
  costPaise: number;
  additionalCostPaise: number;
  partsReplaced: string | null;
  serviceCentre: string | null;
  nextDueKm: number | null;
  nextDueOn: string | null;
  note: string | null;
  /** Relative API path of the uploaded invoice or receipt. */
  receiptPath: string | null;
  voided: boolean;
  voidReason: string | null;
  createdAt: string;
}

export interface VehicleExpense {
  id: string;
  unitId: string;
  category: ExpenseCategory;
  amountPaise: number;
  spentOn: string;
  description: string | null;
  vendor: string | null;
  receiptPath: string | null;
  voided: boolean;
  voidReason: string | null;
  createdAt: string;
}

export interface MaintenanceBlock {
  id: string;
  from: string;
  to: string;
  note: string | null;
}

export interface UnitMonth {
  /** YYYY-MM in India time. */
  month: string;
  trips: number;
  kmDriven: number;
  revenuePaise: number | null;
  expensesPaise: number | null;
  netPaise: number | null;
}

export interface FleetUnitDetail extends FleetUnit {
  bookings: UnitBookingHistory[];
  services: UnitService[];
  expenses: VehicleExpense[];
  odometer: OdometerReading[];
  /** Immutable profile change history, newest first. */
  changeHistory: VehicleChangeRecord[];
  /** Current and upcoming maintenance blocks (the car cannot be booked during them). */
  maintenance: MaintenanceBlock[];
  /** Last 12 months, newest first. */
  months: UnitMonth[];
  /** Service and repair cost per km driven on rentals, lifetime. Null when no km yet or without reports:view. */
  maintenanceCostPerKmPaise: number | null;
}

export interface RevenueReport {
  months: { month: string; revenuePaise: number; trips: number; kmDriven: number; byUnit: { unitId: string; name: string; registrationNumber: string | null; revenuePaise: number; trips: number }[] }[];
  totalPaise: number;
}

/** Fleet-wide service alerts. */
export interface ServiceOverview {
  overdue: FleetUnit[];
  dueSoon: FleetUnit[];
  inMaintenance: FleetUnit[];
  recent: (UnitService & { unitName: string; registrationNumber: string | null })[];
}

export type AnalyticsGranularity = 'day' | 'week' | 'month' | 'year';

export interface AnalyticsQuery {
  /** India-time dates, inclusive. */
  from: string;
  to: string;
  granularity?: AnalyticsGranularity;
  unitId?: string;
  city?: CityCode;
}

export interface AnalyticsTotals {
  /** Rental (excluding GST and deposit) of paid bookings, as booked. */
  grossRentalPaise: number;
  /** Rental given back through cancellation and adjustment refunds (deposit refunds are not revenue and are excluded). */
  refundsPaise: number;
  /** Earned rental revenue = gross − refunds. Cancelled-before-payment, unpaid and rejected bookings earn nothing. */
  rentalRevenuePaise: number;
  /** Long-trip and other discounts already taken off the rental. */
  discountsPaise: number;
  bookings: number;
  rentalDays: number;
  kmDriven: number;
  routineMaintenancePaise: number;
  repairsPaise: number;
  /** Insurance, road tax, permits, fuel, cleaning and other recorded expenses. */
  otherExpensesPaise: number;
  totalExpensesPaise: number;
  /** rentalRevenuePaise − totalExpensesPaise. */
  netEarningsPaise: number;
  /** Share of available car-time that was rented, 0–1. */
  utilization: number;
}

export interface AnalyticsPoint {
  /** Period start, YYYY-MM-DD (India time). */
  period: string;
  label: string;
  revenuePaise: number;
  expensesPaise: number;
  netPaise: number;
  bookings: number;
  kmDriven: number;
}

export interface AnalyticsUnitRow {
  unitId: string;
  name: string;
  registrationNumber: string | null;
  homeCity: CityCode | null;
  bookings: number;
  rentalDays: number;
  kmDriven: number;
  revenuePaise: number;
  maintenancePaise: number;
  otherExpensesPaise: number;
  netPaise: number;
  utilization: number;
  /** Maintenance and repair cost per rental km in the period. Null when no km. */
  maintenanceCostPerKmPaise: number | null;
}

export interface FleetSnapshot {
  size: number;
  available: number;
  booked: number;
  rented: number;
  overdue: number;
  maintenance: number;
  inactive: number;
  serviceOverdue: number;
  serviceDueSoon: number;
  /** Odometer total across active cars. */
  totalOdometerKm: number;
}

export interface AnalyticsReport {
  query: Required<Pick<AnalyticsQuery, 'from' | 'to' | 'granularity'>> & { unitId: string | null; city: CityCode | null };
  totals: AnalyticsTotals;
  series: AnalyticsPoint[];
  byUnit: AnalyticsUnitRow[];
  expensesByCategory: { category: ExpenseCategory | ServiceType; kind: 'service' | 'expense'; amountPaise: number }[];
  mostProfitable: AnalyticsUnitRow | null;
  highestMaintenance: AnalyticsUnitRow | null;
  fleet: FleetSnapshot;
  generatedAt: string;
}

// ---------------------------------------------------------------- Admin assistant

export type AdminAssistantIntent =
  | 'REVENUE'
  | 'MOST_PROFITABLE'
  | 'LEAST_PROFITABLE'
  | 'HIGHEST_MAINTENANCE'
  | 'SERVICE_DUE'
  | 'CAR_MAINTENANCE_COST'
  | 'CAR_SUMMARY'
  | 'TOP_KM_BOOKINGS'
  | 'FLEET_STATUS'
  | 'AVAILABLE_CARS'
  | 'OVERDUE_RETURNS'
  | 'TODAY_SCHEDULE'
  | 'WRITE_REFUSED'
  /** A change was understood and is waiting for the admin to confirm it. */
  | 'PROPOSAL'
  /** The admin confirmed and the changes were applied. */
  | 'EXECUTED'
  | 'CANCELLED'
  /** The request was a change, but something is missing (which car, how much, until when). */
  | 'CLARIFY'
  /** A free answer from the Claude assistant (D-039). */
  | 'ANSWER'
  | 'HELP';

export type AssistantActionKind =
  | 'SET_PRICE'
  | 'SET_DEPOSIT'
  | 'SET_SERVICE_INTERVAL'
  | 'RECORD_SERVICE'
  | 'ADD_EXPENSE'
  | 'START_MAINTENANCE'
  | 'END_MAINTENANCE'
  | 'SET_STATUS'
  | 'SET_REGISTRATION'
  /** Inventory (D-039): a new car model with its first car; another car of a model; model or car details. */
  | 'ADD_VEHICLE'
  | 'ADD_UNIT'
  | 'UPDATE_VEHICLE'
  | 'UPDATE_UNIT'
  | 'UPDATE_VEHICLE_FIELDS'
  | 'CORRECT_ODOMETER'
  | 'CREATE_TEMP_PRICING'
  | 'UPDATE_SETTING'
  | 'CREATE_COUPON'
  | 'UPDATE_COUPON'
  | 'TOGGLE_COUPON'
  | 'REVIEW_DOCUMENT'
  | 'APPROVE_BOOKING'
  | 'REJECT_BOOKING'
  | 'APPROVE_REFUND'
  | 'REJECT_REFUND'
  | 'VOID_SERVICE'
  | 'VOID_EXPENSE';

/** One change in a proposal, as shown to the admin before confirming. */
export interface AssistantProposalAction {
  kind: AssistantActionKind;
  /** The car it applies to. */
  car: string;
  /** e.g. "Daily price". */
  label: string;
  /** Current value, or null when the change adds a new record. */
  before: string | null;
  /** New value. */
  after: string;
}

export type ProposalRiskTier = 'LOW' | 'HIGH' | 'CRITICAL';
export type ProposalApprovalChannel = 'ui_tap' | 'voice_confirm';
export type ProposalEventType = 'CREATED' | 'PREVIEWED' | 'CONFIRMED' | 'REJECTED' | 'EXPIRED' | 'FAILED' | 'STALE_ABORTED';

export interface AssistantProposalEvent {
  id: number;
  proposalId: string;
  actorId: string | null;
  eventType: ProposalEventType;
  meta: Record<string, unknown>;
  createdAt: string;
}

/** Changes the assistant will make only after the admin confirms (UI tap required for HIGH/CRITICAL). */
export interface AssistantProposal {
  id: string;
  actions: AssistantProposalAction[];
  expiresAt: string;
  riskTier?: ProposalRiskTier;
  payloadHash?: string;
  requiresUiTap?: boolean;
  approvedBy?: string | null;
  approvedAt?: string | null;
  approvalChannel?: ProposalApprovalChannel | null;
  executionError?: string | null;
}

export interface AssistantProposalRecord extends AssistantProposal {
  message: string;
  createdAt: string;
  decidedAt: string | null;
  outcome: 'EXECUTED' | 'CANCELLED' | 'FAILED' | null;
  status: 'PENDING' | 'EXECUTED' | 'CANCELLED' | 'FAILED' | 'EXPIRED';
  events?: AssistantProposalEvent[];
}

export interface AdminAssistantRequest {
  message: string;
  /** The car the admin is looking at, so "is car ka ..." / "this car" resolves to it. */
  unitId?: string;
  /** The last few turns of this chat (oldest first), so follow-ups like "aur Swift ka?" make sense (D-039). */
  history?: { role: 'user' | 'assistant'; text: string }[];
  /** Persistent conversation ID (auto-created when omitted). */
  conversationId?: string;
  /** Client-generated key to prevent duplicate execution on voice/network retries. */
  idempotencyKey?: string;
}

export interface AssistantMemoryItem {
  id: string;
  category: 'preference' | 'nickname' | 'topic' | 'correction' | 'workflow' | 'task';
  key: string;
  value: unknown;
  summary: string;
  relevanceScore: number;
  accessCount: number;
  updatedAt: string;
  expiresAt: string | null;
}

export interface AssistantPreferences {
  preferredLanguage: 'hinglish' | 'en' | 'hi';
  responseStyle: 'concise' | 'detailed';
  dateFormat: string;
  numberFormat: string;
  vehicleNicknames: Record<string, string>;
  preferredTerminology: Record<string, string>;
  frequentCommands: string[];
  updatedAt: string;
}

export interface AssistantConversationSummary {
  id: string;
  title: string | null;
  summary: string | null;
  activeEntities: Record<string, unknown>;
  messageCount?: number;
  lastMessagePreview?: string | null;
  updatedAt: string;
}

export interface AssistantConversationMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  intent: string | null;
  entities: Record<string, unknown>;
  createdAt: string;
}

export interface AssistantConversationDetail extends AssistantConversationSummary {
  pendingState: Record<string, unknown> | null;
  messages: AssistantConversationMessage[];
}

export type AssistantRequestCategory =
  | 'INFORMATION_REQUEST'
  | 'DATABASE_UPDATE'
  | 'FLEET_OPERATION'
  | 'CONFIGURATION_CHANGE'
  | 'NEW_FEATURE_REQUEST'
  | 'UI_UX_CHANGE'
  | 'BUG_FIX'
  | 'WORKFLOW_MODIFICATION'
  | 'INTEGRATION_REQUEST'
  | 'MULTI_STEP_DEV_TASK';

export type CapabilitySupportStatus = 'live' | 'partial' | 'config_only' | 'dev_required' | 'external_provider';

export interface AppCapability {
  id: string;
  name: string;
  group: 'fleet' | 'bookings' | 'finance' | 'users' | 'platform' | 'ai' | 'integrations';
  supportStatus: CapabilitySupportStatus;
  summary: string;
  apiRoutes: string[];
  backendFiles: string[];
  webFiles: string[];
  androidFiles: string[];
  requiredPermissions: StaffPermission[];
  configurableSettings?: string[];
  providerReady?: boolean;
  note?: string;
}

export type DevChangeRequestStatus = 'AWAITING_APPROVAL' | 'APPROVED' | 'IN_PROGRESS' | 'VERIFIED' | 'CANCELLED' | 'ROLLED_BACK';

export interface DevChangeRequest {
  id: string;
  adminId: string;
  conversationId: string | null;
  requestCategory: Exclude<AssistantRequestCategory, 'INFORMATION_REQUEST' | 'DATABASE_UPDATE' | 'FLEET_OPERATION'>;
  title: string;
  originalCommand: string;
  summary: string;
  affectedModules: string[];
  affectedFiles: string[];
  implementationPlan: string[];
  dependencies: string[];
  verificationChecks: string[];
  riskLevel: 'LOW' | 'MODERATE' | 'HIGH';
  status: DevChangeRequestStatus;
  rollbackNote: string | null;
  decisionNote: string | null;
  decidedBy: string | null;
  decidedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AssistantLearningStats {
  total: number;
  byLanguage: { hinglish: number; en: number; hi: number };
  byCategory: Record<string, number>;
  clarificationCount: number;
  recent: {
    id: string;
    sanitizedCommand: string;
    language: 'hinglish' | 'en' | 'hi';
    classifiedCategory: string;
    detectedIntent: string | null;
    selectedTool: string | null;
    executionStatus: string;
    userCorrection: string | null;
    clarificationNeeded: boolean;
    createdAt: string;
  }[];
}

// ------------------------------------------------------------------ Autonomous Self-Learning & Self-Improvement Engine

export type LearningCategoryKey = 'language' | 'patterns' | 'corrections' | 'workflows';
export type CorrectionErrorType = 'language' | 'context' | 'entity' | 'date' | 'number' | 'tool_selection' | 'business_logic';
export type PatternGroup = 'user_behaviour' | 'business' | 'ai_performance' | 'application';

export interface LearningEnabledCategories {
  language: boolean;
  patterns: boolean;
  corrections: boolean;
  workflows: boolean;
}

export interface LearnedPreferenceItem {
  id: string;
  category: 'language' | 'terminology' | 'vehicle' | 'workflow' | 'style' | 'pattern';
  key: string;
  value: unknown;
  summary: string;
  confidence: number;
  evidenceCount: number;
  isTemporary: boolean;
  status: 'ACTIVE' | 'REJECTED' | 'EXPIRED';
  createdAt: string;
  updatedAt: string;
}

export interface AssistantCorrectionItem {
  id: string;
  originalCommand: string;
  originalIntent: string | null;
  correctedIntent: string;
  originalTool: string | null;
  correctedTool: string | null;
  errorType: CorrectionErrorType;
  correctionNote: string | null;
  isTemporary: boolean;
  promotedToEval: boolean;
  verifiedAfterFix: boolean;
  createdAt: string;
}

export interface AssistantPatternItem {
  id: string;
  scope: 'personal' | 'system';
  patternGroup: PatternGroup;
  patternKey: string;
  summary: string;
  evidenceCount: number;
  confidence: number;
  sampleData: Record<string, unknown>;
  status: 'DETECTED' | 'DISMISSED' | 'ADDRESSED';
  firstSeenAt: string;
  lastSeenAt: string;
}

export interface LearningConfigPayload {
  hinglishAliases?: Record<string, string>;
  phraseIntents?: { phrase: string; intent: string; category: AssistantRequestCategory }[];
  clarificationThreshold?: number;
}

export interface LearningConfigVersion {
  id: string;
  version: string;
  status: 'CANDIDATE' | 'ACTIVE' | 'ROLLED_BACK' | 'REJECTED';
  description: string;
  config: LearningConfigPayload;
  baselineMetrics: Record<string, number | null> | null;
  evalMetrics: Record<string, number | null> | null;
  regressionDetected: boolean;
  autoApproved: boolean;
  approvedBy: string | null;
  createdAt: string;
  activatedAt: string | null;
  rolledBackAt: string | null;
}

export interface ImprovementSuggestionItem {
  id: string;
  issueKey: string;
  issueGroup: 'language' | 'entity' | 'validation' | 'notifications' | 'workflow' | 'ui_ux' | 'business';
  title: string;
  evidenceSummary: string;
  evidenceCount: number;
  rootCause: string;
  proposedAction: string;
  candidatePatch: LearningConfigPayload | null;
  riskLevel: 'LOW' | 'MODERATE' | 'HIGH';
  requiresCodeChange: boolean;
  status: 'PENDING' | 'EVALUATED' | 'APPROVED' | 'AUTO_APPLIED' | 'REJECTED' | 'ROLLED_BACK';
  evalResult: Record<string, unknown> | null;
  testCaseAdded: boolean;
  versionApplied: string | null;
  decidedAt: string | null;
  createdAt: string;
}

export interface EvalRunReport {
  id: string;
  configVersion: string;
  datasetSize: number;
  hinglishCount: number;
  englishCount: number;
  hindiCount: number;
  overallAccuracy: number;
  intentAccuracy: number;
  vehicleIdAccuracy: number | null;
  contextAccuracy: number | null;
  hinglishAccuracy: number;
  correctionHandlingAccuracy: number | null;
  multiStepAccuracy: number | null;
  toolSelectionAccuracy: number;
  verificationRate: number | null;
  authEnforcementRate: number;
  regressionRate: number;
  passedCases: number;
  totalCases: number;
  failedCases: { id: string; command: string; expected: string; actual: string; reason: string }[];
  triggeredBy: string;
  createdAt: string;
}

export interface LearningCenterDashboard {
  /** Always explicit: we improve retrieval, aliases, memory & evaluation config — never claim LLM retraining. */
  learningArchitecture: 'HYBRID_CONFIG_AND_MEMORY';
  foundationModelRetrained: false;
  currentVersion: string;
  enabledCategories: LearningEnabledCategories;
  learningResetAt: string | null;
  /** Strictly measured from real DB rows; null means insufficient observations yet. */
  measured: {
    totalInteractions: number;
    hinglishInteractions: number;
    englishInteractions: number;
    hindiInteractions: number;
    toolExecutionSuccessRate: number | null;
    verifiedExecutionRate: number | null;
    clarificationRate: number | null;
    avgLatencyMs: number | null;
    correctionsTotal: number;
    correctionsPromotedToEval: number;
    dynamicEvalCases: number;
    pendingSuggestions: number;
  };
  /** Explicit design targets (clearly separated from measured values). */
  targets: {
    hinglishDatasetShare: 0.7;
    englishDatasetShare: 0.2;
    hindiDatasetShare: 0.1;
    minEvalAccuracy: 0.9;
    authEnforcementRate: 1.0;
    maxRegressionRate: 0.0;
  };
  latestEval: EvalRunReport | null;
  evalHistory: EvalRunReport[];
  commonPatterns: AssistantPatternItem[];
  frequentMisunderstandings: { errorType: CorrectionErrorType; count: number; latestNote: string | null }[];
  recentCorrections: AssistantCorrectionItem[];
  learnedPreferences: LearnedPreferenceItem[];
  pendingSuggestions: ImprovementSuggestionItem[];
  versions: LearningConfigVersion[];
}

export interface SttVocabularyResponse {
  /** Live hotwords built from DB (fleet models/brands, cities, active pricing event/announcement labels). */
  hotwords: string[];
  /** Ordered phrase/spelling post-correction pairs applied to voice transcripts (never alters numeric safety checks). */
  corrections: { from: string; to: string; kind: 'spelling' | 'number' | 'percent' | 'phrase' }[];
  note: string;
}

// ------------------------------------------------------------------ Smart Coupon & Discount Management

export type CouponDiscountType = 'PERCENTAGE' | 'FIXED' | 'FREE_ADDON';
export type CouponScope = 'ALL' | 'VEHICLES' | 'CATEGORIES';
export type CouponStatus = 'ACTIVE' | 'PAUSED' | 'INACTIVE' | 'ARCHIVED';
export type CouponEffectiveStatus = CouponStatus | 'SCHEDULED' | 'EXPIRED' | 'EXHAUSTED';

export interface Coupon {
  id: string;
  code: string;
  name: string;
  description: string | null;
  discountType: CouponDiscountType;
  /** Percentage (1–100) for PERCENTAGE, paise for FIXED, 0 for FREE_ADDON. */
  discountValue: number;
  addonBenefit: string | null;
  maxDiscountPaise: number | null;
  minBookingPaise: number;
  discountIncludesTax: boolean;
  scope: CouponScope;
  applicableVehicleIds: string[];
  applicableCategories: string[];
  applicableCities: string[];
  startsAt: string | null;
  expiresAt: string | null;
  unlimitedUses: boolean;
  maxTotalRedemptions: number | null;
  maxUsesPerCustomer: number | null;
  newCustomersOnly: boolean;
  existingCustomersOnly: boolean;
  minRentalDays: number | null;
  maxRentalDays: number | null;
  status: CouponStatus;
  effectiveStatus: CouponEffectiveStatus;
  redeemedCount: number;
  reservedCount: number;
  totalDiscountGivenPaise: number;
  revenuePaise: number;
  failedAttempts: number;
  appliedEvents: number;
  createdAt: string;
  updatedAt: string;
}

export interface CouponWriteBody {
  code?: string;
  autoGenerateCode?: boolean;
  name: string;
  description?: string | null;
  discountType: CouponDiscountType;
  discountValue: number;
  addonBenefit?: string | null;
  maxDiscountPaise?: number | null;
  minBookingPaise?: number;
  discountIncludesTax?: boolean;
  scope: CouponScope;
  applicableVehicleIds?: string[];
  applicableCategories?: string[];
  applicableCities?: string[];
  startsAt?: string | null;
  expiresAt?: string | null;
  unlimitedUses?: boolean;
  maxTotalRedemptions?: number | null;
  maxUsesPerCustomer?: number | null;
  newCustomersOnly?: boolean;
  existingCustomersOnly?: boolean;
  minRentalDays?: number | null;
  maxRentalDays?: number | null;
  status?: CouponStatus;
}

export interface CouponRedemptionRow {
  id: string;
  couponId: string;
  couponCode: string;
  bookingId: string;
  bookingReference: string | null;
  vehicleId: string;
  vehicleName: string | null;
  cityCode: string;
  customerName: string | null;
  status: 'RESERVED' | 'REDEEMED' | 'RELEASED';
  originalPaise: number;
  discountPaise: number;
  finalPayablePaise: number;
  reservedUntil: string | null;
  redeemedAt: string | null;
  releasedAt: string | null;
  releaseReason: string | null;
  createdAt: string;
}

export interface DiscoveredCoupon {
  id: string;
  code: string;
  name: string;
  description: string | null;
  discountType: CouponDiscountType;
  discountValue: number;
  addonBenefit: string | null;
  maxDiscountPaise: number | null;
  minBookingPaise: number;
  scope: CouponScope;
  scopeLabel: string;
  applicableCities: string[];
  expiresAt: string | null;
  eligible: boolean;
  /** True only for the single eligible coupon giving the highest estimated savings. */
  recommended: boolean;
  /** Estimated savings for the current booking from the central pricing engine (0 when ineligible or FREE_ADDON). */
  estimatedSavingsPaise: number;
  /** Estimated final payable amount (incl. GST + refundable security deposit) when applied. */
  finalPayablePaise: number | null;
  /** Extra savings compared to the second-best eligible coupon (set on recommended coupon when >= 2 eligible). */
  savingsVsNextBestPaise: number;
  /** Backend rejection code when eligible === false. */
  reasonCode: string | null;
  /** Customer-facing explanation when eligible === false. */
  ineligibleReason: string | null;
}

export interface DiscoverCouponsResponse {
  originalRentalPaise: number;
  securityDepositPaise: number;
  eligible: DiscoveredCoupon[];
  ineligible: DiscoveredCoupon[];
  bestCouponCode: string | null;
  /** Explicitly false until Admin/backend multi-coupon stacking is supported. */
  stackingAllowed: boolean;
}

export interface CouponAnalyticsReport {
  totalCoupons: number;
  activeCoupons: number;
  scheduledCoupons: number;
  expiredCoupons: number;
  exhaustedCoupons: number;
  totalRedemptions: number;
  totalDiscountGivenPaise: number;
  totalCouponRevenuePaise: number;
  avgBookingValuePaise: number | null;
  mostUsedCoupon: { code: string; name: string; redemptions: number } | null;
  /** Clearly distinguished from actual redeemed discounts. */
  appliedCheckoutCount: number;
  abandonedOrReleasedCount: number;
  failedAttemptCount: number;
  byCoupon: {
    id: string;
    code: string;
    name: string;
    effectiveStatus: CouponEffectiveStatus;
    redemptions: number;
    reserved: number;
    released: number;
    failedAttempts: number;
    discountGivenPaise: number;
    revenuePaise: number;
  }[];
}

export interface AdminAssistantResponse {
  intent: AdminAssistantIntent;
  /** Reply language detected from the message or admin preference (default Hinglish). */
  language: 'en' | 'hi' | 'hinglish';
  /** Request classification across fleet, config, and software change workflows. */
  requestCategory?: AssistantRequestCategory;
  /** Plain-text reply built only from database figures / verified actions. */
  reply: string;
  /** Short version for speaking aloud. */
  speech: string;
  /** Optional rows to show under the reply. */
  rows?: { title: string; subtitle?: string; value?: string; unitId?: string; bookingId?: string }[];
  /** Period the figures cover, when relevant. */
  period?: { from: string; to: string; label: string };
  /** Present when the message asked for changes: nothing has changed yet. */
  proposal?: AssistantProposal;
  /** Present when a request requires code/UI/workflow development approval (never faked as applied). */
  changeRequest?: DevChangeRequest;
  /** Active persistent conversation ID for follow-up continuity. */
  conversationId?: string;
  /** True after a confirmed write was re-read from the database and verified. */
  verified?: boolean;
  operationId?: string;
  /** Risk classification for the response/proposal. */
  riskLevel?: 'READ' | 'LOW' | 'MODERATE' | 'CRITICAL' | 'HIGH';
  /** Exact number of vehicles affected by a proposed multi-vehicle operation. */
  affectedCount?: number;
  /** Internal provider that generated this reply (never disguises fallback as Gemini). */
  provider?: 'gemini' | 'rule-based' | 'claude';
  /** True when the primary model was unavailable and rule-based fallback answered. */
  isFallback?: boolean;
  /** Why fallback was used when isFallback is true. */
  fallbackReason?: 'auth' | 'quota' | 'timeout' | 'transient' | 'fatal' | 'unconfigured';
  /** Per-action status for multi-intent commands so partial success/failure is reported honestly. */
  partialResults?: { label: string; status: 'EXECUTED' | 'PENDING_CONFIRMATION' | 'BLOCKED' | 'ANSWERED'; detail: string }[];
  suggestions: string[];
}

/** Ways a customer can pay at the counter (bank transfer = NEFT/IMPS/RTGS into Paradise's account). */
export type OfflinePaymentMethod = 'CASH' | 'UPI' | 'CARD' | 'BANK_TRANSFER';

export interface ManualBookingBody {
  vehicleId: string;
  pickupCity: CityCode;
  pickupAt: string;
  dropAt: string;
  channel: Exclude<BookingChannel, 'APP' | 'WEB'>;
  customer: BookingCustomerDetails;
  /** Set when payment was collected at the counter (cash/UPI/card). */
  offlinePayment?: { method: OfflinePaymentMethod; reference: string };
  note?: string;
}

// ------------------------------------------------------------------ fleet GPS tracking (GPS-01)

/** Where tracking data comes from. SIMULATED = labelled test positions (development only); NONE = tracking off. */
export type GpsSource = 'PINPOINT' | 'SIMULATED' | 'NONE';

/**
 * ONLINE: a fix within GPS_OFFLINE_AFTER_MINUTES. OFFLINE: older than that, or the provider reports the device
 * offline. NO_SIGNAL: a tracker is fitted but has never sent a valid fix. NO_TRACKER: no tracker mapped to the car.
 */
export type TrackerConnection = 'ONLINE' | 'OFFLINE' | 'NO_SIGNAL' | 'NO_TRACKER';

/** One validated GPS fix. Speed, heading and ignition are null when the tracker does not report them. */
export interface GpsFix {
  lat: number;
  lng: number;
  /** When the tracker took the fix (device GPS time). */
  fixAt: string;
  speedKmh: number | null;
  /** 0–359°, clockwise from north. */
  heading: number | null;
  ignition: boolean | null;
}

export interface TrackedVehicle {
  unitId: string;
  vehicleId: string;
  name: string;
  brand: string;
  category: string;
  imageUrl: string | null;
  registrationNumber: string | null;
  homeCity: CityCode | null;
  state: FleetUnitState;
  /** The trip happening now (reference only; no customer details on the map). */
  booking: { bookingId: string; reference: string; until: string } | null;
  tracker: { trackerId: string; provider: Exclude<GpsSource, 'NONE'>; deviceId: string; label: string | null } | null;
  /** Last valid fix (also shown when offline, as the last known location). */
  position: GpsFix | null;
  /** When the backend received that fix. */
  receivedAt: string | null;
  connection: TrackerConnection;
}

export interface FleetTrackingResponse {
  source: GpsSource;
  /** True when positions are test data: every screen must say so. */
  simulated: boolean;
  /** Last successful poll of the provider. */
  lastSyncAt: string | null;
  /** Why the last poll failed (provider unreachable, not configured...). Null when fine. */
  syncError: string | null;
  offlineAfterMinutes: number;
  pollSeconds: number;
  vehicles: TrackedVehicle[];
  generatedAt: string;
}

export interface TrackingStop {
  lat: number;
  lng: number;
  from: string;
  to: string;
  minutes: number;
}

/** A trip derived from recorded fixes only: moving from one stop to the next. Never estimated or filled in. */
export interface TrackingTrip {
  startAt: string;
  endAt: string;
  start: { lat: number; lng: number };
  end: { lat: number; lng: number };
  distanceKm: number;
  minutes: number;
  maxSpeedKmh: number | null;
  avgSpeedKmh: number | null;
  points: number;
}

export interface TrackingHistoryResponse {
  unitId: string;
  from: string;
  to: string;
  source: GpsSource;
  simulated: boolean;
  /** Recorded fixes in the range, oldest first (thinned to at most 2,000 for drawing). */
  points: GpsFix[];
  /** Total valid fixes in the range before thinning. */
  totalPoints: number;
  trips: TrackingTrip[];
  stops: TrackingStop[];
  distanceKm: number;
  /** Gaps of more than 10 minutes without data inside the range (trips are split there, not joined up). */
  dataGaps: number;
  /** Set when there is too little data to show trips (e.g. fewer than 2 fixes). */
  note: string | null;
}

export interface GpsTrackerSummary {
  trackerId: string;
  provider: Exclude<GpsSource, 'NONE'>;
  deviceId: string;
  label: string | null;
  unitId: string | null;
  registrationNumber: string | null;
  vehicleName: string | null;
  lastFixAt: string | null;
}
