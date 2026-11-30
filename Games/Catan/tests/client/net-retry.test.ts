// Idempotência no retry: requestId estável por comando lógico.
// Um timeout de rede seguido de reenvio automático deve reutilizar o MESMO
// requestId (o servidor dedup por (requestId,playerId) aplica 1x); um comando
// novo intencional gera um id novo.
import { describe, expect, it } from 'vitest';
import type { CommandResponse, GameCommand } from '../../src/shared/protocol';
import { emitGameCommand, type CatanSocket } from '../../src/client/net';

interface SentEnvelope {
  requestId: string;
  baseVersion: number | undefined;
  payload: GameCommand;
}

type EmitStep = (env: SentEnvelope, cb: (err: Error | null, res?: CommandResponse) => void) => void;

function timeoutStep(): EmitStep {
  return (_env, cb) => {
    cb(new Error('timeout'));
  };
}

function successStep(version: number): EmitStep {
  return (env, cb) => {
    cb(null, { ok: true, requestId: env.requestId, version });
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

describe('requestId estável no retry', () => {
  it('timeout no 1º envio => reenvio automático com o MESMO requestId e sucesso', async () => {
    const { socket, sent } = makeSocket([timeoutStep(), successStep(1)]);
    const res = await emitGameCommand(socket, CMD, 0);
    expect(res.ok).toBe(true);
    expect(sent.length).toBe(2);
    expect(sent[0].requestId).toBeTruthy();
    expect(sent[1].requestId).toBe(sent[0].requestId);
    expect(sent[1].payload).toEqual(CMD);
  });

  it('falha de transporte persistente => rejeita após os retries, sempre com o mesmo id', async () => {
    const { socket, sent } = makeSocket([timeoutStep(), timeoutStep(), timeoutStep()]);
    await expect(emitGameCommand(socket, CMD, 0)).rejects.toThrow('timeout');
    expect(sent.length).toBeGreaterThanOrEqual(2);
    for (const env of sent) expect(env.requestId).toBe(sent[0].requestId);
  });

  it('comando novo intencional => requestId novo (sem reaproveitar o anterior)', async () => {
    const { socket, sent } = makeSocket([successStep(1), successStep(2)]);
    await emitGameCommand(socket, CMD, 0);
    await emitGameCommand(socket, CMD, 1);
    expect(sent.length).toBe(2);
    expect(sent[0].requestId).not.toBe(sent[1].requestId);
  });

  it('requestId explícito é preservado no reenvio (reclick do mesmo comando)', async () => {
    const { socket, sent } = makeSocket([timeoutStep(), successStep(1)]);
    const res = await emitGameCommand(socket, CMD, 0, { requestId: 'req-fixo-123' });
    expect(res.ok).toBe(true);
    expect(sent.length).toBe(2);
    expect(sent[0].requestId).toBe('req-fixo-123');
    expect(sent[1].requestId).toBe('req-fixo-123');
  });
});
