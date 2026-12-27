import { useRef, useState } from 'react';
import { EvilBarChart } from './evil/bar-chart.tsx';
import { dayText, rangeText } from './format.js';

// EvilCharts expects older class names from its chart library, so axis labels get their color here
const TICK = { fill: 'var(--text-subtle)', fontFamily: 'var(--font-num)', fontSize: 11 };

/**
 * The one chart wrapper, around EvilCharts. series: [{ key, label, slot }] where slot is a theme chart color (1 to 4 or 'muted').
 * points: [{ from, to, running, <key>: number }]. onPick({ from, to }, key) fires when a bar is clicked.
 * zoom({ from, to }) adds the drag-to-zoom strip, and what it returns is shown beside the dates zoomed to.
 */
export default function Bars({ points, unit, series, height = 130, format = (v) => String(v), axis = format, onPick, zoom, note }) {
  const [part, setPart] = useState(null), at = useRef(null);
  const label = (p) => (unit === 'month' ? new Date(`${p.from}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' }) : dayText(p.from)) + (p.running ? '*' : '');
  const full = (p) => (p.from === p.to ? dayText(p.from) : `${dayText(p.from)} to ${dayText(p.to)}`) + (p.running ? ', still in progress' : '');
  // whole steps, never more than four, with room so the top label isn't cut off
  const most = Math.max(0, ...points.map((p) => series.reduce((n, s) => n + Math.max(0, p[s.key] || 0), 0)));
  const least = Math.min(0, ...points.map((p) => series.reduce((n, s) => n + Math.min(0, p[s.key] || 0), 0))); // a week of refunds goes below the line
  const step = [1, 2, 5].flatMap((n) => [0, 1, 2, 3, 4, 5].map((e) => n * 10 ** e)).sort((a, b) => a - b).find((n) => (most - least) / n <= 3) || most - least;
  const low = Math.floor(least / step), ticks = Array.from({ length: Math.ceil(most / step) - low + 1 }, (_, i) => (low + i) * step);
  const empty = points.every((p) => series.every((s) => !p[s.key]));
  const text = `${series.map((s) => s.label).join(' and ')} by ${unit}: ${points.map((p) => `${full(p)}, ${series.map((s) => `${s.label} ${format(p[s.key] || 0)}`).join(', ')}`).join('; ')}`;
  const canZoom = zoom && points.length > 3 && !empty;
  const seen = canZoom && part && { from: points[part.startIndex].from, to: points[part.endIndex].to };
  // the arrow keys move the tooltip from bar to bar; Enter or Space opens the one it's on
  const enter = (e) => {
    if (!onPick || !['Enter', ' '].includes(e.key) || at.current === null || e.target.closest('.recharts-brush')) return;
    const p = points[at.current], s = series.find((x) => p?.[x.key]);
    if (s) { e.preventDefault(); onPick(p, s.key); }
  };
  // activeBar is off because it swaps the bar out as the pointer lands on it, which loses the first click or tap
  return (
    <figure className="chart">
      {series.length > 1 && <div className="legend">{series.map((s) => <span key={s.key}><i style={{ background: `var(--chart-${s.slot})` }} />{s.label}</span>)}</div>}
      {empty ? <div className="nodata" style={{ height }}>No data for these dates</div> : (
        <div role="group" aria-label={text} onKeyDown={enter} onBlur={() => { at.current = null; }} style={{ height: canZoom ? height + 62 : height }}>
          <EvilBarChart
            className="h-full aspect-auto" stackType="stacked" animationType="none" barRadius={3} barCategoryGap={points.length > 45 ? '8%' : '22%'} xDataKey="i"
            config={Object.fromEntries(series.map((s) => [s.key, { label: s.label, colors: { light: [`var(--chart-${s.slot})`] } }]))}
            data={points.map((p, i) => ({ i, ...Object.fromEntries(series.map((s) => [s.key, p[s.key] || 0])) }))}
            chartProps={{ margin: { top: 8, right: 4, bottom: 0, left: 0 }, maxBarSize: 90 }}
          >
            <EvilBarChart.Grid stroke="var(--chart-grid)" strokeDasharray="0" />
            <EvilBarChart.XAxis tick={TICK} dataKey="i" height={24} tickMargin={6} tickFormatter={(i) => label(points[i])} />
            <EvilBarChart.YAxis tick={TICK} width={44} tickMargin={4} ticks={ticks} domain={[ticks[0], ticks[ticks.length - 1]]} interval={0} tickFormatter={axis} />
            <EvilBarChart.Tooltip labelFormatter={(_, on) => { at.current = on?.[0] ? on[0].payload.i : null; return on?.[0] ? full(points[at.current]) : ''; }} valueFormatter={format} />
            {series.map((s) => <EvilBarChart.Bar key={s.key} dataKey={s.key} barProps={{ activeBar: false, ...(onPick && { style: { cursor: 'pointer' }, onClick: (d) => onPick(points[d.payload.i], s.key) }) }} />)}
            {canZoom && <EvilBarChart.Brush height={52} formatLabel={(i) => dayText(points[i]?.from)} onChange={setPart} />}
          </EvilBarChart>
        </div>
      )}
      {canZoom && <div className="zoomed">{seen ? <><span>{rangeText(seen)}</span>{zoom(seen)}</> : <span>Drag the ends of the strip, or use the arrow keys, to zoom in on some of the {unit}s.</span>}</div>}
      <figcaption>By {unit}{points.some((p) => p.running) ? '. * still in progress' : ''}{note ? `. ${note}` : ''}</figcaption>
    </figure>
  );
}
