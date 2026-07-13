import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentWorkspace } from "@/lib/workspace";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { PageToggles } from "@/components/dashboard/page-toggles";
import { disconnectPage } from "@/app/dashboard/actions";
import { Button } from "@/components/ui/button";

function weekAgoIso(): string {
  return new Date(Date.now() - 7 * 86_400_000).toISOString();
}

export default async function DashboardPage() {
  const workspace = await getCurrentWorkspace();
  if (!workspace) redirect("/?auth=required");

  const supabase = await createClient();

  const weekAgo = weekAgoIso();
  const monthStart = new Date();
  monthStart.setUTCDate(1);
  monthStart.setUTCHours(0, 0, 0, 0);

  const [
    { data: pages },
    { data: connections },
    { data: recentEvents },
    { data: usageRows },
  ] = await Promise.all([
    supabase
      .from("connected_pages")
      .select("*")
      .eq("workspace_id", workspace.id)
      .order("page_name"),
    supabase
      .from("meta_connections")
      .select("status, fb_user_name, token_expires_at")
      .eq("workspace_id", workspace.id),
    supabase
      .from("comment_events")
      .select("status")
      .eq("workspace_id", workspace.id)
      .gte("created_at", weekAgo),
    supabase
      .from("workspace_usage_daily")
      .select("ai_calls, input_tokens, output_tokens")
      .eq("workspace_id", workspace.id)
      .gte("day", monthStart.toISOString().slice(0, 10)),
  ]);

  const usage = { aiCalls: 0, inputTokens: 0, outputTokens: 0 };
  for (const row of usageRows ?? []) {
    usage.aiCalls += Number(row.ai_calls ?? 0);
    usage.inputTokens += Number(row.input_tokens ?? 0);
    usage.outputTokens += Number(row.output_tokens ?? 0);
  }

  const needsReconnect = (connections ?? []).some(
    (c) => c.status !== "active",
  );

  const stats = { replied: 0, skipped: 0, failed: 0, needs_review: 0 };
  for (const e of recentEvents ?? []) {
    if (e.status in stats) stats[e.status as keyof typeof stats]++;
  }

  const connectedPages = (pages ?? []).filter((p) => p.webhook_subscribed);
  const stagedPages = (pages ?? []).filter((p) => !p.webhook_subscribed);

  return (
    <div className="space-y-8">
      {workspace.resolvedSettings.paused && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200">
          ⏸ Automation is paused for the whole workspace.{" "}
          <Link href="/dashboard/settings" className="font-medium underline">
            Resume in Settings
          </Link>
        </div>
      )}
      {needsReconnect && (
        <div className="rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-900 dark:border-red-800 dark:bg-red-950 dark:text-red-200">
          Your Facebook connection needs attention (expired or revoked).{" "}
          <a href="/api/meta/login" className="font-medium underline">
            Reconnect Facebook
          </a>
        </div>
      )}

      <section className="grid gap-4 sm:grid-cols-4">
        {(
          [
            ["Replied", stats.replied, "text-emerald-600"],
            ["Skipped", stats.skipped, "text-zinc-500"],
            ["Failed", stats.failed, "text-red-600"],
            ["Needs review", stats.needs_review, "text-amber-600"],
          ] as const
        ).map(([label, value, color]) => (
          <Card key={label}>
            <CardHeader className="pb-2">
              <CardDescription>{label} · last 7 days</CardDescription>
              <CardTitle className={`text-3xl ${color}`}>{value}</CardTitle>
            </CardHeader>
          </Card>
        ))}
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">AI usage · this month</h2>
        <div className="grid gap-4 sm:grid-cols-3">
          {(
            [
              ["Classifications", usage.aiCalls.toLocaleString()],
              ["Input tokens", usage.inputTokens.toLocaleString()],
              ["Output tokens", usage.outputTokens.toLocaleString()],
            ] as const
          ).map(([label, value]) => (
            <Card key={label}>
              <CardHeader className="pb-2">
                <CardDescription>{label}</CardDescription>
                <CardTitle className="text-2xl">{value}</CardTitle>
              </CardHeader>
            </Card>
          ))}
        </div>
      </section>

      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">Connected pages</h2>
          <a
            href="/api/meta/login"
            className="text-sm font-medium text-blue-600 hover:underline"
          >
            + Connect more pages
          </a>
        </div>

        {connectedPages.length === 0 && (
          <Card>
            <CardContent className="py-10 text-center text-sm text-zinc-500">
              No pages automated yet.{" "}
              {stagedPages.length > 0 ? (
                <Link
                  href="/dashboard/connect"
                  className="font-medium text-blue-600 underline"
                >
                  Pick from {stagedPages.length} available page
                  {stagedPages.length > 1 ? "s" : ""} →
                </Link>
              ) : (
                <a
                  href="/api/meta/login"
                  className="font-medium text-blue-600 underline"
                >
                  Login with Facebook to connect your pages →
                </a>
              )}
            </CardContent>
          </Card>
        )}

        <div className="grid gap-4 sm:grid-cols-2">
          {connectedPages.map((page) => (
            <Card key={page.id}>
              <CardHeader>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <CardTitle>{page.page_name ?? page.page_id}</CardTitle>
                    <CardDescription className="mt-1 flex flex-wrap items-center gap-2">
                      <Badge variant="outline">FB {page.page_id}</Badge>
                      {page.ig_username && (
                        <Badge variant="outline">IG @{page.ig_username}</Badge>
                      )}
                      {page.webhook_subscribed ? (
                        <Badge variant="success">webhook active</Badge>
                      ) : (
                        <Badge variant="warning">webhook off</Badge>
                      )}
                    </CardDescription>
                  </div>
                  <form action={disconnectPage}>
                    <input type="hidden" name="pageId" value={page.id} />
                    <Button variant="ghost" size="sm" type="submit">
                      Disconnect
                    </Button>
                  </form>
                </div>
              </CardHeader>
              <CardContent>
                <PageToggles
                  pageId={page.id}
                  fbEnabled={page.fb_enabled}
                  igEnabled={page.ig_enabled}
                  hasIg={Boolean(page.ig_account_id)}
                />
              </CardContent>
            </Card>
          ))}
        </div>

        {stagedPages.length > 0 && connectedPages.length > 0 && (
          <p className="text-sm text-zinc-500">
            {stagedPages.length} more page{stagedPages.length > 1 ? "s" : ""}{" "}
            available —{" "}
            <Link href="/dashboard/connect" className="underline">
              connect them
            </Link>
            .
          </p>
        )}
      </section>
    </div>
  );
}
