# Misty Mountain admin panel / Safety Refresher

Misty is a Safety Refresher for guests, a staff app and an admin panel. The server is a Fastify and Postgres API (`deploy/server`) that runs in Docker on a single VM, next to a Postgres 16 container. Designs are drawn on a shared design canvas, and this repo holds the real app.

## Screenshots

| Guest Safety Refresher | Staff app | Admin |
| --- | --- | --- |
| ![Safety Refresher](docs/screenshots/refresher.png) | ![Staff app](docs/screenshots/staff.png) | ![Admin](docs/screenshots/admin.png) |

## Live URLs

Base: https://35.203.11.80 (an IP address, so the certificate may not match the host in some browsers.)

- `/` Safety Refresher (guests)
- `/staff/` staff app
- `/admin/` admin panel

## Repo layout

- `deploy/server` API (TypeScript, Fastify, pg)
- `deploy/web` front ends served by the app
- `deploy/db` database setup
- `deploy/tests` test harnesses
- `deploy/deploy.sh`, `Dockerfile` deployment
- `SERVER.md` live server and deploy notes
- `BACKLOG.md` work plan and decisions
- `CLAUDE.md` working agreement with the design canvas
- `docs/screenshots` README images

## Design canvas

https://claude.ai/artifact/MHwxs4DTda9KSnzvmeB4Mf
