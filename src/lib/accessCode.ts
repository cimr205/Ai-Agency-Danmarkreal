import { AppError, invokeFunction } from '@/lib/functions';

export type AccessCodeErrorKey = 'invalid' | 'rateLimited' | 'notAdmin' | 'alreadySubscribed' | 'failed';

const CODE_TO_KEY: Record<string, AccessCodeErrorKey> = {
  invalid_code: 'invalid',
  missing_code: 'invalid',
  rate_limited: 'rateLimited',
  not_admin: 'notAdmin',
  already_subscribed: 'alreadySubscribed',
};

/**
 * Redeems an access code for the caller's company. The code is checked
 * server-side (redeem-access-code edge function); nothing about valid codes
 * lives in the browser. Returns null on success, else the i18n key
 * (under `accessCode.`) describing why it failed.
 */
export async function redeemAccessCode(code: string): Promise<AccessCodeErrorKey | null> {
  try {
    await invokeFunction('redeem-access-code', { body: { code } });
    return null;
  } catch (err) {
    if (err instanceof AppError && err.code && CODE_TO_KEY[err.code]) return CODE_TO_KEY[err.code];
    return 'failed';
  }
}
