# MYLawatan 项目知识速查

依据 2243b30a 工作区及本地历史计划整理。按问题查一节即可。以下是排查线索与回归场景，覆盖范围以当前代码和测试为准。历史计划不代表完成、验收或发布许可。来源文件位于原机 Docs/plans/，恢复后无需原文即可使用。

## 预约归属

订单项与预约时段的门店可能冲突。先看订单项，缺失才回退到时段。用跨店冲突和空关联两种数据验收。旧页面试点记录不能授权后续改版。

核对 `lib/vendor/__tests__/booking-scope.test.ts`

历史来源 `2026-07-31-2300-booking-outlet-consistency.md`、`2026-09-12-1324-customer-calendar-vendor-outlet-governance.md`、`2026-10-06-2231-vendor-outlet-customer-integration.md`、`2026-12-11-2330-vendor-outlet-workflow-and-bug-fixes.md`、`2026-12-13-1955-vendor-outlet-liquid-glass.md`

## 门店交易

变体接口将默认项、变体与本店库存一起提交。测试同时修改名称、默认项和数量，若库存已有预留且新数量过低，应返回 409，三项原值均保留。负价差只有在最终基础价和有效门店报价均不为负时才允许。核对 `supabase/migrations/20261222234500_vendor_transaction_integrity.sql`。

商家聚合页能展示商品，不代表任意门店都能卖。沿库存、报价、结算追踪所选门店，用同一商品在两店不同报价验证。

核对 `supabase/migrations/__tests__/20260910114500_fix_multi_outlet_checkout.test.ts`

商品编辑只提交改动过的字段。库存输入的是可售量，保存时加回已预留数量，并带上打开页面时的数量做比对，不一致返回 409。回归：预留 3 件时输入 30，库存应为 33；期间卖出一件，再保存应被拒绝。时段的可用或满额由容量与预约数推导，容量不能低于已预约数。核对 `app/api/vendors/[vendorId]/products/[productId]/__tests__/route.test.ts`、`app/api/vendors/[vendorId]/slots/[slotId]/__tests__/route.test.ts`

订单取消或退款后，未完成的商品行可能仍是 `pending`。给商家显示、统计和筛选时用 `lib/orders/fulfilment-status.ts`，一律视为已取消。核对 `lib/orders/__tests__/fulfilment-status.test.ts`

`outlets` 与 `vendors` 之间有两条外键，PostgREST 关联查询必须写明外键名，否则请求失败。核对 `lib/supabase/__tests__/ambiguous-embed.contract.test.ts`

历史来源 `2026-07-31-2305-outlet-aware-inventory-upsert.md`、`2026-08-05-vendor-outlet-commerce-boundary.md`、`2026-08-16-1803-single-outlet-commerce-flow.md`、`2026-09-12-1911-fix-vendor-product-permissions-and-outlet-modal.md`

## 免费公共路线

0 元、无需预订的文化、自然、冒险类地点是免费公共路线，不是定价错误。顾客页显示免费且没有购买入口。新建商品最低 RM0.01，编辑时只有原本 0 元的项目可以保持 0 元，前端和服务器都要检查。

回归场景：免费路线改文字后仍是 0 元，收费商品改成 0 元返回 422。

核对 `lib/customer/category-details.ts`、`app/api/vendors/[vendorId]/products/[productId]/__tests__/route.test.ts`

## 优惠券

Browse Deals 只展示已发布、在有效期内且可领取的平台券。My Vouchers 保留全部来源的已领券。商家券从商家或门店详情领取。只有全局 Super Admin 可以管理平台券。侧栏和快捷搜索在已有 Events 入口的同一分区独立显示 Platform vouchers（`/admin/platform-vouchers`），不新增可分配权限。回归时确认普通 Staff 看不到入口，Super Admin 打开新建表单只读取列表、不发布。核对 `lib/staff-permissions/__tests__/navigation.test.ts` 和 `app/admin/promotion-campaigns/__tests__/page.test.tsx`。草稿不开放领取，发布后锁定优惠条件。核对 `app/api/admin/platform-vouchers/route.test.ts` 和 `app/customer/vouchers/__tests__/page.render.test.tsx`。

百分比折扣统一用整数 sen 和基点计算，RM14.50 的 15% 应减 RM2.18。核对 `lib/vouchers/platform.test.ts`。平台券每单限一张，必须保留正数应付金额。每单封顶金额乘以总数量是最大补贴承诺。订单按商品行金额分摊到分，商家按折前金额结算。回归用 RM100 订单配 RM10 平台券，重复预留、失败释放、重新付款和重复冲回均应保持单次效果。核对 `tests/integration/platform-vouchers.sql` 的回滚测试。

店主审核使用 approve / reject，平台审核使用 approved / rejected。店主审批须携带页面展示的 updated_at，若提交前条款已修改则返回 409。店主决定、历史和审计必须原子提交。重复审核不得新增历史或触发平台通知。跨渠道用量无法确认时验券接口返回 503，不能只统计线上核销。核对 `app/api/vendors/[vendorId]/vouchers/__tests__/moderation-route.test.ts` 和 `app/api/vouchers/validate/__tests__/route.test.ts`。

把审批状态和商品适用范围分开核对。门店自有商品与有有效报价的共享商品分别测试，停用报价和其他门店报价不能作为适用依据。

核对 `lib/vendor/__tests__/voucher-scope.test.ts`

历史来源 `2026-09-12-1509-two-stage-voucher-approval.md`、`2026-09-12-outlet-manager-voucher-scope.md`、`2026-09-25-0058-scoped-voucher-checkout.md`

## 活动员工

区分邀请、审批、恢复与实际扫码权限。核对摊位绑定，测试其他摊位和非扫码接口拒绝访问。新增接口不能沿用全店员工权限假设。

核对 `app/api/__tests__/event-staff-access.contract.test.ts`

历史来源 `2026-11-17-1504-event-staff-approval-and-restore.md`、`2026-11-17-1620-event-staff-per-stall-links.md`

## 入场票

分开验证单次、团体、多次入场和旧票缺少策略的场景。检查生效日期、剩余次数及历史记录，不从有二维码推断可入场。

核对 `lib/tickets/__tests__/product-ticket-policy.test.ts`

历史来源 `2026-09-13-0900-multi-entry-ticket-policy.md`、`2026-10-06-1835-booking-ticket-full-flow-testing.md`、`2026-11-06-1719-food-ticket-eligibility.md`、`2026-11-08-1623-instant-admission-ticket-qr.md`、`2026-11-08-1912-instant-admission-scan-history.md`、`2026-11-08-2016-future-entry-pass-qr-repair.md`

## 食品交付

分别检查备餐、待取和实际交付。扫码时验证令牌、门店与活动范围，核对原子履约结果，重复扫描不能二次交付。

核对 `app/api/vendors/[vendorId]/scanner/fulfil-food-order/__tests__/route.test.ts`

历史来源 `2026-09-21-1609-complete-ticket-and-food-fulfilment-flow.md`、`2026-10-07-0143-event-pickup-slot-scan-validation.md`、`2026-11-07-2336-food-scan-history-and-event-scope.md`

## 取货码

零售与活动取货要核对码的用途。实际解码 PNG 并比对短码，接口拒绝取货时检查可重试状态和旧码是否消失。

一个订单只有一个订单码（`O-`），覆盖餐食、商品和门票，各门店只看到自己那份。例外：同一门店既要交这个订单的餐食或商品、又有它的门票时，门票保留自己的 `T-` 码，不让店员替顾客选；门店停用或商家不可扫订单码时，门票也保留 `T-` 码（它仍能进场）。订单页和扫码端的商品判断必须用同一个函数（`lib/checkout/order-code-coverage.ts`）。订单码扫门票时，退款判断与核销接口相同（退款被拒后仍可进场），进不了场时返回与单独扫票相同的原因，不能返回“没东西可领”。订单码扫门票的放行条件和核销接口与单独扫 `T-` 码一致；活动取货仍用 `E-` 码。回归：不同门店、同一门店、停用门店、未到时间、票未生效、时段已删除、过期、用完、退款中、退款被拒、游客订单。

核对 `app/customer/orders/[id]/__tests__/order-pickup-qr-codes.test.tsx`、`app/api/vendors/[vendorId]/scanner/__tests__/resolve-order-pass.test.ts`

历史来源 `2026-09-24-2305-order-data-system-testing.md`、`2026-11-08-0053-retail-pickup-short-code.md`、`2026-11-08-1131-event-pickup-short-code-unification.md`

## 购物车与未读数

顾客账号对 `cart_items` 只有读取权限。改数量、删除和清空由服务端以 service client 写入，且必须限定在已验证用户自己的 `cart_id`。回归：用顾客权限写入会被数据库拒绝，接口仍须成功。核对 `app/api/customer/cart/__tests__/route.test.ts`

`get_chat_unread_count()` 以 SECURITY DEFINER 运行，范围由函数自身限定为调用者。super admin 须通过 `has_staff_permission()`（含双重验证）才计入全部对话。核对 `supabase/migrations/20261224120500_vendor_read_indexes_and_unread_count.sql`

## 支付与退款

区分退款失败与处理结果未知。活动推广回调结果未知时不能盲目退款，失败不能记为成功。分别验证重试和定时补偿，避免重复退款。

核对 `app/api/stripe/webhook/__tests__/event-promotion.test.ts`、`app/api/cron/process-event-refunds/__tests__/route.test.ts`

退款处于待审、已批准或已处理时，签到、交付与批量操作全部暂停，只有被拒绝的退款会解除暂停。核对 `lib/orders/active-refund.ts`、`app/api/vendors/[vendorId]/orders/[orderItemId]/fulfil/__tests__/route.test.ts`

顾客取货后仍可申请退款。Admin 退款页面须列出已取走或已使用的项目（`fulfil_status='fulfilled'` 或 booking 有 `check_in_at`），批准时服务器要求至少 5 个字的原因，否则返回 `COLLECTED_REFUND_NOTE_REQUIRED`；活动项目仍由 `claim_event_refund_review` 处理。回归：已取货订单不带原因批准返回 422，钱不动。核对 `lib/admin/__tests__/refund-collection.test.ts`、`app/api/admin/refunds/[refundId]/__tests__/wallet-route.test.ts`

历史来源 `2026-10-08-0128-refund-webhook-cron-tests.md`、`2026-11-14-1530-event-promotion-checkout-refund-safety.md`

## 仪表盘

数据为空先查演示与真实交易口径，再查筛选与订阅。按商家限定实时事件，同一订单的突发更新合并刷新，隐藏标签页检查轮询。

核对 `lib/vendor/dashboard-metrics.ts`、`components/vendor/__tests__/dashboard-realtime.test.tsx`

商家销售额取折扣后的结算额，平台券由平台补贴的部分仍算商家收入。商家自己的券只由该商家承担，按券的门店和商品范围扣到商品行，不影响同一订单的其他商家。每行结算额存在 `order_settlements.line_gross_sen`。仪表盘、数据分析与订单页共用 `lib/vendor/dashboard-metrics.ts`，订单页另列商品原价小计，且不返回整张订单的金额。回归：原价 RM10、结算 RM9 的跨商家订单，三处都应显示 RM9。读取可能超过 1000 行的数据用 `lib/supabase/read-all.ts` 分页。核对 `app/api/vendors/[vendorId]/orders/__tests__/route.test.ts`、`lib/vendor/__tests__/dashboard-metrics.test.ts`

商家没有整张订单行的读取权限：`orders` 只给下单者和有 `admin.orders.read` 的员工读。商家端需要订单号等字段时，先校验归属，再用 server client 只取需要的字段。取消活动预订时，若锁到订单后已没有待取项目（刚被扫码取走），不得退款或发取消通知。回归：扫码和取消并发，已取货订单不产生退款。核对 `supabase/migrations/20261226000600_seller_order_reads_and_cancel_race.sql`、`app/api/vendor/settlements/__tests__/route.test.ts`。

“全选符合筛选条件的项目”必须跟页面列表用同一套筛选：预订和优惠券直接分页调用列表函数（`vendor_booking_page`、`vendor_voucher_page`），不另写一套过滤。共享体验（`products.outlet_id` 为空）在有 offer 的每个分店都能开时段。回归：筛选单一分店后批量签到，不得动到其他分店；核对 `app/api/vendors/[vendorId]/batch/__tests__/route.test.ts`。

历史来源 `2026-11-05-2122-vendor-dashboard-all-data.md`、`2026-11-14-1107-narrow-realtime-subscriptions.md`

订单页的 Completed 只列出该商家全部未取消商品都已交付的订单，列表、数量和销售额用同一口径。回归：同一订单交付一件、另一件待处理时，只出现在 Needs attention。核对 `app/api/vendors/[vendorId]/orders/__tests__/route.test.ts`

## 管理后台菜单

数据库会给每位 Admin 列出部分没有授权的模块。`/api/auth/me` 只返回当前账号有权限的模块，Overview 例外，因为它自行过滤各队列。隐藏入口不是授权，接口仍各自检查权限。Dashboard 不显示无权查看的队列，“暂时无法使用”只用于真实故障。回归：没有 `admin.refunds.manage` 的 Admin 看不到 Refunds。核对 `app/api/auth/me/__tests__/route.test.ts`

## 媒体清理

候选不等于可删除。默认预演，核对认领令牌和商家目录边界，越界路径不能删除。

核对 `app/api/cron/purge-vendor-media/__tests__/route.test.ts`

历史来源 `2026-11-14-1610-vendor-media-upload-cleanup.md`

## 迁移历史

本地时间戳与远端登记版本可能不同。先比对规范迁移历史、实际结构与权限。历史修复步骤不能直接重放，离线测试不能证明线上已同步。

核对 `supabase/migrations/__tests__/canonical-history.test.ts`

历史来源 `2026-10-04-2129-fix-canonical-migration-history-ci.md`、`2026-11-06-2301-supabase-migration-history-alignment.md`

## Release rules added by the pre-launch pass (2026-12)

- A mounted vendor wallet is scoped to its authenticated owner: switching accounts must immediately discard the previous owner's ledger, balances, form state, and pending withdrawal request ID. An unknown TNG payout attempt (`TNG_PAYOUT_RESULT_UNKNOWN`) keeps reserved funds locked; admin reconciliation cannot mark it failed or unlock it without a verified terminal provider event. Regressions: `app/vendor/wallet/__tests__/vendor-wallet-edge-cases.test.tsx`, `app/api/admin/withdrawals/[id]/reconcile-payout/__tests__/route.test.ts`, `supabase/migrations/__tests__/20261228212744_block_unknown_tng_payout_reconciliation.test.ts`.
- A late Stripe top-up session response after cancel must not restore a checkout URL or the owner's single active slot, but its exact session remains queued until Stripe confirms expiry or a matching paid event credits it idempotently. Regression paths: `lib/wallet/__tests__/topup-operations.test.ts`, `app/api/stripe/webhook/__tests__/wallet-topup-terminal-recovery.test.ts`, `app/api/cron/reconcile-wallet-topups/__tests__/route.test.ts`, and `supabase/migrations/__tests__/20261228212830_reconcile_late_terminal_topup_sessions.test.ts`.
- A shop owner has two bells. A withdrawal step (submitted, approved, rejected, paid, failed) writes an owner-only `vendor_wallet` notice for the shop bell and keeps the customer notice; only the existing withdrawal mail is sent. Test: `lib/payouts/__tests__/notify-vendor.test.ts`.
- Buy X get Y counts paid and free pieces together (`quantity / (buy + free)`), in both `backend/core/helpers.ts` and the checkout quote in SQL. Change both together.
- English dates are day-month-year on every screen (`displayDateLocale` in `lib/i18n/format.ts`, `adminDateLocale` in `lib/admin/date.ts`).
- When the chat model cannot write an answer (error or daily quota) but the article search worked, the customer gets the closest help article plus the ticket offer, never "I couldn't answer that". Test: `lib/chatbot/__tests__/answer.test.ts`.
- A 409 from a session refresh means another request is refreshing it, not that the session ended. Every cookie-holding Supabase client (browser, server, proxy) must use `createAuthAwareFetch` (`lib/supabase/auth-fetch.ts`), or parallel requests sign the user out. Test: `lib/supabase/__tests__/refresh-conflict.test.ts`.
- Event sales have no outlet. The owner's dashboard and analytics totals include them (shown as "Event sales"); outlet figures, an outlet filter and outlet managers never do. Test: `lib/vendor/__tests__/dashboard-sales-mode.test.ts`.
- A booking slot's own price (`priceOverride`) may be set by the owner and by the outlet manager assigned to that outlet, who already keeps its normal prices. It stays limited to assigned outlets, and confirmed bookings keep their price. Regression: a manager pricing a slot at another outlet gets 403 and nothing is saved. Test: `app/api/vendors/[vendorId]/__tests__/prelaunch-security-audit.test.ts` (P0-6), `app/api/vendors/[vendorId]/slots/[slotId]/__tests__/route.test.ts`. The slot list shows this price and `components/vendor/slot-price-dialog.tsx` changes it; an empty price means the listing's normal price again (`priceOverride: null`), and only open or full slots offer the change. Test: `components/vendor/__tests__/slot-price-dialog.test.ts`.
- Event stalls (registration, event stock, pickup slots, withdraw) belong to the vendor owner only. Outlet managers are refused by both the API and the database, because withdrawing a stall refunds every customer. Regression: a manager calling `close_campaign_registration` gets `forbidden`. Test: `app/api/__tests__/event-stall-owner-only.contract.test.ts`, `supabase/migrations/__tests__/event-stalls-owner-only.test.ts`.
- Managing an outlet grants nothing at events. Only the owner sees reservations; scanning or collecting one needs the owner or staff approved for that stall, a manager included (`refuseEventPickup` in `lib/events/event-pickup-access.ts`). Test: `app/api/vendors/[vendorId]/scanner/__tests__/event-manager-scope.test.ts`.
- A request never waits for SMTP: queued mail is sent after the response (`dispatchQueuedEmail` in `lib/email/events.ts`). The database allows only two sends at once, so the sender keeps claiming until the queue is empty (bounded). Test: `lib/email/__tests__/dispatch-after-response.test.ts`.
- A rejection, change request or information request needs one of six reason categories and at least 10 characters; the owner sees both. Categories live in `lib/validation/review-reasons.ts` and in the database checks: change both together. Rows without a chosen category are stored as `other`. Test: `lib/validation/__tests__/review-reasons.test.ts`.
- Both review queues show the oldest submission first, counted from the last change. More than two days is Overdue; an application waiting for the owner's information is not counted as waiting. A ticked catalogue item that changes is unticked, so a batch never approves an unseen version.
- `content_reviews` is written only by the review functions, and each row must point to an existing item.
- Only an approved vendor can create outlets, listings or vouchers; the first outlet of an application is the exception. Database triggers check it too, so a new create path must expect `VENDOR_NOT_APPROVED`.
- `outlets.badge_slugs` is the list customers see and is calculated from `outlet_badges`. Write a new choice to `badge_slugs` as before; it waits for `/admin/catalogue/badges`, at most three per outlet. The review version changes when a waiting badge is switched on or off.
- One account owns one vendor, whatever its status; a rejected owner, event vendors included, sends new documents for the same application. `/api/vendors` and the four database functions that create a vendor all check it, and those functions take the same `register_vendor` lock per account.
- Of an outlet's own details, a manager changes only the operating hours; the welcome message and AI drafts of the outlet page are for the owner.
- A manager can have several outlets of one vendor. Every manager request names its outlet, and the voucher trigger checks the current assignment again: send `vendor_submitted_by` together with `vendor_submitted_at` when a manager edits a voucher. Price, stock and price rules of a listing sold at several of their outlets need `outletId` too (`needsOutletChoice`), or the request gets `OUTLET_REQUIRED`.
- A voucher without an owner decision for 7 days returns to `draft`, and its manager can send it again. Hostinger must run `node scripts/run-event-cron.mjs unanswered-vouchers` every hour.
- `ai_generation_logs` keeps who asked, where, the model, the result and whether the draft was applied. Never store the prompt or the draft there. All Gemini text calls use `GEMINI_TEXT_MODEL` in `lib/ai/models.ts`.
- Text, photos, category or type changes to an approved listing wait in `product_versions` while customers see the live version; price and stock publish at once, and so do edits of a routine listing (`isRoutineListing`). The decision applies only to the version the reviewer opened. Write an update only through `save_product_version` and `withdraw_product_version`, which check the person's outlets again.
- Similar listings are a hint and never block a decision. The 0.6 limit is `SIMILAR_LISTING_THRESHOLD`; `scripts/evaluate-similar-listings.mjs` measures it, and no limit reached 80% precision.
- `/admin/reports/management` calculates its four reports from the source rows. Submission times come from the `submitted` rows in `content_reviews`, so older decisions are shown as untimed.
- Every vendor AI writing route shares one limit of 30 requests in 10 minutes per user (`reserveAiQuota`, scope `vendor-content`). A new writing route must use the same counter.
- An owner can cancel a pending manager invitation; the update is conditional on `pending`, so a cancel and an accept can never both succeed. Test: `app/api/vendors/[vendorId]/outlet-manager-invitations/[invitationId]/__tests__/route.test.ts`.
