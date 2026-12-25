"use client";

import { useEffect, useRef, useState } from "react";
import type { CartTotals } from "@/backend/core/helpers";
import type { PricedVoucher, Voucher, VoucherProblem, VoucherProblemCode } from "@/backend/core/types";
import { getVouchers, getVouchersByCodes, mapWithConcurrencyTwo } from "@/backend/domains/catalogue";
import { PLATFORM_SLOT, checkVoucher, mergeVoucherCodes, readVoucherCodes, removeAddressParam, voucherChoices, voucherHref, voucherSlot, vouchersInUse, type VoucherCheckItem } from "@/lib/customer/cart-vouchers";

export type VoucherMessage = VoucherProblem | "failed" | "notFound" | "otherVendor" | "isPlatform";
type Refusal = { problem: VoucherProblemCode; cartKey: string };
/** What the chosen codes turned out to be. `unchecked` ones still have to be asked about with the real cart. */
type Lookup = { answered: string[]; vouchers: Voucher[]; unchecked: string[]; failedKey: string };

const NO_LOOKUP: Lookup = { answered: [], vouchers: [], unchecked: [], failedKey: "" };

/** Refusals about the cart lapse when the cart changes; the others are about the voucher or the customer. */
const CART_PROBLEMS: readonly VoucherProblemCode[] = ["minSpend", "noItems", "needMore", "coversOrder"];

/**
 * The vouchers of the open cart. Savings are worked out here with the same
 * helper as checkout; the server is asked only when a list is opened, a voucher
 * is applied, or the cart opens with vouchers chosen earlier.
 */
export function useCartVouchers({ customerId, vendorIds, codes, onCodesChange, items, price }: {
  /** Undefined for a guest, who cannot use vouchers. */
  customerId: string | undefined;
  /** Every vendor in the cart, ticked or not. */
  vendorIds: string[];
  /** The chosen vouchers, newest first. Only the customer's own choice changes them; loading and refusals never do. */
  codes: string[];
  onCodesChange: (codes: string[]) => void;
  /** Ticked items; empty until their prices are known. */
  items: VoucherCheckItem[];
  price: (vouchers: Voucher[]) => CartTotals;
}) {
  const [owner, setOwner] = useState(customerId);
  const [list, setList] = useState<Voucher[]>([]);
  const [refusals, setRefusals] = useState<ReadonlyMap<string, Refusal>>(new Map());
  const [lookup, setLookup] = useState(NO_LOOKUP);
  if (owner !== customerId) {
    setOwner(customerId);
    setList([]);
    setRefusals(new Map());
    setLookup(NO_LOOKUP);
  }

  const session = useRef<AbortController | null>(null);
  useEffect(() => () => session.current?.abort(), [customerId]);

  const vendorKey = [...vendorIds].sort().join(",");
  useEffect(() => {
    if (!customerId || !vendorKey) return;
    const controller = new AbortController();
    getVouchers(vendorKey.split(","), controller.signal).then(
      (vouchers) => { if (!controller.signal.aborted) setList(vouchers); },
      () => { if (!controller.signal.aborted) setList([]); },
    );
    return () => controller.abort();
  }, [customerId, vendorKey]);

  const missingKey = JSON.stringify(codes.filter((code) => !lookup.answered.includes(code)));
  useEffect(() => {
    if (!customerId || missingKey === "[]") return;
    const missing = JSON.parse(missingKey) as string[];
    let active = true;
    getVouchersByCodes(missing).then(
      (vouchers) => {
        if (!active) return;
        setLookup((current) => ({
          answered: [...current.answered, ...missing],
          vouchers: [...current.vouchers, ...vouchers],
          unchecked: [...current.unchecked, ...missing],
          failedKey: "",
        }));
      },
      () => { if (active) setLookup((current) => ({ ...current, failedKey: missingKey })); },
    );
    return () => { active = false; };
  }, [customerId, missingKey]);

  const found = [...lookup.vouchers, ...list];
  const chosen = vouchersInUse(codes, found);
  // These gave their place to a newer choice for the same vendor, or the platform.
  const superseded = codes.filter((code) => !chosen.some((voucher) => voucher.code === code) && found.some((voucher) => voucher.code === code));
  const supersededKey = missingKey === "[]" ? superseded.join() : "";
  useEffect(() => {
    if (supersededKey) onCodesChange(codes.filter((code) => !superseded.includes(code)));
    // Runs once per replaced voucher, with the codes of that render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [supersededKey]);

  const cartKey = JSON.stringify(items);
  const refusalOf = (voucher: Voucher) => {
    const refusal = refusals.get(voucher.id);
    return refusal && (!CART_PROBLEMS.includes(refusal.problem) || refusal.cartKey === cartKey) ? refusal.problem : undefined;
  };
  const isInCart = (slot: string) => slot === PLATFORM_SLOT || vendorIds.includes(slot);
  const applied = chosen.filter((voucher) => isInCart(voucherSlot(voucher)));
  const counted = applied.filter((voucher) => !refusalOf(voucher));
  const countedTotals = price(counted);
  const priced = applied.map((voucher): PricedVoucher => {
    const code = refusalOf(voucher);
    return code
      ? { voucher, discount: 0, problem: { code } }
      : countedTotals.vouchers.find((entry) => entry.voucher.id === voucher.id)!;
  });
  const totals: CartTotals = { ...countedTotals, vouchers: priced };
  const known = [...list, ...applied.filter((voucher) => !list.some((entry) => entry.id === voucher.id))];
  const isReady = items.length > 0;
  // Codes that take nothing off this cart. After a failed lookup that is said too, but the codes stay chosen.
  const dropped = isReady
    ? codes.filter((code) => (lookup.answered.includes(code) || lookup.failedKey === missingKey) && !superseded.includes(code) && !applied.some((voucher) => voucher.code === code))
    : [];
  const appliedIn = (slot: string) => priced.find((entry) => voucherSlot(entry.voucher) === slot);

  const choices = (slot: string) => voucherChoices(slot, known, counted, price)
    .map((choice): PricedVoucher => {
      const code = choice.problem ? undefined : refusalOf(choice.voucher);
      return code ? { voucher: choice.voucher, discount: 0, problem: { code } } : choice;
    })
    .sort((a, b) => b.discount - a.discount);

  function signal(): AbortSignal {
    if (!session.current || session.current.signal.aborted) session.current = new AbortController();
    return session.current.signal;
  }

  function close() {
    session.current?.abort();
  }

  /** Null when the voucher can be used. Throws when the server cannot answer. */
  async function ask(voucher: Voucher, intent: "view" | "apply", abort: AbortSignal): Promise<VoucherProblem | null> {
    const result = await checkVoucher({
      code: voucher.code,
      intent,
      cartSubtotal: countedTotals.subtotal,
      vendorDiscount: Number(priced.reduce((sum, entry) => sum + (entry.voucher.vendorId ? entry.discount : 0), 0).toFixed(2)),
      items,
      signal: abort,
    });
    if (abort.aborted) throw new Error("voucher_check_cancelled");
    setRefusals((current) => {
      const next = new Map(current);
      if (result.valid) next.delete(voucher.id);
      else next.set(voucher.id, { problem: result.problem, cartKey });
      return next;
    });
    return result.valid ? null : { code: result.problem };
  }

  // The choice as it is now, for an answer that arrives later.
  const latest = useRef({ codes, found, reported: dropped });
  useEffect(() => { latest.current = { codes, found, reported: dropped.filter((code) => lookup.answered.includes(code)) }; });

  /** Puts the voucher, or none, in the slot. Codes already reported as fitting nothing go too. */
  function choose(slot: string, voucher: Voucher | null) {
    const { codes: current, found: vouchers, reported } = latest.current;
    const others = current.filter((code) => !reported.includes(code) && !vouchers.some((entry) => entry.code === code && voucherSlot(entry) === slot));
    if (voucher) setLookup((known) => ({ ...known, answered: [...known.answered, voucher.code], vouchers: [voucher, ...known.vouchers] }));
    onCodesChange(mergeVoucherCodes(voucher ? [voucher.code] : [], others));
  }

  function open(slot: string) {
    close();
    const abort = signal();
    // Vouchers refused earlier are asked about again; ones the cart itself rules out are not.
    const usable = voucherChoices(slot, known, counted, price).filter((choice) => !choice.problem);
    void mapWithConcurrencyTwo(usable, (choice) => ask(choice.voucher, "view", abort).catch(() => null));
  }

  async function apply(slot: string, voucher: Voucher | null): Promise<VoucherMessage | null> {
    if (!voucher) {
      choose(slot, null);
      return null;
    }
    const current = appliedIn(slot);
    if (current?.voucher.id === voucher.id && !current.problem) return null;
    const local = voucherChoices(slot, [voucher], counted, price)[0]?.problem;
    if (local) return local;
    try {
      const refused = await ask(voucher, "apply", signal());
      if (refused) return refused;
    } catch {
      return "failed";
    }
    choose(slot, voucher);
    return null;
  }

  async function applyCode(slot: string, input: string): Promise<VoucherMessage | null> {
    const code = readVoucherCodes(voucherHref("/customer/cart", [input]).split("?")[1])[0];
    if (!code) return "notFound";
    const abort = signal();
    let voucher = known.find((entry) => entry.code === code);
    try {
      voucher ??= (await getVouchersByCodes([code]))[0];
    } catch {
      return "failed";
    }
    if (abort.aborted) return "failed";
    if (!voucher) return "notFound";
    if (voucherSlot(voucher) !== slot) return voucher.vendorId ? "otherVendor" : "isPlatform";
    return apply(slot, voucher);
  }

  // Vouchers chosen earlier wait for the ticked items, so the server checks them against the real cart.
  useEffect(() => {
    if (!isReady || lookup.unchecked.length === 0) return;
    const abort = signal();
    // A link from the voucher page is the customer applying that voucher, the newest one; the others are only shown again.
    const linkedCode = new URLSearchParams(window.location.search).has("claim") ? codes[0] : undefined;
    removeAddressParam("claim");
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLookup((current) => ({ ...current, unchecked: [] }));
    const waiting = applied.filter((voucher) => lookup.unchecked.includes(voucher.code));
    void mapWithConcurrencyTwo(waiting, (voucher) => ask(voucher, voucher.code === linkedCode ? "apply" : "view", abort).catch(() => null));
    // Runs once per lookup, with the cart as it is when it becomes ready.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lookup.unchecked, isReady]);

  return {
    totals,
    applied,
    /** Chosen codes that take nothing off this cart. */
    dropped,
    hasVouchers: (slot: string) => known.some((voucher) => voucherSlot(voucher) === slot),
    choices,
    appliedIn,
    open,
    close,
    apply,
    applyCode,
  };
}
