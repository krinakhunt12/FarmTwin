import { bound, r1, r2 } from './common';

export const SOLAR_ASSUMPTIONS = [
  'Panels follow a sine curve from 06:00 to 18:00 sized to the chosen peak-sun hours, with a 0.75 performance ratio.',
  'Battery round-trip efficiency is 90%; surplus beyond battery capacity is wasted (no grid export).',
  'Costs and tariffs are your inputs; panel degradation, maintenance and finance charges are ignored.',
];

export interface SolarConfig {
  panelKw: number; peakSunHours: number; cloudCoverPercent: number; pumpKw: number; pumpStartHour: number; pumpHours: number;
  batteryKwh: number; gridTariffInr: number; installCostPerKwInr: number; batteryCostPerKwhInr: number; subsidyPercent: number;
}

export function simulateSolar(c: SolarConfig) {
  const dailySun = c.peakSunHours * (1 - (c.cloudCoverPercent / 100) * 0.7);
  const weights = Array.from({ length: 24 }, (_, h) => (h >= 6 && h < 18 ? Math.sin(((h - 6 + 0.5) / 12) * Math.PI) : 0));
  const weightSum = weights.reduce((s, w) => s + w, 0);
  let battery = 0;
  // Two passes so the second day starts with a realistic overnight charge.
  let hours: Array<{ hour: number; solar: number; load: number; battery: number; grid: number }> = [];
  for (let pass = 0; pass < 2; pass++) {
    hours = weights.map((w, hour) => {
      const solar = (c.panelKw * 0.75 * dailySun * w) / weightSum;
      const running = ((hour - c.pumpStartHour + 24) % 24) < c.pumpHours;
      const load = running ? c.pumpKw : 0;
      const surplus = solar - load;
      let grid = 0;
      if (surplus >= 0) battery = bound(battery + surplus * 0.9, 0, c.batteryKwh);
      else {
        const drawn = Math.min(battery, -surplus);
        battery -= drawn;
        grid = -surplus - drawn;
      }
      return { hour, solar: r2(solar), load: r2(load), battery: r2(battery), grid: r2(grid) };
    });
  }
  const sum = (k: 'solar' | 'load' | 'grid') => hours.reduce((s, h) => s + h[k], 0);
  const load = sum('load');
  const grid = sum('grid');
  const capital = (c.panelKw * c.installCostPerKwInr + c.batteryKwh * c.batteryCostPerKwhInr) * (1 - c.subsidyPercent / 100);
  const annualGridOnly = load * 365 * c.gridTariffInr;
  const annualWithSolar = grid * 365 * c.gridTariffInr;
  const saving = annualGridOnly - annualWithSolar;
  return {
    hours, dailyGenerationKwh: r1(sum('solar')), dailyLoadKwh: r1(load), dailyGridKwh: r1(grid),
    renewableSharePercent: load ? Math.round((1 - grid / load) * 100) : 0,
    annualGridOnlyCostInr: Math.round(annualGridOnly), annualWithSolarCostInr: Math.round(annualWithSolar), annualSavingInr: Math.round(saving),
    capitalCostInr: Math.round(capital), paybackYears: saving > 0 ? r1(capital / saving) : null,
  };
}

/** kg CO2e per unit. Illustrative planning defaults; override with published factors for reporting. */
export const DEFAULT_EMISSION_FACTORS = {
  electricity_kwh: 0.72,
  diesel_liter: 2.68,
  fertilizer_kg: 2.5,
  transport_tonne_km: 0.11,
};
export type EmissionSource = keyof typeof DEFAULT_EMISSION_FACTORS;

export function insuranceOutcome(c: { cropValueInr: number; premiumInr: number; coveragePercent: number; deductiblePercent: number }, lossPercent: number) {
  const insured = c.cropValueInr * (c.coveragePercent / 100);
  const loss = c.cropValueInr * (bound(lossPercent, 0, 100) / 100);
  const payout = bound(loss * (c.coveragePercent / 100) - insured * (c.deductiblePercent / 100), 0, insured);
  return {
    lossPercent, lossInr: Math.round(loss), payoutInr: Math.round(payout), uncoveredInr: Math.round(loss - payout),
    netWithInsuranceInr: Math.round(loss - payout + c.premiumInr), netWithoutInsuranceInr: Math.round(loss),
  };
}
