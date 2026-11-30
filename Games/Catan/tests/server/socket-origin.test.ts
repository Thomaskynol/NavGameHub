// LOTE 6 item 18: handshake aceita mesma origem + ALLOWED_ORIGIN/HUB_URL; estranha recusa (sem *).
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { isSocketOriginAllowed } from '../../src/server/http';
import { startHarness, type Harness } from './harness';

const HUB = 'http://hub.local:8090';
const EVIL = 'http://evil:9999';

async function poll(url: string, origin?: string): Promise<{ status: number; body: string }> {
  const res = await fetch(`${url}/socket.io/?EIO=4&transport=polling`, {
    headers: origin ? { Origin: origin } : {},
  });
  return { status: res.status, body: await res.text() };
}

describe('isSocketOriginAllowed (puro)', () => {
  it('sem Origin: aceita (clientes nativos/testes)', () => {
    expect(isSocketOriginAllowed(undefined, 'x:8093', [])).toBe(true);
  });
  it('mesma origem (host+porta) sem lista: aceita', () => {
    expect(isSocketOriginAllowed('http://127.0.0.1:8093', '127.0.0.1:8093', [])).toBe(true);
  });
  it('origem listada (Hub): aceita; estranha: recusa', () => {
    expect(isSocketOriginAllowed(HUB, '127.0.0.1:8093', [HUB])).toBe(true);
    expect(isSocketOriginAllowed(EVIL, '127.0.0.1:8093', [HUB])).toBe(false);
  });
  it('mesma origem continua aceita mesmo com lista (não só a lista)', () => {
    expect(isSocketOriginAllowed('http://127.0.0.1:8093', '127.0.0.1:8093', [HUB])).toBe(true);
  });
  it('origem malformada ou sem host: recusa', () => {
    expect(isSocketOriginAllowed('nota-url', '127.0.0.1:8093', [HUB])).toBe(false);
    expect(isSocketOriginAllowed(EVIL, undefined, [HUB])).toBe(false);
  });
});

describe('handshake real (allowRequest)', () => {
  let h: Harness;
  beforeEach(async () => {
    h = await startHarness({ allowedOrigins: [HUB] });
  });
  afterEach(async () => {
    await h.close();
  });

  it('origem do Hub: 200 com pacote open; estranha: 403', async () => {
    const ok = await poll(h.url, HUB);
    expect(ok.status).toBe(200);
    expect(ok.body.startsWith('0{')).toBe(true);
    const denied = await poll(h.url, EVIL);
    expect(denied.status).toBe(403);
  });

  it('mesma origem e sem Origin seguem aceitos', async () => {
    const same = await poll(h.url, h.url);
    expect(same.status).toBe(200);
    const native = await poll(h.url);
    expect(native.status).toBe(200);
  });
});
