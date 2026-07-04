import { createHmac } from "crypto";
import { env } from "@/lib/env";

/**
 * Thin typed client for the Meta Graph API, pinned to META_GRAPH_VERSION.
 * All token-bearing server calls include appsecret_proof.
 */

export class GraphError extends Error {
  code: number;
  subcode?: number;
  type?: string;
  status: number;

  constructor(
    message: string,
    opts: { code?: number; subcode?: number; type?: string; status?: number },
  ) {
    super(message);
    this.name = "GraphError";
    this.code = opts.code ?? 0;
    this.subcode = opts.subcode;
    this.type = opts.type;
    this.status = opts.status ?? 0;
  }

  /** Expired/invalidated token — connection must be re-authorized. */
  get isAuthError(): boolean {
    return this.code === 190 || this.code === 102;
  }

  /** Rate limit / transient — safe to retry later (no reply was posted). */
  get isRetryable(): boolean {
    return (
      this.code === 613 ||
      this.code === 4 ||
      this.code === 17 ||
      this.code === 32 ||
      this.status >= 500
    );
  }
}

function base(): string {
  return `https://graph.facebook.com/${env().META_GRAPH_VERSION}`;
}

function appsecretProof(token: string): string {
  return createHmac("sha256", env().META_APP_SECRET)
    .update(token)
    .digest("hex");
}

interface GraphFetchOptions {
  token?: string;
  method?: "GET" | "POST" | "DELETE";
  /** Query-string params (GET) or form body params (POST). */
  params?: Record<string, string>;
  /** Skip appsecret_proof (only for the OAuth token endpoints). */
  noProof?: boolean;
}

export async function graphFetch<T = Record<string, unknown>>(
  path: string,
  opts: GraphFetchOptions = {},
): Promise<T> {
  const { token, method = "GET", params = {}, noProof } = opts;
  const url = new URL(
    path.startsWith("http") ? path : `${base()}${path.startsWith("/") ? "" : "/"}${path}`,
  );

  const allParams: Record<string, string> = { ...params };
  if (token) {
    allParams.access_token = token;
    if (!noProof) allParams.appsecret_proof = appsecretProof(token);
  }

  let body: URLSearchParams | undefined;
  if (method === "GET" || method === "DELETE") {
    for (const [k, v] of Object.entries(allParams)) url.searchParams.set(k, v);
  } else {
    body = new URLSearchParams(allParams);
  }

  const res = await fetch(url, {
    method,
    body,
    headers: body
      ? { "Content-Type": "application/x-www-form-urlencoded" }
      : undefined,
    // Meta can be slow under load; keep our own deadline well under maxDuration
    signal: AbortSignal.timeout(20_000),
  });

  const json = (await res.json().catch(() => ({}))) as {
    error?: {
      message?: string;
      code?: number;
      error_subcode?: number;
      type?: string;
    };
  } & T;

  if (!res.ok || json.error) {
    const e = json.error ?? {};
    throw new GraphError(e.message ?? `Graph API error (HTTP ${res.status})`, {
      code: e.code,
      subcode: e.error_subcode,
      type: e.type,
      status: res.status,
    });
  }
  return json;
}

// ---------------------------------------------------------------------------
// OAuth
// ---------------------------------------------------------------------------

// Permissions for the classic Facebook Login flow (used when META_CONFIG_ID is
// unset). Deliberately minimal so an app admin/tester can grant them all in
// Development mode without App Review / Business Verification:
//   - business_management omitted — no Business-Manager API call is made and it
//     is verification-gated (a common cause of the generic OAuth error).
//   - pages_read_user_content omitted — the Page `feed` webhook already carries
//     comment text via pages_read_engagement + pages_manage_metadata.
// If IG comment text ever arrives redacted, add pages_read_user_content back.
export const REQUIRED_SCOPES = [
  "pages_show_list",
  "pages_read_engagement",
  "pages_manage_metadata",
  "pages_manage_engagement",
  "instagram_basic",
  "instagram_manage_comments",
] as const;

export function oauthDialogUrl(redirectUri: string, state: string): string {
  const e = env();
  const url = new URL(
    `https://www.facebook.com/${e.META_GRAPH_VERSION}/dialog/oauth`,
  );
  url.searchParams.set("client_id", e.META_APP_ID);
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("state", state);
  url.searchParams.set("response_type", "code");
  if (e.META_CONFIG_ID) {
    // Facebook Login for Business — scopes come from the configuration
    url.searchParams.set("config_id", e.META_CONFIG_ID);
  } else {
    url.searchParams.set("scope", REQUIRED_SCOPES.join(","));
  }
  return url.toString();
}

export async function exchangeCodeForToken(
  code: string,
  redirectUri: string,
): Promise<string> {
  const e = env();
  const json = await graphFetch<{ access_token: string }>(
    "/oauth/access_token",
    {
      params: {
        client_id: e.META_APP_ID,
        client_secret: e.META_APP_SECRET,
        redirect_uri: redirectUri,
        code,
      },
      noProof: true,
    },
  );
  return json.access_token;
}

export async function getLongLivedUserToken(
  shortToken: string,
): Promise<{ token: string; expiresIn: number | null }> {
  const e = env();
  const json = await graphFetch<{
    access_token: string;
    expires_in?: number;
  }>("/oauth/access_token", {
    params: {
      grant_type: "fb_exchange_token",
      client_id: e.META_APP_ID,
      client_secret: e.META_APP_SECRET,
      fb_exchange_token: shortToken,
    },
    noProof: true,
  });
  return { token: json.access_token, expiresIn: json.expires_in ?? null };
}

export async function getMe(
  token: string,
): Promise<{ id: string; name: string; email?: string }> {
  return graphFetch("/me", { token, params: { fields: "id,name,email" } });
}

export interface FbPage {
  id: string;
  name: string;
  access_token: string;
  instagram_business_account?: { id: string; username?: string };
}

export async function getPages(token: string): Promise<FbPage[]> {
  const pages: FbPage[] = [];
  let url: string | null = "/me/accounts";
  let params: Record<string, string> | undefined = {
    fields: "id,name,access_token,instagram_business_account{id,username}",
    limit: "100",
  };
  while (url) {
    const json: {
      data: FbPage[];
      paging?: { next?: string };
    } = await graphFetch(url, { token, params });
    pages.push(...(json.data ?? []));
    url = json.paging?.next ?? null;
    params = undefined; // paging.next already carries the query string
  }
  return pages;
}

export async function debugToken(token: string): Promise<{
  is_valid: boolean;
  scopes?: string[];
  expires_at?: number;
  data_access_expires_at?: number;
}> {
  const e = env();
  const json = await graphFetch<{
    data: {
      is_valid: boolean;
      scopes?: string[];
      expires_at?: number;
      data_access_expires_at?: number;
    };
  }>("/debug_token", {
    params: {
      input_token: token,
      access_token: `${e.META_APP_ID}|${e.META_APP_SECRET}`,
    },
    noProof: true,
  });
  return json.data;
}

// ---------------------------------------------------------------------------
// Pages & webhooks
// ---------------------------------------------------------------------------

export async function subscribePageApp(
  pageId: string,
  pageToken: string,
): Promise<void> {
  await graphFetch(`/${pageId}/subscribed_apps`, {
    token: pageToken,
    method: "POST",
    params: { subscribed_fields: "feed" },
  });
}

export async function unsubscribePageApp(
  pageId: string,
  pageToken: string,
): Promise<void> {
  await graphFetch(`/${pageId}/subscribed_apps`, {
    token: pageToken,
    method: "DELETE",
  });
}

// ---------------------------------------------------------------------------
// Replies
// ---------------------------------------------------------------------------

export async function postFbReply(
  commentId: string,
  message: string,
  pageToken: string,
): Promise<string | null> {
  const json = await graphFetch<{ id?: string }>(`/${commentId}/comments`, {
    token: pageToken,
    method: "POST",
    params: { message },
  });
  return json.id ?? null;
}

export async function postIgReply(
  commentId: string,
  message: string,
  pageToken: string,
): Promise<string | null> {
  const json = await graphFetch<{ id?: string }>(`/${commentId}/replies`, {
    token: pageToken,
    method: "POST",
    params: { message },
  });
  return json.id ?? null;
}
