// Gmail is connected through TWO independent systems in this product:
//
//   1. Connected apps (Kontrolrum / Forbundne apps) → Composio connection,
//      stored per COMPANY in `integrations` (provider = 'gmail'). Used by
//      workflows and AI actions.
//   2. Smart Inbox → Google OAuth via `gmail-auth` / `gmail-oauth-callback`,
//      stored per USER in `email_accounts` (provider = 'gmail'). Used by
//      inbox sync and sending.
//
// Neither writes to the other's table, so "Connected" in one place says
// nothing about the other (QA ISS-001). Product decision: the two are NOT
// merged (that would be new functionality); the UI must instead say plainly
// which connection powers what. See docs/qa/QA_FIX_LOG.md.
//
// Providers listed here have a separate, native connection inside a
// dedicated module, in addition to (or instead of) the Composio one.
const SEPARATE_NATIVE_CONNECTION: Record<string, { page: string }> = {
  gmail: { page: "email/emails" },
};

export function hasSeparateNativeConnection(provider: string): boolean {
  return Object.prototype.hasOwnProperty.call(SEPARATE_NATIVE_CONNECTION, provider);
}

/** Path (relative to /:locale/app/) of the module that owns the native connection. */
export function nativeConnectionPage(provider: string): string | null {
  return hasSeparateNativeConnection(provider) ? SEPARATE_NATIVE_CONNECTION[provider].page : null;
}
