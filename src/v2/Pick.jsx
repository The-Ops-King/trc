import { RiArrowDownSLine, RiCloseLine } from '@remixicon/react';
import { useState } from 'react';
import { Button } from '@board/components/base/buttons/button';
import { Checkbox } from '@board/components/base/checkbox/checkbox';
import { Popover, PopoverTrigger } from '@board/components/base/popover/popover';
import { SearchField } from '@board/components/base/search-field/search-field';

/** Everyone by default, then tick one or a few. options: [{ value, label, group }]; a group's name goes above its first option. */
export default function Pick({ all, many, options, value, onChange }) {
  const [q, setQ] = useState('');
  const names = value.map((v) => options.find((o) => o.value === v)?.label);
  const flip = (v) => onChange(value.includes(v) ? value.filter((x) => x !== v) : options.map((o) => o.value).filter((x) => x === v || value.includes(x)));
  const list = options.filter((o) => o.label.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <div className="pick">
      <PopoverTrigger onOpenChange={() => setQ('')}>
        <Button variant="secondary" className={value.length ? 'picked' : ''} trailingIcon={RiArrowDownSLine}>{!value.length ? all : value.length < 3 ? names.join(', ') : `${value.length} ${many}`}</Button>
        <Popover aria-label={all} placement="bottom start" className="slim w-64" dialogClassName="gap-1 p-1">
          {options.length > 7 && <SearchField size="small" shape="rounded" aria-label={`Search ${many}`} placeholder={`Search ${many}`} value={q} onChange={setQ} className="mb-1" fieldClassName="search" />}
          <div className="choices">
            {!q && <Checkbox className="choice" isSelected={!value.length} onChange={() => onChange([])}>{all}</Checkbox>}
            {list.map((o, i) => (
              <div key={o.value}>
                {o.group && o.group !== list[i - 1]?.group && <p className="muted small">{o.group}</p>}
                <Checkbox className="choice" isSelected={value.includes(o.value)} onChange={() => flip(o.value)}>{o.label}</Checkbox>
              </div>
            ))}
            {!list.length && <p className="muted small">No {many} match that</p>}
          </div>
        </Popover>
      </PopoverTrigger>
      {value.length > 0 && <Button variant="secondary" iconOnly leadingIcon={RiCloseLine} aria-label={`Show ${all.toLowerCase()}`} title={`Show ${all.toLowerCase()}`} onClick={() => onChange([])} />}
    </div>
  );
}
