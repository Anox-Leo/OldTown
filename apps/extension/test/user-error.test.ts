import { beforeAll, describe, expect, it } from 'vitest';

import { CORE_KINDS, kindOf } from '../src/shared/user-error';
import { errorKinds, parseJoin, relayErrorKind } from '../src/wasm/ot_wasm.js';
import { loadWasm } from './support';

beforeAll(loadWasm);

describe('sortes du cœur', () => {
  it('la liste TypeScript est celle de Rust', () => {
    expect(errorKinds()).toEqual([...CORE_KINDS]);
  });

  it('un code du relais a la sorte que lui donne le cœur', () => {
    expect(relayErrorKind('not_allowed')).toBe('not_linked');
    expect(relayErrorKind('user_revoked')).toBe('user_revoked');
    expect(relayErrorKind('pairing_invalid')).toBe('code_expired');
    expect(relayErrorKind('inconnu')).toBe('internal');
  });

  it('une erreur du WebAssembly est une Error avec sa sorte', () => {
    let caught: unknown;
    try {
      parseJoin('ot1-court');
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(Error);
    expect(kindOf(caught)).toBe('bad_code');
    expect((caught as Error).message).not.toBe('');
  });
});
