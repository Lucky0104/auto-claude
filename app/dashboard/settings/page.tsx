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
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { setSheetId, updateSettings } from "@/app/dashboard/actions";

export default async function SettingsPage() {
  const workspace = await getCurrentWorkspace();
  if (!workspace) redirect("/?auth=required");
  const settings = workspace.resolvedSettings;

  const supabase = await createClient();
  const { data: connections } = await supabase
    .from("meta_connections")
    .select("fb_user_name, status, token_expires_at")
    .eq("workspace_id", workspace.id);

  const serviceAccountEmail =
    process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL ?? "(not configured yet)";

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <h1 className="text-2xl font-bold">Settings</h1>

      <Card>
        <CardHeader>
          <CardTitle>Google Sheet</CardTitle>
          <CardDescription>
            Your replies live in a Google Sheet: first column = query type,
            remaining columns = one reply per language. Share the sheet
            (Viewer) with{" "}
            <code className="rounded bg-zinc-100 px-1 py-0.5 text-xs dark:bg-zinc-800">
              {serviceAccountEmail}
            </code>{" "}
            then paste its URL below.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form action={setSheetId} className="flex flex-col gap-3 sm:flex-row">
            <input type="hidden" name="workspaceId" value={workspace.id} />
            <Input
              name="sheetId"
              placeholder="https://docs.google.com/spreadsheets/d/…"
              defaultValue={workspace.sheet_id ?? ""}
              required
            />
            <Button type="submit" className="shrink-0">
              Save & sync
            </Button>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Automation</CardTitle>
        </CardHeader>
        <CardContent>
          <form action={updateSettings} className="space-y-4">
            <input type="hidden" name="workspaceId" value={workspace.id} />

            <label className="flex items-center justify-between gap-4">
              <span>
                <span className="block text-sm font-medium">
                  Pause all auto-replies
                </span>
                <span className="text-xs text-zinc-500">
                  Comments keep being recorded; nothing is posted while paused.
                </span>
              </span>
              <input
                type="checkbox"
                name="paused"
                defaultChecked={settings.paused}
                className="h-5 w-5 accent-amber-500"
              />
            </label>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="confidence_threshold">
                  Confidence threshold (0–1)
                </Label>
                <Input
                  id="confidence_threshold"
                  name="confidence_threshold"
                  type="number"
                  step="0.05"
                  min="0"
                  max="1"
                  defaultValue={settings.confidence_threshold}
                />
                <p className="text-xs text-zinc-500">
                  Comments classified below this confidence are skipped.
                </p>
              </div>
              <div className="space-y-1">
                <Label htmlFor="max_replies_per_page_per_min">
                  Max replies / page / minute
                </Label>
                <Input
                  id="max_replies_per_page_per_min"
                  name="max_replies_per_page_per_min"
                  type="number"
                  min="1"
                  max="60"
                  defaultValue={settings.max_replies_per_page_per_min}
                />
              </div>
            </div>

            <div className="space-y-1">
              <Label htmlFor="default_language">Default language</Label>
              <Input
                id="default_language"
                name="default_language"
                defaultValue={settings.default_language}
              />
              <p className="text-xs text-zinc-500">
                Fallback when a template is missing in the detected language
                (e.g. english).
              </p>
            </div>

            <Button type="submit">Save settings</Button>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Facebook connection</CardTitle>
          <CardDescription>
            Long-lived tokens are checked daily. Reconnect if a connection
            shows as expiring or invalid.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {(connections ?? []).map((c, i) => (
            <div
              key={i}
              className="flex items-center justify-between rounded-lg border border-zinc-200 p-3 dark:border-zinc-800"
            >
              <div>
                <p className="text-sm font-medium">{c.fb_user_name}</p>
                {c.token_expires_at && (
                  <p className="text-xs text-zinc-500">
                    token valid until{" "}
                    {new Date(c.token_expires_at).toLocaleDateString("en-IN")}
                  </p>
                )}
              </div>
              <Badge
                variant={
                  c.status === "active"
                    ? "success"
                    : c.status === "expiring"
                      ? "warning"
                      : "destructive"
                }
              >
                {c.status}
              </Badge>
            </div>
          ))}
          <a href="/api/meta/login" className="inline-block">
            <Button variant="outline">Reconnect Facebook</Button>
          </a>
        </CardContent>
      </Card>
    </div>
  );
}
