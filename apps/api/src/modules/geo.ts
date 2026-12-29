/** Geographical farm features stored as GeoJSON with a 2dsphere index, plus a geocoding proxy. */
import { Schema } from 'mongoose';
import { z } from 'zod';
import { lineLengthM, ringAreaM2, type LngLat } from '@farmtwin/simulation-engine';
import { integrations } from '../config/env';
import { ApiError, asyncHandler, sendSuccess } from '../utils/http';
import { farmContext, farmModel, farmResource, optionalId, type Doc, type FarmModel } from './core';

const KINDS = ['boundary', 'plot', 'marker', 'pipeline', 'reservoir', 'sensor'] as const;
export const FarmBoundary = farmModel('FarmBoundary', {
  kind: { type: String, enum: KINDS, required: true }, name: String, plotId: { type: Schema.Types.ObjectId, default: null },
  geometry: { type: { type: String, required: true }, coordinates: { type: Schema.Types.Mixed, required: true } },
  areaM2: Number, lengthM: Number,
});
FarmBoundary.schema.index({ geometry: '2dsphere' });

const position = z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]);
const geometry = z.discriminatedUnion('type', [
  z.object({ type: z.literal('Point'), coordinates: position }),
  z.object({ type: z.literal('LineString'), coordinates: z.array(position).min(2).max(2000) }),
  z.object({ type: z.literal('Polygon'), coordinates: z.array(z.array(position).min(4).max(2000)).length(1) }),
]);
const featureSchema = z.object({ kind: z.enum(KINDS), name: z.string().trim().min(1).max(80), plotId: optionalId, geometry });

function measure(data: Record<string, any>) {
  const g = data.geometry;
  if (!g) return;
  const expected = data.kind === 'boundary' || data.kind === 'plot' ? 'Polygon' : data.kind === 'pipeline' ? 'LineString' : null;
  if (expected && g.type !== expected) throw ApiError.badRequest(`A ${data.kind} must be a ${expected}`);
  if (g.type === 'Polygon') {
    const ring = g.coordinates[0] as LngLat[];
    const [first, last] = [ring[0], ring[ring.length - 1]];
    if (first[0] !== last[0] || first[1] !== last[1]) throw ApiError.badRequest('The polygon ring must be closed');
    data.areaM2 = Math.round(ringAreaM2(ring));
    if (data.areaM2 < 1) throw ApiError.badRequest('The shape has no area');
  }
  if (g.type === 'LineString') data.lengthM = Math.round(lineLengthM(g.coordinates));
}

const toFeature = (d: Doc) => ({ type: 'Feature', properties: { kind: d.kind, name: d.name, areaM2: d.areaM2, lengthM: d.lengthM, plotId: d.plotId }, geometry: { type: d.geometry.type, coordinates: d.geometry.coordinates } });

let lastSearch = 0;
const searchCache = new Map<string, unknown>();

export const geoRouter = farmResource({
  model: FarmBoundary as FarmModel, filters: ['kind'], schema: featureSchema,
  prepare: (data, _ctx, existing) => {
    const merged = { kind: data.kind ?? existing?.kind, geometry: data.geometry };
    measure(merged);
    Object.assign(data, merged.geometry ? merged : {});
  },
  extend: (router) => {
    router.get('/search', asyncHandler(async (req, res) => {
      const q = z.string().trim().min(3).max(120).parse(req.query.q);
      if (!searchCache.has(q)) {
        // The public geocoder allows one request per second.
        if (Date.now() - lastSearch < 1100) throw ApiError.tooMany('Please wait a second before searching again');
        lastSearch = Date.now();
        const url = `${integrations.geocoderUrl}?format=json&limit=5&q=${encodeURIComponent(q)}`;
        const response = await fetch(url, { headers: { 'User-Agent': 'FarmTwin/1.0' }, signal: AbortSignal.timeout(8000) }).catch(() => null);
        if (!response?.ok) throw new ApiError(502, 'GEOCODER_UNAVAILABLE', 'Location search is unavailable right now');
        const list = (await response.json()) as Array<{ display_name: string; lat: string; lon: string }>;
        if (searchCache.size > 500) searchCache.clear();
        searchCache.set(q, list.map((r) => ({ name: r.display_name, lat: Number(r.lat), lng: Number(r.lon) })));
      }
      sendSuccess(res, searchCache.get(q));
    }));
    router.get('/export', asyncHandler(async (req, res) => {
      const ctx = await farmContext(req.query.farmId, req.user!);
      const docs: Doc[] = await FarmBoundary.find({ farmId: ctx.farm._id });
      res.json({ type: 'FeatureCollection', features: docs.map(toFeature) });
    }));
    router.post('/import', asyncHandler(async (req, res) => {
      const ctx = await farmContext(req.body?.farmId, req.user!, true);
      const collection = z.object({ type: z.literal('FeatureCollection'), features: z.array(z.object({ properties: z.record(z.unknown()).nullable().default({}), geometry })).min(1).max(200) }).parse(req.body.collection);
      const docs = collection.features.map((f, i) => {
        const p = f.properties ?? {};
        const kind = KINDS.find((k) => k === p.kind) ?? (f.geometry.type === 'Polygon' ? 'plot' : f.geometry.type === 'LineString' ? 'pipeline' : 'marker');
        const data: Record<string, any> = { farmId: ctx.farm._id, createdBy: req.user!.sub, kind, name: String(p.name ?? `Imported ${i + 1}`).slice(0, 80), geometry: f.geometry };
        measure(data);
        return data;
      });
      // All or nothing: validate every feature before writing.
      const created: Doc[] = [];
      try {
        for (const d of docs) created.push(await FarmBoundary.create(d));
      } catch (err) {
        await FarmBoundary.deleteMany({ _id: { $in: created.map((c) => c._id) } });
        throw err;
      }
      sendSuccess(res, { imported: created.length }, 201);
    }));
  },
});