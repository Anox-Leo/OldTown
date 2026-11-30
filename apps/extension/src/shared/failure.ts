import { type ErrorKind, isErrorKind } from './user-error';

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

const LEGACY_FILE_ERRORS: readonly [string, ErrorKind][] = [
  ['accès au relais', 'relay_access'],
  ['fichier expiré', 'file_expired'],
];

export function storedKind(kind: unknown, error: string | undefined): ErrorKind | undefined {
  if (isErrorKind(kind)) return kind;
  if (error === undefined) return undefined;
  return LEGACY_FILE_ERRORS.find(([start]) => error.startsWith(start))?.[1] ?? 'interrupted';
}
