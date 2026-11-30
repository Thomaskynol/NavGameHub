// Recuperação de sessão no cliente: comando de re-bind (reconnect) e
// preservação do recoveryCode ao sair (leave sem apagar o rejoin).
import { beforeAll, describe, expect, it } from 'vitest';
import {
  buildResumeBindCommand,
  deactivateActiveSession,
  loadActiveSession,
  loadSession,
  saveSession,
  type StoredSession,
} from '../../src/client/session';

const SESS: StoredSession = { roomCode: 'ABCDE', roomName: 'Sala', playerId: 'p1', recoveryCode: 'rec-123-xyz' };

function stubSessionStorage(): void {
  const store = new Map<string, string>();
  Object.defineProperty(globalThis, 'sessionStorage', {
    value: {
      getItem: (k: string): string | null => store.get(k) ?? null,
      setItem: (k: string, v: string): void => {
        store.set(k, String(v));
      },
      removeItem: (k: string): void => {
        store.delete(k);
      },
      clear: (): void => {
        store.clear();
      },
    },
    configurable: true,
    writable: true,
  });
}

beforeAll(() => {
  stubSessionStorage();
});

describe('buildResumeBindCommand', () => {
  it('gera bind_session resume com os códigos guardados (re-bind no reconnect)', () => {
    expect(buildResumeBindCommand(SESS)).toEqual({
      type: 'bind_session',
      code: 'ABCDE',
      recoveryCode: 'rec-123-xyz',
      mode: 'resume',
    });
  });
});

describe('deactivateActiveSession', () => {
  it('limpa o ponteiro ativo mas preserva o recovery da sala para rejoin', () => {
    saveSession(SESS);
    const kept = deactivateActiveSession();
    expect(kept?.recoveryCode).toBe('rec-123-xyz');
    expect(loadActiveSession()).toBeNull();
    expect(loadSession('ABCDE')?.recoveryCode).toBe('rec-123-xyz');
  });
});
