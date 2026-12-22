import { describe, expect, it } from "vitest";
import { buildDirectPost, consentText, directPost, type CreatorInfo, type PostChoice } from "../../supabase/functions/_shared/social/tiktokDirect";

const info: CreatorInfo = { creator_nickname: "Lagerly", creator_username: "lagerly", privacy_level_options: ["PUBLIC_TO_EVERYONE", "MUTUAL_FOLLOW_FRIENDS", "SELF_ONLY"],
  comment_disabled: false, duet_disabled: true, stitch_disabled: false, max_video_post_duration_sec: 600 };
const choice: PostChoice = { privacy: "SELF_ONLY", title: "Sådan pakker vi på 30 sekunder", allowComment: false, allowDuet: false, allowStitch: false,
  commercial: { on: true, yourBrand: true, brandedContent: false }, videoUrl: "https://media.example.dk/v/1.mp4", durationSec: 30, consentShown: true };
const app = { audited: false, verifiedUrlPrefixes: ["https://media.example.dk/"] };

describe("TikTok direct post", () => {
  it("builds the documented init body for a private post from an unaudited app", () => {
    const r = buildDirectPost(choice, info, app);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.body).toEqual({ post_info: { title: choice.title, privacy_level: "SELF_ONLY", disable_comment: true, disable_duet: true, disable_stitch: true,
      brand_content_toggle: false, brand_organic_toggle: true }, source_info: { source: "PULL_FROM_URL", video_url: choice.videoUrl } });
  });
  it("refuses what TikTok's rules forbid, before any call", () => {
    const no = (patch: Partial<PostChoice>, a = app) => { const r = buildDirectPost({ ...choice, ...patch }, info, a); return r.ok === false ? r.reasons : []; };
    expect(no({ privacy: null })).toContain("privacy_not_chosen");
    expect(no({ privacy: "PUBLIC_TO_EVERYONE" })).toContain("unaudited_app_private_only");
    expect(no({ privacy: "FOLLOWER_OF_CREATOR" }, { ...app, audited: true })).toContain("privacy_not_offered_by_creator");
    expect(no({ commercial: { on: true, yourBrand: false, brandedContent: true } })).toContain("branded_content_cannot_be_private");
    expect(no({ commercial: { on: true, yourBrand: false, brandedContent: false } })).toContain("commercial_type_not_chosen");
    expect(no({ allowDuet: true })).toContain("duet_disabled_by_creator");
    expect(no({ durationSec: 900 })).toContain("video_too_long");
    expect(no({ videoUrl: "https://other.example.com/v.mp4" })).toContain("video_url_not_verified_for_app");
    expect(no({ consentShown: false })).toContain("consent_not_shown");
  });
  it("shows the consent line for branded content", () => {
    expect(consentText({ on: true, yourBrand: false, brandedContent: true })).toMatch(/Branded Content Policy and Music Usage/);
    expect(consentText({ on: false, yourBrand: false, brandedContent: false })).toBe("By posting, you agree to TikTok's Music Usage Confirmation.");
  });
  it("fetches creator info first, then posts; a refused post never reaches the init endpoint", async () => {
    const urls: string[] = [];
    const f = async (url: string) => { urls.push(url); return new Response(JSON.stringify({ data: url.includes("creator_info") ? info : { publish_id: "p1" }, error: { code: "ok" } }), { status: 200 }); };
    expect(await directPost("tok", choice, app, f)).toEqual({ publish_id: "p1" });
    expect(urls.map((u) => u.split("/publish/")[1])).toEqual(["creator_info/query/", "video/init/"]);
    urls.length = 0;
    await expect(directPost("tok", { ...choice, privacy: "PUBLIC_TO_EVERYONE" }, app, f)).rejects.toThrow(/unaudited_app_private_only/);
    expect(urls).toHaveLength(1);
  });
  it("surfaces TikTok's own error codes", async () => {
    const f = async () => new Response(JSON.stringify({ error: { code: "spam_risk_too_many_posts", message: "cap" } }), { status: 403 });
    await expect(directPost("tok", choice, app, f)).rejects.toMatchObject({ code: "spam_risk_too_many_posts" });
  });
});
