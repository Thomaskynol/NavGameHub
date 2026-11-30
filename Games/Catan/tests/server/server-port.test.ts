// LOTE 6 item 17: Hub sonda 8093; CATAN_PORT prevalece sobre PORT.
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/server/config';

describe('porta do servidor (Hub sonda 8093)', () => {
  it('default efetivo é 8093 sem env', () => {
    expect(loadConfig({} as NodeJS.ProcessEnv).port).toBe(8093);
  });
  it('CATAN_PORT prevalece sobre PORT', () => {
    expect(loadConfig({ PORT: '3001', CATAN_PORT: '8099' } as NodeJS.ProcessEnv).port).toBe(8099);
  });
  it('PORT sozinho ainda vale (dev :3001 via script)', () => {
    expect(loadConfig({ PORT: '3001' } as NodeJS.ProcessEnv).port).toBe(3001);
  });
  it('CATAN_PORT sozinho vale', () => {
    expect(loadConfig({ CATAN_PORT: '8093' } as NodeJS.ProcessEnv).port).toBe(8093);
  });
  it('HUB_URL entra nas origens extras junto com ALLOWED_ORIGIN', () => {
    const cfg = loadConfig({ ALLOWED_ORIGIN: 'http://hub:8090', HUB_URL: 'http://192.168.0.10:8090' } as NodeJS.ProcessEnv);
    expect(cfg.allowedOrigins).toContain('http://hub:8090');
    expect(cfg.allowedOrigins).toContain('http://192.168.0.10:8090');
  });
});
