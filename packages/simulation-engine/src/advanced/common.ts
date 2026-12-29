import { findCropProfile } from '../crops';

export const r1 = (v: number) => Number(v.toFixed(1));
export const r2 = (v: number) => Number(v.toFixed(2));
export const bound = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
export const M2_PER_ACRE = 4046.86;

export function cropCostPerAcre(cropName: string) {
  const c = findCropProfile(cropName);
  return c.estimatedSeedCostPerAcreInr + c.estimatedFertilizerCostPerAcreInr + c.estimatedLabourCostPerAcreInr;
}

export type CropFamily = 'cereal' | 'legume' | 'fibre' | 'oilseed' | 'solanaceae' | 'bulb' | 'spice' | 'cane';
export const CROP_FAMILY: Record<string, CropFamily> = {
  Wheat: 'cereal', Rice: 'cereal', Maize: 'cereal', Bajra: 'cereal', Groundnut: 'legume', Soybean: 'legume', Cotton: 'fibre',
  Castor: 'oilseed', Potato: 'solanaceae', Tomato: 'solanaceae', Chilli: 'solanaceae', Onion: 'bulb', Cumin: 'spice', Sugarcane: 'cane',
};
export const familyOf = (crop: string): CropFamily => CROP_FAMILY[crop] ?? 'cereal';
