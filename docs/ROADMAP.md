# Feature expansion status (sections 34–75)

**Done** means API, database, UI and passing tests. **Partial** means the listed parts are missing.
Simulation models are simplified educational rules and have not been validated against field data.

| Sections | Area | Status |
| --- | --- | --- |
| 34 | Copilot | Done. Built-in answers are English only; other languages need an LLM provider. |
| 35 | Voice assistant | Done. Speech recognition depends on the browser and was not tested with a microphone. |
| 60 | Disease check | Partial: no bundled model. Predictions need an external inference service; otherwise only demo mode and expert review. |
| 37, 57, 61, 66, 69, 70 | Time machine, benchmarking, risk, versions, evaluation, passport | Done. History accumulates from installation onward. |
| 38–43, 45–52, 58, 62, 63, 67 | Operations and simulations | Done, with the limits below. |
| 65, 68 | Agents, approvals, workflow builder | Done. Agents are rule based. |
| 36 | Maps | Done with Leaflet and OpenStreetMap. Satellite tiles need a configured provider. No vegetation indices. |
| 44 | Market intelligence | Done with manual entry. The data.gov.in import is untested against the real service. |
| 53 | Schemes | Partial: eligibility, documents and deadlines are empty until an administrator adds them from official sources. Three portals could not be opened and are marked unverified. |
| 54 | Community | Done. Simulation outcomes are shared as text; they cannot be attached. |
| 55 | Marketplace | Done in demo mode. Razorpay test mode is untested against Razorpay. Restricted goods are blocked by keyword only; there is no listing moderation screen. |
| 56 | Sharing | Done. Invitations cover a whole farm; per-plot sharing is through read-only links. |
| 59 | Offline / PWA | Partial: queued changes are sent while the app is open (no Background Sync API). Installation prompt not tested on a device. |
| 64 | Gamification | Partial: achievements, XP, quiz and leaderboard. No time-limited or seasonal challenges. |
| 71 | Technologies | Partial: not implemented are BullMQ/Redis, TensorFlow.js, Web Workers, MongoDB time-series collections, object storage and OpenTelemetry. |
| 74 | Performance | Partial: no Redis cache; simulations and live state run in one API process. |
| 75 | Acceptance | Flows are covered by API or browser tests; not all 18 are driven through the browser. |

## Known limits of the simulation sections
- Tournament runs as an in-process background job.
- Drone missions have a scheduled date but do not start automatically.
- Greenhouse and hydroponics views are 2D.
- Intercropping, pest, disaster and optimisation models use assumed coefficients.
- Most labels on the newer screens are not translated to Hindi or Gujarati.
