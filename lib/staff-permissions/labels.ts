import type { AppLocale } from "@/lib/i18n/locale";

/** Readable names of the staff permissions, in the order [en, zh-CN, ms]. New permissions need a line here. */
const STAFF_PERMISSION_LABELS: Readonly<Record<string, readonly [string, string, string]>> = {
  "admin.affiliate.manage": ["Manage the affiliate programme", "管理推广计划", "Urus program afiliat"],
  "admin.ai_assistant.manage": ["Use the admin assistant", "使用管理员助手", "Guna pembantu pentadbir"],
  "admin.catalogue.review": ["Review listings and outlets", "审核商品和门店", "Semak penyenaraian dan cawangan"],
  "admin.chat_reports.manage": ["Review reported chats", "处理被举报的聊天", "Semak sembang yang dilaporkan"],
  "admin.chatbot.manage": ["Manage chatbot knowledge", "管理聊天机器人知识库", "Urus pengetahuan chatbot"],
  "admin.event_promotion.review": ["Review event promotions of shops", "审核商家的活动推广", "Semak promosi acara kedai"],
  "admin.kyc.resolve_identity": ["Resolve KYC identity conflicts", "处理 KYC 身份冲突", "Selesaikan konflik identiti KYC"],
  "admin.kyc.review": ["Review KYC applications", "审核 KYC 申请", "Semak permohonan KYC"],
  "admin.map_campaign.manage": ["Manage sponsored map campaigns", "管理赞助地图活动", "Urus kempen peta tajaan"],
  "admin.moderation_words.manage": ["Manage blocked words", "管理屏蔽词", "Urus perkataan yang disekat"],
  "admin.orders.read": ["View orders and payments", "查看订单和付款", "Lihat pesanan dan bayaran"],
  "admin.overview.read": ["View the admin overview", "查看管理概览", "Lihat gambaran keseluruhan pentadbir"],
  "admin.payout_reports.read": ["View payout reports", "查看提款报表", "Lihat laporan pembayaran keluar"],
  "admin.promotion_campaign.manage": ["Manage events", "管理活动", "Urus acara"],
  "admin.recommendation.review": ["Review vendor recommendations", "审核商家推荐", "Semak cadangan peniaga"],
  "admin.reconciliation.manage": ["Check payment reconciliation", "核对付款对账", "Semak penyesuaian bayaran"],
  "admin.refunds.manage": ["Review refund requests", "审核退款申请", "Semak permintaan bayaran balik"],
  "admin.staff_conduct.manage": ["Review staff conduct reports", "处理员工行为举报", "Semak laporan tingkah laku kakitangan"],
  "admin.support_tickets.manage": ["Manage support tickets", "处理客服工单", "Urus tiket sokongan"],
  "admin.system_settings.manage": ["Manage platform settings", "管理平台设置", "Urus tetapan platform"],
  "admin.user_management.manage": ["Manage users", "管理用户", "Urus pengguna"],
  "admin.vendor.manage": ["Manage vendors", "管理商家", "Urus peniaga"],
  "admin.vendor_announcement.manage": ["Post announcements to vendors", "向商家发布公告", "Siarkan pengumuman kepada peniaga"],
  "admin.wallet_approvers.manage": ["Manage wallet approvers", "管理钱包审批人", "Urus pelulus dompet"],
  "admin.wallet_settings.manage": ["Manage wallet settings", "管理钱包设置", "Urus tetapan dompet"],
  "admin.withdrawal.approve": ["Approve wallet withdrawal requests", "审批钱包提款申请", "Luluskan permohonan pengeluaran dompet"],
};

/** Falls back to the readable part of the key, so an unknown permission never breaks a page or a mail. */
export function staffPermissionLabel(locale: AppLocale, key: string): string {
  const labels = Object.hasOwn(STAFF_PERMISSION_LABELS, key) ? STAFF_PERMISSION_LABELS[key] : undefined;
  return labels?.[locale === "zh-CN" ? 1 : locale === "ms" ? 2 : 0] ?? key.replace(/^admin\./, "").replace(/[._]/g, " ");
}
