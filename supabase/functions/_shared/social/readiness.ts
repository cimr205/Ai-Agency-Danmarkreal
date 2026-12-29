// What is still missing before a tenant can publish, as concrete BLOCKED
// reasons. Computed from configuration and stored state only; it never
// claims a platform approval that we cannot observe.

import { CLAUDE_NOT_CONFIGURED } from "./claude.ts";
import type { BlockedReason, ComposePlatform } from "./types.ts";
import { UGCDROP_NOT_CONNECTED } from "./ugcdrop.ts";

export const OPENPOST_NOT_CONFIGURED: BlockedReason = {
  code: "openpost_not_configured",
  da: "OpenPost er ikke konfigureret: sæt OPENPOST_BASE_URL (offentlig HTTPS-adresse på jeres selvhostede OpenPost) og OPENPOST_API_TOKEN (api:read + api:write) som Supabase-secrets.",
  en: "OpenPost is not configured: set OPENPOST_BASE_URL (public HTTPS address of your self-hosted OpenPost) and OPENPOST_API_TOKEN (api:read + api:write) as Supabase secrets.",
};

export const OPENPOST_WORKSPACE_MISSING: BlockedReason = {
  code: "openpost_workspace_missing",
  da: "Virksomheden er ikke koblet til et OpenPost-workspace. En administrator skal angive workspace-id under Sociale konti.",
  en: "The company is not linked to an OpenPost workspace. An administrator must set the workspace id under Social accounts.",
};

export function noAccount(platform: ComposePlatform): BlockedReason {
  const name = platform === "instagram" ? "Instagram Business/Creator" : "TikTok";
  return {
    code: "account_not_connected",
    da: `Ingen ${name}-konto er forbundet. Klik "Forbind" og log ind hos ${platform === "instagram" ? "Instagram/Meta" : "TikTok"} (officiel OAuth).`,
    en: `No ${name} account is connected. Click "Connect" and sign in with ${platform === "instagram" ? "Instagram/Meta" : "TikTok"} (official OAuth).`,
  };
}

export interface ReadinessInput {
  openpostConfigured: boolean;
  workspaceMapped: boolean;
  claudeConfigured: boolean;
  ugcdropConnected: boolean;
  ugcdropToolConfigured: boolean;
  connected: Record<ComposePlatform, number>;
  emergencyStop: boolean;
}

export interface Readiness {
  canConnect: boolean;
  canCompose: boolean;
  canPublish: Record<ComposePlatform, boolean>;
  blocked: BlockedReason[];
}

export function readiness(i: ReadinessInput): Readiness {
  const blocked: BlockedReason[] = [];
  if (!i.openpostConfigured) blocked.push(OPENPOST_NOT_CONFIGURED);
  else if (!i.workspaceMapped) blocked.push(OPENPOST_WORKSPACE_MISSING);
  if (!i.claudeConfigured) blocked.push(CLAUDE_NOT_CONFIGURED);
  if (!i.ugcdropConnected) blocked.push(UGCDROP_NOT_CONNECTED);
  else if (!i.ugcdropToolConfigured) {
    blocked.push({
      code: "ugcdrop_tool_unknown",
      da: "UGCdrop er forbundet, men UGCDROP_ASSET_TOOL er ikke sat. Se værktøjslisten under 'Test UGCdrop'.",
      en: "UGCdrop is connected but UGCDROP_ASSET_TOOL is not set. See the tool list under 'Test UGCdrop'.",
    });
  }
  for (const p of ["instagram", "tiktok"] as const) if (!i.connected[p]) blocked.push(noAccount(p));
  if (i.emergencyStop) {
    blocked.push({ code: "emergency_stop", da: "Nødstop er aktiveret.", en: "Emergency stop is on." });
  }
  const canConnect = i.openpostConfigured && i.workspaceMapped;
  const canCompose = canConnect && i.claudeConfigured && i.ugcdropConnected && i.ugcdropToolConfigured;
  return {
    canConnect,
    canCompose,
    canPublish: {
      instagram: canCompose && i.connected.instagram > 0 && !i.emergencyStop,
      tiktok: canCompose && i.connected.tiktok > 0 && !i.emergencyStop,
    },
    blocked,
  };
}
