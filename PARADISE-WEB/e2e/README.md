# Browser tests (end to end)

These drive the real website in headless Google Chrome (no extra packages; Node 22+ and Chrome required) against the real API in development mode.

```sh
# 1. API in development mode, with its output saved so the tests can read the OTP codes it prints
cd backend && npm run dev > /tmp/paradise-api.log 2>&1 &
# 2. Website
cd PARADISE-WEB && npm run dev &
# 3. Tests (screenshots go to the folder given as the second argument)
node PARADISE-WEB/e2e/signin.e2e.mjs /tmp/paradise-api.log /tmp/signin-e2e
node PARADISE-WEB/e2e/signin-phone.e2e.mjs /tmp/paradise-api.log /tmp/signin-e2e
```

`signin.e2e.mjs` covers:
- phone OTP sign-up, including a wrong code and the profile step
- the session surviving a reload, with no token readable by scripts
- sign-out
- email + password registration and sign-in, including a wrong password
- forgot password
- email one-time code

`signin-phone.e2e.mjs` checks the phone-sized layout.

Each run creates new test accounts in the development database. OTP limits allow about 20 code requests per hour from one network.
