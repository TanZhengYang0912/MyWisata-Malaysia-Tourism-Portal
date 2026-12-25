import type { TFunction } from "i18next";
import type { OutletBlockFaqItem, OutletPageBlock } from "@/lib/vendor/outlet-page-schema";

export interface OutletFaqInput {
  kind: "shop" | "hotel";
  hoursText?: string;
  address?: string;
  phone?: string | null;
  canChat: boolean;
  /** How many of the outlet's products need a date. Leave it out when the outlet sells nothing yet. */
  booking?: "none" | "some" | "all";
  /** False when nothing here is collected, such as a shop with digital products only. */
  hasPickup?: boolean;
  checkInTime?: string | null;
  checkOutTime?: string | null;
  amenityCodes?: string[];
  wheelchairAccessible?: boolean | null;
}

/** A manager's own complete questions; they replace the automatic ones. */
export function getPublishedFaqItems(blocks: readonly OutletPageBlock[], published: boolean): OutletBlockFaqItem[] {
  return (published ? blocks : [])
    .flatMap((block) => (block.type === "faq" ? block.faqItems ?? [] : []))
    .filter((item) => item.question.trim() && item.answer.trim());
}

/** Questions answered from the outlet's own data. One without data is left out, never guessed. */
export function buildOutletFaq(input: OutletFaqInput, t: TFunction): OutletBlockFaqItem[] {
  const { kind, booking, phone, checkInTime, checkOutTime, amenityCodes = [], wheelchairAccessible } = input;
  const chat = t("ui.shop.chat");
  const contact = input.canChat
    ? phone ? t("ui.outletFaq.contactChatPhone", { chat, phone }) : t("ui.outletFaq.contactChat", { chat })
    : phone && t("ui.outletFaq.contactPhone", { phone });

  const rows: Array<[id: string, question: string, answer: string | false | null | undefined]> = kind === "shop"
    ? [
        ["order", t("ui.outletFaq.orderQuestion"), booking && t("ui.outletFaq.orderAnswer", { buyNow: t("ui.actions.buyNow"), addToCart: t("ui.actions.addToCart") })],
        ["pickup", t("ui.outletFaq.pickupQuestion"), booking && booking !== "all" && input.hasPickup !== false && t("ui.outletFaq.pickupAnswer")],
        ["booking", t("ui.outletFaq.bookingQuestion"), booking && t(`ui.outletFaq.bookingAnswer.${booking}`)],
        ["hours", t("ui.outletFaq.hoursQuestion"), input.hoursText],
        ["address", t("ui.outletFaq.addressQuestion"), input.address],
        ["contact", t("ui.outletFaq.contactQuestion"), contact],
      ]
    : [
        ["book-room", t("ui.outletFaq.bookRoomQuestion"), t("ui.outletFaq.bookRoomAnswer", { book: t("ui.property.book") })],
        ["times", t("ui.outletFaq.timesQuestion"), checkInTime && checkOutTime
          ? t("ui.outletFaq.timesAnswer", { in: checkInTime, out: checkOutTime })
          : checkInTime ? t("ui.outletFaq.checkInAnswer", { in: checkInTime }) : checkOutTime && t("ui.outletFaq.checkOutAnswer", { out: checkOutTime })],
        ["breakfast", t("ui.outletFaq.breakfastQuestion"), amenityCodes.includes("breakfast") && t("ui.outletFaq.breakfastAnswer")],
        ["parking", t("ui.outletFaq.parkingQuestion"), amenityCodes.includes("free_parking") && t("ui.outletFaq.parkingAnswer")],
        ["access", t("ui.outletFaq.accessQuestion"), typeof wheelchairAccessible === "boolean" && t(wheelchairAccessible ? "ui.outletFaq.yes" : "ui.outletFaq.no")],
        ["contact", t("ui.outletFaq.contactHotelQuestion"), contact],
      ];
  return rows.flatMap(([id, question, answer]) => (answer ? [{ id, question, answer }] : []));
}
