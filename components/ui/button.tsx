import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "@/components/utils";

const buttonVariants = cva(
  "inline-flex cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-[8px] text-sm font-medium transition-[background-color,border-color,color,box-shadow,transform,opacity] duration-180 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.975] motion-reduce:transform-none disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 disabled:shadow-none motion-reduce:transition-none [&_svg]:pointer-events-none [&_svg:not([class*='size-'])]:size-4 shrink-0 [&_svg]:shrink-0 outline-none focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px] aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive",
  {
    variants: {
      variant: {
        // No edge at rest (plan D13): each coloured kind holds a zero-height inset shadow, and on hover that colour rises
        // (growing past the button height) until it fills the button. Zero height, not none, keeps the colour during the rise.
        default:
          "bg-primary text-primary-foreground shadow-[inset_0_0_0_var(--accent)] hover:shadow-[inset_0_-6rem_0_var(--accent)] hover:text-accent-foreground",
        destructive:
          "bg-destructive text-white shadow-[inset_0_0_0_#a30001] hover:shadow-[inset_0_-6rem_0_#a30001] focus-visible:ring-destructive/20 dark:focus-visible:ring-destructive/40 dark:bg-destructive/60",
        outline:
          "border border-primary bg-transparent text-primary shadow-[inset_0_0_0_var(--secondary)] hover:shadow-[inset_0_-6rem_0_var(--secondary)]",
        danger:
          "border border-destructive bg-transparent text-destructive shadow-[inset_0_0_0_var(--destructive)] hover:shadow-[inset_0_-6rem_0_var(--destructive)] hover:text-destructive-foreground focus-visible:ring-destructive/20",
        // Dark or photo surfaces: no edge, only text and border turn yellow.
        onDark:
          "border border-white/70 bg-transparent text-white hover:border-accent hover:text-accent focus-visible:ring-accent",
        // Icon-only buttons: round, no edge, coloured by the surface they sit on.
        icon:
          "rounded-full border border-primary bg-transparent text-primary hover:shadow-[inset_0_-6rem_0_var(--secondary)]",
        iconOnDark:
          "rounded-full border border-white/70 bg-transparent text-white hover:border-accent hover:text-accent focus-visible:ring-accent",
        iconDanger:
          "rounded-full border border-destructive bg-transparent text-destructive hover:shadow-[inset_0_-6rem_0_var(--destructive)] hover:text-destructive-foreground focus-visible:ring-destructive/20",
        secondary:
          "bg-secondary text-secondary-foreground hover:bg-secondary/80",
        ghost:
          "hover:bg-accent hover:text-accent-foreground dark:hover:bg-accent/50",
        link: "text-primary underline-offset-4 hover:underline",
      },
      size: {
        default: "h-9 px-4 py-2 has-[>svg]:px-3",
        sm: "h-8 gap-1.5 px-3 has-[>svg]:px-2.5",
        lg: "h-10 px-6 has-[>svg]:px-4",
        icon: "size-9",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

function Button({
  className,
  variant,
  size,
  asChild = false,
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean;
  }) {
  const Comp = asChild ? Slot : "button";

  return (
    <Comp
      data-slot="button"
      data-variant={variant ?? "default"}
      data-size={size ?? "default"}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  );
}

export { Button, buttonVariants };
