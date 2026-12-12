// Reads an OpenPost publication into our post status.
//
// OpenPost's docs do not enumerate publication/rendition/delivery state
// values, and say a queued publication only means "accepted", not
// "published". So "published" is claimed only when the provider has
// returned a post id or URL for our rendition, and "failed" only when the
// rendition carries an error that OpenPost marks non-retryable (or a
// terminal failure state). Anything else stays in progress and is polled.

import type { OpenPostPublication, OpenPostRendition } from "./openpost.ts";

export type RenditionOutcome =
  | { kind: "published"; externalId: string | null; externalUrl: string | null }
  | { kind: "failed"; code: string; message: string }
  | { kind: "retryable"; code: string; message: string; retryAt: string | null }
  | { kind: "pending"; state: string | null };

const FAILED_STATE = /^(failed|error|errored|rejected|cancell?ed|terminal_failure|dead)$/i;
const DONE_STATE = /^(published|delivered|succeeded|success|completed|posted)$/i;

export function renditionFor(pub: OpenPostPublication, accountId: string): OpenPostRendition | undefined {
  return (pub.renditions ?? []).find((r) => r.social_account_id === accountId);
}

export function readRendition(r: OpenPostRendition | undefined): RenditionOutcome {
  if (!r) return { kind: "pending", state: null };
  const d = r.delivery ?? {};
  const externalId = d.external_id ?? r.external_id ?? null;
  const externalUrl = d.external_url ?? r.external_url ?? null;
  const code = d.error_code ?? r.error_code ?? null;
  const state = d.state ?? r.status ?? null;
  if (code) {
    const message = r.error_message ?? d.terminal_reason ?? code;
    if (r.error_retryable === true && !FAILED_STATE.test(state ?? "")) return { kind: "retryable", code, message, retryAt: r.error_retry_at ?? null };
    return { kind: "failed", code, message };
  }
  if (externalId || externalUrl) return { kind: "published", externalId, externalUrl };
  if (state && FAILED_STATE.test(state)) return { kind: "failed", code: state, message: d.terminal_reason ?? state };
  // A "done" state without any provider id is not trusted as published.
  if (state && DONE_STATE.test(state)) return { kind: "pending", state };
  return { kind: "pending", state };
}
