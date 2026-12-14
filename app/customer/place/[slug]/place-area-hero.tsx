import type { CSSProperties, ReactNode } from "react";
import styles from "./place-area-hero.module.css";

type PlaceAreaHeroProps = {
  kicker?: string;
  title: ReactNode;
  intro: ReactNode | null;
  image: string | null;
  imageAlt: string;
  focusX: string;
  /** Links under the intro, e.g. Get directions on a place page. */
  actions?: ReactNode;
};

/** Landscape hero for state, region and place pages. */
export function PlaceAreaHero({ kicker, title, intro, image, imageAlt, focusX, actions }: PlaceAreaHeroProps) {
  return (
    <header className={`relative isolate mt-3 flex items-end overflow-hidden bg-primary ${styles.frame}`}>
      {image ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={image}
          alt={imageAlt}
          className={`absolute inset-0 h-full w-full ${styles.photo}`}
          style={{ "--hero-focus-x": focusX } as CSSProperties}
        />
      ) : (
        <div className="absolute inset-0 bg-gradient-to-br from-primary via-primary/90 to-slate-700" aria-hidden="true" />
      )}
      <div className={`absolute inset-0 ${styles.shade}`} aria-hidden="true" />
      <div className={`relative max-w-[640px] text-white ${styles.copy}`}>
        {kicker && <p className={`font-bold uppercase text-white/80 ${styles.kicker}`}>{kicker}</p>}
        <h1 className={`font-[family-name:var(--font-display)] font-extrabold ${styles.title}`}>{title}</h1>
        {intro && <p className="max-w-[52ch] text-base text-white/85">{intro}</p>}
        {actions && <div className="mt-5">{actions}</div>}
      </div>
    </header>
  );
}
