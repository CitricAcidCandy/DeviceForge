export function metricText(value: number | null | undefined, unit: string) {
  if (value == null) return '—';
  return (Number.isInteger(value) ? value : value.toFixed(2)) + ' ' + unit;
}

export function Metric({ value, unit, reason }: {
  value: number | null | undefined;
  unit: string;
  reason?: string | null | undefined;
}) {
  if (value != null) return <span>{metricText(value, unit)}</span>;
  const hint = reason === 'permission_denied' ? '权限不足'
    : reason === 'unsupported' ? '设备不支持' : reason || '无数据';
  return <span className="text-muted-foreground" title={hint} aria-label={hint}>—</span>;
}
