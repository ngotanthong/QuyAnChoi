const memCache = new Map<string, { data: any; ts: number }>();

export function getCached<T = any>(key: string): T | null {
  const hit = memCache.get(key);
  if (hit) return hit.data as T;
  try {
    const raw = localStorage.getItem(`qcl_cache:${key}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    memCache.set(key, parsed);
    return parsed.data as T;
  } catch {
    return null;
  }
}

export function setCached(key: string, data: any): void {
  const entry = { data, ts: Date.now() };
  memCache.set(key, entry);
  try {
    localStorage.setItem(`qcl_cache:${key}`, JSON.stringify(entry));
  } catch {
    // ignore storage quota errors
  }
}

export function invalidateCache(prefix?: string): void {
  if (!prefix) {
    memCache.clear();
    try {
      Object.keys(localStorage)
        .filter((k) => k.startsWith('qcl_cache:'))
        .forEach((k) => localStorage.removeItem(k));
    } catch {}
    return;
  }
  for (const k of memCache.keys()) {
    if (k.startsWith(prefix)) memCache.delete(k);
  }
  try {
    Object.keys(localStorage)
      .filter((k) => k.startsWith(`qcl_cache:${prefix}`))
      .forEach((k) => localStorage.removeItem(k));
  } catch {}
}
