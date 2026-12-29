import { DEFAULT_CROPS, setCropRegistry } from '@farmtwin/simulation-engine';
import type { CropSuitabilityProfile } from '@farmtwin/shared-types';
import { Crop } from '../models';

/** Makes database-managed crop profiles the ones every calculation uses. */
export async function refreshCropRegistry(): Promise<void> {
  const docs = await Crop.find().lean();
  setCropRegistry(docs as unknown as CropSuitabilityProfile[]);
}

export async function seedCropCatalog(): Promise<void> {
  for (const crop of DEFAULT_CROPS) {
    await Crop.updateOne({ name: crop.name }, { $setOnInsert: crop }, { upsert: true });
  }
  await refreshCropRegistry();
}
