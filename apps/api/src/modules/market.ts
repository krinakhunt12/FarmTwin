/** Market prices (manual or data.gov.in import), alerts and the government scheme directory. */
import { Router } from 'express';
import mongoose, { Schema } from 'mongoose';
import { z } from 'zod';
import { analysePrices } from '@farmtwin/simulation-engine';
import { dataGovResourceId, integrations } from '../config/env';
import { authenticate, authorize } from '../middleware';
import { FarmPlot } from '../models';
import { notifyOwner } from '../services/actions.service';
import { ApiError, asyncHandler, sendSuccess } from '../utils/http';
import { searchRegex } from '../utils/query';
import { priceSources } from './analytics';
import { date, farmContext, farmModel, farmResource, id, type Ctx, type Doc } from './core';

export const MarketPrice = farmModel('MarketPrice', {
  commodity: String, market: String, district: String, state: String, date: Date, minPrice: Number, maxPrice: Number, modalPrice: Number,
  unit: { type: String, default: 'quintal' }, source: String, fetchedAt: Date,
}, [[{ farmId: 1, commodity: 1, date: -1 }]]);
export const PriceAlert = farmModel('PriceAlert', { commodity: String, targetPrice: Number, direction: String, triggeredAt: Date });
export const MarketBookmark = farmModel('MarketBookmark', { commodity: String, market: String });

const price = z.coerce.number().min(0).max(10_000_000);
const text = z.string().trim().min(2).max(80);
const priceSchema = z.object({
  commodity: text, market: text, district: z.string().trim().max(80).optional(), state: z.string().trim().max(80).optional(),
  date: date.default(() => new Date()), minPrice: price, maxPrice: price, modalPrice: price,
});

async function checkAlerts(ctx: Ctx, commodity: string, modalPrice: number) {
  const alerts: Doc[] = await PriceAlert.find({ farmId: ctx.farm._id, commodity, triggeredAt: null });
  for (const a of alerts) {
    if (a.direction === 'above' ? modalPrice < a.targetPrice : modalPrice > a.targetPrice) continue;
    a.triggeredAt = new Date();
    await a.save();
    await notifyOwner(ctx.farm, `Price alert: ${commodity}`, `Recorded modal price ₹${modalPrice}/quintal is ${a.direction} your ₹${a.targetPrice} target.`);
  }
}

const inOrder = (d: { minPrice: number; maxPrice: number; modalPrice: number }) => d.minPrice <= d.modalPrice && d.modalPrice <= d.maxPrice;

const priceRouter = farmResource({
  model: MarketPrice, schema: priceSchema, filters: ['commodity', 'market'], sort: { date: -1 },
  prepare: (data, _ctx, existing) => {
    const merged = { ...(existing?.toObject() ?? {}), ...data };
    if (!inOrder(merged as never)) throw ApiError.badRequest('Prices must satisfy minimum ≤ modal ≤ maximum');
    if (!existing) Object.assign(data, { source: 'manual', unit: 'quintal', fetchedAt: new Date() });
  },
  afterCreate: async (doc, ctx) => checkAlerts(ctx, doc.commodity, doc.modalPrice),
  extend: (router) => {
    router.get('/status', (_req, res) => { sendSuccess(res, { liveImportAvailable: Boolean(integrations.dataGovApiKey && dataGovResourceId()) }); });
    router.get('/analysis', asyncHandler(async (req, res) => {
      const ctx = await farmContext(req.query.farmId, req.user!);
      const all: Doc[] = await MarketPrice.find({ farmId: ctx.farm._id }).sort({ date: -1 }).limit(2000);
      const commodities = [...new Set(all.map((p) => p.commodity as string))].sort();
      const commodity = typeof req.query.commodity === 'string' && req.query.commodity ? req.query.commodity : commodities[0];
      const rows = all.filter((p) => p.commodity === commodity);
      sendSuccess(res, {
        commodities, commodity: commodity ?? null, unit: '₹ per quintal', analysis: analysePrices(rows as never),
        series: [...rows].reverse().map((p) => ({ date: p.date.toISOString().slice(0, 10), min: p.minPrice, modal: p.modalPrice, max: p.maxPrice, market: p.market })),
      });
    }));
    router.post('/import', asyncHandler(async (req, res) => {
      const ctx = await farmContext(req.body?.farmId, req.user!, true);
      if (!integrations.dataGovApiKey || !dataGovResourceId()) throw new ApiError(503, 'IMPORT_NOT_CONFIGURED', 'Live import needs DATA_GOV_API_KEY and DATA_GOV_RESOURCE_ID on the server. Enter prices manually instead.');
      const q = z.object({ commodity: text, state: text.default('Gujarat') }).parse(req.body);
      const url = new URL(`https://api.data.gov.in/resource/${encodeURIComponent(dataGovResourceId())}`);
      url.search = new URLSearchParams({ 'api-key': integrations.dataGovApiKey, format: 'json', limit: '200', 'filters[commodity]': q.commodity, 'filters[state]': q.state }).toString();
      const response = await fetch(url, { signal: AbortSignal.timeout(15_000) }).catch(() => null);
      if (!response?.ok) throw new ApiError(502, 'SOURCE_UNAVAILABLE', 'data.gov.in did not answer. No prices were imported.');
      const body = (await response.json()) as { records?: Array<Record<string, unknown>> };
      let imported = 0;
      let latest: { date: Date; modal: number } | null = null;
      for (const raw of body.records ?? []) {
        // Field names are matched without regard to case.
        const r = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k.toLowerCase(), v]));
        const [d, m, y] = String(r.arrival_date ?? '').split('/').map(Number);
        const record = { commodity: q.commodity, market: String(r.market ?? ''), district: String(r.district ?? ''), state: String(r.state ?? q.state), date: new Date(Date.UTC(y, m - 1, d)), minPrice: Number(r.min_price), maxPrice: Number(r.max_price), modalPrice: Number(r.modal_price) };
        if (!record.market || Number.isNaN(record.date.getTime()) || !inOrder(record)) continue;
        const result = await MarketPrice.updateOne(
          { farmId: ctx.farm._id, commodity: record.commodity, market: record.market, date: record.date, source: 'data.gov.in' },
          { $set: { ...record, unit: 'quintal', fetchedAt: new Date() }, $setOnInsert: { createdBy: req.user!.sub } }, { upsert: true }
        );
        imported += result.upsertedCount;
        if (!latest || record.date > latest.date) latest = { date: record.date, modal: record.modalPrice };
      }
      if (latest) await checkAlerts(ctx, q.commodity, latest.modal);
      sendSuccess(res, { imported, received: body.records?.length ?? 0 });
    }));
  },
});

const alertRouter = farmResource({ model: PriceAlert, schema: z.object({ commodity: text, targetPrice: price, direction: z.enum(['above', 'below']) }) });
const bookmarkRouter = farmResource({ model: MarketBookmark, schema: z.object({ commodity: text, market: text }) });

// Recorded prices feed the market-price risk rule.
priceSources.push(async (farmId) => {
  const crops = await FarmPlot.distinct('cropName', { farmId });
  const rows: Doc[] = await MarketPrice.find({ farmId, commodity: { $in: crops } }).sort({ date: -1 }).limit(500);
  return (crops as string[]).flatMap((cropName) => {
    const list = rows.filter((r) => r.commodity === cropName);
    return list.length >= 3 ? [{ cropName, latest: list[0].modalPrice, average: list.reduce((s, r) => s + r.modalPrice, 0) / list.length }] : [];
  });
});

/* ───────────── Government schemes ───────────── */
const CATEGORIES = ['financial_assistance', 'crop_insurance', 'irrigation_subsidy', 'solar_pump', 'equipment', 'soil_testing', 'training'] as const;
const schemeSchema = new Schema({
  slug: { type: String, unique: true, required: true }, name: String, category: String, state: { type: String, default: 'All India' }, summary: String,
  eligibility: [String], documents: [String], url: String, deadline: Date, lastVerified: Date, verificationNote: String,
}, { timestamps: true });
export const GovernmentScheme = mongoose.model('GovernmentScheme', schemeSchema);
export const SchemeBookmark = mongoose.model('SchemeBookmark', new Schema({ userId: { type: Schema.Types.ObjectId, required: true }, schemeId: { type: Schema.Types.ObjectId, required: true }, checked: [String] }).index({ userId: 1, schemeId: 1 }, { unique: true }));

// Only what was read on the official page on the verification date. Eligibility, documents and
// deadlines were not stated on those pages, so they are left empty rather than guessed.
const CHECKED = new Date('2026-12-28T00:00:00Z');
const titleOnly = 'The official page loaded but showed little text; only the name was confirmed.';
const unreachable = 'The official page could not be opened during verification. Treat this entry as unverified.';
const SEED = [
  { slug: 'pmksy', name: 'Pradhan Mantri Krishi Sinchayee Yojana (PMKSY)', category: 'irrigation_subsidy', url: 'https://pmksy.gov.in/', summary: 'Aims to extend irrigation coverage ("Har Khet ko Pani") and improve water-use efficiency ("More crop per drop").', lastVerified: CHECKED, verificationNote: 'The page shows a last update of June 2019.' },
  { slug: 'farm-mechanisation', name: 'DBT in Agricultural Mechanization', category: 'equipment', url: 'https://agrimachinery.nic.in/', summary: 'Government platform for subsidy support to farmers buying farm machinery.', lastVerified: CHECKED },
  { slug: 'pmfby', name: 'Pradhan Mantri Fasal Bima Yojana', category: 'crop_insurance', url: 'https://pmfby.gov.in/', summary: 'Crop insurance scheme.', lastVerified: CHECKED, verificationNote: titleOnly },
  { slug: 'pm-kusum', name: 'PM-KUSUM', category: 'solar_pump', url: 'https://pmkusum.mnre.gov.in/', summary: 'National portal for PM-KUSUM (solar pumps).', lastVerified: CHECKED, verificationNote: titleOnly },
  { slug: 'soil-health', name: 'Soil Health Card portal', category: 'soil_testing', url: 'https://soilhealth.dac.gov.in/', summary: 'Soil health and testing portal.', lastVerified: CHECKED, verificationNote: titleOnly },
  { slug: 'manage-training', name: 'MANAGE agricultural training', category: 'training', url: 'https://www.manage.gov.in/', summary: 'National institute offering agricultural management and extension training.', lastVerified: CHECKED },
  { slug: 'pm-kisan', name: 'PM-KISAN', category: 'financial_assistance', url: 'https://pmkisan.gov.in/', summary: 'Farmer income support portal.', verificationNote: unreachable },
  { slug: 'ikhedut', name: 'i-Khedut portal (Gujarat)', category: 'financial_assistance', state: 'Gujarat', url: 'https://ikhedut.gujarat.gov.in/', summary: 'Gujarat government portal for farmer scheme applications.', verificationNote: unreachable },
  { slug: 'ggrc', name: 'Gujarat Green Revolution Company (micro-irrigation)', category: 'irrigation_subsidy', state: 'Gujarat', url: 'https://ggrc.co.in/', summary: 'Gujarat micro-irrigation scheme agency.', verificationNote: unreachable },
];
export async function ensureSchemes() {
  if (await GovernmentScheme.estimatedDocumentCount()) return;
  await GovernmentScheme.insertMany(SEED, { ordered: false }).catch(() => undefined);
}

const official = z.string().url().max(300).refine((u) => /^https:\/\/([\w-]+\.)*(gov\.in|nic\.in|ggrc\.co\.in)(\/|$)/i.test(u), 'Use an official government website');
const schemeBody = z.object({
  slug: z.string().regex(/^[a-z0-9-]{2,60}$/), name: z.string().min(3).max(160), category: z.enum(CATEGORIES), state: z.string().max(60).default('All India'),
  summary: z.string().max(600).default(''), eligibility: z.array(z.string().max(300)).max(30).default([]), documents: z.array(z.string().max(200)).max(30).default([]),
  url: official, deadline: date.nullable().optional(), lastVerified: date.nullable().optional(), verificationNote: z.string().max(300).optional(),
});

export const schemeRouter = Router();
schemeRouter.use(authenticate);
schemeRouter.get('/', asyncHandler(async (req, res) => {
  await ensureSchemes();
  const filter: Record<string, unknown> = {};
  if (typeof req.query.category === 'string' && req.query.category) filter.category = req.query.category;
  if (typeof req.query.state === 'string' && req.query.state) filter.state = { $in: ['All India', req.query.state] };
  const term = searchRegex(req.query.search);
  if (term) filter.$or = [{ name: term }, { summary: term }];
  const [schemes, marks] = await Promise.all([GovernmentScheme.find(filter).sort({ name: 1 }).limit(200), SchemeBookmark.find({ userId: req.user!.sub })]);
  sendSuccess(res, schemes.map((s) => {
    const mark = marks.find((m) => String(m.schemeId) === s.id);
    return { ...s.toObject(), bookmarked: Boolean(mark), checked: mark?.checked ?? [] };
  }));
}));
schemeRouter.put('/:id/bookmark', asyncHandler(async (req, res) => {
  const schemeId = id.parse(req.params.id);
  const body = z.object({ bookmarked: z.boolean(), checked: z.array(z.string().max(200)).max(30).default([]) }).parse(req.body);
  if (!(await GovernmentScheme.exists({ _id: schemeId }))) throw ApiError.notFound('Scheme not found');
  if (body.bookmarked) await SchemeBookmark.updateOne({ userId: req.user!.sub, schemeId }, { $set: { checked: body.checked } }, { upsert: true });
  else await SchemeBookmark.deleteOne({ userId: req.user!.sub, schemeId });
  sendSuccess(res, body);
}));
schemeRouter.post('/', authorize('admin'), asyncHandler(async (req, res) => { sendSuccess(res, await GovernmentScheme.create(schemeBody.parse(req.body)), 201); }));
schemeRouter.patch('/:id', authorize('admin'), asyncHandler(async (req, res) => {
  const parsed = schemeBody.partial().parse(req.body) as Record<string, unknown>;
  const doc = await GovernmentScheme.findByIdAndUpdate(id.parse(req.params.id), { $set: Object.fromEntries(Object.entries(parsed).filter(([k]) => k in req.body)) }, { new: true });
  if (!doc) throw ApiError.notFound('Scheme not found');
  sendSuccess(res, doc);
}));

export const marketRoutes: Array<[string, Router]> = [['/market-prices', priceRouter], ['/price-alerts', alertRouter], ['/market-bookmarks', bookmarkRouter], ['/schemes', schemeRouter]];
