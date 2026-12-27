import { CalendarDate } from '@internationalized/date';
import { RiArrowDownSLine, RiArrowLeftSLine, RiArrowRightSLine, RiCalendarLine } from '@remixicon/react';
import { useState } from 'react';
import { Button } from '@board/components/base/buttons/button';
import { DateRangeCalendar } from '@board/components/base/date-picker/date-calendar';
import { Popover, PopoverTrigger } from '@board/components/base/popover/popover';
import { SegmentedControl, SegmentedControlItem } from '@board/components/base/segmented-control/segmented-control';
import { isDay, rangeOf, stepOf } from '../lib/v2/dates.mjs';
import { rangeText } from './format.js';

const TABS = {
  This: [['this-day', 'Today'], ['this-week', 'This week'], ['this-month', 'This month'], ['this-quarter', 'This quarter'], ['this-year', 'This year']],
  Last: [['last-7', 'Last 7 days'], ['last-30', 'Last 30 days'], ['last-60', 'Last 60 days'], ['last-90', 'Last 90 days'], ['last-180', 'Last 180 days'],
    ['last-week', 'Last week'], ['last-month', 'Last month'], ['last-quarter', 'Last quarter'], ['last-year', 'Last year'], ['all', 'All time']],
  Next: [['next-7', 'Next 7 days'], ['next-week', 'Next week'], ['next-month', 'Next month']],
  Custom: [],
};
const nameOf = (key) => Object.values(TABS).flat().find(([k]) => k === key)?.[1];

const toDate = (d) => new CalendarDate(...d.split('-').map(Number));

/** BoardUI's popover and calendar around our own periods, because its built-in ones use the viewer's time zone and end "This month" in the future. */
export default function DateFilter({ value, range, today, start, lastDay, onChange }) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState('Last');
  const [from, setFrom] = useState(range.from), [to, setTo] = useState(range.to), [shown, setShown] = useState(toDate(range.to));
  const toggle = (on) => {
    if (on) { setTab(Object.keys(TABS).find((t) => TABS[t].some(([k]) => k === value)) || 'Custom'); setFrom(range.from); setTo(range.to); setShown(toDate(range.from)); }
    setOpen(on);
  };
  const pick = (k) => { onChange(k); setOpen(false); };
  const step = (dir, label, Icon) => {
    const k = stepOf(range, dir, today, start, lastDay), to = k && rangeText(rangeOf(k, today, start));
    return <Button variant="secondary" iconOnly leadingIcon={Icon} className="step" aria-label={k ? `${label}: ${to}` : `${label}: nothing there`} title={to || 'Nothing there'} aria-disabled={!k} onClick={() => k && pick(k)} />;
  };
  const ok = isDay(from) && isDay(to), wide = typeof window !== 'undefined' && window.innerWidth >= 760;
  const typed = (set) => (e) => { set(e.target.value); if (isDay(e.target.value)) setShown(toDate(e.target.value)); };
  return (
    <div className="date">
      {step(-1, 'Period before', RiArrowLeftSLine)}
      <PopoverTrigger isOpen={open} onOpenChange={toggle}>
        <Button variant="secondary" leadingIcon={RiCalendarLine} trailingIcon={RiArrowDownSLine}>{nameOf(value) || rangeText(range)}</Button>
        <Popover aria-label="Pick dates" placement="bottom start" className={`max-w-[calc(100vw-20px)] overflow-y-auto ${tab === 'Custom' && wide ? 'w-[700px]' : 'w-[350px]'}`} dialogClassName="p-0 sm:p-1.5">
          <SegmentedControl aria-label="Which way" className="seg flex" selectedKeys={[tab]} onSelectionChange={(k) => setTab([...k][0])}>{Object.keys(TABS).map((t) => <SegmentedControlItem key={t} id={t} className="flex-1">{t}</SegmentedControlItem>)}</SegmentedControl>
          {tab === 'Custom' ? (
            <div className="custom">
              <div className="custom-dates">
                <label>From<input className="input" type="date" value={from} onChange={typed(setFrom)} /></label>
                <label>To<input className="input" type="date" value={to} onChange={typed(setTo)} /></label>
              </div>
              <DateRangeCalendar aria-label="Dates" visibleMonths={wide ? 2 : 1} showToday={false} firstDayOfWeek="mon" focusedValue={shown} onFocusChange={setShown}
                value={ok ? { start: toDate(from < to ? from : to), end: toDate(from < to ? to : from) } : null} onChange={(r) => { setFrom(r.start.toString()); setTo(r.end.toString()); }} />
              <Button className="w-full" disabled={!ok} onClick={() => pick(from <= to ? `${from}_${to}` : `${to}_${from}`)}>{ok ? `Show ${rangeText(from <= to ? { from, to } : { from: to, to: from })}` : 'Pick both dates'}</Button>
            </div>
          ) : (
            <div className="presets">{TABS[tab].map(([k, label]) => (
              <button type="button" key={k} aria-pressed={value === k} onClick={() => pick(k)}><span>{label}</span><span className="muted">{rangeText(rangeOf(k, today, start))}</span></button>
            ))}</div>
          )}
        </Popover>
      </PopoverTrigger>
      {step(1, 'Period after', RiArrowRightSLine)}
    </div>
  );
}
