// STALE_VERSION com retry automático: comando com versão defasada deve ser
// reenviado UMA vez com a versão nova do servidor (mesmo requestId) e ter
// sucesso sem clique manual; guarda anti-loop limita os reenvios.
import { describe, expect, it } from 'vitest';
import type { CommandResponse, GameCommand } from '../../src/shared/protocol';
import { emitGameCommand, type CatanSocket } from '../../src/client/net';

interface SentEnvelope {
  requestId: string;
  baseVersion: number | undefined;
  payload: GameCommand;
}

type EmitStep = (env: SentEnvelope, cb: (err: Error | null, res?: CommandResponse) => void) => void;

function staleStep(serverVersion: number): EmitStep {
  return (env, cb) => {
    cb(null, {
      ok: false,
      requestId: env.requestId,
      error: { code: 'STALE_VERSION', message: 'Estado desatualizado.' },
      version: serverVersion,
    });
  };
}

function successStep(version: number): EmitStep {
  return (env, cb) => {
    cb(null, { ok: true, requestId: env.requestId, version });
  };
}

function ruleErrorStep(): EmitStep {
  return (env, cb) => {
    cb(null, {
      ok: false,
      requestId: env.requestId,
      error: { code: 'NOT_YOUR_TURN', message: 'Não é a sua vez.' },
      version: 3,
    });
  };
}

function makeSocket(script: EmitStep[]): { socket: CatanSocket; sent: SentEnvelope[] } {
  const sent: SentEnvelope[] = [];
  let n = 0;
  const socket = {
    connected: true,
    timeout: (_ms: number) => ({
      emit: (_ev: string, env: SentEnvelope, cb: (err: Error | null, res?: CommandResponse) => void) => {
        sent.push(env);
        const step = script[Math.min(n, script.length - 1)];
        n += 1;
        step(env, cb);
      },
    }),
  };
  return { socket: socket as unknown as CatanSocket, sent };
}

const CMD: GameCommand = { type: 'roll_dice' };

describe('STALE_VERSION com retry automático', () => {
  it('versão defasada => reenvio automático com a versão nova e sucesso', async () => {
    const { socket, sent } = makeSocket([staleStep(5), successStep(6)]);
    const res = await emitGameCommand(socket, CMD, 3);
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.version).toBe(6);
    expect(sent.length).toBe(2);
    expect(sent[0].baseVersion).toBe(3);
    expect(sent[1].baseVersion).toBe(5);
    expect(sent[1].requestId).toBe(sent[0].requestId);
  });

  it('anti-loop: STALE persistente resolve com o último erro (no máx 1 reenvio)', async () => {
    const { socket, sent } = makeSocket([staleStep(6)]);
    const res = await emitGameCommand(socket, CMD, 3);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe('STALE_VERSION');
    expect(sent.length).toBe(2);
  });

  it('erro de regra não-STALE não é reenviado', async () => {
    const { socket, sent } = makeSocket([ruleErrorStep()]);
    const res = await emitGameCommand(socket, CMD, 3);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe('NOT_YOUR_TURN');
    expect(sent.length).toBe(1);
  });
});
