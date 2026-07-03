"use client";

import { useOptimistic, useTransition } from "react";
import { Switch } from "@/components/ui/switch";
import { togglePage } from "@/app/dashboard/actions";

interface Props {
  pageId: string;
  fbEnabled: boolean;
  igEnabled: boolean;
  hasIg: boolean;
}

export function PageToggles({ pageId, fbEnabled, igEnabled, hasIg }: Props) {
  const [isPending, startTransition] = useTransition();
  const [optimistic, setOptimistic] = useOptimistic({
    fb: fbEnabled,
    ig: igEnabled,
  });

  const toggle = (field: "fb_enabled" | "ig_enabled", value: boolean) => {
    startTransition(async () => {
      setOptimistic((prev) =>
        field === "fb_enabled" ? { ...prev, fb: value } : { ...prev, ig: value },
      );
      await togglePage(pageId, field, value);
    });
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-4">
        <span className="text-sm">Facebook comments</span>
        <Switch
          checked={optimistic.fb}
          disabled={isPending}
          aria-label="Toggle Facebook auto-replies"
          onCheckedChange={(v) => toggle("fb_enabled", v)}
        />
      </div>
      <div className="flex items-center justify-between gap-4">
        <span className="text-sm">
          Instagram comments{" "}
          {!hasIg && (
            <span className="text-xs text-zinc-400">(no IG linked)</span>
          )}
        </span>
        <Switch
          checked={optimistic.ig}
          disabled={isPending || !hasIg}
          aria-label="Toggle Instagram auto-replies"
          onCheckedChange={(v) => toggle("ig_enabled", v)}
        />
      </div>
    </div>
  );
}
