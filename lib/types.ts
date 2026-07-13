/** Shared row/domain types for the app's tables (kept in sync with SQL). */

export type Platform = "facebook" | "instagram";

export type EventStatus =
  | "received"
  | "processing"
  | "classified"
  | "replying"
  | "replied"
  | "skipped"
  | "failed"
  | "needs_review";

export type ConnectionStatus = "active" | "expiring" | "invalid" | "revoked";

export interface WorkspaceSettings {
  paused: boolean;
  confidence_threshold: number;
  default_language: string;
  max_replies_per_page_per_min: number;
}

export const DEFAULT_SETTINGS: WorkspaceSettings = {
  paused: false,
  confidence_threshold: 0.6,
  default_language: "english",
  max_replies_per_page_per_min: 10,
};

export interface Workspace {
  id: string;
  name: string;
  owner_id: string;
  sheet_id: string | null;
  sheet_synced_at: string | null;
  sheet_hash: string | null;
  settings: Partial<WorkspaceSettings> | null;
  created_at: string;
}

export interface MetaConnection {
  id: string;
  workspace_id: string;
  fb_user_id: string;
  fb_user_name: string | null;
  user_token_enc: string | null;
  token_expires_at: string | null;
  scopes: string[] | null;
  status: ConnectionStatus;
  created_at: string;
  updated_at: string;
}

export interface ConnectedPage {
  id: string;
  workspace_id: string;
  connection_id: string | null;
  page_id: string;
  page_name: string | null;
  page_token_enc: string | null;
  ig_account_id: string | null;
  ig_username: string | null;
  fb_enabled: boolean;
  ig_enabled: boolean;
  webhook_subscribed: boolean;
  created_at: string;
}

export interface ResponseTemplate {
  id: string;
  workspace_id: string;
  query_type_key: string;
  query_type_label: string;
  language_key: string;
  body: string;
  row_index: number;
  is_active: boolean;
  source: string;
  updated_at: string;
}

export interface CommentEvent {
  id: number;
  workspace_id: string;
  page_id: string;
  platform: Platform;
  comment_id: string;
  post_id: string | null;
  parent_comment_id: string | null;
  commenter_id: string | null;
  commenter_name: string | null;
  message: string | null;
  classified_type: string | null;
  classified_language: string | null;
  confidence: number | null;
  extracted_name: string | null;
  extracted_city: string | null;
  reply_text: string | null;
  reply_comment_id: string | null;
  status: EventStatus;
  skip_reason: string | null;
  error: string | null;
  attempts: number;
  claimed_at: string | null;
  created_at: string;
  replied_at: string | null;
}

// --- Observability tables (migration 0004) --------------------------------

export interface AiLog {
  id: number;
  workspace_id: string;
  comment_event_id: number | null;
  model: string;
  input_tokens: number;
  output_tokens: number;
  latency_ms: number | null;
  created_at: string;
}

export interface WebhookEvent {
  id: number;
  object: string | null;
  signature_valid: boolean;
  entry_count: number;
  comment_count: number;
  processed: boolean;
  received_at: string;
  raw: unknown;
}

export interface AuditLog {
  id: number;
  workspace_id: string;
  actor_user_id: string | null;
  action: string;
  target: string | null;
  metadata: Record<string, unknown> | null;
  created_at: string;
}

export interface WorkspaceUsageDaily {
  workspace_id: string;
  day: string;
  comments_received: number;
  replies_sent: number;
  ai_calls: number;
  input_tokens: number;
  output_tokens: number;
}

export function settingsOf(w: Pick<Workspace, "settings">): WorkspaceSettings {
  return { ...DEFAULT_SETTINGS, ...(w.settings ?? {}) };
}
