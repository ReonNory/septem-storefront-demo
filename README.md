# Septem — Tactical Coaching & Service Storefront (Portfolio Demo)

A sanitized, fully interactive portfolio demo showcasing a full-stack service ordering architecture built with **Astro 5 SSG**, **React 19 islands**, **nanostores**, and **Tailwind CSS v4** — originally backed by **Supabase (PostgreSQL + Auth + RLS + RPC)** and adapted here to a zero-backend `localStorage` mock engine so reviewers can explore every role right in the browser.

> **Disclaimer:** All brand names, products, prices, accounts, orders, and SVG artwork in this repository are fictional sample data. No real payments, accounts, or third-party game services are offered.

---

## Try It Live (Zero Setup)

Click the floating **`DEMO`** pill in the bottom-left corner on any page to switch roles instantaneously:

| Role | What you can test |
|---|---|
| **Guest** | Browse 24 fictional services, filter by category, `Ctrl+K` quick search, add items to guest cart |
| **Customer** | Auto-merge guest cart into account cart, submit orders, track status timeline, favorite items |
| **Support** | Access `/staff/orders`, filter/search orders, update status & staff notes, **confirm `TBD` quote prices** (triggers automatic subtotal recalculation!) |
| **Admin** | Everything Support can do + `/staff/users` role assignment (blocked for Support & Customer) |

**Bonus demo toggle:** Inside the `DEMO` pill, enable **"Simulate price change on checkout"** to trigger the explicit price-diff review & re-confirmation gate before an order can be placed.

---

## Key Engineering Highlights

- **Astro 5 SSG + Selective React 19 Islands** — Fast static catalog/category/product pages paired with shared cross-island state (`nanostores`) for auth, cart, and favorites.
- **Flexible Pricing & Catalog Modeling (`src/content.config.ts`)**:
  - Standard `tiers`, `wide` & `quote: true` (`TBD`) items, and `stackSize` quantity multipliers
  - `tierGroups` independent two-level configurators (e.g. **Role → Mastery**, **Hall Size → Design Scope**)
  - `zones` multi-zone stacked service pages with per-zone achievements
  - Cumulative multi-stage upgrade calculator (`src/lib/weaponUpgrades.mjs`) with automatic full-path savings
  - `guide: true` non-purchasable reference pages, `externalUrl` direct links, and `hidden: true` soft-retired `noindex` items excluded from search & sitemap
- **Disambiguated Category Matching (`src/lib/categoryMatch.ts`)** — Prevents cross-group leaks when subcategories share identical names across different top-level groups (e.g. `Coaching & Guides` under both *Raid Coaching* and *Studio & Custom*).
- **Production Database Design (`supabase/schema.sql`)** — Sanitized showcase of:
  - Strict **Row-Level Security (RLS)** + column-level `GRANT`s (`admin > support > customer`)
  - Private, client-inaccessible pricing table (`shop_private.prices`)
  - `SECURITY INVOKER` role-protection trigger (avoiding the classic `SECURITY DEFINER` `current_user` pitfall)
  - Automatic order subtotal recalculation trigger when staff confirms `TBD` quote items
  - Rolling rate limit (max 5 new orders per 10 minutes per account)
  - Atomic checkout flow verifying option validity, price parity, and selective cart-row consumption
- **Static Full-Text Search (`/search-index.json` + `Ctrl+K`)** — Zero-backend instant search supporting service abbreviations (`COE`, `SP`, `VOD`, `SR`, `GHB`) with retry UI.
- **Accessibility & Responsive Craft** — Mobile-first layouts (320px+), `:focus-visible` gold focus rings, `prefers-reduced-motion`, semantic `<h3>` lazy `<img>` cards, native `<details>` FAQ accordion, and dark-theme scrollbars.

---

## Project Structure

```text
src/
├── components/
│   ├── shop/              # Interactive islands (Cart, Checkout, Orders, Staff consoles, Search, DemoSwitcher)
│   ├── ui/                # Reusable Radix/shadcn-style primitives
│   └── *.astro            # Header, Sidenav, MobileNav, ProductCard, WeaponGrid, FaqAccordion, Footer
├── data/
│   ├── categories.json    # 23 fictional categories across 6 domains (with intentional duplicate child name test)
│   └── products.json      # 25 fictional services (24 visible + 1 hidden #99)
├── layouts/               # BaseHtml, Layout (mounts global DemoSwitcher), ImageBox
├── lib/
│   ├── demoDb.ts          # localStorage mock database, seed orders, price-table validator
│   ├── authStore.ts       # Role switching & auth state (nanostores)
│   ├── cartStore.ts       # Guest + account cart persistence & merge notice
│   ├── favoritesStore.ts  # Favorites state
│   ├── ordersApi.ts       # Checkout validation, price-diff simulation, staff CRUD
│   ├── catalogSelections.mjs / weaponUpgrades.mjs / productPricing.ts / categoryMatch.ts
└── pages/                 # Storefront, search index, auth, orders, and staff routes
public/                    # 100% original geometric SVG artwork + OFL fonts (Orbitron & Rajdhani)
supabase/
├── schema.sql             # Sanitized PostgreSQL + RLS + trigger architecture showcase
└── catalog.mjs            # Catalog selection uniqueness & count checker
scripts/
└── check-categories.mjs   # Post-build verification (search index & sitemap leak checks)
```

---

## Local Development

```bash
pnpm install
pnpm dev          # Start local dev server (http://localhost:4321)
pnpm build        # Build static site to dist/
node supabase/catalog.mjs
node scripts/check-categories.mjs
```

Seeded demo accounts (or just use the floating `DEMO` button):

- **Customer:** `player@septem.example` / `demo1234`
- **Support:** `support@septem.example` / `demo1234`
- **Admin:** `admin@septem.example` / `demo1234`
