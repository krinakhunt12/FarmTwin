import { env } from '../config/env';
import { PlatformSettings } from '../models';

export async function getSettings() {
  return PlatformSettings.findOneAndUpdate(
    { key: 'global' },
    { $setOnInsert: { alertCooldownMinutes: env.alertCooldownMinutes } },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );
}
