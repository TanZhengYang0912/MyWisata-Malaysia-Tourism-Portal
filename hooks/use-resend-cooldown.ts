"use client";

import { useEffect, useState } from "react";

/** Shared countdown timer for email / SMS verification code resend buttons. */
export function useResendCooldown(defaultSeconds = 60) {
  const [secondsLeft, setSecondsLeft] = useState(0);

  useEffect(() => {
    if (secondsLeft <= 0) return;
    const timer = window.setTimeout(() => setSecondsLeft((s) => Math.max(0, s - 1)), 1000);
    return () => window.clearTimeout(timer);
  }, [secondsLeft]);

  const start = (seconds = defaultSeconds) => setSecondsLeft(seconds);
  const formatted = `${Math.floor(secondsLeft / 60)}:${String(secondsLeft % 60).padStart(2, "0")}`;

  return { secondsLeft, isCoolingDown: secondsLeft > 0, formatted, start };
}
