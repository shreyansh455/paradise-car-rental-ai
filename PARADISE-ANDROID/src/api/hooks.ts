import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './client';
import { useSession } from '@/auth/session';
import type {
  AppNotification,
  AssistantMessage,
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
  SupportTicket,
  User,
  UserDocument,
  Vehicle,
  VehicleSummary,
  VerifyPaymentBody,
} from '@shared/api-types';

const qs = (params: Record<string, string | number | boolean | undefined | null>) => {
  const parts = Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`);
  return parts.length ? `?${parts.join('&')}` : '';
};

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
    refetchInterval: 60_000,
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

export const fetchInvoiceHtml = (id: string) => api.get<string>(`/v1/bookings/${id}/invoice`, { text: true });

// ---------------------------------------------------------------- assistant

export const useAssistant = () => useMutation({ mutationFn: (messages: AssistantMessage[]) => api.post<AssistantReply>('/v1/assistant/chat', { messages }, { timeoutMs: 45_000 }) });

// ---------------------------------------------------------------- staff

export function useStaffBookings(status: string | undefined, q?: string) {
  return useInfiniteQuery({
    queryKey: ['staff-bookings', status, q],
    initialPageParam: '' as string,
    refetchInterval: 30_000,
    queryFn: ({ pageParam }) => api.get<Paginated<StaffBooking>>(`/v1/staff/bookings${qs({ status, q, limit: 20, cursor: pageParam || undefined })}`),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
}

export const useStaffBooking = (id: string) => useQuery({ queryKey: ['staff-booking', id], queryFn: () => api.get<StaffBooking>(`/v1/staff/bookings/${id}`) });

export function useStaffAction(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ action, body }: { action: 'approve' | 'reject' | 'start' | 'complete' | 'cancel'; body?: unknown }) => api.post<StaffBooking>(`/v1/staff/bookings/${id}/${action}`, body ?? {}),
    onSuccess: (b) => {
      qc.setQueryData(['staff-booking', id], b);
      void qc.invalidateQueries({ queryKey: ['staff-bookings'] });
    },
  });
}

export function useCreateManualBooking() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: ManualBookingBody) => api.post<StaffBooking>('/v1/staff/bookings', body),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['staff-bookings'] }),
  });
}
