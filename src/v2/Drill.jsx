import { RiArrowLeftLine, RiCloseLine, RiExternalLinkLine } from '@remixicon/react';
import { Fragment, useEffect, useMemo, useRef } from 'react';
import { Button, ButtonLink } from '@board/components/base/buttons/button';
import { Drawer } from '@board/components/base/drawer/drawer';
import { Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from './shad/breadcrumb.tsx';
import { Change, Face, Status } from './bits.jsx';
import Bars from './Bars.jsx';
import DataTable from './DataTable.jsx';
import { DEF } from '../lib/v2/definitions.ts';
import { compare, fair, numbers } from '../lib/v2/metrics.ts';
import { rangeOf, beforeOf, buckets, spanOf } from '../lib/v2/dates.mjs';
import { read, write, partsOf, splitsOf, personOf, countedIn, PARTS } from '../lib/v2/drill.ts';
import { show, under, of, usd, usdShort, dayText, rangeText, word, STATUS, RESULT, TYPE } from './format.js';

export const money = (k) => DEF[k].unit === 'Dollars';
/** Series for a chart of some numbers: the first is the one the chart is about. */
const SLOT = { noshow: 'muted', cancelled: 2, neverRebooked: 2, rescheduled: 3, unlogged: 4 };
export const seriesOf = (keys) => keys.map((k, i) => ({ key: k, label: DEF[k].name, slot: i ? SLOT[k] : 1 }));
/** People can have calls in two bars, so the bars can add up to more than the total. */
export const overlap = (k, unit) => (DEF[k].unit === 'Prospects' ? `Someone with calls in two ${unit}s counts in both` : DEF[k].unit === 'People' ? `Someone who registered in two ${unit}s counts in both` : '');
export const moneyAxis = (k) => (money(k) ? { format: usd, axis: usdShort } : {});

const DIM = { closer: 'By closer', source: 'By source', type: 'By call type', campaign: 'By campaign', day: 'By day', week: 'By week', month: 'By month' };
/** A rate or a median can't be drawn as bars that add up, so its chart shows what it's made of. */
const chartOf = (k, now, cancels) => (k === 'showRate' ? partsOf(k, now, cancels) : ({ closeRate: ['closes'], callClose: ['closes'], daysToClose: ['closes'], leadToBooked: ['leadsBooked'], leadToClosed: ['leadsClosed'], roas: ['adCash'], costPerLead: ['leads'], costPerClose: ['closes'], optIn: ['adLeads'], attendRate: ['attended'] }[k] || [k]));

const got = (r) => (r.closed ? 'Bought' : r.showed ? 'Showed' : r.booked ? 'Booked' : 'Didn\'t book');
/** Columns for each kind of record. A name opens that person's history. */
const COLS = (closer, open, known) => {
  const name = (label) => ({ key: 'name', label, get: (r) => r.name, cell: (r) => (known(r.personId) ? <button type="button" className="linky" onClick={() => open(r.personId)}>{r.name}</button> : r.name) });
  const day = (label) => ({ key: 'day', label, get: (r) => r.day, cell: (r) => dayText(r.day, true) });
  const type = { key: 'type', label: 'Type', get: (r) => TYPE[r.type] }, who = { key: 'closer', label: 'Closer', get: (r) => closer(r.closer) }, status = { key: 'status', label: 'Outcome', get: (r) => STATUS[r.status], cell: (r) => <Status>{STATUS[r.status]}</Status> }, result = { key: 'result', label: 'Result', get: (r) => word(RESULT, r.disposition) };
  return {
    people: [name('Prospect'), day('Call'), status, type, who, result, { key: 'calls', label: 'Calls', num: true, get: (r) => r.calls }],
    calls: [name('Prospect'), day('Call'), status, type, who, result],
    waiting: [name('Prospect'), { key: 'waiting', label: 'Days since call', num: true, get: (r) => r.waiting }, day('Last attended'), type, who],
    sales: [name('Client'), day('Closed'), who, { key: 'value', label: 'Contract value', num: true, get: (r) => r.value, cell: (r) => (r.value ? usd(r.value) : r.depositOnly ? 'Deposit only' : 'Not filed') }, { key: 'days', label: 'Days to close', num: true, get: (r) => r.daysToClose }, type],
    payments: [name('Client'), day('Paid'), { key: 'amount', label: 'Amount', num: true, get: (r) => r.amount, cell: (r) => usd(r.amount) }, { key: 'via', label: 'Paid through', get: (r) => r.via }, { key: 'deposit', label: 'Deposit', get: (r) => (r.deposit ? 'Deposit' : '') }, type, who],
    leads: [name('Lead'), day('Registered'), { key: 'source', label: 'Source', get: (r) => r.source }, { key: 'campaign', label: 'Campaign', get: (r) => r.campaign }, { key: 'got', label: 'Got to', get: got, cell: (r) => <Status>{got(r)}</Status> }, { key: 'cash', label: 'Cash', num: true, get: (r) => r.cash, cell: (r) => usd(r.cash) }],
    ads: [day('Day'), { key: 'campaign', label: 'Campaign', get: (r) => r.campaign }, { key: 'spend', label: 'Spend', num: true, get: (r) => r.spend, cell: (r) => usd(r.spend) }, { key: 'views', label: 'Page views', num: true, get: (r) => r.views }],
    webinars: [day('Webinar'), { key: 'sales', label: '$97 sales', num: true, get: (r) => r.sales }, { key: 'cash', label: '$97 cash', num: true, get: (r) => r.cash, cell: (r) => (r.cash === null ? 'Not typed' : usd(r.cash)) }],
    room: [name('Person'), day('Webinar'), { key: 'stayed', label: 'Stayed for the pitch', get: (r) => (r.stayed === undefined ? '' : r.stayed === null ? 'Not known' : r.stayed ? 'Yes' : 'No') }, { key: 'source', label: 'Source', get: (r) => r.source }],
  };
};
const sum = (rows, k) => rows.reduce((t, r) => t + (r[k] || 0), 0);
const TOTAL = {
  ads: (rows) => ({ day: 'Total', spend: usd(sum(rows, 'spend')), views: sum(rows, 'views').toLocaleString('en-US') }),
  webinars: (rows) => ({ day: 'Total', sales: sum(rows, 'sales'), cash: usd(sum(rows, 'cash')) }),
  sales: (rows) => ({ name: `${rows.length} total`, value: rows.some((r) => r.value) ? usd(rows.reduce((t, r) => t + (r.value || 0), 0)) + (rows.some((r) => !r.value && !r.depositOnly) ? '+' : '') : '' }),
  payments: (rows) => ({ name: 'Total', amount: usd(rows.reduce((t, r) => t + r.amount, 0)) }),
  leads: (rows) => ({ name: `${rows.length} total`, cash: usd(rows.reduce((t, r) => t + r.cash, 0)) }),
};

/** One number, what it's made of, and a way into each part, as deep as one person's history. BoardUI's drawer keeps focus inside and gives it back. */
export default function Drill({ ctx, path }) {
  const last = useRef(null);
  if (path) last.current = { ctx, path }; // what was open stays drawn while the drawer slides away
  const close = () => ctx.go({ open: '' }), was = last.current, now = was?.path.now;
  const drawn = was && (path ? was : { ...was, ctx: { ...was.ctx, go: () => {} } }); // a click while it slides away must not open it again
  return (
    <Drawer isOpen={!!path} onOpenChange={(on) => !on && close()} size="xl" overlayClassName="veil" className="panel" aria-label={!was ? 'Details' : now.person ? personOf(was.ctx.data, now.person).name : DEF[now.metric].name}>
      {drawn && <Inside {...drawn} close={close} />}
    </Drawer>
  );
}

function Inside({ ctx, path, close }) {
  const { data, go, range, opts, closer, weekdays } = ctx;
  const at = path.now, m = useMemo(() => numbers(data, at.range, at.opts), [path]); // eslint-disable-line
  const k = at.metric, d = DEF[k], now = m[k];
  const to = (steps) => go({ open: write(steps) }), deeper = (...more) => to([...path.steps, ...more]);
  const title = useRef(null), top = useRef(null), id = write(path.steps);
  useEffect(() => { top.current.scrollTop = 0; title.current.focus({ preventScroll: true }); }, [id]);

  const value = (dim, v) => (dim === 'closer' ? closer(v === 'none' ? null : v) : dim === 'type' ? TYPE[v] : dim === 't' ? rangeText({ from: v.slice(0, 10), to: v.slice(11) }) : dim === 'p' ? personOf(data, v).name : dim === 'm' ? DEF[v].name : v);
  const crumbs = path.steps.map(([dim, v], i) => ({ name: value(dim, v) + (dim === 't' ? ':' : ''), shown: dim === 'p' ? '' : show(numbers(data, path.levels[i].range, path.levels[i].opts)[path.levels[i].metric]), steps: path.steps.slice(0, i + 1) }));
  // the filters picked on the page still apply in here, so they're named
  const kept = ['closer', 'type', 'source', 'campaign'].flatMap((f) => [].concat(opts[f] || []).map((v) => value(f, v)));
  return (
    <>
      <div className="panel-head">
        <Breadcrumb className="crumbs" aria-label="How you got here"><BreadcrumbList>{crumbs.map((c, i) => <Fragment key={i}>{i > 0 && <BreadcrumbSeparator />}<BreadcrumbItem>{i < crumbs.length - 1 ? <BreadcrumbLink onClick={() => to(c.steps)}>{c.name} {c.shown}</BreadcrumbLink> : <BreadcrumbPage className="font-medium">{c.name} {c.shown}</BreadcrumbPage>}</BreadcrumbItem></Fragment>)}</BreadcrumbList></Breadcrumb>
        <span className="panel-acts">{crumbs.length > 1 && <Button variant="secondary" size="small" iconOnly leadingIcon={RiArrowLeftLine} aria-label="Up one level" title="Up one level" onClick={() => to(path.steps.slice(0, -1))} />}<Button variant="secondary" size="small" iconOnly leadingIcon={RiCloseLine} aria-label="Close" title="Close" onClick={close} /></span>
      </div>
      <div className="panel-body" ref={top}>
        {at.person ? <Person key={id} {...{ data, closer, k, m: now, id: at.person, title }} /> : <Level key={id} {...{ ctx, at, m, k, d, now, deeper, title, kept, range, weekdays }} />}
      </div>
    </>
  );
}

function Level({ ctx, at, m, k, d, now, deeper, title, kept, weekdays }) {
  const { data, closer } = ctx;
  const whole = at.timed ? rangeOf(`${at.range.from}_${at.range.to}`, data.today, data.trackedFrom) : ctx.range;
  const before = now.today ? null : beforeOf(whole, data.trackedFrom, data.today, weekdays);
  const vs = before && !now.none && fair(data, k, before) && compare(now, numbers(data, before, at.opts)[k], d.better, show);
  const parts = partsOf(k, m, at.opts.cancels), splits = useMemo(() => splitsOf(data, at, data.today), [data, at]);
  const keys = chartOf(k, m, at.opts.cancels), n = spanOf(at.range);
  const points = useMemo(() => {
    if (now.today || n < 2) return null;
    const b = buckets(at.range, data.today, n <= 92 ? 'day' : n <= 366 ? 'week' : 'month');
    return { unit: b.unit, list: b.list.map((p) => { const x = numbers(data, p, at.opts); return { ...p, ...Object.fromEntries(keys.map((key) => [key, x[key].value])) }; }) };
  }, [data, at]); // eslint-disable-line
  const dates = (r) => ['t', `${r.from}_${r.to}`], same = (r) => r.from === at.range.from && r.to === at.range.to;
  return (
    <>
      <div className="level">
        <h2 ref={title} tabIndex={-1}>{d.name}</h2>
        <b className="big">{show(now)}</b>
        <p className="sub">{[now.today ? 'As of today, whatever the dates' : rangeText(at.range), ...kept].join(', ')}. {under(now)}</p>
        {vs && <Change c={{ ...vs, text: vs.text.replace(/\.$/, '') }} tail={` (${rangeText(before)}).`} />}
        <p className="def">{d.def}{d.note ? ` ${d.note}` : ''}</p>
      </div>
      {parts.length > 0 && <section className="part"><h3>{PARTS[k].title}</h3><div className="panel-nums">{parts.map((x) => <button type="button" key={x} className="tile" onClick={() => deeper(['m', x])}><span className="tile-main"><span className="label">{DEF[x].name}</span><b className="mid">{show(m[x])}</b></span></button>)}</div></section>}
      {points && <Bars key={`${k}${at.range.from}${at.range.to}`} unit={points.unit} height={200} points={points.list} series={seriesOf(keys)} {...moneyAxis(keys[0])} note={[keys[0] === k || keys.length > 1 ? '' : `Shows ${DEF[keys[0]].name.toLowerCase()}`, points.list.length > 1 && overlap(keys[0], points.unit)].filter(Boolean).join('. ')}
        onPick={(p, x) => deeper(...(x === k ? [] : [['m', x]]), dates(p))}
        zoom={(r) => <><b>{show(numbers(data, r, at.opts)[k])}</b>{!same(r) && <Button variant="secondary" size="small" onClick={() => deeper(dates(r))}>Open these dates</Button>}</>} />}
      {splits.length > 0 && <div className="splits">{splits.map((s) => {
        const top = Math.max(...s.rows.map((r) => Math.abs(r.m.value || 0)));
        return (
          <section key={s.dim} className="part"><h3>{DIM[s.dim]}</h3>
            <ul>{s.rows.map((r) => (
              <li key={r.step[1]}><button type="button" className="split" onClick={() => deeper(r.step)}>
                <span className="fill" style={{ width: `${top ? (Math.abs(r.m.value || 0) / top) * 100 : 0}%` }} />
                <span>{r.range ? rangeText(r.range) : s.dim === 'closer' ? closer(r.step[1] === 'none' ? null : r.step[1]) : s.dim === 'type' ? TYPE[r.step[1]] : r.step[1]}</span>
                <span className="amt">{r.m.kind === 'pct' && r.m.den > 0 && <em>{of(r.m)}{r.m.small ? ', statistically insignificant' : ''}</em>}<b>{show(r.m)}</b></span>
              </button></li>
            ))}</ul>
            {s.extra > 0 && <p className="muted small">Adds up to {s.extra} more than {show(now)}: someone with records in more than one of these counts in each.</p>}
          </section>
        );
      })}</div>}
      <section className="part"><h3>The records behind it</h3>
        <p className="muted small">{now.list === 'ads' || now.list === 'webinars' ? 'One row per day.' : 'Click a name for that person\'s history.'}</p>
        <DataTable name={`trc-${k}`} cols={COLS(closer, (p) => deeper(['p', p]), (p) => !!p && !!data.people[p])[now.list]} rows={now.rows} total={TOTAL[now.list]} /></section>
    </>
  );
}

function Person({ data, closer, k, m, id, title }) {
  const p = personOf(data, id), counted = countedIn(k, m, id, p);
  const what = (e) => ({ lead: 'Registered', payment: e.amount < 0 ? 'Refund' : 'Payment', pending: 'Payment not landed', webinar: 'At the webinar' }[e.kind] || (e.followUp ? 'Follow-up call' : 'Call'));
  const detail = (e) => (e.kind === 'lead' ? [e.session && `for the ${dayText(e.session)} webinar`, e.source, e.campaign !== 'No campaign' && e.campaign].filter(Boolean).join(', ') : e.kind === 'payment' || e.kind === 'pending' ? [usd(e.amount), e.deposit && 'deposit'].filter(Boolean).join(', ')
    : e.kind === 'webinar' ? (e.stayed ? 'Stayed for the pitch' : 'Left before the pitch') : [STATUS[e.status], word(RESULT, e.disposition), e.value && `contract ${usd(e.value)}`, TYPE[e.type]].filter(Boolean).join(', '));
  const from = (e) => ({ lead: 'GHL form', payment: e.via, pending: e.via, webinar: 'Zoom' }[e.kind] || 'GHL Sales Call');
  const value = p.sales.reduce((t, x) => t + (x.value || 0), 0);
  const facts = [['Paid so far', usd(p.paid)], ['Contract value', p.sales.length ? (value ? usd(value) + (p.sales.some((x) => !x.value) ? '+' : '') : 'Not filed') : 'No sale'], ['Source', p.source], ['Campaign', p.campaign]];
  return (
    <>
      <div className="level">
        <div className="who"><Face name={p.name} size="lg" /><h2 ref={title} tabIndex={-1}>{p.name}</h2></div>
        <p className="sub">{p.url ? <ButtonLink variant="secondary" size="small" className="mt-2" trailingIcon={RiExternalLinkLine} href={p.url} target="_blank" rel="noreferrer">Open in GHL</ButtonLink> : 'There\'s no contact in GHL to open.'}</p>
      </div>
      <div className="panel-nums">{facts.map(([a, b]) => <div key={a} className="tile"><span className="tile-main"><span className="label">{a}</span><b className="mid">{b}</b></span></div>)}</div>
      <section className="part"><h3>Everything on record</h3>
        <DataTable name="trc-person" rows={p.events}
          cols={[{ key: 'day', label: 'Date', get: (e) => e.day, cell: (e) => dayText(e.day, true) }, { key: 'what', label: 'What', get: what }, { key: 'detail', label: 'Details', get: detail }, { key: 'closer', label: 'Closer', get: (e) => (e.kind === 'lead' || e.kind === 'webinar' ? '' : closer(e.closer)) },
            { key: 'in', label: `In ${DEF[k].name}`, get: (e) => (counted.has(e.id) ? 'Counted' : ''), cell: (e) => counted.has(e.id) && <Status>Counted</Status> }, { key: 'from', label: 'Comes from', get: from }]} /></section>
      {p.flags.length > 0 && <section className="part"><h3>Needs checking</h3><ul className="fixes">{p.flags.map((f) => <li key={f.id + f.what}>{f.what}{f.day ? ` (${dayText(f.day)})` : ''}. {f.fix}.</li>)}</ul></section>}
    </>
  );
}
