import { createAdminClient } from "@/lib/supabase/admin";
import { log } from "@/lib/log";

/**
 * Records a dashboard mutation to audit_logs. Best-effort: a failed audit
 * write must never block the mutation it describes, so errors are logged and
 * swallowed. Inserts go through the service role (audit_logs has no INSERT
 * RLS policy).
 */
export async function recordAudit(params: {
  workspaceId: string;
  actorUserId?: string | null;
  action: string;
  target?: string | null;
  metadata?: Record<string, unknown> | null;
}): Promise<void> {
  try {
    const admin = createAdminClient();
    await admin.from("audit_logs").insert({
      workspace_id: params.workspaceId,
      actor_user_id: params.actorUserId ?? null,
      action: params.action,
      target: params.target ?? null,
      metadata: params.metadata ?? null,
    });
  } catch (err) {
    log.warn("audit write failed", {
      action: params.action,
      err: err instanceof Error ? err.message : String(err),
    });
  }
}
