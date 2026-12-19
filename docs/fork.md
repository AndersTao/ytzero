# This fork and upstream

This repository follows [Pelski/ytzero](https://github.com/Pelski/ytzero) and adds its own features on top. Upstream's history is part of ours, so a new version is an ordinary merge.

## Taking in a new upstream version

```bash
git fetch upstream
git switch -c sync/upstream-<version> origin/integration
git merge upstream/main
bun scripts/fork-parity.ts origin/integration
```

`fork-parity.ts` compares routes, tables, migrations, settings, page addresses, Danish texts and the calls the apps make, and fails when the merge took one away. Something replaced on purpose goes in `scripts/fork-parity.json` with the reason.

Then run the typechecks, the tests, the UI build, `bun scripts/check-database-migrations.ts` and `bun scripts/check-large-files.ts`, and start the server once on a copy of a real database before merging to `integration`, which deploys.

## Where the fork's own code goes

Keep upstream's files as close to theirs as possible; one line that calls into a file of ours merges by itself.

| What | Where |
| --- | --- |
| Migrations | `app/src/forkDatabaseMigrations.ts`, numbered from 201 |
| Media relay and disk cache behind the apps | `app/src/mediaRelay/` |
| Jellyfin API, older client tokens | `app/src/compat/jellyfin/`, `app/src/compat/earlierClientTokens.ts` |
| Texts in every language but Danish | `ui/src/i18n/locales/fork.ts` |
| Danish, upstream's texts included | `ui/src/i18n/locales/da.ts`, `"da"` in `app/src/serverMessages.ts` |
| Danish in the Android TV app | `apps/tv/src/da.ts`, `apps/tv/locales/da.json` |
| Limits for files the fork adds lines to | `scripts/forkLargeFiles.ts` |
| Apps | `apps/appletv` (Apple TV, iPhone, iPad, Safari), `apps/webos` (LG), `ui/public/tv.html` |

Number new migrations after the highest in `forkDatabaseMigrations.ts` and never change one that has run: installed databases check both number and name.

## Sharing a feature with upstream

Branch from `upstream/main`, not from `integration`, and move only that feature over, with its migration renumbered to follow upstream's own.
