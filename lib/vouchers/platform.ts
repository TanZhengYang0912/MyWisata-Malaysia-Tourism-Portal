import { databaseUuidSchema } from "@/lib/validation/uuid";
import { z } from "zod";

const money = z.number().finite().min(0).max(9999999.99).multipleOf(0.01);
const voucherCode = z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9-]{2,31}$/);

export function platformVoucherCodeError(value: string) {
  if (voucherCode.safeParse(value).success) return "";
  const normalized = value.trim().toUpperCase();
  if (/\s/.test(normalized)) return "codeSpaces";
  if (normalized.length < 3 || normalized.length > 32) return "codeLength";
  return "codeFormat";
}

const terms = z.object({
  name: z.string().trim().min(1).max(120),
  code: voucherCode,
  voucher_type: z.enum(["fixed", "percent"]),
  discount_value: money.positive(),
  platform_cap: money.positive(),
  min_spend: money,
  max_uses: z.number().int().positive().max(1000000),
  per_customer_limit: z.number().int().positive(),
  valid_from: z.string().datetime(),
  valid_until: z.string().datetime(),
}).strict().refine((v) => v.voucher_type === "percent" ? v.discount_value <= 100 : v.platform_cap === v.discount_value,
  "Check the discount and cap").refine((v) => v.per_customer_limit <= v.max_uses, "Limit exceeds quantity")
  .refine((v) => Date.parse(v.valid_until) > Math.max(Date.now(), Date.parse(v.valid_from)), "Check expiry");

export const platformVoucherRequest = z.discriminatedUnion("action", [
  z.object({ action: z.literal("create"), terms }).strict(),
  z.object({ action: z.literal("edit"), id: databaseUuidSchema, version: z.string().datetime({ offset: true }), terms }).strict(),
  z.object({ action: z.enum(["publish", "pause", "archive"]), id: databaseUuidSchema, version: z.string().datetime({ offset: true }) }).strict(),
]);

export const platformTransitions = {
  publish: { from: ["draft", "paused"], to: "published" },
  pause: { from: ["published"], to: "paused" },
  archive: { from: ["paused", "draft", "published"], to: "archived" },
} as const;

export type PlatformTerms = z.infer<typeof terms>;
export type PlatformVoucher = PlatformTerms & {
  id: string;
  platform_state: "draft" | "paused" | "published" | "archived";
  updated_at: string;
  uses_count: number;
  reserved_uses: number;
  claims: number;
  spent_sen: number;
  held_sen: number;
};
