"use client";

import { Check, Pause, Play } from "lucide-react";
import { Fragment, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/components/utils";
import { BRAND_NAME, DEMO_PICKUP_CODE } from "@/lib/i18n/invariant-tokens";

const STEP_KEYS = ["choose", "pay", "show"] as const;
// Parts per phone screen; each part rises in 160 ms after the one before, so a step waits 3200 ms + 160 ms per part.
const SCREEN_PARTS = [3, 3, 2];
const stepWait = (step: number) => 3200 + SCREEN_PARTS[step] * 160;

type QrCells = { size: number; cells: [number, number][] };

// A real QR: scanning the demo phone opens the site's Home. qrcode loads only once the phone is on screen or the QR step is picked.
async function loadHomeQr(): Promise<QrCells> {
  const QRCode = (await import("qrcode")).default;
  const origin = process.env.NEXT_PUBLIC_SITE_URL || window.location.origin;
  const { modules } = QRCode.create(`${origin}/customer`, { errorCorrectionLevel: "M" });
  const cells: [number, number][] = [];
  for (let y = 0; y < modules.size; y += 1) for (let x = 0; x < modules.size; x += 1) if (modules.get(y, x)) cells.push([x, y]);
  return { size: modules.size, cells };
}

function Part({ index, children, className = "" }: { index: number; children: ReactNode; className?: string }) {
  return (
    <div className={`animate-[home-part-in_.5s_cubic-bezier(.2,.8,.2,1)_both] motion-reduce:animate-none ${className}`} style={{ animationDelay: `${index * 160}ms` }}>
      {children}
    </div>
  );
}

/** Home's "Order ahead" band (approved B2 Home): three steps beside a drawn phone that loops them, with a pause button (WCAG 2.2.2). */
export function HomeOrderAhead() {
  const { t } = useTranslation("customer");
  const [step, setStep] = useState(0);
  const [visible, setVisible] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [paused, setPaused] = useState(false);
  const [qr, setQr] = useState<QrCells | null>(null);
  const phoneRef = useRef<HTMLDivElement>(null);
  // Time left on the current step, so pausing or scrolling away and back resumes where the bar stopped.
  const left = useRef({ step: 0, ms: stepWait(0) });

  useEffect(() => {
    const query = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    if (!query) return;
    const update = () => setReducedMotion(query.matches);
    update();
    query.addEventListener?.("change", update);
    return () => query.removeEventListener?.("change", update);
  }, []);

  // Plays only while 40 % of the phone is on screen; leaving pauses, coming back resumes the current step.
  useEffect(() => {
    const phone = phoneRef.current;
    if (!phone || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), { threshold: 0.4 });
    observer.observe(phone);
    return () => observer.disconnect();
  }, []);

  const isPlaying = visible && !reducedMotion && !paused;

  useEffect(() => {
    if (left.current.step !== step) left.current = { step, ms: stepWait(step) };
    if (!isPlaying) return;
    const startedAt = Date.now();
    const timer = window.setTimeout(() => setStep((step + 1) % STEP_KEYS.length), left.current.ms);
    return () => {
      window.clearTimeout(timer);
      if (left.current.step === step) left.current.ms = Math.max(0, left.current.ms - (Date.now() - startedAt));
    };
  }, [step, isPlaying]);

  useEffect(() => {
    if (qr || (!visible && step !== 2)) return;
    let isCurrent = true;
    loadHomeQr().then((next) => { if (isCurrent) setQr(next); }, () => {});
    return () => { isCurrent = false; };
  }, [qr, visible, step]);

  const screens: ReactNode[] = [
    <Fragment key="choose">
      <Part index={0}><p className="m-0 mt-1.5 font-[family-name:var(--font-display)] text-[30px] font-extrabold text-primary">{t("ui.home.orderAhead.phone.stall")}</p></Part>
      <Part index={1} className="grid aspect-square content-center justify-items-center gap-2.5 rounded-2xl bg-white shadow-[0_10px_30px_rgba(1,0,102,.12)]">
        {/* eslint-disable-next-line @next/next/no-img-element -- decorative mark in a drawn phone */}
        <img src="/branding/mylawatan-mark-transparent.png" alt="" className="w-1/2" />
        <span className="font-[family-name:var(--font-display)] text-[22px] font-black text-primary">{BRAND_NAME.slice(0, 2)}<span className="text-[#c99f00]">{BRAND_NAME.slice(2)}</span></span>
      </Part>
      <Part index={2}><span className={cn(buttonVariants({ size: "lg" }), "pointer-events-none w-full")}>{t("ui.home.orderAhead.phone.buyNow")}</span></Part>
    </Fragment>,
    <Fragment key="pay">
      <Part index={0} className="mt-10 flex justify-center"><span className="grid size-16 place-items-center rounded-full bg-[#047857] text-white"><Check size={32} strokeWidth={3} /></span></Part>
      <Part index={1}><p className="m-0 text-center font-[family-name:var(--font-display)] text-[21px] font-semibold text-primary">{t("ui.home.orderAhead.phone.paid")}</p></Part>
      <Part index={2}><p className="m-0 text-center text-xs font-semibold text-[#047857]">{t("ui.home.orderAhead.phone.ready")}</p></Part>
    </Fragment>,
    <div key="show" className="grid justify-items-center gap-3 rounded-2xl bg-white p-4">
      {/* Light-theme navy on light grey in every theme: an inverted (light on dark) QR fails on some scanners. */}
      <Part index={0} className="aspect-square w-full max-w-[180px] rounded-2xl bg-[#eef2ff] p-3">
        {qr && (
          <svg viewBox={`0 0 ${qr.size} ${qr.size}`} className="block w-full" shapeRendering="crispEdges">
            {qr.cells.map(([x, y]) => <rect key={`${x}-${y}`} x={x} y={y} width="1" height="1" fill="#010066" />)}
          </svg>
        )}
      </Part>
      <Part index={1}><span className="font-[family-name:var(--font-ibm-plex-mono)] text-xs font-bold tracking-[.12em] text-primary">{DEMO_PICKUP_CODE}</span></Part>
    </div>,
  ];

  return (
    <section aria-labelledby="home-order-heading" data-reveal-section="" className="bg-[linear-gradient(90deg,color-mix(in_srgb,var(--primary)_95%,transparent)_0%,color-mix(in_srgb,var(--primary)_84%,transparent)_48%,color-mix(in_srgb,var(--primary)_50%,transparent)_100%),url(/customer/home/order-pickup-handoff.webp)] bg-cover bg-center">
      <div className="mx-auto grid max-w-7xl items-center gap-[clamp(32px,6vw,96px)] px-4 py-[52px] sm:px-6 min-[961px]:grid-cols-[minmax(0,1fr)_minmax(300px,440px)] min-[961px]:py-[72px] lg:px-8">
        <div>
          <h2 id="home-order-heading" data-reveal="" className="m-0 mb-7 font-[family-name:var(--font-display)] text-[clamp(36px,4.4vw,60px)] font-black leading-[.95] tracking-[-0.03em] whitespace-pre-line text-white">
            {t("ui.home.orderAhead.title")}
          </h2>
          <ol className="m-0 grid list-none gap-2 p-0">
            {STEP_KEYS.map((key, index) => {
              const isCurrent = index === step;
              return (
                <li key={key} data-reveal="">
                  <button
                    type="button"
                    aria-current={isCurrent ? "step" : undefined}
                    onClick={() => setStep(index)}
                    className={`relative flex w-full items-center gap-4 overflow-hidden rounded-2xl px-4 py-3.5 text-left text-lg font-bold text-white transition-colors focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-accent ${isCurrent ? "bg-white/10 shadow-[inset_0_0_0_1px_rgba(255,255,255,.22)]" : "hover:bg-white/5"}`}
                  >
                    <span className={`grid size-11 shrink-0 place-items-center rounded-full font-[family-name:var(--font-display)] text-xl font-black ${isCurrent ? "bg-accent text-primary" : "bg-white/[.14]"}`}>{index + 1}</span>
                    {t(`ui.home.orderAhead.steps.${key}`)}
                    {isCurrent && !reducedMotion && (
                      <span aria-hidden="true" className="absolute bottom-0 left-0 h-[3px] animate-[home-step-fill_linear_forwards] bg-accent" style={{ animationDuration: `${stepWait(index)}ms`, animationPlayState: isPlaying ? "running" : "paused" } as CSSProperties} />
                    )}
                  </button>
                </li>
              );
            })}
          </ol>
        </div>
        <div className="grid justify-items-center gap-5">
          <div ref={phoneRef} data-reveal="" aria-hidden="true" className="relative h-[600px] w-[300px] rounded-[44px] bg-[#0b0a3a] p-3 shadow-[0_30px_80px_rgba(0,0,0,.35)]">
            <span className="absolute left-1/2 top-5 z-10 h-6 w-[90px] -translate-x-1/2 rounded-full bg-[#0b0a3a]" />
            <div key={step} className="grid h-full content-start gap-3 overflow-hidden rounded-[34px] bg-background px-4 pb-4 pt-[54px]">
              {screens[step]}
            </div>
          </div>
          {!reducedMotion && (
            <button
              type="button"
              aria-label={t(paused ? "ui.home.orderAhead.play" : "ui.home.orderAhead.pause")}
              onClick={() => setPaused(!paused)}
              className="grid size-11 cursor-pointer place-items-center rounded-full bg-white text-primary shadow-[0_6px_20px_rgba(0,0,0,.25)] transition-colors hover:bg-accent active:bg-accent focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              {paused ? <Play size={18} fill="currentColor" strokeWidth={0} /> : <Pause size={18} fill="currentColor" strokeWidth={0} />}
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
