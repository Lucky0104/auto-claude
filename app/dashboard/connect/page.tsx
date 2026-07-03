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
import { connectPages } from "@/app/dashboard/actions";

export default async function ConnectPage({
  searchParams,
}: {
  searchParams: Promise<{ conflicts?: string }>;
}) {
  const params = await searchParams;
  const workspace = await getCurrentWorkspace();
  if (!workspace) redirect("/?auth=required");

  const supabase = await createClient();
  const { data: pages } = await supabase
    .from("connected_pages")
    .select("*")
    .eq("workspace_id", workspace.id)
    .order("page_name");

  const staged = (pages ?? []).filter((p) => !p.webhook_subscribed);
  const connected = (pages ?? []).filter((p) => p.webhook_subscribed);

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Choose pages to automate</h1>
        <p className="mt-1 text-sm text-zinc-500">
          We found these Facebook Pages on your account. Select the ones where
          the auto-commenter should reply to comments.
        </p>
      </div>

      {params.conflicts && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200">
          {params.conflicts} page(s) could not be added because they are
          already connected to another workspace.
        </div>
      )}

      {staged.length === 0 ? (
        <Card>
          <CardContent className="py-10 text-center text-sm text-zinc-500">
            {connected.length > 0
              ? "All your pages are already connected. 🎉"
              : "No pages found on your Facebook account. Make sure you granted page access during login."}
          </CardContent>
        </Card>
      ) : (
        <form action={connectPages} className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>Available pages</CardTitle>
              <CardDescription>
                Instagram automation activates automatically for pages with a
                linked IG Business account.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {staged.map((page) => (
                <label
                  key={page.id}
                  className="flex cursor-pointer items-center gap-3 rounded-lg border border-zinc-200 p-3 hover:bg-zinc-50 dark:border-zinc-800 dark:hover:bg-zinc-800/50"
                >
                  <input
                    type="checkbox"
                    name="pageIds"
                    value={page.id}
                    defaultChecked
                    className="h-4 w-4 accent-blue-600"
                  />
                  <div className="flex flex-1 flex-wrap items-center gap-2">
                    <span className="font-medium">
                      {page.page_name ?? page.page_id}
                    </span>
                    {page.ig_username && (
                      <Badge variant="outline">IG @{page.ig_username}</Badge>
                    )}
                  </div>
                </label>
              ))}
            </CardContent>
          </Card>
          <Button type="submit" className="w-full">
            Connect selected pages
          </Button>
        </form>
      )}

      {connected.length > 0 && (
        <p className="text-center text-sm text-zinc-500">
          {connected.length} page{connected.length > 1 ? "s" : ""} already
          automated —{" "}
          <a href="/dashboard" className="underline">
            go to dashboard
          </a>
        </p>
      )}
    </div>
  );
}
