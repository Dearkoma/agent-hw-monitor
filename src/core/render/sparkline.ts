const BLOCKS = ['▁', '▂', '▃', '▄', '▅', '▆', '▇', '█'];

export function sparkline(values: number[], max = 100, width = 20): string {
  const recent = values.slice(-width);
  if (recent.length === 0) return '';
  const top = Math.max(1, max);
  return recent
    .map((value) => {
      const clamped = Math.max(0, Math.min(top, Number.isFinite(value) ? value : 0));
      const index = Math.min(7, Math.round((clamped / top) * 7));
      return BLOCKS[index];
    })
    .join('');
}
