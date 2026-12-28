/**
 * Unit tests for the pure logic in src/lib.ts.
 * Run with `npm test` — src/lib.ts is bundled to tests/build/lib.mjs first.
 */
import test from "node:test";
import assert from "node:assert/strict";
import {
	approvalOutcome,
	buildPostBody,
	buildCaption,
	containsUrl,
	estimateXCost,
	extractEmbeds,
	formatDcents,
	parseBulkPublishFrontmatter,
	parseScheduleInput,
	platformLabel,
	resolveChannels,
	resolveTargets,
	reviewErrorMessage,
	computeParts,
	splitFrontmatter,
	stripMarkdown,
	validateCharLimits,
	xCharLimit,
	xLongPostsAllowed,
	X_LONG_POST_HINT,
	CHAR_LIMITS,
	DEFAULT_X_COSTS,
	resolveDiscordChannel,
	discordSelectionError,
	isTerminalPlatformStatus,
	platformOutcome,
	TERMINAL_PLATFORM_STATUSES,
	UNCONFIRMED_MESSAGE,
} from "./build/lib.mjs";

// ---------------------------------------------------------------------------
// splitFrontmatter
// ---------------------------------------------------------------------------

test("splitFrontmatter: no frontmatter", () => {
	const r = splitFrontmatter("Hello world");
	assert.equal(r.frontmatter, null);
	assert.equal(r.body, "Hello world");
});

test("splitFrontmatter: basic", () => {
	const r = splitFrontmatter("---\ntitle: Hi\ntags: [a]\n---\nBody here");
	assert.equal(r.frontmatter, "title: Hi\ntags: [a]");
	assert.equal(r.body, "Body here");
});

test("splitFrontmatter: CRLF line endings", () => {
	const r = splitFrontmatter("---\r\ntitle: Hi\r\n---\r\nBody");
	assert.equal(r.frontmatter, "title: Hi");
	assert.equal(r.body, "Body");
});

test("splitFrontmatter: frontmatter at EOF with no body", () => {
	const r = splitFrontmatter("---\ntitle: Hi\n---");
	assert.equal(r.frontmatter, "title: Hi");
	assert.equal(r.body, "");
});

test("splitFrontmatter: --- not at start is body", () => {
	const r = splitFrontmatter("intro\n---\nkey: v\n---\n");
	assert.equal(r.frontmatter, null);
});

// ---------------------------------------------------------------------------
// parseBulkPublishFrontmatter
// ---------------------------------------------------------------------------

test("frontmatter: inline channel array", () => {
	const fm = parseBulkPublishFrontmatter("bulkpublish-channels: [x, LinkedIn]");
	assert.deepEqual(fm.channels, ["x", "linkedin"]);
});

test("frontmatter: dash-list channels + quotes", () => {
	const fm = parseBulkPublishFrontmatter(
		'bulkpublish-channels:\n  - "x"\n  - \'mastodon\'\ntitle: other'
	);
	assert.deepEqual(fm.channels, ["x", "mastodon"]);
});

test("frontmatter: single scalar channel", () => {
	const fm = parseBulkPublishFrontmatter("bulkpublish-channels: x");
	assert.deepEqual(fm.channels, ["x"]);
});

test("frontmatter: schedule, share-url, post-id, status", () => {
	const fm = parseBulkPublishFrontmatter(
		[
			"bulkpublish-schedule: 2026-07-01T09:00",
			"share-url: https://example.com/post",
			'bulkpublish-post-id: "abc123"',
			"bulkpublish-status: published",
		].join("\n")
	);
	assert.equal(fm.schedule, "2026-07-01T09:00");
	assert.equal(fm.shareUrl, "https://example.com/post");
	assert.equal(fm.postId, "abc123");
	assert.equal(fm.status, "published");
});

test("frontmatter: null input", () => {
	const fm = parseBulkPublishFrontmatter(null);
	assert.deepEqual(fm.channels, []);
	assert.equal(fm.schedule, null);
});

// ---------------------------------------------------------------------------
// parseScheduleInput
// ---------------------------------------------------------------------------

test("parseScheduleInput: valid datetime returns ISO UTC", () => {
	const iso = parseScheduleInput("2030-07-01T09:00");
	assert.ok(iso);
	assert.match(iso, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
	assert.equal(new Date(iso).getTime(), new Date("2030-07-01T09:00").getTime());
});

test("parseScheduleInput: space separator accepted", () => {
	assert.ok(parseScheduleInput("2030-07-01 09:00"));
});

test("parseScheduleInput: date-only defaults to 9am local", () => {
	const iso = parseScheduleInput("2030-07-01");
	assert.equal(new Date(iso).getTime(), new Date("2030-07-01T09:00").getTime());
});

test("parseScheduleInput: invalid/empty", () => {
	assert.equal(parseScheduleInput(""), null);
	assert.equal(parseScheduleInput(null), null);
	assert.equal(parseScheduleInput(undefined), null);
	assert.equal(parseScheduleInput("tomorrow"), null);
	assert.equal(parseScheduleInput("2030-13-45T99:99"), null);
});

// ---------------------------------------------------------------------------
// stripMarkdown
// ---------------------------------------------------------------------------

test("stripMarkdown: headings, emphasis, inline code", () => {
	assert.equal(
		stripMarkdown("# Title\n\nSome **bold** and *italic* and `code`."),
		"Title\n\nSome bold and italic and code."
	);
});

test("stripMarkdown: links become 'text (url)'", () => {
	assert.equal(
		stripMarkdown("See [my site](https://example.com) now"),
		"See my site (https://example.com) now"
	);
});

test("stripMarkdown: link with text == url collapses to url", () => {
	assert.equal(
		stripMarkdown("[https://example.com](https://example.com)"),
		"https://example.com"
	);
});

test("stripMarkdown: wiki links and embeds", () => {
	assert.equal(stripMarkdown("See [[Other Note|the note]]"), "See the note");
	assert.equal(stripMarkdown("See [[Other Note#Heading]]"), "See Other Note");
	assert.equal(stripMarkdown("Before ![[img.png]] after"), "Before  after");
});

test("stripMarkdown: markdown images removed", () => {
	assert.equal(stripMarkdown("a ![alt](http://x/y.png) b"), "a  b");
});

test("stripMarkdown: lists, tasks, blockquotes", () => {
	assert.equal(
		stripMarkdown("- item one\n1. item two\n- [ ] todo\n> quoted"),
		"item one\nitem two\ntodo\nquoted"
	);
});

test("stripMarkdown: code fences keep content", () => {
	assert.equal(stripMarkdown("```js\nconst a = 1;\n```"), "const a = 1;");
});

test("stripMarkdown: obsidian comments and html removed", () => {
	assert.equal(stripMarkdown("keep %%secret%% this <b>bold</b>"), "keep  this bold");
});

test("stripMarkdown: collapses 3+ newlines and trims", () => {
	assert.equal(stripMarkdown("a\n\n\n\nb\n\n"), "a\n\nb");
});

test("stripMarkdown: strikethrough, highlight, autolink, footnotes", () => {
	assert.equal(stripMarkdown("~~gone~~ ==hot== <https://e.com> word[^1]\n[^1]: note"), "gone hot https://e.com word");
});

// ---------------------------------------------------------------------------
// buildCaption
// ---------------------------------------------------------------------------

test("buildCaption: strips markdown and appends share url", () => {
	const caption = buildCaption("# Hi\nbody", {
		stripMarkdown: true,
		appendShareUrl: true,
		shareUrl: "https://example.com/p",
	});
	assert.equal(caption, "Hi\nbody\n\nhttps://example.com/p");
});

test("buildCaption: no strip, no share url", () => {
	const caption = buildCaption("# Hi\n", {
		stripMarkdown: false,
		appendShareUrl: false,
		shareUrl: null,
	});
	assert.equal(caption, "# Hi");
});

// ---------------------------------------------------------------------------
// extractEmbeds
// ---------------------------------------------------------------------------

test("extractEmbeds: finds media embeds, skips notes and dupes", () => {
	const body =
		"![[photo.png]] text ![[dir/video.mp4|caption]] ![[photo.png]] ![[Other Note]] ![[doc.pdf]]";
	const embeds = extractEmbeds(body);
	assert.deepEqual(embeds, [
		{ link: "photo.png", name: "photo.png", extension: "png" },
		{ link: "dir/video.mp4", name: "video.mp4", extension: "mp4" },
	]);
});

test("extractEmbeds: heading suffix ignored, uppercase ext", () => {
	const embeds = extractEmbeds("![[IMG.JPG]]");
	assert.deepEqual(embeds, [{ link: "IMG.JPG", name: "IMG.JPG", extension: "jpg" }]);
});

// ---------------------------------------------------------------------------
// validateCharLimits
// ---------------------------------------------------------------------------

test("validateCharLimits: within limits", () => {
	assert.deepEqual(validateCharLimits("short", ["x", "linkedin"]), []);
});

test("validateCharLimits: over X limit, message exact", () => {
	const caption = "a".repeat(295);
	assert.deepEqual(validateCharLimits(caption, ["x", "x", "facebook"]), [
		"Too long for X (Twitter): 295/280 characters (15 over). " +
			"X accounts with a paid X subscription can post up to 25,000 characters: " +
			"if this account has one, reconnect it on the Channels page.",
	]);
});

const xChannel = (id, xSubscription) => ({
	id,
	platform: "x",
	accountName: `acct${id}`,
	isActive: true,
	metadata: xSubscription === undefined ? {} : { xSubscription },
});

test("xLongPostsAllowed: only Basic, Premium and PremiumPlus", () => {
	for (const tier of ["Basic", "Premium", "PremiumPlus"]) assert.equal(xLongPostsAllowed({ xSubscription: tier }), true);
	for (const tier of ["None", "PremiumLite", "", null, 7]) assert.equal(xLongPostsAllowed({ xSubscription: tier }), false);
	// X gives tier names only as examples, so spelling and case variants count.
	for (const tier of ["premium", "PREMIUM", "Premium+", "premium_plus", " basic "]) assert.equal(xLongPostsAllowed({ xSubscription: tier }), true, tier);
	assert.equal(xLongPostsAllowed({}), false);
	assert.equal(xLongPostsAllowed(null), false);
	assert.equal(xLongPostsAllowed(undefined), false);
});

test("validateCharLimits: Premium X channel accepts 1,000 characters", () => {
	const caption = "a".repeat(1000);
	assert.deepEqual(validateCharLimits(caption, ["x"], [xChannel("1", "Premium")]), []);
	assert.equal(xCharLimit([xChannel("1", "PremiumPlus"), xChannel("2", "Basic")]), 25000);
});

test("validateCharLimits: Premium X channel still capped at 25,000", () => {
	const caption = "a".repeat(25001);
	assert.deepEqual(validateCharLimits(caption, ["x"], [xChannel("1", "Premium")]), [
		"Too long for X (Twitter): 25001/25000 characters (1 over).",
	]);
});

test("validateCharLimits: Premium plus standard X channel refused at 280", () => {
	const caption = "a".repeat(1000);
	const channels = [xChannel("1", "Premium"), xChannel("2", "None")];
	assert.equal(xCharLimit(channels), 280);
	assert.deepEqual(validateCharLimits(caption, ["x", "x"], channels), [
		`Too long for X (Twitter): 1000/280 characters (720 over). ${X_LONG_POST_HINT}`,
	]);
});

test("validateCharLimits: None or missing X subscription refused at 280", () => {
	const caption = "a".repeat(281);
	for (const ch of [xChannel("1", "None"), xChannel("1", undefined), { ...xChannel("1"), metadata: null }]) {
		assert.equal(validateCharLimits(caption, ["x"], [ch]).length, 1);
	}
	// Non-X channels do not affect the X limit
	const linkedin = { id: "9", platform: "linkedin", accountName: "li", isActive: true };
	assert.equal(xCharLimit([linkedin]), 280);
});

test("validateCharLimits: counts code points not UTF-16 units", () => {
	const caption = "😀".repeat(280); // 560 UTF-16 units, 280 code points
	assert.deepEqual(validateCharLimits(caption, ["x"]), []);
});

test("validateCharLimits: unknown platform ignored", () => {
	assert.deepEqual(validateCharLimits("a".repeat(9999), ["someplatform"]), []);
});

test("CHAR_LIMITS matches API contract", () => {
	assert.equal(CHAR_LIMITS.x, 280);
	assert.equal(CHAR_LIMITS.bluesky, 300);
	assert.equal(CHAR_LIMITS.facebook, 63206);
	assert.equal(CHAR_LIMITS.shopify, 100000);
	assert.equal(CHAR_LIMITS.webflow, 100000);
	assert.equal(CHAR_LIMITS.dribbble, 5000);
	assert.equal(CHAR_LIMITS.wordpress, 100000);
	assert.equal(CHAR_LIMITS.wpcom, 100000);
	assert.equal(CHAR_LIMITS.ghost, 100000);
	assert.equal(CHAR_LIMITS.devto, 100000);
	assert.equal(CHAR_LIMITS.blogger, 100000);
	assert.equal(CHAR_LIMITS.lemmy, 10000);
	assert.equal(CHAR_LIMITS.website, 100000);
});

// ---------------------------------------------------------------------------
// X cost estimate
// ---------------------------------------------------------------------------

test("containsUrl", () => {
	assert.ok(containsUrl("check https://example.com out"));
	assert.ok(containsUrl("check www.example.com out"));
	assert.ok(!containsUrl("no links here"));
});

test("estimateXCost: plain post", () => {
	assert.equal(estimateXCost("hello", 0, null), 15);
});

test("estimateXCost: link post ~13x", () => {
	assert.equal(estimateXCost("see https://e.com", 0, null), 200);
});

test("estimateXCost: media adds per-file cost", () => {
	assert.equal(estimateXCost("hello", 2, null), 15 + 2 * 5);
});

test("estimateXCost: server costs override defaults", () => {
	assert.equal(
		estimateXCost("hello", 1, { tweet_create: 20, media_simple_upload: 7 }),
		27
	);
	assert.equal(DEFAULT_X_COSTS.tweet_create_with_url, 200);
});

test("formatDcents", () => {
	assert.equal(formatDcents(200), "$0.20");
	assert.equal(formatDcents(15), "$0.015");
	assert.equal(formatDcents(1000), "$1.00");
	assert.equal(formatDcents(0), "$0.00");
});

// ---------------------------------------------------------------------------
// resolveChannels
// ---------------------------------------------------------------------------

const channels = [
	{ id: "1", platform: "x", accountName: "@me", isActive: true },
	{ id: "2", platform: "x", accountName: "@brand", isActive: true },
	{ id: "3", platform: "linkedin", accountName: "Me", isActive: true },
	{ id: "4", platform: "mastodon", accountName: "old", isActive: false },
];

test("resolveChannels: platform name matches all active channels of platform", () => {
	const r = resolveChannels(["x"], channels);
	assert.deepEqual(r.channelIds, ["1", "2"]);
	assert.deepEqual(r.unmatched, []);
});

test("resolveChannels: account name match, case-insensitive", () => {
	const r = resolveChannels(["@Brand", "ME"], channels);
	assert.deepEqual(r.channelIds, ["2", "3"]);
});

test("resolveChannels: inactive channels never match; unknown reported", () => {
	const r = resolveChannels(["mastodon", "tiktok"], channels);
	assert.deepEqual(r.channelIds, []);
	assert.deepEqual(r.unmatched, ["mastodon", "tiktok"]);
});

test("resolveChannels: dedupes ids", () => {
	const r = resolveChannels(["x", "@me"], channels);
	assert.deepEqual(r.channelIds, ["1", "2"]);
});

test("platformLabel: known and unknown", () => {
	assert.equal(platformLabel("gmb"), "Google Business Profile");
	assert.equal(platformLabel("newnet"), "newnet");
});

// ---------------------------------------------------------------------------
// resolveTargets (channel sets)
// ---------------------------------------------------------------------------

const sets = [
	{ id: 10, name: "Launch Blast", channelIds: [1, 3, 4] },
	{ id: 11, name: "x", channelIds: [3] }, // set name shadows a platform name
	{ id: 12, name: "Dead Set", channelIds: [4] }, // only inactive channels
];

test("resolveTargets: set name expands to its active channelIds", () => {
	const r = resolveTargets(["launch blast"], channels, sets);
	assert.deepEqual(r.channelIds, ["1", "3"]); // 4 is inactive
	assert.deepEqual(r.unmatched, []);
});

test("resolveTargets: set name wins over platform name", () => {
	const r = resolveTargets(["x"], channels, sets);
	assert.deepEqual(r.channelIds, ["3"]);
});

test("resolveTargets: falls back to platform/account matching", () => {
	const r = resolveTargets(["@brand", "linkedin"], channels, sets);
	assert.deepEqual(r.channelIds, ["2", "3"]);
});

test("resolveTargets: set with only inactive channels is unmatched", () => {
	const r = resolveTargets(["Dead Set"], channels, sets);
	assert.deepEqual(r.channelIds, []);
	assert.deepEqual(r.unmatched, ["Dead Set"]);
});

test("resolveTargets: dedupes across set and direct matches", () => {
	const r = resolveTargets(["Launch Blast", "linkedin", "tiktok"], channels, sets);
	assert.deepEqual(r.channelIds, ["1", "3"]);
	assert.deepEqual(r.unmatched, ["tiktok"]);
});

// ---------------------------------------------------------------------------
// computeParts (multipart upload — fixed 10 MB parts)
// ---------------------------------------------------------------------------

const MB10 = 10 * 1024 * 1024;

test("computeParts: exact multiple", () => {
	const parts = computeParts(3 * MB10, MB10);
	assert.equal(parts.length, 3);
	assert.deepEqual(parts[0], { partNumber: 1, start: 0, end: MB10 });
	assert.deepEqual(parts[2], { partNumber: 3, start: 2 * MB10, end: 3 * MB10 });
});

test("computeParts: last part smaller", () => {
	const parts = computeParts(2 * MB10 + 5, MB10);
	assert.equal(parts.length, 3);
	assert.deepEqual(parts[2], { partNumber: 3, start: 2 * MB10, end: 2 * MB10 + 5 });
});

test("computeParts: file smaller than one part", () => {
	const parts = computeParts(123, MB10);
	assert.deepEqual(parts, [{ partNumber: 1, start: 0, end: 123 }]);
});

test("computeParts: zero size returns no parts", () => {
	assert.deepEqual(computeParts(0, MB10), []);
});

test("parseBulkPublishFrontmatter: bulkpublish-link-tracking is tri-state", () => {
	// Absent → null, i.e. inherit the organization's Link Tracking setting.
	// This must not be false, which means "publish the links as written".
	assert.equal(parseBulkPublishFrontmatter("title: Hi").linkTracking, null);
	assert.equal(parseBulkPublishFrontmatter(null).linkTracking, null);

	assert.equal(parseBulkPublishFrontmatter("bulkpublish-link-tracking: true").linkTracking, true);
	assert.equal(parseBulkPublishFrontmatter("bulkpublish-link-tracking: on").linkTracking, true);
	assert.equal(parseBulkPublishFrontmatter("bulkpublish-link-tracking: yes").linkTracking, true);

	assert.equal(parseBulkPublishFrontmatter("bulkpublish-link-tracking: false").linkTracking, false);
	assert.equal(parseBulkPublishFrontmatter("bulkpublish-link-tracking: off").linkTracking, false);

	// Unrecognised values inherit rather than guessing.
	assert.equal(parseBulkPublishFrontmatter("bulkpublish-link-tracking: maybe").linkTracking, null);
});

test("approvalOutcome: released, late (time passed) or still a draft", () => {
	const now = Date.parse("2026-09-23T12:00:00Z");
	const scheduled = approvalOutcome({ status: "scheduled", scheduledAt: "2026-09-24T09:00:00Z" }, now);
	assert.equal(scheduled.ok, true);
	assert.match(scheduled.text, /scheduled time/);
	assert.match(approvalOutcome({ status: "publishing" }, now).text, /publishing now/);
	const late = approvalOutcome({ status: "draft", scheduledAt: "2026-09-23T10:00:00Z" }, now);
	assert.equal(late.ok, false);
	assert.match(late.text, /not published.*new time/);
	assert.match(approvalOutcome({ status: "draft", scheduledAt: null }, now).text, /still a draft/);
});

test("reviewErrorMessage explains a 409", () => {
	assert.match(reviewErrorMessage("Approve", 409, "x"), /changed since you loaded it/);
	assert.equal(reviewErrorMessage("Reject", 500, "boom"), "Reject failed: boom");
});

test("buildPostBody: approval with no schedule is sent scheduled for now, never as a draft", () => {
	const now = Date.parse("2026-09-24T08:00:00Z");
	const held = buildPostBody({ caption: "Hi", channelIds: ["c1"], requestApproval: true, timezone: "Asia/Karachi", now });
	assert.equal(held.status, "scheduled");
	assert.equal(held.scheduledAt, "2026-09-24T08:00:00.000Z");
	assert.equal(held.requestApproval, true);
	assert.equal("timezone" in held, false);
	assert.equal(held.publishWhenApproved, true);

	const scheduled = buildPostBody({
		caption: "Hi", channelIds: ["c1"], scheduledAt: "2026-10-01T04:00:00.000Z", timezone: "Asia/Karachi", requestApproval: true, now,
	});
	assert.equal(scheduled.status, "scheduled");
	assert.equal(scheduled.scheduledAt, "2026-10-01T04:00:00.000Z");
	assert.equal(scheduled.timezone, "Asia/Karachi");
	assert.equal("publishWhenApproved" in scheduled, false);

	const plain = buildPostBody({ caption: "Hi", channelIds: ["c1"], linkTracking: null, now });
	assert.equal(plain.status, "draft");
	assert.equal("scheduledAt" in plain, false);
	assert.equal("requestApproval" in plain, false);
	assert.equal("mediaFiles" in plain, false);
	assert.equal("linkTrackingOverride" in plain, false);
	assert.equal(buildPostBody({ caption: "Hi", channelIds: ["c1"], linkTracking: false }).linkTrackingOverride, false);
});

// ---------------------------------------------------------------------------
// Discord text channel selection
// ---------------------------------------------------------------------------

const discordOptions = [
	{ id: "111", name: "general" },
	{ id: "222", name: "Announcements" },
];

test("frontmatter: bulkpublish-discord-channel", () => {
	assert.equal(parseBulkPublishFrontmatter('bulkpublish-discord-channel: "#general"').discordChannel, "#general");
	assert.equal(parseBulkPublishFrontmatter("bulkpublish-discord-channel: 222").discordChannel, "222");
	assert.equal(parseBulkPublishFrontmatter("bulkpublish-discord-channel:").discordChannel, null);
	assert.equal(parseBulkPublishFrontmatter(null).discordChannel, null);
});

test("resolveDiscordChannel: name, #name (any case) and id", () => {
	assert.deepEqual(resolveDiscordChannel("general", null, discordOptions), { channelId: "111", unmatched: null });
	assert.deepEqual(resolveDiscordChannel("#announcements", null, discordOptions), { channelId: "222", unmatched: null });
	assert.deepEqual(resolveDiscordChannel(" 222 ", null, discordOptions), { channelId: "222", unmatched: null });
});

test("resolveDiscordChannel: an unknown name is reported, never replaced by the default", () => {
	assert.deepEqual(resolveDiscordChannel("#random", "111", discordOptions), { channelId: null, unmatched: "#random" });
});

test("resolveDiscordChannel: saved default only when it is still a listed channel", () => {
	assert.deepEqual(resolveDiscordChannel(null, "222", discordOptions), { channelId: "222", unmatched: null });
	assert.deepEqual(resolveDiscordChannel("", "999", discordOptions), { channelId: null, unmatched: null });
	assert.deepEqual(resolveDiscordChannel(null, null, discordOptions), { channelId: null, unmatched: null });
});

test("resolveDiscordChannel: list unavailable trusts an id or the saved default, not a name", () => {
	assert.deepEqual(resolveDiscordChannel("333", null, []), { channelId: "333", unmatched: null });
	assert.deepEqual(resolveDiscordChannel("general", null, []), { channelId: null, unmatched: "general" });
	assert.deepEqual(resolveDiscordChannel(null, "444", []), { channelId: "444", unmatched: null });
});

test("discordSelectionError: names the first server without a channel", () => {
	const servers = [
		{ id: "7", accountName: "Team" },
		{ id: "8", accountName: "Fans" },
	];
	assert.equal(discordSelectionError(servers, { 7: "111", 8: "222" }), null);
	assert.equal(discordSelectionError([], {}), null);
	assert.match(discordSelectionError(servers, { 7: "111" }), /Discord channel.*"Fans"/);
});

test("buildPostBody: Discord channel goes in platformSpecific.discord keyed by channel id", () => {
	const body = buildPostBody({ caption: "Hi", channelIds: ["7", "3"], discordChannels: { 7: "111" } });
	assert.deepEqual(body.platformSpecific, { discord: { 7: { channelId: "111" } } });
	assert.equal("platformSpecific" in buildPostBody({ caption: "Hi", channelIds: ["3"] }), false);
	assert.equal("platformSpecific" in buildPostBody({ caption: "Hi", channelIds: ["3"], discordChannels: {} }), false);
});

// ---------------------------------------------------------------------------
// Per-destination status
// ---------------------------------------------------------------------------

test("isTerminalPlatformStatus: published, failed and unconfirmed are final", () => {
	assert.deepEqual(TERMINAL_PLATFORM_STATUSES, ["published", "failed", "unconfirmed"]);
	for (const s of ["published", "failed", "unconfirmed"]) assert.equal(isTerminalPlatformStatus(s), true, s);
	for (const s of ["pending", "publishing", "processing", undefined, null, ""]) {
		assert.equal(isTerminalPlatformStatus(s), false, String(s));
	}
});

test("platformOutcome: only published is success; unconfirmed is its own failure", () => {
	assert.equal(platformOutcome("published"), "published");
	assert.equal(platformOutcome("failed"), "failed");
	assert.equal(platformOutcome("unconfirmed"), "unconfirmed");
	assert.equal(platformOutcome("processing"), "pending");
	assert.match(UNCONFIRMED_MESSAGE, /could not confirm.*Check the account before retrying.*post twice/);
});

test("a link counts as 23 on X, at full length elsewhere", () => {
	const text = "see https://example.com/" + "a".repeat(300);
	assert.deepEqual(validateCharLimits(text, ["x", "mastodon"]), []);
	assert.match(validateCharLimits(text, ["x", "bluesky"]).join(), /^Too long for Bluesky: 324\/300/);
});

test("Telegram: Markdown marks and link addresses never make a caption too long", () => {
	assert.deepEqual(validateCharLimits("[site](https://example.com/" + "a".repeat(4200) + ")", ["telegram"]), []);
	assert.equal(validateCharLimits("a".repeat(4097), ["telegram"]).length, 1);
});

test("an address without https://, a mention tag and a code block count as BulkPublish counts them", () => {
  assert.deepEqual(validateCharLimits("a".repeat(250) + " www.example.com/" + "b".repeat(60), ["x"]), []);
  assert.deepEqual(validateCharLimits("a".repeat(270) + " @[Acme](facebook:page:1234567890)", ["x"]), []);
  assert.deepEqual(validateCharLimits("w".repeat(4085) + "\n```javascript\nab\n```", ["telegram"]), []);
  assert.match(validateCharLimits("a".repeat(260) + " www.example.com/" + "b".repeat(60), ["x"])[0], /284\/280/);
});
