/** FarmTwin AI copilot and crop disease analysis. */
import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { Schema } from 'mongoose';
import { z } from 'zod';
import { findCropProfile, retrieve, simulateDisaster } from '@farmtwin/simulation-engine';
import { env, integrations } from '../config/env';
import { logger } from '../config/logger';
import { authenticate, receiptUpload, writeAuditLog } from '../middleware';
import { Expense, FarmPlot, IrrigationLog, KnowledgeArticle } from '../models';
import { actionSchema, executeAction, type FarmAction } from '../services/actions.service';
import { gatherFacts, type FarmFacts } from '../services/facts.service';
import { adviseForPlot } from '../services/farm.service';
import { activeProvider, streamChat, type ChatTurn } from '../services/llm.service';
import { hasAllowedSignature } from '../utils/files';
import { ApiError, asyncHandler, sendSuccess } from '../utils/http';
import { farmContext, farmModel, id, optionalId, ownedDoc, type Ctx, type Doc } from './core';

const Mixed = Schema.Types.Mixed;
const DAY = 86_400_000;
const inr = (v: number) => `₹${Math.round(v).toLocaleString('en-IN')}`;

/* ───────────── Copilot ───────────── */
export const AIConversation = farmModel('AIConversation', { userId: { type: Schema.Types.ObjectId, required: true }, title: String }, [[{ userId: 1, updatedAt: -1 }]]);
export const AIMessage = farmModel('AIMessage', {
  conversationId: { type: Schema.Types.ObjectId, required: true }, role: { type: String, enum: ['user', 'assistant'] },
  content: String, sources: [String], actions: [Mixed], provider: String,
}, [[{ conversationId: 1, createdAt: 1 }]]);

async function farmData(ctx: Ctx) {
  const facts = await gatherFacts(ctx.farm);
  const farmId = ctx.farm._id;
  const now = Date.now();
  const spend = (from: number, to: number) => Expense.aggregate([{ $match: { farmId, date: { $gte: new Date(from), $lt: new Date(to) } } }, { $group: { _id: '$category', total: { $sum: '$amount' } } }]);
  const [recent, previous, water] = await Promise.all([
    spend(now - 30 * DAY, now + DAY), spend(now - 60 * DAY, now - 30 * DAY),
    IrrigationLog.aggregate([{ $match: { farmId, executedAt: { $gte: new Date(now - 30 * DAY) } } }, { $group: { _id: '$plotId', liters: { $sum: '$volumeLiters' }, events: { $sum: 1 } } }]),
  ]);
  return { facts, recent, previous, water };
}
type Data = Awaited<ReturnType<typeof farmData>>;

interface Answer { text: string; actions: Array<{ label: string; action: FarmAction }> }

function plotEstimate(facts: FarmFacts, plot: FarmFacts['plots'][number]) {
  const crop = findCropProfile(plot.cropName);
  const cost = (crop.estimatedSeedCostPerAcreInr + crop.estimatedFertilizerCostPerAcreInr + crop.estimatedLabourCostPerAcreInr) * plot.areaInAcres;
  const price = facts.farm.priceOverrides?.get(plot.cropName) ?? crop.defaultPricePerKgInr;
  return { revenue: plot.estimatedYieldKg * price, cost, price };
}

/** Deterministic answers from recorded data, used when no language model is configured or it fails. */
export function answerFromData(question: string, data: Data, articles: Array<{ title: string; body: string }>): Answer {
  const q = question.toLowerCase();
  const { facts } = data;
  const plots = facts.plots;
  const actions: Answer['actions'] = [];
  if (!plots.length) return { text: 'This farm has no plots yet. Add a plot in the Farm Builder and I can answer questions about it.', actions };
  const named = plots.filter((p) => q.includes(p.cropName.toLowerCase()) || q.includes(p.name.toLowerCase()));
  const scope = named.length ? named : plots;

  const needsWater = !/less|least/.test(q) && /(need|require|want)s?( \w+)? (water|irrigation)|(should|to) (i )?(irrigate|water)|which .*(irrigate|dry)/.test(q);
  if (needsWater || (/plan|schedule/.test(q) && /irrigat|water/.test(q))) {
    const lines = plots.map((p) => {
      const a = adviseForPlot(facts.farm, p, { temperatureC: facts.latest?.airTemperature, humidity: facts.latest?.humidity, forecastRainfallMm: facts.risk.forecastRainMm });
      if (a.recommendedVolumeLiters > 0 && a.urgency !== 'none') actions.push({ label: `Schedule ${p.name}`, action: { type: 'schedule_irrigation', params: { plotId: p.id, liters: a.recommendedVolumeLiters, inHours: 2 } } });
      return `• ${p.name} (${p.cropName}): moisture ${Math.round(p.soilMoisture)}%, ${a.recommendedVolumeLiters > 0 ? `about ${a.recommendedVolumeLiters.toLocaleString('en-IN')} L, urgency ${a.urgency}` : 'no irrigation needed now'}.`;
    });
    return { text: `Irrigation plan from current simulated moisture and ${facts.risk.forecastRainMm} mm forecast rain:\n${lines.join('\n')}\nStored water: ${facts.risk.storedWaterLiters.toLocaleString('en-IN')} L. ${actions.length ? 'Confirm below to schedule.' : 'Nothing needs scheduling right now.'}`, actions };
  }
  if (/rain/.test(q) && /(decreas|less|fall|drop|fail|reduce)/.test(q)) {
    const result = simulateDisaster(
      plots.map((p) => ({ id: p.id, name: p.name, cropName: p.cropName, areaAcres: p.areaInAcres, soilMoisture: p.soilMoisture, growthPercent: p.growthPercent, expectedYieldKg: p.estimatedYieldKg })),
      { type: 'drought', intensity: 50, durationDays: 30, startDate: new Date(), recoveryIrrigation: true, recoveryDrainage: true } as never,
      (crop) => findCropProfile(crop).defaultPricePerKgInr
    );
    return { text: `I ran a 30-day, 50% drought scenario (a simulation, not a forecast):\n• Yield: ${result.baseline.yieldKg} → ${result.disaster.yieldKg} kg\n• Water use: ${result.baseline.waterLiters.toLocaleString('en-IN')} → ${result.disaster.waterLiters.toLocaleString('en-IN')} L\n• Estimated profit: ${inr(result.baseline.profit)} → ${inr(result.disaster.profit)}\nUse the Disaster Center to change the intensity.`, actions };
  }
  if (/stress|unhealthy|yellow|wilt|problem|why/.test(q) && /crop|plot|stress|cotton|wheat|groundnut|rice|maize/.test(q)) {
    const lines = scope.map((p) => {
      const c = findCropProfile(p.cropName);
      const reasons = [
        p.soilMoisture < c.moistureOptimalMin && `moisture ${Math.round(p.soilMoisture)}% is below ${c.moistureOptimalMin}%`,
        p.soilMoisture > c.moistureOptimalMax && `moisture ${Math.round(p.soilMoisture)}% is above ${c.moistureOptimalMax}%`,
        (facts.latest?.airTemperature ?? 0) > c.tempOptimalMax && `air ${facts.latest!.airTemperature}°C is above ${c.tempOptimalMax}°C`,
        (p.soilPh < c.phOptimalMin || p.soilPh > c.phOptimalMax) && `soil pH ${p.soilPh} is outside ${c.phOptimalMin}–${c.phOptimalMax}`,
        p.nitrogen < c.nutrientTarget.n * 0.7 && `nitrogen index ${Math.round(p.nitrogen)} is well below ${c.nutrientTarget.n}`,
      ].filter(Boolean);
      return `• ${p.name} (${p.cropName}), stress ${Math.round(p.stressScore)}/100: ${reasons.length ? reasons.join('; ') : 'no rule explains stress in the current readings'}.`;
    });
    return { text: `Possible causes, from simulated readings:\n${lines.join('\n')}\nThese are rule-based checks, not a diagnosis. Inspect the field, and use Disease Check or an expert for leaf symptoms.`, actions };
  }
  if (/(less|least|low|save).*water|water.*(less|least|require|need)/.test(q)) {
    const rows = plots.map((p) => ({ p, mm: findCropProfile(p.cropName).waterRequirementMm })).sort((a, b) => a.mm - b.mm);
    return { text: `Seasonal water requirement of your planted crops, lowest first:\n${rows.map((r) => `• ${r.p.cropName} (${r.p.name}): about ${r.mm} mm`).join('\n')}\nThese are catalogue values; actual use depends on weather and irrigation method.`, actions };
  }
  if (/expense|cost|spend/.test(q)) {
    const before = new Map(data.previous.map((r) => [r._id, r.total]));
    const rows = data.recent.map((r) => ({ category: r._id as string, now: r.total as number, then: (before.get(r._id) as number) ?? 0 })).sort((a, b) => (b.now - b.then) - (a.now - a.then));
    const rising = rows.filter((r) => r.now > r.then);
    if (!rows.length) return { text: 'No expenses are recorded in the last 30 days.', actions };
    return { text: rising.length ? `Spending that rose (last 30 days vs the 30 before):\n${rising.map((r) => `• ${r.category.replace(/_/g, ' ')}: ${inr(r.then)} → ${inr(r.now)}`).join('\n')}` : 'No expense category rose compared with the previous 30 days.', actions };
  }
  if (/compare/.test(q)) {
    return { text: `${scope.map((p) => { const e = plotEstimate(facts, p); const w = data.water.find((x) => String(x._id) === p.id); return `• ${p.name} (${p.cropName}, ${p.areaInAcres.toFixed(1)} ac): growth ${Math.round(p.growthPercent)}%, stress ${Math.round(p.stressScore)}, est. yield ${Math.round(p.estimatedYieldKg)} kg, est. margin ${inr(e.revenue - e.cost)}, irrigated ${Math.round(w?.liters ?? 0).toLocaleString('en-IN')} L in 30 days.`; }).join('\n')}\nYields and margins are model estimates.`, actions };
  }
  if (/profit|revenue|earn|income/.test(q)) {
    const rows = scope.map((p) => ({ p, ...plotEstimate(facts, p) }));
    const total = rows.reduce((s, r) => s + r.revenue - r.cost, 0);
    return { text: `Estimated margin this season: ${inr(total)}.\n${rows.map((r) => `• ${r.p.name}: ${Math.round(r.p.estimatedYieldKg)} kg × ₹${r.price}/kg − ${inr(r.cost)} typical cost = ${inr(r.revenue - r.cost)}`).join('\n')}\nUncertainty is high: prices are assumptions unless you set them, and yield is a simulated estimate.`, actions };
  }
  const summary = () => {
    const avg = plots.reduce((s, p) => s + p.soilMoisture, 0) / plots.length;
    return `${facts.farm.name}: ${plots.length} plot(s), average moisture ${Math.round(avg)}%, tank ${Math.round(facts.farm.currentTankLevelPercent)}%, estimated yield ${Math.round(plots.reduce((s, p) => s + p.estimatedYieldKg, 0))} kg, recorded spend ${inr(facts.risk.spentInr)}. ${plots.filter((p) => p.stressScore >= 40).length} plot(s) stressed. Readings are simulated.`;
  };
  if (/summar|report|overview|status|how is/.test(q)) return { text: summary(), actions };
  const found = retrieve(question, articles, 2);
  if (found.length) return { text: `From the knowledge library:\n${found.map((a) => `• ${a.title}: ${a.body.slice(0, 280)}…`).join('\n')}`, actions };
  return { text: `I can answer about crop stress, water needs, profit, plot comparison, rainfall scenarios, expenses and irrigation plans. Here is the current picture. ${summary()}`, actions };
}

const systemPrompt = (data: Data, articles: Array<{ title: string; body: string }>, language: string) => [
  'You are FarmTwin AI, an assistant inside a farm simulator.',
  `Reply in ${{ en: 'English', hi: 'Hindi', gu: 'Gujarati' }[language] ?? 'English'}.`,
  'Use only the farm data and knowledge below. Say when something is not in the data.',
  'Sensor readings, weather fallbacks, yields and prices are simulated or assumed: always distinguish them from real field conditions and state uncertainty.',
  'Never give pesticide or fertiliser dosages. Never claim to have changed records; proposed changes are confirmed by the user with buttons.',
  `FARM DATA (JSON): ${JSON.stringify({ farm: { name: data.facts.farm.name, soil: data.facts.farm.soilType, irrigation: data.facts.farm.irrigationMethod }, conditions: data.facts.risk, plots: data.facts.plots.map((p) => ({ name: p.name, crop: p.cropName, acres: p.areaInAcres, moisture: p.soilMoisture, stress: p.stressScore, growth: p.growthPercent, ph: p.soilPh, estYieldKg: p.estimatedYieldKg })), expensesLast30: data.recent, expensesPrevious30: data.previous, irrigationLast30: data.water })}`,
  `KNOWLEDGE: ${articles.map((a) => `## ${a.title}\n${a.body.slice(0, 1200)}`).join('\n') || 'No matching article.'}`,
].join('\n\n');

export const copilotRouter = Router();
copilotRouter.use(authenticate);
const chatLimiter = rateLimit({ windowMs: 15 * 60_000, max: env.isTest ? 1000 : 60, keyGenerator: (req) => req.user!.sub, standardHeaders: true, legacyHeaders: false });

async function ownConversation(conversationId: string, userId: string) {
  const conversation: Doc = id.safeParse(conversationId).success ? await AIConversation.findOne({ _id: conversationId, userId }) : null;
  if (!conversation) throw ApiError.notFound('Conversation not found');
  return conversation;
}

copilotRouter.get('/status', (_req, res) => { sendSuccess(res, { provider: activeProvider(), model: activeProvider() ? integrations.llmModel : null }); });
copilotRouter.get('/conversations', asyncHandler(async (req, res) => {
  const ctx = await farmContext(req.query.farmId, req.user!);
  sendSuccess(res, await AIConversation.find({ farmId: ctx.farm._id, userId: req.user!.sub }).sort({ updatedAt: -1 }).limit(50));
}));
copilotRouter.get('/conversations/:id/messages', asyncHandler(async (req, res) => {
  const c = await ownConversation(req.params.id, req.user!.sub);
  await farmContext(String(c.farmId), req.user!);
  sendSuccess(res, await AIMessage.find({ conversationId: c._id }).sort({ createdAt: 1 }).limit(200));
}));
copilotRouter.delete('/conversations/:id', asyncHandler(async (req, res) => {
  const c = await ownConversation(req.params.id, req.user!.sub);
  await AIMessage.deleteMany({ conversationId: c._id });
  await c.deleteOne();
  sendSuccess(res, { deleted: true });
}));

/** Streams the reply as server-sent events: `delta` chunks, then `done` with the saved message. */
copilotRouter.post('/chat', chatLimiter, asyncHandler(async (req, res) => {
  const body = z.object({ farmId: id, conversationId: id.optional(), content: z.string().trim().min(1).max(1500), language: z.enum(['en', 'hi', 'gu']).default('en') }).parse(req.body);
  const ctx = await farmContext(body.farmId, req.user!);
  const conversation = body.conversationId
    ? await ownConversation(body.conversationId, req.user!.sub)
    : await AIConversation.create({ farmId: ctx.farm._id, userId: req.user!.sub, title: body.content.slice(0, 60) });
  if (String(conversation.farmId) !== ctx.farm.id) throw ApiError.badRequest('This conversation belongs to another farm');
  const history: Doc[] = (await AIMessage.find({ conversationId: conversation._id }).sort({ createdAt: -1 }).limit(8)).reverse();
  await AIMessage.create({ farmId: ctx.farm._id, conversationId: conversation._id, role: 'user', content: body.content });

  const [data, library] = await Promise.all([farmData(ctx), KnowledgeArticle.find({ published: true }).limit(200).lean()]);
  const articles = retrieve(body.content, library.map((a) => ({ title: a.title, body: `${a.summary} ${a.content}` })));
  const grounded = answerFromData(body.content, data, articles);

  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
  const send = (event: string, payload: unknown) => res.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
  send('conversation', { id: conversation.id });

  let text = '';
  let provider = activeProvider();
  if (provider) {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), 60_000);
    res.on('close', () => abort.abort());
    try {
      const turns: ChatTurn[] = [...history.map((m) => ({ role: m.role, content: m.content })), { role: 'user', content: body.content }];
      for await (const chunk of streamChat(systemPrompt(data, articles, body.language), turns, abort.signal)) {
        text += chunk;
        send('delta', { text: chunk });
      }
    } catch (err) {
      logger.warn('Language model failed', { err: String(err) });
      provider = null;
    } finally {
      clearTimeout(timer);
    }
  }
  if (!provider || !text) {
    provider = null;
    const note = body.language !== 'en' ? '(Built-in answers are available in English only. Configure a language model for Hindi or Gujarati.)\n' : '';
    const answer = `${text ? '\n\nThe language model stopped, so here is the built-in answer.\n' : note}${grounded.text}`;
    text += answer;
    // Sent in pieces so the interface behaves the same with and without a model.
    for (const piece of answer.match(/[\s\S]{1,60}/g) ?? []) send('delta', { text: piece });
  }
  const message = await AIMessage.create({
    farmId: ctx.farm._id, conversationId: conversation._id, role: 'assistant', content: text, provider: provider ?? 'built-in',
    sources: ['Farm records and simulated readings', ...articles.map((a) => a.title)], actions: ctx.canEdit ? grounded.actions : [],
  });
  await AIConversation.updateOne({ _id: conversation._id }, { $set: { updatedAt: new Date() } });
  send('done', message);
  res.end();
}));

/** The request itself is the user's confirmation; write access is still required. */
copilotRouter.post('/actions', asyncHandler(async (req, res) => {
  const ctx = await farmContext(req.body?.farmId, req.user!, true);
  if (req.body.confirmed !== true) throw ApiError.badRequest('Confirm the action first');
  const action = actionSchema.parse(req.body.action);
  const result = await executeAction(ctx.farm, req.user!.sub, action);
  await writeAuditLog(req, 'ASSISTANT_ACTION', 'Farm', ctx.farm.id, { type: action.type });
  sendSuccess(res, { result });
}));

/* ───────────── Disease detection ───────────── */
export const DiseaseAnalysis = farmModel('DiseaseAnalysis', {
  plotId: { type: Schema.Types.ObjectId, ref: 'FarmPlot', default: null }, cropName: String, imageFile: String,
  mode: { type: String, enum: ['model', 'demo', 'unavailable'], required: true }, modelName: String, predictions: [Mixed], uncertain: Boolean,
  reviewStatus: { type: String, enum: ['none', 'requested', 'reviewed'], default: 'none' }, reviewNote: String, reviewedBy: Schema.Types.ObjectId,
});

/** General symptom descriptions, shown when a label matches. */
const DISEASES: Record<string, { description: string; symptoms: string }> = {
  'leaf rust': { description: 'A fungal disease that reduces the green leaf area.', symptoms: 'Small orange-brown pustules scattered on the upper leaf surface; spores rub off on fingers.' },
  'early blight': { description: 'A fungal disease common on tomato and potato.', symptoms: 'Brown spots with concentric rings, often with a yellow halo, starting on older leaves.' },
  'bacterial blight': { description: 'A bacterial disease, notably of cotton.', symptoms: 'Angular water-soaked spots limited by veins that later turn dark.' },
  healthy: { description: 'No disease pattern was identified.', symptoms: 'Even colour without spots, pustules or distortion.' },
};
const describe = (label: string) => DISEASES[label.toLowerCase()] ?? { description: 'No description is stored for this label. Ask an expert.', symptoms: 'Not available.' };
const SAMPLES: Record<string, { cropName: string; predictions: Array<{ label: string; confidence: number }> }> = {
  rust: { cropName: 'Wheat', predictions: [{ label: 'Leaf rust', confidence: 0.91 }, { label: 'Healthy', confidence: 0.05 }] },
  blight: { cropName: 'Tomato', predictions: [{ label: 'Early blight', confidence: 0.54 }, { label: 'Bacterial blight', confidence: 0.31 }] },
  healthy: { cropName: 'Cotton', predictions: [{ label: 'Healthy', confidence: 0.88 }] },
};
const LOW_CONFIDENCE = 0.7;
const predictionSchema = z.object({ model: z.string().max(100).default('external'), predictions: z.array(z.object({ label: z.string().max(80), confidence: z.number().min(0).max(1) })).min(1).max(10) });

async function classify(file: string, mime: string, cropName: string) {
  if (!integrations.diseaseInferenceUrl) return null;
  try {
    const res = await fetch(integrations.diseaseInferenceUrl, {
      method: 'POST', signal: AbortSignal.timeout(20_000),
      headers: { 'Content-Type': mime, 'X-Crop': cropName.replace(/[^\w ]/g, ''), ...(integrations.diseaseInferenceKey ? { Authorization: `Bearer ${integrations.diseaseInferenceKey}` } : {}) },
      body: new Uint8Array(fs.readFileSync(file)),
    });
    return res.ok ? predictionSchema.parse(await res.json()) : null;
  } catch (err) {
    logger.warn('Disease inference failed', { err: String(err) });
    return null;
  }
}

const presentAnalysis = (doc: Doc) => {
  const value = doc.toObject();
  delete value.imageFile;
  return { ...value, hasImage: Boolean(doc.imageFile), predictions: value.predictions.map((p: Doc) => ({ ...p, ...describe(p.label) })) };
};

export const diseaseRouter = Router();
diseaseRouter.use(authenticate);
diseaseRouter.get('/', asyncHandler(async (req, res) => {
  const ctx = await farmContext(req.query.farmId, req.user!);
  const docs: Doc[] = await DiseaseAnalysis.find({ farmId: ctx.farm._id }).sort({ createdAt: -1 }).limit(100);
  sendSuccess(res, docs.map(presentAnalysis), 200);
}));
diseaseRouter.get('/status', (_req, res) => { sendSuccess(res, { modelAvailable: Boolean(integrations.diseaseInferenceUrl), lowConfidence: LOW_CONFIDENCE }); });

diseaseRouter.post('/', receiptUpload.single('image'), asyncHandler(async (req, res) => {
  try {
    const file = req.file;
    if (!file || !file.mimetype.startsWith('image/') || !hasAllowedSignature(file.path)) throw ApiError.badRequest('Upload a PNG, JPEG or WEBP photograph');
    const ctx = await farmContext(req.body?.farmId, req.user!, true);
    const body = z.object({ cropName: z.string().trim().min(2).max(40), plotId: optionalId }).parse(req.body);
    if (body.plotId && !(await FarmPlot.exists({ _id: body.plotId, farmId: ctx.farm._id }))) throw ApiError.badRequest('plotId does not belong to this farm');
    const result = await classify(file.path, file.mimetype, body.cropName);
    const predictions = result ? [...result.predictions].sort((a, b) => b.confidence - a.confidence) : [];
    const doc = await DiseaseAnalysis.create({
      farmId: ctx.farm._id, createdBy: req.user!.sub, ...body, imageFile: file.filename, mode: result ? 'model' : 'unavailable',
      modelName: result?.model, predictions, uncertain: !predictions.length || predictions[0].confidence < LOW_CONFIDENCE,
    });
    sendSuccess(res, presentAnalysis(doc), 201);
  } catch (err) {
    if (req.file) fs.rmSync(req.file.path, { force: true });
    throw err;
  }
}));
diseaseRouter.post('/demo', asyncHandler(async (req, res) => {
  const ctx = await farmContext(req.body?.farmId, req.user!, true);
  const sample = SAMPLES[z.enum(['rust', 'blight', 'healthy']).parse(req.body.sample)];
  const doc = await DiseaseAnalysis.create({ farmId: ctx.farm._id, createdBy: req.user!.sub, ...sample, mode: 'demo', modelName: 'Sample data, not a prediction', uncertain: sample.predictions[0].confidence < LOW_CONFIDENCE });
  sendSuccess(res, presentAnalysis(doc), 201);
}));
diseaseRouter.get('/:id/image', asyncHandler(async (req, res) => {
  const { doc } = await ownedDoc(DiseaseAnalysis, req.params.id, req.user!);
  if (!doc.imageFile) throw ApiError.notFound('No image');
  res.sendFile(path.join(path.resolve(env.uploadDir), path.basename(doc.imageFile)));
}));
diseaseRouter.post('/:id/request-review', asyncHandler(async (req, res) => {
  const { doc } = await ownedDoc(DiseaseAnalysis, req.params.id, req.user!, true);
  if (doc.mode === 'demo') throw ApiError.badRequest('Sample records cannot be sent for review');
  doc.reviewStatus = 'requested';
  await doc.save();
  sendSuccess(res, presentAnalysis(doc));
}));
diseaseRouter.post('/:id/review', asyncHandler(async (req, res) => {
  const { doc } = await ownedDoc(DiseaseAnalysis, req.params.id, req.user!);
  if (req.user!.role === 'farmer') throw ApiError.forbidden('Only an agricultural expert can review');
  doc.reviewNote = z.string().trim().min(3).max(1000).parse(req.body.note);
  doc.reviewStatus = 'reviewed';
  doc.reviewedBy = req.user!.sub;
  await doc.save();
  sendSuccess(res, presentAnalysis(doc));
}));
diseaseRouter.delete('/:id', asyncHandler(async (req, res) => {
  const { doc } = await ownedDoc(DiseaseAnalysis, req.params.id, req.user!, true);
  if (doc.imageFile) fs.rmSync(path.join(path.resolve(env.uploadDir), path.basename(doc.imageFile)), { force: true });
  await doc.deleteOne();
  sendSuccess(res, { deleted: true });
}));

export const assistantRoutes: Array<[string, Router]> = [['/copilot', copilotRouter], ['/disease', diseaseRouter]];
