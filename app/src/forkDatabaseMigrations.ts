import type { DatabaseMigration } from "./databaseMigrations";

/*
 * The fork's own migrations. They are numbered from 201, so a version of YT
 * Zero's never takes one of these numbers, and they run after all of its own.
 * A database remembers each by number and name: neither may ever change.
 *
 * The last one carries the fingerprints of the schema files as they are now.
 * When a new upstream version changes one, `bun run check:database-migrations`
 * prints the new fingerprint to put there.
 */
export const FORK_DATABASE_MIGRATIONS: readonly DatabaseMigration[] = [
  {
    version: 201,
    name: "related-video-panel",
    schemaHashes: {
      "app/src/schema.sql": "ba49323d51e8391889173a4851aea0b8d536a714e5d048b63981b5be851f4bae",
      "app/src/channelPostsSchema.sql": "70a7df33bf373524cf6cd0687e46d7987a7cd90a2619fd9586d12d6f940d45a5",
      "app/src/tubeArchivistSchema.sql": "30b7c3fc889aedc977e2e5cd834cfd48d9e51870530213433359ed24333e03a0",
    },
    sqlite: [
      { kind: "sql", statement: `CREATE TABLE IF NOT EXISTS video_related (video_id TEXT PRIMARY KEY REFERENCES videos(video_id) ON DELETE CASCADE, payload TEXT NOT NULL, fetched_at TEXT NOT NULL DEFAULT (datetime('now')))` },
    ],
    postgres: [
      { kind: "sql", statement: `CREATE TABLE IF NOT EXISTS video_related (video_id TEXT PRIMARY KEY REFERENCES videos(video_id) ON DELETE CASCADE, payload TEXT NOT NULL, fetched_at TEXT NOT NULL DEFAULT to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))` },
    ],
  },
  {
    version: 202,
    name: "related-video-panel-per-profile",
    schemaHashes: {
      "app/src/schema.sql": "0657ff8e5ed18b9370c6143f98bcc8140d9eaf60f5f32bc6a341f870f5084775",
      "app/src/channelPostsSchema.sql": "70a7df33bf373524cf6cd0687e46d7987a7cd90a2619fd9586d12d6f940d45a5",
      "app/src/tubeArchivistSchema.sql": "30b7c3fc889aedc977e2e5cd834cfd48d9e51870530213433359ed24333e03a0",
    },
    // The rows already stored have no profile that could be recovered: each was
    // fetched by whoever opened the video first, under whatever credentials
    // were reachable then. Carrying them over would attribute one person's
    // recommendations to everybody, which is the defect. They are dropped, and
    // the next open fetches a panel that belongs to the reader.
    sqlite: [
      { kind: "sql", statement: `DROP TABLE IF EXISTS video_related` },
      { kind: "sql", statement: `CREATE TABLE video_related (video_id TEXT NOT NULL REFERENCES videos(video_id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, payload TEXT NOT NULL, fetched_at TEXT NOT NULL DEFAULT (datetime('now')), PRIMARY KEY (video_id, user_id))` },
    ],
    postgres: [
      { kind: "sql", statement: `DROP TABLE IF EXISTS video_related` },
      { kind: "sql", statement: `CREATE TABLE video_related (video_id TEXT NOT NULL REFERENCES videos(video_id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, payload TEXT NOT NULL, fetched_at TEXT NOT NULL DEFAULT to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'), PRIMARY KEY (video_id, user_id))` },
    ],
  },
  {
    version: 203,
    name: "video-embeddable",
    schemaHashes: {
      "app/src/schema.sql": "0657ff8e5ed18b9370c6143f98bcc8140d9eaf60f5f32bc6a341f870f5084775",
      "app/src/channelPostsSchema.sql": "70a7df33bf373524cf6cd0687e46d7987a7cd90a2619fd9586d12d6f940d45a5",
      "app/src/tubeArchivistSchema.sql": "30b7c3fc889aedc977e2e5cd834cfd48d9e51870530213433359ed24333e03a0",
    },
    // NULL until a watch page says otherwise: the InnerTube and embed
    // fallbacks do not carry the answer, and an unknown must never be mistaken
    // for a refusal — that would send every video the long way round.
    sqlite: [
      { kind: "add-column", table: "videos", column: "embeddable", definition: "INTEGER" },
    ],
    postgres: [
      { kind: "add-column", table: "videos", column: "embeddable", definition: "INTEGER" },
    ],
  },
  {
    version: 204,
    name: "dailymotion-follows-and-progress",
    schemaHashes: {
      "app/src/schema.sql": "0657ff8e5ed18b9370c6143f98bcc8140d9eaf60f5f32bc6a341f870f5084775",
      "app/src/channelPostsSchema.sql": "70a7df33bf373524cf6cd0687e46d7987a7cd90a2619fd9586d12d6f940d45a5",
      "app/src/tubeArchivistSchema.sql": "30b7c3fc889aedc977e2e5cd834cfd48d9e51870530213433359ed24333e03a0",
      "app/src/dailymotionSchema.sql": "6e43314a30a4f5038dfd3cc2f44df69dc48090be8c68be4315090846259cdc7a",
    },
    /*
     * Two tables of its own, referencing nothing.
     *
     * The id spaces are deliberately unshared: a Dailymotion id in a YouTube
     * column would be a claim about whichever video happens to spell the same.
     * So there are no foreign keys here, and no row of theirs anywhere else —
     * which is also what makes the feature removable by dropping these two.
     *
     * What is kept is the reader's relationship to a video, never the video: a
     * position, and the instant a channel has been seen through. Titles and
     * thumbnails stay Dailymotion's, asked for when they are needed.
     */
    sqlite: [
      { kind: "sql", statement: `CREATE TABLE IF NOT EXISTS dailymotion_follows (user_id INTEGER NOT NULL, channel_id TEXT NOT NULL, screenname TEXT NOT NULL DEFAULT '', avatar TEXT NOT NULL DEFAULT '', added_at TEXT NOT NULL DEFAULT (datetime('now')), seen_through INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (user_id, channel_id))` },
      { kind: "sql", statement: `CREATE INDEX IF NOT EXISTS idx_dailymotion_follows_user ON dailymotion_follows(user_id, added_at DESC)` },
      { kind: "sql", statement: `CREATE TABLE IF NOT EXISTS dailymotion_progress (user_id INTEGER NOT NULL, video_id TEXT NOT NULL, position_seconds REAL NOT NULL DEFAULT 0, duration_seconds REAL, watched INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL DEFAULT (datetime('now')), PRIMARY KEY (user_id, video_id))` },
      { kind: "sql", statement: `CREATE INDEX IF NOT EXISTS idx_dailymotion_progress_user ON dailymotion_progress(user_id, updated_at DESC)` },
    ],
    postgres: [
      { kind: "sql", statement: `CREATE TABLE IF NOT EXISTS dailymotion_follows (user_id INTEGER NOT NULL, channel_id TEXT NOT NULL, screenname TEXT NOT NULL DEFAULT '', avatar TEXT NOT NULL DEFAULT '', added_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')), seen_through INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (user_id, channel_id))` },
      { kind: "sql", statement: `CREATE INDEX IF NOT EXISTS idx_dailymotion_follows_user ON dailymotion_follows(user_id, added_at DESC)` },
      { kind: "sql", statement: `CREATE TABLE IF NOT EXISTS dailymotion_progress (user_id INTEGER NOT NULL, video_id TEXT NOT NULL, position_seconds REAL NOT NULL DEFAULT 0, duration_seconds REAL, watched INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')), PRIMARY KEY (user_id, video_id))` },
      { kind: "sql", statement: `CREATE INDEX IF NOT EXISTS idx_dailymotion_progress_user ON dailymotion_progress(user_id, updated_at DESC)` },
    ],
  },
  {
    version: 205,
    name: "invidious-client-tokens",
    schemaHashes: {
      "app/src/schema.sql": "0657ff8e5ed18b9370c6143f98bcc8140d9eaf60f5f32bc6a341f870f5084775",
      "app/src/channelPostsSchema.sql": "70a7df33bf373524cf6cd0687e46d7987a7cd90a2619fd9586d12d6f940d45a5",
      "app/src/tubeArchivistSchema.sql": "30b7c3fc889aedc977e2e5cd834cfd48d9e51870530213433359ed24333e03a0",
      "app/src/dailymotionSchema.sql": "6e43314a30a4f5038dfd3cc2f44df69dc48090be8c68be4315090846259cdc7a",
      "app/src/invidiousSchema.sql": "4f77a9670470989f8822b8cc02cc36e073fa57edb20cd81804bf2af4ca3a415b",
    },
    /*
     * One table, referencing nothing.
     *
     * A client speaking the Invidious dialect authenticates by presenting a
     * token, and what is kept is a keyed hash of it: enough to recognise it on
     * sight, not enough to reconstruct it. One per profile, so minting a second
     * replaces the first — which is what revocation is here, and why the row is
     * keyed by the profile rather than by the token.
     *
     * No foreign key to users, for the same reason the Dailymotion tables have
     * none: the feature has to be removable by dropping this table alone.
     */
    sqlite: [
      { kind: "sql", statement: `CREATE TABLE IF NOT EXISTS invidious_tokens (user_id INTEGER NOT NULL PRIMARY KEY, token_hash TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')), last_used_at TEXT)` },
      { kind: "sql", statement: `CREATE UNIQUE INDEX IF NOT EXISTS idx_invidious_tokens_hash ON invidious_tokens(token_hash)` },
    ],
    postgres: [
      { kind: "sql", statement: `CREATE TABLE IF NOT EXISTS invidious_tokens (user_id INTEGER NOT NULL PRIMARY KEY, token_hash TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')), last_used_at TEXT)` },
      { kind: "sql", statement: `CREATE UNIQUE INDEX IF NOT EXISTS idx_invidious_tokens_hash ON invidious_tokens(token_hash)` },
    ],
  },
  {
    version: 206,
    name: "video-original-titles",
    schemaHashes: {
      "app/src/schema.sql": "7b1a9ae6674b59658731c7e60a776662c2edf0cbb0fb0037c123b98385e67301",
      "app/src/channelPostsSchema.sql": "70a7df33bf373524cf6cd0687e46d7987a7cd90a2619fd9586d12d6f940d45a5",
      "app/src/tubeArchivistSchema.sql": "31e77b7af023276f38d1075b0a5a2197fef150513f010b90bab5909971871056",
      "app/src/dailymotionSchema.sql": "6e43314a30a4f5038dfd3cc2f44df69dc48090be8c68be4315090846259cdc7a",
      "app/src/invidiousSchema.sql": "4f77a9670470989f8822b8cc02cc36e073fa57edb20cd81804bf2af4ca3a415b",
    },
    /*
     * One column, and it is never shown to anybody.
     *
     * `title` is what a reader here sees, and YouTube translates a title into
     * whatever language the request asks for — so on a French instance a
     * Japanese video can and should be listed under its French title. The
     * trouble is that the sources which do not translate keep writing over it:
     * the channel feed and oEmbed both hand back what the uploader wrote, and
     * neither can tell "this upload was renamed" from "this title was
     * translated here".
     *
     * Remembering the untranslated title answers that question without asking
     * anybody anything: the feed's title against this one is a rename, and the
     * feed's title against `title` is nothing at all.
     */
    sqlite: [
      { kind: "add-column", table: "videos", column: "title_original", definition: "TEXT" },
    ],
    postgres: [
      { kind: "add-column", table: "videos", column: "title_original", definition: "TEXT" },
    ],
  },
  {
    version: 207,
    name: "websub-subscriptions",
    schemaHashes: {
      "app/src/schema.sql": "7b1a9ae6674b59658731c7e60a776662c2edf0cbb0fb0037c123b98385e67301",
      "app/src/channelPostsSchema.sql": "70a7df33bf373524cf6cd0687e46d7987a7cd90a2619fd9586d12d6f940d45a5",
      "app/src/tubeArchivistSchema.sql": "31e77b7af023276f38d1075b0a5a2197fef150513f010b90bab5909971871056",
      "app/src/dailymotionSchema.sql": "6e43314a30a4f5038dfd3cc2f44df69dc48090be8c68be4315090846259cdc7a",
      "app/src/invidiousSchema.sql": "4f77a9670470989f8822b8cc02cc36e073fa57edb20cd81804bf2af4ca3a415b",
      "app/src/websubSchema.sql": "89b7db61d2e146ba8f80d5994a80704af4519c02a94a540a4cfd8acee0cc4e99",
    },
    /*
     * One table, referencing nothing: the channels this instance has asked
     * YouTube's WebSub hub to push, with the secret each notification is
     * signed with and the lease the hub granted. Removable on its own, like
     * the other optional features.
     */
    sqlite: [
      { kind: "sql", statement: `CREATE TABLE IF NOT EXISTS websub_subscriptions (channel_id TEXT NOT NULL PRIMARY KEY, secret TEXT NOT NULL, callback_url TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'pending', requested_at TEXT, verified_at TEXT, lease_expires_at TEXT, retry_after TEXT, last_notification_at TEXT, last_error TEXT)` },
      { kind: "sql", statement: `CREATE INDEX IF NOT EXISTS idx_websub_subscriptions_state ON websub_subscriptions(state)` },
    ],
    postgres: [
      { kind: "sql", statement: `CREATE TABLE IF NOT EXISTS websub_subscriptions (channel_id TEXT NOT NULL PRIMARY KEY, secret TEXT NOT NULL, callback_url TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'pending', requested_at TEXT, verified_at TEXT, lease_expires_at TEXT, retry_after TEXT, last_notification_at TEXT, last_error TEXT)` },
      { kind: "sql", statement: `CREATE INDEX IF NOT EXISTS idx_websub_subscriptions_state ON websub_subscriptions(state)` },
    ],
  },
  {
    version: 208,
    name: "channel-live-feed-visibility",
    schemaHashes: {
      "app/src/schema.sql": "f079d9bc13754dc96fdcc5ab3ee3781f285cba161c3e702a58c4f041e56c0404",
      "app/src/channelPostsSchema.sql": "70a7df33bf373524cf6cd0687e46d7987a7cd90a2619fd9586d12d6f940d45a5",
      "app/src/tubeArchivistSchema.sql": "31e77b7af023276f38d1075b0a5a2197fef150513f010b90bab5909971871056",
      "app/src/dailymotionSchema.sql": "6e43314a30a4f5038dfd3cc2f44df69dc48090be8c68be4315090846259cdc7a",
      "app/src/invidiousSchema.sql": "4f77a9670470989f8822b8cc02cc36e073fa57edb20cd81804bf2af4ca3a415b",
      "app/src/websubSchema.sql": "89b7db61d2e146ba8f80d5994a80704af4519c02a94a540a4cfd8acee0cc4e99",
    },
    /*
     * One column on a profile's channel preferences: whether that channel's
     * livestreams are left out of the feed. NULL is "default", the profile's
     * own rule, so every existing row keeps behaving as it did.
     */
    sqlite: [
      { kind: "add-column", table: "user_channels", column: "live_feed_visibility", definition: "TEXT" },
    ],
    postgres: [
      { kind: "add-column", table: "user_channels", column: "live_feed_visibility", definition: "TEXT" },
    ],
  },
  {
    version: 209,
    name: "device-session-groups",
    schemaHashes: {
      "app/src/schema.sql": "30a219499daeed6987bbbc622ef57351ad8adc667d72e3215f31844280242ddc",
      "app/src/channelPostsSchema.sql": "70a7df33bf373524cf6cd0687e46d7987a7cd90a2619fd9586d12d6f940d45a5",
      "app/src/tubeArchivistSchema.sql": "31e77b7af023276f38d1075b0a5a2197fef150513f010b90bab5909971871056",
      "app/src/dailymotionSchema.sql": "6e43314a30a4f5038dfd3cc2f44df69dc48090be8c68be4315090846259cdc7a",
      "app/src/invidiousSchema.sql": "4f77a9670470989f8822b8cc02cc36e073fa57edb20cd81804bf2af4ca3a415b",
      "app/src/websubSchema.sql": "89b7db61d2e146ba8f80d5994a80704af4519c02a94a540a4cfd8acee0cc4e99",
    },
    /*
     * One column on the instance-local sessions: the sessions a TV paired for
     * several profiles share a group, so it can move between them without
     * pairing again. NULL is a session of its own, as every existing one is.
     */
    sqlite: [
      { kind: "add-column", table: "auth_sessions", column: "device_group", definition: "TEXT" },
      { kind: "sql", statement: "CREATE INDEX IF NOT EXISTS idx_auth_sessions_device_group ON auth_sessions(device_group)" },
    ],
    postgres: [
      { kind: "add-column", table: "auth_sessions", column: "device_group", definition: "TEXT" },
      { kind: "sql", statement: "CREATE INDEX IF NOT EXISTS idx_auth_sessions_device_group ON auth_sessions(device_group)" },
    ],
  },
  {
    version: 210,
    name: "device-session-names",
    schemaHashes: {
      "app/src/schema.sql": "04a51fc4bf3531dc29b8a959fa81e2c31dd4d919e7b713137bc8143d6a6a4a52",
      "app/src/channelPostsSchema.sql": "70a7df33bf373524cf6cd0687e46d7987a7cd90a2619fd9586d12d6f940d45a5",
      "app/src/tubeArchivistSchema.sql": "31e77b7af023276f38d1075b0a5a2197fef150513f010b90bab5909971871056",
      "app/src/dailymotionSchema.sql": "6e43314a30a4f5038dfd3cc2f44df69dc48090be8c68be4315090846259cdc7a",
      "app/src/invidiousSchema.sql": "4f77a9670470989f8822b8cc02cc36e073fa57edb20cd81804bf2af4ca3a415b",
      "app/src/websubSchema.sql": "89b7db61d2e146ba8f80d5994a80704af4519c02a94a540a4cfd8acee0cc4e99",
    },
    /*
     * A session made by signing a phone, tablet or TV in with a code keeps
     * the name it was approved under and what it is, for Settings → Devices.
     * NULL is a browser's own sign-in, as every existing session is.
     */
    sqlite: [
      { kind: "add-column", table: "auth_sessions", column: "device_name", definition: "TEXT" },
      { kind: "add-column", table: "auth_sessions", column: "device_kind", definition: "TEXT" },
    ],
    postgres: [
      { kind: "add-column", table: "auth_sessions", column: "device_name", definition: "TEXT" },
      { kind: "add-column", table: "auth_sessions", column: "device_kind", definition: "TEXT" },
    ],
  },
  {
    version: 211,
    name: "named-client-tokens",
    schemaHashes: {
      "app/src/schema.sql": "04a51fc4bf3531dc29b8a959fa81e2c31dd4d919e7b713137bc8143d6a6a4a52",
      "app/src/channelPostsSchema.sql": "70a7df33bf373524cf6cd0687e46d7987a7cd90a2619fd9586d12d6f940d45a5",
      "app/src/tubeArchivistSchema.sql": "31e77b7af023276f38d1075b0a5a2197fef150513f010b90bab5909971871056",
      "app/src/dailymotionSchema.sql": "6e43314a30a4f5038dfd3cc2f44df69dc48090be8c68be4315090846259cdc7a",
      "app/src/invidiousSchema.sql": "3f22e8a55aea8a6be6cb5251d60a72702ed1d255b8e22aa61b640e1ce0639946",
      "app/src/websubSchema.sql": "89b7db61d2e146ba8f80d5994a80704af4519c02a94a540a4cfd8acee0cc4e99",
    },
    /*
     * A profile held one client token, so a second app meant replacing it and
     * signing the first out. Now it holds several, each under a name. The one
     * a profile has carries over unnamed, still signed in wherever it is used.
     */
    sqlite: [
      { kind: "sql", statement: `CREATE TABLE IF NOT EXISTS client_tokens (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, name TEXT NOT NULL DEFAULT '', token_hash TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')), last_used_at TEXT)` },
      { kind: "sql", statement: `CREATE UNIQUE INDEX IF NOT EXISTS idx_client_tokens_hash ON client_tokens(token_hash)` },
      { kind: "sql", statement: `CREATE INDEX IF NOT EXISTS idx_client_tokens_user ON client_tokens(user_id)` },
      { kind: "sql", statement: `INSERT INTO client_tokens (user_id, name, token_hash, created_at, last_used_at) SELECT user_id, '', token_hash, created_at, last_used_at FROM invidious_tokens` },
      { kind: "sql", statement: `DROP TABLE IF EXISTS invidious_tokens` },
    ],
    postgres: [
      { kind: "sql", statement: `CREATE TABLE IF NOT EXISTS client_tokens (id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY, user_id INTEGER NOT NULL, name TEXT NOT NULL DEFAULT '', token_hash TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')), last_used_at TEXT)` },
      { kind: "sql", statement: `CREATE UNIQUE INDEX IF NOT EXISTS idx_client_tokens_hash ON client_tokens(token_hash)` },
      { kind: "sql", statement: `CREATE INDEX IF NOT EXISTS idx_client_tokens_user ON client_tokens(user_id)` },
      { kind: "sql", statement: `INSERT INTO client_tokens (user_id, name, token_hash, created_at, last_used_at) SELECT user_id, '', token_hash, created_at, last_used_at FROM invidious_tokens` },
      { kind: "sql", statement: `DROP TABLE IF EXISTS invidious_tokens` },
    ],
  },
  {
    version: 212,
    name: "members-only-seen-on-playback",
    schemaHashes: {
      "app/src/schema.sql": "04a51fc4bf3531dc29b8a959fa81e2c31dd4d919e7b713137bc8143d6a6a4a52",
      "app/src/channelPostsSchema.sql": "70a7df33bf373524cf6cd0687e46d7987a7cd90a2619fd9586d12d6f940d45a5",
      "app/src/tubeArchivistSchema.sql": "31e77b7af023276f38d1075b0a5a2197fef150513f010b90bab5909971871056",
      "app/src/dailymotionSchema.sql": "6e43314a30a4f5038dfd3cc2f44df69dc48090be8c68be4315090846259cdc7a",
      "app/src/invidiousSchema.sql": "3f22e8a55aea8a6be6cb5251d60a72702ed1d255b8e22aa61b640e1ce0639946",
      "app/src/websubSchema.sql": "89b7db61d2e146ba8f80d5994a80704af4519c02a94a540a4cfd8acee0cc4e99",
    },
    /*
     * When a lookup (a playback, or the metadata pass) last found a video kept
     * for the channel's members. The feed lists a members-first video like any
     * other; while this is set the lookup's answer outweighs it, until a later
     * lookup finds the video open.
     */
    sqlite: [
      { kind: "add-column", table: "videos", column: "members_only_seen_at", definition: "TEXT" },
    ],
    postgres: [
      { kind: "add-column", table: "videos", column: "members_only_seen_at", definition: "TEXT" },
    ],
  },
  {
    version: 213,
    name: "scheduled-start",
    schemaHashes: {
      "app/src/schema.sql": "04a51fc4bf3531dc29b8a959fa81e2c31dd4d919e7b713137bc8143d6a6a4a52",
      "app/src/channelPostsSchema.sql": "70a7df33bf373524cf6cd0687e46d7987a7cd90a2619fd9586d12d6f940d45a5",
      "app/src/tubeArchivistSchema.sql": "31e77b7af023276f38d1075b0a5a2197fef150513f010b90bab5909971871056",
      "app/src/dailymotionSchema.sql": "6e43314a30a4f5038dfd3cc2f44df69dc48090be8c68be4315090846259cdc7a",
      "app/src/invidiousSchema.sql": "3f22e8a55aea8a6be6cb5251d60a72702ed1d255b8e22aa61b640e1ce0639946",
      "app/src/websubSchema.sql": "89b7db61d2e146ba8f80d5994a80704af4519c02a94a540a4cfd8acee0cc4e99",
    },
    /*
     * When a premiere or scheduled stream starts, from the watch page (see
     * videoLookupNotes.ts).
     */
    sqlite: [
      { kind: "add-column", table: "videos", column: "scheduled_start_at", definition: "TEXT" },
    ],
    postgres: [
      { kind: "add-column", table: "videos", column: "scheduled_start_at", definition: "TEXT" },
    ],
  },
  {
    version: 214,
    name: "members-first-opened-at",
    schemaHashes: {
      "app/src/schema.sql": "04a51fc4bf3531dc29b8a959fa81e2c31dd4d919e7b713137bc8143d6a6a4a52",
      "app/src/channelPostsSchema.sql": "70a7df33bf373524cf6cd0687e46d7987a7cd90a2619fd9586d12d6f940d45a5",
      "app/src/tubeArchivistSchema.sql": "31e77b7af023276f38d1075b0a5a2197fef150513f010b90bab5909971871056",
      "app/src/dailymotionSchema.sql": "6e43314a30a4f5038dfd3cc2f44df69dc48090be8c68be4315090846259cdc7a",
      "app/src/invidiousSchema.sql": "3f22e8a55aea8a6be6cb5251d60a72702ed1d255b8e22aa61b640e1ce0639946",
      "app/src/websubSchema.sql": "89b7db61d2e146ba8f80d5994a80704af4519c02a94a540a4cfd8acee0cc4e99",
    },
    /*
     * When a members-first video opened to everyone, as the recheck found it
     * (see videoLookupNotes.ts). Its publish date is moved there, and while
     * this is set no later listing moves it back.
     */
    sqlite: [
      { kind: "add-column", table: "videos", column: "public_at", definition: "TEXT" },
    ],
    postgres: [
      { kind: "add-column", table: "videos", column: "public_at", definition: "TEXT" },
    ],
  },
  {
    version: 215,
    name: "channel-live-checks",
    schemaHashes: {
      "app/src/schema.sql": "04a51fc4bf3531dc29b8a959fa81e2c31dd4d919e7b713137bc8143d6a6a4a52",
      "app/src/channelPostsSchema.sql": "70a7df33bf373524cf6cd0687e46d7987a7cd90a2619fd9586d12d6f940d45a5",
      "app/src/tubeArchivistSchema.sql": "31e77b7af023276f38d1075b0a5a2197fef150513f010b90bab5909971871056",
      "app/src/dailymotionSchema.sql": "6e43314a30a4f5038dfd3cc2f44df69dc48090be8c68be4315090846259cdc7a",
      "app/src/invidiousSchema.sql": "3f22e8a55aea8a6be6cb5251d60a72702ed1d255b8e22aa61b640e1ce0639946",
      "app/src/websubSchema.sql": "89b7db61d2e146ba8f80d5994a80704af4519c02a94a540a4cfd8acee0cc4e99",
    },
    /*
     * Whether a profile asks a followed channel every few minutes whether it
     * is live (see liveChecks.ts). Off unless turned on, for existing
     * channels too: their streams still arrive by push and as recordings.
     */
    sqlite: [
      { kind: "add-column", table: "user_channels", column: "live_checks", definition: "INTEGER NOT NULL DEFAULT 0" },
    ],
    postgres: [
      { kind: "add-column", table: "user_channels", column: "live_checks", definition: "INTEGER NOT NULL DEFAULT 0" },
    ],
  },
  {
    version: 216,
    name: "original-titles-to-uploader-title",
    schemaHashes: {
      "app/src/schema.sql": "1d582f2fea46f7a5e1658596678757a938d0bd40b4e405e1453a5679e1fda66e",
      "app/src/channelPostsSchema.sql": "70a7df33bf373524cf6cd0687e46d7987a7cd90a2619fd9586d12d6f940d45a5",
      "app/src/tubeArchivistSchema.sql": "31e77b7af023276f38d1075b0a5a2197fef150513f010b90bab5909971871056",
      "app/src/dailymotionSchema.sql": "6e43314a30a4f5038dfd3cc2f44df69dc48090be8c68be4315090846259cdc7a",
      "app/src/localChannelsSchema.sql": "438e6509240f34971d68c43ff8981b9338ef4e8c10ebd35727104d27a001fa4b",
      "app/src/invidiousSchema.sql": "1517520947654fdd48b5458535a706ed2ad15f786ac00d4aba6d4ef89e6183df",
      "app/src/websubSchema.sql": "89b7db61d2e146ba8f80d5994a80704af4519c02a94a540a4cfd8acee0cc4e99",
      "app/src/clientTokensSchema.sql": "3f22e8a55aea8a6be6cb5251d60a72702ed1d255b8e22aa61b640e1ce0639946",
    },
    /*
     * The uploader's own title was kept in title_original before YT Zero had a
     * column of its own for it. Nothing reads the old column any more.
     */
    sqlite: [
      { kind: "sql", statement: "UPDATE videos SET uploader_title = title_original WHERE uploader_title IS NULL AND title_original IS NOT NULL" },
    ],
    postgres: [
      { kind: "sql", statement: "UPDATE videos SET uploader_title = title_original WHERE uploader_title IS NULL AND title_original IS NOT NULL" },
    ],
  },
];
