import http from 'node:http';
import { createApp } from './app';
import { connectDatabase, disconnectDatabase } from './config/db';
import { env } from './config/env';
import { logger } from './config/logger';
import { startScheduledJobs, stopScheduledJobs } from './jobs/scheduler';
import { Crop } from './models';
import { runDemoSeedIfEmpty } from './seed/seed';
import { seedCropCatalog } from './services/crops.service';
import { resumeSimulations, stopAllSimulations } from './simulation/manager';
import { initSocketServer } from './sockets';
import { startAutomationJobs, stopAutomationJobs } from './modules/automation';

async function bootstrap() {
  await connectDatabase();

  const fresh = (await Crop.countDocuments()) === 0;
  await seedCropCatalog();
  // Demo accounts and sample farms are only loaded into an empty database, and only when allowed.
  if (fresh && env.seedDemo) {
    logger.info('Empty database detected — seeding FarmTwin Gujarat demo dataset...');
    await runDemoSeedIfEmpty();
  }

  const app = createApp();
  const server = http.createServer(app);
  initSocketServer(server);
  startScheduledJobs();
  startAutomationJobs();
  await resumeSimulations();

  server.listen(env.port, () => {
    logger.info(`FarmTwin API running on http://localhost:${env.port}${env.apiPrefix}`);
    logger.info(`OpenAPI docs at http://localhost:${env.port}/api/docs`);
  });

  const shutdown = async (signal: string) => {
    logger.info(`Received ${signal}, shutting down gracefully...`);
    stopAllSimulations();
    stopScheduledJobs();
    stopAutomationJobs();
    server.close();
    await disconnectDatabase();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

bootstrap().catch((err) => {
  logger.error('Failed to start FarmTwin API', { err: String(err) });
  process.exit(1);
});
