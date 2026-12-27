import { readFileSync } from 'node:fs';
import path from 'node:path';

type Json = string | number | boolean | null | Json[] | { [key: string]: Json };
export type JsonObject = Record<string, Json>;

const app = path.resolve(import.meta.dirname, '..');

function isObject(value: Json | undefined): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function mergePatch(target: JsonObject, patch: JsonObject): JsonObject {
  const merged = { ...target };
  for (const [key, value] of Object.entries(patch)) {
    const before = merged[key];
    if (value === null) delete merged[key];
    else if (isObject(value)) merged[key] = mergePatch(isObject(before) ? before : {}, value);
    else merged[key] = value;
  }
  return merged;
}

function read(name: string): JsonObject {
  return JSON.parse(readFileSync(path.join(app, name), 'utf8')) as JsonObject;
}

export function chromiumManifest(): JsonObject {
  return read('manifest.json');
}

export function firefoxManifest(): JsonObject {
  return mergePatch(chromiumManifest(), read('manifest.firefox.json'));
}
