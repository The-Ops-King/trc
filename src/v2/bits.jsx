import { RiArrowDownLine, RiArrowUpLine, RiInboxLine } from '@remixicon/react';
import { Avatar } from '@board/components/base/avatar/avatar';
import { Chip } from '@board/components/base/badges/chip';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from './shad/empty.tsx';

/** "Up 10%, was 60%. Statistically insignificant." as a colored chip and the rest in plain words. */
export function Change({ c, tail = '' }) {
  const [, dir, pct, rest] = c.text.match(/^(Up|Down) (\d[\d,]*%), (.*)$/) || [];
  if (!dir) return <span className="delta">{c.text}{tail}</span>;
  const Arrow = dir === 'Up' ? RiArrowUpLine : RiArrowDownLine;
  return <span className="delta"><Chip variant="caption" color={c.good === null ? 'soft' : c.good ? 'lime' : 'rose'} className={`chg ${c.good === null ? 'flat' : ''}`}><Arrow aria-hidden />{dir} {pct}</Chip><span>{rest}{tail}</span></span>;
}

const TONE = { Showed: 'lime', Closed: 'lime', Bought: 'lime', Counted: 'lime', 'No-show': 'rose', Refund: 'rose', Lost: 'rose', Cancelled: 'yellow', 'Not logged': 'yellow', Attended: 'lime', Stayed: 'lime', 'On target': 'lime', Below: 'rose', 'In progress': 'yellow' };
/** An outcome in a table: always the word, the color only helps. */
export const Status = ({ children }) => (children ? <Chip variant="caption" color={TONE[children] || 'blue'}>{children}</Chip> : null);

export const Face = ({ name, size = 'sm' }) => <Avatar size={size} className="face" aria-hidden="true" initials={name === 'No closer' ? '?' : name.split(/\s+/).map((x) => x[0]).slice(0, 2).join('').toUpperCase()} />;

export const Nothing = ({ title, children, icon: Icon = RiInboxLine }) => (
  <Empty className="gap-3 p-6 md:p-8"><EmptyHeader><EmptyMedia variant="icon"><Icon aria-hidden /></EmptyMedia><EmptyTitle className="text-base">{title}</EmptyTitle>{children && <EmptyDescription>{children}</EmptyDescription>}</EmptyHeader></Empty>
);
