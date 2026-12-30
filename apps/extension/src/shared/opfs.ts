import type { ByteSource } from '../background/transfer';

async function root(): Promise<FileSystemDirectoryHandle> {
  return navigator.storage.getDirectory();
}

async function parent(path: string, create: boolean): Promise<[FileSystemDirectoryHandle, string]> {
  const parts = path.split('/').filter(Boolean);
  const name = parts.pop();
  if (!name) throw new Error(`chemin invalide : ${path}`);
  let dir = await root();
  for (const p of parts) dir = await dir.getDirectoryHandle(p, { create });
  return [dir, name];
}

export async function fileHandle(path: string, create = false): Promise<FileSystemFileHandle> {
  const [dir, name] = await parent(path, create);
  return dir.getFileHandle(name, { create });
}

export async function readFile(path: string): Promise<File> {
  return (await fileHandle(path)).getFile();
}

export async function writeBlob(
  path: string,
  blob: Blob,
  onProgress?: (done: number, total: number) => void,
): Promise<void> {
  const writable = await (await fileHandle(path, true)).createWritable();
  try {
    const step = 4 << 20;
    for (let offset = 0; offset < blob.size; offset += step) {
      await writable.write(await blob.slice(offset, offset + step).arrayBuffer());
      onProgress?.(Math.min(offset + step, blob.size), blob.size);
    }
    await writable.close();
  } catch (e) {
    await writable.abort().catch(() => undefined);
    throw e;
  }
}

export interface FileSink {
  write(data: Uint8Array): Promise<void>;
  close(): Promise<void>;
  abort(): Promise<void>;
}

export async function create(path: string): Promise<FileSink> {
  const writable = await (await fileHandle(path, true)).createWritable();
  return {
    write: (data) => writable.write(data as Uint8Array<ArrayBuffer>),
    close: () => writable.close(),
    abort: () => writable.abort(),
  };
}

export async function remove(path: string): Promise<void> {
  try {
    const [dir, name] = await parent(path, false);
    await dir.removeEntry(name, { recursive: true });
  } catch (e) {
    if (!(e instanceof DOMException && e.name === 'NotFoundError')) throw e;
  }
}

export async function list(path: string): Promise<string[]> {
  try {
    const parts = path.split('/').filter(Boolean);
    let dir = await root();
    for (const p of parts) dir = await dir.getDirectoryHandle(p);
    const names: string[] = [];
    for await (const name of (dir as unknown as { keys(): AsyncIterable<string> }).keys()) {
      names.push(name);
    }
    return names;
  } catch {
    return [];
  }
}

export async function source(path: string): Promise<ByteSource> {
  const file = await readFile(path);
  return {
    size: file.size,
    read: async (offset, length) =>
      new Uint8Array(await file.slice(offset, offset + length).arrayBuffer()),
  };
}

export async function getChunk(blobId: string, index: number): Promise<Uint8Array | undefined> {
  try {
    return new Uint8Array(await (await readFile(`cache/${blobId}/${index}`)).arrayBuffer());
  } catch (e) {
    if (
      e instanceof DOMException &&
      (e.name === 'NotFoundError' || e.name === 'TypeMismatchError')
    ) {
      return undefined;
    }
    throw e;
  }
}

export async function putChunk(blobId: string, index: number, sealed: Uint8Array): Promise<void> {
  const tmp = `cache/${blobId}/${index}.tmp`;
  await writeBlob(tmp, new Blob([sealed as BlobPart]));
  const handle = (await fileHandle(tmp)) as FileSystemFileHandle & {
    move(name: string): Promise<void>;
  };
  await handle.move(String(index));
}

export function removeCache(blobId: string): Promise<void> {
  return remove(`cache/${blobId}`);
}

export function listCache(): Promise<string[]> {
  return list('cache');
}
