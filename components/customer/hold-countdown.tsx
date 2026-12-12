"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Clock3 } from "lucide-react";

type HoldCountdownProps = {
  expiresAt: string;
  serverNow?: string | null;
  onExpired?: () => void;
  className?: string;
};

function initialRemainingSeconds(expiresAtMs: number, serverNow?: string | null): number {
  const parsedServerNow = serverNow ? Date.parse(serverNow) : Number.NaN;
  const nowMs = Number.isFinite(parsedServerNow) ? parsedServerNow : Date.now();
  return Math.max(0, Math.ceil((expiresAtMs - nowMs) / 1000));
}

function formatMMSS(totalSeconds: number): string {
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function HoldCountdown({ expiresAt, serverNow = null, onExpired, className = "" }: HoldCountdownProps) {
  const { t } = useTranslation("customer");
  const targetMs = Date.parse(expiresAt);
  const valid = Number.isFinite(targetMs);
  const [secondsLeft, setSecondsLeft] = useState(() => (valid ? initialRemainingSeconds(targetMs, serverNow) : 0));
  const onExpiredRef = useRef(onExpired);
  const firedForRef = useRef<string | null>(null);

  useEffect(() => {
    onExpiredRef.current = onExpired;
  }, [onExpired]);

  useEffect(() => {
    if (!valid) return;

    const parsedServerNow = serverNow ? Date.parse(serverNow) : Number.NaN;
    const baseNowMs = Number.isFinite(parsedServerNow) ? parsedServerNow : Date.now();
    const deadlineMonotonicMs = performance.now() + (targetMs - baseNowMs);

    const tick = () => {
      const next = Math.max(0, Math.ceil((deadlineMonotonicMs - performance.now()) / 1000));
      setSecondsLeft(next);
      if (next <= 0 && firedForRef.current !== expiresAt) {
        firedForRef.current = expiresAt;
        onExpiredRef.current?.();
      }
    };

    tick();
    const interval = window.setInterval(tick, 1000);
    return () => window.clearInterval(interval);
  }, [expiresAt, serverNow, targetMs, valid]);

  if (!valid) return null;

  const urgent = secondsLeft > 0 && secondsLeft <= 120;
  const expired = secondsLeft <= 0;

  return (
    <div
      data-hold-countdown="true"
      role="timer"
      aria-live="polite"
      className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-semibold tabular-nums ${
        expired
          ? "border-destructive/30 bg-destructive/10 text-destructive"
          : urgent
          ? "border-red-300 bg-red-50 text-red-700 dark:border-red-800 dark:bg-red-950/40 dark:text-red-200"
          : "border-amber-300/80 bg-amber-100/70 text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100"
      } ${className}`}
    >
      <Clock3 size={13} aria-hidden="true" className="shrink-0" />
      <span>
        {expired
          ? t("ui.orders.holdExpired")
          : t("ui.orders.holdRemaining", {
              time: formatMMSS(secondsLeft),
            })}
      </span>
    </div>
  );
}
