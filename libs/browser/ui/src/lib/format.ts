const UNITS = ['bytes', 'KB', 'MB', 'GB', 'TB'];

/** "1.5 MB". Null, for a size the platform doesn't tell, reads as "Unknown". */
export function formatBytes(bytes: number | null): string {
  if (bytes === null) return 'Unknown';
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < UNITS.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${unit === 0 ? value : value.toFixed(1)} ${UNITS[unit]}`;
}

/** A name for a file the app writes: "my-app-2026-01-31.export". */
export function exportFileName(appName: string, now: Date): string {
  const slug = appName.toLowerCase().replaceAll(/[^a-z0-9]+/g, '-').replaceAll(/^-|-$/g, '') || 'app';
  return `${slug}-${now.toISOString().slice(0, 10)}.export`;
}
