"use client";

import { useRef, useState } from "react";
import { MessageCircle } from "lucide-react";
import { useTranslation } from "react-i18next";
import { LocalizedContent } from "@/components/customer/localized-content";
import { useCustomerCapabilityGate } from "@/components/customer/use-customer-capability-gate";
import { useActionFeedback } from "@/components/providers/action-feedback";
import { useSupportChat } from "@/components/providers/support-chat";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { CUSTOMER_CAPABILITY } from "@/lib/auth/customer-capabilities";

/** Starts a chat with an outlet. A chat belongs to one outlet, so several outlets open a chooser first. */
export function OutletChatButton({ outlets, variant = "outline", label }: {
  outlets: Array<{ id: string; name: string; city?: string | null }>;
  variant?: "onDark" | "outline";
  label?: string;
}) {
  const { t } = useTranslation("customer");
  const { t: tCommon } = useTranslation("common");
  const gate = useCustomerCapabilityGate();
  const { selectChat } = useSupportChat();
  const { showFeedback } = useActionFeedback();
  const [isChoosing, setIsChoosing] = useState(false);
  const [isPending, setIsPending] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);

  function handleChat() {
    if (!gate(CUSTOMER_CAPABILITY.ACCOUNT_MUTATION)) return;
    if (outlets.length > 1) setIsChoosing(true);
    else void startChat(outlets[0].id);
  }

  async function startChat(outletId: string) {
    if (isPending) return;
    setIsPending(true);
    try {
      const response = await fetch("/api/customer/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ outletId }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.data?.id) throw new Error("chat could not start");
      setIsChoosing(false);
      selectChat({ kind: "vendor", threadId: payload.data.id });
    } catch {
      showFeedback("error", tCommon("errors.generic"));
    } finally {
      setIsPending(false);
    }
  }

  if (!outlets.length) return null;
  return (
    <>
      <Button ref={buttonRef} type="button" variant={variant} size="lg" onClick={handleChat} disabled={isPending}>
        <MessageCircle aria-hidden="true" /> {label ?? t("ui.shop.chat")}
      </Button>
      {outlets.length > 1 && (
        <Dialog open={isChoosing} onOpenChange={setIsChoosing}>
          <DialogContent
            aria-describedby={undefined}
            className="sm:max-w-md"
            onCloseAutoFocus={(event) => { event.preventDefault(); buttonRef.current?.focus(); }}
          >
            <DialogHeader><DialogTitle className="pr-8 leading-snug">{t("ui.shop.chooseOutlet")}</DialogTitle></DialogHeader>
            <ul className="-mx-3 max-h-[60vh] divide-y divide-border overflow-y-auto">
              {outlets.map((outlet) => (
                <li key={outlet.id}>
                  <button
                    type="button"
                    disabled={isPending}
                    onClick={() => void startChat(outlet.id)}
                    className="flex min-h-12 w-full cursor-pointer flex-col justify-center break-words px-3 py-2.5 text-left text-sm transition-colors hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary disabled:cursor-wait disabled:opacity-60"
                  >
                    <span className="font-semibold text-primary"><LocalizedContent entityType="outlet" entityId={outlet.id} field="name" sourceText={outlet.name} /></span>
                    {outlet.city && <span className="text-xs text-muted-foreground">{outlet.city}</span>}
                  </button>
                </li>
              ))}
            </ul>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
