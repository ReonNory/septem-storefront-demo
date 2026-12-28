# Septem · Coaching storefront & order lifecycle demo

**What price did the customer actually agree to — and what happens if they pay part of it, pause mid-service, or request a partial refund?** Start with seeded booking **A102** ($89 + TBD) from a staff draft to a customer-locked $120 total, then load three audited exception orders to test deposits, reversals, service halts, Admin refund adjustments and the customer public timeline.

[Hosted demo](https://septem-storefront-demo.reonnory.workers.dev) · [中文案例](#中文案例) · [Local setup](#local-setup) · [Interview notes / 面试问答](docs/portfolio.md)

The walkthrough and screenshots cover the local build. The hosted version may differ. All services, orders, receipts and accounts shown here are fictional. Use sample details only. No payment gateway is connected and no real money changes hands.

![Septem desktop catalog with category navigation, search and featured coaching services](docs/screenshots/septem-catalog.jpg)

## Three minutes with A102

Use a fresh browser profile for the seeded order **SP-20261224-A102**. Open **DEMO** at the lower left on desktop or in the mobile header. Reopen it after changing roles. **Reset Demo Data** replaces local demo edits and restores the 3 base orders.

| Time | Action | What to check |
| --- | --- | --- |
| 0:00–0:40 | Customer → My Orders → A102 | Crown of Eclipse costs $89. Team Scrim Strategy Lab is TBD. The total is still open. |
| 0:40–1:25 | Support → Staff Orders → expand A102 | Type **31** into the empty unit price. Check the $120 draft, then select **Publish quote** (still unlocked). |
| 1:25–2:15 | Customer → My Orders → A102 | Review both items. Choose **Confirm Final Price** and reload. The price stays locked, amount paid remains $0.00, and the public **Order Timeline** records the acceptance. |
| 2:15–3:00 | Support → Staff Orders → A102 → Order history | Filter or inspect the quote and customer confirmation. Admin can also open **All activity** across orders and role changes. |

| Support prepares the offer | Customer confirms it |
| --- | --- |
| ![Staff editor showing a $31 addition to the $89 price](docs/screenshots/septem-draft.jpg) | ![A102 awaiting customer confirmation](docs/screenshots/septem-confirm.jpg) |

[See the locked order](docs/screenshots/septem-locked.jpg) · [Inspect the audit trail](docs/screenshots/septem-history.jpg) · [See the mobile purchase bar](docs/screenshots/septem-mobile.jpg)

## Optional exception & operations tour

Open **DEMO → Load Exception Scenarios** to load three audited exception orders alongside the 3 base examples (click **Reset Demo Data** anytime to restore the clean 3-order baseline):

- **SP-20261226-D204 (Deposit & Correction):** $50 / $149 paid with a pending payment correction request. As Admin, reverse or reject the correction, test **Exception Start** on partial payment (still requiring full balance before completion), and collect the remaining $99.
- **SP-20261227-E519 (In-Progress Halt):** Paid $175 and underway with an active cancellation request that freezes fulfillment advancement and payment edits. Record service halt details first, then finalize cancellation.
- **SP-20261228-F831 (Bundle Refund Adjustment & Timeline):** Negotiated bundle ($150 + $0), halted and cancelled, with Support's $90 refund request awaiting Admin review. Adjust approval to $70 (preserving the $90 original request), test revocation or **Unknown** payout verification, then switch to Customer to verify the default-expanded **Order Timeline** and zero internal leaks.

| Operations Queue & four-dimension overview | Customer public timeline & net balance |
| --- | --- |
| ![Staff Orders Console showing Operations Queue counts and F831 lifecycle dimensions](docs/screenshots/septem-queue.jpg) | ![Customer view of F831 with cancelled status, $70 partial refund, $80 net paid and public Order Timeline](docs/screenshots/septem-timeline.jpg) |

## My contribution

The original brief was a short request for a gaming services storefront. I started with an Astro storefront template, existing UI components, sample products and an inquiry link. I defined the service categories, options and customer journey, designed the brand direction and mobile interactions, and turned pricing questions into a worksheet with Chinese translations for stakeholder review. The stakeholder supplied part of the pricing input.

I led product decisions and acceptance testing. I worked with AI coding assistants on implementation, database design, refactoring and regression tests. For Septem I independently designed and extended the transaction lifecycle across versioned quotes, zero-price approvals, simulated split payments and reversals, halt-before-cancel workflows, role-separated refund approvals/execution, staff operations queues and a whitelisted customer timeline. These rules came from multi-role walkthroughs and have not been validated in live customer support operations.

## Decisions you can reproduce

- **A lower offer can still be a price increase.** A customer ordered at $150. Staff proposed $180, then $175. The [pricing rules](src/lib/trade.ts) compare against the original $150 baseline, so $175 still requires consent. [Submitting the whole draft](src/lib/quoteWorkflow.ts) prevents customers from seeing intermediate edits.
- **A free order still needs consent.** A $0 gift can sit beside paid items. Waiving the whole order needs a reason, a separate Admin approval and customer confirmation of that version. Self-approval requires an explanation. Work can then start without a simulated payment. Repricing invalidates the previous approval.
- **Payments, halts and refunds are separate facts.** [Pure decimal integer-cent parsing](src/lib/money.ts) aligns frontend inputs and validation with the SQL `$99,999,999.99` ceiling. [Simulated receipts and reversals](src/lib/paymentWorkflow.ts) lock the deal on first receipt, block post-start reversals and require Admin reasons for partial-payment exception starts (still requiring full balance before completion). [In-progress cancellations](src/lib/cancellationWorkflow.ts) freeze new payments, new corrections and transitions until halted, while allowing Admin to resolve existing pending corrections before formal cancellation closes. [Refund rules](src/lib/refundWorkflow.ts) separate Support requests from Admin approval/adjustment (preserving the original requested amount), enforce status-matched refund types (cancellation refunds only after formal cancellation; uncancelled active orders must retain a positive net paid balance `> $0.00`), block order completion or cancellation closure while an active scope-reduction refund would be invalidated (while keeping cancellation requests, service halts and pending payout verification available), lock execution to the active approved version and block retries while an external outcome is pending verification.
- **Customer visibility uses a strict whitelist.** [Order view shaping](src/lib/orderView.ts), customer cancellation commands/replays and the [public timeline builder](src/lib/publicTimeline.ts) strip staff identities, internal notes, internal request records, `Other` quote notes, payment references, correction requests, exception-start reasons, internal halt/progress notes, original requested refund amounts, negotiation notes, approval adjustment/revocation reasons and verification notes. Historical milestones without audit timestamps render as `Time not recorded` rather than borrowing `order.updated_at`.
- **Checkout and storage fail safely (with explicit browser limits).** Enable **Simulate +$15** in DEMO and submit the seeded cart to review $89 → $104 before confirming. Local checkout builds trusted item titles, images and prices from the authoritative catalog, validates real cart ownership and quantities (1–99), binds `requestId` 1:1 to order creation facts and re-checks persisted snapshot freshness before replaying matching retries without creating duplicate orders, while fresh carts can still be purchased again. [Browser storage](src/lib/demoDb.ts) validates state and ledger invariants before saving (while keeping legacy v4 refund history readable for safe staff resolution) and rejects sequential stale-tab commits so an outdated tab must reload — however, because `localStorage` lacks atomic compare-and-swap locks, two tabs writing simultaneously can still race (last write wins), and local `requestId`/`operationId` idempotency does not provide cross-tab database transactions. The [PostgreSQL example](supabase/schema.sql) tests rollback separately by injecting a failure after cart removal and explicitly rejects unauthenticated audit triggers with `42501`.

## Two ways to verify the work

| | Static storefront | Independent PostgreSQL example |
| --- | --- | --- |
| Run | Astro 5, React 19 islands, nanostores, Tailwind CSS 4 | PGlite in memory, with simulated auth identities |
| Scope | Full demo lifecycle: catalog, checkout, versioned quotes, simulated payments/reversals, halts/cancellations, refund approvals/execution, operations queue and public timeline | Core SQL rules: RLS, private prices, atomic checkout, admin role protection, order state guards, versioned quotes, zero-price approvals and append-only audit |
| Records | Fictional catalog, editable browser `localStorage` (v4 ledger) | Synthetic fixtures created by the test suite |
| Access | Role switching and local API checks for demonstration | Row policies, column grants and staff-only functions |
| History | App-level append-only audit with category/search filters; a browser owner can still modify local storage | Triggers store actor snapshots with the transaction; Support reads one order, Admin reads all; application roles cannot edit the log |

The static app never calls the SQL functions, and the SQL example does not duplicate the frontend Phase 3–6 simulated payment/cancellation/refund tables. The single-session PGlite suite uses a test identity provider. A separate local PostgreSQL 17.12 experiment at `READ COMMITTED` verified overlapping checkout retries after commit and rollback, and progress for another customer. Hosted Supabase, concurrent quote edits, real payment processing, resistance to a database owner and production security sign-off remain outside this demo.

## 中文案例

**顾客点了确认，为什么实付仍是 $0？取消后退了一部分钱，为什么还能看见原实付？** 因为成交确认、收款事实、履约中止和退款执行是彼此独立的记录。A102 确认后锁定 $120 成交价但尚未收款；F831 实付 $150、中止取消并由 Admin 改批退回 $70 后，顾客仍可同时看到已付 $150、已退 $70、净实付 $80 与公开进度时间线，且看不到任何内部协商或改批理由。

我从一份游戏服务商城需求和已有的 Astro 展示模板起步。模板提供了技术基础、部分布局、样例商品和咨询入口。我负责调研服务、设计分类和规格、规划品牌与移动端交互，把价格疑问整理成带中文译名的核对表，交由业务方补充确认。业务方提供了部分定价信息。

我主导产品取舍与验收，与 AI 编程助手协作完成工程实现、数据库设计、重构和回归测试。Septem 使用虚构服务，将整单版本化报价、零元审批、部分收款与开工前冲正、Admin 例外开工、进行中中止取消、Support/Admin 分权退款改批与待核实重试、运营待办队列及白名单公开时间线做成可复现案例。这些规则来自多角色推演，尚未经过真实客服运营验证。

### 三分钟体验（A102 主线）

1. **顾客查看订单**　打开 DEMO → Customer → My Orders，找到 A102。$89 是已定价部分，另一项显示 TBD。
2. **客服补价（尚未锁定）**　切换 Support → Staff Orders，展开 A102，在空白单价框填入 31。核对草稿总额 $120，点击 Publish quote。
3. **顾客确认并锁单**　切回 Customer，在 A102 详情点击 Confirm Final Price，刷新后仍显示锁定、实付 $0.00，并在公开 **Order Timeline** 看到确认记录。对照[确认后的订单](docs/screenshots/septem-locked.jpg)。
4. **追溯操作**　切回 Support，展开同一订单的 Order history（支持类别筛选与检索），核对谁报了价、谁确认了这一版。Admin 可查看全站 **All activity**。

![客服可见的 A102 历史，包含顾客确认、客服报价与筛选工具](docs/screenshots/septem-history.jpg)

### 可选异常与运营体验

在 DEMO 面板点击 **Load Exception Scenarios** 可在 3 笔基础样例之外载入 3 笔带完整审计的异常单（随时可点 **Reset Demo Data** 恢复）：
- **D204**：已收 $50 / $149 且有待审收款更正，可体验 Admin 冲正或驳回更正后批准例外开工并补收 $99 尾款。
- **E519**：已付 $175 进行中且存在活跃取消申请（冻结推进与收款），可体验先记录中止进度再确认取消完成。
- **F831**：组合议价 `$150 + $0` 取消后有 $90 退款申请待审，可体验 Admin 改批 $70（保留原 $90）、撤销复批、待核实重试，并切回顾客端核对公开 **Order Timeline** 零内部泄露。

**验证范围**　静态站使用浏览器本地存储，所有角色切换、收款、冲正与退款均为本地虚构演示，不连接真实支付网关；顺序过期标签页会被拦截并提示刷新，但 `localStorage` 无原子锁，两个页面同时交错写入仍可能后写覆盖先写，本地 `requestId`/`operationId` 幂等不代表跨页数据库事务。独立 SQL 示例在 PGlite 中验证核心权限、原子结账、版本化报价审批与事务级审计（含无身份触发器显式 `42501` 拒绝与回滚，不含前端 Phase 3–6 收款/取消/退款表），未连接线上站点。另在本地 PostgreSQL 17.12 的 `READ COMMITTED` 下用独立连接验证了结账重试、回滚后接续和不同顾客互不等待的样例。并发报价、真实支付与生产安全验收不在本次演示范围内。

## Local setup

Use Node.js 24 and pnpm 10.34.9. No service credentials are needed.

```sh
pnpm install --frozen-lockfile
pnpm run check
pnpm dev
```

The unified check runs formatting checks, lint, TypeScript (`astro sync && tsc --noEmit`), business tests, PostgreSQL tests, catalog validation, build and category checks. Use `pnpm run test:pg` for the SQL suite alone. Run `pnpm run test:browser` after a build with Chrome installed (or set `BROWSER_CHANNEL=chromium` to launch Playwright's bundled Chromium, as configured in CI). For the Edge development run, set `BROWSER_CHANNEL=msedge` and `ASTRO_DEV=1` for that process.

### Local verification · 2026-12-29

| Evidence | Result |
| --- | --- |
| [Catalog](supabase/catalog.mjs) and [category checks](scripts/check-categories.mjs) | 23 categories · 25 fictional services · 24 searchable · 22 orderable |
| [Selection enumeration](src/lib/catalogSelections.mjs) | 87 orderable combinations · 66 fixed-price · 21 quoted |
| [Business tests](scripts/demo.test.mjs) / [PostgreSQL tests](scripts/postgres.test.mjs) | 78/78 and 28/28 |
| [Browser tests](scripts/storefront.browser.mjs) | Chrome static build 42/42 · Edge development server 42/42. Both use Chromium. |
| Static build and lint | 63 generated pages · Biome 112 files: 0 errors, 5 outstanding warnings |

## Credits

The starter supplied Astro, React, Tailwind, nanostores and parts of the layout. The brand emblem (`public/logo.svg`) and favicon (`public/favicon.svg`) are original hand-coded SVGs created by Reon, and the 3 homepage hero banners and 6 category night backdrops (`public/images/{heroes,bg}/*.webp`) are original night scenes generated with Gemini and compressed to WebP. **agy** wrote the remaining 34 fictional card/weapon/backdrop SVGs under `public/`. Screenshots show the local build with fictional accounts.

- [Solar by 480 Design](https://www.figma.com/community/file/1166831539721848736) via Iconify, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), styled for the interface.
- [Lucide](https://lucide.dev/license) by Lucide contributors, including Feather portions by Cole Bemis.
- [Orbitron](public/fonts/orbitron-OFL.txt) and [Rajdhani](public/fonts/rajdhani-OFL.txt) include local license files. Rubik is supplied through Fontsource (OFL-1.1).

模板提供了部分界面和技术基础。品牌 VII 印章（`logo.svg`）与浏览器图标（`favicon.svg`）为个人手写原创 SVG，首页 3 张主视觉与 6 张分类夜景背景为个人通过 Gemini 生成并压制的 WebP 原创场景；其余 34 份脱敏商品卡/武器卡/底图 SVG 由 agy 编写。字体和图标库的来源见上方清单。
