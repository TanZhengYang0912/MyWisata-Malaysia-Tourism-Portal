import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { Button } from "@/components/ui/button";

type Variant = "default" | "destructive" | "outline" | "danger" | "onDark" | "icon" | "iconOnDark" | "iconDanger";

function classesOf(variant: Variant, size?: "icon"): string[] {
  const markup = renderToStaticMarkup(
    <Button variant={variant} size={size}>
      Go
    </Button>,
  );
  const match = markup.match(/class="([^"]*)"/);
  return (match?.[1] ?? "").split(/\s+/);
}

describe("Button variants", () => {
  it("primary has a yellow edge that rises on hover", () => {
    const c = classesOf("default");
    expect(c).toEqual(expect.arrayContaining([
      "shadow-[inset_0_-4px_0_var(--accent)]",
      "hover:shadow-[inset_0_-6rem_0_var(--accent)]",
      "hover:text-accent-foreground",
    ]));
  });

  it("secondary is a navy outline with a navy edge and a light blue rise", () => {
    const c = classesOf("outline");
    expect(c).toEqual(expect.arrayContaining([
      "border-primary",
      "text-primary",
      "shadow-[inset_0_-3px_0_var(--primary)]",
      "hover:shadow-[inset_0_-6rem_0_var(--secondary)]",
    ]));
    expect(c).not.toContain("hover:bg-secondary");
  });

  it("danger is a red outline that fills red on hover", () => {
    const c = classesOf("danger");
    expect(c).toEqual(expect.arrayContaining([
      "border-destructive",
      "text-destructive",
      "shadow-[inset_0_-3px_0_var(--destructive)]",
      "hover:shadow-[inset_0_-6rem_0_var(--destructive)]",
      "hover:text-destructive-foreground",
    ]));
  });

  it("danger confirm has a deep red edge", () => {
    const c = classesOf("destructive");
    expect(c).toEqual(expect.arrayContaining([
      "shadow-[inset_0_-4px_0_#a30001]",
      "hover:shadow-[inset_0_-6rem_0_#a30001]",
    ]));
  });

  it("on dark changes only text and border, with no edge", () => {
    const c = classesOf("onDark");
    expect(c).toEqual(expect.arrayContaining([
      "border",
      "text-white",
      "border-white/70",
      "hover:text-accent",
      "hover:border-accent",
      "focus-visible:ring-accent",
    ]));
    expect(c.some((x) => x.includes("shadow-[inset"))).toBe(false);
  });

  it("uses the 8px shape and drops the edge when disabled", () => {
    const c = classesOf("default");
    expect(c).toEqual(expect.arrayContaining(["rounded-[8px]", "disabled:shadow-none", "motion-reduce:transition-none"]));
    expect(c).not.toContain("rounded-full");
  });

  it("icon buttons are round with no edge, coloured only by the surface", () => {
    const light = classesOf("icon", "icon");
    expect(light).toEqual(expect.arrayContaining([
      "rounded-full",
      "border-primary",
      "text-primary",
      "hover:shadow-[inset_0_-6rem_0_var(--secondary)]",
    ]));
    expect(light).not.toContain("rounded-[8px]");

    const dark = classesOf("iconOnDark", "icon");
    expect(dark).toEqual(expect.arrayContaining([
      "rounded-full",
      "text-white",
      "border-white/70",
      "hover:text-accent",
      "hover:border-accent",
      "focus-visible:ring-accent",
    ]));

    const danger = classesOf("iconDanger", "icon");
    expect(danger).toEqual(expect.arrayContaining([
      "rounded-full",
      "border-destructive",
      "text-destructive",
      "hover:shadow-[inset_0_-6rem_0_var(--destructive)]",
      "hover:text-destructive-foreground",
    ]));

    for (const c of [light, dark, danger]) {
      expect(c.some((x) => /^shadow-\[inset_0_-[34]px/.test(x))).toBe(false);
    }
  });
});
