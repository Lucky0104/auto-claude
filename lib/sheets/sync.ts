import { createHash } from "crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { readSheetValues } from "@/lib/sheets/client";
import { normalizeLanguage, slugify } from "@/lib/templates/slug";
import { log } from "@/lib/log";

export interface SyncResult {
  status: "synced" | "unchanged" | "error";
  upserted: number;
  deactivated: number;
  warnings: string[];
  error?: string;
}

/**
 * Some cells contain mojibake from emoji pasted through a Latin-1 hop
 * (e.g. "📞" became "ð" + C1 control chars). Strip those artifacts so we
 * never post garbage characters in replies.
 */
export function sanitizeCellText(text: string): string {
  return text
    .replace(
      // "\u00F0" followed by up to 3 chars of the UTF-8-seen-as-cp1252 tail set
      /\u00F0[\u0080-\u00BF\u0152\u0153\u0160\u0161\u017D\u017E\u0178\u02C6\u02DC\u2013\u2014\u2018\u2019\u201A\u201C\u201D\u201E\u2020\u2021\u2022\u2026\u2030\u2039\u203A\u20AC\u2122]{0,3}/g,
      "",
    )
    .replace(/[\u0080-\u009F]/g, "") // stray C1 control chars
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

/**
 * Pulls the workspace's Google Sheet into response_templates.
 * Layout: row 1 = "Query Type" + language headers; each following row =
 * one query type with a reply per language. Soft-deletes removed rows.
 */
export async function syncWorkspaceSheet(
  workspaceId: string,
  opts: { force?: boolean } = {},
): Promise<SyncResult> {
  const admin = createAdminClient();
  const warnings: string[] = [];

  const { data: workspace, error: wsErr } = await admin
    .from("workspaces")
    .select("sheet_id, sheet_hash")
    .eq("id", workspaceId)
    .single();
  if (wsErr || !workspace?.sheet_id) {
    return {
      status: "error",
      upserted: 0,
      deactivated: 0,
      warnings,
      error: "no sheet configured for this workspace",
    };
  }

  let values: string[][];
  try {
    values = await readSheetValues(workspace.sheet_id);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    log.error("sheet read failed", { workspaceId, err: message });
    return {
      status: "error",
      upserted: 0,
      deactivated: 0,
      warnings,
      error: `could not read sheet: ${message}`,
    };
  }

  if (values.length < 2) {
    return {
      status: "error",
      upserted: 0,
      deactivated: 0,
      warnings,
      error: "sheet has no data rows",
    };
  }

  const header = values[0];
  const languageColumns: Array<{ index: number; key: string }> = [];
  for (let i = 1; i < header.length; i++) {
    const raw = (header[i] ?? "").trim();
    if (!raw) continue;
    languageColumns.push({ index: i, key: normalizeLanguage(raw) });
  }
  if (languageColumns.length === 0) {
    return {
      status: "error",
      upserted: 0,
      deactivated: 0,
      warnings,
      error: "no language columns found in header row",
    };
  }

  // Content hash: skip no-op syncs
  const hash = createHash("sha256").update(JSON.stringify(values)).digest("hex");
  if (!opts.force && hash === workspace.sheet_hash) {
    await admin
      .from("workspaces")
      .update({ sheet_synced_at: new Date().toISOString() })
      .eq("id", workspaceId);
    return { status: "unchanged", upserted: 0, deactivated: 0, warnings };
  }

  const rows: Array<{
    workspace_id: string;
    query_type_key: string;
    query_type_label: string;
    language_key: string;
    body: string;
    row_index: number;
    is_active: boolean;
    source: string;
  }> = [];
  const seenKeys = new Set<string>();

  for (let r = 1; r < values.length; r++) {
    const label = (values[r][0] ?? "").trim();
    if (!label) continue;
    const key = slugify(label);
    if (!key) continue;
    if (seenKeys.has(key)) {
      warnings.push(`duplicate query type row ignored: "${label}" (row ${r + 1})`);
      continue;
    }
    seenKeys.add(key);

    for (const col of languageColumns) {
      const cell = sanitizeCellText(values[r][col.index] ?? "");
      if (!cell) {
        warnings.push(`empty cell: "${label}" × ${col.key} (row ${r + 1})`);
        continue;
      }
      rows.push({
        workspace_id: workspaceId,
        query_type_key: key,
        query_type_label: label,
        language_key: col.key,
        body: cell,
        row_index: r,
        is_active: true,
        source: "sheet",
      });
    }
  }

  if (rows.length === 0) {
    return {
      status: "error",
      upserted: 0,
      deactivated: 0,
      warnings,
      error: "no usable template cells found",
    };
  }

  const { error: upsertErr } = await admin
    .from("response_templates")
    .upsert(rows, { onConflict: "workspace_id,query_type_key,language_key" });
  if (upsertErr) {
    return {
      status: "error",
      upserted: 0,
      deactivated: 0,
      warnings,
      error: `upsert failed: ${upsertErr.message}`,
    };
  }

  // Soft-delete rows no longer present in the sheet
  const activeKeys = [...seenKeys];
  const { data: deactivatedRows } = await admin
    .from("response_templates")
    .update({ is_active: false })
    .eq("workspace_id", workspaceId)
    .eq("source", "sheet")
    .not(
      "query_type_key",
      "in",
      `(${activeKeys.map((k) => `"${k}"`).join(",")})`,
    )
    .select("id");

  await admin
    .from("workspaces")
    .update({
      sheet_hash: hash,
      sheet_synced_at: new Date().toISOString(),
    })
    .eq("id", workspaceId);

  log.info("sheet synced", {
    workspaceId,
    upserted: rows.length,
    deactivated: deactivatedRows?.length ?? 0,
    warnings: warnings.length,
  });

  return {
    status: "synced",
    upserted: rows.length,
    deactivated: deactivatedRows?.length ?? 0,
    warnings,
  };
}
