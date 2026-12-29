/**
 * OpenAPI description generated from one route table so it stays compact and complete.
 * Format: "METHOD path | summary". Paths are relative to /api/v1.
 */
const ROUTES: Record<string, string[]> = {
  Auth: [
    'post /auth/register | Create an account', 'post /auth/login | Sign in', 'post /auth/refresh | Rotate the refresh cookie',
    'post /auth/logout | Revoke the session', 'post /auth/verify-email | Verify an email token',
    'post /auth/resend-verification | Send a new verification email', 'post /auth/forgot-password | Request a reset link',
    'post /auth/reset-password | Set a new password', 'get /auth/me | Current user', 'get /auth/sessions | Active sessions',
    'delete /auth/sessions/{familyId} | Revoke a session',
  ],
  Users: ['patch /users/profile | Update profile', 'patch /users/preferences | Language, notifications, dashboard layout', 'delete /users/account | Delete account (password required)'],
  Farms: [
    'get /farms | List farms (page, limit, search, sortBy, sortOrder)', 'post /farms | Create a farm', 'get /farms/dashboard/summary | Dashboard data (farmId)',
    'get /farms/{farmId} | Farm with plots and sensors', 'patch /farms/{farmId} | Update farm, assets, boundary, prices', 'delete /farms/{farmId} | Delete farm and its data',
    'get /farms/{farmId}/plots | List plots', 'post /farms/{farmId}/plots | Add a plot', 'patch /farms/{farmId}/plots/{plotId} | Update a plot',
    'delete /farms/{farmId}/plots/{plotId} | Delete a plot', 'get /farms/{farmId}/shares | List shares', 'post /farms/{farmId}/shares | Share by email',
    'delete /farms/{farmId}/shares/{userId} | Revoke a share', 'post /farms/{farmId}/refill-tank | Refill the water tank',
  ],
  Crops: ['get /crops | List crop profiles', 'post /crops | Create (admin)', 'get /crops/{id} | Read', 'patch /crops/{id} | Update (admin)', 'delete /crops/{id} | Delete (admin)', 'get /crop-cycles | Crop cycles (farmId)', 'post /crop-cycles/{cycleId}/advance | Advance growth'],
  Sensors: ['get /sensors | List (farmId)', 'post /sensors | Add a virtual sensor', 'patch /sensors/{id} | Update or inject a fault', 'delete /sensors/{id} | Remove', 'get /sensor-readings | History (farmId, limit, from)'],
  Simulations: ['get /simulations/{farmId}/status | Status', 'post /simulations/start | Start', 'post /simulations/pause | Pause', 'post /simulations/tick | Single step', 'post /scenarios/preview | What-if preview', 'get /scenarios | Saved scenarios', 'post /scenarios | Save', 'patch /scenarios/{id} | Rename or edit', 'post /scenarios/{id}/duplicate | Duplicate', 'delete /scenarios/{id} | Delete'],
  Irrigation: ['get /irrigation/advice | Recommendations (farmId)', 'patch /irrigation/auto | Toggle automatic irrigation', 'get /irrigation/schedules | Schedules', 'post /irrigation/schedules | Create schedule', 'delete /irrigation/schedules/{id} | Cancel', 'get /irrigation/logs | Water usage history', 'post /irrigation/trigger | Irrigate now'],
  Finance: ['get /expenses | List and totals (farmId, category, from, to, search, page)', 'post /expenses | Add (multipart, optional receipt)', 'patch /expenses/{id} | Edit', 'delete /expenses/{id} | Delete', 'get /expenses/{id}/receipt | Download receipt', 'get /expenses/summary/{farmId} | ROI and break-even', 'get /budgets | List', 'post /budgets | Create', 'delete /budgets/{id} | Delete', 'get /yield-estimates | Estimates and sustainability (farmId)', 'post /yield-estimates/save | Store an estimate', 'post /yield-estimates/compare-crops | Crop profitability'],
  Intelligence: ['get /weather/{farmId} | Weather (mode=real|simulated)', 'get /recommendations | List', 'post /recommendations | Publish expert advice', 'patch /recommendations/{id}/status | Read, resolve, dismiss', 'get /notifications | List', 'patch /notifications/{id}/read | Mark read', 'post /notifications/read-all | Mark all read'],
  Reports: ['get /reports | History', 'get /reports/export/{farmId} | Export (type, format=pdf|csv)'],
  Knowledge: ['get /knowledge | Search articles', 'post /knowledge | Publish', 'patch /knowledge/{id} | Edit', 'delete /knowledge/{id} | Delete', 'post /knowledge/{id}/bookmark | Toggle bookmark'],
  Admin: ['get /admin/analytics | Platform analytics', 'get /admin/users | Users', 'patch /admin/users/{id} | Role and activation', 'get /admin/audit-logs | Audit log', 'get /admin/system-logs | Recent server logs', 'get /admin/settings | Simulation rules', 'patch /admin/settings | Update simulation rules'],
};

/** Farm-owned modules share one CRUD shape. */
const MODULES: Record<string, string> = {
  suppliers: 'Suppliers', inventory: 'Inventory', equipment: 'Equipment', 'equipment-logs': 'Equipment', workers: 'Workforce', attendance: 'Workforce', tasks: 'Workforce',
  reservoirs: 'Reservoirs', harvests: 'Harvest', disasters: 'Disasters', rotations: 'Cropping', intercrops: 'Cropping', 'pest-simulations': 'Pests',
  'energy-systems': 'Energy', 'energy-readings': 'Energy', emissions: 'Carbon', 'carbon-goals': 'Carbon', insurance: 'Insurance', optimizations: 'Optimisation',
  tournaments: 'Tournament', drones: 'Drones', 'drone-missions': 'Drones', 'soil-samples': 'Soil lab', greenhouses: 'Greenhouse', hydroponics: 'Hydroponics',
};
for (const [path, tag] of Object.entries(MODULES)) {
  (ROUTES[tag] ??= []).push(
    `get /${path} | List (farmId, page, limit)`, `post /${path} | Create (farmId in body)`, `get /${path}/{id} | Read`,
    `patch /${path}/{id} | Update`, `delete /${path}/{id} | Delete`
  );
}
for (const [tag, route] of [
  ['Inventory', 'get /inventory/movements | Stock movement history'], ['Inventory', 'post /inventory/{id}/movements | Stock in or out'],
  ['Workforce', 'post /attendance/post-wages | Post unpaid wages to expenses'], ['Reservoirs', 'get /reservoirs/{id}/forecast | Level forecast'],
  ['Reservoirs', 'post /reservoirs/{id}/step | Advance one day'], ['Harvest', 'get /harvests/plan | Harvest plan'], ['Harvest', 'get /harvests/accuracy | Estimate accuracy'],
  ['Cropping', 'get /rotations/recommend | Next-crop suggestions'], ['Carbon', 'get /emissions/summary | Footprint summary'],
  ['Drones', 'post /drone-missions/{id}/{action} | start, pause, resume, cancel, sync, recharge'], ['Soil lab', 'post /soil-samples/{id}/report | Attach lab report'],
  ['Soil lab', 'get /soil-samples/{id}/report | Download lab report'], ['Hydroponics', 'post /hydroponics/{id}/step | Advance days'],
]) ROUTES[tag].push(route);

const PUBLIC = new Set(['post /auth/register', 'post /auth/login', 'post /auth/refresh', 'post /auth/logout', 'post /auth/verify-email', 'post /auth/forgot-password', 'post /auth/reset-password', 'get /crops', 'get /crops/{id}', 'get /knowledge']);

const paths: Record<string, Record<string, unknown>> = {};
for (const [tag, entries] of Object.entries(ROUTES)) {
  for (const entry of entries) {
    const [route, summary] = entry.split(' | ');
    const [method, url] = route.split(' ');
    const params = [...url.matchAll(/\{(\w+)\}/g)].map((m) => ({ name: m[1], in: 'path', required: true, schema: { type: 'string' } }));
    paths[url] ??= {};
    paths[url][method] = {
      tags: [tag],
      summary,
      ...(params.length ? { parameters: params } : {}),
      ...(method === 'post' || method === 'patch' ? { requestBody: { content: { 'application/json': { schema: { type: 'object' } } } } } : {}),
      security: PUBLIC.has(route) ? [] : [{ bearerAuth: [] }],
      responses: { '200': { description: 'Success envelope: { success, data, meta?, disclaimer? }' }, '4XX': { description: 'Error envelope: { success: false, error: { code, message } }' } },
    };
  }
}

export const swaggerSpec = {
  openapi: '3.0.3',
  info: {
    title: 'FarmTwin API',
    version: '1.0.0',
    description: 'REST API for FarmTwin. Sensor readings, yield projections and weather fallbacks are simulated or illustrative.',
  },
  servers: [{ url: '/api/v1' }],
  components: { securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } } },
  paths,
};
