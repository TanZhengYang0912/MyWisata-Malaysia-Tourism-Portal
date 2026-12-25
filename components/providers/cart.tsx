"use client";

import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import * as guestCart from "@/lib/customer/guest-cart";
import * as commerce from "@/backend/domains/commerce";
import { getActivitiesByIds } from "@/backend/domains/catalogue";
import { canMergeCartItemLines, cartItemKey, cartTotals, type CartTotals } from "@/backend/core/helpers";
import { mergeVoucherCodes, readVoucherCodes, removeAddressParam } from "@/lib/customer/cart-vouchers";
import { useAuth } from "@/components/providers/auth";
import type { Activity, CartItem, StayBookingDetails, Voucher } from "@/backend/core/types";

// Single source of truth lives in backend/core/helpers so the client, the cart
// domain and the checkout route cannot drift apart. Re-exported here because
// most callers already import it from this provider.
export { cartItemKey } from "@/backend/core/helpers";

interface CartContextValue {
  items: CartItem[];
  itemsLoading: boolean;
  itemsLoadError: boolean;
  reloadItems: () => void;
  count: number;
  activities: Activity[];
  activitiesReady: boolean;
  activitiesFailed: boolean;
  reloadActivities: () => void;
  selectedKeys: Set<string>;
  selectedItems: CartItem[];
  toggleSelected: (key: string) => void;
  setAllSelected: (selected: boolean, keys?: string[]) => void;
  setGroupSelected: (keys: string[], selected: boolean) => void;
  setSelectedKeys: (keys: string[]) => void;
  /** The vouchers chosen for the ticked lines, newest first. Links need not carry them. A guest has none. */
  voucherCodes: string[];
  setVoucherCodes: (codes: string[]) => void;
  addItem: (item: CartItem, idempotencyKey?: string) => Promise<string>;
  /** Resolves when the cart holds this line with exactly `item.qty` and it is the only ticked one. */
  buyNow: (item: CartItem) => Promise<void>;
  updateQty: (index: number, qty: number) => Promise<void>;
  removeItem: (index: number) => Promise<void>;
  removeItems: (keys: string[]) => Promise<void>;
  updateStayDetails: (index: number, details: StayBookingDetails) => Promise<void>;
  clear: () => Promise<void>;
  totals: (vouchers?: Voucher[], slotPrices?: Map<string, number>) => CartTotals;
}

const CartContext = createContext<CartContextValue | null>(null);

/** Ticks as they were before Buy now, kept until the customer opens the cart again. */
const beforeBuyNowKey = (ownerKey: string) => `customer-cart-selection-before-buy-now-${ownerKey}`;

const vouchersKey = (ownerKey: string) => `customer-cart-vouchers-${ownerKey}`;
const vouchersBeforeBuyNowKey = (ownerKey: string) => `customer-cart-vouchers-before-buy-now-${ownerKey}`;
const NO_CODES: string[] = [];

function readSavedCodes(key: string): string[] {
  try {
    return JSON.parse(sessionStorage.getItem(key) ?? "[]") as string[];
  } catch {
    return [];
  }
}

export function CartProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<CartItem[]>([]);
  const [activityData, setActivityData] = useState<{ key: string; activities: Activity[]; failed: boolean }>({ key: "[]", activities: [], failed: false });
  const [activityReloadVersion, setActivityReloadVersion] = useState(0);
  const [mounted, setMounted] = useState(false);
  const [itemsLoading, setItemsLoading] = useState(true);
  const [itemsLoadError, setItemsLoadError] = useState(false);
  const [reloadVersion, setReloadVersion] = useState(0);
  const [selectedKeys, setSelectedKeysState] = useState<Set<string>>(new Set());
  const { currentUser } = useAuth();
  const pathname = usePathname();
  const previousPathname = useRef(pathname);
  const ownerKey = currentUser?.id ?? "guest";
  const activeOwner = useRef(ownerKey);
  const loadedOwner = useRef(ownerKey);
  const cartHasLoaded = useRef(false);
  const mutationEpochRef = useRef(0);
  const pendingLineOpsRef = useRef<Map<string, Promise<unknown>>>(new Map());
  useEffect(() => { activeOwner.current = ownerKey; }, [ownerKey]);
  const [voucherChoice, setVoucherChoice] = useState({ owner: "", codes: NO_CODES });
  // The latest choice, for work that finishes later. `aside` waits for the end of a Buy now; `arrived` came with the
  // address since the cart was last read. Storage is a copy, so a blocked one costs nothing until the page reloads.
  const vouchers = useRef({ owner: "", codes: NO_CODES, aside: NO_CODES, arrived: NO_CODES });
  const voucherCodes = voucherChoice.owner === ownerKey ? voucherChoice.codes : NO_CODES;
  const saveVouchers = useCallback((codes: string[], aside: string[]) => {
    // The owner is always a signed-in customer; work left over from another one, or a guest, changes nothing.
    if (vouchers.current.owner !== ownerKey) return;
    vouchers.current = { ...vouchers.current, codes, aside };
    setVoucherChoice({ owner: ownerKey, codes });
    try {
      sessionStorage.setItem(vouchersKey(ownerKey), JSON.stringify(codes));
      sessionStorage.setItem(vouchersBeforeBuyNowKey(ownerKey), JSON.stringify(aside));
    } catch {
      // Best-effort, like the ticks; the choice still works in memory.
    }
  }, [ownerKey]);
  const setVoucherCodes = useCallback((codes: string[]) => saveVouchers(codes, vouchers.current.aside), [saveVouchers]);
  const activityIdsKey = JSON.stringify([...new Set(items.map((item) => item.activityId))].sort());
  // Products already read for a longer cart still answer for a shorter one, so a removal does not blank the page.
  const activitiesReady = useMemo(() => {
    if (activityData.key === activityIdsKey) return true;
    const loadedIds = new Set(JSON.parse(activityData.key) as string[]);
    return !activityData.failed && (JSON.parse(activityIdsKey) as string[]).every((id) => loadedIds.has(id));
  }, [activityData, activityIdsKey]);
  const activities = useMemo(() => activitiesReady ? activityData.activities : [], [activitiesReady, activityData]);
  const loadedActivities = useRef({ ids: new Set<string>(), version: 0 });
  const activitiesFailed = activitiesReady && activityData.failed;

  useEffect(() => {
    let active = true;
    const ownerChanged = loadedOwner.current !== ownerKey;
    loadedOwner.current = ownerKey;
    if (ownerChanged || !cartHasLoaded.current) {
      cartHasLoaded.current = false;
      // A switch of owner must not leave the previous cart visible.
      setMounted(false);
      setItems([]);
      setSelectedKeysState(new Set());
    }
    // This is async loading status for the request initiated by this effect.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setItemsLoading(true);
    setItemsLoadError(false);
    const userId=ownerKey === "guest" ? null : ownerKey;
    const requestEpoch = mutationEpochRef.current;
    if (userId) {
      commerce.getCart(userId)
        .then((nextItems) => {
          if (!active) return;
          if (mutationEpochRef.current === requestEpoch) {
            setItems(nextItems);
            try {
              const saved = sessionStorage.getItem(`customer-cart-selection-${userId}`);
              const ticked = saved ? JSON.parse(saved) as string[] : [];
              const left = ticked.filter((key) => nextItems.some((item) => cartItemKey(item) === key));
              setSelectedKeysState(new Set(saved ? left : nextItems.map(cartItemKey)));
              // That purchase has ended. A voucher that came with this address is for the next one.
              if (ticked.length > 0 && left.length === 0) setVoucherCodes(vouchers.current.codes.filter((code) => vouchers.current.arrived.includes(code)));
            } catch {
              setSelectedKeysState(new Set(nextItems.map(cartItemKey)));
            }
            vouchers.current.arrived = NO_CODES;
          }
          setMounted(true);
          setItemsLoading(false);
          cartHasLoaded.current = true;
        })
        .catch(() => {
          if (!active) return;
          setItemsLoadError(true);
          setMounted(true);
          setItemsLoading(false);
          cartHasLoaded.current = true;
        });
    }
    else {
      guestCart.getGuestCart().then((nextItems) => {
        if (!active) return;
        if (mutationEpochRef.current === requestEpoch) {
          setItems(nextItems);
          try {
            const saved = sessionStorage.getItem("customer-cart-selection-guest");
            setSelectedKeysState(saved ? new Set((JSON.parse(saved) as string[]).filter((key) => nextItems.some((item) => cartItemKey(item) === key))) : new Set(nextItems.map(cartItemKey)));
          } catch {
            setSelectedKeysState(new Set(nextItems.map(cartItemKey)));
          }
        }
        setMounted(true);
        setItemsLoading(false);
        cartHasLoaded.current = true;
      }).catch(() => { if (active) { setItemsLoadError(true); setMounted(true); setItemsLoading(false); cartHasLoaded.current = true; } });
    }
    return () => { active = false; };
  }, [ownerKey, reloadVersion, setVoucherCodes]);

  // A layout effect, so checkout never shows a full price that can be paid before the vouchers are known.
  useLayoutEffect(() => {
    if (ownerKey === "guest") return;
    const isNewOwner = vouchers.current.owner !== ownerKey;
    if (isNewOwner) {
      vouchers.current = { owner: ownerKey, codes: readSavedCodes(vouchersKey(ownerKey)), aside: readSavedCodes(vouchersBeforeBuyNowKey(ownerKey)), arrived: NO_CODES };
    }
    const isVoucherPage = pathname === "/customer/cart" || pathname === "/customer/checkout";
    const incoming = isVoucherPage ? readVoucherCodes(window.location.search) : NO_CODES;
    if (!isNewOwner && incoming.length === 0) return;
    const { codes, aside, arrived } = vouchers.current;
    vouchers.current.arrived = mergeVoucherCodes(incoming, arrived);
    saveVouchers(mergeVoucherCodes(incoming, codes), aside);
    // One home only: left in the address, Back or a reload would bring back a voucher the customer has removed.
    if (incoming.length > 0) removeAddressParam("voucher");
  }, [ownerKey, pathname, saveVouchers]);

  useEffect(() => {
    const previous = previousPathname.current;
    previousPathname.current = pathname;
    const leftCheckoutForOrders =
      (previous === "/customer/checkout" || previous.startsWith("/customer/checkout/"))
      && (pathname === "/customer/orders" || pathname.startsWith("/customer/orders/"));
    if (!mounted || !leftCheckoutForOrders) return;
    const showItems = (nextItems: CartItem[]) => { if (activeOwner.current === ownerKey) setItems(nextItems); };

    // Checkout removes purchased lines on the server. Re-read the cart when the
    // paid order opens so the persistent customer header cannot keep showing
    // the pre-payment badge (and partial checkout keeps any unpurchased lines).
    if (currentUser) {
      void commerce.getCart(currentUser.id).then(showItems).catch(() => undefined);
    } else {
      void guestCart.getGuestCart().then(showItems).catch(() => undefined);
    }
  }, [currentUser, mounted, ownerKey, pathname]);

  useEffect(() => {
    const activityIds = JSON.parse(activityIdsKey) as string[];
    if (activityIds.length === 0) return;
    const loaded = loadedActivities.current;
    if (loaded.version === activityReloadVersion && activityIds.every((id) => loaded.ids.has(id))) return;

    let active = true;
    getActivitiesByIds(activityIds)
      .then((nextActivities) => {
        if (!active) return;
        loadedActivities.current = { ids: new Set(activityIds), version: activityReloadVersion };
        setActivityData({ key: activityIdsKey, activities: nextActivities, failed: false });
      })
      .catch(() => {
        if (!active) return;
        loadedActivities.current = { ids: new Set(), version: activityReloadVersion };
        setActivityData({ key: activityIdsKey, activities: [], failed: true });
      });

    return () => { active = false; };
  }, [activityIdsKey, activityReloadVersion]);

  useEffect(() => {
    // Right after sign-in is resolved the page still holds the empty guest cart; saving that would wipe the
    // selection this account had before the reload.
    if (!mounted || itemsLoadError || !cartHasLoaded.current || loadedOwner.current !== ownerKey) return;
    try {
      sessionStorage.setItem(`customer-cart-selection-${currentUser?.id ?? "guest"}`, JSON.stringify([...selectedKeys]));
    } catch {
      // Selection persistence is best-effort; checkout still works in-memory.
    }
  }, [currentUser?.id, itemsLoadError, mounted, ownerKey, selectedKeys]);

  useEffect(() => {
    const validKeys = new Set(items.map(cartItemKey));
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSelectedKeysState((prev) => {
      const next = new Set([...prev].filter((k) => validKeys.has(k)));
      return next.size === prev.size ? prev : next;
    });
    // However it was paid, the purchase ends when its last ticked line leaves the cart, and the vouchers end with it.
    if (cartHasLoaded.current && selectedKeys.size > 0 && ![...selectedKeys].some((key) => validKeys.has(key))) setVoucherCodes([]);
    // Only for a change of the cart: ticks may name a line that this page has not read yet.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items]);

  useEffect(() => {
    // cartHasLoaded turns false as soon as the owner changes, before `mounted` does.
    if (pathname !== "/customer/cart" || !mounted || itemsLoading || itemsLoadError || !cartHasLoaded.current) return;
    const { owner, codes, aside } = vouchers.current;
    if (owner === ownerKey && aside.length > 0) saveVouchers(mergeVoucherCodes(codes, aside), []);
    try {
      const saved = sessionStorage.getItem(beforeBuyNowKey(ownerKey));
      if (!saved) return;
      sessionStorage.removeItem(beforeBuyNowKey(ownerKey));
      const inCart = new Set(items.map(cartItemKey));
      const restored = (JSON.parse(saved) as string[]).filter((key) => inCart.has(key));
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setSelectedKeysState((prev) => new Set([...prev, ...restored]));
    } catch {
      // Best-effort, like the selection above.
    }
  }, [items, itemsLoadError, itemsLoading, mounted, ownerKey, pathname, saveVouchers]);

  const toggleSelected = useCallback((key: string) => {
    setSelectedKeysState((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const setAllSelected = useCallback((selected: boolean, keys?: string[]) => {
    setSelectedKeysState(selected ? new Set(keys ?? items.map(cartItemKey)) : new Set());
  }, [items]);

  // Outlet-group selection. Unlike setAllSelected (which replaces the whole
  // selection), this merges or subtracts only the given keys, so ticking one
  // outlet never clears another outlet's selection.
  const setGroupSelected = useCallback((keys: string[], selected: boolean) => {
    setSelectedKeysState((prev) => {
      const next = new Set(prev);
      for (const key of keys) {
        if (selected) next.add(key);
        else next.delete(key);
      }
      return next;
    });
  }, []);

  const replaceSelectedKeys = useCallback((keys: string[]) => {
    setSelectedKeysState(new Set(keys));
    try {
      const selectionKey = `customer-cart-selection-${currentUser?.id ?? "guest"}`;
      // A caller that drops ticked lines (trip checkout) chose the whole selection; do not add earlier ticks to it later.
      const previous = JSON.parse(sessionStorage.getItem(selectionKey) ?? "[]") as string[];
      if (previous.some((key) => !keys.includes(key))) sessionStorage.removeItem(beforeBuyNowKey(currentUser?.id ?? "guest"));
      sessionStorage.setItem(selectionKey, JSON.stringify(keys));
    } catch {
      // Selection persistence is best-effort; checkout still works in-memory.
    }
  }, [currentUser]);

  const enqueueLineOp = useCallback(<T,>(lineKey: string, op: () => Promise<T>): Promise<T> => {
    const previous = pendingLineOpsRef.current.get(lineKey) ?? Promise.resolve();
    const run = previous.catch(() => undefined).then(() => {
      mutationEpochRef.current += 1;
      return op();
    });
    const tracked = run.finally(() => {
      if (pendingLineOpsRef.current.get(lineKey) === tracked) {
        pendingLineOpsRef.current.delete(lineKey);
      }
    });
    pendingLineOpsRef.current.set(lineKey, tracked);
    return tracked;
  }, []);

  const addItem = useCallback(async (item: CartItem, idempotencyKey?: string) => {
    mutationEpochRef.current += 1;
    if (idempotencyKey && !currentUser) throw new Error("trip_checkout_requires_authenticated_cart");
    const result = currentUser
      ? await commerce.addToCart(currentUser.id, item, idempotencyKey)
      : { items: await guestCart.addGuestCartItem(item) };
    const nextItems = result.items;
    const savedLine = nextItems.find((candidate) => canMergeCartItemLines(candidate, item));
    if (!savedLine?.cartItemId) throw new Error("cart_line_not_saved");
    const key = cartItemKey(savedLine);
    if (activeOwner.current === ownerKey) {
      setItems(nextItems);
      setSelectedKeysState((previous) => new Set([...previous, key]));
    }
    return key;
  }, [currentUser, ownerKey]);

  const buyNow = useCallback((item: CartItem) => {
    // Quantity changes, or an earlier Buy now, that are still being saved.
    const pending = [...pendingLineOpsRef.current.values()];
    if (itemsLoading) return Promise.reject(new Error("cart_not_loaded"));
    return enqueueLineOp("buy-now", async () => {
      await Promise.allSettled(pending);
      const isOwner = () => activeOwner.current === ownerKey;
      const findLine = (lines: CartItem[]) => lines.find((candidate) => canMergeCartItemLines(candidate, item));
      let lines = items;
      if (itemsLoadError || pending.length > 0) {
        lines = currentUser ? await commerce.getCart(currentUser.id) : await guestCart.getGuestCart();
      }
      let line = findLine(lines);
      if (!line) {
        lines = currentUser ? (await commerce.addToCart(currentUser.id, item)).items : await guestCart.addGuestCartItem(item);
        // Shown even if the quantity below cannot be corrected: the line is in the cart now.
        if (isOwner()) setItems(lines);
        line = findLine(lines);
      }
      if (!line?.cartItemId) throw new Error("cart_line_not_saved");
      const key = cartItemKey(line);
      // The server adds to a line this page did not know about, so the quantity can differ even after adding.
      if (line.qty !== item.qty) {
        lines = currentUser
          ? await commerce.updateCartQty(currentUser.id, line.cartItemId, item.qty)
          : await guestCart.updateGuestCartQty(key, item.qty);
      }
      if (!isOwner()) throw new Error("cart_owner_changed");
      try {
        const saved = JSON.parse(sessionStorage.getItem(beforeBuyNowKey(ownerKey)) ?? "[]") as string[];
        sessionStorage.setItem(beforeBuyNowKey(ownerKey), JSON.stringify([...new Set([...saved, ...selectedKeys])]));
      } catch {
        // Selection persistence is best-effort; checkout still works in-memory.
      }
      saveVouchers([], mergeVoucherCodes(vouchers.current.codes, vouchers.current.aside));
      setItems(lines);
      setItemsLoadError(false);
      setSelectedKeysState(new Set([key]));
    });
  }, [currentUser, enqueueLineOp, items, itemsLoadError, itemsLoading, ownerKey, saveVouchers, selectedKeys]);

  const updateQty = useCallback(async (index: number, qty: number) => {
    const item = items[index];
    if (!item) return;
    if (!item.cartItemId) throw new Error("cart_line_not_saved");
    const cartItemId = item.cartItemId;
    const key = cartItemKey(item);
    await enqueueLineOp(cartItemId, async () => {
      const nextItems = currentUser
        ? await commerce.updateCartQty(currentUser.id, cartItemId, qty)
        : await guestCart.updateGuestCartQty(key, qty);
      if (activeOwner.current === ownerKey) setItems(nextItems);
    });
  }, [currentUser, enqueueLineOp, items, ownerKey]);

  const removeItem = useCallback(async (index: number) => {
    const item = items[index];
    if (!item) return;
    if (!item.cartItemId) throw new Error("cart_line_not_saved");
    const cartItemId = item.cartItemId;
    const key = cartItemKey(item);
    await enqueueLineOp(cartItemId, async () => {
      const nextItems = currentUser
        ? await commerce.removeFromCart(currentUser.id, cartItemId)
        : await guestCart.removeGuestCartItem(key);
      if (activeOwner.current === ownerKey) setItems(nextItems);
    });
  }, [currentUser, enqueueLineOp, items, ownerKey]);

  const removeItems = useCallback(async (keys: string[]) => {
    const uniqueKeys = [...new Set(keys)];
    if (uniqueKeys.length === 0) return;
    if (currentUser) {
      try {
        await commerce.clearCartItems(currentUser.id, uniqueKeys);
      } catch (error) {
        // A lost response does not tell us whether the delete committed.
        try {
          const reconciled = await commerce.getCart(currentUser.id);
          if (activeOwner.current === ownerKey) setItems(reconciled);
        } catch {
          if (activeOwner.current === ownerKey) setItemsLoadError(true);
        }
        throw error;
      }
      try {
        const nextItems = await commerce.getCart(currentUser.id);
        if (activeOwner.current === ownerKey) setItems(nextItems);
      } catch (error) {
        const removedSet = new Set(uniqueKeys);
        if (activeOwner.current === ownerKey) {
          setItems((current) => current.filter((item) => !removedSet.has(cartItemKey(item))));
        }
        throw error;
      }
      return;
    }
    let latestItems = items;
    try {
      for (const key of uniqueKeys) {
        latestItems = await guestCart.removeGuestCartItem(key);
      }
    } catch (error) {
      try {
        latestItems = await guestCart.getGuestCart();
      } catch {
        if (activeOwner.current === ownerKey) setItemsLoadError(true);
      }
      throw error;
    } finally {
      if (activeOwner.current === ownerKey) setItems(latestItems);
    }
  }, [currentUser, items, ownerKey]);

  const updateStayDetails = useCallback(async (index: number, details: StayBookingDetails) => {
    const item = items[index];
    if (!item?.cartItemId) throw new Error("cart_line_not_saved");
    const nextItems = currentUser
      ? await commerce.updateCartStayDetails(currentUser.id, item.cartItemId, details)
      : await guestCart.updateGuestCartStayDetails(item.cartItemId, details);
    if (activeOwner.current === ownerKey) setItems(nextItems);
  }, [currentUser, items, ownerKey]);

  const clear = useCallback(async () => {
    if (currentUser) await commerce.clearCart(currentUser.id);
    else await guestCart.clearGuestCart();
    if (activeOwner.current === ownerKey) setItems([]);
  }, [currentUser, ownerKey]);

  const reloadItems = useCallback(() => setReloadVersion((version) => version + 1), []);
  const reloadActivities = useCallback(() => setActivityReloadVersion((version) => version + 1), []);

  const selectedItems = items.filter((item) => selectedKeys.has(cartItemKey(item)));

  const totals = useCallback(
    (vouchers?: Voucher[], slotPrices?: Map<string, number>) => cartTotals(selectedItems.map(item => ({...item, priceOverride:item.priceOverride ?? (item.slotId ? slotPrices?.get(item.slotId) : undefined)})), activities, vouchers),
    [selectedItems, activities],
  );

  const count = mounted ? items.length : 0;

  return (
    <CartContext.Provider
      value={{ items, itemsLoading, itemsLoadError, reloadItems, count, activities, activitiesReady, activitiesFailed, reloadActivities, selectedKeys, selectedItems, toggleSelected, setAllSelected, setGroupSelected, setSelectedKeys: replaceSelectedKeys, voucherCodes, setVoucherCodes, addItem, buyNow, updateQty, removeItem, removeItems, updateStayDetails, clear, totals }}
    >
      {children}
    </CartContext.Provider>
  );
}

export function useCart(): CartContextValue {
  const ctx = useContext(CartContext);
  if (!ctx) throw new Error("useCart must be used within CartProvider");
  return ctx;
}
