# Roadmap

Future work, scoped honestly. Items here are deliberately **not** built in the
current system — either because a different design decision was made (and is
defensible) or because they are genuine follow-ons. Nothing below is required
for the core "auto-reply, exactly once, in the commenter's language" product,
which is complete.

## Deferred spec items (design decisions, not gaps)

| Spec item | Current design | Why deferred |
| --- | --- | --- |
| Excel/CSV upload knowledge base | Google Sheet synced to `response_templates` | Sheets give tenants live editing + hourly sync with zero upload UX; an upload path is additive |
| Semantic embeddings search | Claude classification into a fixed template enum | Enum-constrained classification is **hallucination-proof** — the model cannot return a key with no template. Embeddings would reintroduce "closest but wrong" answers |
| Free-form AI generation | Placeholder-filled canned templates | Same reason: templates guarantee the business's exact wording. Generation is a per-tenant opt-in, not a default |
| Billing / subscriptions / tiers | — | No monetization layer yet; the only rate control is the per-page reply cap |
| Team-member invites (multi-user workspace) | Schema supports `workspace_members`; no invite UI | v1 assumes one workspace per user |

## Reliability & scale follow-ons

- **Cron continuation cursors.** `sync-sheets` / `check-tokens` currently fan out
  with `p-limit(5)` inside one 60s invocation. At thousands of tenants, switch to
  a cursor that processes N tenants per tick and re-arms.
- **Long-lived token auto-refresh.** `check-tokens` detects expiry and drives the
  "Reconnect" banner but does not re-extend tokens; Facebook long-lived user
  tokens can be re-exchanged before expiry.
- **Instagram subscription nuance.** IG comment webhooks depend on the app-level
  Instagram object subscription (a manual dashboard step today); worth codifying
  and verifying automatically.

## AI quality follow-ons

- **Deterministic language detection.** Add a Unicode-script pre-check
  (Devanagari range, etc.) as a guard/cross-validate against the LLM's language
  call, especially for Hindi vs Marathi and Hinglish vs English.
- **Locale coverage.** `GENERIC_CITY` and the name/city token regexes cover the
  top-5 languages; extend to Tamil/Telugu/Kannada/Gujarati/Punjabi so a template
  in those languages never falls back to an English placeholder.
- **Classification caching.** Identical short comments ("Price?", "Cost?") could
  reuse a cached classification per workspace to cut Claude calls further.

## Security follow-ons

- **Multi-key crypto rotation.** The token format is already versioned (`v1:`);
  add a key-id resolver so a new `TOKEN_ENCRYPTION_KEY` can be rolled without
  re-encrypting everything at once.
- **AAD binding.** Bind token ciphertext to its `workspace_id` via GCM additional
  authenticated data so a swapped-across-rows ciphertext fails to decrypt.

## Future-ready surfaces already anticipated

- **Messenger.** The Graph client and webhook parser are structured to extend to
  Messenger events without reworking the pipeline.
- **`ai_logs` / `usage` view.** Already in place; a usage-based billing meter can
  read `workspace_usage_daily` directly.
