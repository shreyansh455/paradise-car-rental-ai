import { router } from 'expo-router';
import { create } from 'zustand';

/**
 * Short-lived state shared across the sign-in screens. Kept in memory only, so passwords
 * never travel through route parameters or storage.
 */
/**
 * The code being verified. Kept here, never in route parameters: a `paradise://verify?challengeId=…&devCode=…` link
 * from someone else must not be able to pre-fill their own sign-in challenge (that would sign the victim into the
 * sender's account).
 */
export interface PendingCode {
  mode: 'login' | 'register';
  challengeId: string;
  destination: string;
  raw: string;
  resendAt: string;
  devCode?: string;
}

interface AuthFlow {
  returnTo: string | null;
  register: { name: string; email: string; phone: string; password: string } | null;
  code: PendingCode | null;
  setReturnTo: (p: string | null) => void;
  setRegister: (r: AuthFlow['register']) => void;
  setCode: (c: PendingCode | null) => void;
  reset: () => void;
}

export const useAuthFlow = create<AuthFlow>((set) => ({
  returnTo: null,
  register: null,
  code: null,
  setReturnTo: (returnTo) => set({ returnTo }),
  setRegister: (register) => set({ register }),
  setCode: (code) => set({ code }),
  reset: () => set({ returnTo: null, register: null, code: null }),
}));

/** Opens sign-in and comes back to `returnTo` afterwards. */
export function requireSignIn(returnTo?: string) {
  useAuthFlow.getState().setReturnTo(returnTo ?? null);
  router.push('/sign-in');
}

/**
 * Leaves the sign-in screens for good and lands on Home (or on the page the customer was heading to, e.g. a car
 * they were booking). The sign-in screens are their own modal stack: `dismissAll()` only went back to that stack's
 * first screen, the sign-in page, so a successful sign-in looked "stuck" on the login page.
 */
export function leaveSignIn() {
  const { returnTo } = useAuthFlow.getState();
  useAuthFlow.getState().reset();
  router.dismissTo('/(tabs)');
  if (returnTo) router.push(returnTo as never);
  else router.navigate('/(tabs)');
}

/** Called after any successful sign-in. */
export function finishSignIn(isNewUser: boolean) {
  if (isNewUser) {
    router.replace('/complete-profile');
    return;
  }
  leaveSignIn();
}
