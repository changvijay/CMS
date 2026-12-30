import { useState, type ReactNode } from 'react';
import { CaretLeft, CaretRight } from '@phosphor-icons/react';
import { localToday } from '../../services/scriptsApi';
import { Modal } from '../workspace/ui';
import type { useCalendar } from './useCalendar';
import { formatDay } from './util';

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** `labels` is for large calendars: small capsules under the counts of a day, as many as fit. */
export type DayCounts = Map<string, { scripts: number; todos: number; shoots?: number; labels?: string[] }>;

/** Week or month grid (weeks start on Sunday) with the counts of each day. Clicking a day opens it in a popup with `children`; `who` is added to its title, `tools` go beside the week and month buttons. `shoots` names those in the legend too. With `cell`, a day shows that instead of counts, and is opened by the page itself. */
export default function CalendarGrid({ calendar, byDay, loading, who, tools, shoots = false, cell, children }: { calendar: Omit<ReturnType<typeof useCalendar>, 'setPicked'> & { setPicked: (day: string) => void }; byDay: DayCounts; loading: boolean; who?: string; tools?: ReactNode; shoots?: boolean; cell?: (day: string) => { content: ReactNode; about: string }; children?: ReactNode }) {
  const { today, view, setView, picked, setPicked, days, label, step, showsToday, goToday, isOutside } = calendar;
  const [open, setOpen] = useState(false);
  const day = picked === today ? `Today, ${formatDay(picked, { day: 'numeric', month: 'long' })}` : formatDay(picked, { weekday: 'long', day: 'numeric', month: 'long' });
  return (
    <section className="sv-card sv-cal">
      <div className="sv-card-head">
        <div className="sv-row">
          <button type="button" className="sv-icon-btn" onClick={() => step(-1)} aria-label={`Previous ${view}`}><CaretLeft size={16} weight="bold" /></button>
          <h2 className="title-2 sv-cal-label" aria-live="polite">{label}</h2>
          <button type="button" className="sv-icon-btn" onClick={() => step(1)} aria-label={`Next ${view}`}><CaretRight size={16} weight="bold" /></button>
          {!showsToday && <button type="button" className="sv-link" onClick={goToday}>Today</button>}
        </div>
        <div className="sv-row">
          {tools}
          <div className="sv-seg" role="group" aria-label="Calendar view">
            <button type="button" className={view === 'week' ? 'active' : ''} aria-pressed={view === 'week'} onClick={() => setView('week')}>Week</button>
            <button type="button" className={view === 'month' ? 'active' : ''} aria-pressed={view === 'month'} onClick={() => setView('month')}>Month</button>
          </div>
        </div>
      </div>

      <div className={`sv-cal-grid ${view}`} role="grid" aria-label={label} aria-busy={loading}>
        {WEEKDAYS.map((w) => <div key={w} className="sv-cal-wd caption-3" role="columnheader">{w}</div>)}
        {days.map((d) => {
          const key = localToday(d);
          const c = byDay.get(key);
          const outside = isOutside(d);
          const past = key < today;
          const own = cell?.(key);
          return (
            <button key={key} type="button" role="gridcell" aria-haspopup={own ? undefined : 'dialog'} aria-selected={picked === key}
              className={`sv-cal-day ${key === today ? 'today' : ''} ${picked === key ? 'picked' : ''} ${outside ? 'outside' : ''} ${past ? 'past' : ''}`}
              aria-label={`${d.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })}${own ? own.about : c ? `, ${c.scripts} scripts, ${c.todos} to-dos${c.shoots ? `, ${c.shoots} shoots` : ''}` : ''}`}
              onClick={() => { setPicked(key); setOpen(!own); }}>
              <span className="sv-cal-num">{d.getDate()}</span>
              {own ? own.content : <span className="sv-cal-marks" aria-hidden="true">
                {c?.scripts ? <i className={`s ${past ? 'late' : ''}`}>{c.scripts}</i> : null}
                {c?.todos ? <i className={`t ${past ? 'late' : ''}`}>{c.todos}</i> : null}
                {c?.shoots ? <i className={`f ${past ? 'late' : ''}`}>{c.shoots}</i> : null}
              </span>}
              {c?.labels && (
                <span className="sv-cal-labels" aria-hidden="true">
                  {c.labels.map((label, i) => <span key={i} className={past ? 'late' : ''} title={label}>{label}</span>)}
                </span>
              )}
            </button>
          );
        })}
      </div>
      {!cell && <p className="sv-cal-legend caption-5">
        <span className="lg s">Script deadline</span><span className="lg t">Open to-do</span>{shoots && <span className="lg f">Shoot</span>}<span className="lg late">Past due</span>
      </p>}

      {open && <Modal title={who ? `${day} · ${who}` : day} onClose={() => setOpen(false)}>{children}</Modal>}
    </section>
  );
}
