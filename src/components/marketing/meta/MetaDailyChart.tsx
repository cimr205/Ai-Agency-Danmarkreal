interface Props { values: (number | null)[]; days: string[]; format: (v: number) => string; dayLabel: (d: string) => string; label: string }

const W = 600, H = 220, L = 52, R = 8, T = 10, B = 24;

export function MetaDailyChart({ values, days, format, dayLabel, label }: Props) {
  const max = Math.max(...values.map((v) => v ?? 0), 0) * 1.1 || 1;
  const x = (i: number) => L + (i * (W - L - R)) / Math.max(1, values.length - 1);
  const y = (v: number) => H - B - (v / max) * (H - B - T);
  // A day without a figure is a gap, not a zero.
  const runs: { i: number; v: number }[][] = [[]];
  values.forEach((v, i) => { if (v === null) runs.push([]); else runs[runs.length - 1].push({ i, v }); });
  const ticks = [...new Set([0, Math.floor((days.length - 1) / 2), days.length - 1])];
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="mt-3 h-auto w-full" role="img" aria-label={label}>
      {[0, 0.5, 1].map((f) => (
        <g key={f}>
          <line x1={L} x2={W - R} y1={y(max * f * 0.9)} y2={y(max * f * 0.9)} stroke="#ECECEF" />
          <text x={0} y={y(max * f * 0.9) + 4} fontSize="11" fill="#6B6B70">{format(max * f * 0.9)}</text>
        </g>
      ))}
      {runs.filter((run) => run.length).map((run) => {
        if (run.length === 1) return <circle key={run[0].i} cx={x(run[0].i)} cy={y(run[0].v)} r="3.5" fill="#7566E8" />;
        const line = run.map((p, n) => `${n ? 'L' : 'M'}${x(p.i).toFixed(1)} ${y(p.v).toFixed(1)}`).join('');
        return (
          <g key={run[0].i}>
            <path d={`${line}L${x(run[run.length - 1].i)} ${H - B}L${x(run[0].i)} ${H - B}Z`} fill="#8B7CF6" fillOpacity="0.14" />
            <path d={line} fill="none" stroke="#7566E8" strokeWidth="2.2" strokeLinejoin="round" />
          </g>
        );
      })}
      {ticks.map((i, n) => (
        <text key={i} x={x(i)} y={H - 6} fontSize="11" fill="#6B6B70" textAnchor={n === 0 ? 'start' : n === ticks.length - 1 ? 'end' : 'middle'}>{dayLabel(days[i])}</text>
      ))}
    </svg>
  );
}
