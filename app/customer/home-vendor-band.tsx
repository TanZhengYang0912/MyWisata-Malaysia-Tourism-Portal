"use client";

import Image from "next/image";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";

/** Home's vendor invitation (approved B2 Home): a photo bleeding off the left edge, a title and one action. */
export function HomeVendorBand({ sectionClassName, wrapClassName }: { sectionClassName: string; wrapClassName: string }) {
  const { t } = useTranslation("customer");
  return (
    <section data-reveal-section="" aria-labelledby="home-vendor-heading" className={`overflow-hidden ${sectionClassName}`}>
      <div className={wrapClassName}>
        <div className="grid items-center gap-[clamp(32px,5vw,88px)] min-[861px]:grid-cols-[6fr_5fr]">
          {/* Photo : title is 6:5 and the photo lines up with the content's left edge (user, 2026-12-17). Phones: full
              width, so the photo bleeds past the 16/24 px page gutter there only. */}
          <div data-reveal="" className="relative h-[260px] max-[860px]:-mx-4 sm:max-[860px]:-mx-6 min-[861px]:h-[clamp(320px,32vw,480px)]">
            <Image src="/customer/home/vendor-setup-stall.webp" alt="" fill sizes="(min-width: 861px) 55vw, 100vw" className="object-cover object-[70%_35%] min-[861px]:rounded-[28px]" />
          </div>
          <div>
            <h2 id="home-vendor-heading" data-reveal="" className="m-0 max-w-[11ch] font-[family-name:var(--font-display)] text-[clamp(40px,4.8vw,72px)] font-black leading-[.95] tracking-[-0.035em] text-primary">
              {t("ui.home.vendor.title")}
            </h2>
            <div data-reveal="" className="mt-8">
              <Button asChild size="lg" className="group/vendor">
                <Link href="/customer/profile/register-vendor">
                  {t("ui.home.vendor.cta")}
                  <ArrowRight aria-hidden="true" className="transition-transform motion-reduce:transition-none group-hover/vendor:translate-x-1" />
                </Link>
              </Button>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
