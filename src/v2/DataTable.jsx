import { RiArrowDownLine, RiArrowUpDownLine, RiArrowUpLine, RiDownloadLine, RiFilter3Line } from '@remixicon/react';
import { useMemo, useState } from 'react';
import { Button } from '@board/components/base/buttons/button';
import { SearchField } from '@board/components/base/search-field/search-field';
import { isDay } from '../lib/v2/dates.mjs';
import { Nothing } from './bits.jsx';

const blank = (v) => v === null || v === undefined || v === '';
/** Numbers take ">5", "<=10", "5-10" or "5"; everything else is "contains". */
function matches(v, q, num) {
  const s = q.trim().toLowerCase();
  if (!s) return true;
  if (blank(v)) return false;
  if (num) {
    const m = s.replace(/[$,%\s]/g, '').match(/^(>=|<=|>|<|=)?(-?\d+(?:\.\d+)?)(?:-(\d+(?:\.\d+)?))?$/);
    if (!m) return false;
    const a = Number(m[2]);
    if (m[3]) return v >= a && v <= Number(m[3]);
    return m[1] === '>' ? v > a : m[1] === '<' ? v < a : m[1] === '>=' ? v >= a : m[1] === '<=' ? v <= a : v === a;
  }
  return String(v).toLowerCase().includes(s);
}
/** A cell that starts like a formula would run in a spreadsheet, so it's quoted. */
const csv = (v) => { const s = blank(v) ? '' : String(v); return `"${(typeof v === 'string' && /^[=+\-@\t\r]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`; };

/**
 * Our own sorting, filters and totals in BoardUI's table look: its data grid sorts one column at a time and adds up percentages.
 * cols: [{ key, label, num, get(row) -> raw value, cell(row) -> what's shown }]. Click a header to sort, click more to add tie-breakers.
 * total(rows) -> { key: shown } for the pinned row, worked out from the rows currently shown.
 */
export default function DataTable({ cols, rows, total, name, start = [], dim, keyOf = (r) => r.id }) {
  const [sorts, setSorts] = useState(start);
  const [filters, setFilters] = useState({});
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const shown = useMemo(() => {
    // words are matched against what's shown as well as what's stored, so "Dec 4" finds 2026-12-04
    const said = (r, c) => { const x = c.cell?.(r); return typeof x === 'string' && x !== c.get(r) ? `${c.get(r) ?? ''} ${x}` : c.get(r); };
    const out = rows.filter((r) => cols.every((c) => matches(c.num ? c.get(r) : said(r, c), filters[c.key] || '', c.num)) && (!q.trim() || cols.some((c) => matches(said(r, c), q, false))));
    if (!sorts.length) return out;
    return [...out].sort((a, b) => {
      for (const { key, dir } of sorts) {
        const c = cols.find((x) => x.key === key), x = c.get(a), y = c.get(b);
        if (blank(x) || blank(y)) { if (blank(x) && blank(y)) continue; return blank(x) ? 1 : -1; }
        const d = c.num ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true });
        if (d) return dir === 'asc' ? d : -d;
      }
      return 0;
    });
  }, [rows, cols, sorts, filters, q]);
  const click = (key) => setSorts((s) => {
    const at = s.find((x) => x.key === key), first = cols.find((c) => c.key === key).num ? 'desc' : 'asc';
    if (!at) return [...s, { key, dir: first }];
    return at.dir === first ? s.map((x) => (x.key === key ? { key, dir: first === 'asc' ? 'desc' : 'asc' } : x)) : s.filter((x) => x.key !== key);
  });
  const filtered = !!q.trim() || Object.values(filters).some((v) => v?.trim());
  const save = () => {
    const lines = [cols.map((c) => csv(c.label)), ...shown.map((r) => cols.map((c) => csv(c.get(r))))].map((l) => l.join(','));
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([`\uFEFF${lines.join('\r\n')}`], { type: 'text/csv' }));
    a.download = `${name}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  const sum = total?.(shown);
  // a column of sentences keeps a readable width, so phones don't get rows ten lines tall
  const long = useMemo(() => new Set(cols.filter((c) => !c.num && rows.some((r) => { const x = c.cell?.(r) ?? c.get(r); return typeof x === 'string' && x.length > 32; })).map((c) => c.key)), [rows, cols]);
  return (
    <div>
      <div className="table-bar">
        {rows.length > 7 && <SearchField size="small" className="find" fieldClassName="search" aria-label={`Search ${name}`} placeholder="Search" value={q} onChange={setQ} />}
        <span className="muted">{filtered ? `${shown.length} of ${rows.length}` : rows.length} {rows.length === 1 ? 'row' : 'rows'}</span>
        <span className="grow" />
        {(filtered || JSON.stringify(sorts) !== JSON.stringify(start)) && <Button variant="ghost" size="small" onClick={() => { setSorts(start); setFilters({}); setQ(''); }}>Clear</Button>}
        <Button variant="secondary" size="small" leadingIcon={RiFilter3Line} aria-expanded={open} className={open ? 'picked' : ''} onClick={() => setOpen(!open)}>Filter</Button>
        <Button variant="secondary" size="small" leadingIcon={RiDownloadLine} onClick={save} disabled={!shown.length}>Export CSV</Button>
      </div>
      <div className="scroll" tabIndex={0} role="region" aria-label={name}>
        <table className="rows">
          <thead>
            <tr>{cols.map((c) => {
              const i = sorts.findIndex((s) => s.key === c.key), s = sorts[i];
              return (
                <th key={c.key} className={c.num ? 'num' : ''} aria-sort={s ? (s.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
                  <button type="button" onClick={() => click(c.key)}>{c.label}{s ? <span className="dir">{s.dir === 'asc' ? <RiArrowUpLine aria-hidden /> : <RiArrowDownLine aria-hidden />}{sorts.length > 1 ? i + 1 : ''}</span> : <RiArrowUpDownLine aria-hidden className="idle" />}</button>
                </th>
              );
            })}</tr>
            {open && <tr className="filters">{cols.map((c) => (
              <th key={c.key}><input className="input" aria-label={`Filter ${c.label}`} placeholder={c.num ? '>5, 5-10' : 'Contains'} value={filters[c.key] || ''} onChange={(e) => setFilters({ ...filters, [c.key]: e.target.value })} /></th>
            ))}</tr>}
          </thead>
          <tbody>
            {shown.map((r) => <tr key={keyOf(r)} className={dim?.(r) ? 'dim' : undefined}>{cols.map((c) => <td key={c.key} className={c.num ? 'num' : isDay(c.get(r)) ? 'whitespace-nowrap' : long.has(c.key) ? 'long' : ''}>{(c.cell || c.get)(r) ?? ''}</td>)}</tr>)}
            {!shown.length && <tr><td colSpan={cols.length}><Nothing title={rows.length ? 'Nothing matches these filters' : 'None for these dates'} /></td></tr>}
          </tbody>
          {sum && shown.length > 0 && <tfoot><tr>{cols.map((c) => <td key={c.key} className={c.num ? 'num' : ''}>{sum[c.key] ?? ''}</td>)}</tr></tfoot>}
        </table>
      </div>
    </div>
  );
}
