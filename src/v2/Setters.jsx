import { useEffect, useMemo, useRef, useState } from 'react';
import { RiAlertLine, RiArrowLeftSLine, RiArrowRightSLine, RiCloseLine } from '@remixicon/react';
import { Button } from '@board/components/base/buttons/button';
import { Drawer } from '@board/components/base/drawer/drawer';
import { Skeleton } from '@board/components/base/skeleton/skeleton';
import DataTable from './DataTable.jsx';
import { Nothing, Status } from './bits.jsx';
import { addDays } from '../lib/v2/dates.mjs';
import { dayText, rangeText, usd } from './format.js';

const DAY = { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' };
const short = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', DAY);
const when = (iso) => new Date(iso).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/Los_Angeles' });
const share = (n, d) => (d ? `${((n / d) * 100).toFixed(n && n / d < 0.1 ? 1 : 0)}%` : 'No data');
const name = { key: 'name', label: 'Lead', get: (r) => r.name, cell: (r) => (r.url ? <a className="linky" href={r.url} target="_blank" rel="noreferrer">{r.name}</a> : r.name) };
const day = (key, label) => ({ key, label, get: (r) => r[key], cell: (r) => (r[key] ? dayText(r[key], true) : '') });
const count = (key, label, get = (r) => r[key] || 0) => ({ key, label, num: true, get });

/** James's weekly setter report. Every number comes from setter-core.ts through /api/v2/setter, and opens the people behind it. */
export default function Setters({ s, go, readAt }) {
  const [d, setD] = useState(null), [error, setError] = useState(''), [tries, setTries] = useState(0);
  useEffect(() => {
    let live = true;
    setError('');
    (async () => {
      try {
        const r = await fetch(`/api/v2/setter${s.week ? `?week=${encodeURIComponent(s.week)}` : ''}`, { credentials: 'same-origin' });
        if (r.status === 401) { window.location.assign('/login?next=' + encodeURIComponent('/v2' + window.location.search)); return; }
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.error || `The server answered ${r.status}.`);
        if (live) setD(j);
      } catch (e) { if (live) setError(e.message); }
    })();
    return () => { live = false; };
  }, [s.week, readAt, tries]);
  if (error) return <div className="wait grid justify-items-center"><Nothing icon={RiAlertLine} title="The setter report couldn't be read">{error}</Nothing><Button onClick={() => setTries(tries + 1)}>Try again</Button></div>;
  if (!d) return <div aria-busy="true"><p className="muted small" role="status">Reading the setter report...</p><Skeleton className="mt-4 h-40 rounded-2xl" /><Skeleton className="mt-4 h-96 rounded-2xl" /></div>;
  return <Report {...{ d, s, go }} />;
}

function Report({ d, s, go }) {
  const seg = (k) => (k === 'all' ? 'All' : d.segments.find((x) => x.key === k)?.name || ''), rule = (k) => d.rules.find((r) => r.key === k), user = (id) => d.team.find((t) => t.id === id)?.name || '';
  const open = (id) => go({ open: `s:${id}` }), N = ({ id, v, children }) => (v ? <button type="button" className="linky" onClick={() => open(id)}>{children ?? v.toLocaleString('en-US')}</button> : children ?? 0);
  const week = { from: d.week, to: addDays(d.week, 6) };
  const list = useMemo(() => lists({ d, seg, rule, user }, s.open), [d, s.open]); // eslint-disable-line
  const step = (n, label, Icon) => { const to = addDays(d.week, 7 * n), ok = to >= d.first && to <= d.last; return <Button variant="secondary" iconOnly leadingIcon={Icon} className="step" aria-label={label} title={ok ? `${label}: ${rangeText({ from: to, to: addDays(to, 6) })}` : 'Nothing there'} aria-disabled={!ok} onClick={() => ok && go({ week: to === d.last ? '' : to })} />; };
  const segs = [...d.segments, { key: 'all', name: 'All' }];
  const say = (r, c, k) => {
    if (!c) return <span className="muted">Doesn't apply</span>;
    if (c.value === null) return <span className="muted">{c.note ? `Not judged yet, ${c.note}` : 'No data'}</span>;
    const text = r.money ? usd(c.value) : r.per ? c.value.toFixed(1) : c.value.toLocaleString('en-US');
    return <span className="cell"><N id={`${r.key}|${k}`} v={r.per ? c.num : c.value}>{text}</N>{!r.per && c.den > 0 && <span className="muted">{share(c.num, c.den)}</span>}{c.verdict && <Status>{c.verdict}</Status>}</span>;
  };
  const sorted = d.sessions.filter((t) => t.pending < t.registrants), missed = sorted.reduce((a, t) => a + (t.zoom ? t.zoom.joined - t.zoom.matched : 0), 0);
  const scripts = d.segments.flatMap((g) => [...new Set(d.leads.filter((l) => l.seg === g.key && l.started).map((l) => l.script))].sort((a, b) => (a === '' ? 1 : b === '' ? -1 : a.localeCompare(b, 'en', { numeric: true }))).map((v) => { const ls = d.leads.filter((l) => l.seg === g.key && l.started && l.script === v), sum = (k) => ls.reduce((t, l) => t + (l.n[k] || 0), 0); return { id: `${g.key}|${v}`, seg: g.name, script: v, leads: ls.length, reach: ls.length - sum('unreachable'), contacted: sum('contacted'), responded: sum('responded'), respondersBooked: sum('respondersBooked'), booked: sum('booked') }; }));
  const part = (k, label, den) => ({ key: k, label, num: true, get: (r) => r[k], cell: (r) => <span className="cell"><N id={`script|${r.id}|${k}`} v={r[k]} /><span className="muted">{share(r[k], r[den])}</span></span> });
  const due = d.leads.filter((l) => l.due), late = due.filter((l) => l.due < d.today), listed = (k) => d.leads.filter((l) => l.seg === k && l.listed).length;
  return (
    <>
      <div className="grid gap-3">
        <div className="date items-center">{step(-1, 'Week before', RiArrowLeftSLine)}<b className="px-2 font-medium">{d.week === d.last ? 'This week' : 'Week'}, {rangeText(week)}</b>{step(1, 'Week after', RiArrowRightSLine)}</div>
        <p className="showing">Leads who entered a segment in this week, each followed through their window. Calls and texts come from GHL's conversation history, so nothing is logged by hand. The filters on the other pages don't apply here.</p>
        {d.gaps.map((g) => <p key={g} className="alert">Not complete yet: {g}.</p>)}
      </div>

      <section className="section">
        <h2>How is each segment doing?</h2>
        <p className="muted">A segment counts each person once per webinar, and All counts each person once. A rate with fewer than {d.minSample} leads behind it isn't judged. In progress means it's under target while more than a quarter of the leads can still move.</p>
        <DataTable name="trc-setter-segments" rows={d.rules} keyOf={(r) => r.key}
          cols={[{ key: 'name', label: 'Number', get: (r) => `${r.name}: ${r.def}`, cell: (r) => <span className="meaning">{r.name}<small className="muted">{r.def}</small></span> }, ...segs.map((g) => ({ key: g.key, label: g.name, num: true, get: (r) => r.cells[g.key]?.value ?? null, cell: (r) => say(r, r.cells[g.key], g.key) })), { key: 'target', label: 'Target', get: (r) => r.target }]} />
      </section>

      <section className="section">
        <h2>What did this week's webinars turn into?</h2>
        <p className="muted"><N id="signed" v={d.signedUp.length} /> people registered this week. Attendance is sorted {d.grace} minutes after each webinar ends. Not leads are already customers, or had a call booked.{missed > 0 ? ` Zoom saw ${missed} people it couldn't match to a registrant, so up to ${missed} of the no-shows may have attended.` : ''}</p>
        <DataTable name="trc-setter-webinars" rows={d.sessions} keyOf={(t) => t.at}
          cols={[{ key: 'at', label: 'Webinar', get: (t) => t.at, cell: (t) => when(t.at) }, ...[['registrants', 'Registered'], ['attended', 'Attended'], ['noShow', 'No-show'], ['unknown', 'Not known'], ['pending', 'Not sorted yet'], ['notLeads', 'Not leads']].map(([k, label]) => ({ key: k, label, num: true, get: (t) => t[k], cell: (t) => <N id={`webinar|${t.at}|${k}`} v={t[k]} /> })),
            { key: 'zoom', label: 'Seen by Zoom', num: true, get: (t) => t.zoom?.joined ?? null, cell: (t) => (t.zoom ? `${t.zoom.joined}, ${t.zoom.matched} matched` : 'Nothing yet') }]} />
      </section>

      <section className="section">
        <h2>Who did the work?</h2>
        <p className="muted">Every call and text made from GHL this week, to any lead. The first table only counts the ones made inside a lead's window, so it can be lower. Calls count redials within {d.collapse} minutes once, and dials count each one.</p>
        <DataTable name="trc-setter-work" rows={d.team}
          cols={[{ key: 'name', label: 'Person', get: (r) => r.name }, ...[['calls', 'Calls'], ['dials', 'Dials'], ['connected', 'Connected'], ['texts', 'Texts'], ['leads', 'Leads touched']].map(([k, label]) => ({ key: k, label, num: true, get: (r) => r[k], cell: (r) => <N id={`work|${r.id}|${k}`} v={r[k]} /> }))]} />
        <h3 className="mt-3">People dialed each day</h3>
        <p className="muted">Someone dialed three times in a day counts once. This is the number the end of day's outbound dials is filled in with. The week adds up the days.</p>
        <DataTable name="trc-setter-dials" rows={d.team.filter((r) => r.days.some(Boolean))}
          cols={[{ key: 'name', label: 'Person', get: (r) => r.name }, ...d.days.map((x, i) => ({ key: x, label: short(x), num: true, get: (r) => r.days[i], cell: (r) => <N id={`day|${r.id}|${x}`} v={r.days[i]} /> })), { key: 'week', label: 'Week', num: true, get: (r) => r.days.reduce((a, n) => a + n, 0) }]} />
      </section>

      <section className="section">
        <h2>Who needs a call now?</h2>
        <p className="muted">Today, whatever week is picked. Open leads haven't booked, can be reached, and are inside their window, which ends on day {d.cadence} after a webinar.</p>
        <div className="panel-nums fit">
          {[['late', 'Overdue calls', late.length], ['due', 'Due today', due.length - late.length]].map(([k, label, v]) => <button type="button" key={k} className="tile" onClick={() => open(k)}><span className="tile-main"><span className="label">{label}</span><b className="mid">{v}</b></span></button>)}
          {d.segments.map((g) => <button type="button" key={g.key} className="tile" onClick={() => open(`listed|${g.key}`)}><span className="tile-main"><span className="label">Open leads: {g.name}</span><b className="mid">{listed(g.key)}</b></span></button>)}
        </div>
        <h3 className="mt-3">Where each lead's card is in GHL's setter pipeline</h3>
        <div className="panel-nums fit">{d.stages.map((x) => <button type="button" key={x.key} className="tile" onClick={() => open(`stage|${x.key}`)}><span className="tile-main"><span className="label">{x.name}</span><b className="mid">{d.cards.filter((c) => c.stage === x.key).length}</b></span></button>)}</div>
      </section>

      <section className="section">
        <h2>Which script works best?</h2>
        <p className="muted">Every lead since {dayText(d.since, true)}, by the script version current when their window opened. Not tagged means it opened before script tags started.</p>
        <DataTable name="trc-setter-scripts" rows={scripts}
          cols={[{ key: 'seg', label: 'Segment', get: (r) => r.seg }, { key: 'script', label: 'Script', get: (r) => r.script || 'Not tagged' }, { key: 'leads', label: 'Leads', num: true, get: (r) => r.leads, cell: (r) => <N id={`script|${r.id}|leads`} v={r.leads} /> }, part('contacted', 'Contacted', 'reach'), part('responded', 'Combined response', 'contacted'), part('respondersBooked', 'Responders who booked', 'responded'), part('booked', 'Booked', 'leads')]} />
      </section>
      <People list={list} close={() => go({ open: '' })} />
    </>
  );
}

/** The people behind one number, from its name in the link. A link that names nothing real opens nothing. */
function lists({ d, seg, rule, user }, open) {
  if (!open?.startsWith('s:')) return null;
  const [k, a, b, c] = open.slice(2).split('|'), base = [name, { key: 'seg', label: 'Segment', get: (r) => seg(r.seg) }, day('session', 'Webinar'), day('day', 'Entered')];
  const adds = (key) => (rows, label) => ({ name: label || 'Total', [key]: rule(key)?.money ? usd(rows.reduce((t, r) => t + (r.n[key] || 0), 0)) : rows.reduce((t, r) => t + (r.n[key] || 0), 0) });
  const amount = (key) => (key === 'leads' || key === 'unreachable' ? [] : [{ key, label: { touches: 'Touches', perContacted: 'Contract value', perBooked: 'Contract value' }[key] || rule(key).name, num: true, get: (r) => r.n[key] || 0, ...(rule(key).money && { cell: (r) => usd(r.n[key] || 0) }) }]);
  if (rule(k) && (a === 'all' || d.segments.some((g) => g.key === a))) {
    const rows = (a === 'all' ? d.people : d.leads.filter((l) => l.week && l.seg === a)).filter((l) => l.n[k]);
    return { title: `${rule(k).name}: ${seg(a)}`, def: rule(k).def, rows, cols: [...(a === 'all' ? base.filter((x) => x.key !== 'seg') : base), ...amount(k)], total: adds(k) };
  }
  if (k === 'signed') return { title: 'Registered this week', def: 'One row per person.', rows: d.signedUp, cols: [name, day('day', 'Registered')] };
  if (k === 'webinar') {
    const is = { registrants: () => true, attended: (r) => r.got === 'Attended', noShow: (r) => r.got === 'No-show', unknown: (r) => r.got === 'Not known', pending: (r) => ['Not sorted yet', 'Attended so far'].includes(r.got), notLeads: (r) => !r.lead }[b];
    return is && d.sessions.some((t) => t.at === a) ? { title: `Webinar on ${when(a)}`, def: { registrants: 'Everyone registered for it.', attended: 'Registrants who attended.', noShow: 'Registrants who didn\'t come.', unknown: 'Registrants with no attendance on record.', pending: 'Registrants not sorted yet.', notLeads: 'Already a customer, or had a call booked.' }[b], rows: d.registrants.filter((r) => r.at === a && is(r)), cols: [name, { key: 'got', label: 'Attendance', get: (r) => r.got, cell: (r) => <Status>{r.got}</Status> }, { key: 'lead', label: 'Setter lead', get: (r) => (r.lead ? 'Yes' : 'No') }] } : null;
  }
  if (k === 'work' && user(a)) return { title: `${user(a)}: ${{ calls: 'calls', dials: 'dials', connected: 'connected calls', texts: 'texts', leads: 'leads touched' }[b] || 'work'}`, def: 'This week, by lead.', rows: d.work.filter((w) => w.user === a && (b === 'leads' || w[b])), cols: [name, count('calls', 'Calls'), count('dials', 'Dials'), count('connected', 'Connected'), count('texts', 'Texts')], total: (rows) => ({ name: `${rows.length} total`, ...Object.fromEntries(['calls', 'dials', 'connected', 'texts'].map((x) => [x, rows.reduce((t, r) => t + r[x], 0)])) }) };
  if (k === 'day' && user(a) && d.days.includes(b)) return { title: `${user(a)}: people dialed ${short(b)}`, def: 'Each person once.', rows: d.work.filter((w) => w.user === a && w.days.includes(b)), cols: [name] };
  if (k === 'late' || k === 'due') return { title: k === 'late' ? 'Overdue calls' : 'Calls due today', def: 'Set by the setter cadence in GHL, and cleared when the lead is dialed.', rows: d.leads.filter((l) => l.due && (k === 'late' ? l.due < d.today : l.due === d.today)), cols: [...base, day('due', 'Due')] };
  if (k === 'listed' && d.segments.some((g) => g.key === a)) return { title: `Open leads: ${seg(a)}`, def: 'Not booked, reachable and inside their window right now.', rows: d.leads.filter((l) => l.seg === a && l.listed), cols: base };
  if (k === 'stage' && d.stages.some((x) => x.key === a)) return { title: `Setter pipeline: ${d.stages.find((x) => x.key === a).name}`, def: 'Where each lead the team has touched stands.', rows: d.cards.filter((x) => x.stage === a), cols: base.slice(0, 3) };
  if (k === 'script' && d.segments.some((g) => g.key === a) && rule(c)) return { title: `${rule(c).name}: ${seg(a)}, ${b || 'not tagged'}`, def: rule(c).def, rows: d.leads.filter((l) => l.seg === a && l.started && l.script === b && l.n[c]), cols: base };
  return null;
}

function People({ list, close }) {
  const last = useRef(null), title = useRef(null);
  if (list) last.current = list; // stays drawn while the drawer slides away
  const at = last.current;
  useEffect(() => { if (list) title.current?.focus({ preventScroll: true }); }, [list]);
  return (
    <Drawer isOpen={!!list} onOpenChange={(on) => !on && close()} size="xl" overlayClassName="veil" className="panel" aria-label={at?.title || 'Details'}>
      {at && <>
        <div className="panel-head"><h2 ref={title} tabIndex={-1}>{at.title}</h2><span className="panel-acts"><Button variant="secondary" size="small" iconOnly leadingIcon={RiCloseLine} aria-label="Close" title="Close" onClick={close} /></span></div>
        <div className="panel-body"><p className="def">{at.def}</p><DataTable key={at.title} name="trc-setter-people" cols={at.cols} rows={at.rows} total={at.total} /></div>
      </>}
    </Drawer>
  );
}
