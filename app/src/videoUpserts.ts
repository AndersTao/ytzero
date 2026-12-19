/**
 * RSS contains publicly available uploads, so seeing a previously members-only
 * video there is taken as evidence that YouTube has unlocked it for everyone.
 * Except when a lookup of the video itself said otherwise: a channel can let
 * its members watch first, and the feed lists that video all the same. That
 * mark stands until a later lookup finds the video open (see
 * videoLookupNotes.ts).
 */
export const RSS_VIDEO_UPSERT_SQL = `
  INSERT INTO videos (video_id, channel_id, title, uploader_title, description, thumbnail, published_at, views, likes)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(video_id) DO UPDATE SET
    -- The feed hands back what the uploader wrote, never a translation. So it
    -- speaks for the title only when the uploader has actually changed it: for
    -- a video this instance is listing under a translated title, the feed
    -- saying the same thing it said last week is not news, and writing it back
    -- is how a French title became Japanese again ten minutes later.
    -- title_original is the older name of uploader_title: rows stored under
    -- it are still compared against.
    title = CASE
      WHEN COALESCE(videos.uploader_title, videos.title_original) IS NOT NULL AND videos.title != COALESCE(videos.uploader_title, videos.title_original)
        AND COALESCE(videos.uploader_title, videos.title_original) = excluded.uploader_title THEN videos.title
      ELSE excluded.title END,
    uploader_title = excluded.uploader_title,
    description = excluded.description,
    thumbnail = CASE WHEN TRIM(excluded.thumbnail) != '' THEN excluded.thumbnail ELSE videos.thumbnail END,
    published_at = CASE WHEN videos.public_at IS NULL AND excluded.published_at IS NOT NULL AND excluded.published_at != '' THEN excluded.published_at ELSE videos.published_at END,
    published_at_approximate = CASE WHEN excluded.published_at IS NOT NULL AND excluded.published_at != '' THEN 0 ELSE videos.published_at_approximate END,
    views = COALESCE(excluded.views, videos.views),
    likes = COALESCE(excluded.likes, videos.likes),
    members_only = CASE WHEN videos.members_only_seen_at IS NOT NULL THEN videos.members_only ELSE 0 END,
    is_private = 0,
    is_unavailable = 0,
    availability_checked_at = datetime('now')
`;

/**
 * A direct watch-page lookup is authoritative for the video's current live
 * state. Unlike RSS, it can distinguish an active/upcoming/ended stream from
 * an ordinary upload, so it must replace a stale status imported earlier from
 * a channel feed while preserving profile-independent library ownership.
 */
export const DIRECT_VIDEO_INFO_UPSERT_SQL = `
  INSERT INTO videos
    (video_id, channel_id, title, uploader_title, description, thumbnail, published_at, live_status, status, views, duration, external, embeddable, is_short)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'inbox', ?, ?, 1, ?, ?)
  ON CONFLICT(video_id) DO UPDATE SET
    channel_id = excluded.channel_id,
    -- The watch page is the one source that sees both, so it settles both.
    title = CASE
      WHEN TRIM(excluded.title) = '' THEN videos.title
      WHEN excluded.title != excluded.uploader_title THEN excluded.title
      WHEN COALESCE(videos.uploader_title, videos.title_original) = excluded.uploader_title AND videos.title != COALESCE(videos.uploader_title, videos.title_original) THEN videos.title
      ELSE excluded.title END,
    uploader_title = COALESCE(NULLIF(excluded.uploader_title, ''), videos.uploader_title),
    description = CASE WHEN TRIM(excluded.description) != '' THEN excluded.description ELSE videos.description END,
    thumbnail = CASE WHEN TRIM(excluded.thumbnail) != '' THEN excluded.thumbnail ELSE videos.thumbnail END,
    published_at = CASE WHEN videos.public_at IS NULL AND excluded.published_at IS NOT NULL AND excluded.published_at != '' THEN excluded.published_at ELSE videos.published_at END,
    published_at_approximate = CASE WHEN excluded.published_at IS NOT NULL AND excluded.published_at != '' THEN 0 ELSE videos.published_at_approximate END,
    live_status = excluded.live_status,
    -- A settled format replaces an unknown one; an unknown one never replaces
    -- a settled one, because failing to check is not evidence of anything.
    is_short = COALESCE(excluded.is_short, videos.is_short),
    views = COALESCE(excluded.views, videos.views),
    duration = CASE
      WHEN excluded.live_status IN ('live', 'upcoming') THEN NULL
      ELSE COALESCE(excluded.duration, videos.duration)
    END,
    embeddable = COALESCE(excluded.embeddable, videos.embeddable),
    is_private = 0,
    is_unavailable = 0,
    availability_checked_at = datetime('now')
`;

/**
 * What a channel sync knows, which is both titles at once.
 *
 * The channel page is fetched in the language the library is kept in and
 * answers in it; the feed beside it never translates. So the page settles what
 * is shown and the feed settles what the uploader wrote, and the passes that
 * come later can tell a rename from a translation without asking anybody.
 */
export const CHANNEL_SYNC_VIDEO_UPSERT_SQL = `
    INSERT INTO videos (video_id, channel_id, title, uploader_title, description, thumbnail, published_at, published_at_approximate, members_only, views, likes, duration)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(video_id) DO UPDATE SET
      -- The channel page is read in the library's language and answers in it,
      -- so its title is the one to show. The feed's is the uploader's own, and
      -- goes where the passes that never translate can compare against it.
      title = excluded.title,
      uploader_title = COALESCE(excluded.uploader_title, videos.uploader_title),
      thumbnail = CASE WHEN TRIM(excluded.thumbnail) != '' THEN excluded.thumbnail ELSE videos.thumbnail END,
      published_at = CASE
        WHEN videos.public_at IS NOT NULL OR excluded.published_at IS NULL OR excluded.published_at = '' THEN videos.published_at
        WHEN excluded.published_at_approximate = 0 THEN excluded.published_at
        ELSE COALESCE(videos.published_at, excluded.published_at)
      END,
      published_at_approximate = CASE
        WHEN excluded.published_at IS NULL OR excluded.published_at = '' THEN videos.published_at_approximate
        WHEN excluded.published_at_approximate = 0 THEN 0
        WHEN videos.published_at IS NULL OR videos.published_at = '' THEN 1
        ELSE videos.published_at_approximate
      END,
      -- A lookup of the video that found it for members only outweighs a page
      -- that shows it as ordinary, until a later lookup finds it open.
      members_only = CASE
        WHEN excluded.members_only = 1 THEN 1
        WHEN videos.members_only_seen_at IS NOT NULL THEN videos.members_only
        ELSE 0
      END,
      views = COALESCE(excluded.views, videos.views),
      duration = COALESCE(excluded.duration, videos.duration),
      is_private = 0,
      is_unavailable = 0,
      availability_checked_at = datetime('now')
  `;

/**
 * Which of a channel's videos are listed under a title nobody translated.
 *
 * A video arrives through the feed, and the feed hands back what the uploader
 * wrote — always, in whatever language that is. The channel page is read in
 * the language this library is kept in and answers in it, so it is the one
 * that knows the title a reader here should see. Nothing brought the two
 * together until the channel's next full sync, which on a household following
 * seventy channels is three days after the video was published.
 *
 * So this is the pairing: what the page says, against what the row holds.
 * Videos the page does not list are not mentioned — it shows the most recent
 * thirty, and silence about the rest is not an opinion about them.
 */
export function localisedTitleUpdates(
  scraped: readonly { videoId: string; title: string }[],
  stored: readonly { video_id: string; title: string }[],
): { videoId: string; title: string }[] {
  const held = new Map(stored.map((row) => [row.video_id, row.title]));
  return scraped
    .filter((video) => video.title && held.has(video.videoId) && held.get(video.videoId) !== video.title)
    .map((video) => ({ videoId: video.videoId, title: video.title }));
}
