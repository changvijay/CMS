import type { AgencyFinanceApi, Expense, ExpenseInput, MoneyEntry } from '../../services/agency';
import { Modal } from '../workspace/ui';
import { ExpenseDialog, type ExpenseStart } from './ExpenseDialog';
import { noteEntry, noteExpense } from './moneyMemory';
import { ScriptMoneyDialog } from './ScriptMoneyDialog';
import { ScriptPicker } from './ScriptPicker';
import type { useSaves } from './useSaves';

/** Which popup is open. An expense opened from a script goes back to that script. */
export type MoneyAsk =
  | { what: 'expense'; expense: Expense | null; start?: ExpenseStart; back?: MoneyEntry }
  | { what: 'script'; entry: MoneyEntry }
  | { what: 'find'; user: string };

/** The popups both finance pages share: an expense, the money of a script, and finding a script. */
export function MoneyFlow({ ask, setAsk, api, clients, inOrder, onExpense, onEntry }: {
  ask: MoneyAsk | null; setAsk: (ask: MoneyAsk | null) => void; api: AgencyFinanceApi; clients: { id: string; username: string; shared: boolean }[]; inOrder: ReturnType<typeof useSaves>;
  /** After a save. `before` is null for a new one, `after` for a deleted one. */ onExpense: (before: Expense | null, after: Expense | null) => void; onEntry: (before: MoneyEntry, after: MoneyEntry) => void;
}) {
  if (!ask) return null;
  const close = () => setAsk(null);
  if (ask.what === 'find') {
    return (
      <Modal title="Add script payment" onClose={close}>
        <div className="sv ag-box"><p>Choose the script. Then enter what the client pays.</p><ScriptPicker api={api} user={ask.user} names={new Map(clients.map((c) => [c.id, c.username]))} onPick={(entry) => setAsk({ what: 'script', entry })} /></div>
      </Modal>
    );
  }
  if (ask.what === 'script') {
    const { entry } = ask;
    const client = clients.find((c) => c.id === entry.user_id);
    return (
      <ScriptMoneyDialog key={entry.script_id ?? entry.id} api={api} entry={entry} username={client?.username ?? ''} shared={client?.shared ?? false} inOrder={inOrder} onClose={close}
        onEntry={(before, after) => { noteEntry(before, after); onEntry(before, after); }}
        onExpense={(expense) => setAsk({ what: 'expense', expense, start: { script: entry }, back: entry })} />
    );
  }
  const { expense, back } = ask;
  const done = (after: Expense | null) => { noteExpense(expense, after); onExpense(expense, after); };
  const save = (input: ExpenseInput) => inOrder(async () => done(expense ? await api.editExpense(expense, input) : await api.addExpense(input)));
  const remove = () => inOrder(async () => { if (expense) await api.removeExpense(expense); done(null); });
  return <ExpenseDialog api={api} expense={expense} start={ask.start} clients={clients} onSave={save} onDelete={remove} onClose={() => setAsk(back ? { what: 'script', entry: back } : null)} />;
}
