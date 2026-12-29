# FarmTwin — Intelligent Digital Farm Simulator

**Grow Smarter Before You Grow.**
A MERN + TypeScript digital twin for farms: build a farm, stream simulated IoT telemetry, follow crop growth, plan irrigation, compare What-If scenarios, track expenses in INR and export PDF/CSV reports.

> **Simulation disclaimer:** sensor readings, simulated weather, default crop prices, crop parameters and yield estimates are illustrative models. They have not been scientifically validated and are not live market quotes or agronomic advice.

## Stack
- **Web (`apps/web`)**: React 18, Vite, TypeScript (strict), Tailwind, React Three Fiber, Recharts, Framer Motion, GSAP, TanStack Query, Zustand, i18next (`en`, `hi`, `gu`), Socket.IO client.
- **API (`apps/api`)**: Node, Express 4, Mongoose, Socket.IO, JWT with rotating HTTP-only refresh cookies, bcrypt, Zod, node-cron, PDFKit, OpenAPI at `/api/docs`.
- **Packages**: `shared-types`, `validation`, `simulation-engine`.

## Also included
Disaster, pest, rotation, greenhouse, solar, carbon and insurance simulators; harvest, equipment, inventory and workforce records; farm history, versions, risk and passports; approvals, agents and a workflow builder; an assistant, voice commands and disease check; maps, market prices, scheme links, community, a sandbox marketplace, sharing, learning missions and offline work. [docs/ROADMAP.md](docs/ROADMAP.md) lists what is complete and what is not.

Optional services (language model, disease inference, data.gov.in, Razorpay test mode, satellite tiles) are configured through the variables in `.env.example`. None is required.

## Requirements
Node 20+ and npm. MongoDB 6+ (local or Atlas), or none at all for the in-memory demo.

## Quick start (no database needed)
```bash
npm install
npm run build:packages
```
Start the API, then the web app in a second terminal:
```bash
# PowerShell
$env:USE_MEMORY_DB="true"; npm run dev:api
# bash
USE_MEMORY_DB=true npm run dev:api
```
```bash
npm run dev:web
```
Open http://localhost:5173. In-memory data is lost when the API stops. The first run downloads a MongoDB binary of several hundred MB.

With a real database, copy `.env.example` to `.env`, set `MONGODB_URI`, and run `npm run dev:api`.

## Demo accounts
Seeded into an empty database outside production (`SEED_DEMO`). All data is fictional.

| Role | Email | Password |
| --- | --- | --- |
| Farmer | `farmer@farmtwin.demo` | `FarmTwin@2026` |
| Expert | `expert@farmtwin.demo` | `FarmTwin@2026` |
| Admin | `admin@farmtwin.demo` | `FarmTwin@2026` |

Never enable `SEED_DEMO` on a public deployment. To create the first real administrator, register normally and set `role: "admin"` on that user in MongoDB.

## Tests
```bash
npm run typecheck
npm test                          # simulation engine, API (Supertest + in-memory MongoDB), web
npx playwright install chromium   # once
npm run e2e -w @farmtwin/web      # starts the servers itself; ports 5000, 5173 and 4173
npm run build
```
If something is already listening on port 5000 or 5173, the E2E run reuses it. Port 4173 must be free.

## Docker
Create `.env` with `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET` (32+ random characters each; `SEED_DEMO=true` for demo data), then:
```bash
docker compose up --build
```
Web: http://localhost:8080 · API: http://localhost:5000/api/v1

## Deployment
1. **Database:** create a MongoDB Atlas cluster and copy its connection string.
2. **API (Render):** use `render.yaml` as a blueprint and fill `MONGODB_URI`, `CLIENT_URL` and `CORS_ORIGINS` (your web origin). On Railway, use the same build and start commands and variables. Receipt uploads are stored on local disk, so attach a persistent disk and point `UPLOAD_DIR` at it, or they are lost on redeploy.
3. **Web (Vercel):** set the project root to `apps/web`; set `VITE_API_URL=https://<api>/api/v1` and `VITE_SOCKET_URL=https://<api>`.

A web app and API on different domains need `COOKIE_SECURE=true` and `COOKIE_SAME_SITE=none`. Browsers that block third-party cookies will still drop the session; serving both under one parent domain avoids that.

Run a single API instance: live simulations, alert state and Socket.IO rooms are held in process.

## Known limitations
- Redis/BullMQ is not implemented; scheduling uses node-cron in the API process.
- Database access is in route handlers and services; there is no separate repository layer.
- Translations cover navigation, headings, key metrics and common actions. Many descriptions, form labels and server messages remain in English.
- Docker files, deployment configs, a real Atlas cluster and real SMTP delivery have not been verified.

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).
