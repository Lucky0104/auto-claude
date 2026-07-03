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
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { syncSheetNow } from "@/app/dashboard/actions";
import Link from "next/link";

export default async function TemplatesPage() {
  const workspace = await getCurrentWorkspace();
  if (!workspace) redirect("/?auth=required");

  const supabase = await createClient();
  const { data: templates } = await supabase
    .from("response_templates")
    .select(
      "query_type_key, query_type_label, language_key, body, row_index, is_active",
    )
    .eq("workspace_id", workspace.id)
    .order("row_index");

  const rows = templates ?? [];
  const languages = [...new Set(rows.map((t) => t.language_key))];
  const types = new Map<
    string,
    { label: string; rowIndex: number; active: boolean }
  >();
  for (const t of rows) {
    if (!types.has(t.query_type_key)) {
      types.set(t.query_type_key, {
        label: t.query_type_label,
        rowIndex: t.row_index,
        active: t.is_active,
      });
    }
  }
  const byCell = new Map(
    rows.map((t) => [`${t.query_type_key}::${t.language_key}`, t]),
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">Response templates</h1>
          <p className="mt-1 text-sm text-zinc-500">
            Synced from your Google Sheet
            {workspace.sheet_synced_at &&
              ` · last synced ${new Date(
                workspace.sheet_synced_at,
              ).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}`}
          </p>
        </div>
        {workspace.sheet_id ? (
          <form action={syncSheetNow}>
            <input type="hidden" name="workspaceId" value={workspace.id} />
            <Button type="submit" variant="outline">
              ↻ Sync now
            </Button>
          </form>
        ) : (
          <Link
            href="/dashboard/settings"
            className="text-sm font-medium text-blue-600 underline"
          >
            Configure your sheet in Settings →
          </Link>
        )}
      </div>

      {rows.length === 0 ? (
        <p className="py-16 text-center text-sm text-zinc-500">
          No templates yet.{" "}
          {workspace.sheet_id
            ? "Hit Sync now to pull them from your sheet."
            : "Add your Google Sheet in Settings to get started."}
        </p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Query type</TableHead>
              {languages.map((lang) => (
                <TableHead key={lang}>{lang}</TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {[...types.entries()]
              .sort((a, b) => a[1].rowIndex - b[1].rowIndex)
              .map(([key, meta]) => (
                <TableRow key={key} className={meta.active ? "" : "opacity-40"}>
                  <TableCell className="whitespace-nowrap">
                    <p className="text-sm font-medium">{meta.label}</p>
                    <Badge variant="muted" className="mt-1">
                      {key}
                    </Badge>
                    {!meta.active && (
                      <Badge variant="warning" className="ml-1 mt-1">
                        removed from sheet
                      </Badge>
                    )}
                  </TableCell>
                  {languages.map((lang) => {
                    const cell = byCell.get(`${key}::${lang}`);
                    return (
                      <TableCell key={lang} className="min-w-[16rem]">
                        {cell ? (
                          <details>
                            <summary className="cursor-pointer text-xs text-zinc-600 dark:text-zinc-400">
                              {cell.body.slice(0, 80)}
                              {cell.body.length > 80 ? "…" : ""}
                            </summary>
                            <p className="mt-2 whitespace-pre-wrap rounded bg-zinc-50 p-2 text-xs dark:bg-zinc-800">
                              {cell.body}
                            </p>
                          </details>
                        ) : (
                          <Badge variant="destructive">missing</Badge>
                        )}
                      </TableCell>
                    );
                  })}
                </TableRow>
              ))}
          </TableBody>
        </Table>
      )}
    </div>
  );
}
