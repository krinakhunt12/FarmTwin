import dotenv from 'dotenv';
import path from 'node:path';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });
dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });

const isProduction = process.env.NODE_ENV === 'production';

function secret(name: string, devDefault: string): string {
  const value = process.env[name];
  if (isProduction && (!value || value.length < 32 || /^(change-me|replace-with)/i.test(value))) {
    throw new Error(`${name} must be set to a random string of at least 32 characters in production`);
  }
  return value ?? devDefault;
}

export const env = {
  nodeEnv: process.env.NODE_ENV ?? 'development',
  isProd: process.env.NODE_ENV === 'production',
  isTest: process.env.NODE_ENV === 'test',
  port: Number(process.env.PORT ?? 5000),
  apiPrefix: process.env.API_PREFIX ?? '/api/v1',
  mongoUri: process.env.MONGODB_URI ?? 'mongodb://localhost:27017/farmtwin',
  useMemoryDb: process.env.USE_MEMORY_DB === 'true',
  jwtAccessSecret: secret('JWT_ACCESS_SECRET', 'farmtwin-dev-access-secret-change-in-production-32ch'),
  jwtRefreshSecret: secret('JWT_REFRESH_SECRET', 'farmtwin-dev-refresh-secret-change-in-production-32ch'),
  jwtAccessExpiresIn: process.env.JWT_ACCESS_EXPIRES_IN ?? '15m',
  jwtRefreshExpiresIn: process.env.JWT_REFRESH_EXPIRES_IN ?? '7d',
  cookieSecure: process.env.COOKIE_SECURE === 'true',
  cookieSameSite: (process.env.COOKIE_SAME_SITE ?? 'lax') as 'lax' | 'strict' | 'none',
  clientUrl: process.env.CLIENT_URL ?? 'http://localhost:5173',
  corsOrigins: (process.env.CORS_ORIGINS ?? 'http://localhost:5173,http://localhost:4173,http://127.0.0.1:5173')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  // Demo accounts share a public password, so production must opt in explicitly.
  seedDemo: process.env.SEED_DEMO === 'true' || (!isProduction && process.env.SEED_DEMO !== 'false'),
  // Returns verification/reset tokens in API responses. Local demos only.
  exposeDevTokens: !isProduction && (process.env.EXPOSE_DEV_TOKENS === 'true' || process.env.USE_MEMORY_DB === 'true'),
  smtpUrl: process.env.SMTP_URL ?? '',
  mailFrom: process.env.MAIL_FROM ?? 'FarmTwin <no-reply@farmtwin.local>',
  weatherApiBaseUrl: process.env.WEATHER_API_BASE_URL ?? 'https://api.open-meteo.com/v1/forecast',
  enableRealWeather: process.env.ENABLE_REAL_WEATHER !== 'false',
  simulationDefaultIntervalMs: Number(process.env.SIMULATION_DEFAULT_INTERVAL_MS ?? 8000),
  retentionDays: Number(process.env.SIMULATION_MAX_READINGS_RETENTION_DAYS ?? 90),
  alertCooldownMinutes: Number(process.env.ALERT_COOLDOWN_MINUTES ?? 30),
  maxUploadMb: Number(process.env.MAX_UPLOAD_MB ?? 5),
  uploadDir: process.env.UPLOAD_DIR ?? path.resolve(process.cwd(), 'uploads'),
};

/** Optional integrations. Each feature works without them and says when one is missing. */
export const integrations = {
  llmProvider: (process.env.LLM_PROVIDER ?? '') as '' | 'openrouter' | 'gemini' | 'local',
  llmModel: process.env.LLM_MODEL ?? '',
  llmApiKey: process.env.LLM_API_KEY ?? '',
  llmBaseUrl: process.env.LLM_BASE_URL ?? '',
  diseaseInferenceUrl: process.env.DISEASE_INFERENCE_URL ?? '',
  diseaseInferenceKey: process.env.DISEASE_INFERENCE_KEY ?? '',
  dataGovApiKey: process.env.DATA_GOV_API_KEY ?? '',
  geocoderUrl: process.env.GEOCODER_URL ?? 'https://nominatim.openstreetmap.org/search',
  razorpayKeyId: process.env.RAZORPAY_KEY_ID ?? '',
  razorpayKeySecret: process.env.RAZORPAY_KEY_SECRET ?? '',
  razorpayWebhookSecret: process.env.RAZORPAY_WEBHOOK_SECRET ?? '',
};
export const dataGovResourceId = () => process.env.DATA_GOV_RESOURCE_ID ?? '';
