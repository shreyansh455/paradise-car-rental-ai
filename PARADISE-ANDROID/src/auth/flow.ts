import { router } from 'expo-router';
import { create } from 'zustand';

/**
 * Short-lived state shared across the sign-in screens. Kept in memory only, so passwords
 * never travel through route parameters or storage.
 */
interface AuthFlow {
  returnTo: string | null;
  register: { name: string; email: string; phone: string; password: string } | null;
  setReturnTo: (p: string | null) => void;
  setRegister: (r: AuthFlow['register']) => void;
  reset: () => void;
}

export const useAuthFlow = create<AuthFlow>((set) => ({
  returnTo: null,
  register: null,
  setReturnTo: (returnTo) => set({ returnTo }),
  setRegister: (register) => set({ register }),
  reset: () => set({ returnTo: null, register: null }),
}));

/** Opens sign-in and comes back to `returnTo` afterwards. */
export function requireSignIn(returnTo?: string) {
  useAuthFlow.getState().setReturnTo(returnTo ?? null);
  router.push('/sign-in');
}

/** Called after any successful sign-in. */
export function finishSignIn(isNewUser: boolean) {
  const { returnTo } = useAuthFlow.getState();
  if (isNewUser) {
    router.replace('/complete-profile');
    return;
  }
  useAuthFlow.getState().reset();
  if (router.canDismiss()) router.dismissAll();
  if (returnTo) router.push(returnTo as never);
}
