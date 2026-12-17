"use client";

import { useEffect, useRef } from "react";

/**
 * Home's scroll reveal (approved B2 Home): every `[data-reveal]` inside a `[data-reveal-section]` rises in once when 12 %
 * of its section is visible. Items stay visible until the root gets `data-reveal-ready`, so nothing is hidden without an
 * observer. The CSS lives in globals.css under `[data-home-reveal]`.
 */
export function useHomeReveal() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = ref.current;
    if (!root || typeof IntersectionObserver === "undefined") return;
    const sections = Array.from(root.querySelectorAll<HTMLElement>("[data-reveal-section]"));
    for (const section of sections) {
      section.querySelectorAll<HTMLElement>("[data-reveal]").forEach((item, index) => item.style.setProperty("--k", String(Math.min(index, 8))));
    }
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        entry.target.setAttribute("data-in", "");
        observer.unobserve(entry.target);
      }
    }, { threshold: 0.12 });
    for (const section of sections) observer.observe(section);
    root.setAttribute("data-reveal-ready", "");
    return () => observer.disconnect();
  }, []);
  return ref;
}
