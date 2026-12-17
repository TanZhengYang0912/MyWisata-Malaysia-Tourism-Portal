"use client";

import Image from "next/image";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";

/**
 * Home's vendor invitation (approved B2 Home, card layout chosen 2026-12-17): the title and one action sit inside the
 * illustration's own card. Desktop: words and stall side by side as one centred group. Phones: stall on top, centred
 * on the vendor, words below.
 */
export function HomeVendorBand({ sectionClassName, wrapClassName }: { sectionClassName: string; wrapClassName: string }) {
  const { t } = useTranslation("customer");
  return (
    <section data-reveal-section="" aria-labelledby="home-vendor-heading" className={`overflow-hidden ${sectionClassName}`}>
      <div className={wrapClassName}>
        {/* #edeffc and #020266 are the illustration's own background and counter strip, so the card and the picture
            join without a seam. The desktop strip is the picture's 6.6 % strip carried across the whole card. */}
        <div className="relative flex flex-col-reverse overflow-hidden rounded-[20px] bg-[#edeffc] min-[861px]:h-[clamp(360px,36vw,520px)] min-[861px]:flex-row min-[861px]:justify-center min-[861px]:gap-[clamp(24px,3vw,48px)] min-[861px]:rounded-[28px]">
          <span aria-hidden="true" className="absolute inset-x-0 bottom-0 hidden h-[6.6%] bg-[#020266] min-[861px]:block" />
          <div className="relative z-10 flex flex-col items-start justify-center px-[22px] pb-7 pt-6 min-[861px]:h-[93.4%] min-[861px]:p-0">
            <h2 id="home-vendor-heading" data-reveal="" className="m-0 max-w-[11ch] font-[family-name:var(--font-display)] text-[clamp(36px,4.4vw,64px)] font-black leading-[.95] tracking-[-0.035em] text-primary">
              {t("ui.home.vendor.title")}
            </h2>
            <div data-reveal="" className="mt-7">
              <Button asChild size="lg" className="group/vendor">
                <Link href="/customer/profile/register-vendor">
                  {t("ui.home.vendor.cta")}
                  <ArrowRight aria-hidden="true" className="transition-transform motion-reduce:transition-none group-hover/vendor:translate-x-1" />
                </Link>
              </Button>
            </div>
          </div>
          {/* Desktop: a box as tall as the card showing the picture's right 58 % (the stall; the left of the picture is
              empty background). Phones: a square, the picture at 180 % width so the vendor sits in the middle. */}
          <div data-reveal="" className="relative aspect-square w-full flex-none overflow-hidden min-[861px]:aspect-auto min-[861px]:h-full min-[861px]:w-[calc(clamp(360px,36vw,520px)*.87)]">
            <Image
              src="/customer/home/vendor-setup-stall.webp"
              alt=""
              width={1600}
              height={1066}
              sizes="(min-width: 861px) 780px, 180vw"
              className="absolute bottom-0 left-[-81.4%] h-auto w-[180%] max-w-none min-[861px]:left-auto min-[861px]:right-0 min-[861px]:h-full min-[861px]:w-auto"
            />
          </div>
        </div>
      </div>
    </section>
  );
}
