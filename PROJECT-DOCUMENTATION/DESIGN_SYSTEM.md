# Paradise design system

**Draft v1**, 20 Nov 2026, waiting for owner approval (UI_PLAN U-01). Visual reference: `design-preview/index.html` (open in a browser).

The website (`PARADISE-WEB`) and the app (`PARADISE-ANDROID`) share these values. Each platform follows its own interaction patterns:
- **Website:** hover states, a sticky price card.
- **Android:** the system back gesture, bottom sheets, ripple-free press scaling, haptics.

## Colour

| Token | Night (default) | Day | Use |
|---|---|---|---|
| `bg` | `#0B0B0D` | `#F5F5F7` | Page ground |
| `surface` | `#151518` | `#FFFFFF` | Cards, sheets |
| `surfaceRaised` | `#1E1E22` | `#FFFFFF` + shadow | Fields, chips, rows inside cards |
| `hairline` | `rgba(255,255,255,0.08)` | `rgba(0,0,0,0.08)` | Dividers only (no card borders) |
| `text` | `#F5F5F7` | `#111114` | Primary text |
| `textSecondary` | `#A1A1A9` | `#5B5B63` | Supporting text |
| `textTertiary` | `#8A8A93` | `#6E6E76` | Captions, disabled |
| `accent` | `#F2B544` | `#E9A332` | Primary button, selected state, one highlight per screen |
| `accentText` | `#F2B544` | `#9A6100` | Accent-coloured text and links |
| `onAccent` | `#1A1206` | `#1A1206` | Text on amber |
| `success` | `#30D158` | `#1E8E3E` | Confirmed, available |
| `danger` | `#FF6961` | `#D93025` | Errors, cancel |
| `glass` | `rgba(30,30,34,0.78)` + blur 24 | `rgba(255,255,255,0.78)` + blur 24 | Floating nav/tab bar, sticky action bar only |

Every text colour meets WCAG AA (4.5:1) on its ground. Amber is the only brand colour. Status colours appear only as small pills.

## Type: Plus Jakarta Sans (Syncopate only for the PARADISE wordmark)

| Style | Size / line | Weight | Tracking |
|---|---|---|---|
| Display | 56–64 / 60–68 (web), 32 / 36 (app) | 700 | −0.03em |
| Title 1 | 34 / 40 | 700 | −0.02em |
| Title 2 | 24 / 30 | 600 | −0.01em |
| Headline | 17 / 24 | 600 | 0 |
| Body | 16 / 24 | 400 | 0 |
| Callout | 15 / 22 | 500 | 0 |
| Footnote | 13 / 18 | 500 | 0 |
| Overline | 11 / 14 | 700, uppercase | +0.08em (at most one per section) |

Sentence case for everything. Prices use tabular figures and Indian grouping (₹17,980).

## Space, shape, depth

- **Spacing** (4-point): 4, 8, 12, 16, 20, 24, 32, 48, 80. Screen side margin is 20 on phones and 24 on the web. Sections are 88–96 apart on the web.
- **Radius:** chip 10, control/button/field 14–16, card 20–24, sheet 28 (top corners), pill 999.
- **Depth:** night theme uses surface steps, not shadows. Raised and floating elements get `0 16px 40px rgba(0,0,0,0.5)`. Day theme uses `0 1px 2px rgba(0,0,0,.06), 0 8px 24px rgba(0,0,0,.06)`. No coloured glows.

## Components

| Component | Rules |
|---|---|
| Button | Primary: amber fill, 52–54 high, weight 700, one per screen. Secondary: `#26262B` fill. Tertiary: text only, amber. Destructive: text only, red. Minimum touch target 44 |
| Field | `surfaceRaised` fill, no border; label above (13/600). Focus is a 1.5 px amber ring; an error is a red ring plus a message below |
| Chip / filter | Pill, 34–36 high. Selected is inverted (light on dark) |
| Segmented control | Track `#1E1E22`, selected thumb `#3A3A40` (city switcher) |
| Card | `surface`, radius 24, photo stage on top (studio gradient), name and price row, spec line in secondary text |
| List row | 56–64 high, inset divider, chevron only when it navigates |
| Bottom sheet (app) | Radius 28, grab handle 40×5, dimmed backdrop 50%, spring open |
| Sticky action bar | Glass, price on the left, primary button on the right |
| Navigation | Web: glass top bar 64 high. App: floating glass tab bar, 5 tabs with labels; the active tab gets an amber icon in a soft pill |
| Feedback | Skeleton blocks with shimmer; toast on glass with an icon; empty state with icon, title, one line and an optional action |

## Motion

- **Press:** scale 0.97, 120 ms, with haptic "light" on the app's primary actions.
- **Screens and sheets:** 280 ms ease-out `cubic-bezier(0.2, 0.8, 0.2, 1)`, or a spring (damping 20, stiffness 220).
- **Content:** fades in and up by 8 px once. No looping animations. Reduced motion disables all of it.

## Icons

- **Style:** outline, 1.75 stroke, rounded joins, 24 px.
- **Libraries:** Lucide on the web, Ionicons outline in the app. Filled versions only for the active tab.
- **Labels:** icons sit beside words, except search, back and close.
- No emoji in the interface.

## Signature elements (v2, after owner feedback "too basic")

- **Studio stage:** car photos sit on a light grey radial "stage" (`#FFFFFF → #DADADF`) with `mix-blend-mode: multiply`, so white studio backgrounds disappear. This is a product-showcase look, used in both themes. Photos with dark backgrounds fill the stage instead (`object-fit: cover`).
- **Cinematic hero:** a full-width night-drive photo with a dark gradient, 92 px display type, and an amber gradient on the key word ("yours.").
- **Floating glass:** the website nav, the hero's featured-car card, the search bar, the app tab bar and the sticky action bars.
- **Booking pass:** the confirmed booking is shown as a wallet-style pass with a perforated edge (original design, not a copy of any wallet app).
- **Motion:** the hero settles in with a slow zoom. Cards lift 8 px with a slow photo zoom on hover. Sections fade up once on scroll. All of it is off with reduced motion.

## Photography

- All 14 cars shot the same way: three-quarter front, same height, plain background, soft floor shadow.
- At least 4 photos per car: side, front, interior, boot.
- The cars are shown on the studio "stage" gradient, so mismatched backgrounds disappear.
- Until photos exist, the current images stay. A missing image shows the stage with the car's name, never a broken-image icon.
