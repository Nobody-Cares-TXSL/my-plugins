export function cached<T>(entries: Map<string, T>, key: string, compute: () => T, limit = 64): T {
  const existing = entries.get(key)
  if (existing !== undefined) return existing
  const value = compute()
  if (entries.size === limit) {
    const oldest = entries.keys().next().value
    if (oldest !== undefined) entries.delete(oldest)
  }
  entries.set(key, value)
  return value
}
