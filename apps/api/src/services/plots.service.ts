/** Plot rules shared by the farm routes and version restore/merge. */
import { estimateYield, findCropProfile, growthStageFromPercent } from '@farmtwin/simulation-engine';
import { CropCycle, FarmPlot, type Farm } from '../models';
import { ApiError } from '../utils/http';
import { convertToAcres } from './auth.service';

type FarmDoc = InstanceType<typeof Farm>;
type PlotDoc = InstanceType<typeof FarmPlot>;

/** Plots together cannot be larger than the farm (1% tolerance for unit rounding). */
export async function assertPlotsFit(farm: FarmDoc, areaInAcres: number, excludePlotId?: string) {
  const plots = await FarmPlot.find({ farmId: farm._id });
  const used = plots.filter((p) => p._id.toString() !== excludePlotId).reduce((s, p) => s + p.areaInAcres, 0);
  if (used + areaInAcres > farm.areaInAcres * 1.01) {
    const free = Math.max(0, farm.areaInAcres - used).toFixed(2);
    throw ApiError.badRequest(`Only ${free} acres are still unassigned on this farm`);
  }
}

export async function applyPlotUpdate(farm: FarmDoc, plot: PlotDoc, changes: Record<string, unknown>, checkFit = true) {
  const previousCrop = plot.cropName;
  Object.assign(plot, changes);
  if (changes.area || changes.areaUnit) {
    plot.areaInAcres = convertToAcres(plot.area, plot.areaUnit, farm.bighaToAcre);
    if (checkFit) await assertPlotsFit(farm, plot.areaInAcres, plot._id.toString());
  }
  const cropProfile = findCropProfile(plot.cropName);
  plot.cropName = cropProfile.name;
  if (cropProfile.name !== previousCrop) {
    // A new crop starts its own cycle from sowing.
    plot.growthPercent = 6;
    plot.growthStage = growthStageFromPercent(6);
    plot.plantedDate = new Date();
    await CropCycle.updateMany({ plotId: plot._id, status: 'active' }, { $set: { status: 'harvested' } });
    await CropCycle.create({
      farmId: farm._id, plotId: plot._id, cropName: cropProfile.name, season: cropProfile.seasons[0] ?? 'kharif',
      startedAt: new Date(), expectedHarvestAt: new Date(Date.now() + cropProfile.growthDurationDays * 86400000),
      status: 'active', currentStage: plot.growthStage, growthPercent: 6, startPercent: 6,
    });
  }
  plot.estimatedYieldKg = estimateYield({
    crop: cropProfile,
    areaAcres: plot.areaInAcres,
    soilType: plot.soilType,
    irrigationMethod: plot.irrigationMethod,
    temperatureC: 28,
    soilMoisture: plot.soilMoisture,
    soilPh: plot.soilPh,
    nitrogen: plot.nitrogen,
    phosphorus: plot.phosphorus,
    potassium: plot.potassium,
    growthProgressPercent: plot.growthPercent,
    environmentalStress: plot.stressScore,
  }).expectedYieldKg;
  await plot.save();
  return plot;
}
