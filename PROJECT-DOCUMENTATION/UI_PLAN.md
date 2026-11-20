# UI/UX upgrade: audit and plan

Started 20 Nov 2026 (session S-06). Visual direction preview: open `PROJECT-DOCUMENTATION/design-preview/index.html` in a browser. The design rules are in [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md).

**Status: v2 preview ready, waiting for the owner.** v1 was rejected as "very bad and very basic" (drawn cars, flat boxes). v2 adds real photos on a studio stage, a cinematic photo hero, floating glass, a wallet-style booking pass, hover and scroll motion, a working day/night switch and an interactive date picker. No app or website code has changed yet.

## 1. What the current UI looks like

### Website (inspected in headless Chrome, 7 pages × desktop and phone; MCP Chrome not connected)

| Problem | Where | Effect |
|---|---|---|
| Sci-fi wording customers don't use: "Operator profile", "Residential vector", "Next protocol", "Mission summary", "Pilot hub", "Deploy new unit", "Signal terminate", "Operational cost" | Booking, dashboard, car detail | Confusing; feels like a game, not a rental company |
| Tiny ALL-CAPS letter-spaced labels on almost every element | Everywhere | Hard to read; no hierarchy, because everything shouts equally |
| Four competing accents (amber, cyan, purple, green) plus an orange-red banner with emoji | Everywhere | Looks busy rather than premium |
| Invented figures shown as fact: "Security rating level 5", "1,240 P reward credits", "Security tier T-Prime", "8 units ready" | Car detail, dashboard, home | Misleading; there is no rewards programme or rating |
| Car names cut off ("SWIFT VXI (MA…"), photos missing or blurred placeholders for 4 of 14 cars | Fleet | Looks broken |
| Home is a single full-screen hero; nothing below it explains the service | Home | No path to booking, no trust signals |
| Heavy bordered, very rounded containers inside other containers | Booking, dashboard | Visual noise |
| Large empty areas under short content | Car detail, booking | Unfinished feel |
| Tablet sideways scroll, phone menu overlapping the header | Layout | BUG-013, BUG-014 |
| Tailwind loaded from a CDN at runtime; 698 kB single bundle | Performance | Slower first load; console warning |

### Android app (audited from code; **never seen running yet**)

| Strength | Gap |
|---|---|
| One token file (`src/theme/tokens.ts`): palette for both themes, type scale, 4-point spacing, radii | Accent `#FBBF24` is a bright yellow; it needs a warmer, calmer amber |
| Skeletons, empty and error states, toasts, haptics helper already exist | No press animation on cards and buttons, no shared transitions |
| Expo Image, Reanimated 4, gesture handler, linear gradient installed | Date and price step is a full screen, not a sheet; no photo gallery pager |
| Real data everywhere (no mock screens) | Tab bar is flat; no glass/blur (would need `expo-blur`) |

## 2. Direction (see the preview)

"Quiet luxury": near-black ground, layered surfaces instead of borders, **one** amber accent, one typeface (Plus Jakarta Sans, already in both apps) in sentence case, large confident type, real photography on a consistent studio stage, and glass only on floating bars. Wording is plain: "Request booking", "Your trip", "Pay ₹17,980".

## 3. Plan, one step at a time

| Step | Project | Work | Verified by |
|---|---|---|---|
| U-01 | ALL | Owner approves the direction (or asks for changes) | — |
| U-02 | WEB | Design tokens as CSS variables; move Tailwind from CDN to build time (`@tailwindcss/vite`, also closes WEB-07); Plus Jakarta Sans served once | Build + browser test |
| U-03 | WEB | Shell: glass nav bar, menu sheet on phone (fixes BUG-013, BUG-014), footer, theme toggle in both themes; plain-language copy throughout | Browser test at 390 / 820 / 1440 |
| U-04 | WEB | Home (hero, search card, popular cars, three steps), Fleet (filters as chips, cards without truncation), Car detail (gallery, sticky price card) | Browser test + screenshots |
| U-05 | WEB | Booking flow, Sign in, Dashboard. **Needs owner decision D-015** on the invented rewards/tier/rating figures | Browser test of every form |
| U-06 | ANDROID | Development build on the emulator (also does AND-03, first real look at the app) | Emulator screenshots |
| U-07 | ANDROID | Tokens update, pressable scale + haptics, glass tab bar (`expo-blur`), skeleton shimmer | Emulator |
| U-08 | ANDROID | Car detail gallery pager, dates and price as a bottom sheet, trip status timeline, payment block, onboarding and splash refresh | Emulator, flows end to end against the API |
| U-09 | ALL | Car photography: same angle and background for all 14 cars (owner supplies photos; WEB-06) | Visual check |

The website is still not connected to the central API (WEB-02). The redesign keeps its current data and logic; WEB-02 follows after U-05, so screens are built once in the new style and then wired to the API.

## 4. Laptop load

Only one heavy job runs at a time. The Android steps (U-06 to U-08) need the emulator and the API together; nothing else runs then. The emulator will use the Mac's GPU (`-gpu host`), which is much cooler than the software renderer used before.
