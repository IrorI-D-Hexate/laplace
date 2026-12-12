/** Small typed wrapper over localStorage (UI preferences only, never file data). */
export function load<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(`laplace:${key}`);
    return raw == null ? fallback : { ...fallbackObj(fallback), ...JSON.parse(raw) };
  } catch {
    return fallback;
  }
}

// Objects are merged with the fallback so new fields get defaults; other
// values are returned as stored.
function fallbackObj<T>(fallback: T): object {
  return fallback && typeof fallback === "object" && !Array.isArray(fallback) ? fallback : {};
}

export function loadArray<T>(key: string): T[] {
  try {
    const raw = localStorage.getItem(`laplace:${key}`);
    const v: unknown = raw == null ? [] : JSON.parse(raw);
    return Array.isArray(v) ? (v as T[]) : [];
  } catch {
    return [];
  }
}

export function save(key: string, value: unknown): void {
  try {
    localStorage.setItem(`laplace:${key}`, JSON.stringify(value));
  } catch {
    // Storage full or unavailable: preferences are best effort.
  }
}
