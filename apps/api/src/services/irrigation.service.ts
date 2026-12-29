import { irrigationMoistureGain } from '@farmtwin/simulation-engine';
import type { IrrigationMethod } from '@farmtwin/shared-types';
import { IrrigationLog, type Farm, type FarmPlot } from '../models';
import { emitFarmEvent } from '../sockets';
import { ApiError } from '../utils/http';

/** Draws water from the farm tank and raises one plot's moisture. Never uses more than the tank holds. */
export async function applyIrrigation(opts: {
  farm: InstanceType<typeof Farm>;
  plot: InstanceType<typeof FarmPlot>;
  volumeLiters: number;
  method: IrrigationMethod;
  durationMinutes: number;
  source: 'manual' | 'scheduled' | 'auto';
}) {
  const { farm, plot, method, source } = opts;
  const available = Math.floor((farm.waterTankCapacityLiters * farm.currentTankLevelPercent) / 100);
  if (available < 1) throw ApiError.conflict('The water tank is empty. Refill it before irrigating.');

  const volumeLiters = Math.min(opts.volumeLiters, available);
  const durationMinutes = Math.max(1, Math.round(opts.durationMinutes * (volumeLiters / opts.volumeLiters)));
  const moistureBefore = plot.soilMoisture;
  const moistureAfter = Number(
    Math.min(98, moistureBefore + irrigationMoistureGain(volumeLiters, plot.areaInAcres, method)).toFixed(1)
  );

  plot.soilMoisture = moistureAfter;
  plot.lastIrrigatedAt = new Date();
  await plot.save();

  farm.currentTankLevelPercent = Number(
    Math.max(0, farm.currentTankLevelPercent - (volumeLiters / farm.waterTankCapacityLiters) * 100).toFixed(2)
  );
  await farm.save();

  const log = await IrrigationLog.create({
    farmId: farm._id, plotId: plot._id, method, volumeLiters, durationMinutes, moistureBefore, moistureAfter, source,
  });

  const farmId = farm._id.toString();
  const plotId = plot._id.toString();
  emitFarmEvent(farmId, 'irrigation:started', { farmId, plotId, method, volumeLiters });
  emitFarmEvent(farmId, 'irrigation:completed', { farmId, plotId, volumeLiters, newMoisture: moistureAfter });
  return { log, newMoisture: moistureAfter, newTankLevelPercent: farm.currentTankLevelPercent, volumeLiters };
}
