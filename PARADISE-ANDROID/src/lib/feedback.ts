import { play, type Cue } from './haptics';

/**
 * InteractionFeedback: which interactions deserve a physical response, and which one.
 *
 * Screens call `interact('citySelect')` and the like; this table is the only place that decides how each one feels,
 * so the whole app stays consistent and the feel can be tuned in one file. Interactions not listed here get no
 * vibration (screen renders, API calls, background updates never vibrate). The matching visual responses live in
 * the components (press scale, highlight, checkmark, shake), using the springs in lib/motion.ts.
 */
const TABLE = {
  // Navigation and browsing
  tabSwitch: 'tick',
  cardOpen: 'tick',
  pullToRefresh: 'transition',
  // Choosing
  carSelect: 'select',
  citySelect: 'select',
  dateSet: 'select',
  filterChange: 'select',
  optionSelect: 'select',
  primaryPress: 'press',
  toggleOn: 'toggleOn',
  toggleOff: 'toggleOff',
  wishlistAdd: 'toggleOn',
  wishlistRemove: 'toggleOff',
  // Forms
  formInvalid: 'warning',
  saved: 'success',
  documentUploaded: 'success',
  actionFailed: 'error',
  // Bookings and payments
  bookingSubmitted: 'booking',
  bookingApproved: 'booking',
  bookingRejected: 'warning',
  paymentSuccess: 'paymentSuccess',
  paymentFailed: 'paymentFailure',
  notificationArrived: 'tick',
  // Staff and admin
  adminApprove: 'booking',
  adminReject: 'warning',
  pickupConfirmed: 'success',
  returnConfirmed: 'success',
  odometerUnusual: 'warning',
  serviceSaved: 'success',
  expenseSaved: 'success',
  adminDanger: 'warning', // cancelling a booking, voiding a record
  // Assistant: one pulse when listening starts, one response at the end; nothing while it listens or thinks.
  assistantListen: 'transition',
  assistantDone: 'success',
  assistantFailed: 'error',
} as const satisfies Record<string, Cue>;

export type Interaction = keyof typeof TABLE;

/** Gives the physical response for an interaction (if haptics are on). */
export function interact(kind: Interaction): void {
  play(TABLE[kind]);
}
