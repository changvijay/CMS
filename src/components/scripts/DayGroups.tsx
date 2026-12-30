import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { CalendarBlank, Camera, CaretRight, CheckCircle, CheckSquare, NotePencil, WarningCircle } from '@phosphor-icons/react';
import type { Priority, ScriptStatus } from '../../services/scriptsApi';
import { StatusDot } from './shared';
import { PRIORITY_LABEL, STATUS_LABEL } from './util';

interface DayItemBase { id: string; title: string; href?: string; linkState?: unknown; owner?: { id: string; name: string } }
export type DayItem =
  | (DayItemBase & { kind: 'script'; status: ScriptStatus })
  | (DayItemBase & { kind: 'todo'; completed: boolean; priority: Priority })
  | (DayItemBase & { kind: 'shoot'; completed: boolean; /** Where, and who records. */ about: string });

interface Group { key: string; title: string; icon: ReactNode; about?: string; items: DayItem[] }

const isDone = (i: DayItem) => (i.kind === 'script' ? i.status === 'completed' : i.completed);
const openCount = (items: DayItem[]) => items.filter((i) => !isDone(i)).length;
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
/** "2 scripts, 1 to-do", without the kind that isn't there. */
const contents = (items: DayItem[]) => {
  const scripts = items.filter((i) => i.kind === 'script').length;
  const todos = items.filter((i) => i.kind === 'todo').length;
  const shoots = items.length - scripts - todos;
  return [scripts && plural(scripts, 'script'), todos && plural(todos, 'to-do'), shoots && plural(shoots, 'shoot')].filter(Boolean).join(', ');
};

function groupByKind(items: DayItem[]): Group[] {
  return [
    { key: 'script', title: 'Scripts', icon: <span className="sv-day-icon s"><NotePencil size={18} weight="fill" /></span>, items: items.filter((i) => i.kind === 'script') },
    { key: 'todo', title: 'To-dos', icon: <span className="sv-day-icon t"><CheckSquare size={18} weight="fill" /></span>, items: items.filter((i) => i.kind === 'todo') },
    { key: 'shoot', title: 'Shoots', icon: <span className="sv-day-icon f"><Camera size={18} weight="fill" /></span>, items: items.filter((i) => i.kind === 'shoot') },
  ].filter((g) => g.items.length);
}

/** One group per person; whoever has the most left to do comes first. */
function groupByOwner(items: DayItem[]): Group[] {
  const groups = new Map<string, Group>();
  for (const item of items) {
    if (!item.owner) continue;
    const { id, name } = item.owner;
    if (!groups.has(id)) groups.set(id, { key: id, title: name, icon: <span className="sv-day-icon who">{name.charAt(0).toUpperCase()}</span>, items: [] });
    groups.get(id)!.items.push(item);
  }
  return [...groups.values()].map((g) => ({ ...g, about: contents(g.items) }))
    .sort((a, b) => openCount(b.items) - openCount(a.items) || a.title.localeCompare(b.title));
}

/**
 * What the calendar popup shows for one day: a summary, then the work in groups, unfinished first.
 * Grouped by person with `byOwner`, otherwise into scripts, to-dos and shoots. `late` = the day is over, so open work is overdue.
 */
export default function DayGroups({ items, late, byOwner = false, empty, actions }: { items: DayItem[]; late: boolean; byOwner?: boolean; empty: string; actions?: ReactNode }) {
  const open = openCount(items);
  const done = items.length - open;
  return (
    <div className="sv-day">
      {items.length === 0 ? (
        <div className="sv-day-empty"><CalendarBlank size={28} weight="duotone" aria-hidden="true" /><p className="body-6">{empty}</p></div>
      ) : (
        <>
          <p className="sv-day-sum">
            {open > 0 && (late
              ? <span className="late"><WarningCircle size={16} weight="fill" aria-hidden="true" />{open} overdue</span>
              : <span className="open"><CalendarBlank size={16} weight="fill" aria-hidden="true" />{open} to finish</span>)}
            {done > 0 && <span className="done"><CheckCircle size={16} weight="fill" aria-hidden="true" />{done} done</span>}
          </p>
          {(byOwner ? groupByOwner(items) : groupByKind(items)).map((g) => (
            <section key={g.key} className="sv-day-group" aria-label={g.title}>
              <header>
                {g.icon}
                <h4 className="title-3">{g.title}</h4>
                <span className="caption-2 sv-soft">{g.about ?? g.items.length}</span>
              </header>
              <ul>
                {[...g.items].sort((a, b) => Number(isDone(a)) - Number(isDone(b))).map((i) => <Row key={`${i.kind}${i.id}`} item={i} late={late} showKind={byOwner} />)}
              </ul>
            </section>
          ))}
        </>
      )}
      {actions && <div className="sv-day-actions">{actions}</div>}
    </div>
  );
}

function Row({ item, late, showKind }: { item: DayItem; late: boolean; showKind: boolean }) {
  const done = isDone(item);
  const overdue = late && !done;
  // The badge says the one thing that matters most; the rest goes in the small line under the title.
  const about = [
    showKind && item.kind !== 'shoot' && (item.kind === 'script' ? 'Script' : 'To-do'),
    item.kind === 'shoot' && item.about,
    item.kind === 'script' && overdue && STATUS_LABEL[item.status],
    item.kind === 'todo' && !done && `${PRIORITY_LABEL[item.priority]} priority`,
  ].filter(Boolean).join(' · ');
  const body = (
    <>
      <span className="sv-day-text">
        <span className="body-5">{item.title}</span>
        {about && <span className="sv-day-about caption-5">{about}</span>}
      </span>
      {done ? <span className="sv-badge sv-st-completed"><CheckCircle size={14} weight="fill" aria-hidden="true" />Done</span>
        : overdue ? <span className="sv-badge sv-day-late">Overdue</span>
          : item.kind === 'script' ? <span className={`sv-badge sv-st-${item.status}`}><StatusDot status={item.status} />{STATUS_LABEL[item.status]}</span>
            : <span className="sv-badge">To do</span>}
      {item.href && <CaretRight size={14} className="sv-soft" aria-hidden="true" />}
    </>
  );
  return <li className={done ? 'done' : ''}>{item.href ? <Link to={item.href} state={item.linkState}>{body}</Link> : <div>{body}</div>}</li>;
}
