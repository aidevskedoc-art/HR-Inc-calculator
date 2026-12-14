# Prompt: "Electric v2" premium UI for our Angular insurance app

> Paste everything below the line into the coding agent (for example Claude Code) opened in the **other** app's folder.
> Replace `[APP NAME]` with the name shown on screen.

---

## Your role and the goal

You are a senior product designer and Angular front-end engineer. Redesign the UI of **[APP NAME]**, an Angular
insurance application, to a top-end, client-presentation standard.

It must look like the **same product family** as our other app, *Yashoda Reimburse* (design name **"Electric v2"**):
dark by default, electric blue, glass cards, soft glows and calm, smooth motion. Light mode must be designed to the same
standard. It is not an afterthought.

This app has **little content per screen**. That is the main design problem. Do not fill space with invented
data. Make the real content the hero instead: big numbers, big cards and clear highlights, so every screen
looks full, rich and intentional.

## Hard rules (do not break these)

1. **Design only.** Do not change business logic, API calls, routes, guards, data models or validation. If a screen
   needs data it does not have, say so in your report. Do not invent it.
2. **No fake or sample data on screen.** Every number, name and date comes from the app's real API. You may show values
   *derived* from real data (for example "days left" from the policy end date, or "members" from the members list).
3. **Money is exact and never animated.** Never count money up through in-between values. Money appears with a
   short reveal (blur to sharp). Only whole counts (for example "12 policies") may count up. Indian format: ₹1,23,456.
4. **One colour source.** Every colour value lives in one file (see "Tokens"). Components use variables only. No hex
   values in component styles.
5. **Dark and light are equal.** Check every screen in both. All text meets WCAG AA contrast.
6. **Motion respects the user.** Everything stops under `prefers-reduced-motion` and when the user turns motion off
   (an Appearance switch). Turning motion off shows final values at once.
7. **Fast on hospital laptops.** Animate only `transform`, `opacity` and `filter`. No layout shift when data loads.
8. **The reference app is read-only.** You may read `D:\Work-load\Insurance-Reimbursement\frontend\src`. Never edit it.

## Step 0: study before you design (report back, then build)

1. List every screen of this app: route, purpose, the data it shows, the actions on it.
2. For each screen, write one line: **"The one thing the user must see first is …"**. That item becomes the screen's
   hero (see "Spotlight card").
3. Find out what the app uses now: Angular version, Tailwind (v3/v4/none), PrimeNG / Bootstrap / Material, icon set,
   chart library. Plan to restyle what exists. Do not remove a library unless a step below says so.
4. Write a short page plan (screen → hero → cards → layout) and show it before coding.

## Copy the foundation from the reference app

Read these files and port them (adapt names to this app's structure):

| Reference file (read-only) | What it gives you |
|---|---|
| `frontend/src/tailwind.css` | All colour tokens: dark default, light overrides, print |
| `frontend/src/styles/_tokens.scss` | Radius, spacing, control heights, motion timings, gradients, shadows |
| `frontend/src/styles/_motion.scss` | Keyframes, `.rise` stagger, `.reveal`, `.skel`, `.live-dot`, `.edge` electric border, `.hero-band` beam, motion-off |
| `frontend/src/styles/_components.scss` | `.card/.glass`, `.lift`, `.status-card`, `.kpi`, `.icon-tile`, `.btn`, `.pill`, `.tag`, tables, tabs, `.seg`, dialogs, `.empty` |
| `frontend/src/app/layout/background/*` | WebGL background: floating glossy ₹ coins, shields, crosses, document cards (30 fps, pauses when hidden) |
| `frontend/src/app/layout/shell/*` | Glass sidebar 264px / rail 72px / drawer, top utility row |
| `frontend/src/app/layout/appearance-panel/*` | Mode, animations on/off, density, sidebar style |
| `frontend/src/app/shared/ui/*` | `stat-card`, `count-up` (whole counts only), `progress-ring`, `sparkline`, `page-header`, `icon`, `tooltip` |
| `frontend/src/app/core/services/theme.service.ts` | Sets `data-theme`, `data-density`, `data-motion`, `data-nav` on `<html>` before first paint |

If the app has Tailwind v4, put the tokens in `@theme static` exactly like the reference. If not, put them as CSS custom
properties in one file (`src/styles/tokens.css`) with the same names.

## Tokens (exact values, same as the reference)

```css
/* Dark (default) */
--color-bg:#05060a; --color-surface:#0c0e14; --color-well:#07080d;
--color-line:#1a1e29; --color-line-strong:#262c3b; --color-line-hover:#353d52;
--color-ink-strong:#f5f7ff; --color-ink:#e6e9f2; --color-ink-2:#b9c0d0; --color-muted:#858da0; --color-faint:#565e72;
--color-accent:#4c8dff; --color-accent-strong:#8db6ff; --color-btn:#2f6bff; --color-btn-2:#1d4fd6; --color-cyan:#38bdf8;
--color-ok:#3dd68c; --color-issue:#ff7a7a; --color-warn:#f5b84a; --color-na:#93a1b3;
--glass:rgba(11,13,20,.78); --glass-strong:rgba(12,14,21,.94); --glass-line:rgba(150,175,255,.10);
--glass-sheen:rgba(255,255,255,.035); --glass-highlight:rgba(255,255,255,.06);
--glass-shadow:0 18px 40px -22px rgba(0,0,0,.85); --btn-glow:0 8px 22px -8px rgba(76,141,255,.75);
--ring:rgba(76,141,255,.32); --title-from:#f5f7ff; --title-to:#8db6ff;

/* Light: [data-theme='light'] overrides the same names */
--color-bg:#f4f6fb; --color-surface:#ffffff; --color-well:#eef1f7;
--color-line:#dfe4ee; --color-line-strong:#cdd5e3; --color-line-hover:#b5c0d4;
--color-ink-strong:#0b1020; --color-ink:#1c2333; --color-ink-2:#3c465c; --color-muted:#5d6780; --color-faint:#8a93a8;
--color-accent:#2f6bff; --color-accent-strong:#1d4fd6; --color-cyan:#0369a1;
--color-ok:#0a7a4a; --color-issue:#c62f2f; --color-warn:#9a5b00; --color-na:#5f6b7d;
--glass:rgba(255,255,255,.72); --glass-strong:rgba(255,255,255,.95); --glass-line:rgba(40,70,160,.12);
--glass-sheen:rgba(76,141,255,.04); --glass-highlight:rgba(255,255,255,.9);
--glass-shadow:0 14px 34px -20px rgba(20,35,80,.28); --btn-glow:0 8px 20px -8px rgba(47,107,255,.55);
--ring:rgba(47,107,255,.28); --title-from:#0b1020; --title-to:#2f6bff;
```

- **Font:** `'Segoe UI Variable Text', 'Segoe UI', system-ui, sans-serif` (system font, nothing to download).
  Numbers: `font-variant-numeric: tabular-nums`. IDs and policy numbers: `Consolas, 'Cascadia Mono', monospace`.
- **Shape:** cards 12px radius, controls 8px, hero cards 16px, pills 999px.
- **Glass card:** `background: linear-gradient(180deg, var(--glass-sheen), transparent 140px), var(--glass);
  backdrop-filter: blur(18px) saturate(150%); border: 1px solid var(--glass-line);
  box-shadow: inset 0 1px 0 var(--glass-highlight), var(--glass-shadow);`
- **Primary button:** 38px high, gradient `--color-btn → --color-btn-2` top to bottom, white text, weight 600,
  `--btn-glow`. Small buttons 32px. Inputs 40px.
- **Title gradient:** `linear-gradient(95deg, var(--title-from) 35%, var(--title-to) 100%)` clipped to text.
  Use it for page titles and hero numbers only, never for body text.
- **Layout:** content max width 1440px, padding 28px (22px at ≤1366, 14px at ≤640).

### Type scale for highlighting (this is what makes thin screens feel rich)

| Use | Size / weight | Notes |
|---|---|---|
| Hero number (the one key figure per screen) | 56px / 700, letter-spacing -0.03em | Title gradient. 40px at ≤820, 34px at ≤480 |
| Big card value | 32px / 700, -0.02em | Tabular numbers |
| Stat tile value | 26px / 700 | |
| Page title | 28px / 700 | Title gradient, with an eyebrow above |
| Eyebrow | 12px / 600, uppercase, letter-spacing .12em | Accent colour |
| Card title | 15px / 600 | |
| Body | 15px / 1.5 | |
| Label | 13px / 500, muted | Always above the value, never beside it on cards |
| Caption / hint | 12px, muted | |

## The core idea: turn little content into big, highlighted cards

Use these patterns. Build each one as a shared standalone component first. Then use them on every screen.

### 1. Spotlight card (one per screen, the hero)
- The screen's most important fact, big: for example **Sum insured ₹5,00,000**, **Policy active, 214 days left**,
  **3 claims need your action**.
- Large glass card, 16px radius, the `.hero-band` background from the reference (accent glow top-right, cyan glow
  bottom-left, thin fading grid, a light beam that sweeps across every 7s).
- **Electric edge** (`.edge`): a slowly turning conic-gradient border. **Only on this card.** Never more than one per
  screen.
- Content: eyebrow → hero number (56px gradient) → one line of meaning → 1–2 action buttons → a visual on the right
  (progress ring, policy card or a large glowing icon tile).
- On hover with a mouse: a soft spotlight follows the cursor (set `--mx/--my` on `pointermove`, draw a
  `radial-gradient(320px at var(--mx) var(--my), accent 10%, transparent)` layer). Optional tilt of at most 3°.
  Only when `(pointer: fine)` and motion is on.

### 2. Bento grid (page layout)
- 12-column grid, gap 16px. Spotlight spans 8 columns × 2 rows; two side cards span 4 columns each; stat tiles below
  span 3 columns each. Mixed sizes make a few facts look like a designed dashboard, not an empty page.
- ≤1100px: 2 columns. ≤640px: 1 column. Cards keep their order.

### 3. Big-number stat tiles
- Copy `stat-card` from the reference: 44px icon tile in the tone colour, label 13px, value 26px, hint 12px, optional
  sparkline, a glow of its tone in the top-right corner.
- Tones by meaning only: accent = neutral info, ok = active / approved / paid, warn = pending / check / expiring soon,
  issue = rejected / error / expired, cyan = info. Never use a tone just for variety.
- Clickable tiles lift 2px on hover, the border lights up, an arrow icon moves up-right.

### 4. Fact cards (replace read-only forms and long label lists)
- Where a screen shows details as "Label: value" lines, show each important value as its own small card: icon tile,
  label above, value large (20–24px), a copy button for policy numbers and IDs.
- Group 3–6 fact cards in a grid under a section eyebrow ("Policy", "Insured members", "Premium").
- Secondary details stay in a compact two-column key–value list below. Not everything deserves a card.

### 5. Policy card (signature visual)
- A wide glass card shaped like a premium bank card (ratio about 1.6:1). It shows the insurer name as plain text
  (no copied logos), the policy number in monospace, holder name, period, and **sum insured large**.
- Subtle diagonal sheen that moves on hover. A slim validity bar at the bottom: green when active, warn in the last
  30 days, issue when expired. Use it on the detail screen hero and in lists as a small variant.

### 6. Status journey
- For anything with steps (proposal → document check → approved → issued, or a claim's flow), show a horizontal stepper.
  Done steps: ok colour with a check icon. Current step: accent, glowing, with a pulsing `.live-dot`. Future: faint.
- The connector line fills with the accent gradient up to the current step (it draws in once on load).
- Under 640px it becomes vertical.

### 7. Rings and meters
- Use `progress-ring` (gradient arc) for percentages: policy period used, documents complete, claim amount vs. sum
  insured. The arc draws from 0 to its value once. The centre text shows the final value at once.

### 8. Lists that feel premium
- Short lists (under about 12 items): card rows. Icon tile, main line 15px/600, sub line muted, status pill, amount
  right-aligned large, chevron. Hover: lift and border glow.
- Long lists: a glass table. Sticky header, 11px/14px cell padding, row hover tint, status pills, right-aligned
  tabular amounts, an empty state inside the table.
- A segmented filter (`.seg`) with counts above the list, for example "All 24 · Active 18 · Expiring 4 · Expired 2".

### 9. Empty, loading and error states (they appear often in a light app, so make them beautiful)
- **Empty:** a large icon tile (56px) with a soft glow that floats slowly, one title, one sentence, one primary button.
- **Loading:** skeletons with the same size and shape as the final content (shimmer). Never a lone spinner on a
  blank page.
- **Error:** a status card with an issue-colour top bar, a plain-language reason, and a "Try again" button.

## Motion system

Timings: `--ease: cubic-bezier(.22,1,.36,1)`; 150ms (hover, press), 200ms (small panels, page change), 350ms
(entrances); stagger 40ms per item.

| Where | Animation |
|---|---|
| Page change | Only the page area: old page fades out 150ms, new page rises 8px and fades in 200ms (View Transitions API, `withViewTransitions()`). Sidebar and top bar stay still. |
| Cards on load | `.rise` with stagger (`style="--i: n"`): 10px up, fade in, 350ms. Max 8 staggered items, the rest appear together. |
| Hero number, money | `.reveal`: blur 6px → sharp, 350ms. Never a count. |
| Whole counts | `count-up`: ease-out, at most 1.1s. |
| Hover on clickable cards | Lift 2px, border and glow in accent, 200ms. |
| Buttons | Press scales to 0.98. The primary button has a sheen that sweeps across once on hover. |
| Spotlight card | Electric edge turns every 7s, light beam sweeps every 7s, cursor spotlight. |
| Live / processing | `.live-dot` pulse ring. |
| Success | Toast slides in from the right; for a big success (policy issued, claim approved) the check icon draws itself (SVG stroke). No confetti. |
| Dialogs | Backdrop fades in, panel pops from 0.96 scale, 200ms. Focus goes to the safe button. |
| Background | The WebGL scene from the reference (or the CSS glows if WebGL is missing). Pauses when the tab is hidden; one still frame when motion is off. |

**Never:** bouncing, endless shaking, parallax scrolling, autoplay carousels, glow on every element, animated
gradients on text, entrance animations longer than 400ms, anything that delays the user's click.

## Frame and global pieces

- **Shell:** glass sidebar 264px (icon tile + label + small hint, sections with eyebrows, counts of waiting work).
  It folds to a 72px icon rail (remembered) and becomes a slide-in drawer under 1024px. The user chip and Sign out sit
  in the sidebar foot.
- **Top row:** breadcrumb, Ctrl+K command search, light/dark switch, notifications, account menu (closes on outside
  click and Esc).
- **Appearance panel:** mode (dark / light / system), animations on/off, density (comfortable / compact), sidebar
  (full / rail). Stored in localStorage and applied before first paint, so there is no flash.
- **Sign-in:** a centred glass card on the animated background. Logo, app name, short tagline, fields 40px, show-password
  eye, Caps Lock warning, primary button full width.
- **Page header** on every screen: eyebrow, gradient title, muted subtitle, meta pills, actions on the right.
- **Icons:** Lucide via one `<app-icon name="…">` wrapper (1em, takes the text colour). Keep a fallback to the
  current icon set until the package is installed.
- **Dialogs and tooltips:** Angular CDK, styled with the glass tokens.
- **If the app uses PrimeNG / Bootstrap / Material:** map its theme to these tokens (preset or CSS variables), so no
  default library look stays on screen. Do not remove the library in this task.

## Screen recipes (adapt to the real screens from Step 0)

- **Dashboard:** spotlight (the one number that matters today) + 4 stat tiles + a "needs your action" card list +
  one chart (soft gradient area or bars in accent/cyan, glass tooltip showing exact values). If there is little data,
  use fewer, bigger cards. Never empty slots.
- **List screen:** page header with count pills → segmented filter with counts → search → card rows or glass table →
  empty state.
- **Detail screen (policy, claim, member):** policy card or spotlight on top → status journey → fact-card grid →
  members as small person cards (avatar initials, name, relation, age) → documents as file cards (type icon, name,
  size, view / download) → history timeline.
- **Upload / form screen:** a large drop zone with a dashed glowing border that brightens on drag-over, file cards with
  a progress bar for each file, a two-column form with labels above fields, a sticky bottom action bar on long forms.
- **Settings / masters:** section cards with icon tiles. Simple and calm, no hero beam here.

## Order of work

1. Foundation: tokens, font, `_tokens`, `_motion`, `_components`, theme service, PrimeNG/Bootstrap mapping.
2. Shell, Appearance panel, sign-in, background.
3. Shared components: page-header, stat-card, spotlight-card, fact-card, policy-card, status-journey, progress-ring,
   empty-state, skeletons, toasts.
4. A `/design` demo page (admin only, not in the menu) showing every piece in dark and light.
   **Stop here, send screenshots, and wait for approval.**
5. Dashboard.
6. The other screens, one by one, using the shared pieces only.
7. Polish and checks (below).

## Acceptance checklist (report each item)

- [ ] Screenshots at 1440, 1366×768, 820 and 390 widths, dark **and** light, for every screen.
- [ ] Every screen has exactly one spotlight card and one electric edge at most.
- [ ] No colour values outside the tokens file (search for `#` and `rgb(` in component styles).
- [ ] Every value on screen comes from the API; money is exact and never counted up.
- [ ] Motion off and `prefers-reduced-motion` stop all animation; final values show at once.
- [ ] Keyboard: visible focus ring (2px accent + `--ring`) on everything clickable; Esc closes dialogs and menus.
- [ ] Text contrast AA in both modes; status is never shown by colour alone (icon or word too).
- [ ] No console errors, no sideways scroll, no layout jump when data arrives.
- [ ] Production build passes; tell the user if a build must run in their own terminal.
- [ ] Short report: what changed, files touched, anything that needs data the API does not give.
