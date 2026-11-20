import type { BookingStatus } from '@shared/api-types';
import type { PillTone } from '@/components/Surface';

export const STATUS: Record<BookingStatus, { label: string; tone: PillTone; next: string }> = {
  IN_REVIEW: { label: 'In review', tone: 'info', next: 'Our team is checking your documents.' },
  APPROVED: { label: 'Pay to confirm', tone: 'accent', next: 'Approved. Complete payment to confirm.' },
  CONFIRMED: { label: 'Confirmed', tone: 'success', next: 'Confirmed. Bring your original licence at pickup.' },
  ON_RENT: { label: 'On trip', tone: 'success', next: 'Enjoy the drive.' },
  COMPLETED: { label: 'Completed', tone: 'neutral', next: 'Trip complete.' },
  REJECTED: { label: 'Not approved', tone: 'danger', next: 'This request was not approved.' },
  CANCELLED: { label: 'Cancelled', tone: 'neutral', next: 'This booking was cancelled.' },
  EXPIRED: { label: 'Expired', tone: 'neutral', next: 'This request expired and the car was released.' },
};

export const DOC_LABEL = {
  DL_FRONT: 'Driving licence · front',
  DL_BACK: 'Driving licence · back',
  AADHAAR_FRONT: 'Aadhaar · front',
  AADHAAR_BACK: 'Aadhaar · back',
} as const;
