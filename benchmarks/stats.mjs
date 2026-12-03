export function quantile(values, fraction) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(sorted.length * fraction) - 1)];
}
export const median = values => quantile(values.filter(Number.isFinite), 0.5);
export function distribution(values) {
  return { samples: values.length, median: median(values), p95: quantile(values, 0.95), max: values.length ? Math.max(...values) : null };
}
