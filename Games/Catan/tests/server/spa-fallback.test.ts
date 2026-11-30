// LOTE 6 item 16: fallback SPA nunca responde index.html para /socket.io (e /health).
// O engine.io intercepta /socket.io antes do Express no stack completo; este teste
// cobre a camada Express pura (sem Socket.IO anexado): o fallback não pode depender
// daquela interceptação para não vazar HTML no polling.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { attachSpaFallback, buildExpress, shouldSkipSpaFallback } from '../../src/server/http';
import type { ServerConfig } from '../../src/server/types';

function prodConfig(): ServerConfig {
  return { nodeEnv: 'production', port: 0, host: '127.0.0.1', dbPath: ':memory:', allowedOrigins: [], testHooks: false };
}

describe('SPA fallback (produção)', () => {
  let server: Server;
  let base = '';

  beforeAll(
    () =>
      new Promise<void>((resolve) => {
        const cfg = prodConfig();
        const app = buildExpress(cfg);
        attachSpaFallback(app, cfg);
        server = app.listen(0, '127.0.0.1', () => {
          base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
          resolve();
        });
      }),
  );

  afterAll(
    () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
      }),
  );

  it('polling /socket.io não recebe index.html', async () => {
    const res = await fetch(`${base}/socket.io/?EIO=4&transport=polling`);
    const body = await res.text();
    expect(res.status).toBe(404);
    expect(body).not.toContain('id="root"'); // não é o index.html do SPA
  });

  it('/health segue JSON (não cai no fallback)', async () => {
    const res = await fetch(`${base}/health`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  it('rota SPA qualquer segue index.html', async () => {
    const res = await fetch(`${base}/mesa/abc`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type') ?? '').toContain('text/html');
  });

  it('shouldSkipSpaFallback: transporte/estado fora, SPA dentro', () => {
    expect(shouldSkipSpaFallback('/socket.io/')).toBe(true);
    expect(shouldSkipSpaFallback('/socket.io')).toBe(true);
    expect(shouldSkipSpaFallback('/health')).toBe(true);
    expect(shouldSkipSpaFallback('/__hub/state')).toBe(true);
    expect(shouldSkipSpaFallback('/mesa/abc')).toBe(false);
    expect(shouldSkipSpaFallback('/')).toBe(false);
  });
});
