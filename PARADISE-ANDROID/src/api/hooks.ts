import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './client';
import { useRealtimeState } from './realtime';
import { useSession } from '@/auth/session';
import type {
  AdminAssistantResponse,
  AdminBadges,
  AnalyticsGranularity,
  AnalyticsReport,
  BookingPhoto,
  ExpenseCategory,
  FleetUnit,
  FleetUnitDetail,
  RevenueReport,
  ServiceOverview,
  ServiceType,
  AppNotification,
  AssistantMessage,
  AssistantConversationDetail,
  AssistantConversationSummary,
  AssistantReply,
  Booking,
  BookingScope,
  CreateBookingBody,
  DayAvailability,
  DocumentRequirements,
  DocumentType,
  HomeFeed,
  ManualBookingBody,
  Paginated,
  Payment,
  PaymentOrder,
  PublicConfig,
  Quote,
  QuoteRequest,
  StaffBooking,
  StaffBookingDocument,
  SupportTicket,
  User,
  UserDocument,
  Vehicle,
  VehicleSummary,
  VerifyPaymentBody,
  FleetTrackingResponse,
  TrackingHistoryResponse,
  StaffRefundRequest,
  AssistantPreferences,
  DevChangeRequest,
  LearningCenterDashboard,
  LearningEnabledCategories,
  EvalRunReport,
  SttVocabularyResponse,
  Coupon,
  CouponAnalyticsReport,
  CouponWriteBody,
  DiscoverCouponsResponse,
  AppUpdateRelease,
} from '@shared/api-types';

const qs = (params: Record<string, string | number | boolean | undefined | null>) => {
  const parts = Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`);
  return parts.length ? `?${parts.join('&')}` : '';
};

/**
 * Stretches polling when Socket.IO is live so idle dashboards stop hammering the API every 20 s.
 * Falls back immediately to `fallbackMs` while offline or reconnecting.
 */
const smartPollInterval = (fallbackMs: number) => () =>
  useRealtimeState.getState().status === 'connected' ? Math.max(60_000, fallbackMs * 3) : fallbackMs;

const useSignedIn = () => useSession((s) => s.status === 'signedIn');

// ---------------------------------------------------------------- catalogue

export const useConfig = () => useQuery({ queryKey: ['config'], queryFn: () => api.get<PublicConfig>('/v1/config', { auth: false }), staleTime: 5 * 60_000 });

export function useHome() {
  const signedIn = useSignedIn();
  return useQuery({ queryKey: ['home', signedIn], queryFn: () => api.get<HomeFeed>('/v1/home') });
}

export interface VehicleFilters {
  q?: string;
  category?: string;
  fuel?: string;
  transmission?: string;
  seatsMin?: number;
  priceMax?: number;
  sort?: string;
  city?: string;
  pickupAt?: string;
  dropAt?: string;
  onlyAvailable?: boolean;
}

export function useVehicles(f: VehicleFilters) {
  return useInfiniteQuery({
    queryKey: ['vehicles', f],
    initialPageParam: '' as string,
    queryFn: ({ pageParam }) =>
      api.get<Paginated<VehicleSummary>>(
        `/v1/vehicles${qs({ ...f, onlyAvailable: f.onlyAvailable ? 'true' : undefined, limit: 12, cursor: pageParam || undefined })}`,
      ),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
}

export const useVehicle = (id: string) => useQuery({ queryKey: ['vehicle', id], queryFn: () => api.get<Vehicle>(`/v1/vehicles/${id}`), enabled: Boolean(id) });

export const useAvailability = (id: string, from: string, days = 62) =>
  useQuery({ queryKey: ['availability', id, from, days], queryFn: () => api.get<DayAvailability[]>(`/v1/vehicles/${id}/availability${qs({ from, days })}`), staleTime: 30_000 });

export const useQuote = () => useMutation({ mutationFn: (body: QuoteRequest) => api.post<Quote>('/v1/quotes', body) });

export function useDiscoverCoupons(body: Omit<QuoteRequest, 'couponCode'> | null) {
  const userId = useSession((s) => s.user?.id ?? 'guest');
  return useQuery({
    queryKey: ['discover-coupons', userId, body?.vehicleId, body?.pickupCity, body?.pickupAt, body?.dropAt],
    enabled: Boolean(body?.vehicleId && body?.pickupCity && body?.pickupAt && body?.dropAt),
    queryFn: () => api.post<DiscoverCouponsResponse>('/v1/coupons/discover', body!),
    staleTime: 15_000,
  });
}

// ---------------------------------------------------------------- account

export function useMe() {
  const signedIn = useSignedIn();
  const setUser = useSession((s) => s.setUser);
  return useQuery({
    queryKey: ['me'],
    enabled: signedIn,
    queryFn: async () => {
      const u = await api.get<User>('/v1/me');
      setUser(u);
      return u;
    },
  });
}

export function useUpdateMe() {
  const qc = useQueryClient();
  const setUser = useSession((s) => s.setUser);
  return useMutation({
    mutationFn: (body: Partial<Pick<User, 'name' | 'email' | 'address' | 'cityCode' | 'emergencyContact'>>) => api.patch<User>('/v1/me', body),
    onSuccess: (u) => {
      setUser(u);
      qc.setQueryData(['me'], u);
    },
  });
}

export function useDocuments() {
  const signedIn = useSignedIn();
  return useQuery({ queryKey: ['documents'], enabled: signedIn, queryFn: () => api.get<{ documents: UserDocument[]; requirements: DocumentRequirements }>('/v1/me/documents') });
}

export function useUploadDocument() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ type, uri }: { type: DocumentType; uri: string }) => {
      const form = new FormData();
      form.append('type', type);
      // React Native's FormData accepts file descriptors with uri/name/type.
      form.append('file', { uri, name: `${type.toLowerCase()}.jpg`, type: 'image/jpeg' } as unknown as Blob);
      return api.upload<UserDocument>('/v1/me/documents', form);
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['documents'] }),
  });
}

export function useWishlist() {
  const signedIn = useSignedIn();
  return useQuery({ queryKey: ['wishlist'], enabled: signedIn, queryFn: () => api.get<VehicleSummary[]>('/v1/me/wishlist') });
}

export function useToggleWishlist() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ vehicle, saved }: { vehicle: VehicleSummary; saved: boolean }) =>
      saved ? api.del<void>(`/v1/me/wishlist/${vehicle.id}`) : api.put<void>(`/v1/me/wishlist/${vehicle.id}`),
    onMutate: async ({ vehicle, saved }) => {
      await qc.cancelQueries({ queryKey: ['wishlist'] });
      const prev = qc.getQueryData<VehicleSummary[]>(['wishlist']);
      qc.setQueryData<VehicleSummary[]>(['wishlist'], (list = []) => (saved ? list.filter((v) => v.id !== vehicle.id) : [vehicle, ...list]));
      return { prev };
    },
    onError: (_e, _v, ctx) => ctx?.prev && qc.setQueryData(['wishlist'], ctx.prev),
    onSettled: () => qc.invalidateQueries({ queryKey: ['wishlist'] }),
  });
}

export function useNotifications() {
  const signedIn = useSignedIn();
  return useQuery({
    queryKey: ['notifications'],
    enabled: signedIn,
    // Every 20 s while the app is open (paused in the background), so the in-app banner is prompt.
    refetchInterval: 20_000,
    queryFn: () => api.get<Paginated<AppNotification> & { unreadCount: number }>('/v1/me/notifications?limit=50'),
  });
}

export function useMarkNotificationsRead() {
  const qc = useQueryClient();
  return useMutation({ mutationFn: (ids?: string[]) => api.post<void>('/v1/me/notifications/read', { ids }), onSuccess: () => qc.invalidateQueries({ queryKey: ['notifications'] }) });
}

export function usePayments() {
  const signedIn = useSignedIn();
  return useQuery({ queryKey: ['payments'], enabled: signedIn, queryFn: () => api.get<Paginated<Payment>>('/v1/me/payments') });
}

export function useTickets() {
  const signedIn = useSignedIn();
  return useQuery({ queryKey: ['tickets'], enabled: signedIn, queryFn: () => api.get<SupportTicket[]>('/v1/support/tickets') });
}

export function useCreateTicket() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { subject: string; message: string; bookingReference?: string }) => api.post<SupportTicket>('/v1/support/tickets', body),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['tickets'] }),
  });
}

// ---------------------------------------------------------------- bookings

export function useBookings(scope: BookingScope) {
  const signedIn = useSignedIn();
  return useInfiniteQuery({
    queryKey: ['bookings', scope],
    enabled: signedIn,
    initialPageParam: '' as string,
    queryFn: ({ pageParam }) => api.get<Paginated<Booking>>(`/v1/bookings${qs({ scope, limit: 15, cursor: pageParam || undefined })}`),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
}

export function useBooking(id: string) {
  const signedIn = useSignedIn();
  return useQuery({
    queryKey: ['booking', id],
    enabled: signedIn && Boolean(id),
    queryFn: () => api.get<Booking>(`/v1/bookings/${id}`),
    // While waiting on staff or payment, check for updates regularly.
    refetchInterval: (q) => (q.state.data && ['IN_REVIEW', 'APPROVED'].includes(q.state.data.status) ? 20_000 : false),
  });
}

function useBookingWriter() {
  const qc = useQueryClient();
  return (b: Booking) => {
    qc.setQueryData(['booking', b.id], b);
    void qc.invalidateQueries({ queryKey: ['bookings'] });
    void qc.invalidateQueries({ queryKey: ['availability', b.vehicle.id] });
  };
}

export function useCreateBooking() {
  const write = useBookingWriter();
  return useMutation({ mutationFn: (body: CreateBookingBody) => api.post<Booking>('/v1/bookings', body), onSuccess: write });
}

export function useCancelBooking(id: string) {
  const write = useBookingWriter();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (reason: string) => api.post<Booking>(`/v1/bookings/${id}/cancel`, { reason }),
    onSuccess: (b) => {
      write(b);
      void qc.invalidateQueries({ queryKey: ['payments'] });
    },
  });
}

export const usePaymentOrder = (id: string) => useMutation({ mutationFn: () => api.post<PaymentOrder>(`/v1/bookings/${id}/payment-order`) });

export function useVerifyPayment(id: string) {
  const write = useBookingWriter();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: VerifyPaymentBody) => api.post<Booking>(`/v1/bookings/${id}/payment-verify`, body),
    onSuccess: (b) => {
      write(b);
      void qc.invalidateQueries({ queryKey: ['payments'] });
    },
  });
}

/** TEMPORARY test checkout (development only, no money moves; D-027). */
export function useDemoPayment(id: string) {
  const write = useBookingWriter();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { method: 'upi' | 'card' | 'netbanking'; outcome: 'SUCCESS' | 'FAILURE' }) => api.post<Booking>(`/v1/bookings/${id}/demo-payment`, body),
    onSuccess: (b) => {
      write(b);
      void qc.invalidateQueries({ queryKey: ['payments'] });
    },
  });
}

export const fetchInvoiceHtml = (id: string) => api.get<string>(`/v1/bookings/${id}/invoice`, { text: true });

// ---------------------------------------------------------------- assistant

export const useAssistant = () => useMutation({ mutationFn: (messages: AssistantMessage[]) => api.post<AssistantReply>('/v1/assistant/chat', { messages }, { timeoutMs: 45_000 }) });

// ---------------------------------------------------------------- staff

/** Server-side aggregate pending counts for Admin Bookings & Refunds badges (strictly RBAC-gated). */
export const useAdminBadges = (enabled = true) =>
  useQuery({
    queryKey: ['admin-badges'],
    enabled,
    refetchInterval: smartPollInterval(20_000),
    refetchIntervalInBackground: false,
    queryFn: () => api.get<AdminBadges>('/v1/staff/badges'),
  });

export function useStaffBookings(status: string | undefined, q?: string, city?: string) {
  return useInfiniteQuery({
    queryKey: ['staff-bookings', status, q, city],
    initialPageParam: '' as string,
    // Fast fallback polling when offline/reconnecting; Socket.IO triggers immediate invalidation when live.
    refetchInterval: smartPollInterval(20_000),
    refetchIntervalInBackground: false,
    queryFn: ({ pageParam }) => api.get<Paginated<StaffBooking>>(`/v1/staff/bookings${qs({ status, q, city, limit: 20, cursor: pageParam || undefined })}`),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
}

export type RefundListStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'COMPLETED' | 'DECIDED' | 'ALL';

/** Refunds waiting for an admin's approval, or decided/completed history (D-037). */
export const useRefundRequests = (status: RefundListStatus, enabled = true, city?: string) =>
  useQuery({
    queryKey: ['refund-requests', status, city],
    enabled,
    refetchInterval: smartPollInterval(20_000),
    refetchIntervalInBackground: false,
    queryFn: () => api.get<{ items: StaffRefundRequest[] }>(`/v1/staff/refund-requests${qs({ status, city })}`),
  });

/** Marks an offline/counter refund as actually paid back to the customer. */
export function useMarkRefundProcessed() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (refundId: string) => api.post<void>(`/v1/staff/refunds/${refundId}/mark-processed`, {}),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['admin-badges'] });
      void qc.invalidateQueries({ queryKey: ['refund-requests'] });
      void qc.invalidateQueries({ queryKey: ['staff-booking'] });
      void qc.invalidateQueries({ queryKey: ['analytics'] });
    },
  });
}

/** Admins only: approve a refund with an amount, or reject it with a note for the customer. */
export function useRefundDecision() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (d: { id: string; approve: boolean; amountPaise?: number; note?: string }) =>
      api.post<void>(`/v1/staff/refund-requests/${d.id}/${d.approve ? 'approve' : 'reject'}`, d.approve ? { amountPaise: d.amountPaise, note: d.note || undefined } : { note: d.note }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['admin-badges'] });
      void qc.invalidateQueries({ queryKey: ['refund-requests'] });
      void qc.invalidateQueries({ queryKey: ['staff-booking'] });
      void qc.invalidateQueries({ queryKey: ['analytics'] });
    },
  });
}

export function useReviewDocument(bookingId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ docId, action, reason }: { docId: string; action: 'APPROVE' | 'REJECT' | 'REUPLOAD'; reason?: string }) =>
      api.post<StaffBookingDocument>(`/v1/staff/documents/${docId}/review`, { action, reason }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['staff-booking', bookingId] });
      void qc.invalidateQueries({ queryKey: ['staff-bookings'] });
    },
  });
}

export const useStaffBooking = (id: string) => useQuery({ queryKey: ['staff-booking', id], queryFn: () => api.get<StaffBooking>(`/v1/staff/bookings/${id}`) });

export function useStaffAction(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ action, body }: { action: 'approve' | 'reject' | 'start' | 'complete' | 'cancel'; body?: unknown }) => api.post<StaffBooking>(`/v1/staff/bookings/${id}/${action}`, body ?? {}),
    onSuccess: (b) => {
      qc.setQueryData(['staff-booking', id], b);
      void qc.invalidateQueries({ queryKey: ['admin-badges'] });
      void qc.invalidateQueries({ queryKey: ['staff-bookings'] });
      void qc.invalidateQueries({ queryKey: ['fleet'] });
      void qc.invalidateQueries({ queryKey: ['unit', b.unitId] });
      void qc.invalidateQueries({ queryKey: ['revenue'] });
      void qc.invalidateQueries({ queryKey: ['analytics'] });
    },
  });
}

// ---------------------------------------------------------------- admin: fleet & revenue

export const useFleet = () =>
  useQuery({
    queryKey: ['fleet'],
    queryFn: () => api.get<FleetUnit[]>('/v1/staff/fleet'),
    refetchInterval: smartPollInterval(60_000),
    refetchIntervalInBackground: false,
  });

export const useUnit = (id: string | undefined) => useQuery({ queryKey: ['unit', id], enabled: Boolean(id), queryFn: () => api.get<FleetUnitDetail>(`/v1/staff/units/${id}`) });

export const useRevenue = (months = 12) => useQuery({ queryKey: ['revenue', months], queryFn: () => api.get<RevenueReport>(`/v1/staff/reports/revenue?months=${months}`) });

export interface UnitPatch {
  registrationNumber?: string | null;
  color?: string | null;
  notes?: string | null;
  homeCity?: string | null;
  serviceIntervalKm?: number;
  nextServiceDueKm?: number | null;
  nextServiceDueOn?: string | null;
  odometerKm?: number;
  odometerReason?: string;
  status?: 'ACTIVE' | 'RETIRED';
}

/** After any change to a car: refresh it, the fleet list and the money views. */
function useAfterUnitChange(id: string) {
  const qc = useQueryClient();
  return (u?: FleetUnitDetail) => {
    if (u) qc.setQueryData(['unit', id], u);
    else void qc.invalidateQueries({ queryKey: ['unit', id] });
    void qc.invalidateQueries({ queryKey: ['fleet'] });
    void qc.invalidateQueries({ queryKey: ['analytics'] });
    void qc.invalidateQueries({ queryKey: ['services'] });
    void qc.invalidateQueries({ queryKey: ['revenue'] });
  };
}

export function useUpdateUnit(id: string) {
  const done = useAfterUnitChange(id);
  return useMutation({ mutationFn: (body: UnitPatch) => api.patch<FleetUnitDetail>(`/v1/staff/units/${id}`, body), onSuccess: (u) => done(u) });
}

export function useUpdateUnitFields(id: string) {
  const done = useAfterUnitChange(id);
  return useMutation({
    mutationFn: (body: { updates: Record<string, unknown>; reason?: string; expectedVersion?: number; expectedVehicleVersion?: number; isCorrection?: boolean }) =>
      api.patch<{ operationId: string; verified: boolean; warnings: string[]; unit: FleetUnitDetail }>(`/v1/staff/units/${id}/fields`, { ...body, source: 'ANDROID_ADMIN' }),
    onSuccess: (res) => done(res.unit),
  });
}

export function useUndoVehicleChange(unitId: string) {
  const done = useAfterUnitChange(unitId);
  return useMutation({
    mutationFn: ({ changeId, reason }: { changeId: string; reason: string }) =>
      api.post<{ unit: FleetUnitDetail }>(`/v1/staff/vehicle-changes/${changeId}/undo`, { reason }),
    onSuccess: (res) => done(res.unit),
  });
}

export interface ServiceBody {
  serviceType: ServiceType;
  odometerKm: number;
  servicedOn: string;
  costPaise: number;
  additionalCostPaise?: number;
  partsReplaced?: string;
  serviceCentre?: string;
  nextDueKm?: number;
  nextDueOn?: string;
  note?: string;
}

/** A local photo or PDF picked on the phone, sent as a multipart file part. */
export interface PickedFile {
  uri: string;
  name: string;
  type: string;
}

const filePart = (f: PickedFile) => ({ uri: f.uri, name: f.name, type: f.type }) as unknown as Blob;

export function useRecordService(id: string) {
  const done = useAfterUnitChange(id);
  return useMutation({
    mutationFn: async ({ body, receipt }: { body: ServiceBody; receipt?: PickedFile }) => {
      const r = await api.post<{ serviceId: string; unit: FleetUnitDetail }>(`/v1/staff/units/${id}/services`, body);
      if (receipt) {
        const form = new FormData();
        form.append('file', filePart(receipt));
        await api.post(`/v1/staff/services/${r.serviceId}/receipt`, undefined, { form, timeoutMs: 60_000 });
        return null;
      }
      return r.unit;
    },
    onSuccess: (u) => done(u ?? undefined),
  });
}

export interface ExpenseBody {
  category: ExpenseCategory;
  amountPaise: number;
  spentOn: string;
  description?: string;
  vendor?: string;
}

export function useAddExpense(id: string) {
  const done = useAfterUnitChange(id);
  return useMutation({
    mutationFn: async ({ body, receipt }: { body: ExpenseBody; receipt?: PickedFile }) => {
      const r = await api.post<{ expenseId: string; unit: FleetUnitDetail }>(`/v1/staff/units/${id}/expenses`, body);
      if (receipt) {
        const form = new FormData();
        form.append('file', filePart(receipt));
        await api.post(`/v1/staff/expenses/${r.expenseId}/receipt`, undefined, { form, timeoutMs: 60_000 });
        return null;
      }
      return r.unit;
    },
    onSuccess: (u) => done(u ?? undefined),
  });
}

/** Admin only: void a wrong service or expense entry (kept for the record, no longer counted). */
export function useVoidEntry(unitId: string) {
  const done = useAfterUnitChange(unitId);
  return useMutation({
    mutationFn: ({ kind, entryId, reason }: { kind: 'services' | 'expenses'; entryId: string; reason: string }) => api.post<FleetUnitDetail>(`/v1/staff/${kind}/${entryId}/void`, { reason }),
    onSuccess: (u) => done(u),
  });
}

/** Under maintenance: blocks the car (no bookings can be made for that period). */
export function useMaintenance(unitId: string) {
  const done = useAfterUnitChange(unitId);
  return {
    block: useMutation({ mutationFn: (body: { from: string; to: string; note: string }) => api.post(`/v1/staff/units/${unitId}/blocks`, body), onSuccess: () => done() }),
    release: useMutation({ mutationFn: (allocationId: string) => api.del(`/v1/staff/blocks/${allocationId}`), onSuccess: () => done() }),
  };
}

export const useServiceOverview = () =>
  useQuery({
    queryKey: ['services'],
    queryFn: () => api.get<ServiceOverview>('/v1/staff/services'),
    refetchInterval: smartPollInterval(120_000),
    refetchIntervalInBackground: false,
  });

export interface AnalyticsParams {
  from: string;
  to: string;
  granularity?: AnalyticsGranularity;
  unitId?: string;
  city?: string;
}

export const useAnalytics = (p: AnalyticsParams, enabled = true) =>
  useQuery({ queryKey: ['analytics', p], enabled, queryFn: () => api.get<AnalyticsReport>(`/v1/staff/analytics${qs({ ...p })}`), placeholderData: (prev) => prev });

export function useUploadBookingPhoto(bookingId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ stage, file }: { stage: 'PICKUP' | 'RETURN'; file: PickedFile }) => {
      const form = new FormData();
      form.append('stage', stage);
      form.append('file', filePart(file));
      return api.post<BookingPhoto>(`/v1/staff/bookings/${bookingId}/photos`, undefined, { form, timeoutMs: 60_000 });
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['staff-booking', bookingId] }),
  });
}

/** Counter staff add the customer's licence / Aadhaar photo to a booking (walk-in: recorded as seen in person). */
export function useUploadBookingDocument() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ bookingId, type, file }: { bookingId: string; type: DocumentType; file: PickedFile }) => {
      const form = new FormData();
      form.append('type', type);
      form.append('file', filePart(file));
      return api.post<StaffBookingDocument>(`/v1/staff/bookings/${bookingId}/documents`, undefined, { form, timeoutMs: 60_000 });
    },
    onSuccess: (_d, v) => qc.invalidateQueries({ queryKey: ['staff-booking', v.bookingId] }),
  });
}

/** Live price for a car and trip (null while incomplete). Used for the walk-in total. */
export function useTripQuote(body: QuoteRequest | null) {
  return useQuery({
    queryKey: ['trip-quote', body],
    queryFn: () => api.post<Quote>('/v1/quotes', body),
    enabled: Boolean(body),
    staleTime: 60_000,
    retry: false,
    placeholderData: (prev) => prev,
  });
}

export function useOdometerCorrection(bookingId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { reading: 'PICKUP' | 'RETURN'; km: number; reason: string }) => api.post<StaffBooking>(`/v1/staff/bookings/${bookingId}/odometer-correction`, { ...body, confirm: true }),
    onSuccess: (b) => {
      qc.setQueryData(['staff-booking', bookingId], b);
      void qc.invalidateQueries({ queryKey: ['unit', b.unitId] });
      void qc.invalidateQueries({ queryKey: ['fleet'] });
      void qc.invalidateQueries({ queryKey: ['analytics'] });
    },
  });
}

export function useAdminAssistant() {
  const qc = useQueryClient();
  return useMutation({
    // Claude may look several things up before answering (D-039): allow up to 90 s.
    mutationFn: (body: { message: string; unitId?: string; conversationId?: string; history?: { role: 'user' | 'assistant'; text: string }[]; idempotencyKey?: string; channel?: 'web' | 'android' | 'voice' | 'api' }) => api.post<AdminAssistantResponse>('/v1/staff/assistant', body, { timeoutMs: 90_000 }),
    onSuccess: (r) => {
      if (r.intent === 'EXECUTED') invalidateFleetData(qc);
      void qc.invalidateQueries({ queryKey: ['assistant-memories'] });
      void qc.invalidateQueries({ queryKey: ['assistant-conversations'] });
      void qc.invalidateQueries({ queryKey: ['learning-center'] });
      if (r.changeRequest) void qc.invalidateQueries({ queryKey: ['assistant-change-requests'] });
    },
  });
}

export const fetchAssistantConversationList = (q = '', limit = 30) =>
  api.get<{ items: AssistantConversationSummary[] }>(`/v1/staff/assistant/conversations${qs({ q: q.trim() || undefined, limit })}`);

export function useAssistantConversations(q = '', enabled = true) {
  return useQuery({
    queryKey: ['assistant-conversations', q.trim()],
    enabled,
    queryFn: () => fetchAssistantConversationList(q, 30),
  });
}

export const fetchAssistantConversation = (id: string) =>
  api.get<AssistantConversationDetail>(`/v1/staff/assistant/conversations/${id}`);

export function useDeleteAssistantConversation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.del(`/v1/staff/assistant/conversations/${id}`),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['assistant-conversations'] }),
  });
}

export function useLearningCenter() {
  return useQuery({
    queryKey: ['learning-center'],
    queryFn: () => api.get<LearningCenterDashboard>('/v1/staff/assistant/learning/center'),
  });
}

export function useSttVocabulary() {
  return useQuery({
    queryKey: ['stt-vocabulary'],
    queryFn: () => api.get<SttVocabularyResponse>('/v1/staff/assistant/stt-vocabulary'),
    staleTime: 10 * 60_000,
  });
}

export function useCoupons(status?: string) {
  return useQuery({
    queryKey: ['coupons', status ?? 'ALL'],
    queryFn: () => api.get<{ items: Coupon[] }>(`/v1/staff/coupons${status && status !== 'ALL' ? `?status=${encodeURIComponent(status)}` : ''}`),
  });
}

export function useCouponAnalytics(enabled = true) {
  return useQuery({
    queryKey: ['coupons', 'analytics'],
    enabled,
    queryFn: () => api.get<CouponAnalyticsReport>('/v1/staff/coupons/analytics'),
  });
}

export function useCouponActions() {
  const qc = useQueryClient();
  const inv = () => qc.invalidateQueries({ queryKey: ['coupons'] });
  return {
    create: useMutation({ mutationFn: (body: CouponWriteBody) => api.post<Coupon>('/v1/staff/coupons', body), onSuccess: inv }),
    setStatus: useMutation({ mutationFn: ({ id, status }: { id: string; status: 'ACTIVE' | 'PAUSED' | 'INACTIVE' }) => api.post<Coupon>(`/v1/staff/coupons/${id}/status`, { status }), onSuccess: inv }),
    archive: useMutation({ mutationFn: (id: string) => api.del(`/v1/staff/coupons/${id}`), onSuccess: inv }),
  };
}

export function useLearningActions() {
  const qc = useQueryClient();
  const inv = () => qc.invalidateQueries({ queryKey: ['learning-center'] });
  return {
    evaluate: useMutation({ mutationFn: () => api.post<EvalRunReport>('/v1/staff/assistant/learning/evaluate', {}), onSuccess: inv }),
    discover: useMutation({ mutationFn: () => api.post<{ patternsDetected: number; suggestionsCreated: number }>('/v1/staff/assistant/learning/discover', {}), onSuccess: inv }),
    toggleCategory: useMutation({ mutationFn: (patch: Partial<LearningEnabledCategories>) => api.patch<LearningEnabledCategories>('/v1/staff/assistant/learning/categories', patch), onSuccess: inv }),
    deletePreference: useMutation({ mutationFn: (id: string) => api.del(`/v1/staff/assistant/learning/preferences/${id}`), onSuccess: inv }),
    resetLearning: useMutation({ mutationFn: () => api.post('/v1/staff/assistant/learning/reset', {}), onSuccess: inv }),
    decideSuggestion: useMutation({ mutationFn: ({ id, decision }: { id: string; decision: 'approve' | 'reject' }) => api.post(`/v1/staff/assistant/learning/suggestions/${id}/decide`, { decision }), onSuccess: inv }),
    rollbackVersion: useMutation({ mutationFn: (version: string) => api.post(`/v1/staff/assistant/learning/versions/${version}/rollback`, {}), onSuccess: inv }),
  };
}

export function useAssistantPreferences() {
  return useQuery({
    queryKey: ['assistant-preferences'],
    queryFn: () => api.get<AssistantPreferences>('/v1/staff/assistant/preferences'),
  });
}

export function useUpdateAssistantLanguage() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (preferredLanguage: 'hinglish' | 'en' | 'hi') =>
      api.patch<AssistantPreferences>('/v1/staff/assistant/preferences', { preferredLanguage }),
    onSuccess: (data) => {
      qc.setQueryData(['assistant-preferences'], data);
    },
  });
}

export function useDecideChangeRequest() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, decision, note }: { id: string; decision: 'approve' | 'cancel' | 'rollback'; note?: string }) =>
      api.post<DevChangeRequest>(`/v1/staff/assistant/change-requests/${id}/decide`, { decision, note }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['assistant-change-requests'] });
    },
  });
}

/** After the assistant changed cars, services or expenses: refresh every screen that shows them. */
function invalidateFleetData(qc: ReturnType<typeof useQueryClient>) {
  for (const key of ['fleet', 'unit', 'analytics', 'services', 'revenue', 'vehicles', 'home']) void qc.invalidateQueries({ queryKey: [key] });
}

/** Confirm or cancel a change the assistant proposed. */
export function useAssistantProposal() {
  const qc = useQueryClient();
  return {
    confirm: useMutation({
      mutationFn: ({ id, language }: { id: string; language: AdminAssistantResponse['language'] }) => api.post<AdminAssistantResponse>(`/v1/staff/assistant/proposals/${id}/confirm`, { language, approvalChannel: 'ui_tap' }),
      onSuccess: (r) => {
        if (r.intent === 'EXECUTED') invalidateFleetData(qc);
      },
    }),
    cancel: useMutation({
      mutationFn: (arg: string | { id: string; correctionText?: string }) => {
        const id = typeof arg === 'string' ? arg : arg.id;
        const correctionText = typeof arg === 'string' ? undefined : arg.correctionText;
        return api.post(`/v1/staff/assistant/proposals/${id}/cancel`, correctionText ? { correctionText } : {});
      },
    }),
  };
}

export function useCreateManualBooking() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: ManualBookingBody) => api.post<StaffBooking>('/v1/staff/bookings', body),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['staff-bookings'] }),
  });
}

// ------------------------------------------------------------------ fleet GPS tracking (GPS-01)

/**
 * Live positions of every car (staff with tracking:view). Fetched just after each GPS sync (the server syncs every
 * `pollSeconds`), 10–60 s apart, only while the screen is open and the app is in front (BUG-066).
 */
export const useFleetTracking = (enabled = true) =>
  useQuery({
    queryKey: ['tracking', 'fleet'],
    enabled,
    queryFn: () => api.get<FleetTrackingResponse>('/v1/staff/tracking/fleet'),
    refetchInterval: (q) => {
      if (!enabled) return false;
      const d = q.state.data;
      const every = Math.min(60, Math.max(10, d?.pollSeconds ?? 15)) * 1000;
      const nextSync = d?.lastSyncAt ? Date.parse(d.lastSyncAt) + every + 1500 : NaN;
      const wait = nextSync - Date.now();
      return Number.isFinite(wait) && wait > 3000 ? Math.min(every, wait) : every;
    },
    refetchIntervalInBackground: false,
  });

/** Recorded route, trips and stops of one car (tracking:history). */
export const useTrackingHistory = (unitId: string | null, range: { key?: string; from: string; to: string } | null) =>
  useQuery({
    queryKey: ['tracking', 'history', unitId, range?.key ?? '', range?.from, range?.to],
    enabled: Boolean(unitId && range),
    // "Today" refreshes by moving its end time; keep showing the route meanwhile. A different range or car starts clean.
    placeholderData: (prev, prevQuery) => (prevQuery?.queryKey[2] === unitId && prevQuery?.queryKey[3] === (range?.key ?? '') ? prev : undefined),
    queryFn: () => api.get<TrackingHistoryResponse>(`/v1/staff/tracking/units/${unitId}/history?from=${encodeURIComponent(range!.from)}&to=${encodeURIComponent(range!.to)}`),
    staleTime: 60_000,
  });

export function useTrackerLink(unitId: string) {
  const qc = useQueryClient();
  const done = () => void qc.invalidateQueries({ queryKey: ['tracking'] });
  return {
    link: useMutation({
      mutationFn: async (deviceId: string) => {
        const r = await api.put<FleetTrackingResponse>(`/v1/staff/tracking/units/${unitId}/tracker`, { deviceId });
        await api.post('/v1/staff/tracking/sync').catch(() => undefined);
        return r;
      },
      onSuccess: done,
    }),
    unlink: useMutation({ mutationFn: () => api.del<void>(`/v1/staff/tracking/units/${unitId}/tracker`), onSuccess: done }),
  };
}

// ---------------------------------------------------------------- Super Admin: OTA app updates metadata

export const useAppUpdates = (channel?: string, runtimeVersion?: string, enabled = true) =>
  useQuery({
    queryKey: ['app-updates', channel, runtimeVersion],
    enabled,
    queryFn: () => api.get<{ items: AppUpdateRelease[] }>(`/v1/staff/app-updates${qs({ channel, runtimeVersion })}`),
  });

export function useRecordAppUpdateRollback() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) =>
      api.post<AppUpdateRelease>(`/v1/staff/app-updates/${id}/rollback`, { reason }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['app-updates'] }),
  });
}
