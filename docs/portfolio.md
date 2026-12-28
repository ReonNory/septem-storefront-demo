# Septem · Who approved the price, halt and refund? / 谁确认了价格、中止与退款？

[Walkthrough and local setup / 三分钟体验与运行方式](../README.md)

| Catalog / 目录 | Mobile / 移动端 |
| --- | --- |
| <img src="screenshots/septem-catalog.jpg" alt="Desktop storefront with service categories" width="720"> | <img src="screenshots/septem-mobile.jpg" alt="Mobile purchase bar with the $89 Clear Coaching option" width="190"> |

## A one-minute introduction

I took a coaching storefront from a template with an inquiry link to an interactive order lifecycle demo. My first decision was how to sell a service when part of its price is unknown. I split each booking into priced and unpriced lines, then designed versioned whole-order quoting, customer price locking, simulated split payments and pre-start reversals, halt-before-cancel workflows, role-separated refund approvals and a strictly whitelisted customer timeline. I led product and acceptance decisions and worked with AI coding assistants on implementation, refactoring and regression tests. You can replay both the 3-minute A102 flow and three audited exception scenarios in a browser, and run a separate PostgreSQL suite for the core checkout and quote transaction rules.

## 一分钟自述

我接手的是一个带咨询入口的展示模板。第一件要解决的事是，顾客挑了两项服务，其中一项暂时没有价格，能不能先下单？我把待报价和免费分开，让顾客先提交需求，客服一次性报出整单价格，顾客确认具体版本后锁定；在此基础上继续拆清了收款、履约、取消中止和退款审批四个独立维度，并补齐了运营待办队列和严控脱敏的顾客公开时间线。我负责目录、规格、交互、业务规则与验收，与 AI 编程助手协作完成实现、重构与测试。面试时可以直接在浏览器里切换角色演示，也可以单独运行 PostgreSQL 测试查看核心结账与报价事务。

## A102 · Quote to lock through three views

**1 · Staff draft / 客服草稿**　The customer sees $89 + TBD while Support prepares a $31 addition. A draft stays private until publication. 客服填入 31 后先看到整单 $120，顾客不会看到编辑中途的金额。

![Two service lines in the staff draft](screenshots/septem-draft.jpg)

**2 · Customer acceptance / 顾客确认**　Accepting version 1 locks both services, keeps amount paid at $0.00, and appends the milestone to the public Order Timeline. 顾客确认服务内容和价格。刷新后仍然锁定，实付与成交价分开展示。

![Customer order A102 after confirmation, with $120 total, $0 paid and public Order Timeline](screenshots/septem-locked.jpg)

**3 · Staff history / 操作追溯**　The console supports category and keyword filtering on per-order and Admin-wide history. The separate [SQL tests](../scripts/postgres.test.mjs) also verify that a staff member’s recorded role survives account deletion. 后台支持按类别和关键词检索单笔或全站审计；数据库测试另外验证了客服调岗、改名和删除账号后，历史仍能保留当时的身份。

![A102 history showing the customer confirmation above the earlier quote with audit filters](screenshots/septem-history.jpg)

## F831 · Operations queue, refund adjustment & customer timeline

**4 · Operations queue & four dimensions / 运营队列与四维概览**　Loading **DEMO → Load Exception Scenarios** populates live queue counts (quotes, payment corrections, partial balances, active cancellations and refund reviews) without discarding unsaved drafts when switching filters.

![Staff Orders Console showing Operations Queue counts and F831 four-dimension overview](screenshots/septem-queue.jpg)

**5 · Refund payout & whitelisted timeline / 退款执行与公开时间线**　After Admin adjusts Support's $90 refund request to $70 and records payout, the customer sees `Cancelled`, `Paid $150.00`, `Refunded $70.00`, `Net paid $80.00` and the chronological **Order Timeline** — while staff names, internal halt notes, original $90 requests and adjustment reasons never enter the customer view.

![Customer view of F831 showing cancelled status, $70 refund, $80 net paid and default-expanded Order Timeline](screenshots/septem-timeline.jpg)

## Interview questions / 面试问答

### What did you inherit? 哪些是模板提供的？

The starter had Astro pages, interface components, sample products and a contact link. I designed the service taxonomy, option combinations, pricing review process and full booking/exception rules. AI assistants helped implement, review, refactor and test the code. agy wrote the adaptation’s SVG icons.

模板提供了 Astro 页面、部分布局、样例商品与咨询入口。我调研服务、划分目录、定义规格，整理待确认的定价问题，并设计从选购、锁单到收款、取消和退款的完整规则与交互。我主导取舍和验收，AI 助手参与代码实现、复核、重构与测试。脱敏时的 SVG 图标由 agy 编写。

### Why ask for approval after a reduction? 为什么降价还要顾客确认？

An offer went from $150 to $180 to $175. The latest revision is $5 lower than the previous offer but $25 above the original. The [baseline calculation](../src/lib/trade.ts) preserves that distinction.

顾客下单时是 $150，客服先报 $180 又改为 $175。顾客没接受过 $180，所以仍要以 $150 为准。若同样的服务纯降至非零低价（例如 $140），则直接生效并通知；若纯降至全零，仍须 Admin 审批并由顾客确认当前版本。首次给 TBD 定价也需要顾客确认。

### What does zero mean? 实付为零就能开工吗？

A zero total needs Admin approval and owner confirmation of that version. Unknown historical receipts remain unverified. Neither case creates a fake payment record.

不能只看实付。普通订单还没收款时实付也为零。全零订单要有整单说明、当前版本审批和顾客确认，随后才能跳过 Paid 开工。旧订单若只有 Paid 标签却缺少收款证据，实付显示待核实，绝不按订单金额捏造收款流水。[查看订单视图](../src/lib/orderView.ts)

### How do you prevent over-refunds and role bypasses? 取消、减项与退款改批如何拆权防超退？

[Cancellation rules](../src/lib/cancellationWorkflow.ts) freeze quote edits, new receipts, new correction requests and fulfillment advancement while a cancellation request is active, require an explicit service halt before cancelling an in-progress order, and require Admin to resolve any existing pending payment corrections before formal cancellation closes. [Refund rules](../src/lib/refundWorkflow.ts) separate creation (Support) from approval/adjustment/revocation (Admin), enforce status-matched refund types (cancellation refunds only after formal cancellation; uncancelled active orders must keep net paid `> $0.00`), keep the original requested amount immutable, cap single-active requests using [pure decimal integer cents](../src/lib/money.ts) aligned with SQL's `$99,999,999.99` ceiling (`effective receipts − completed refunds`), lock execution to the active approval version, and block retries while an external payout outcome is `Pending Verification`.

取消申请活跃期间会同步冻结报价修改、新建收款、新建更正申请与履约推进，进行中订单必须先记录中止进度，且结案前须由 Admin 解决已有待处理收款更正（放行解冻避免死锁）。退款流程实行职责分离与类型状态矩阵：仅 Support 可建单，仅 Admin 可审批、调额、驳回或撤销审批；正式取消后才允许申请取消退款，未取消的未开工/进行中收费单禁止退至净实付归零（须保留 `> $0.00`）；改批永远保留原申请额并要求说明，执行只读取生效审批版本的锁定金额，外部结果不明时进入待核实并禁止重复打款，且全周期纯十进制整数美分校验（对齐 SQL `$99,999,999.99` 上限）禁止冲正导致实付跌破已退款。

### How do you keep internal notes out of the customer timeline? 如何保证顾客时间线完整且零内部泄露？

Both [order view shaping](../src/lib/orderView.ts), customer cancellation commands/replays and [public timeline derivation](../src/lib/publicTimeline.ts) build customer-facing payloads from an explicit whitelist rather than stripping keys ad hoc. Staff names/roles, `staff_note`, internal request records, `Other` quote notes, payment references, correction requests, exception-start reasons, internal halt/progress notes, original requested refund amounts, negotiation notes, approval adjustment/revocation reasons and verification notes are omitted before rendering. Unknown historical timestamps are emitted as `null` (`Time not recorded`) instead of borrowing `order.updated_at` so internal note edits never alter customer milestone dates — all covered by dedicated assertions in [demo.test.mjs](../scripts/demo.test.mjs) and [storefront.browser.mjs](../scripts/storefront.browser.mjs).

公开订单视图、顾客取消命令响应和时间线全部采用显式白名单派生，而不是临时删除黑名单字段。工作人员姓名/角色、内部备注、内部申请原文、报价 `Other` 说明、收款参考号与更正申请、例外开工原因、中止与结案内部理由、退款原申请额、协商依据、改批/撤销原因以及核实说明一律不进入公开数据；无审计历史里程碑统一输出 `Time not recorded` 而不借用 `order.updated_at`（防止改内部备注篡改顾客时间线），并由自动化单测与 390px 浏览器回归逐词扫描防回归。

### How do you handle retries? 提交两次会生成两张订单或重复记账吗？

In the [PostgreSQL checkout function](../supabase/schema.sql), retries match the customer and exact payload regardless of line order, and an injected failure after cart deletion verifies full rollback before retrying. In the static demo, [local checkout](../src/lib/ordersApi.ts) uses `requestId` + payload-hash replay (keeping fresh carts purchasable), and [payment](../src/lib/paymentWorkflow.ts), [cancellation](../src/lib/cancellationWorkflow.ts) and [refund](../src/lib/refundWorkflow.ts) workflows enforce cross-module `operationId` idempotency and reject parameter mismatches. Note that local browser idempotency relies on `localStorage` and sequential snapshot checks rather than cross-tab database transactions.

数据库结账测试在删除购物车行后主动注入异常，验证订单、明细、购物车和审计整体回滚，随后倒序重放返回同一笔订单。前端静态演示的本地结账采用 `requestId` 与载荷指纹幂等重放（新购物车仍可再购），收款、冲正、取消与退款工作流同样按跨模块唯一 `operationId` 做幂等重放与异参拦截；需要说明的是，本地幂等基于 `localStorage` 与顺序快照比对，不等同于跨标签页数据库事务。

### Which bugs changed your design? 哪些故障改变了实现？

A guest cart once merged twice after a partial save, so [cart activation](../src/lib/cartStore.ts) now writes role switch, merge and guest clear in one snapshot. A [hydration guard](../src/components/shop/useHydrated.ts) eliminated React #418 mismatches across independently hydrated Astro islands. In staff operations, switching filters originally unmounted cards and wiped drafts, so [StaffOrdersView](../src/components/shop/StaffOrdersView.tsx) hides non-matching cards via `hidden` and pairs with [draft guards](../src/components/shop/useDraftGuard.ts).

游客购物车曾因清理失败而重复合并，现改为单快照原子写入。多岛异步水合曾触发 React #418，统一通过 `useHydrated` 保持首帧一致。后台筛选曾卸载卡片导致报价草稿丢失，现改为 `hidden` 显隐保留草稿并配合刷新/切身份前提醒。

### What remains unproven? 目前不能证明什么？

The browser demo demonstrates full UI and rule flows locally using editable `localStorage` and fictional data; no real payment gateway is connected. Sequential stale-tab saves are rejected, but simultaneous interleaved writes from two tabs can still overwrite each other (last write wins) because `localStorage` has no atomic compare-and-swap lock and this demo intentionally omits write serialization. The PGlite suite exercises core SQL checkout, quote approval and audit rules in one local database session with simulated identities (without duplicating the frontend Phase 3–6 payment/cancellation/refund tables). A separate local PostgreSQL 17.12 multi-connection test verified overlapping checkout retries and rollbacks, but concurrent quote edits, hosted Supabase deployment, real payment processing, mobile physical devices, Safari/Firefox and live support operations remain unproven.

浏览器演示证明的是交互与本地规则闭环，数据存于本机可修改的 `localStorage`，不连接真实支付网关；顺序过期提交会被拦截提示刷新，但因 `localStorage` 无原子比较交换锁且本演示不引入写入串行化，两标签页同时交错写入仍存在后写覆盖风险。SQL 示例在本地 PGlite 验证核心结账、报价审批与事务审计，另在本地 PostgreSQL 17.12 测过多连接结账重试与回滚；并发报价、云端 Supabase 部署、真实支付、真机/非 Chromium 浏览器与一线运营效果仍未验证。
