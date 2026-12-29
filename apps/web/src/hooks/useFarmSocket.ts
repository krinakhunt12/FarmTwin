import { useEffect, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import { useAuthStore } from '../stores/authStore';

const SOCKET_URL = import.meta.env.VITE_SOCKET_URL || window.location.origin;

const EVENTS = [
  'sensor:updated', 'simulation:started', 'simulation:paused', 'simulation:completed', 'crop:growth-updated',
  'irrigation:started', 'irrigation:completed', 'alert:created', 'recommendation:created', 'farm:updated',
];

let socket: Socket | null = null;

export function useFarmSocket(farmId: string | null | undefined, onEvent?: (event: string, payload: unknown) => void) {
  const signedIn = useAuthStore((s) => s.isAuthenticated);
  const [connected, setConnected] = useState(false);
  // Kept in a ref so a new callback identity does not rejoin the room on every render.
  const handler = useRef(onEvent);
  handler.current = onEvent;

  useEffect(() => {
    if (!signedIn) {
      socket?.disconnect();
      socket = null;
      return;
    }
    // The auth callback reads the current token on every (re)connection.
    socket ??= io(SOCKET_URL, {
      auth: (cb) => cb({ token: useAuthStore.getState().accessToken }),
      transports: ['websocket', 'polling'],
    });
    const s = socket;
    const join = () => {
      setConnected(true);
      if (farmId) s.emit('farm:join', farmId);
    };
    const drop = () => setConnected(false);
    s.on('connect', join);
    s.on('disconnect', drop);
    if (s.connected) join();
    else s.connect();

    const listeners = EVENTS.map((ev) => {
      const fn = (payload: unknown) => handler.current?.(ev, payload);
      s.on(ev, fn);
      return [ev, fn] as const;
    });

    return () => {
      if (farmId) s.emit('farm:leave', farmId);
      s.off('connect', join);
      s.off('disconnect', drop);
      listeners.forEach(([ev, fn]) => s.off(ev, fn));
    };
  }, [signedIn, farmId]);

  return { connected };
}
