"use client";

import { ArrowDownUp } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/components/utils";

/** The sort control of shop pages, reviews and Local Notes: a bordered button with the double arrow and a menu. */
export function SortSelect<T extends string>({ value, onChange, options, label, compactOnPhone = false, className, "data-testid": testId }: {
  value: T;
  onChange: (value: T) => void;
  options: readonly { value: T; label: string }[];
  label: string;
  /** Below sm it becomes a round icon button (Local Notes); the current choice stays for screen readers. */
  compactOnPhone?: boolean;
  className?: string;
  "data-testid"?: string;
}) {
  return (
    <Select value={value} onValueChange={(next) => onChange(next as T)}>
      <SelectTrigger
        aria-label={label}
        data-testid={testId}
        className={cn(
          buttonVariants({ variant: "outline" }),
          "w-auto",
          compactOnPhone
            ? "max-sm:size-11 max-sm:px-0 max-sm:data-[size=default]:h-11 max-sm:justify-center max-sm:rounded-full max-sm:shadow-none max-sm:[&>svg:last-child]:hidden"
            : "data-[size=default]:h-10",
          className,
        )}
      >
        <ArrowDownUp size={14} className="text-current" aria-hidden="true" />
        <span className={cn("min-w-0 truncate", compactOnPhone && "max-sm:sr-only")}><SelectValue>{options.find((option) => option.value === value)?.label}</SelectValue></span>
      </SelectTrigger>
      <SelectContent>
        {options.map((option) => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}
      </SelectContent>
    </Select>
  );
}
