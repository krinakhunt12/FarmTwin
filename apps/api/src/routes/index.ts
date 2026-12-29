import { Router } from 'express';
import { authRouter, userRouter } from './auth.routes';
import { cropCycleRouter, cropRouter, farmRouter } from './farm.routes';
import {
  irrigationRouter,
  scenarioRouter,
  sensorReadingRouter,
  sensorRouter,
  simulationRouter,
} from './simulation.routes';
import { budgetRouter, expenseRouter, yieldRouter } from './finance.routes';
import {
  adminRouter,
  knowledgeRouter,
  notificationRouter,
  recommendationRouter,
  reportRouter,
  weatherRouter,
} from './platform.routes';

import { moduleRoutes } from '../modules';

export const apiRouter = Router();
moduleRoutes.forEach(([path, router]) => apiRouter.use(path, router));

apiRouter.use('/auth', authRouter);
apiRouter.use('/users', userRouter);
apiRouter.use('/farms', farmRouter);
apiRouter.use('/crops', cropRouter);
apiRouter.use('/crop-cycles', cropCycleRouter);
apiRouter.use('/sensors', sensorRouter);
apiRouter.use('/sensor-readings', sensorReadingRouter);
apiRouter.use('/simulations', simulationRouter);
apiRouter.use('/scenarios', scenarioRouter);
apiRouter.use('/irrigation', irrigationRouter);
apiRouter.use('/expenses', expenseRouter);
apiRouter.use('/budgets', budgetRouter);
apiRouter.use('/yield-estimates', yieldRouter);
apiRouter.use('/weather', weatherRouter);
apiRouter.use('/recommendations', recommendationRouter);
apiRouter.use('/notifications', notificationRouter);
apiRouter.use('/reports', reportRouter);
apiRouter.use('/knowledge', knowledgeRouter);
apiRouter.use('/admin', adminRouter);
