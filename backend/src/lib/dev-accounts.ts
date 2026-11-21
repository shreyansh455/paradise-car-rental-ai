/**
 * Development-only test accounts for the temporary sign-in (config.devSignIn).
 * Created by `npm run seed` only when the API is not in production and SMS codes are printed
 * instead of sent. Their codes come back in the API response, so anyone who can reach a
 * development API can sign in as them: never expose a development API to the internet.
 */
export const DEV_TEST_ACCOUNTS = [{ name: 'Test Customer', phone: '9000000001', role: 'CUSTOMER' }] as const;
// Staff and admins never use codes: they sign in with a staff ID and password (POST /v1/auth/staff/login).
