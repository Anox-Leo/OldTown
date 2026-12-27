export function pastedFiles(data: Pick<DataTransfer, 'files' | 'getData'> | null): File[] {
  const files = [...(data?.files ?? [])];
  const names = files.map((file) => file.name);
  const lines = data?.getData('text/plain').trim().split(/\r?\n/) ?? [];
  const named = lines.every(
    (line) => line === '' || names.includes(line.split(/[\\/]/).pop() ?? ''),
  );
  return named ? files : [];
}
