import { Router } from 'express';
import {
  createCropSchema,
  createFarmSchema,
  createPlotSchema,
  paginationQuerySchema,
  shareFarmSchema,
  updateFarmSchema,
  updatePlotSchema,
} from '@farmtwin/validation';
import { estimateYield, findCropProfile, growthStageFromPercent } from '@farmtwin/simulation-engine';
import {
  Crop,
  CropCycle,
  Expense,
  Farm,
  FarmPlot,
  IrrigationSchedule,
  Sensor,
  SensorReading,
  User,
} from '../models';
import {
  authenticate,
  authorize,
  canAccessFarm,
  requireFarmAccess,
  validate,
  writeAuditLog,
} from '../middleware';
import { convertToAcres } from '../services/auth.service';
import { buildDashboard } from '../services/dashboard.service';
import { refreshCropRegistry } from '../services/crops.service';
import { deleteFarmCascade } from '../services/farm.service';
import { applyPlotUpdate, assertPlotsFit } from '../services/plots.service';
import { emitFarmEvent, removeFromFarmRoom } from '../sockets';
import { farmScope, searchRegex } from '../utils/query';
import type { AccessTokenPayload } from '../utils/tokens';
import { ApiError, asyncHandler, buildPaginationMeta, sendSuccess } from '../utils/http';

function assertOwner(
  farm: InstanceType<typeof Farm>,
  user: AccessTokenPayload,
  message = 'Only the farm owner or admin can manage sharing'
) {
  if (user.role !== 'admin' && farm.ownerId.toString() !== user.sub) throw ApiError.forbidden(message);
}

export const farmRouter = Router();
farmRouter.use(authenticate);

farmRouter.get(
  '/',
  validate(paginationQuerySchema, 'query'),
  asyncHandler(async (req, res) => {
    const { page, limit, search, sortBy, sortOrder } = req.query as unknown as {
      page: number;
      limit: number;
      search?: string;
      sortBy?: string;
      sortOrder: 'asc' | 'desc';
    };

    const filter: Record<string, unknown> = farmScope(req.user!);
    const term = searchRegex(search);
    if (term) filter.$and = [{ $or: [{ name: term }, { location: term }] }];

    const allowedSorts = ['createdAt', 'name', 'areaInAcres'];
    const sortField = sortBy && allowedSorts.includes(sortBy) ? sortBy : 'createdAt';
    const [items, total] = await Promise.all([
      Farm.find(filter)
        .sort({ [sortField]: sortOrder === 'asc' ? 1 : -1 })
        .skip((page - 1) * limit)
        .limit(limit),
      Farm.countDocuments(filter),
    ]);

    const farmIds = items.map((f) => f._id);
    const plotCounts = await FarmPlot.aggregate([
      { $match: { farmId: { $in: farmIds } } },
      { $group: { _id: '$farmId', count: { $sum: 1 }, avgMoisture: { $avg: '$soilMoisture' }, yieldSum: { $sum: '$estimatedYieldKg' } } },
    ]);
    const statsMap = new Map(plotCounts.map((p) => [p._id.toString(), p]));

    const enriched = items.map((f) => {
      const s = statsMap.get(f._id.toString());
      return {
        ...f.toObject(),
        plotCount: s?.count ?? 0,
        avgSoilMoisture: s ? Number(s.avgMoisture.toFixed(1)) : 0,
        totalEstimatedYieldKg: Math.round(s?.yieldSum ?? 0),
      };
    });

    sendSuccess(res, enriched, 200, { meta: buildPaginationMeta(total, page, limit) });
  })
);

farmRouter.get(
  '/dashboard/summary',
  asyncHandler(async (req, res) => {
    const data = await buildDashboard(req.user!, typeof req.query.farmId === 'string' ? req.query.farmId : undefined);
    sendSuccess(res, data, 200, {
      disclaimer: 'Sensor values, soil health scores, and yield/revenue figures are simulated/illustrative estimates.',
    });
  })
);

farmRouter.post(
  '/',
  validate(createFarmSchema),
  asyncHandler(async (req, res) => {
    const areaInAcres = convertToAcres(req.body.totalArea, req.body.areaUnit, req.body.bighaToAcre);
    const farm = await Farm.create({
      ...req.body,
      ownerId: req.user!.sub,
      areaInAcres,
      assets:
        req.body.assets?.length > 0
          ? req.body.assets
          : [
              { id: 'tank-1', type: 'water_tank', label: 'Main Tank', x: 10, y: 15, capacityLiters: req.body.waterTankCapacityLiters ?? 50000, status: 'online' },
              { id: 'sens-1', type: 'sensor', label: 'Moisture Node A', x: 42, y: 48, sensorType: 'soil_moisture', status: 'online' },
            ],
    });

    // Provision default virtual IoT sensors for the new farm
    await Sensor.insertMany([
      { farmId: farm._id, name: 'Soil Moisture Node A', type: 'soil_moisture', unit: '%', positionX: 35, positionY: 45, minLimit: 18, maxLimit: 88, lastValue: 54 },
      { farmId: farm._id, name: 'Air Temp Station', type: 'air_temperature', unit: '°C', positionX: 60, positionY: 22, minLimit: 8, maxLimit: 43, lastValue: 29 },
      { farmId: farm._id, name: 'Soil pH Probe', type: 'soil_ph', unit: 'pH', positionX: 52, positionY: 65, minLimit: 5.5, maxLimit: 8.2, lastValue: 6.8 },
      { farmId: farm._id, name: 'Tank Level Sensor', type: 'water_tank_level', unit: '%', positionX: 12, positionY: 16, minLimit: 15, maxLimit: 100, lastValue: 74 },
    ]);

    await writeAuditLog(req, 'FARM_CREATE', 'Farm', farm._id.toString(), { name: farm.name });
    sendSuccess(res, farm, 201);
  })
);

farmRouter.get(
  '/:farmId',
  requireFarmAccess('farmId', false),
  asyncHandler(async (req, res) => {
    const farm = req.farmDoc!;
    const [plots, sensors, latestReading, expensesTotal] = await Promise.all([
      FarmPlot.find({ farmId: farm._id }).sort({ createdAt: 1 }),
      Sensor.find({ farmId: farm._id }).sort({ type: 1 }),
      SensorReading.findOne({ farmId: farm._id }).sort({ timestamp: -1 }),
      Expense.aggregate([{ $match: { farmId: farm._id } }, { $group: { _id: null, total: { $sum: '$amount' } } }]),
    ]);
    sendSuccess(res, {
      ...farm.toObject(),
      plots,
      sensors,
      latestReading,
      totalExpensesInr: expensesTotal[0]?.total ?? 0,
    });
  })
);

farmRouter.patch(
  '/:farmId',
  requireFarmAccess('farmId', true),
  validate(updateFarmSchema),
  asyncHandler(async (req, res) => {
    const farm = req.farmDoc!;
    Object.assign(farm, req.body);
    if (req.body.totalArea || req.body.areaUnit || req.body.bighaToAcre) {
      farm.areaInAcres = convertToAcres(farm.totalArea, farm.areaUnit, farm.bighaToAcre);
    }
    await farm.save();
    emitFarmEvent(farm._id.toString(), 'farm:updated', { farmId: farm._id.toString(), updatedAt: new Date().toISOString() });
    sendSuccess(res, farm);
  })
);

farmRouter.delete(
  '/:farmId',
  requireFarmAccess('farmId', true),
  asyncHandler(async (req, res) => {
    const farm = req.farmDoc!;
    assertOwner(farm, req.user!, 'Only the farm owner or admin can delete a farm');
    await deleteFarmCascade([farm._id]);
    await writeAuditLog(req, 'FARM_DELETE', 'Farm', farm._id.toString());
    sendSuccess(res, { deleted: true });
  })
);

// Sharing: only the owner (or an admin) decides who else can see a farm.
farmRouter.get(
  '/:farmId/shares',
  requireFarmAccess('farmId', false),
  asyncHandler(async (req, res) => {
    const farm = req.farmDoc!;
    assertOwner(farm, req.user!);
    const users = await User.find({ _id: { $in: farm.sharedWith.map((s) => s.userId) } });
    sendSuccess(res, farm.sharedWith.map((s) => {
      const u = users.find((x) => x._id.equals(s.userId));
      return { userId: s.userId.toString(), permission: s.permission, name: u?.name, email: u?.email, role: u?.role };
    }));
  })
);

farmRouter.post(
  '/:farmId/shares',
  requireFarmAccess('farmId', false),
  validate(shareFarmSchema),
  asyncHandler(async (req, res) => {
    const farm = req.farmDoc!;
    assertOwner(farm, req.user!);
    const target = await User.findOne({ email: req.body.email, isActive: true });
    if (!target) throw ApiError.notFound('No active account uses that email address');
    if (target._id.equals(farm.ownerId)) throw ApiError.badRequest('The owner already has full access');
    farm.sharedWith = farm.sharedWith.filter((s) => !s.userId.equals(target._id));
    farm.sharedWith.push({ userId: target._id, permission: req.body.permission });
    await farm.save();
    await writeAuditLog(req, 'FARM_SHARE', 'Farm', farm._id.toString(), { permission: req.body.permission });
    sendSuccess(res, { userId: target._id.toString(), permission: req.body.permission }, 201);
  })
);

farmRouter.delete(
  '/:farmId/shares/:userId',
  requireFarmAccess('farmId', false),
  asyncHandler(async (req, res) => {
    const farm = req.farmDoc!;
    assertOwner(farm, req.user!);
    farm.sharedWith = farm.sharedWith.filter((s) => s.userId.toString() !== req.params.userId);
    await farm.save();
    removeFromFarmRoom(req.params.userId, farm._id.toString());
    await writeAuditLog(req, 'FARM_UNSHARE', 'Farm', farm._id.toString());
    sendSuccess(res, { revoked: true });
  })
);

farmRouter.post(
  '/:farmId/refill-tank',
  requireFarmAccess('farmId', true),
  asyncHandler(async (req, res) => {
    const farm = req.farmDoc!;
    farm.currentTankLevelPercent = 100;
    await farm.save();
    emitFarmEvent(farm._id.toString(), 'farm:updated', { farmId: farm._id.toString(), updatedAt: new Date().toISOString() });
    sendSuccess(res, { currentTankLevelPercent: 100 });
  })
);

// Plots nested under /farms/:farmId/plots
farmRouter.get(
  '/:farmId/plots',
  requireFarmAccess('farmId', false),
  asyncHandler(async (req, res) => {
    const plots = await FarmPlot.find({ farmId: req.farmDoc!._id }).sort({ createdAt: 1 });
    sendSuccess(res, plots);
  })
);

farmRouter.post(
  '/:farmId/plots',
  requireFarmAccess('farmId', true),
  validate(createPlotSchema),
  asyncHandler(async (req, res) => {
    const farm = req.farmDoc!;
    const areaInAcres = convertToAcres(req.body.area, req.body.areaUnit ?? farm.areaUnit, farm.bighaToAcre);
    await assertPlotsFit(farm, areaInAcres);
    const cropProfile = findCropProfile(req.body.cropName);
    const soilType = req.body.soilType ?? farm.soilType;
    const irrigationMethod = req.body.irrigationMethod ?? farm.irrigationMethod;

    const yieldRes = estimateYield({
      crop: cropProfile,
      areaAcres: areaInAcres,
      soilType,
      irrigationMethod,
      temperatureC: 28,
      soilMoisture: req.body.soilMoisture ?? 54,
      soilPh: req.body.soilPh ?? 6.8,
      nitrogen: cropProfile.nutrientTarget.n,
      phosphorus: cropProfile.nutrientTarget.p,
      potassium: cropProfile.nutrientTarget.k,
    });

    const plot = await FarmPlot.create({
      farmId: farm._id,
      name: req.body.name,
      cropId: req.body.cropId || null,
      cropName: cropProfile.name,
      area: req.body.area,
      areaUnit: req.body.areaUnit ?? farm.areaUnit,
      areaInAcres,
      soilType,
      irrigationMethod,
      gridX: req.body.gridX,
      gridY: req.body.gridY,
      gridW: req.body.gridW,
      gridH: req.body.gridH,
      plantedDate: req.body.plantedDate ? new Date(req.body.plantedDate) : new Date(),
      soilMoisture: req.body.soilMoisture ?? 54,
      soilPh: req.body.soilPh ?? 6.8,
      growthPercent: 12,
      growthStage: growthStageFromPercent(12),
      estimatedYieldKg: yieldRes.expectedYieldKg,
    });

    await CropCycle.create({
      farmId: farm._id,
      plotId: plot._id,
      cropName: cropProfile.name,
      season: cropProfile.seasons[0] ?? 'kharif',
      startedAt: plot.plantedDate ?? new Date(),
      expectedHarvestAt: new Date(Date.now() + cropProfile.growthDurationDays * 86400000),
      status: 'active',
      currentStage: plot.growthStage,
      growthPercent: plot.growthPercent,
      startPercent: plot.growthPercent,
    });

    emitFarmEvent(farm._id.toString(), 'farm:updated', { farmId: farm._id.toString(), updatedAt: new Date().toISOString() });
    sendSuccess(res, plot, 201);
  })
);

farmRouter.patch(
  '/:farmId/plots/:plotId',
  requireFarmAccess('farmId', true),
  validate(updatePlotSchema),
  asyncHandler(async (req, res) => {
    const farm = req.farmDoc!;
    const plot = await FarmPlot.findOne({ _id: req.params.plotId, farmId: farm._id });
    if (!plot) throw ApiError.notFound('Plot not found');
    await applyPlotUpdate(farm, plot, req.body);
    emitFarmEvent(farm._id.toString(), 'farm:updated', { farmId: farm._id.toString(), updatedAt: new Date().toISOString() });
    sendSuccess(res, plot);
  })
);

farmRouter.delete(
  '/:farmId/plots/:plotId',
  requireFarmAccess('farmId', true),
  asyncHandler(async (req, res) => {
    const plot = await FarmPlot.findOneAndDelete({ _id: req.params.plotId, farmId: req.farmDoc!._id });
    if (!plot) throw ApiError.notFound('Plot not found');
    await Promise.all([
      CropCycle.deleteMany({ plotId: plot._id }),
      IrrigationSchedule.deleteMany({ plotId: plot._id }),
      Sensor.updateMany({ plotId: plot._id }, { $set: { plotId: null } }),
    ]);
    sendSuccess(res, { deleted: true });
  })
);

// Crops catalog
export const cropRouter = Router();

cropRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const season = typeof req.query.season === 'string' ? req.query.season.trim() : '';
    const filter: Record<string, unknown> = {};
    const term = searchRegex(search);
    if (term) filter.$or = [{ name: term }, { scientificName: term }];
    if (season) filter.seasons = season;
    const crops = await Crop.find(filter).sort({ name: 1 });
    sendSuccess(res, crops, 200, {
      disclaimer: 'Agronomic values are illustrative defaults; confirm locally with extension services.',
    });
  })
);

cropRouter.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const crop = await Crop.findById(req.params.id);
    if (!crop) throw ApiError.notFound('Crop not found');
    sendSuccess(res, crop);
  })
);

cropRouter.post(
  '/',
  authenticate,
  authorize('admin'),
  validate(createCropSchema),
  asyncHandler(async (req, res) => {
    const crop = await Crop.create(req.body);
    await refreshCropRegistry();
    await writeAuditLog(req, 'CROP_CREATE', 'Crop', crop._id.toString(), { name: crop.name });
    sendSuccess(res, crop, 201);
  })
);

cropRouter.patch(
  '/:id',
  authenticate,
  authorize('admin'),
  validate(createCropSchema.partial()),
  asyncHandler(async (req, res) => {
    const crop = await Crop.findByIdAndUpdate(req.params.id, { $set: req.body }, { new: true });
    if (!crop) throw ApiError.notFound('Crop not found');
    await refreshCropRegistry();
    await writeAuditLog(req, 'CROP_UPDATE', 'Crop', crop._id.toString());
    sendSuccess(res, crop);
  })
);

cropRouter.delete(
  '/:id',
  authenticate,
  authorize('admin'),
  asyncHandler(async (req, res) => {
    const existing = await Crop.findById(req.params.id);
    if (!existing) throw ApiError.notFound('Crop not found');
    if (await FarmPlot.exists({ cropName: existing.name })) {
      throw ApiError.conflict('This crop is planted on at least one plot and cannot be deleted');
    }
    await existing.deleteOne();
    await refreshCropRegistry();
    await writeAuditLog(req, 'CROP_DELETE', 'Crop', existing._id.toString(), { name: existing.name });
    sendSuccess(res, { deleted: true });
  })
);

// Crop Cycles
export const cropCycleRouter = Router();
cropCycleRouter.use(authenticate);

cropCycleRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const farmId = req.query.farmId as string | undefined;
    if (farmId) {
      await canAccessFarm(farmId, req.user!, false);
      const cycles = await CropCycle.find({ farmId }).sort({ createdAt: -1 });
      return sendSuccess(res, cycles);
    }
    const owned = await Farm.find(farmScope(req.user!)).select('_id');
    const cycles = await CropCycle.find({ farmId: { $in: owned.map((f) => f._id) } }).sort({ createdAt: -1 });
    sendSuccess(res, cycles);
  })
);

cropCycleRouter.post(
  '/:cycleId/advance',
  asyncHandler(async (req, res) => {
    const cycle = await CropCycle.findById(req.params.cycleId);
    if (!cycle) throw ApiError.notFound('Crop cycle not found');
    await canAccessFarm(cycle.farmId.toString(), req.user!, true);
    const delta = Math.max(1, Math.min(20, Number(req.body?.deltaPercent ?? 5)));
    cycle.growthPercent = Math.min(100, Number((cycle.growthPercent + delta).toFixed(1)));
    cycle.currentStage = growthStageFromPercent(cycle.growthPercent);
    if (cycle.growthPercent >= 100) {
      cycle.status = 'harvested';
      cycle.actualHarvestAt = new Date();
    }
    await cycle.save();
    await FarmPlot.findByIdAndUpdate(cycle.plotId, {
      $set: { growthPercent: cycle.growthPercent, growthStage: cycle.currentStage },
    });
    sendSuccess(res, cycle);
  })
);
