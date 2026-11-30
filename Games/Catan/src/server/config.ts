// Configuração do servidor por variáveis de ambiente.
import type { ServerConfig } from './types';

function intEnv(raw: string | undefined, fallback: number, min: number, max: number): number {
  if (raw === undefined || raw.trim() === '') return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min || n > max) return fallback;
  return n;
}

function strList(raw: string | undefined): string[] {
  if (raw === undefined || raw.trim() === '') return [];
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s !== '');
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const nodeEnv = env.NODE_ENV === 'production' ? 'production' : 'development';
  // Hub sonda 8093 (hub/games.json); CATAN_PORT prevalece sobre PORT.
  // Dev segue :3001 porque o script dev:server fixa PORT=3001.
  const rawPort = env.CATAN_PORT ?? env.PORT;
  const origins = [...strList(env.ALLOWED_ORIGIN), ...strList(env.HUB_URL)];
  return {
    nodeEnv,
    port: intEnv(rawPort, 8093, 1, 65535),
    host: env.HOST && env.HOST.trim() !== '' ? env.HOST : '0.0.0.0',
    dbPath: env.DB_PATH && env.DB_PATH.trim() !== '' ? env.DB_PATH : 'db/catan.db',
    allowedOrigins: [...new Set(origins)],
    testHooks: env.CATAN_TEST_HOOKS === '1',
    hubSecret: env.HUB_SECRET && env.HUB_SECRET.trim() !== '' ? env.HUB_SECRET : undefined,
    hubTestHooks: env.HUB_TEST_HOOKS === '1',
  };
}
