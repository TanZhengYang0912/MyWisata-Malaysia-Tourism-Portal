"use client";

import { useEffect, useRef, useState } from "react";
import type { CartTotals } from "@/backend/core/helpers";
import type { PricedVoucher, Voucher, VoucherProblem, VoucherProblemCode } from "@/backend/core/types";
import { getVouchers, getVouchersByCodes, mapWithConcurrencyTwo } from "@/backend/domains/catalogue";
import { PLATFORM_SLOT, checkVoucher, readVoucherCodes, voucherChoices, voucherHref, voucherSlot, type VoucherCheckItem } from "@/lib/customer/cart-vouchers";

export type VoucherMessage = VoucherProblem | "failed" | "notFound" | "otherVendor" | "isPlatform";
type Refusal = { problem: VoucherProblemCode; cartKey: string };
type Restore = { vouchers: Voucher[]; unknown: string[]; intent: "view" | "apply" };

/** Refusals about the cart lapse when the cart changes; the others are about the voucher or the customer. */
const CART_PROBLEMS: readonly VoucherProblemCode[] = ["minSpend", "noItems", "needMore", "coversOrder"];

/**
 * The vouchers of the open cart. Savings are worked out here with the same
 * helper as checkout; the server is asked only when a list is opened, a voucher
 * is applied, or vouchers come in with the address.
 */
export function useCartVouchers({ customerId, vendorIds, items, price }: {
  /** Undefined for a guest, who cannot use vouchers. */
  customerId: string | undefined;
  /** Every vendor in the cart, ticked or not. */
  vendorIds: string[];
  /** Ticked items; empty until their prices are known. */
  items: VoucherCheckItem[];
  price: (vouchers: Voucher[]) => CartTotals;
}) {
  const [owner, setOwner] = useState(customerId);
  const [list, setList] = useState<Voucher[]>([]);
  const [chosen, setChosen] = useState<Voucher[]>([]);
  const [refusals, setRefusals] = useState<ReadonlyMap<string, Refusal>>(new Map());
  const [restore, setRestore] = useState<Restore | null>(null);
  const [dropped, setDropped] = useState<string[]>([]);
  if (owner !== customerId) {
    setOwner(customerId);
    setList([]);
    setChosen([]);
    setRefusals(new Map());
    setRestore(null);
    setDropped([]);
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

  useEffect(() => {
    if (!customerId) return;
    const codes = readVoucherCodes(window.location.search);
    if (!codes.length) return;
    // A link from the voucher page is the customer applying it; anything else is this cart being opened again.
    const intent = new URLSearchParams(window.location.search).has("claim") ? "apply" : "view";
    let active = true;
    getVouchersByCodes(codes).then(
      (found) => {
        if (!active) return;
        const vouchers = found.filter((voucher, index) => found.findIndex((other) => voucherSlot(other) === voucherSlot(voucher)) === index);
        setChosen(vouchers);
        setRestore({ vouchers, unknown: codes.filter((code) => !vouchers.some((voucher) => voucher.code === code)), intent });
      },
      () => { if (active) setDropped(codes); },
    );
    return () => { active = false; };
  }, [customerId]);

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

  function writeAddress(vouchers: Voucher[]) {
    window.history.replaceState(null, "", voucherHref("/customer/cart", vouchers.map((voucher) => voucher.code)));
  }

  function choose(vouchers: Voucher[]) {
    setChosen(vouchers);
    setDropped([]);
    writeAddress(vouchers);
  }

  function open(slot: string) {
    close();
    const abort = signal();
    // Vouchers refused earlier are asked about again; ones the cart itself rules out are not.
    const usable = voucherChoices(slot, known, counted, price).filter((choice) => !choice.problem);
    void mapWithConcurrencyTwo(usable, (choice) => ask(choice.voucher, "view", abort).catch(() => null));
  }

  async function apply(slot: string, voucher: Voucher | null): Promise<VoucherMessage | null> {
    const others = applied.filter((entry) => voucherSlot(entry) !== slot);
    if (!voucher) {
      choose(others);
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
    choose([...others, voucher]);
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

  // Vouchers from the address wait for the ticked items, so the server checks them against the real cart.
  const isReady = items.length > 0;
  useEffect(() => {
    if (!restore || !isReady) return;
    const abort = signal();
    const fitting = restore.vouchers.filter((voucher) => isInCart(voucherSlot(voucher)));
    const unfitting = restore.vouchers.filter((voucher) => !fitting.includes(voucher)).map((voucher) => voucher.code);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setRestore(null);
    setChosen(fitting);
    setDropped([...restore.unknown, ...unfitting]);
    if (restore.intent === "apply") writeAddress(fitting);
    void mapWithConcurrencyTwo(fitting, (voucher) => ask(voucher, restore.intent, abort).catch(() => null));
    // Runs once per restore, with the cart as it is when it becomes ready.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [restore, isReady]);

  return {
    totals,
    applied,
    /** Codes from the address that fit nothing in this cart. */
    dropped,
    usableCodes: priced.filter((entry) => !entry.problem).map((entry) => entry.voucher.code),
    hasVouchers: (slot: string) => known.some((voucher) => voucherSlot(voucher) === slot),
    choices,
    appliedIn,
    open,
    close,
    apply,
    applyCode,
  };
}
