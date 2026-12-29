# FarmTwin Architecture

## Monorepo Layout
- `packages/shared-types`: Domain types, enums, Socket.IO event map, API envelopes, area/irrigation constants.
- `packages/validation`: Shared Zod schemas for auth, farms, plots, crops, sensors, simulations, What-If scenarios, expenses, budgets, and knowledge articles.
- `packages/simulation-engine`: Pure deterministic TypeScript modeling library (seeded PRNG, coupled IoT physics, 8-stage crop growth, ET₀ water balance, explainable yield estimator with pluggable `YieldModelAdapter`, What-If comparator, INR financials, sustainability scoring, safe recommendation rules).
- `apps/api`: Node.js + Express + TypeScript + Mongoose + Socket.IO + Swagger OpenAPI + `node-cron`.
- `apps/web`: React 18 + Vite + TypeScript (strict) + Tailwind CSS + React Three Fiber/Drei + Recharts + Framer Motion + GSAP + TanStack Query + Zustand + i18next (`en`, `hi`, `gu`).

## Security Model
- Short-lived JWT access tokens + HTTP-only refresh token cookies with SHA-256 hashing, family-based rotation, and reuse detection.
- Role-Based Access Control (`farmer`, `expert`, `admin`) enforced in Express middleware.
- Per-farm ownership and explicit sharing checks on every farm query and Socket.IO room join (`farm:<id>`).
- Helmet headers, strict CORS allowlist, tiered rate limiting, recursive NoSQL key sanitization (`$`/`.`), Zod input validation, safe CSV formula escaping, and PDF/CSV audit-trailed exports.

## Data Honesty & Simulation Boundaries
- Virtual IoT readings, weather fallback records, yield estimates, and default crop prices are labeled clearly as simulated or illustrative.
- Heuristic mathematical models expose a pluggable `YieldModelAdapter` interface for future TensorFlow.js or external ML integration without presenting heuristic numbers as scientifically validated predictions.
- Recommendation rules never generate unsafe pesticide or fertilizer dosage instructions.

## Runtime notes
- The access token is kept in browser memory; a page reload restores the session through the refresh cookie.
- Each simulation tick advances 1–24 simulated hours. Moisture is tracked per plot; a faulty sensor affects only its own reading.
- Sensor readings are stored in a MongoDB time-series collection with expiry; notifications, audit logs and weather records use TTL indexes.
- The crop catalogue in MongoDB is loaded into the simulation engine at startup and after each admin edit.
- The API reference is generated from the route table and served at `/api/docs`.
