import * as React from "react";
import { cn } from "@/lib/utils";

type Variant =
  | "default"
  | "success"
  | "warning"
  | "destructive"
  | "outline"
  | "muted";

const variants: Record<Variant, string> = {
  default:
    "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900 border-transparent",
  success:
    "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 border-transparent",
  warning:
    "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300 border-transparent",
  destructive:
    "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300 border-transparent",
  outline: "border-zinc-300 text-zinc-700 dark:border-zinc-700 dark:text-zinc-300",
  muted:
    "bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400 border-transparent",
};

export function Badge({
  className,
  variant = "default",
  ...props
}: React.HTMLAttributes<HTMLSpanElement> & { variant?: Variant }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium whitespace-nowrap",
        variants[variant],
        className,
      )}
      {...props}
    />
  );
}

/** Maps a comment_event status to a colored badge. */
export function StatusBadge({ status }: { status: string }) {
  const variant: Variant =
    status === "replied"
      ? "success"
      : status === "skipped"
        ? "muted"
        : status === "failed"
          ? "destructive"
          : status === "needs_review"
            ? "warning"
            : "outline";
  return <Badge variant={variant}>{status.replace("_", " ")}</Badge>;
}
