import mongoose from 'mongoose';
import { env } from './env';
import { logger } from './logger';

let memoryServerInstance: { getUri: () => string; stop: () => Promise<boolean> } | null = null;

export async function connectDatabase(overrideUri?: string): Promise<void> {
  if (mongoose.connection.readyState === 1) return;

  let uri = overrideUri ?? env.mongoUri;

  if (!overrideUri && env.useMemoryDb) {
    const { MongoMemoryServer } = await import('mongodb-memory-server');
    memoryServerInstance = await MongoMemoryServer.create();
    uri = memoryServerInstance.getUri();
    logger.info('Connected using in-memory MongoDB server (demo/dev mode)');
  }

  mongoose.set('strictQuery', true);
  await mongoose.connect(uri, {
    maxPoolSize: 20,
    serverSelectionTimeoutMS: 8000,
  });

  logger.info(`MongoDB connected: ${mongoose.connection.host}/${mongoose.connection.name}`);
}

export async function disconnectDatabase(): Promise<void> {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
  if (memoryServerInstance) {
    await memoryServerInstance.stop();
    memoryServerInstance = null;
  }
}

export function isUsingMemoryDb(): boolean {
  return memoryServerInstance !== null;
}
