import { describe, expect, it } from 'vitest';
import { authorizeUrl, exchangeCode, tiktokApp, type TikTokApp } from '../../supabase/functions/_shared/social/tiktokAuth';
import { buildDirectPost, MAX_SINGLE_CHUNK, uploadVideo, type CreatorInfo, type PostChoice } from '../../supabase/functions/_shared/social/tiktokDirect';

const app: TikTokApp = { clientKey: 'k', clientSecret: 's', redirectUri: 'https://x.dk/auth/tiktok/callback', audited: false };
const answer = (body: unknown, status = 200) => async () => new Response(JSON.stringify(body), { status });

describe('tiktok login', () => {
  it('is off until key, secret and redirect are all set', () => {
    expect(tiktokApp((k) => (k === 'TIKTOK_CLIENT_SECRET' ? undefined : 'v'))).toBeNull();
    expect(tiktokApp(() => 'v')).toMatchObject({ audited: false });
  });

  it('asks only for the two permissions it uses', () => {
    const url = new URL(authorizeUrl(app, 'st'));
    expect(url.searchParams.get('scope')).toBe('user.info.basic,video.publish');
    expect(url.searchParams.get('state')).toBe('st');
  });

  it('refuses a login where a permission was unticked, and a refused code', async () => {
    const tokens = { open_id: 'o', access_token: 'a', refresh_token: 'r', expires_in: 10, refresh_expires_in: 20 };
    await expect(exchangeCode(app, 'c', answer({ ...tokens, scope: 'user.info.basic' }))).rejects.toThrow('permission_missing');
    await expect(exchangeCode(app, 'c', answer({ error: 'invalid_grant' }))).rejects.toThrow('invalid_grant');
    await expect(exchangeCode(app, 'c', answer({ ...tokens, scope: 'user.info.basic,video.publish' }))).resolves.toMatchObject({ open_id: 'o' });
  });
});

describe('sending a file', () => {
  const info: CreatorInfo = { creator_nickname: 'n', creator_username: 'u', privacy_level_options: ['SELF_ONLY', 'PUBLIC_TO_EVERYONE'], comment_disabled: false, duet_disabled: false, stitch_disabled: false, max_video_post_duration_sec: 60 };
  const choice: PostChoice = { privacy: 'SELF_ONLY', title: 't', allowComment: false, allowDuet: false, allowStitch: false, commercial: { on: false, yourBrand: false, brandedContent: false }, durationSec: 10, videoSize: 1000, consentShown: true };
  const unaudited = { audited: false, verifiedUrlPrefixes: [] };

  it('announces one chunk the size of the file', () => {
    const built = buildDirectPost(choice, info, unaudited);
    expect(built.ok && built.body.source_info).toEqual({ source: 'FILE_UPLOAD', video_size: 1000, chunk_size: 1000, total_chunk_count: 1 });
  });

  it('keeps the privacy and size rules for files', () => {
    expect(buildDirectPost({ ...choice, privacy: 'PUBLIC_TO_EVERYONE' }, info, unaudited)).toMatchObject({ ok: false, reasons: ['unaudited_app_private_only'] });
    expect(buildDirectPost({ ...choice, videoSize: MAX_SINGLE_CHUNK + 1 }, info, unaudited)).toMatchObject({ ok: false });
    expect(buildDirectPost({ ...choice, videoSize: 0 }, info, unaudited)).toMatchObject({ ok: false });
  });

  it('uploads with the byte range and fails loudly', async () => {
    let headers: Record<string, string> = {};
    await uploadVideo('https://up.example/x', new Uint8Array(5), 'video/mp4', async (_url, init) => {
      headers = init!.headers as Record<string, string>;
      return new Response(null, { status: 201 });
    });
    expect(headers['content-range']).toBe('bytes 0-4/5');
    await expect(uploadVideo('https://up.example/x', new Uint8Array(5), 'video/mp4', answer({}, 403))).rejects.toThrow('upload_http_403');
    // 206 means TikTok only has part of the file.
    await expect(uploadVideo('https://up.example/x', new Uint8Array(5), 'video/mp4', async () => new Response(null, { status: 206 }))).rejects.toThrow('upload_http_206');
    await expect(uploadVideo('http://up.example/x', new Uint8Array(5), 'video/mp4')).rejects.toThrow('bad_upload_url');
  });
});
