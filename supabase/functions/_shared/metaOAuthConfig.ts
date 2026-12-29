// Both OAuth steps need the same setup. Checking all of it before the first step
// means nobody is sent to Facebook when the return trip is bound to fail.
export function metaOAuthConfig() {
  const appId = Deno.env.get('META_APP_ID')
  const appSecret = Deno.env.get('META_APP_SECRET')
  const redirectUri = Deno.env.get('META_REDIRECT_URI')
  const encryptionKey = Deno.env.get('META_TOKEN_ENCRYPTION_KEY') ?? ''
  if (!appId || !appSecret || !redirectUri || encryptionKey.length < 32) return null
  return { appId, appSecret, redirectUri }
}

export const META_NOT_CONFIGURED = { error: 'Meta OAuth is not configured', code: 'meta_not_configured' }
