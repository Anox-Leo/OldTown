import { beforeAll, describe, expect, it } from 'vitest';

import { RelayError } from '../src/background/client';
import { checkServerUrl } from '../src/background/frames';
import { OtFailure, storedKind } from '../src/shared/failure';
import { CORE_KINDS, kindOf } from '../src/shared/user-error';
import { errorKinds, httpErrorKind, parseJoin, relayErrorKind } from '../src/wasm/ot_wasm.js';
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

describe('sorte portée jusqu’à la popup', () => {
  it('un refus HTTP du relais a la sorte que lui donne le cœur', () => {
    expect(httpErrorKind('quota_exceeded')).toBe('quota');
    expect(httpErrorKind('too_large')).toBe('too_large');
    expect(httpErrorKind('not_found')).toBe('file_expired');
    expect(httpErrorKind('')).toBe('internal');
  });

  it('un refus du relais et une erreur du service worker se lisent par kindOf', () => {
    expect(kindOf(new RelayError('not_allowed', 'hors réseau'))).toBe('not_linked');
    expect(kindOf(new OtFailure('relay_access', 'accès'))).toBe('relay_access');
    expect(kindOf(new Error('texte seul'))).toBe('internal');
    let caught: unknown;
    try {
      checkServerUrl('http://relais');
    } catch (e) {
      caught = e;
    }
    expect(kindOf(caught)).toBe('bad_url');
  });

  it('un fichier rangé avant J4 retrouve sa sorte d’après son texte', () => {
    expect(storedKind('quota', 'peu importe')).toBe('quota');
    expect(storedKind(undefined, 'accès au relais pas encore autorisé : …')).toBe('relay_access');
    expect(storedKind(undefined, 'fichier expiré : il n’est plus sur le relais')).toBe(
      'file_expired',
    );
    expect(storedKind(undefined, 'réception impossible : morceau 3 altéré')).toBe('interrupted');
    expect(storedKind(undefined, undefined)).toBeUndefined();
  });
});
