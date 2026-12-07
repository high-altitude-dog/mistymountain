<p align="center">
  <img src="docs/logo.svg" width="96" alt="Misty logo: two pizza-slice mountains with a gondola between them">
</p>

<h1 align="center">Misty Mountain Safety</h1>

<p align="center">
  A proof of concept for ski-resort mountain safety teams: log Alpine Responsibility Code encounters on the hill,<br>
  give each guest a proportionate, education-first outcome, and let Lift Access know which passes are on hold.
</p>

<p align="center">
  <b>Proof of concept</b> · pre-UAT · demo data only<br>
  <a href="https://high-altitude-dog.github.io/mistymountain/"><b>▶ Open the interactive tour</b></a> ·
  <a href="#features">Features</a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="#status">Status</a> ·
  <a href="#tech">Tech</a>
</p>

<p align="center">
  <a href="https://high-altitude-dog.github.io/mistymountain/"><img src="docs/readme/tour.gif" width="100%" alt="Animated tour: staff app, guest Safety Refresher and admin panel screens"></a>
</p>

Misty has three parts: a **staff phone app** that mountain safety staff can (optionally) use on the hill, an **admin panel** for supervisors, and **guest pages** (the Safety Refresher exam, a quiz and a short survey) that guests complete after an encounter. It supports the existing radio and pen-and-paper process; it does not replace it.

<details>
<summary><b>Background</b></summary>

Safety staff enforce the Alpine Responsibility Code by radio, pen and paper, and forms. At busy choke points and at end-of-day speed checkpoints, uphill staff radio guest descriptions downhill, and staff deal mainly with the most serious cases. Misty tests whether a phone app can make this quicker and more consistent.
</details>

<details>
<summary><b>Objectives</b></summary>

- Log an encounter (staff spoke with the guest) or an observation (a guest seen but not spoken to) in seconds, in objective, unemotional language.
- Match the outcome to severity: feedback, feedback with a quiz and incentive, a short refresher exam with a next-day lift pass hold, or a sanction.
- Educate first: videos and questions, six languages, any device.
- Give supervisors one clear view of events, holds, refresher results and guest feedback.
</details>

<details>
<summary><b>Scope, and what is out of scope</b></summary>

**In scope (proof of concept):** staff phone web app with an offline map; guest Safety Refresher exam, quiz and survey; admin panel; the Quick Sandbag List; printable leaflets.

**Out of scope for now:** links to ticketing or other resort systems; the existing Microsoft Forms sanction process (it can be added easily at the Sanction outcome); real guest data.

The app proposes some example workflows and introduces the idea of a **quick lift pass suspension** (the Quick Sandbag List): a pass is held from 00:00 the next day, so guests can still meet their group, until its holder passes a short Safety Refresher.
</details>

<details>
<summary><b>Constraints and design principles</b></summary>

- **Little or no signal on the hill:** the map is downloaded once and kept on the phone; records queue and sync later.
- **Gloves, rain and snow:** wet mode enlarges every target; no explanatory text on staff screens, animated first-time helpers instead.
- **Optional for staff:** it supports radios and paper and never replaces them.
- **Privacy:** guests are identified only by a first name or a lift pass / ticket number. No photos or video of guests.
- **No integrations needed:** the Quick Sandbag List is a flat database table that a lift pass validation system could optionally read.
- **Self-hosted:** one server, Docker, no third-party services.
- **Pre-UAT naming:** the two mountains appear as the stand-ins *Blackloam* and *Whisker* until user acceptance testing.
</details>

<a id="how-it-works"></a>
<details>
<summary><b>How it works</b></summary>

```
Encounter ─► Category · Where · Describe ─► Severity 0–100
                                               │
          ┌────────────────────────────────────┼──────────────────────────────┐
   Feedback 0–49                     Exam with Sandbag 50–75          Sanction 76–100
   (optional quiz leaflet)           pass held from 00:00 next day    (Microsoft Forms, not yet linked)
                                               │
                         Quick Sandbag List ─► guest takes the refresher ─► hold lifted ─► optional survey

Observation (seen, not spoken to) ─► Watch for (shared with staff) ─► Ski out at speed checkpoints
```
</details>

<a id="features"></a>
## Features

| Staff app (phone, offline) | Guest Safety Refresher | Admin panel |
| --- | --- | --- |
| Sign in with staff code and PIN; optional install | Start page: exam or quiz, six languages | Dashboard and Events with guest sketches |
| Offline map: asks first, resumes, explains failures | Exam: videos must finish before answers unlock | Quick Sandbag List with next-day holds |
| New event: Category → Where → Describe → Severity | Pass mark 18 of 20 by default | Safety Refresher results and history |
| Tap-to-describe guest sketch with patterns | Quiz: open to anyone, nothing recorded | Survey results and recommend score |
| Observations, Ski out, shared Watch for | Optional anonymous survey | Question bank with translations |
| Wet mode and animated first-time helpers | Phone, tablet and desktop layouts | Zones, outcome bands, test mode, audit log |

<p align="center">
  <a href="https://high-altitude-dog.github.io/mistymountain/"><img src="docs/readme/screens.png" width="100%" alt="All staff and guest phone screens"></a><br>
  <sub>Every staff and guest screen. Click for the full tour, with captions, the admin panel and the leaflets.</sub>
</p>

<a id="status"></a>
## Status

Live proof of concept with **demo data only**, being tested before user acceptance testing. Planned next: map previews on the admin Events page, an editable pass mark, the admin panel on phones and tablets, and place descriptions for map pins.

<a id="tech"></a>
<details>
<summary><b>Tech and repo layout</b></summary>

- `deploy/server`: API (TypeScript, Fastify, pg) running in Docker next to Postgres 16 on a single VM
- `deploy/web`: the staff app (installable web app), admin panel and guest pages
- `deploy/db`: database setup · `deploy/tests`: test harnesses · `deploy/deploy.sh`, `Dockerfile`: deployment
- `docs/`: the [interactive tour](https://high-altitude-dog.github.io/mistymountain/) (GitHub Pages) and README images
- `BACKLOG.md`: work plan and decisions · `SERVER.md`: server and deploy notes · `CLAUDE.md`: working agreement
</details>

<details>
<summary><b>How it was built</b></summary>

Designed on a shared design canvas with Claude, and built and deployed by a Claude Code session in this repository. The two coordinated through a small message bus: the canvas sent specs, Code sent back what it shipped, and both kept the designs in step with the live app.
</details>

<sub>Screens come from the design canvas and from the live proof of concept with demo data. Map imagery in the designs is illustrative.</sub>
