// Keep the last moment while scrubbing, but never paint it on a different study.
export function sameSunContext(a: string, b: string): boolean {
  const prefix = (key: string) => key.slice(0, key.lastIndexOf('|'));
  return !!a && !!b && prefix(a) === prefix(b);
}
