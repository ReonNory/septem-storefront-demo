# Septem — Tactical Coaching & Service Storefront (Portfolio Demo)

**Live Demo:** https://septem-storefront-demo.reonnory.workers.dev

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

## Case Study / 工程案例说明 (EN / 中文)

### English

- **Project Background:** Took over an early Astro starter repository containing only 3 page routes, 7 flat placeholder categories, 6 sample product rows (3 duplicates, 3 distinct items), ~3,000 lines of code/config, and no working backend, authentication, or order system. Transformed it into a production-ready ordering platform for an overseas gaming service business *(sanitized for portfolio display; brand, domain, assets, and pricing replaced with original sample data)*.
- **Role & Scope:** Sole full-stack developer responsible for system architecture, **catalog data modeling & information architecture**, UI/UX design across desktop and mobile, database schema & security hardening (PostgreSQL / Supabase RLS & RPC), automated verification scripts, and this interactive static demo.
- **Delivery Timeline:** ~2 months (covering requirements scoping, catalog modeling, 5 rounds of UX & mobile reviews, security hardening, and sanitized portfolio adaptation).
- **Engineering Outcomes (Production Metrics vs. Interactive Demo):**
  - *Original Production Project (sanitized metrics):* **18 route files** (**199** generated static pages), **62 categories**, **122 product records** (119 visible), **425 orderable option combinations**, ~**22,000+ lines** across code/config/SQL/scripts, **215+ commits**, full RLS & atomic checkout RPCs, rolling order rate limiting (5 orders / 10 min / account), and encrypted backup workflow templates.
  - *This Interactive Demo (`Septem`):* Streamlined to **23 categories**, **25 fictional services** (24 visible / 22 orderable), **87 option combinations** (66 fixed, 21 quote), **100% original SVG artwork**, and a client-side `localStorage` mock engine so every role works with zero backend setup.
- **Key Technical Challenges Solved:**
  1. **Eliminating `SECURITY DEFINER` privilege escalation:** Discovered `current_user` inside a `SECURITY DEFINER` trigger evaluated to the function owner rather than the caller. Switched the role guard to `SECURITY INVOKER`, enforced column-level `GRANT`s, moved authoritative prices into a private schema (`shop_private.prices`), and revoked direct execution on internal trigger functions.
  2. **Preventing silent stale-price orders & duplicate submissions:** Built an atomic `checkout_cart` transaction that validates cart-row ownership, option integrity, and expected vs. authoritative prices—returning structured `changes` diffs for explicit customer re-confirmation and supporting idempotent replay without leaving duplicate or empty orders.
  3. **Dynamic session reliability on a static SSG storefront:** Solved cross-page toast loss during guest→account cart merging via `sessionStorage` notices, isolated password-recovery sessions in memory (`persistSession: false`) so recovery links never overwrite active logins, and introduced root-category disambiguation (`categoryMatches`) to eliminate cross-group leaks from duplicate subcategory names.
- **Contribution Boundaries:**
  - *Independently built:* Full-stack architecture, data modeling (`tiers`, `tierGroups`, `zones`, cumulative upgrade calculator), frontend UI/UX & responsive polish, auth/cart/favorites/orders/staff consoles, Supabase RLS/RPC & backup scripts, automated verification tooling, and all `Septem` SVG demo assets.
  - *Provided by starter / business stakeholder:* Initial 3-route Astro template skeleton, business rules & pricing confirmation, and final domain/deployment/operational credentials (outside this demo repo).

### 中文

- **项目背景：** 接手时原始仓库仅为一个早期 Astro 毛坯模板，只有 **3 个路由文件**、**7 个平级占位分类**、**6 条示例数据**（其中 3 条重复，实际仅 3 个商品）、约 **3,000 行**代码与配置，且无真实后端、账户或订单系统。从 0 到 1 将其重构升级为面向海外用户的商业服务订购平台 *（作品集版已彻底脱敏：原品牌、域名、素材与商业定价均已替换为原创示例数据）*。
- **个人职责：** 独立承担全栈开发，涵盖系统架构设计、**商品数据建模与信息架构设计**、桌面/移动端 UI 与交互设计、数据库表结构与权限安全加固（PostgreSQL / Supabase RLS & RPC）、自动化校验与回归脚本，以及当前可在线体验的脱敏演示站。
- **交付周期：** 约 **2 个月**（涵盖需求拆解、目录建模、5 轮用户体验与移动端走查、安全加固及脱敏作品集改造）。
- **工程成果（区分「原项目脱敏指标」与「当前演示版规模」）：**
  - *原商业项目（已脱敏指标）：* **18 个路由文件**（构建 **199 个**静态页面）、**62 个分级分类**、**122 条商品数据**（119 条前台可见）、**425 种可订购组合**、约 **2.2 万行**代码/配置/SQL/脚本、**215+ 次提交**，并完成 RLS 隔离、原子防重单结算、单账号 10 分钟 5 单限流与加密备份归档模板。
  - *当前交互演示站（`Septem`）：* 精简为 **23 个分类**、**25 个虚构服务**（24 个可见 / 22 个可下单）、**87 种组合**（66 固定 + 21 面议）、**100% 原创 SVG 素材**，并以 `localStorage` 模拟数据库实现零后端全角色体验。
- **核心技术挑战与解法：**
  1. **修复 `SECURITY DEFINER` 触发器提权隐患：** 识别出触发器内 `current_user` 指向函数所有者而非调用者，将角色保护触发器改为 `SECURITY INVOKER`，收窄列级 `GRANT`，把权威价目表迁入私有 schema（`shop_private.prices`），并收回内部触发器函数的直接执行权。
  2. **防止静默旧价落单与并发重复下单：** 设计原子事务 `checkout_cart` RPC，按购物车行校验归属、选项与预期单价；发生变价时返回结构化 `changes` 供客户显式二次确认，并支持幂等重放，避免产生空单或重复订单。
  3. **静态 SSG 架构下的动态会话一致性：** 通过 `sessionStorage` 跨页摘要解决游客→登录购物车合并提示丢失问题；找回密码页采用独立内存 Auth 客户端（`persistSession: false`）防止覆盖主站会话；设计根分类消歧匹配（`categoryMatches`），彻底解决同名子分类串页问题。
- **个人贡献与第三方边界：**
  - *独立完成：* 全栈架构、多规格商品模型（`tiers` / `tierGroups` / `zones` / 累计升级计算器）、全站响应式 UI 与多轮交互打磨、账户/收藏/购物车/订单/客服与管理员后台、Supabase RLS/RPC 与备份脚本、自动化校验脚本，以及本仓库全部 `Septem` 原创 SVG 素材。
  - *外部/原有提供：* 初始 3 路由 Astro 模板骨架、业务规则与商业定价拍板，以及正式上线所需的域名、服务器、发信与 OAuth 凭据（不包含在本演示仓库中）。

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
