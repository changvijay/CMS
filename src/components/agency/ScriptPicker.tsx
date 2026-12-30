import { useEffect, useState } from 'react';
import { AgencySessionError, type AgencyFinanceApi, type MoneyEntry } from '../../services/agency';
import { errorMessage } from '../../utils/errors';
import { formatDay } from '../scripts/util';
import { knownScripts } from './moneyMemory';

export type PickedScript = Pick<MoneyEntry, 'script_id' | 'user_id' | 'title' | 'deadline'>;

/** Finds one script: those of `date` (or the latest) at once, any other by typing part of its title. Never more than 20. */
export function ScriptPicker({ api, names, user, date, onPick }: { api: AgencyFinanceApi; names: Map<string, string>; /** '' = every client. */ user: string; date?: string; onPick: (s: MoneyEntry) => void }) {
  const [text, setText] = useState('');
  const q = text.trim();
  const known = !q && date ? knownScripts(date)?.filter((s) => !user || s.user_id === user) : undefined;
  const key = JSON.stringify([q, user, date]);
  const [found, setFound] = useState<{ key: string; list: MoneyEntry[]; error: string }>({ key: '', list: [], error: '' });
  const ask = !known;

  useEffect(() => {
    if (!ask) return;
    let stale = false;
    const put = (list: MoneyEntry[], error = '') => { if (!stale) setFound({ key, list, error }); };
    // Waits until the typing stops.
    const timer = setTimeout(() => {
      api.find({ ...(q ? { q } : date && { date }), ...(user && { user }) }).then((r) => put(r.scripts), (err) => put([], err instanceof AgencySessionError ? 'Your sign-in ended. Sign in again.' : errorMessage(err, 'Could not search.')));
    }, q ? 300 : 0);
    return () => { stale = true; clearTimeout(timer); };
  }, [api, ask, key, q, user, date]);

  const ready = Boolean(known) || found.key === key;
  const list = known ?? (ready ? found.list : []);
  return (
    <div className="ag-find">
      <input className="sv-input" type="search" aria-label="Find a script" placeholder="Type part of the title" autoComplete="off" maxLength={100} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault(); }} />
      <small>{q ? 'Scripts with this in the title' : date ? `Scripts of ${formatDay(date)}. Type to find any other script.` : 'The latest scripts. Type to find any other.'}</small>
      <ul aria-busy={!ready}>
        {list.map((s) => <li key={s.script_id}><button type="button" onClick={() => onPick(s)}><strong>{s.title}</strong><small>{names.get(s.user_id)}, {s.deadline ? formatDay(s.deadline) : 'no date'}</small></button></li>)}
        {!list.length && <li><p role="status">{!ready ? 'Looking…' : (!known && found.error) || (q || !date ? 'No script found.' : 'No scripts on this day.')}</p></li>}
      </ul>
    </div>
  );
}
