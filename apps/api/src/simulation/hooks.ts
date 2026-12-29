/** Modules register work to run after each simulation step, without the engine loop importing them. */
import type { SensorReadingSnapshot } from '@farmtwin/shared-types';

export type TickHook = (context: { farmId: string; simDay: number; previousSimDay: number; reading: SensorReadingSnapshot }) => Promise<void>;
export const tickHooks: TickHook[] = [];
