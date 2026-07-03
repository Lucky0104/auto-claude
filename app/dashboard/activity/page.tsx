import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentWorkspace } from "@/lib/workspace";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { retryEvent } from "@/app/dashboard/actions";

const PAGE_SIZE = 50;
const STATUSES = [
  "all",
  "replied",
  "skipped",
  "failed",
  "needs_review",
  "received",
] as const;

export default async function ActivityPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; platform?: string; before?: string }>;
}) {
  const params = await searchParams;
  const workspace = await getCurrentWorkspace();
  if (!workspace) redirect("/?auth=required");

  const supabase = await createClient();
  let query = supabase
    .from("comment_events")
    .select(
      "id, platform, comment_id, commenter_name, message, classified_type, classified_language, confidence, reply_text, status, skip_reason, error, created_at",
    )
    .eq("workspace_id", workspace.id)
    .order("created_at", { ascending: false })
    .limit(PAGE_SIZE);

  if (params.status && params.status !== "all") {
    query = query.eq("status", params.status);
  }
  if (params.platform && params.platform !== "all") {
    query = query.eq("platform", params.platform);
  }
  if (params.before) {
    query = query.lt("created_at", params.before);
  }

  const { data: events } = await query;
  const rows = events ?? [];
  const nextCursor =
    rows.length === PAGE_SIZE ? rows[rows.length - 1].created_at : null;

  const filterHref = (status: string) => {
    const q = new URLSearchParams();
    if (status !== "all") q.set("status", status);
    if (params.platform) q.set("platform", params.platform);
    const s = q.toString();
    return `/dashboard/activity${s ? `?${s}` : ""}`;
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-bold">Activity</h1>
        <div className="flex flex-wrap gap-1">
          {STATUSES.map((s) => (
            <a
              key={s}
              href={filterHref(s)}
              className={`rounded-full px-3 py-1 text-xs font-medium ${
                (params.status ?? "all") === s
                  ? "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900"
                  : "bg-zinc-100 text-zinc-600 hover:bg-zinc-200 dark:bg-zinc-800 dark:text-zinc-400"
              }`}
            >
              {s.replace("_", " ")}
            </a>
          ))}
        </div>
      </div>

      {rows.length === 0 ? (
        <p className="py-16 text-center text-sm text-zinc-500">
          No comment activity yet. Once your pages receive comments, they show
          up here with their classification and reply.
        </p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>When</TableHead>
              <TableHead>Comment</TableHead>
              <TableHead>Detected</TableHead>
              <TableHead>Status</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((e) => (
              <TableRow key={e.id}>
                <TableCell className="whitespace-nowrap text-xs text-zinc-500">
                  {new Date(e.created_at).toLocaleString("en-IN", {
                    timeZone: "Asia/Kolkata",
                    dateStyle: "medium",
                    timeStyle: "short",
                  })}
                  <div className="mt-1">
                    <Badge variant="outline">
                      {e.platform === "facebook" ? "FB" : "IG"}
                    </Badge>
                  </div>
                </TableCell>
                <TableCell className="max-w-md">
                  <p className="text-sm font-medium">
                    {e.commenter_name ?? "(name hidden)"}
                  </p>
                  <p className="mt-0.5 line-clamp-3 text-sm text-zinc-600 dark:text-zinc-400">
                    {e.message || "(no text)"}
                  </p>
                  {e.reply_text && (
                    <details className="mt-1">
                      <summary className="cursor-pointer text-xs text-blue-600">
                        View reply
                      </summary>
                      <p className="mt-1 whitespace-pre-wrap rounded bg-zinc-50 p-2 text-xs text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
                        {e.reply_text}
                      </p>
                    </details>
                  )}
                </TableCell>
                <TableCell className="text-xs">
                  {e.classified_type ? (
                    <>
                      <Badge variant="muted">{e.classified_type}</Badge>
                      <div className="mt-1 text-zinc-500">
                        {e.classified_language} ·{" "}
                        {e.confidence != null
                          ? `${Math.round(Number(e.confidence) * 100)}%`
                          : "—"}
                      </div>
                    </>
                  ) : (
                    <span className="text-zinc-400">—</span>
                  )}
                </TableCell>
                <TableCell>
                  <StatusBadge status={e.status} />
                  {(e.skip_reason || e.error) && (
                    <p className="mt-1 max-w-[16rem] text-xs text-zinc-500">
                      {e.skip_reason ?? e.error}
                    </p>
                  )}
                </TableCell>
                <TableCell>
                  {["failed", "needs_review"].includes(e.status) && (
                    <form action={retryEvent}>
                      <input type="hidden" name="eventId" value={e.id} />
                      <Button
                        variant="outline"
                        size="sm"
                        type="submit"
                        title="Check the post first: retrying may double-reply if the original reply actually went through."
                      >
                        Retry
                      </Button>
                    </form>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}

      {nextCursor && (
        <div className="flex justify-center">
          <a
            href={`/dashboard/activity?${new URLSearchParams({
              ...(params.status ? { status: params.status } : {}),
              ...(params.platform ? { platform: params.platform } : {}),
              before: nextCursor,
            })}`}
            className="text-sm text-blue-600 underline"
          >
            Older →
          </a>
        </div>
      )}
    </div>
  );
}
