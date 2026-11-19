# Backlog: the user's decisions on the 19 Nov list

Relayed by Canvas on 2026-11-19 (bus message 9). Canvas will send each item as its own task.

| Item | Decision |
| --- | --- |
| 1.2 Lockout | As built: staff and admin sign-ins lock, admins can unlock, and the Lift feed and guest pass entry are rate-limited rather than locked. Plus the admin-only note about moving the list endpoint (done). |
| 2.1 Zone picture | Zones are server data; admins draw each zone's geofence (polygon) in Settings → Zones; the staff app shows it on a map tile when a zone is picked. Built (Canvas messages 11 and 12). |
| 2.2 Uphill framing | Done in the code; not deployed yet. |
| 2.4 Staff on the map | Shown only while signed in with the app open. The server keeps the latest position only, no history. All signed-in staff see it. Grey after 10 min, gone after 30. A short note on the screen explains how it works. |
| 2.5 Downhill alerts | In-app sound and banner only, no push service. "Downhill" means a lower GPS altitude than the reporter and within 3 km. Alerts expire after 30 seconds. Recipients tap "Seen". |
| 4.1 Question statuses | Live (random pool), Every exam, Every quiz, Every exam and quiz. Pinned questions count toward the 20, with at most 10 pinned per mode. |
| 4.2/4.3 Media | Images up to 5 MB; MP4/WebM up to 50 MB and 90 s, stored on the VM, the same for all languages. If a video doesn't load within 20 s the guest may answer, recorded as "not watched". YouTube and Vimeo stay embedded. |
| 4.5 Pictograms | One per question, in the style of the guest sketch. |
| 5.3 Survey | About 6 questions plus comments, optional, linked to the attempt rather than the pass. Deeper analysis comes later. |
| 6.2 Demo data | Rows are flagged, with one-button removal. Demo passes start with 999. Dates run Dec 2025 to Apr 2026. |
| 6.4/6.5 | Researched and cited. Confirm the petition doctor's name with the user first. Generic reward pictures, with venue names in text only. The About tab is visible to all signed-in users. The guest picks one of three rewards. The PROPOSAL watermark stays until approved. |
| 7.1 Design review | Last in the queue, no timed run. |
