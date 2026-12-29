import type { Router } from 'express';
import { analyticsRoutes } from './analytics';
import { assistantRoutes } from './assistant';
import { automationRoutes } from './automation';
import { communityRouter } from './community';
import { geoRouter } from './geo';
import { learningRouter } from './learning';
import { marketplaceRouter } from './marketplace';
import { marketRoutes } from './market';
import { sharingRoutes } from './sharing';
import { syncRouter } from './sync';
import { timelineRouter, versionRouter } from './history';
import { operationsRoutes } from './operations';
import { simulationModuleRoutes } from './simulations';

export const moduleRoutes: Array<[string, Router]> = [
  ...operationsRoutes, ...simulationModuleRoutes, ...analyticsRoutes, ...marketRoutes, ...sharingRoutes, ['/geo-features', geoRouter], ['/sync', syncRouter], ['/community', communityRouter], ['/marketplace', marketplaceRouter], ['/learning', learningRouter], ...assistantRoutes, ...automationRoutes, ['/timeline', timelineRouter], ['/versions', versionRouter],
];
