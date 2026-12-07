// When a webinar's audience came in (pure, tested): the room can be open hours before the webinar starts.

/** The middle (median) of each person's first join, or null when nobody joined. */
export function audienceMiddle(evs: ReadonlyArray<{ event: string; participant_key: string; at: Date }>): Date | null {
  const first = new Map<string, number>();
  for (const e of evs) if (e.event.endsWith("joined")) first.set(e.participant_key, Math.min(first.get(e.participant_key) ?? Infinity, e.at.getTime()));
  const t = [...first.values()].sort((a, b) => a - b);
  return t.length ? new Date(t[Math.floor((t.length - 1) / 2)]!) : null;
}

