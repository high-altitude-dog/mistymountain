# Live server

Misty runs at https://35.203.11.80 (Safety Refresher at `/`, staff app at `/staff/`, admin at `/admin/`).

| | |
| --- | --- |
| VM | `michaelburnett-wp-vm`, zone `northamerica-northeast1-a`, project `healthy-hearth-508900-u2` |
| OS | Debian 11 (end of life) |
| Shared with | The live WordPress site michaelburnett.ca. Change nothing outside `~/misty`. |
| App folder | `/home/alexmountain/misty/deploy` (Linux user `alexmountain`) |
| Containers | `misty-db` (postgres:16-alpine, volume `misty-db`) and `misty-app` (on 127.0.0.1:8080, volume `misty-audio`), on Docker network `misty`, both `restart unless-stopped` |

## Deploying

1. Make a bundle from this repo with `deploy/` at its root. Leave out `web/staff/tiles`, which already lives on the VM. Note `deploy/build-web.sh` copies from Canvas's old workspace paths, so don't use it.
2. `gcloud compute scp <bundle> alexmountain@michaelburnett-wp-vm:~/misty-update.tar.gz --zone northamerica-northeast1-a --project healthy-hearth-508900-u2`
3. On the VM: `cd ~/misty && tar -xzf ~/misty-update.tar.gz && cd deploy && sudo ./deploy.sh`. It prints `MISTY-UP`, keeps `.env` and the volumes, and rebuilds and restarts only `misty-app`.
4. Run the checks: `/api/health` returns `ok:true`; `curl -s -o /dev/null -w '%{http_code}' https://michaelburnett.ca/` returns 200; plus the checks specific to that release.

Never touch Apache, the certificate, `.env`, the Docker volumes or the WordPress files. Never run `docker system prune`. If something fails, stop and report.

## Time zone

Holds start at 00:00 America/Vancouver, computed in Postgres. BC has been on UTC-7 all year since 1 Nov 2026 (tzdata 2026f); the live `misty-db` image has tzdata-2026f-r0 (checked 21 Nov). If the database image is ever rebuilt, check `select '2026-12-01 00:00 America/Vancouver'::timestamptz` still gives 07:00 UTC.

## Hand-made state that isn't in this repo

As reported by Canvas on 2026-11-19:

1. **Docker** came from Debian's archive through a temporary apt list, `/tmp/misty-sources.list`, installed with `--no-install-recommends`. The VM's own apt sources are partly broken (bullseye-backports is retired, and the keys for repo.mysql.com and packages.sury.org have expired). Leave them alone.
2. **Apache**: there's a backup at `~/apache2-backup-20261118.tgz`. `deploy/apache-misty-ip.conf` was copied to `/etc/apache2/sites-available/000-misty-ip.conf`, then `a2enmod proxy proxy_http headers rewrite` and `a2ensite 000-misty-ip` were run. `/var/www/misty-acme` is the ACME webroot. The file name sorts first so clients that don't send SNI get this certificate.
3. **Certificate**: an IP certificate from certbot (`--ip-address 35.203.11.80 --required-profile shortlived --cert-name misty-ip`, webroot, deploy hook `systemctl reload apache2`). `/etc/letsencrypt/renewal/misty-ip.conf` starts with `renew_before_expiry = 2 days`, because the certificate only lasts 6 days.
4. **Secrets**: `.env` is root-owned with mode 600 and holds MISTY_PORT, DB_PASSWORD, SECRET, ADMIN_CODE, ADMIN_PIN, ADMIN_NAME, LIFT_USER and LIFT_PASSWORD. The LIFT_* values only seeded the settings table; the live Lift Access credentials are in the database.
5. **Map tiles**: `web/staff/tiles` (about 100 MB: 6 packs plus `index.json`) is only on the VM. If the deploy folder is ever replaced wholesale, keep it, or copy it off the VM first.
6. **Database**: 10 staff accounts (ADMN plus 9 mock users), questions 1 to 50 (51 seeds on restart), and the Lift Access credentials. No real events yet.

## Deploy log

| Date | Commit | Rollback |
| --- | --- | --- |
| 2026-11-19 20:07 UTC | 4e9bdc8 (Canvas 19 Nov code + 2.2 uphill map + admin list note) | Image `misty-app:prev-20261119-2006`, code `~/misty/backup-code-20261119-2006.tgz` |
| 2026-11-19 20:30 UTC | 552d89f (2.1 zones with admin-drawn geofences) | Image `misty-app:prev-20261119-2030`, code `~/misty/backup-code-20261119-2030.tgz` |
| 2026-11-19 20:34 UTC | 5ca2882 (6.2 demo data endpoints + admin buttons; demo not yet added) | Image `misty-app:prev-20261119-2034` |
| 2026-11-20 05:42 UTC | 5c0a705 (4.1 pinned question statuses) | Image `misty-app:prev-20261120-0541`, code `~/misty/backup-code-20261120-0541.tgz` (excludes .env) |
| 2026-11-20 05:48 UTC | 4ba6b10 (demo-cli; then `demo-cli.js add` run once: 210 demo events live, at the user's request) | Image `misty-app:prev-20261120-0547`; remove demo rows from Settings > Data and export |
| 2026-11-20 05:55 UTC | 9e93bbb (3.2 tapping-tips switch, default off; Settings sub-sections) | Image `misty-app:prev-20261120-0555`, code `~/misty/backup-code-20261120-0555.tgz` |
| 2026-11-20 06:01 UTC | ec82cbc (1.4 + 1.5 guest sketch, shared /shared/guest-sketch.js, staff SW v3) | Image `misty-app:prev-20261120-0601`, code `~/misty/backup-code-20261120-0601.tgz` |
| 2026-11-20 06:09 UTC | 56684fc (1.6 tappable recent events + event screen) | Image `misty-app:prev-20261120-0608` |
| 2026-11-20 06:10 UTC | e081791 (guest confirmations show the sketch) | Image `misty-app:prev-20261120-0610` |
| 2026-11-20 06:15 UTC | b551031 (1.7 uniform observation boxes + typed Other) | Image `misty-app:prev-20261120-0615` |
| 2026-11-20 06:18 UTC | 31beef1 (1.8 pin map tile on Observed-at confirmation) | Image `misty-app:prev-20261120-0617` |
| 2026-11-20 06:22 UTC | 66d1f6b (zone map tile on confirmation, 2x6 swatches, larger admin sketches) | Image `misty-app:prev-20261120-0621` |
| 2026-11-21 22:25 UTC | 2a8a4ef (4.2 picture or video per question; files in misty-audio volume under media/) | Image `misty-app:prev-20261121-2224`, code `~/misty/backup-code-20261121-2224.tgz` |
| 2026-11-21 22:56 UTC | 47e2b33 (1.9 part 1: Category, guest sketch v3, Wet weather mode, exit routes; 10-minute videos; staff SW v4) | Image `misty-app:prev-20261121-2255`, code `~/misty/backup-code-20261121-2255.tgz` |
| 2026-11-21 23:31 UTC | 96b8f04 (1.10 next-day Quick Sandbag hold, sandbag_pending table) | Image `misty-app:prev-20261121-2330`, code `~/misty/backup-code-20261121-2330.tgz`, sandbag+attempts dump `~/misty/backup-sandbag-20261121-2330.sql.gz` |
| 2026-11-21 23:35 UTC | 599785a (fix blank zone map tile with no zone and no GPS) | Image `misty-app:prev-20261121-2334` |
| 2026-11-21 23:47 UTC | 194108c (1.11 map data on the phone; staff SW v5) | Image `misty-app:prev-20261121-2346`, code `~/misty/backup-code-20261121-2346.tgz` |
| 2026-11-21 23:50 UTC | 2945501 (map version from file hashes only) | Same as above |
| 2026-11-22 03:10 UTC | cda0409 (1.12 install helper staff + admin; staff loads leaflet.js, SW v7) | Image `misty-app:prev-20261122-0309`, code `~/misty/backup-code-20261122-0309.tgz` |
| 2026-11-22 03:54 UTC | 3828dee (1.9 part 2 observations: staff screens, admin tab, API; staff SW v8) | Image `misty-app:prev-20261122-0353`, code `~/misty/backup-code-20261122-0353.tgz` |
| 2026-11-22 04:10 UTC | f784b18 (1.9 part 3: test mode, tap log, repeat sightings; staff SW v9) | Image `misty-app:prev-20261122-0409` |

Access from this machine: `~/google-cloud-sdk/bin/gcloud compute ssh alexmountain@michaelburnett-wp-vm --zone northamerica-northeast1-a` (key `~/.ssh/google_compute_engine`, in project metadata). `sudo` works without a password; plain `docker` needs `sudo`.
| 2026-11-22 20:12 UTC | e50f446 (1.13: staff bar, Wet mode + helper, severity readout, 3 outcome bands with quiz_incentive, pin map z15; staff SW v10; 68 'inc' events migrated to fb + quiz_incentive) | Image `misty-app:prev-20261122-2011`, database dump `~/misty/db-before-1.13-20261122-2011.sql.gz` |
| 2026-11-22 21:13 UTC | 6d579f7 (hotfix: Feedback outcome one tile; map attribution 'Prototype only - Permission from Alex Hordal…'; staff SW v11) | Image `misty-app:prev-20261122-2112` |
| 2026-11-23 17:00 UTC | 66e7c52 on branch deploy-1.16b (1.16 B alone: pre-UAT names Blackloam / Whisker, MISTY_NAMES=preuat; the rest is the live 6d579f7 code, staff SW v11) | Image `misty-app:prev-20261123-1700` |
| 2026-11-23 17:41 UTC | 998f320 on branch deploy-1.16b, the live line (4.3 guest /exam/ and /quiz/, exam video rules, video_failures table; resort links hidden under preuat, Canvas 56; staff still SW v11) | Image `misty-app:prev-20261123-1741`, database dump `~/misty/db-before-4.3-20261123-1741.sql.gz` |
| 2026-11-23 18:04 UTC | bce27cf on master, now the live line (1.15 map download: always ask, auto-resume, specific errors, /api/map/report + map_reports table; 1.16 A staff Settings; 1.17 helpers; staff SW v12) | Image `misty-app:prev-20261123-1803`, database dump `~/misty/db-before-1.15-20261123-1803.sql.gz` |
| 2026-11-23 18:23 UTC | e451f55 (map download: partials saved as 2 MB segments; a failed partial save no longer stops the download; app 1.17.1, staff SW v13). Cause from map_reports: Chrome on the user's Android failed Cache.put with UnknownError while rewriting the growing partial, at 12-17 MB of pack 3; storage 67 MB of a 10 GB quota, persisted | Image `misty-app:prev-20261123-1823` |
| 2026-11-24 00:16 UTC | 3cd68e7 (5.3 guest survey: survey_responses + survey_shown tables, /api/refresher/survey(+/shown) with a signed attempt token, admin Safety Refresher > Survey tab, survey.csv; demo-cli add then topped up 40 demo responses / 60 shown) | Image `misty-app:prev-20261124-0016`, database dump `~/misty/db-before-5.3-20261124-0016.sql.gz` |
| 2026-11-24 01:57 UTC | 14e2230 (1.21 map loading: single tiles at /tiles/<ver>/z/x/y.jpg cut from the packs, /api/map/tiles, shared MapLoading bar; app 1.21.0, staff SW v14). Checked: tile bytes match the pack slice, immutable cache header, 404 for a missing tile. Note: the Fortinet firewall on the user's office network returns 403 for /shared/*.js and re-signs TLS; the VM itself serves 200 | Image `misty-app:prev-20261124-0157` |

## Pre-UAT names

`MISTY_NAMES` is `preuat` (default when unset) or `real`, read once at server start. In `preuat` the server shows Blackloam and Whisker instead of Blackcomb and Whistler: every text response (HTML, JS, CSS, JSON, CSV, webmanifest, static files, /api, exports) is rewritten on the way out, standalone words only (not inside URLs, hostnames or path segments), case-preserving. JSON bodies and query strings are mapped back on the way in, so the database keeps the real names. Images, video, audio, map packs and fonts are never rewritten. `GET /api/health` returns `names`. Code: `deploy/server/src/names.ts`; tests: `node deploy/tests/names.test.mjs`.

Switch at UAT: add `MISTY_NAMES=real` to `~/misty/deploy/.env` and rerun `sudo ./deploy.sh` (deploy.sh sources `.env` and passes `-e MISTY_NAMES="${MISTY_NAMES:-preuat}"` to the container). Check `curl -s 127.0.0.1:8080/api/health` shows `"names":"real"`.

## Test accounts

PINs for all 10 accounts were set on 2026-11-23 and are listed in `briefing/credentials.md` on the user's machine (git-ignored). ADMN's PIN was chosen by the user. ADMIN_PIN in `~/misty/deploy/.env` is now stale: the server reads it only to create ADMN if that account is missing. The database stores only salted scrypt hashes (`hashPin` in server.ts). Before go-live, reset all PINs and delete the file (BACKLOG release checklist).

## Map download reports

Phones POST failures to `/api/map/report` (first drop and each final failure, at most 5 per download). Read them with `sudo docker exec misty-db psql -U misty -d misty -c "SELECT at, staff_code, data FROM map_reports ORDER BY at DESC LIMIT 20"`, or from admin export `map_reports.csv`. `data` has the stage, the part, bytes, the error name and message, the network, online/visible, and the phone's storage usage and quota (MB).
