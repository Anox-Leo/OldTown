import type { TransferView } from './api';
import { type ErrorKind, isErrorKind, kindOf } from './user-error';

export class OtFailure extends Error {
  constructor(
    readonly kind: ErrorKind,
    message: string,
  ) {
    super(message);
    this.name = 'OtFailure';
  }
}

export function detailOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export function failedWith(error: unknown): Pick<TransferView, 'error' | 'errorKind'> {
  if (error === undefined) return {};
  const kind = kindOf(error);
  return { error: detailOf(error), errorKind: kind === 'internal' ? 'interrupted' : kind };
}

const LEGACY_FILE_ERRORS: readonly [string, ErrorKind][] = [
  ['accès au relais', 'relay_access'],
  ['fichier expiré', 'file_expired'],
];

export function storedKind(kind: unknown, error: string | undefined): ErrorKind | undefined {
  if (isErrorKind(kind)) return kind;
  if (error === undefined) return undefined;
  return LEGACY_FILE_ERRORS.find(([start]) => error.startsWith(start))?.[1] ?? 'interrupted';
}
