type LogLevel = 'info' | 'warn' | 'error' | 'debug';

const recent: Array<Record<string, unknown>> = [];
export function getRecentLogs(): Array<Record<string, unknown>> {
  return [...recent].reverse();
}

function writeLog(level: LogLevel, message: string, meta?: Record<string, unknown>): void {
  const entry = {
    ts: new Date().toISOString(),
    level,
    msg: message,
    ...(meta ?? {}),
  };
  if (level !== 'debug') {
    recent.push(entry);
    if (recent.length > 200) recent.shift();
  }
  const line = JSON.stringify(entry);
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.log(line);
}

export const logger = {
  info: (msg: string, meta?: Record<string, unknown>) => writeLog('info', msg, meta),
  warn: (msg: string, meta?: Record<string, unknown>) => writeLog('warn', msg, meta),
  error: (msg: string, meta?: Record<string, unknown>) => writeLog('error', msg, meta),
  debug: (msg: string, meta?: Record<string, unknown>) => {
    if (process.env.NODE_ENV !== 'production') writeLog('debug', msg, meta);
  },
};
