export const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

/** Doc so nguyen tu input khong tin cay, kep trong [lo, hi], sai thi dung gia tri mac dinh. */
export function int(v, def, lo, hi) {
  const n = Number(v);
  if (!Number.isFinite(n)) return def;
  return clamp(Math.floor(n), lo, hi);
}
