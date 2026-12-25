import i18next, { type TFunction } from "i18next";
import { beforeAll, describe, expect, it } from "vitest";
import en from "@/app/i18n/locales/en/customer.json";
import { buildOutletFaq, getPublishedFaqItems, type OutletFaqInput } from "@/lib/customer/outlet-faq";
import type { OutletPageBlock } from "@/lib/vendor/outlet-page-schema";

let t: TFunction;
beforeAll(async () => {
  const i18n = i18next.createInstance();
  await i18n.init({ lng: "en", resources: { en: { customer: en } }, defaultNS: "customer", interpolation: { escapeValue: false } });
  t = i18n.t;
});

const shop: OutletFaqInput = { kind: "shop", hoursText: "Every day, 09:00–18:00", address: "Lebuh Campbell, George Town, Penang", phone: null, canChat: true, booking: "none" };
const hotel: OutletFaqInput = { kind: "hotel", canChat: true, checkInTime: "16:00", checkOutTime: "11:00", amenityCodes: ["wifi", "breakfast", "free_parking"], wheelchairAccessible: true };
const faq = (input: OutletFaqInput) => Object.fromEntries(buildOutletFaq(input, t).map((item) => [item.id, item.answer]));

describe("automatic outlet FAQ", () => {
  it("answers six shop questions in order from the outlet's own data", () => {
    const items = buildOutletFaq(shop, t);
    expect(items.map((item) => item.question)).toEqual([
      "How do I order?", "How do I pick up my order?", "Do I need to book?", "When is this outlet open?", "Where is this outlet?", "How do I contact this outlet?",
    ]);
    expect(items.map((item) => item.answer)).toEqual([
      "Choose what you want, tap Buy Now or Add to Cart, then pay in MYLawatan.",
      "Show your QR at the outlet. The team scans it and hands you your order.",
      "No. Nothing on this page needs a booking.",
      "Every day, 09:00–18:00",
      "Lebuh Campbell, George Town, Penang",
      "Tap Chat at the top of this page.",
    ]);
  });

  it("leaves out a question without data instead of guessing", () => {
    expect(Object.keys(faq({ ...shop, address: "" }))).toEqual(["order", "pickup", "booking", "hours", "contact"]);
    expect(faq({ ...shop, hoursText: undefined })).not.toHaveProperty("hours");
    expect(faq({ ...shop, canChat: false })).not.toHaveProperty("contact");
    expect(Object.keys(faq({ ...shop, booking: undefined }))).toEqual(["hours", "address", "contact"]);
  });

  it("follows how many items need a date, and skips pickup when nothing is collected", () => {
    expect(faq({ ...shop, booking: "some" }).booking).toBe("Some items need a date. You choose it on the item's page.");
    expect(faq({ ...shop, booking: "some" })).toHaveProperty("pickup");
    expect(faq({ ...shop, booking: "all" }).booking).toBe("Yes. Choose a date on the item's page.");
    expect(faq({ ...shop, booking: "all" })).not.toHaveProperty("pickup");
    expect(faq({ ...shop, hasPickup: false })).not.toHaveProperty("pickup");
  });

  it("names the phone beside chat, or alone without chat", () => {
    expect(faq({ ...shop, phone: "+6012" }).contact).toBe("Tap Chat at the top of this page, or call +6012.");
    expect(faq({ ...shop, phone: "+6012", canChat: false }).contact).toBe("Call +6012.");
  });

  it("answers hotel questions, and only the known half of the times", () => {
    expect(faq(hotel)).toEqual({
      "book-room": "Choose your dates and guests, tap Book on a room, then pay in MYLawatan.",
      times: "Check in from 16:00 and check out by 11:00.",
      breakfast: "Yes. Breakfast is available.",
      parking: "Yes. The hotel has parking.",
      access: "Yes.",
      contact: "Tap Chat at the top of this page.",
    });
    expect(faq({ ...hotel, checkOutTime: null }).times).toBe("Check in from 16:00.");
    expect(faq({ ...hotel, checkInTime: null }).times).toBe("Check out by 11:00.");
    expect(faq({ ...hotel, checkInTime: null, checkOutTime: null })).not.toHaveProperty("times");
  });

  it("mentions breakfast, parking and access only when the hotel's data does", () => {
    const answers = faq({ ...hotel, amenityCodes: ["wifi"], wheelchairAccessible: null });
    expect(Object.keys(answers)).toEqual(["book-room", "times", "contact"]);
    expect(JSON.stringify(answers)).not.toMatch(/parking|breakfast/i);
    expect(faq({ ...hotel, wheelchairAccessible: false }).access).toBe("No.");
  });
});

describe("published FAQ", () => {
  const block: OutletPageBlock = { id: "faq", type: "faq", x: 0, y: 0, w: 6, h: 2, faqItems: [{ id: "1", question: "Q", answer: "A" }, { id: "2", question: " ", answer: "A" }, { id: "3", question: "Q", answer: "" }] };
  it("keeps complete questions of a published page only", () => {
    expect(getPublishedFaqItems([block], true).map((item) => item.id)).toEqual(["1"]);
    expect(getPublishedFaqItems([block], false)).toEqual([]);
  });
});
