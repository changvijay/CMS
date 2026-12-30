import { useState } from 'react';
import { fetchAutoDmMonths, fetchAutoDmUsers, type AutoDmAccount } from '../../services/api';
import { monthName, sumOf } from './autoDms';
import { LiveBlock, Panel } from './ui';
import { useLive } from './useLive';

function MonthBars({ months, accounts, month, onMonth }: { months: string[]; accounts: AutoDmAccount[]; month: string; onMonth: (m: string) => void }) {
  const totals = months.map((m) => sumOf(accounts, m));
  const max = Math.max(1, ...totals);
  return (
    <div className="dm-bars" role="group" aria-label="Auto DMs sent per month">
      {months.map((m, i) => (
        <button key={m} type="button" aria-pressed={m === month} aria-label={`${monthName(m)}: ${totals[i]} sent`} title={`${monthName(m)}: ${totals[i]} sent`} onClick={() => onMonth(m)}>
          <b>{totals[i] || ''}</b>
          <i style={{ height: `${(totals[i] / max) * 72}px` }} />
          <span>{monthName(m, true)}</span>
        </button>
      ))}
    </div>
  );
}

function AccountRows({ accounts, month }: { accounts: AutoDmAccount[]; month: string }) {
  return (
    <ul className="dm-rows">
      {accounts.map((a) => {
        const { sent = 0, failed = 0 } = a.months[month] ?? {};
        return <li key={a.id}><span>{a.name}</span>{failed > 0 && <small>{failed} failed</small>}<b>{sent}</b></li>;
      })}
    </ul>
  );
}

/** Auto DMs sent per account, this month and the 11 before. The owner can switch to every user. */
export function AutoDmCounts({ token }: { token: string }) {
  const [all, setAll] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const mine = useLive(() => fetchAutoDmMonths(token), 'automation:months');
  const everyone = useLive(() => fetchAutoDmUsers(token), 'automation:months:users', all);

  return (
    <Panel
      title="Auto DMs sent"
      sub="Counted for each month. The last 12 months are kept."
      actions={mine.data?.owner ? (
        <div className="seg" role="group" aria-label="Whose auto DMs">
          <button type="button" className={all ? '' : 'active'} aria-pressed={!all} onClick={() => setAll(false)}>My accounts</button>
          <button type="button" className={all ? 'active' : ''} aria-pressed={all} onClick={() => setAll(true)}>All users</button>
        </div>
      ) : undefined}
    >
      <LiveBlock state={all ? { ...everyone, loading: !everyone.data && !everyone.error, data: everyone.data && { months: everyone.data.months, users: everyone.data.users, accounts: everyone.data.users.flatMap((u) => u.accounts) } }
        : { ...mine, data: mine.data && { months: mine.data.months, users: null, accounts: mine.data.accounts } }}>
        {({ months, users, accounts }) => {
          const month = picked && months.includes(picked) ? picked : months[months.length - 1];
          const failed = sumOf(accounts, month, 'failed');
          return (
            <div className="dm-counts">
              <div>
                <p className="dm-total"><b>{sumOf(accounts, month)}</b> in {monthName(month)}{failed > 0 && <small>{failed} failed</small>}</p>
                <MonthBars months={months} accounts={accounts} month={month} onMonth={setPicked} />
              </div>
              {users ? (
                <div className="dm-users">
                  {[...users].sort((a, b) => sumOf(b.accounts, month) - sumOf(a.accounts, month)).map((u) => (
                    <details key={u.id}>
                      <summary><span>{u.name}</span><small>{u.accounts.length} {u.accounts.length === 1 ? 'account' : 'accounts'}</small><b>{sumOf(u.accounts, month)}</b></summary>
                      <AccountRows accounts={u.accounts} month={month} />
                    </details>
                  ))}
                </div>
              ) : <AccountRows accounts={accounts} month={month} />}
            </div>
          );
        }}
      </LiveBlock>
    </Panel>
  );
}
