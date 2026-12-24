"use client";

// P4 — Member 4: QR code for affiliate links. CLAUDE-P4-EXTRAS-2.md Extra 4.
//
// The QR just encodes whatever URL the caller resolves — no new tracking
// path, no separate redirect. A scan hits the exact same `/r/[code]/[slug]`
// (or plain, non-affiliate) URL a click on the share button would, so
// attribution, the fraud guards, the click cap, and eligibility all apply
// completely unchanged. `resolveUrl` is a function, not a plain string,
// specifically so callers that need a network round-trip to resolve it
// (ShareButton's buildShareUrl(), which may call POST /api/affiliate/link)
// only pay that cost when the user actually opens the QR modal, not on
// every render — same lazy-resolution shape ShareButton itself already
// uses for its own share actions.

import { useEffect, useRef, useState, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { Download, QrCode as QrCodeIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

interface AffiliateQrCodeProps {
  /** Resolves the URL to encode. Called once per modal open, not per render. */
  resolveUrl: () => Promise<string> | string;
  /** Shown under the QR and used as the download filename's basis. */
  label: string;
  /**
   * "text" (default) — a small outline text button, for the affiliate
   * dashboard's "My link" row. "icon" — a large circular icon button
   * matching ShareButton's own w-12 h-12 icon row. "compact" — a tiny
   * icon-only trigger matching ShareButton's compact grid-card variant.
   * "menuItem" — a text row inside ShareButton's menu.
   */
  variant?: "text" | "icon" | "compact" | "menuItem";
  /** Called as the dialog opens, e.g. to close the menu the trigger sits in. */
  onOpen?: () => void;
  /** Gets the focus back when the dialog closes. Default: the button that opened it; a menu item is hidden by then. */
  returnFocusRef?: RefObject<HTMLButtonElement | null>;
}

/** One row of ShareButton's menu; exported so the QR row and its neighbours match. */
export const SHARE_MENU_ITEM_CLASS =
  "flex min-h-10 w-full cursor-pointer items-center rounded-[8px] px-3 text-left text-sm text-foreground transition-colors hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:cursor-wait disabled:opacity-60";

function fileNameFor(label: string): string {
  const slug = label.replace(/[^a-z0-9]+/gi, "-").toLowerCase().replace(/^-+|-+$/g, "") || "mylawatan";
  return `mylawatan-qr-${slug}.png`;
}

export function AffiliateQrCode({ resolveUrl, label, variant = "text", onOpen, returnFocusRef }: AffiliateQrCodeProps) {
  const { t } = useTranslation("admin");
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  async function handleOpen() {
    onOpen?.();
    setOpen(true);
    setUrl(null);
    setError(null);
    try {
      setUrl(await resolveUrl());
    } catch {
      setError(t("affiliate.qr.errors.generate"));
    }
  }

  useEffect(() => {
    if (!open || !url || !canvasRef.current) return;
    let cancelled = false;
    // Loaded on first open: share buttons sit on every browse card, the QR is rarely drawn.
    import("qrcode")
      .then(({ default: QRCode }) => {
        const canvas = canvasRef.current;
        if (cancelled || !canvas) return;
        return QRCode.toCanvas(canvas, url, { width: 240, margin: 2 });
      })
      .catch(() => {
        if (!cancelled) setError(t("affiliate.qr.errors.render"));
      });
    return () => { cancelled = true; };
  }, [open, t, url]);

  function download() {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const anchor = document.createElement("a");
    anchor.download = fileNameFor(label);
    anchor.href = canvas.toDataURL("image/png");
    anchor.click();
  }

  return (
    <>
      {variant === "compact" && (
        <button
          ref={triggerRef}
          type="button"
          onClick={handleOpen}
          aria-label={t("affiliate.qr.showFor", { label })}
          title={t("affiliate.qr.show")}
          className="flex h-8 w-8 items-center justify-center rounded-full bg-white/90 transition"
        >
          <QrCodeIcon size={14} stroke="#334155" />
        </button>
      )}
      {variant === "icon" && (
        <Button
          ref={triggerRef}
          variant="icon"
          size="icon"
          className="w-12 h-12"
          onClick={handleOpen}
          title={t("affiliate.qr.show")}
          aria-label={t("affiliate.qr.showFor", { label })}
        >
          <QrCodeIcon size={18} />
        </Button>
      )}
      {variant === "text" && (
        <Button
          ref={triggerRef}
          variant="outline"
          size="sm"
          onClick={handleOpen}
          className="h-9 px-3.5 text-xs font-medium"
        >
          <QrCodeIcon size={14} aria-hidden="true" /> {t("affiliate.qr.showShort")}
        </Button>
      )}
      {variant === "menuItem" && (
        <button ref={triggerRef} type="button" onClick={handleOpen} className={SHARE_MENU_ITEM_CLASS}>{t("share.actions.qrCode")}</button>
      )}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          className="sm:max-w-sm"
          onCloseAutoFocus={(event) => { event.preventDefault(); (returnFocusRef ?? triggerRef).current?.focus(); }}
        >
          <DialogHeader>
            <DialogTitle>{t("affiliate.qr.scanToOpen")}</DialogTitle>
            <DialogDescription>{label}</DialogDescription>
          </DialogHeader>

          <div className="flex flex-col items-center gap-3 py-2">
            {error && <p className="text-sm text-destructive">{error}</p>}
            {!error && !url && <p className="py-10 text-sm text-muted-foreground">{t("affiliate.qr.generating")}</p>}
            <canvas ref={canvasRef} className={url ? "rounded-xl border border-slate-200/80 dark:border-border" : "hidden"} />
            {url && <p className="max-w-full break-all text-center text-xs text-muted-foreground">{url}</p>}
            <Button onClick={download} disabled={!url} className="h-10 w-full font-semibold">
              <Download size={14} aria-hidden="true" /> {t("affiliate.qr.downloadPng")}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
