import { createSeededRng } from '@farmtwin/simulation-engine';
import type { WeatherMode } from '@farmtwin/shared-types';
import { env } from '../config/env';
import { Farm, WeatherRecord } from '../models';

function buildSimulatedWeather(farmName: string, lat: number) {
  const rng = createSeededRng(`${farmName}-${new Date().toISOString().slice(0, 10)}`);
  const isWarm = lat < 26;
  const temp = Number(((isWarm ? 31 : 25) + (rng() - 0.5) * 6).toFixed(1));
  const humidity = Number((54 + (rng() - 0.5) * 28).toFixed(0));
  const rainProb = Number((rng() * 55).toFixed(0));
  const rainfall = rainProb > 38 ? Number((rng() * 14).toFixed(1)) : 0;
  const wind = Number((7 + rng() * 16).toFixed(1));

  const forecast = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(Date.now() + i * 86400000).toISOString().slice(0, 10);
    const maxC = Number((temp + (rng() - 0.4) * 5).toFixed(1));
    const minC = Number((maxC - 9 - rng() * 3).toFixed(1));
    const rp = Number((rng() * 60).toFixed(0));
    return {
      date: d,
      tempMinC: minC,
      tempMaxC: maxC,
      rainfallMm: rp > 40 ? Number((rng() * 18).toFixed(1)) : 0,
      rainProbabilityPercent: rp,
      humidityPercent: Math.round(45 + rng() * 40),
    };
  });

  return {
    mode: 'simulated' as WeatherMode,
    source: 'FarmTwin Simulated Weather Engine (Fallback/Demo)',
    temperatureC: temp,
    humidityPercent: humidity,
    rainfallMm: rainfall,
    windSpeedKmh: wind,
    rainProbabilityPercent: rainProb,
    heatwaveWarning: temp >= 38,
    forecast,
  };
}

export async function getWeatherForFarm(farmId: string, requestedMode: WeatherMode = 'simulated') {
  const farm = await Farm.findById(farmId);
  if (!farm) throw new Error('Farm not found');

  const lat = farm.coordinates?.lat ?? 22.3;
  const lng = farm.coordinates?.lng ?? 70.8;

  let payload = buildSimulatedWeather(farm.name, lat);

  if (requestedMode === 'real' && env.enableRealWeather) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5000);
      const url = `${env.weatherApiBaseUrl}?latitude=${lat}&longitude=${lng}&current=temperature_2m,relative_humidity_2m,precipitation,wind_speed_10m&daily=temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max&timezone=auto`;
      const resp = await fetch(url, { signal: controller.signal });
      clearTimeout(timeout);

      if (resp.ok) {
        const json = (await resp.json()) as {
          current?: {
            temperature_2m?: number;
            relative_humidity_2m?: number;
            precipitation?: number;
            wind_speed_10m?: number;
          };
          daily?: {
            time?: string[];
            temperature_2m_max?: number[];
            temperature_2m_min?: number[];
            precipitation_sum?: number[];
            precipitation_probability_max?: number[];
          };
        };

        if (json.current) {
          const temp = Number((json.current.temperature_2m ?? 28).toFixed(1));
          const days = json.daily?.time ?? [];
          const forecast = days.slice(0, 7).map((date, idx) => ({
            date,
            tempMinC: Number((json.daily?.temperature_2m_min?.[idx] ?? 20).toFixed(1)),
            tempMaxC: Number((json.daily?.temperature_2m_max?.[idx] ?? 32).toFixed(1)),
            rainfallMm: Number((json.daily?.precipitation_sum?.[idx] ?? 0).toFixed(1)),
            rainProbabilityPercent: Number(json.daily?.precipitation_probability_max?.[idx] ?? 0),
            humidityPercent: Math.round(json.current?.relative_humidity_2m ?? 55),
          }));

          payload = {
            mode: 'real',
            source: 'Open-Meteo Public Weather API',
            temperatureC: temp,
            humidityPercent: Math.round(json.current.relative_humidity_2m ?? 55),
            rainfallMm: Number((json.current.precipitation ?? 0).toFixed(1)),
            windSpeedKmh: Number((json.current.wind_speed_10m ?? 10).toFixed(1)),
            rainProbabilityPercent: forecast[0]?.rainProbabilityPercent ?? 0,
            heatwaveWarning: temp >= 40,
            forecast,
          };
        }
      }
    } catch {
      payload = {
        ...buildSimulatedWeather(farm.name, lat),
        source: 'FarmTwin Simulated Fallback (Open-Meteo unavailable)',
      };
    }
  }

  const record = await WeatherRecord.create({
    farmId: farm._id,
    ...payload,
    recordedAt: new Date(),
  });

  return record;
}
