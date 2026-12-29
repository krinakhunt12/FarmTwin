import express from 'express';
import mongoose from 'mongoose';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import swaggerUi from 'swagger-ui-express';
import { env } from './config/env';
import { swaggerSpec } from './config/swagger';
import {
  apiLimiter,
  ensureUploadDir,
  errorHandler,
  noSqlSanitizer,
  notFoundHandler,
} from './middleware';
import { apiRouter } from './routes';

export function createApp() {
  const app = express();
  app.set('trust proxy', 1);

  ensureUploadDir();

  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    })
  );

  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin || env.corsOrigins.includes(origin)) {
          callback(null, true);
        } else {
          callback(null, false);
        }
      },
      credentials: true,
    })
  );

  app.use(cookieParser());
  app.use(express.json({ limit: '2mb', verify: (req, _res, buf) => { (req as unknown as { rawBody: Buffer }).rawBody = buf; } }));
  app.use(express.urlencoded({ extended: true, limit: '2mb' }));
  app.use(noSqlSanitizer);

  // Health check
  app.get('/health', (_req, res) => {
    const database = mongoose.connection.readyState === 1 ? 'up' : 'down';
    res.status(database === 'up' ? 200 : 503).json({
      success: database === 'up',
      database,
      service: 'farmtwin-api',
      version: '1.0.0',
      timestamp: new Date().toISOString(),
    });
  });

  // Swagger OpenAPI documentation
  app.use('/api/docs', swaggerUi.serve, swaggerUi.setup(swaggerSpec));
  app.get('/api/docs.json', (_req, res) => res.json(swaggerSpec));

  // Rate-limited versioned REST API
  app.use(env.apiPrefix, apiLimiter, apiRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
