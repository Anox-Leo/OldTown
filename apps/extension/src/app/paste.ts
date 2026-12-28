function fileName(line: string): string {
  const name = line.split(/[\\/]/).pop() ?? '';
  if (!line.startsWith('file://')) return name;
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
}

export function pastedFiles(data: Pick<DataTransfer, 'files' | 'getData'> | null): File[] {
  const files = [...(data?.files ?? [])];
  const names = files.map((file) => file.name.normalize());
  const lines =
    data
      ?.getData('text/plain')
      .trim()
      .split(/[\r\n]+/) ?? [];
  const named = lines.every((line) => line === '' || names.includes(fileName(line).normalize()));
  return named ? files : [];
}
