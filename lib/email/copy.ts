import { isAppLocale, type AppLocale } from '@/lib/i18n/locale';

/** Transactional copy is local and fixed; recipient data never enters a translation API. */
export function emailLocale(value?: unknown): AppLocale { return isAppLocale(value) ? value : 'en'; }

const labels = {
  en: {
    greeting: 'Hi', there: 'there', amount: 'Amount', reference: 'Reference', time: 'Time', reason: 'Details',
    summary: 'Review summary', vendor: 'Vendor', recommendation: 'Recommendation', event: 'Event', venue: 'Venue', dates: 'Dates',
    viewOrder: 'View your order', viewVendor: 'View in Vendor Portal', viewApplication: 'View your vendor application', viewEvent: 'View event arrangements',
    vendorApprovedLoginHint: 'Sign in with your existing MYLawatan email and password. No separate account is needed, and your customer account stays active.',
    vendorSuspendedHint: 'Customers cannot see your shop or order from it for now. When this is fixed, or if you need help, contact support@mylawatan.my.',
    vendorApplicationCustomerActive: 'Your MYLawatan customer account remains active while you update your application.',
    privateLink: 'Private link, valid for 7 days and usable once.', malaysiaTime: 'Malaysia time',
    automated: 'This is an automated message. Never reply with passwords or identity documents.',
    support: 'For questions, please contact support@mylawatan.my. Never reply with passwords or identity documents.',
    transaction: 'Your transaction has been updated in MYLawatan.', account: 'Your MYLawatan account status has been updated.',
    vendorUpdate: 'There is an important update for', recommended: 'Your recommendation has been approved.',
    reachOut: 'Great find! We will reach out to the vendor soon.', viewRecommendations: 'You can view your recommendations in MYLawatan.',
    openWallet: 'Complete payout setup', openWalletView: 'Open wallet',
    payoutSetupAction: 'Your approved withdrawal cannot be transferred yet because your payout account setup is incomplete or disabled. Open your wallet page to finish setup so we can complete your payout.',
    security: 'MYLawatan KYC security alert', count: 'Count', reviewSecurity: 'Review KYC security status',
    securityGuidance: 'Sign in and verify your authenticator to review. Never reply with passwords or identity documents.',
    withdrawalReviewNotice: 'A withdrawal approval task is waiting in the protected Admin workspace. Sign in and verify your staff account to review it.',
    reviewWithdrawals: 'Open withdrawal approvals',
    approval: 'Your event participation is approved', yes: 'Yes', no: 'No', notSet: 'Not set',
    receipt: 'Order Receipt', receiptSubject: 'Your MYLawatan Order Receipt', confirmed: 'Order confirmed!',
    receiptIntro: "Thank you for your order. Your receipt is attached as a PDF. Here's a summary:",
    pickupQrTitle: 'Pickup QR code', pickupQrInstructions: 'Show this QR code to the merchant when collecting your order.',
    eventPickupQrInstructions: 'Show this QR code to the event vendor during the pickup date and time shown.',
    retailPickupQrInstructions: 'Show this code to the merchant to collect all quantities listed below in one pickup. Keep it private.',
    foodDineIn: 'Dine in', foodTakeaway: 'Takeaway', qrImageAlt: 'Pickup QR code',
    activity: 'Activity', variant: 'Variant', quantity: 'Qty', unitPrice: 'Unit Price', subtotal: 'Subtotal', discount: 'Discount', total: 'Total',
    orderId: 'Order number', date: 'Date', payment: 'Payment', customer: 'Customer', standard: 'Standard', guest: 'Guest',
    thanks: 'Thank you for choosing MYLawatan Malaysia!', questions: 'For support, contact us at support@mylawatan.my',
    seeYou: 'See you in Malaysia! 🌴', inviteAction: 'Complete vendor sign-up', inviteNote: 'Use the secure link below to continue.',
  },
  'zh-CN': {
    greeting: '您好', there: '用户', amount: '金额', reference: '参考编号', time: '时间', reason: '详情',
    summary: '审核说明', vendor: '商家', recommendation: '推荐商家', event: '活动', venue: '地点', dates: '日期',
    viewOrder: '查看订单', viewVendor: '查看商家后台', viewApplication: '查看您的商家申请', viewEvent: '查看活动安排',
    vendorApprovedLoginHint: '请使用您现有的 MYLawatan 邮箱和密码登录。无需单独账号，您的顾客账号仍可正常使用。',
    vendorSuspendedHint: '顾客目前看不到您的店铺，也无法下单。处理好之后，或需要协助时，请联系 support@mylawatan.my。',
    vendorApplicationCustomerActive: '在您更新申请期间，您的 MYLawatan 顾客账号仍保持可用。',
    privateLink: '私人链接，有效期为 7 天，仅可使用一次。', malaysiaTime: '马来西亚时间',
    automated: '此邮件由系统自动发送，请勿回复密码或身份证明文件。',
    support: '如有疑问，请联系 support@mylawatan.my。请勿回复密码或身份证明文件。',
    transaction: '您的交易状态已更新。', account: '您的 MYLawatan 账户状态已更新。',
    vendorUpdate: '以下商家有重要更新', recommended: '您的推荐已获批准。',
    reachOut: '感谢您的推荐！我们将尽快联系商家。', viewRecommendations: '您可以在 MYLawatan 查看自己的推荐。',
    openWallet: '前往完善收款设置', openWalletView: '打开钱包',
    payoutSetupAction: '您的提现已获批准，但因收款账户尚未完善或未启用，暂时无法完成打款。请前往钱包页面完善收款设置，以便我们为您完成打款。',
    security: 'MYLawatan KYC 安全警报', count: '数量', reviewSecurity: '查看 KYC 安全状态',
    securityGuidance: '请登录并通过身份验证器验证后查看。请勿回复密码或身份证明文件。',
    withdrawalReviewNotice: '受保护的 Admin 工作区有一项提现审核任务待处理。请登录并验证员工账号后查看。',
    reviewWithdrawals: '打开提现审批',
    approval: '您的活动参与申请已获批准', yes: '是', no: '否', notSet: '未设置',
    receipt: '订单收据', receiptSubject: '您的 MYLawatan 订单收据', confirmed: '订单已确认！',
    receiptIntro: '感谢您的订购。PDF 收据已随邮件附上，以下是订单摘要：',
    pickupQrTitle: '领取二维码', pickupQrInstructions: '领取订单时，请向商家出示此二维码。',
    eventPickupQrInstructions: '请在显示的活动取货日期和时段，向活动商家出示此二维码。',
    retailPickupQrInstructions: '领取商品时向商家出示此码，一次领取下方所列全部数量。请勿分享。',
    foodDineIn: '堂食', foodTakeaway: '打包', qrImageAlt: '领取二维码',
    activity: '项目', variant: '规格', quantity: '数量', unitPrice: '单价', subtotal: '小计', discount: '折扣', total: '总额',
    orderId: '订单编号', date: '日期', payment: '付款方式', customer: '顾客', standard: '标准', guest: '访客',
    thanks: '感谢您选择 MYLawatan Malaysia！', questions: '如需帮助，请联系 support@mylawatan.my',
    seeYou: '期待在马来西亚与您相见！', inviteAction: '完成商家注册', inviteNote: '请使用下方的安全链接继续。',
  },
  ms: {
    greeting: 'Salam', there: 'pengguna', amount: 'Amaun', reference: 'Rujukan', time: 'Masa', reason: 'Butiran',
    summary: 'Ringkasan semakan', vendor: 'Peniaga', recommendation: 'Cadangan', event: 'Acara', venue: 'Lokasi', dates: 'Tarikh',
    viewOrder: 'Lihat pesanan', viewVendor: 'Lihat Portal Peniaga', viewApplication: 'Lihat permohonan peniaga anda', viewEvent: 'Lihat aturan acara',
    vendorApprovedLoginHint: 'Log masuk menggunakan e-mel dan kata laluan MYLawatan sedia ada anda. Tiada akaun berasingan diperlukan, dan akaun pelanggan anda kekal aktif.',
    vendorSuspendedHint: 'Buat masa ini pelanggan tidak dapat melihat kedai anda atau membuat pesanan. Setelah perkara ini diselesaikan, atau jika anda perlukan bantuan, hubungi support@mylawatan.my.',
    vendorApplicationCustomerActive: 'Akaun pelanggan MYLawatan anda kekal aktif semasa anda mengemas kini permohonan anda.',
    privateLink: 'Pautan peribadi, sah selama 7 hari dan hanya boleh digunakan sekali.', malaysiaTime: 'waktu Malaysia',
    automated: 'Ini ialah mesej automatik. Jangan balas dengan kata laluan atau dokumen pengenalan.',
    support: 'Untuk pertanyaan, hubungi support@mylawatan.my. Jangan balas dengan kata laluan atau dokumen pengenalan.',
    transaction: 'Status transaksi anda telah dikemas kini.', account: 'Status akaun MYLawatan anda telah dikemas kini.',
    vendorUpdate: 'Terdapat kemas kini penting untuk', recommended: 'Cadangan anda telah diluluskan.',
    reachOut: 'Terima kasih atas cadangan anda! Kami akan menghubungi peniaga tidak lama lagi.', viewRecommendations: 'Anda boleh melihat cadangan anda dalam MYLawatan.',
    openWallet: 'Lengkapkan tetapan bayaran', openWalletView: 'Buka dompet',
    payoutSetupAction: 'Pengeluaran anda telah diluluskan tetapi tidak dapat dipindahkan lagi kerana tetapan akaun bayaran anda belum lengkap atau dinyahaktifkan. Buka halaman dompet anda untuk melengkapkan tetapan supaya kami dapat menyelesaikan bayaran anda.',
    security: 'Amaran keselamatan KYC MYLawatan', count: 'Bilangan', reviewSecurity: 'Semak status keselamatan KYC',
    securityGuidance: 'Log masuk dan sahkan pengesah anda untuk menyemak. Jangan balas dengan kata laluan atau dokumen pengenalan.',
    withdrawalReviewNotice: 'Terdapat tugasan kelulusan pengeluaran dalam ruang Admin yang dilindungi. Log masuk dan sahkan akaun kakitangan anda untuk menyemaknya.',
    reviewWithdrawals: 'Buka kelulusan pengeluaran',
    approval: 'Penyertaan acara anda diluluskan', yes: 'Ya', no: 'Tidak', notSet: 'Belum ditetapkan',
    receipt: 'Resit Pesanan', receiptSubject: 'Resit Pesanan MYLawatan Anda', confirmed: 'Pesanan disahkan!',
    receiptIntro: 'Terima kasih atas pesanan anda. Resit PDF dilampirkan. Berikut ialah ringkasannya:',
    pickupQrTitle: 'Kod QR pengambilan', pickupQrInstructions: 'Tunjukkan kod QR ini kepada peniaga semasa mengambil pesanan.',
    eventPickupQrInstructions: 'Tunjukkan kod QR ini kepada peniaga acara pada tarikh dan masa pengambilan yang tertera.',
    retailPickupQrInstructions: 'Tunjukkan kod ini kepada peniaga untuk mengambil semua kuantiti yang disenaraikan di bawah sekali gus. Jangan kongsikan kod ini.',
    foodDineIn: 'Makan di sini', foodTakeaway: 'Bawa pulang', qrImageAlt: 'Kod QR pengambilan',
    activity: 'Aktiviti', variant: 'Varian', quantity: 'Kuantiti', unitPrice: 'Harga Seunit', subtotal: 'Subjumlah', discount: 'Diskaun', total: 'Jumlah',
    orderId: 'Nombor Pesanan', date: 'Tarikh', payment: 'Kaedah Bayaran', customer: 'Pelanggan', standard: 'Standard', guest: 'Tetamu',
    thanks: 'Terima kasih kerana memilih MYLawatan Malaysia!', questions: 'Untuk sokongan, hubungi support@mylawatan.my',
    seeYou: 'Jumpa anda di Malaysia!', inviteAction: 'Lengkapkan pendaftaran peniaga', inviteNote: 'Gunakan pautan selamat di bawah untuk meneruskan.',
  },
} satisfies Record<AppLocale, Record<string, string>>;

export function emailCopy(locale?: unknown) { return labels[emailLocale(locale)]; }
export function vendorInviteCopy(name: string, locale?: unknown, event = false, brand = 'MYLawatan') {
  const selected = emailLocale(locale);
  if (selected === 'zh-CN') return {
    subject: event ? `邀请 ${name} 成为活动商家` : `完成 ${name} 的商家入驻`,
    introduction: event ? `${name} 已获邀成为 ${brand} 的活动合作商家。` : `${name} 已获邀完成商家入驻。`,
    action: event ? '在此完成活动商家注册' : '在此完成商家注册', dashboard: '访问商家后台',
  };
  if (selected === 'ms') return {
    subject: event ? `Jemputan untuk ${name} menjadi peniaga acara` : `Lengkapkan pendaftaran peniaga ${name}`,
    introduction: event ? `${name} dijemput menyertai ${brand} sebagai rakan acara.` : `${name} dijemput melengkapkan pendaftaran peniaga.`,
    action: event ? 'Lengkapkan pendaftaran peniaga acara di sini' : 'Lengkapkan pendaftaran peniaga di sini', dashboard: 'Lawati papan pemuka peniaga',
  };
  return {
    subject: event ? `You're invited to sell at events as ${name}` : `Complete ${name} vendor onboarding`,
    introduction: event ? `${name} has been invited to join ${brand} as an event partner.` : 'Your business has been invited to complete vendor onboarding.',
    action: event ? 'Complete your event vendor sign-up here' : 'Complete your vendor sign-up here', dashboard: 'Visit your vendor dashboard',
  };
}
export function emailDate(value: string, locale?: unknown): string {
  const selected = emailLocale(locale);
  return new Date(value).toLocaleDateString(selected === 'en' ? 'en-MY' : selected === 'ms' ? 'ms-MY' : 'zh-CN', {
    timeZone: 'Asia/Kuala_Lumpur', dateStyle: 'medium',
  });
}

export function emailTime(value: string, locale?: unknown): string {
  const selected = emailLocale(locale);
  return new Date(value).toLocaleString(selected === 'en' ? 'en-MY' : selected === 'ms' ? 'ms-MY' : 'zh-CN', {
    timeZone: 'Asia/Kuala_Lumpur', dateStyle: 'medium', timeStyle: 'short',
  });
}

export function emailPaymentMethod(method: string, locale?: unknown): string {
  const selected = emailLocale(locale);
  const methods: Record<string, readonly [string, string, string]> = {
    stripe_card: ['Card (Stripe)', '银行卡（Stripe）', 'Kad (Stripe)'],
    wallet: ['Wallet', '钱包', 'Dompet'], wallet_split: ['Wallet and card', '钱包与银行卡', 'Dompet dan kad'],
    toyyibpay: ['Online banking (ToyyibPay)', '网上银行（ToyyibPay）', 'Perbankan dalam talian (ToyyibPay)'],
    free_reservation: ['Free reservation', '免费预订', 'Tempahan percuma'],
    mock_card: ['Test card', '测试银行卡', 'Kad ujian'], mock_fpx: ['Test online banking', '测试网上银行', 'Perbankan dalam talian ujian'],
    mock_ewallet: ['Test e-wallet', '测试电子钱包', 'E-dompet ujian'],
  };
  return methods[method]?.[selected === 'zh-CN' ? 1 : selected === 'ms' ? 2 : 0] ?? method.replace(/_/g, ' ');
}

/** Each entry is [English, Simplified Chinese, Bahasa Melayu]. */
const subjects = {
  checkout_succeeded: ['Checkout payment received', '订单付款已收到', 'Bayaran pesanan diterima'],
  order_refund_rejected: ['Refund request not approved', '退款申请未获批准', 'Permohonan bayaran balik tidak diluluskan'],
  order_refunded: ['Order refund completed', '订单退款已完成', 'Bayaran balik pesanan selesai'],
  topup_succeeded: ['Wallet Top-up successful', '钱包充值成功', 'Tambah nilai dompet berjaya'],
  topup_failed: ['Wallet Top-up failed', '钱包充值失败', 'Tambah nilai dompet gagal'],
  topup_refunded: ['Wallet Top-up refunded', '钱包充值已退款', 'Tambah nilai dompet dibayar balik'],
  withdrawal_submitted: ['Withdrawal request received', '提现申请已收到', 'Permohonan pengeluaran diterima'],
  staff_withdrawal_approval: ['Withdrawal review task assigned', '有提现审核任务待处理', 'Tugasan semakan pengeluaran ditugaskan'],
  withdrawal_approved: ['Withdrawal approved', '提现已批准', 'Pengeluaran diluluskan'],
  withdrawal_hold: ['Withdrawal placed on hold', '提现已暂缓', 'Pengeluaran ditangguhkan'],
  withdrawal_resumed: ['Withdrawal review resumed', '提现审核已恢复', 'Semakan pengeluaran disambung semula'],
  withdrawal_paid: ['Withdrawal paid', '提现款项已支付', 'Pengeluaran telah dibayar'],
  withdrawal_failed: ['Withdrawal failed', '提现失败', 'Pengeluaran gagal'],
  withdrawal_rejected: ['Withdrawal rejected', '提现申请已被拒绝', 'Permohonan pengeluaran ditolak'],
  wallet_adjustment: ['Wallet balance adjusted', '钱包余额已调整', 'Baki dompet diselaraskan'],
  payout_account_connected: ['Payout account connected', '收款账户已连接', 'Akaun pembayaran disambungkan'],
  payout_account_disconnected: ['Payout account disconnected', '收款账户已断开连接', 'Akaun pembayaran diputuskan'],
  payout_account_action_required: ['Action required: complete your payout setup', '请完善收款账户设置以完成提现打款', 'Tindakan diperlukan: lengkapkan tetapan akaun bayaran'],
  recommendation_reward_pending: ['Your recommendation earned a pending reward', '您的推荐获得待确认奖励', 'Cadangan anda menerima ganjaran tertunda'],
  recommendation_reward_available: ['Your recommendation reward is now available', '您的推荐奖励已可使用', 'Ganjaran cadangan anda kini tersedia'],
  recommendation_reward_reversed: ['Your pending recommendation reward was reversed', '您的待确认推荐奖励已撤回', 'Ganjaran cadangan tertunda anda dibatalkan'],
  account_suspended: ['Your account has been suspended', '您的账户已被暂停', 'Akaun anda digantung'],
  account_unsuspended: ['Your account has been reinstated', '您的账户已恢复使用', 'Akaun anda diaktifkan semula'],
  account_deleted: ['Your account has been closed', '您的账户已关闭', 'Akaun anda ditutup'],
  account_restored: ['Your account has been restored', '您的账户已恢复', 'Akaun anda dipulihkan'],
  recommendation_approved: ['Your recommendation was approved', '您的推荐已获批准', 'Cadangan anda diluluskan'],
  vendor_order_update: ['Vendor order update', '商家订单更新', 'Kemas kini pesanan peniaga'],
  vendor_booking_update: ['Vendor booking update', '商家预订更新', 'Kemas kini tempahan peniaga'],
  vendor_listing_review: ['Vendor listing review update', '商品审核更新', 'Kemas kini semakan penyenaraian peniaga'],
  vendor_wallet_update: ['Vendor wallet update', '商家钱包更新', 'Kemas kini dompet peniaga'],
  vendor_account_update: ['Vendor account update', '商家账户更新', 'Kemas kini akaun peniaga'],
  vendor_permission_update: ['Vendor permission update', '商家权限更新', 'Kemas kini kebenaran peniaga'],
  vendor_event_update: ['Your event arrangements changed', '您的活动安排已更改', 'Aturan acara anda berubah'],
} as const;

/** What happened to the vendor account, so the mail says it in the subject and in its first line. */
export const vendorStatusLines = {
  approved: ['Your vendor account is active', '您的商家账户已启用', 'Akaun peniaga anda aktif'],
  rejected: ['Your vendor application was not approved', '您的商家申请未获批准', 'Permohonan peniaga anda tidak diluluskan'],
  needs_information: ['Your vendor application needs more information', '您的商家申请需要补充资料', 'Permohonan peniaga anda memerlukan maklumat tambahan'],
  suspended: ['Your shop has been suspended', '您的店铺已被暂停', 'Kedai anda telah digantung'],
  documents_needed: ['We need documents from your shop', '我们需要您补交文件', 'Kami perlukan dokumen kedai anda'],
  documents_reminder: ['Send your documents within 1 day', '请在 1 天内补交文件', 'Hantar dokumen anda dalam 1 hari'],
  stall_changes_requested: ['Your stall application needs changes', '您的摊位申请需要修改', 'Permohonan gerai anda perlu diubah'],
  stall_rejected: ['Your stall application was not approved', '您的摊位申请未获批准', 'Permohonan gerai anda tidak diluluskan'],
  stall_removed: ['Your stall was removed from an event', '您的摊位已从活动中移除', 'Gerai anda telah dikeluarkan daripada acara'],
  stall_cancelled: ['An event you applied for was cancelled', '您申请的活动已取消', 'Acara yang anda mohon telah dibatalkan'],
  stall_event_paused: ['The organiser paused an event', '主办方已暂停活动', 'Penganjur menjeda acara'],
  stall_event_resumed: ['An event is taking reservations again', '活动已重新开放预订', 'Acara menerima tempahan semula'],
  promotion_approved: ['Your event promotion was approved', '您的活动推广已获批准', 'Promosi acara anda diluluskan'],
  promotion_rejected: ['Your event promotion was not approved', '您的活动推广未获批准', 'Promosi acara anda tidak diluluskan'],
  promotion_changes_requested: ['Your event promotion needs changes', '您的活动推广需要修改', 'Promosi acara anda perlu diubah'],
  promotion_paused: ['Your event promotion is paused', '您的活动推广已暂停', 'Promosi acara anda dijeda'],
  promotion_resumed: ['Your event promotion is visible again', '您的活动推广已重新显示', 'Promosi acara anda dipaparkan semula'],
  // One wording for products, outlets, hotel pages and vouchers; the reason names the item.
  review_approved: ['Review result: approved', '审核结果：已通过', 'Keputusan semakan: diluluskan'],
  review_rejected: ['Review result: not approved', '审核结果：未通过', 'Keputusan semakan: tidak diluluskan'],
  review_change_requested: ['Review result: changes needed', '审核结果：需要修改', 'Keputusan semakan: perlu diubah'],
  review_returned: ['Voucher returned to draft', '优惠券已退回草稿', 'Baucar kembali menjadi draf'],
  manager_assigned: ['Outlet manager access given', '已授予门店经理权限', 'Akses pengurus cawangan diberikan'],
  manager_removed: ['Outlet manager access removed', '已移除门店经理权限', 'Akses pengurus cawangan ditarik balik'],
  outlet_closed: ['Outlet closed', '门店已关闭', 'Cawangan ditutup'],
  outlet_reopened: ['Outlet open again', '门店已重新开放', 'Cawangan dibuka semula'],
  order_created: ['New order', '新订单', 'Pesanan baharu'],
  order_ready: ['Order ready for collection', '订单可以领取了', 'Pesanan sedia untuk diambil'],
  order_fulfilled: ['Order handed over', '订单已交付', 'Pesanan telah diserahkan'],
  order_cancelled: ['Order cancelled', '订单已取消', 'Pesanan dibatalkan'],
  order_refund_requested: ['Refund requested', '顾客申请退款', 'Bayaran balik diminta'],
  order_refund_approved: ['Refund approved', '退款已批准', 'Bayaran balik diluluskan'],
  order_refund_rejected: ['Refund not approved', '退款未获批准', 'Bayaran balik tidak diluluskan'],
  payout_paid: ['Payout sent', '提现款项已支付', 'Bayaran pengeluaran dihantar'],
  payout_failed: ['Payout failed', '提现付款失败', 'Bayaran pengeluaran gagal'],
  payout_account_connected: ['Payout account connected', '收款账户已连接', 'Akaun pembayaran disambungkan'],
  payout_account_disconnected: ['Payout account disconnected', '收款账户已断开连接', 'Akaun pembayaran diputuskan'],
} as const;

export function vendorStatusLine(status: keyof typeof vendorStatusLines, locale?: unknown): string {
  const selected = emailLocale(locale);
  return vendorStatusLines[status][selected === 'zh-CN' ? 1 : selected === 'ms' ? 2 : 0];
}

export function emailSubject(event: keyof typeof subjects, locale?: unknown): string {
  const selected = emailLocale(locale);
  return subjects[event][selected === 'zh-CN' ? 1 : selected === 'ms' ? 2 : 0];
}

export const eventReasonCodes = ['payment_blocked', 'pickup_review', 'refund_pending', 'refund_attention', 'refunded', 'collected', 'no_show'] as const;
export type EventEmailReasonCode = typeof eventReasonCodes[number];
const reasons: Record<EventEmailReasonCode, readonly [string, string, string]> = {
  payment_blocked: ['Payment was received but this reservation cannot be fulfilled. Do not prepare or hand over goods. Admin is reviewing the payment.', '付款已收到，但此预订无法履约。请勿备货或交货，管理员正在核查付款。', 'Bayaran diterima tetapi tempahan ini tidak dapat dipenuhi. Jangan sediakan atau serahkan barang. Admin sedang menyemak bayaran.'],
  pickup_review: ['The pickup date has passed and collection is unconfirmed. Please verify whether your items were handed over and contact Admin with the actual outcome.', '取货日期已过，领取结果尚未确认。请核实商品是否已交付，并向管理员提供实际情况。', 'Tarikh pengambilan telah berlalu dan penerimaan belum disahkan. Sila sahkan sama ada barang telah diserahkan dan maklumkan hasil sebenar kepada Admin.'],
  refund_pending: ['A refund is waiting for confirmation. Do not hand anything over until it is decided.', '有一笔退款等待确认。决定之前请不要交付任何东西。', 'Satu bayaran balik menunggu pengesahan. Jangan serahkan apa-apa sehingga keputusan dibuat.'],
  refund_attention: ['A refund could not be completed yet. MYLawatan is looking into it. Do not hand anything over.', '有一笔退款暂时未能完成，MYLawatan 正在跟进。请不要交付任何东西。', 'Satu bayaran balik belum dapat diselesaikan. MYLawatan sedang menyemaknya. Jangan serahkan apa-apa.'],
  refunded: ['The customer has been refunded for this reservation.', '这个预订的款项已退还给顾客。', 'Pelanggan telah menerima bayaran balik untuk tempahan ini.'],
  collected: ['Collection has been verified and the pickup exception is closed.', '已核实商品领取，取货异常已关闭。', 'Pengambilan telah disahkan dan pengecualian pengambilan ditutup.'],
  no_show: ['Admin has verified non-collection and closed this pickup exception without a refund. This does not mean goods were handed over or funds are immediately available.', '管理员已核实顾客未领取，并关闭此次取货异常，未进行退款。这不表示商品已交付或款项已可立即使用。', 'Admin telah mengesahkan barang tidak diambil dan menutup pengecualian tanpa bayaran balik. Ini tidak bermakna barang diserahkan atau dana tersedia serta-merta.'],
};

/** What happened, in the subject, so a shop can tell its event mails apart. */
const reasonSubjects: Record<EventEmailReasonCode, readonly [string, string, string]> = {
  payment_blocked: ['Do not hand over: payment under review', '请勿交货：付款核查中', 'Jangan serahkan: bayaran sedang disemak'],
  pickup_review: ['Was this reservation collected?', '这个预订领取了吗？', 'Adakah tempahan ini telah diambil?'],
  refund_pending: ['Refund awaiting confirmation', '退款待确认', 'Bayaran balik menunggu pengesahan'],
  refund_attention: ['Refund needs attention', '退款需要跟进', 'Bayaran balik memerlukan perhatian'],
  refunded: ['Refund completed', '退款已完成', 'Bayaran balik selesai'],
  collected: ['Collection confirmed', '已确认领取', 'Pengambilan disahkan'],
  no_show: ['Reservation closed: not collected', '预订已结束：顾客未领取', 'Tempahan ditutup: tidak diambil'],
};

export function eventReasonSubject(code: string | undefined, locale?: unknown): string {
  if (!code || !Object.hasOwn(reasonSubjects, code)) return '';
  const selected = emailLocale(locale);
  return reasonSubjects[code as EventEmailReasonCode][selected === 'zh-CN' ? 1 : selected === 'ms' ? 2 : 0];
}

/** Mails that carry a guest's private order link without any new payment: [subject, first line] per language. */
const guestOrderNotices: Record<string, Record<AppLocale, readonly [string, string]>> = {
  'Your requested private order link.': {
    en: ['Your order link', 'Here is the private link to your order. If you did not ask for it, you can ignore this email.'],
    'zh-CN': ['您的订单链接', '这是您的订单私人链接。如果不是您本人申请，可以忽略此邮件。'],
    ms: ['Pautan pesanan anda', 'Ini pautan peribadi ke pesanan anda. Jika anda tidak memintanya, abaikan e-mel ini.'],
  },
  'Your order contact email was updated. Use this secure link to reopen your order.': {
    en: ['Your order contact email was changed', 'Your order now uses this email address. Open your order with the private link below.'],
    'zh-CN': ['您的订单联系邮箱已更改', '您的订单现在使用此邮箱。请通过下面的私人链接打开订单。'],
    ms: ['E-mel hubungan pesanan anda telah ditukar', 'Pesanan anda kini menggunakan alamat e-mel ini. Buka pesanan anda melalui pautan peribadi di bawah.'],
  },
  'The organiser cancelled this reservation. Paid reservations follow the existing refund process.': {
    en: ['Your reservation was cancelled', 'The organiser cancelled this reservation. If you paid, the refund follows the normal refund process.'],
    'zh-CN': ['您的预订已取消', '主办方已取消此预订。如果您已付款，将按正常退款流程退回。'],
    ms: ['Tempahan anda telah dibatalkan', 'Penganjur membatalkan tempahan ini. Jika anda telah membayar, bayaran balik mengikuti proses biasa.'],
  },
  'This stall can no longer take your reservation. Paid reservations follow the existing refund process.': {
    en: ['Your reservation was cancelled', 'This stall can no longer take your reservation, so it was cancelled. If you paid, the refund follows the normal refund process.'],
    'zh-CN': ['您的预订已取消', '这个摊位无法再接受您的预订，因此预订已取消。如果您已付款，将按正常退款流程退回。'],
    ms: ['Tempahan anda telah dibatalkan', 'Gerai ini tidak lagi dapat menerima tempahan anda, jadi tempahan telah dibatalkan. Jika anda telah membayar, bayaran balik mengikuti proses biasa.'],
  },
};

export function guestOrderNotice(reason: string, locale?: unknown): { subject: string; line: string } | null {
  if (!Object.hasOwn(guestOrderNotices, reason)) return null;
  const [subject, line] = guestOrderNotices[reason][emailLocale(locale)];
  return { subject, line };
}

export function emailReason(reason: string, locale?: unknown, code?: EventEmailReasonCode, details?: string): string {
  const selected = emailLocale(locale);
  if (code && Object.hasOwn(reasons, code)) return [reasons[code][selected === 'zh-CN' ? 1 : selected === 'ms' ? 2 : 0], details].filter(Boolean).join(' ');
  // Exact fixed system messages only. Do not translate or alter arbitrary evidence.
  const fixed: Record<string, readonly [string, string, string]> = {
     'Your approved payout has been sent to your connected account.': ['Your approved payout has been sent to your connected account.', '已批准的提现款项已发送至您的关联账户。', 'Pengeluaran yang diluluskan telah dihantar ke akaun terpaut anda.'],
    'Your payout could not be completed. Please review your connected account.': ['Your payout could not be completed. Please review your connected account.', '提现未能完成，请检查您的关联账户。', 'Pengeluaran tidak dapat diselesaikan. Sila semak akaun terpaut anda.'],
    'Your payout account is connected and eligible to receive approved withdrawals.': ['Your payout account is connected and eligible to receive approved withdrawals.', '您的收款账户已连接，可以接收已批准的提现款项。', 'Akaun pembayaran anda disambungkan dan layak menerima pengeluaran yang diluluskan.'],
    'Your payout account is no longer eligible to receive payouts. Please review your Stripe account status.': ['Your payout account is no longer eligible to receive payouts. Please review your Stripe account status.', '您的收款账户目前无法接收款项，请检查 Stripe 账户状态。', 'Akaun pembayaran anda tidak lagi layak menerima pembayaran. Sila semak status akaun Stripe anda.'],
    'An Outlet Manager has been assigned to your outlet.': ['An Outlet Manager has been assigned to your outlet.', '您的门店已分配一位门店经理。', 'Seorang Pengurus Cawangan telah ditugaskan ke cawangan anda.'],
    'Your Outlet Manager access for this outlet was removed.': ['Your Outlet Manager access for this outlet was removed.', '您对此门店的经理访问权限已被移除。', 'Akses Pengurus Cawangan anda untuk cawangan ini telah dibuang.'],
    'Your vendor account is approved and ready to manage.': ['Your vendor account is approved and ready to manage.', '您的商家账户已获批准，可以开始管理。', 'Akaun peniaga anda diluluskan dan sedia untuk diurus.'],
    'Your event vendor account is approved and ready to join events.': ['Your event vendor account is approved and ready to join events.', '您的活动商家账户已获批准，可以开始参加活动。', 'Akaun peniaga acara anda diluluskan dan sedia untuk menyertai acara.'],
    'Customers cannot see it for now. Contact support if you have questions.': ['Customers cannot see it for now. Contact support if you have questions.', '顾客暂时看不到它。如有疑问，请联系客服。', 'Pelanggan tidak dapat melihatnya buat masa ini. Hubungi sokongan jika ada pertanyaan.'],
    'Customers can see it again.': ['Customers can see it again.', '顾客可以再次看到它。', 'Pelanggan boleh melihatnya semula.'],
    'Pay the fee on the Promote Event page to make it go live.': ['Pay the fee on the Promote Event page to make it go live.', '请在“推广活动”页面付款，付款后即可上线。', 'Bayar yuran di halaman Promosi Acara untuk menyiarkannya.'],
    'New reservations are paused. Reservations already made stay valid.': ['New reservations are paused. Reservations already made stay valid.', '新预订已暂停，已有的预订仍然有效。', 'Tempahan baharu dijeda. Tempahan sedia ada kekal sah.'],
    'Customers can make reservations again.': ['Customers can make reservations again.', '顾客可以再次预订。', 'Pelanggan boleh membuat tempahan semula.'],
    'The organiser cancelled this event.': ['The organiser cancelled this event.', '主办方已取消此活动。', 'Penganjur telah membatalkan acara ini.'],
    'Your vendor application was rejected.': ['Your vendor application was rejected.', '您的商家申请已被拒绝。', 'Permohonan peniaga anda ditolak.'],
    'Your vendor account has been suspended.': ['Your vendor account has been suspended.', '您的商家账户已被暂停。', 'Akaun peniaga anda telah digantung.'],
    'Your vendor account is active again.': ['Your vendor account is active again.', '您的商家账户已恢复使用。', 'Akaun peniaga anda aktif semula.'],
    'Refund completed using the original funding channels.': ['Refund completed using the original funding channels.', '退款已按原付款方式退回。', 'Bayaran balik selesai melalui kaedah bayaran asal.'],
    'Your refund request was not approved. Contact support if you have questions.': ['Your refund request was not approved. Contact support@mylawatan.my if you have questions.', '您的退款申请未获批准。如有疑问，请联系 support@mylawatan.my。', 'Permohonan bayaran balik anda tidak diluluskan. Hubungi support@mylawatan.my jika ada pertanyaan.'],
    'Your refund request was not approved. Contact support@mylawatan.my if you have questions.': ['Your refund request was not approved. Contact support@mylawatan.my if you have questions.', '您的退款申请未获批准。如有疑问，请联系 support@mylawatan.my。', 'Permohonan bayaran balik anda tidak diluluskan. Hubungi support@mylawatan.my jika ada pertanyaan.'],
    'Account status updated': ['Account status updated', '账户状态已更新', 'Status akaun dikemas kini'],
    'Participation approved': ['Participation approved', '活动参与申请已批准', 'Penyertaan diluluskan'],
    'Your requested order receipt.': ['Your requested order receipt.', '这是您申请的订单收据。', 'Berikut ialah resit pesanan yang anda minta.'],
    'The organiser cancelled this reservation. Paid reservations follow the existing refund process.': ['The organiser cancelled this reservation. Paid reservations follow the existing refund process.', '主办方已取消此预订，已付款的预订将按现有退款流程处理。', 'Penganjur membatalkan tempahan ini. Tempahan berbayar mengikuti proses bayaran balik sedia ada.'],
  };
  if (Object.hasOwn(fixed, reason)) return fixed[reason][selected === 'zh-CN' ? 1 : selected === 'ms' ? 2 : 0];
  // Recognize only the complete, existing producer grammar. Keep free-text notes intact.
  // Free reservations use the same sentence, so the reader is told "confirmed" instead of "paid".
  const confirmed = /^Order ([\w-]+) has been paid and is ready for fulfilment\.$/.exec(reason);
  if (confirmed) {
    return selected === 'zh-CN' ? `订单 ${confirmed[1]} 已确认，可以开始准备。`
      : selected === 'ms' ? `Pesanan ${confirmed[1]} telah disahkan dan sedia untuk disediakan.`
      : `Order ${confirmed[1]} is confirmed and ready to prepare.`;
  }
  if (selected !== 'en') {
    const returned = /^([\s\S]+) got no decision from the owner within 7 days and is a draft again\. You can send it again\.$/.exec(reason);
    if (returned) return selected === 'zh-CN' ? `老板在 7 天内没有对 ${returned[1]} 做决定，它已退回草稿。您可以再次发送。` : `Pemilik tidak membuat keputusan tentang ${returned[1]} dalam 7 hari, jadi ia kembali menjadi draf. Anda boleh menghantarnya semula.`;
    const updated = /^Order ([\w-]+) was updated\.$/.exec(reason);
    if (updated) return selected === 'zh-CN' ? `订单 ${updated[1]} 已更新。` : `Pesanan ${updated[1]} dikemas kini.`;
    const refund = /^A customer requested a refund for ([\w-]+)\. Do not hand over anything until MYLawatan has decided\.$/.exec(reason);
    if (refund) return selected === 'zh-CN' ? `顾客申请了订单 ${refund[1]} 的退款。MYLawatan 决定之前，请不要交付任何东西。` : `Pelanggan meminta bayaran balik untuk ${refund[1]}. Jangan serahkan apa-apa sehingga MYLawatan membuat keputusan.`;
    const refundApproved = /^The refund for ([\w-]+) was approved\. Do not hand over this order\.$/.exec(reason);
    if (refundApproved) return selected === 'zh-CN' ? `订单 ${refundApproved[1]} 的退款已批准，请不要交付这个订单。` : `Bayaran balik untuk ${refundApproved[1]} telah diluluskan. Jangan serahkan pesanan ini.`;
    const refundRejected = /^The refund for ([\w-]+) was not approved\. The order continues as normal\.$/.exec(reason);
    if (refundRejected) return selected === 'zh-CN' ? `订单 ${refundRejected[1]} 的退款未获批准，订单照常进行。` : `Bayaran balik untuk ${refundRejected[1]} tidak diluluskan. Pesanan diteruskan seperti biasa.`;
    const fulfilled = /^Order ([\w-]+) was marked (ready|fulfilled|cancelled)\.$/.exec(reason);
    if (fulfilled) {
      const statuses: Record<string, readonly [string,string]> = { ready: ['待领取','sedia diambil'], fulfilled: ['已完成','dipenuhi'], cancelled: ['已取消','dibatalkan'] };
      return selected === 'zh-CN' ? `订单 ${fulfilled[1]} 已标记为${statuses[fulfilled[2]][0]}。` : `Pesanan ${fulfilled[1]} ditandakan sebagai ${statuses[fulfilled[2]][1]}.`;
    }
    const manager = /^([\s\S]+) is (now|no longer) an Outlet Manager of ([\s\S]+)\.$/.exec(reason);
    if (manager) {
      const isNow = manager[2] === 'now';
      if (selected === 'zh-CN') return isNow ? `${manager[1]} 现在是 ${manager[3]} 的门店经理。` : `${manager[1]} 不再是 ${manager[3]} 的门店经理。`;
      return isNow ? `${manager[1]} kini ialah Pengurus Cawangan ${manager[3]}.` : `${manager[1]} bukan lagi Pengurus Cawangan ${manager[3]}.`;
    }
    const outletStatus = /^([\s\S]+) was (closed|opened again) by the shop owner\. Customers can [\s\S]+\.$/.exec(reason);
    if (outletStatus) {
      const isClosed = outletStatus[2] === 'closed';
      if (selected === 'zh-CN') return isClosed ? `店主已关闭 ${outletStatus[1]}。顾客现在看不到这家门店，也不能下单。` : `店主已重新开放 ${outletStatus[1]}。顾客现在可以看到并下单。`;
      return isClosed ? `${outletStatus[1]} telah ditutup oleh pemilik kedai. Pelanggan tidak lagi dapat melihatnya atau membuat pesanan.` : `${outletStatus[1]} telah dibuka semula oleh pemilik kedai. Pelanggan boleh melihatnya dan membuat pesanan.`;
    }
    const waiting = /^([\s\S]+) is waiting for your approval\.$/.exec(reason);
    if (waiting) return selected === 'zh-CN' ? `优惠券“${waiting[1]}”正在等待您的审批。` : `Baucar "${waiting[1]}" sedang menunggu kelulusan anda.`;
    const waitingCount = /^(\d+) vouchers are waiting for your approval\.$/.exec(reason);
    if (waitingCount) return selected === 'zh-CN' ? `${waitingCount[1]} 张优惠券正在等待您的审批。` : `${waitingCount[1]} baucar sedang menunggu kelulusan anda.`;
    const review = /^Your (product|activity|outlet|voucher|hotel profile) review(?: for "([\s\S]+?)")? was (approved|rejected|returned for changes)(?:\.|: ([\s\S]+))$/.exec(reason);
    if (review) {
      const entity: Record<string, readonly [string, string]> = {
        product: ['商品', 'produk'], activity: ['活动', 'aktiviti'], outlet: ['门店', 'cawangan'], voucher: ['优惠券', 'baucar'], 'hotel profile': ['酒店资料', 'profil hotel'],
      };
      const results: Record<string, readonly [string, string]> = {
        approved: ['已获批准', 'diluluskan'], rejected: ['已被拒绝', 'ditolak'], 'returned for changes': ['需要修改', 'dikembalikan untuk pindaan'],
      };
      const [, type, name, outcome, note] = review;
      return (selected === 'zh-CN'
        ? `您的${entity[type][0]}${name ? `“${name}”` : ''}审核${results[outcome][0]}。`
        : `Semakan ${entity[type][1]}${name ? ` "${name}"` : ''} anda ${results[outcome][1]}.`) + (note ? ` ${note}` : '');
    }
  }
  return reason;
}

export function eventFieldLabel(field: string, locale?: unknown): string {
  const fields: Record<string, readonly [string, string, string]> = {
    stallNumber: ['Stall', '摊位', 'Gerai'], name: ['Venue name', '地点名称', 'Nama lokasi'], address: ['Address', '地址', 'Alamat'], mapPin: ['Map pin', '地图位置', 'Pin peta'],
    startsOn: ['First date', '开始日期', 'Tarikh mula'], endsOn: ['Last date', '结束日期', 'Tarikh akhir'], opensAt: ['Opening time', '营业开始时间', 'Masa buka'], closesAt: ['Closing time', '营业结束时间', 'Masa tutup'],
    applicationsOpen: ['Applications open', '报名开放', 'Permohonan dibuka'], applicationsCloseAt: ['Applications close', '报名截止', 'Permohonan ditutup'], approvalsCloseAt: ['Approvals close', '审批截止', 'Kelulusan ditutup'], setupStartsAt: ['Setup starts', '布展开始', 'Persediaan bermula'],
  };
  const selected = emailLocale(locale);
  return fields[field]?.[selected === 'zh-CN' ? 1 : selected === 'ms' ? 2 : 0] ?? field;
}

export function securityDescription(kind: string, locale?: unknown): string {
  const descriptions: Record<string, readonly [string, string, string]> = {
    purge_failed: ['The KYC evidence cleanup failed or completed with failures.', 'KYC 证明资料清理失败或部分失败。', 'Pembersihan bukti KYC gagal atau selesai dengan kegagalan.'],
    purge_stalled: ['The KYC evidence cleanup has not completed within 15 minutes.', 'KYC 证明资料清理在 15 分钟内尚未完成。', 'Pembersihan bukti KYC belum selesai dalam 15 minit.'],
    purge_missed: ['No successful KYC evidence cleanup was recorded for more than 26 hours.', '超过 26 小时未记录到成功的 KYC 证明资料清理。', 'Tiada pembersihan bukti KYC berjaya direkodkan selama lebih 26 jam.'],
    access_volume: ['A reviewer requested documents for at least 10 distinct submissions within 10 minutes.', '一位审核员在 10 分钟内请求查看了至少 10 份不同申请的文件。', 'Seorang penyemak meminta dokumen bagi sekurang-kurangnya 10 permohonan berbeza dalam 10 minit.'],
    monitor_test: ['This is a controlled test of KYC security alert delivery. No identity documents are included.', '这是 KYC 安全警报发信的受控测试，未包含身份证明文件。', 'Ini ialah ujian terkawal penghantaran amaran keselamatan KYC. Tiada dokumen pengenalan disertakan.'],
  };
  const selected = emailLocale(locale);
  return descriptions[kind]?.[selected === 'zh-CN' ? 1 : selected === 'ms' ? 2 : 0] ?? '';
}

/** Plain, localized lead line per transaction mail type so recipients see what happened and what to do next. */
export function transactionEventLine(eventType: string, locale?: unknown): string {
  const copy = emailCopy(locale);
  const lines: Record<string, readonly [string, string, string]> = {
    order_refunded: ['Your MYLawatan refund has been completed and returned using the original payment method.', '您的 MYLawatan 退款已完成，并已按原付款方式退回。', 'Bayaran balik MYLawatan anda telah selesai dan dikembalikan melalui kaedah bayaran asal.'],
    order_refund_rejected: ['Your refund request was not approved. If you have questions, contact support@mylawatan.my.', '您的退款申请未获批准。如有疑问，请联系 support@mylawatan.my。', 'Permohonan bayaran balik anda tidak diluluskan. Jika ada pertanyaan, hubungi support@mylawatan.my.'],
    topup_succeeded: ['Your wallet top-up has been added to your MYLawatan wallet balance.', '您的钱包充值已入账至 MYLawatan 钱包余额。', 'Tambah nilai dompet anda telah dimasukkan ke baki dompet MYLawatan anda.'],
    topup_failed: ['Your wallet top-up could not be completed. No funds were added to your wallet.', '您的钱包充值未能完成，钱包未入账。', 'Tambah nilai dompet anda tidak dapat diselesaikan. Tiada dana dimasukkan ke dompet anda.'],
    topup_refunded: ['Your wallet top-up has been refunded to your original payment method.', '您的钱包充值已退回原付款方式。', 'Tambah nilai dompet anda telah dibayar balik ke kaedah bayaran asal.'],
    withdrawal_submitted: ['We have received your withdrawal request and it is awaiting review.', '我们已收到您的提现申请，目前正在等待审核。', 'Kami telah menerima permohonan pengeluaran anda dan sedang menunggu semakan.'],
    withdrawal_approved: ['Your withdrawal has been approved and will be transferred to your payout account shortly.', '您的提现申请已获批准，款项将很快转入您的收款账户。', 'Pengeluaran anda telah diluluskan dan akan dipindahkan ke akaun bayaran anda tidak lama lagi.'],
    withdrawal_hold: ['Your withdrawal is on hold. Please provide the requested information through Support.', '您的提现已暂缓处理。请通过客服中心提供所需补充资料。', 'Pengeluaran anda ditangguhkan. Sila berikan maklumat yang diminta melalui Sokongan.'],
    withdrawal_resumed: ['Your withdrawal review has resumed and is back in progress.', '您的提现审核已恢复，正在继续处理。', 'Semakan pengeluaran anda telah disambung semula dan sedang diproses.'],
    withdrawal_paid: ['Your approved withdrawal has been sent to your payout account.', '您获批的提现款项已汇入您的收款账户。', 'Pengeluaran anda yang diluluskan telah dihantar ke akaun bayaran anda.'],
    withdrawal_failed: ['Your withdrawal could not be completed. The funds have been returned to your wallet balance.', '您的提现未能完成，款项已退回您的钱包余额。', 'Pengeluaran anda tidak dapat diselesaikan. Dana telah dikembalikan ke baki dompet anda.'],
    withdrawal_rejected: ['Your withdrawal request was not approved. The funds have been returned to your wallet balance.', '您的提现申请未获批准，款项已退回您的钱包余额。', 'Permohonan pengeluaran anda tidak diluluskan. Dana telah dikembalikan ke baki dompet anda.'],
    wallet_adjustment: ['An administrator adjusted your MYLawatan wallet balance.', '管理员已调整您的 MYLawatan 钱包余额。', 'Pentadbir telah melaraskan baki dompet MYLawatan anda.'],
    payout_account_connected: ['Your payout account is connected and eligible to receive approved withdrawals.', '您的收款账户已连接，可接收已批准的提现款项。', 'Akaun bayaran anda disambungkan dan layak menerima pengeluaran yang diluluskan.'],
    payout_account_disconnected: ['Your payout account is no longer eligible to receive payouts. Please review your Stripe account status in your wallet.', '您的收款账户目前无法接收款项。请前往钱包检查您的 Stripe 账户状态。', 'Akaun bayaran anda tidak lagi layak menerima bayaran. Sila semak status akaun Stripe anda di dompet.'],
    payout_account_action_required: [copy.payoutSetupAction, copy.payoutSetupAction, copy.payoutSetupAction],
    recommendation_reward_pending: ['Your recommendation earned a pending reward. It will become available after the 7-day hold and KYC approval.', '您的推荐获得一笔待确认奖励，完成 7 天等待期并通过身份验证（KYC）后即可使用。', 'Cadangan anda menerima ganjaran tertunda. Ia akan tersedia selepas tempoh tahanan 7 hari dan kelulusan KYC.'],
    recommendation_reward_available: ['Your recommendation reward is now available in your wallet after the 7-day hold and KYC approval.', '完成 7 天等待期并通过身份验证后，您的推荐奖励现已在钱包中可用。', 'Ganjaran cadangan anda kini tersedia dalam dompet anda selepas tempoh tahanan 7 hari dan kelulusan KYC.'],
    recommendation_reward_reversed: ['Your pending recommendation reward was reversed because the related order was cancelled or refunded.', '由于相关订单已取消或退款，您的待确认推荐奖励已撤回。', 'Ganjaran cadangan tertunda anda dibatalkan kerana pesanan berkaitan dibatalkan atau dibayar balik.'],
  };
  const selected = emailLocale(locale);
  return lines[eventType]?.[selected === 'zh-CN' ? 1 : selected === 'ms' ? 2 : 0] ?? copy.transaction;
}

/** Plain, localized lead line per account status mail, matching the in-app bell guidance. */
export function accountEventLine(eventType: string, locale?: unknown): string {
  const copy = emailCopy(locale);
  const lines: Record<string, readonly [string, string, string]> = {
    account_suspended: ['Your MYLawatan account has been suspended. If you believe this is a mistake or need help, contact support@mylawatan.my.', '您的 MYLawatan 账户已被暂停使用。如有疑问或需要协助，请联系 support@mylawatan.my。', 'Akaun MYLawatan anda telah digantung. Jika anda perlukan bantuan, hubungi support@mylawatan.my.'],
    account_unsuspended: ['Your MYLawatan account has been reinstated. You can sign in and continue using MYLawatan.', '您的 MYLawatan 账户已恢复使用，您现在可以重新登录。', 'Akaun MYLawatan anda telah diaktifkan semula. Anda boleh log masuk semula seperti biasa.'],
    account_deleted: ['Your MYLawatan account has been closed. You can restore your account and data within 20 days before permanent removal.', '您的 MYLawatan 账户已关闭。在永久删除前，您可在 20 天内申请恢复账户与资料。', 'Akaun MYLawatan anda telah ditutup. Anda boleh memulihkan akaun dan data anda dalam tempoh 20 hari sebelum pemadaman kekal.'],
    account_restored: ['Your MYLawatan account has been restored. For security, you must complete identity verification (KYC) again before withdrawing funds.', '您的 MYLawatan 账户已恢复。为保障安全，提现前请重新完成身份验证（KYC）。', 'Akaun MYLawatan anda telah dipulihkan. Demi keselamatan, anda perlu melengkapkan pengesahan identiti (KYC) semula sebelum membuat pengeluaran.'],
  };
  const selected = emailLocale(locale);
  return lines[eventType]?.[selected === 'zh-CN' ? 1 : selected === 'ms' ? 2 : 0] ?? copy.account;
}
