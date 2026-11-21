# Backlog

Task list from Canvas (bus message 13, 19 Nov). Update Status as items finish.

Removed by the user, 21 Nov: 2.5 (downhill alerts) and 6.4 (About tab).

| # | Task | Notes | Size | Status |
|---|---|---|---|---|
| Bug 21 Nov | Blank zone map tile on 'Observed at' (no zone, no GPS) | Canvas message 39 bug. Fixed: zoom-14 tiles scaled down for the overview | S | Live (21 Nov) |
| 1.1 | Last night's live update: sketch, boots, Back buttons, map zoom, renamed outcomes | | S | Live |
| 1.2 | Lock an account for 2 h after 5 wrong sign-ins | Admins unlock; Lift feed and guest pass entry rate-limited; admin note that the list may move to its own address after testing | S | Live |
| 1.3 | Describe the guest: Back button, pictogram, skis or board | | S | Live |
| 1.4 | Describe the guest: poles, goggle straps, side-on boots, angled skis, a pictogram beside each colour chooser | Messages 21, 24, 25 | S | Live |
| 1.5 | Guest sketch wherever a described guest appears (staff home, admin Events list and detail) | Message 22; one shared web/shared/guest-sketch.js | S | Live |
| 1.6 | Recent events are tappable and open an event screen led by a large guest sketch (to help other staff spot the guest); the Guest, pass and name confirmations show the sketch too | User request, 20 Nov | S | Live |
| 1.7 | Tap the observation: every box the same style; 'Other' box at the bottom where staff must type the observation (saved as 'Other: …') | User request, 20 Nov | S | Live |
| 1.8 | 'Observed at' confirmation for a map pin: a still map tile with the pin, coordinates underneath; a zone shows its geofence the same way (zones without one stay text-only); colour swatches in 2 rows of 6, no sideways scroll; admin sketches 40x80 and 220 px | User request, 20 Nov | S | Live |
| 1.9 | Observations (guest seen, not spoken to): Quick describe, Ski out, Watch for until day end, repeat-pass matching by rarity, Failure to stop tags, cancel, test mode with verbose log, Wet weather mode (replaces 3.2 tips switch; off = instant taps), zone exit routes, guest-sketch v2; event step 1 renamed 'Category' | Canvas messages 31 (data, API, admin tabs), 33 (screens, replaces 31's) and 34 (pattern builder; use guest-sketch.v3.js, not v2), user decisions 21 Nov. Quick describe in New event is NOT part of 1.9 (after test mode shows it is faster). Build after 4.2, before 4.3. Part 1 (Category rename, guest-sketch v3, Wet weather mode, exit routes) live 21 Nov | L | Part 1 live; parts 2-3 to do |
| 1.10 | Quick Sandbag hold starts at 00:00 (Vancouver time; BC is on UTC-7 all year since 1 Nov 2026) the day after the event; the exam can be taken any time | Canvas message 38 (user, 21 Nov). hold_from per row (earlier one kept; migration sets it to listed_at); the Lift Access feed only returns started holds and gains hold_from; manual add defaults to tomorrow with an audited 'Start the hold now'; wording in the staff script, /exam/, result, admin list, Settings, Dashboard and attempts. Built with a separate sandbag_pending table (user, 21 Nov), viewable in Admin > Settings > Pending holds. Deploy on its own, before 1.9 part 2 | M | Live (21 Nov) |
| 1.11 | Map data loaded before any workflow; cached once on the phone | Canvas messages 39 and 40 (user, 21 Nov). 'Getting the map ready' panel with progress, workflow buttons locked until all packs, the DEM and zones are verified; 'Continue without the map (zones only)' after a failed download (user: keep it), recorded map=false; versioned persistent cache that app updates never clear, storage.persist(), quota check, resumable Range downloads, cache-first tiles, start-up check without network, re-download only changed packs, Settings line 'Map data: version, size, Check for map update'; test-mode logging. Top priority (ahead of 1.9 parts 2-3). Test-mode logging waits for test mode (1.9 part 3); the Android wrapper isn't in this codebase, so Cache Storage only | L | Live (22 Nov) |
| 1.12 | Install-as-app helper for staff and admin | Canvas message 41 (user, 21 Nov). Detect installed (standalone), device, OS version and browser (feature-detect first); staff full-screen card before sign-in on the first browser visit (iOS: sign in and download the map inside the installed app), Remind later 3 days / Don't ask again, orange Install chip; admin dashboard banner (snoozed 14 days) and Settings 'Install help' with tabs for other devices; beforeinstallprompt on Android and desktop; per-browser steps for iOS 26 / 16.4-18 / older, Chrome, Edge, Firefox, Samsung, in-app browsers; admin manifest; test-mode logging | M | In progress: staff side written (install card, chip, iOS map gate, detection module with 20 passing UA tests), NOT tested in a browser or deployed; admin side (manifest, banner, Settings page) not started |
| 2.1 | Observed at: zone buttons plus map tile with the zone's picture; tap the tile to pin | Zones are geofences drawn in Settings > Zones (messages 11, 12) | M | Live |
| 2.2 | Map opens on you plus the likely event area uphill | NRCan DEM, offline | M | Live |
| 2.3 | 'Use this pin' under the map; GPS box lower | | S | Live |
| 2.4 | Signed-in staff on the map: ID, position, last fix, accuracy ring | App open only; latest position only; grey 10 min, gone 30; on-screen note | M | To do |
| 2.6 | Suggest the zone from GPS using the geofences (geofences drawn by the user, 21 Nov) | Checks your zone and zones along the 2.2 uphill line; pre-selects with 'Suggested from GPS'; staff still tap Continue; only at accuracy 30 m or better; final logged location gets a zone name too | M | To do |
| 3.1 | How to tap through weatherproofing | | S | Live |
| 3.2 | Weatherproof tapping tips: admin on/off, default off | Message 19; Settings > Staff app; cached offline in the staff app | S | Live |
| 4.1 | Statuses: Live, Every exam, Every quiz, Every exam and quiz | Pinned count toward the 20; max 10 pinned per mode | M | Live |
| 4.2 | Upload picture or video per question | Images 5 MB; video 50 MB, 10 min (user raised it from 90 s on 21 Nov); on the VM. Chunked 8 MB upload (Apache caps bodies at 13 MB); one picture or video per question, replacing a YouTube/Vimeo embed | M | Live (21 Nov) |
| 4.3 | Exam videos can't be skipped; separate /exam/ and /quiz/ pages with homepage intros | Canvas message 35 (user, 21 Nov): / becomes a chooser, /exam/ (Safety Refresher) and /quiz/ (Mountain safety quiz), cross-linked footers, old /#quiz redirects; draft intros in 6 languages; exam uploaded videos have a custom bar with no seeking ahead, and the question is greyed until the video ends; per-question watched_full, ms watched and blocked seeks shown in admin; quiz videos stay free. Load failure (user, via Canvas 36): 'Try again'; after 3 failed tries (a stall counts after 20 s) stay locked and point the guest to Guest Services (no phone number: user, 21 Nov); keep the attempt on the phone for the day; record load_failed and tries, shown in admin as 'Video wouldn't load (3 tries)'; 'Remove from list' gets the preset reason 'Completed with Guest Services'. Guest Services is at Whistler base and Blackcomb base (Canvas 37): in the 'won't play' message and the exam footer; no phone number shown (user, 21 Nov). Tablet (700-1099) and desktop (1100+) layouts for /exam/ and /quiz/ from the 8 'Guest exam and quiz' boards: max width 1280, two columns on desktop, A-D/1-4 and Enter keys (off while locked), options at least 72 px; test at 390, 834, 1024, 1280 and 1440. PENDING the user: YouTube/Vimeo embeds in the exam | XL | To do (after 1.9) |
| 4.4 | Question 51, YouTube Short | | S | Live |
| 4.5 | Pictogram per question without video | One each, guest-sketch style (~49) | L | To do |
| 5.1 | English under translations | | S | Live |
| 5.2 | Machine-translation notice | | S | Live |
| 5.3 | End-of-test survey: guest experience questions with 0-10 sliders, exam and quiz versions | Canvas message 42 (user, 21 Nov) replaces the question list: sliders start unset (null), agreement/quality words, NPS 0-10 row, quiz asks first whether staff gave it, comments box folded in; survey_responses table linked to the attempt only; admin Safety Refresher > 'Guest experience' tab (medians, histograms, NPS, filters, comments, survey.csv). Translations flagged for native review | M | To do |
| 6.1 | Lift Access in Settings; Quick Sandbag List explained | | S | Live |
| 6.2 | 210 demo events reflecting Whistler's guest mix | Message 14; added from Settings > Data and export | M | Live (demo rows added 20 Nov) |
| 6.3 | Statistics for data scientists | Uses 5.3, 6.2 | L | To do |
| 6.5 | Reward options and illustrations | Generic pictures; guest picks one; PROPOSAL watermark | M | To do |
| 6.6 | Settings split into sub-sections (overview cards, #settings/<id> deep links) | Message 20 | S | Live |
| 7.1 | Design review of every page and screen; no sideways scrolling | Last | M | To do |

## The user's decisions (bus message 9)

| Item | Decision |
| --- | --- |
| 1.2 Lockout | As built: staff and admin sign-ins lock, admins can unlock, and the Lift feed and guest pass entry are rate-limited rather than locked. Plus the admin-only note about moving the list endpoint (done). |
| 2.1 Zone picture | Zones are server data; admins draw each zone's geofence (polygon) in Settings → Zones; the staff app shows it on a map tile when a zone is picked. Live since 19 Nov (Canvas messages 11 and 12). |
| 2.2 Uphill framing | Live since 19 Nov. |
| 2.4 Staff on the map | Shown only while signed in with the app open. The server keeps the latest position only, no history. All signed-in staff see it. Grey after 10 min, gone after 30. A short note on the screen explains how it works. |
| 4.1 Question statuses | Live (random pool), Every exam, Every quiz, Every exam and quiz. Pinned questions count toward the 20, with at most 10 pinned per mode. |
| 4.2/4.3 Media | Images up to 5 MB; MP4/WebM up to 50 MB and 10 minutes (was 90 s; user, 21 Nov), stored on the VM, the same for all languages. If a video doesn't load within 20 s the guest may answer, recorded as "not watched". YouTube and Vimeo stay embedded. |
| 4.5 Pictograms | One per question, in the style of the guest sketch. |
| 5.3 Survey | About 6 questions plus comments, optional, linked to the attempt rather than the pass. Deeper analysis comes later. |
| 6.2 Demo data | Rows are flagged, with one-button removal. Demo passes start with 999. Dates run Dec 2025 to Apr 2026. |
| 6.5 | Researched and cited. Generic reward pictures, with venue names in text only. The guest picks one of three rewards. The PROPOSAL watermark stays until approved. |
| 7.1 Design review | Last in the queue, no timed run. |
| 1.9 Cancel | Staff may cancel their own observation (while it has no Failure to stop tag and no event) with no audit line at all; it is removed completely. Only test mode's verbose log records cancels, with the cancelled content. (User, 21 Nov, confirming Canvas message 33.) |
