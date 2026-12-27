import { useCallback, useEffect, useMemo, useState } from 'react';
import { I18nProvider } from 'react-aria-components';
import { RiAlertLine, RiArrowLeftLine, RiArrowRightSLine, RiBookOpenLine, RiFilter3Line, RiMoonLine, RiRefreshLine, RiSunLine } from '@remixicon/react';
import { Button } from '@board/components/base/buttons/button';
import { SegmentedControl, SegmentedControlItem } from '@board/components/base/segmented-control/segmented-control';
import { Switch } from '@board/components/base/switch/switch';
import DateFilter from './DateFilter.jsx';
import DataTable from './DataTable.jsx';
import Bars from './Bars.jsx';
import Pick from './Pick.jsx';
import Setters from './Setters.jsx';
import { Loading } from './Loading.jsx';
import { Change, Face, Nothing } from './bits.jsx';
import Drill, { seriesOf, moneyAxis, overlap } from './Drill.jsx';
import { DEFS, DEF, ROLES } from '../lib/v2/definitions.ts';
import { byCampaign, byCloser, byWebinar, cantSplit, compare, completeFrom, fair, hydrate, isFor, numbers } from '../lib/v2/metrics.ts';
import { rangeOf, beforeOf, buckets } from '../lib/v2/dates.mjs';
import { read, valuesOf, write as pathOf } from '../lib/v2/drill.ts';
import { CONTACT_LINK } from '../lib/v2/link.ts';
import { show, under, of, usd, dayText, rangeText, word, TYPE } from './format.js';

// ── What's picked lives in the link, so a shared link opens the same numbers ──
const KEYS = { role: 'owner', dates: 'last-30', who: '', type: '', src: '', camp: '', cx: '', dep: '', wk: '', open: '', page: '', week: '' };
const store = { get: (k) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* no storage */ } } };
const parse = (h) => { const q = new URLSearchParams(h.replace(/^#/, '')); return Object.fromEntries(Object.entries(KEYS).map(([k, d]) => [k, q.get(k) ?? d])); };
const write = (s) => `#${new URLSearchParams(Object.entries(s).filter(([k, v]) => v && v !== KEYS[k]))}`;
function useLink() {
  const [s, setS] = useState(() => parse(window.location.hash.length > 1 ? window.location.hash : store.get('trc-v2') || ''));
  useEffect(() => {
    // last time's picks go into the link too, so what gets copied is what's on screen
    if (window.location.hash.length <= 1 && write(s) !== '#') window.history.replaceState(null, '', write(s));
    const f = () => setS(parse(window.location.hash));
    window.addEventListener('popstate', f); window.addEventListener('hashchange', f);
    return () => { window.removeEventListener('popstate', f); window.removeEventListener('hashchange', f); };
  }, []); // eslint-disable-line
  const go = useCallback((patch) => {
    const old = parse(window.location.hash), next = { ...old, open: '', ...patch }; // a new filter closes whatever number was open
    if (write(next) !== write(old)) window.history.pushState(null, '', write(next));
    setS(next);
  }, []);
  useEffect(() => { store.set('trc-v2', write({ ...s, open: '', page: '', week: '' })); }, [s]);
  return [s, go];
}

/** Several values in one part of the link. Campaign names can hold a comma, so each is encoded. */
const join = (list) => list.map((v) => encodeURIComponent(v)).join(',');
const split = (v) => { try { return v ? v.split(',').map(decodeURIComponent) : []; } catch { return []; } };

const link = (r) => (r.url ? <a className="linky" href={r.url} target="_blank" rel="noreferrer">{r.name}</a> : r.name);
const at = (iso) => new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/Los_Angeles' });

export default function App() {
  const [data, setData] = useState(null);
  const [phase, setPhase] = useState('loading');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  // light the first time; after that, the last one picked
  const [dark, setMode] = useState(() => store.get('trc-v2-mode') === 'dark');
  const setDark = (on) => { setMode(on); store.set('trc-v2-mode', on ? 'dark' : 'light'); };
  const [s, go] = useLink();
  useEffect(() => { document.documentElement.dataset.theme = dark ? 'dark' : 'light'; }, [dark]);

  const load = useCallback(async () => {
    setBusy(true); setError('');
    try {
      const r = await fetch('/api/v2', { credentials: 'same-origin' });
      if (r.status === 401) { window.location.assign('/login?next=' + encodeURIComponent('/v2' + window.location.search)); return; }
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || `The server answered ${r.status}.`);
      setData({ ...hydrate(j, CONTACT_LINK), loadedAt: Date.now() }); setPhase('ready');
    } catch (e) { setError(e.message); setPhase((p) => (p === 'ready' ? p : 'error')); } finally { setBusy(false); }
  }, []);
  useEffect(() => { load(); }, [load]);
  // a tab left open reads again when someone comes back to it
  const loadedAt = data?.loadedAt;
  useEffect(() => {
    const f = () => { if (document.visibilityState === 'visible' && loadedAt && Date.now() - loadedAt > 10 * 60e3) load(); };
    document.addEventListener('visibilitychange', f);
    return () => document.removeEventListener('visibilitychange', f);
  }, [load, loadedAt]);

  if (phase === 'loading') return <Loading />;
  if (phase === 'error') return <div className="wait grid justify-items-center"><Nothing icon={RiAlertLine} title="The numbers couldn't be read, so there's nothing to show">{error}</Nothing><Button onClick={() => { setPhase('loading'); load(); }}>Try again</Button></div>;
  return <I18nProvider locale="en-US"><Dashboard {...{ data, s, go, dark, setDark, busy, error }} refresh={load} /></I18nProvider>;
}

function Dashboard({ data, s, go, dark, setDark, busy, error, refresh }) {
  const role = Object.hasOwn(ROLES, s.role) ? s.role : 'owner', R = ROLES[role], ads = role === 'marketing';
  const page = s.page === 'numbers' ? 'numbers' : s.page === 'setters' && role === 'sales' ? 'setters' : '';
  const closer = (k) => data.closers.find((c) => c.key === k)?.name || 'No closer';
  const people = [...data.closers.filter((c) => !c.left), { key: 'none', name: 'No closer' }, ...data.closers.filter((c) => c.left)].map((c) => ({ value: c.key, label: c.name, group: c.left ? 'Left the team' : '' }));
  const types = Object.entries(TYPE).map(([value, label]) => ({ value, label }));
  const sources = useMemo(() => valuesOf(data, 'source').map((v) => ({ value: v, label: v })), [data]), campaigns = useMemo(() => valuesOf(data, 'campaign').map((v) => ({ value: v, label: v })), [data]);
  // only names that exist count as picked, so an old or mistyped link shows everyone
  const picks = (v, list) => [...new Set(split(v))].filter((x) => list.some((o) => o.value === x));
  const who = picks(s.who, people), type = picks(s.type, types), src = picks(s.src, sources), camp = picks(s.camp, campaigns);
  const range = useMemo(() => rangeOf(s.dates, data.today, data.trackedFrom), [s.dates, data]);
  const weekdays = s.wk === '1', before = beforeOf(range, data.trackedFrom, data.today, weekdays);
  const lastDay = useMemo(() => data.calls.reduce((d, c) => (c.day > d ? c.day : d), data.today), [data]);
  // a registrant has no closer and no call until they book, so those two picks can't apply to marketing's numbers
  const opts = useMemo(() => ({ closer: ads ? [] : who, type: ads ? [] : type, source: src, campaign: camp, cancels: !ads && s.cx === '1', deposits: !ads && s.dep === '1' }), [data, ads, s.who, s.type, s.src, s.camp, s.cx, s.dep]); // eslint-disable-line
  const [clock, setClock] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setClock(Date.now()), 60e3); return () => clearInterval(t); }, []);
  const old = clock - Date.parse(data.readAt) > 3 * 3600e3;
  const [more, setMore] = useState(false);
  const now = useMemo(() => numbers(data, range, opts), [data, range, opts]);
  const was = useMemo(() => (before ? numbers(data, before, opts) : null), [data, range, opts, weekdays]); // eslint-disable-line
  const bk = useMemo(() => { const b = buckets(range, data.today); return { unit: b.unit, points: b.list.map((p) => ({ ...p, m: numbers(data, p, opts) })) }; }, [data, range, opts]);
  const path = useMemo(() => (page ? null : read(s.open, data, range, opts)), [s.open, data, range, opts, page]);
  const dig = (...steps) => go({ open: pathOf(steps) });
  const ctx = { data, go, dig, R, role, closer, range, before, now, was, bk, opts, weekdays };

  const named = (list, all, f = (x) => x) => (list.length ? list.map(f).join(' and ') : all);
  const showing = [
    `Showing ${rangeText(range)}`, ...(ads ? [] : [named(who, 'all closers', closer), named(type, 'all call types', (t) => TYPE[t])]), named(src, 'all sources'), named(camp, 'all campaigns'),
    ...(ads ? [] : [opts.cancels ? 'cancellations count against show rate' : 'cancellations left out of show rate', opts.deposits ? 'deposits count as closes' : 'deposits not counted as closes']),
    before ? `compared with ${rangeText(before)}${weekdays ? ' so the weekdays line up' : ''}` : range.all ? 'no comparison for all time' : range.to > data.today ? 'no comparison for days still to come' : `nothing to compare, the data starts ${dayText(data.trackedFrom, true)}`,
  ].join(', ');
  const on = (ads ? 0 : who.length + type.length + (opts.cancels ? 1 : 0) + (opts.deposits ? 1 : 0)) + src.length + camp.length + (weekdays ? 1 : 0);
  const tick = (k, text) => <Switch size="sm" className="toggle" isSelected={s[k] === '1'} onChange={(v) => go({ [k]: v ? '1' : '' })}>{text}</Switch>;

  return (
    <div className="page">
      <header>
        <div className="top">
          <h1>TRC dashboard <span className="tag">Test version</span></h1>
          <SegmentedControl className="seg" aria-label="Role" selectedKeys={page === 'numbers' ? [] : [role]} onSelectionChange={(k) => go({ role: [...k][0] || role, page: '' })}>{Object.entries(ROLES).map(([k, r]) => <SegmentedControlItem key={k} id={k} className="px-4 py-1.5">{r.name}</SegmentedControlItem>)}</SegmentedControl>
          <span className="grow" />
          <span className="muted small">As of {at(data.readAt)} PT</span>
          <Button variant="secondary" leadingIcon={RiRefreshLine} className="fold" onClick={refresh} disabled={busy}><span className="max-[680px]:sr-only">{busy ? 'Reading...' : 'Refresh'}</span></Button>
          <Button variant="secondary" iconOnly leadingIcon={dark ? RiSunLine : RiMoonLine} aria-label={dark ? 'Light' : 'Dark'} title={dark ? 'Light' : 'Dark'} onClick={() => setDark(!dark)} />
          <Button variant="secondary" leadingIcon={page === 'numbers' ? RiArrowLeftLine : RiBookOpenLine} className="fold" onClick={() => go({ page: page === 'numbers' ? '' : 'numbers' })}><span className="max-[680px]:sr-only">{page === 'numbers' ? 'Back to dashboard' : 'What every number means'}</span></Button>
        </div>
        {data.problems?.length > 0 && <p className="alert">The last sync couldn't read {data.problems.join(', ')}, so those numbers can be behind.</p>}
        {old && !error && <p className="alert">The last full sync was {at(data.readAt)} PT. It normally runs every hour.</p>}
        {error && <p className="alert">Refresh failed: {error} These numbers are from {at(data.readAt)} PT.</p>}
        {role === 'sales' && page !== 'numbers' && <SegmentedControl className="seg sub-seg" aria-label="Sales pages" selectedKeys={[page || 'closers']} onSelectionChange={(k) => go({ page: [...k][0] === 'setters' ? 'setters' : '' })}><SegmentedControlItem id="closers" className="px-4 py-1.5">Closers</SegmentedControlItem><SegmentedControlItem id="setters" className="px-4 py-1.5">Setter report</SegmentedControlItem></SegmentedControl>}
        {!page && <>
          <div className="filters-bar">
            <DateFilter value={s.dates} range={range} today={data.today} start={data.trackedFrom} lastDay={lastDay} onChange={(dates) => go({ dates })} />
            <Button variant="secondary" leadingIcon={RiFilter3Line} className={['hidden max-[680px]:inline-flex', on && 'picked'].filter(Boolean).join(' ')} aria-expanded={more} onClick={() => setMore(!more)}>{on ? `Filters (${on})` : 'Filters'}</Button>
            <div className={`rest${more ? ' open' : ''}`}>
              {!ads && <Pick all="All closers" many="closers" options={people} value={who} onChange={(v) => go({ who: join(v) })} />}
              {!ads && <Pick all="All call types" many="call types" options={types} value={type} onChange={(v) => go({ type: join(v) })} />}
              <Pick all="All sources" many="sources" options={sources} value={src} onChange={(v) => go({ src: join(v) })} />
              <Pick all="All campaigns" many="campaigns" options={campaigns} value={camp} onChange={(v) => go({ camp: join(v) })} />
              <div className="toggles">
                {!ads && <>{tick('cx', 'Include cancellations')}{tick('dep', 'Count deposits as closes')}</>}
                {tick('wk', 'Match weekdays when comparing')}
              </div>
            </div>
          </div>
          <p className="showing">{showing}.{ads && (who.length || type.length) ? ' The closer or call type you picked doesn\'t apply here, because a registrant has neither until they book.' : ''}</p>
        </>}
      </header>
      <main>
        {page === 'numbers' ? <Numbers data={data} /> : page === 'setters' ? <Setters s={s} go={go} readAt={data.readAt} /> : <>
          <section className="tops" aria-label="Top numbers">{R.top.map((k) => <Top key={k} k={k} ctx={ctx} />)}</section>
          <section className="cards">{R.cards.map((c) => <Card key={c.id} c={c} ctx={ctx} />)}</section>
          {ads ? <><Campaigns ctx={ctx} /><Webinars ctx={ctx} /></> : <><Team ctx={ctx} /><Attention ctx={ctx} /></>}
        </>}
      </main>
      <footer className="foot muted small"><a className="linky" href="/">Current dashboard</a><form method="post" action="/api/logout"><button type="submit" className="linky">Log out</button></form></footer>
      <Drill ctx={ctx} path={path} />
    </div>
  );
}

/** Up or down on the period before, or why there's nothing to compare. */
const Delta = ({ k, ctx }) => {
  const { data, now, was, before, range } = ctx;
  if (now[k].today) return <span className="delta">As of today, whatever the dates</span>;
  if (now[k].none) return <span className="delta">Nothing to compare</span>;
  if (range.all) return <span className="delta">All time, so nothing to compare</span>;
  if (before && !fair(data, k, before)) return <span className="delta">No comparison: not fully tracked before {dayText(completeFrom(data, k))}</span>;
  return <Change c={compare(now[k], was?.[k], DEF[k].better, show)} />;
};

function Top({ k, ctx }) {
  const m = ctx.now[k];
  return (
    <button type="button" className="tile" onClick={() => ctx.dig(['m', k])}>
      <span className="tile-main">
        <span className="label">{DEF[k].name}<RiArrowRightSLine aria-hidden /></span>
        <b className="big">{show(m)}</b>
        {under(m) && <span className="sub">{under(m)}</span>}
      </span>
      <span className="tile-foot"><Delta k={k} ctx={ctx} /></span>
    </button>
  );
}

const NOTE = { leadsBooked: 'By the day they registered, not the day they booked', followUpCalls: 'Every follow-up call due, whatever the outcome', frontSales: 'As typed on the team\'s sheet' };
/** Clicking a bar opens exactly the records in it. */
function Chart({ c, ctx }) {
  const { bk, dig } = ctx, height = 140, no = ctx.now[c.chart[0]].none;
  if (no) return <figure className="chart"><div className="nodata frame" style={{ height }}>{no}</div></figure>;
  const points = bk.points.map((p) => ({ from: p.from, to: p.to, running: p.running, ...Object.fromEntries(c.chart.map((k) => [k, p.m[k].value])) }));
  return <Bars unit={bk.unit} height={height} points={points} series={seriesOf(c.chart)} {...moneyAxis(c.chart[0])} note={(bk.points.length > 1 && overlap(c.chart[0], bk.unit)) || NOTE[c.chart[0]] || ''} onPick={(p, k) => dig(['m', k], ['t', `${p.from}_${p.to}`])} />;
}

function Card({ c, ctx }) {
  const said = new Map();
  for (const k of c.nums) { const t = under({ ...ctx.now[k], den: 0 }); if (t) said.set(t, [...(said.get(t) || []), DEF[k].name]); }
  const note = [...said].map(([t, names]) => `${names.join(' and ')}: ${/^(Shop|Zoom)/.test(t) ? t : t.charAt(0).toLowerCase() + t.slice(1)}`).join(' ');
  const today = c.nums.filter((k) => ctx.now[k].today).length;
  return (
    <article className="card">
      <div className="card-head"><h2>{c.title.replace('-', '⁠-⁠')}</h2><span className="muted small">{today ? 'Today, and these dates' : 'These dates'}</span></div>
      <div className="nums">{c.nums.map((k) => { const m = ctx.now[k]; return <button type="button" key={k} className="num-box" onClick={() => ctx.dig(['m', k])}><b>{show(m)}</b><span>{DEF[k].name}{m.today ? ', today' : ''}</span>{m.kind === 'pct' && m.den > 0 && <em>{of(m)}</em>}</button>; })}</div>
      {note ? <p className="card-note">{note}</p> : null}
      <Chart c={c} ctx={ctx} />
    </article>
  );
}

/** A number in a table that opens what's behind it. Nothing behind it, nothing to open. */
const Num = ({ m, open, children }) => (m.rows.length || m.den ? <button type="button" className="linky" onClick={open}>{children || show(m)}</button> : children || show(m));
const pct = (m) => (m.den ? `${show(m)}, ${of(m)}` : 'No data');
const words = (m) => (m.kind === 'pct' ? pct(m) : null);
const raw = (m) => (m.value === null ? null : m.kind === 'pct' ? Math.round(m.value * 1000) / 10 : m.kind === 'ratio' ? Math.round(m.value * 100) / 100 : Math.round(m.value * 100) / 100);

function Team({ ctx }) {
  const t = useMemo(() => byCloser(ctx.data, ctx.range, ctx.opts), [ctx.data, ctx.range, ctx.opts]);
  const num = (k, label = DEF[k].name) => ({ key: k, label, num: true, get: (r) => raw(r.m[k]), cell: (r) => <Num m={r.m[k]} open={() => ctx.dig(['m', k], ['closer', r.key])}>{words(r.m[k])}</Num> });
  const cols = [{ key: 'name', label: 'Closer', get: (r) => r.name, cell: (r) => <span className="who"><Face name={r.name} />{r.name}{r.left ? ' (left)' : ''}</span> }, num('cash', 'Cash'), num('closes'), num('booked', 'Prospects'), num('showed'), num('showRate'), num('closeRate'), num('callClose'), num('unlogged')];
  const few = t.rows.filter((r) => r.m.closeRate.small).map((r) => r.name);
  const all = Object.fromEntries(cols.slice(1).map(({ key: k }) => [k, <Num key={k} m={t.total[k]} open={() => ctx.dig(['m', k])}>{words(t.total[k])}</Num>]));
  return (
    <section className="section">
      <h2>How is each closer doing?</h2>
      <p className="muted">Ranked by cash collected. Click a number to see what's behind it. Closers who left are dimmed at the bottom.{t.overlap ? ` ${t.overlap} ${t.overlap === 1 ? 'prospect is' : 'prospects are'} counted a second time in the rows, because their calls were with more than one closer. The total counts each once.` : ''}{few.length ? ` Close rate is statistically insignificant for ${few.join(', ')}: fewer than 5 showed.` : ''}</p>
      <DataTable name="trc-closers" cols={cols} rows={t.rows} keyOf={(r) => r.key} dim={(r) => r.left}
        total={(rows) => (rows.length === t.rows.length ? { name: ctx.opts.closer.length ? 'Total' : 'Everyone', ...all }
          : { name: 'Shown here', cash: usd(rows.reduce((a, r) => a + r.m.cash.value, 0)), closes: rows.reduce((a, r) => a + r.m.closes.value, 0) })} />
    </section>
  );
}

function Campaigns({ ctx }) {
  const { data, range, opts, now } = ctx;
  const rows = useMemo(() => byCampaign(data, range, opts), [data, range, opts]);
  const num = (k, label = DEF[k].name) => ({ key: k, label, num: true, get: (r) => raw(r.m[k]), cell: (r) => <Num m={r.m[k]} open={() => ctx.dig(['m', k], ['source', r.source], ['campaign', r.campaign])}>{words(r.m[k])}</Num> });
  const cols = [{ key: 'campaign', label: 'Campaign', get: (r) => r.campaign }, { key: 'source', label: 'Source', get: (r) => r.source }, num('adSpend'), num('leads'), num('costPerLead'), num('leadToBooked', 'Booked'), num('leadsShowed', 'Showed on a call'), num('leadsClosed', 'Bought'), num('leadCash', 'Cash')];
  const sums = ['adSpend', 'leads', 'leadsShowed', 'leadsClosed', 'leadCash'], add = (rs, k) => rs.reduce((t, r) => t + (r.m[k].value || 0), 0);
  return (
    <section className="section">
      <h2>Which campaigns bring buyers?</h2>
      <p className="muted">Counts the people who registered in these dates, and how far they've got since. Someone counts under the campaign of their first registration in these dates. A row under 5 registrants is statistically insignificant.</p>
      <DataTable name="trc-campaigns" rows={rows} cols={cols}
        total={(rs) => (rs.length === rows.length ? { campaign: 'Total', ...Object.fromEntries(cols.slice(2).map(({ key: k }) => [k, <Num key={k} m={now[k]} open={() => ctx.dig(['m', k])}>{words(now[k])}</Num>])) }
          : { campaign: 'Shown here', ...Object.fromEntries(sums.map((k) => [k, k === 'adSpend' || k === 'leadCash' ? usd(add(rs, k)) : add(rs, k).toLocaleString('en-US')])) })} />
    </section>
  );
}

function Webinars({ ctx }) {
  const { data, range, opts } = ctx, picked = opts.source.length || opts.campaign.length;
  const rows = useMemo(() => byWebinar(data, range), [data, range]), total = useMemo(() => numbers(data, range, {}), [data, range]);
  const num = (k, label) => ({ key: k, label, num: true, get: (r) => raw(r.m[k]), cell: (r) => (picked ? (words(r.m[k]) || show(r.m[k])) : <Num m={r.m[k]} open={() => ctx.dig(['m', k], ['t', `${r.day}_${r.day}`])}>{words(r.m[k])}</Num>) });
  const cols = [{ key: 'day', label: 'Webinar', get: (r) => r.day, cell: (r) => dayText(r.day, true) }, num('webRegs', 'Registered'), num('attended', 'Attended'), num('attendRate', 'Show rate'), num('stayed', 'Stayed for the pitch'), num('frontSales', '$97 sales'), num('frontCash', '$97 cash'), { key: 'by', label: 'Attendance from', get: (r) => (r.by === 'zoom' ? 'Zoom' : r.by === 'sheet' ? 'Team\'s sheet' : 'Nothing yet') }];
  return (
    <section className="section">
      <h2>How did each webinar go?</h2>
      <p className="muted">Newest first.{picked ? ' Everyone who came, whatever source or campaign is picked, because the webinar room doesn\'t say how people got there.' : ' Click a number to see who\'s behind it.'}</p>
      <DataTable name="trc-webinars" rows={rows} cols={cols} total={(rs) => (rs.length === rows.length ? { day: 'Total', ...Object.fromEntries(cols.slice(1, 7).map(({ key: k }) => [k, words(total[k]) || show(total[k])])) } : null)} />
    </section>
  );
}

function Attention({ ctx }) {
  const { data, opts, closer } = ctx;
  const rows = data.flags.filter((f) => isFor(f, opts)), picked = (opts.closer.length && !opts.closer.includes('none')) || opts.source.length || opts.campaign.length;
  const lost = picked ? [] : data.leftOut.filter((l) => /^No (contact|call|payment)/.test(l.reason));
  const all = [...lost.map((l) => ({ id: l.id, name: l.name, url: null, day: l.day, closer: null, what: `${l.kind} left out: ${l.reason.charAt(0).toLowerCase()}${l.reason.slice(1)}`, fix: 'Complete or remove the record in GHL' })), ...[...rows].sort((a, b) => (b.day || '').localeCompare(a.day || ''))];
  return (
    <section className="section">
      <h2>What needs checking?</h2>
      <p className="muted">{all.length ? 'All time, whatever dates are picked. Nothing here changes a count until it\'s fixed in GHL. Open the name to fix it.' : 'Nothing is off right now.'}</p>
      {all.length > 0 && <DataTable name="trc-to-check" rows={all} keyOf={(r) => `${r.id}${r.what}`}
        cols={[{ key: 'what', label: 'What\'s off', get: (r) => r.what }, { key: 'name', label: 'Who', get: (r) => r.name, cell: link }, { key: 'day', label: 'Date', get: (r) => r.day, cell: (r) => (r.day ? dayText(r.day, true) : 'No date') }, { key: 'closer', label: 'Closer', get: (r) => closer(r.closer) }, { key: 'fix', label: 'Fix', get: (r) => r.fix }]} />}
    </section>
  );
}

function Numbers({ data }) {
  const where = (k) => Object.values(ROLES).filter((r) => r.top.includes(k) || r.cards.some((c) => c.nums.includes(k))).map((r) => r.name).join(', ') || 'Inside other numbers';
  const n = (v) => v.toLocaleString('en-US'), since = (d) => { const f = completeFrom(data, d.key); return f ? dayText(f, true) : 'Not yet'; };
  return (
    <section className="section">
      <h2>What every number means</h2>
      <p className="muted">Days are Pacific, and weeks start on Monday. A number is compared with an earlier period only when everything it's made of was tracked for all of it.</p>
      <DataTable name="trc-definitions" rows={DEFS} keyOf={(d) => d.key}
        cols={[{ key: 'name', label: 'Number', get: (d) => d.name }, { key: 'def', label: 'Meaning', get: (d) => `${d.def}${d.note ? ` ${d.note}` : ''}` }, { key: 'date', label: 'Dated by', get: (d) => d.date }, { key: 'from', label: 'Comes from', get: (d) => d.from }, { key: 'since', label: 'Complete from', get: since }, { key: 'where', label: 'Seen by', get: (d) => where(d.key) }]} />
      <h2>What was read, and what was left out</h2>
      <p className="muted">{n(data.read.calls)} Sales Calls read, {n(data.calls.length)} used. {n(data.read.payments)} payments and payment attempts read, {n(data.payments.length)} counted as cash. {n(data.read.registrations)} registrations read, from {n(data.leads.length)} people.</p>
      <DataTable name="trc-left-out" rows={data.leftOut} keyOf={(r) => `${r.kind}${r.id}${r.reason}`}
        cols={[{ key: 'kind', label: 'Record', get: (r) => r.kind }, { key: 'name', label: 'Name', get: (r) => r.name }, { key: 'day', label: 'Date', get: (r) => r.day, cell: (r) => (r.day ? dayText(r.day, true) : 'No date') }, { key: 'reason', label: 'Why it\'s left out', get: (r) => r.reason }]} />
    </section>
  );
}
