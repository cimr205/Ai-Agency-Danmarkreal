// Shared types for the social publishing flow (UGCdrop → Claude → OpenPost).
// Portable TypeScript: no Deno globals and no npm/jsr imports, so the same
// files run under Deno (edge functions), `deno test` and `node --test`.

/** OpenPost's platform identifiers. */
export type SocialPlatform = "instagram" | "tiktok" | "facebook" | "linkedin" | "youtube" | "googlebusiness";
export const SOCIAL_PLATFORMS: readonly SocialPlatform[] = ["instagram", "tiktok", "facebook", "linkedin", "youtube", "googlebusiness"];
/** The UGCdrop → Claude flow writes captions for these only. */
export type ComposePlatform = "instagram" | "tiktok";

export type PostStatus =
  | "draft"
  | "awaiting_approval"
  | "approved"
  | "scheduling"
  | "scheduled"
  | "published"
  | "failed"
  | "blocked"
  | "cancelled";

export type AutomationMode = "manual" | "auto";

/** Why something cannot proceed. Shown verbatim (DA/EN) in the UI as BLOCKED. */
export interface BlockedReason {
  code:
    | "openpost_not_configured"
    | "openpost_unreachable"
    | "openpost_workspace_missing"
    | "claude_not_configured"
    | "ugcdrop_not_connected"
    | "ugcdrop_tool_unknown"
    | "account_not_connected"
    | "account_needs_reauth"
    | "provider_readiness"
    | "first_publish_needs_approval"
    | "emergency_stop"
    | "account_paused"
    | "quiet_hours"
    | "daily_limit"
    | "min_gap"
    | "credit_cap"
    | "media_not_public";
  da: string;
  en: string;
}

export interface SocialAccount {
  id: string;
  company_id: string;
  platform: SocialPlatform;
  external_account_id: string;
  username: string | null;
  status: "connected" | "disconnected" | "needs_reauth";
  first_publish_approved_at: string | null;
}

export interface AutomationPolicy {
  mode: AutomationMode;
  /** Account-level pause (the per-account kill switch). */
  paused: boolean;
  max_posts_per_day: number;
  min_minutes_between_posts: number;
  /** "HH:MM" local time; equal start/end means no quiet hours. */
  quiet_hours_start: string;
  quiet_hours_end: string;
  timezone: string;
  /** Max UGCdrop render credits AUTO may consume per calendar month (null = no AUTO renders). */
  monthly_credit_cap: number | null;
}

export const DEFAULT_POLICY: AutomationPolicy = Object.freeze({
  mode: "manual",
  paused: false,
  max_posts_per_day: 1,
  min_minutes_between_posts: 240,
  quiet_hours_start: "22:00",
  quiet_hours_end: "08:00",
  timezone: "Europe/Copenhagen",
  monthly_credit_cap: null,
}) as AutomationPolicy;

export interface SocialPost {
  id: string;
  company_id: string;
  social_account_id: string;
  platform: SocialPlatform;
  status: PostStatus;
  caption: string;
  hashtags: string[];
  cta: string | null;
  scheduled_for: string | null;
  media_url: string;
  media_mime: string;
  /** Destination settings, e.g. YouTube title and privacy. */
  publish_settings?: Record<string, unknown>;
  idempotency_key: string;
  payload_hash: string;
  approval_required: boolean;
  approved_at: string | null;
  openpost_publication_id: string | null;
  openpost_revision: number | null;
  openpost_media_id: string | null;
  attempt_count: number;
  next_attempt_at: string | null;
  last_synced_at?: string | null;
  external_post_id: string | null;
  external_url: string | null;
  last_error_code: string | null;
  last_error: string | null;
}
