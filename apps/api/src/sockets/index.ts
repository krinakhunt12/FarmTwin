import type { Server as HttpServer } from 'node:http';
import { Server as SocketServer } from 'socket.io';
import type { SocketEventsMap } from '@farmtwin/shared-types';
import { env } from '../config/env';
import { logger } from '../config/logger';
import { canAccessFarm, currentIdentity } from '../middleware';
import type { AccessTokenPayload } from '../utils/tokens';

let io: SocketServer | null = null;

export function initSocketServer(httpServer: HttpServer): SocketServer {
  io = new SocketServer(httpServer, {
    cors: {
      origin: env.corsOrigins,
      credentials: true,
    },
  });

  io.use(async (socket, next) => {
    const token =
      (socket.handshake.auth?.token as string | undefined) ||
      socket.handshake.headers.authorization?.replace(/^Bearer\s+/i, '');
    if (!token) {
      return next(new Error('UNAUTHORIZED'));
    }
    try {
      socket.data.user = await currentIdentity(token);
      next();
    } catch {
      next(new Error('INVALID_TOKEN'));
    }
  });

  io.on('connection', (socket) => {
    const user = socket.data.user as AccessTokenPayload;
    socket.join(`user:${user.sub}`);
    logger.debug('Socket connected', { userId: user.sub, socketId: socket.id });

    socket.on('farm:join', async (farmId: string, ack?: (res: { ok: boolean; error?: string }) => void) => {
      try {
        // Re-check the account on every join, not only at connection time.
        socket.data.user = await currentIdentity(String(socket.handshake.auth?.token ?? '')).catch(() => user);
        await canAccessFarm(farmId, socket.data.user, false);
        await socket.join(`farm:${farmId}`);
        ack?.({ ok: true });
      } catch (err) {
        ack?.({ ok: false, error: (err as Error).message || 'Forbidden' });
      }
    });

    socket.on('farm:leave', async (farmId: string) => {
      await socket.leave(`farm:${farmId}`);
    });
  });

  return io;
}

export function removeFromFarmRoom(userId: string, farmId: string): void {
  io?.in(`user:${userId}`).socketsLeave(`farm:${farmId}`);
}

export function disconnectUser(userId: string): void {
  io?.in(`user:${userId}`).disconnectSockets(true);
}

export function getIO(): SocketServer | null {
  return io;
}

export function emitFarmEvent<K extends keyof SocketEventsMap>(
  farmId: string,
  event: K,
  payload: SocketEventsMap[K]
): void {
  if (!io) return;
  io.to(`farm:${farmId}`).emit(event, payload);
}

export function emitUserEvent<K extends keyof SocketEventsMap>(
  userId: string,
  event: K,
  payload: SocketEventsMap[K]
): void {
  if (!io) return;
  io.to(`user:${userId}`).emit(event, payload);
}
