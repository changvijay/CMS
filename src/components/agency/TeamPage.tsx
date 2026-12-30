import { useRef, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { AgencySessionError, type AgencyRole, type AgencyTeam, type AgencyTeamApi, type MemberRole } from '../../services/agency';
import { errorMessage } from '../../utils/errors';
import { toast } from '../scripts/util';
import { TableSkeleton } from '../Skeleton';
import { Modal } from '../workspace/ui';
import { MemberDialog } from './MemberDialog';
import { LoadError } from './parts';
import { clientFacts } from './team';
import { TeamChart } from './TeamChart';
import { AddButton, PersonCard, PersonHead } from './TeamParts';
import { TeamSide } from './TeamSide';
import { buildTree, everyone, groupsOf, moveInTeam, type Person } from './teamTree';
import { forgetAgencyData, rememberAgencyData, useAgencyData } from './useAgencyData';

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

interface Props { api: AgencyTeamApi; role: AgencyRole; onSessionEnd: () => void }

/** The admin and a producer get the tree; a writer and a cameraman only their clients. */
export function TeamPage(props: Props) {
  const { loading, data, error, retry } = useAgencyData('team', props.api.load, props.onSessionEnd, { remember: true });
  if (loading) return <TableSkeleton rows={6} />;
  if (error || !data) return <LoadError message={error ?? 'Something went wrong.'} onRetry={retry} />;
  return props.role === 'admin' || props.role === 'producer' ? <Team {...props} team={data} onChanged={retry} /> : <Clients role={props.role} team={data} />;
}

function Clients({ role, team }: { role: AgencyRole; team: AgencyTeam }) {
  return (
    <div className="sv ag-team">
      <header className="ag-team-top"><h1>Clients</h1><p>Open a client to see what’s next and to write feedback.</p></header>
      <Shelf title="Clients" people={team.clients.map((c) => ({ key: c.id, id: c.id, name: c.username, gender: c.gender, role: 'client', label: 'Client', up: c.producer_id, facts: clientFacts(c, role), todo: '', off: false, to: `/agency/team/clients/${c.id}` }))}
        empty="No clients yet. Your admin gives each client a producer, and their team sees the client here." />
    </div>
  );
}

/** List-wise: the tree on the left, and the cards of who is chosen. Tree-wise: only the chart. Both are in the address, so Back finds them again. */
function Team({ team, api, role, onSessionEnd, onChanged }: Props & { team: AgencyTeam; onChanged: () => void }) {
  const [params, setParams] = useSearchParams();
  const [adding, setAdding] = useState<{ role?: MemberRole; producerId?: string } | null>(null);
  const [opened, setOpened] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const chosen = useRef<HTMLDivElement>(null);
  const admin = role === 'admin';
  const tree = buildTree(team);
  const people = everyone(tree);
  const chart = params.get('view') === 'tree';

  const first = tree.branches[0]?.lead.key ?? 'all';
  const asked = params.get('at') ?? first;
  const at = people.some((p) => p.key === asked) || (admin && asked === 'all') || (asked === 'loose' && tree.loose.length > 0) ? asked : first;
  const person = people.find((p) => p.key === (chart ? opened : at));
  const back = `/agency/team${chart ? '?view=tree' : `?at=${at}`}`;

  const pick = (key: string) => {
    if (chart) return setOpened(key);
    setParams({ at: key }, { replace: true });
    // Below the tree on a small screen, where the change would go unseen.
    if (window.matchMedia('(max-width: 900px)').matches) requestAnimationFrame(() => chosen.current?.scrollIntoView({ block: 'start' }));
  };
  const add = (r: MemberRole, producerId?: string) => { setOpened(null); setAdding({ role: r, producerId }); };

  async function move(p: Person, producerId: string | null) {
    setBusy(true);
    try {
      if (p.role === 'client') await api.editClient(p.id, { producer_id: producerId });
      else await api.edit(p.id, { producer_id: producerId });
      forgetAgencyData(); // scripts and shoots follow the producer
      rememberAgencyData('team', moveInTeam(team, p, producerId));
      onChanged();
      const lead = tree.branches.find((b) => b.lead.id === producerId)?.lead.name;
      toast(lead ? `${p.name} now works under ${lead}` : `${p.name} has no producer now`);
    } catch (err) {
      if (err instanceof AgencySessionError) return onSessionEnd();
      toast(errorMessage(err, 'Could not save.'), 'error');
    } finally {
      setBusy(false);
    }
  }
  const head = person && <PersonHead person={person} producers={tree.branches.map((b) => b.lead)} busy={busy} back={back} onMove={admin ? (id) => void move(person, id) : undefined} />;

  return (
    <div className="sv ag-team">
      <header className="ag-team-top">
        <h1>{admin ? 'Team' : 'My team'}</h1>
        <p>{plural(team.members.filter((m) => m.is_active).length, 'active employee')}, {plural(team.clients.length, 'client')}</p>
        <div className={`ag-slide ${chart ? 'is-right' : ''}`} role="group" aria-label="Show the team">
          <button type="button" aria-pressed={!chart} onClick={() => { setOpened(null); setParams({}, { replace: true }); }}>List-wise</button>
          <button type="button" aria-pressed={chart} onClick={() => setParams({ view: 'tree' }, { replace: true })}>Tree-wise</button>
        </div>
        {admin && <button type="button" className="btn btn-primary" onClick={() => setAdding({})}>Add employee</button>}
      </header>
      {chart ? <TeamChart tree={tree} admin={admin} pick={pick} add={add} /> : (
        <div className="ag-team-grid">
          <TeamSide tree={tree} at={at} admin={admin} onPick={pick} />
          <div ref={chosen}>{head}{shelves()}</div>
        </div>
      )}
      {chart && person && <Modal title={person.label} onClose={() => setOpened(null)}><div className="sv ag-team">{head}</div></Modal>}
      {adding && (
        <MemberDialog member={null} startRole={adding.role} startProducer={adding.producerId} team={team} api={api} onSessionEnd={onSessionEnd} onClose={() => setAdding(null)}
          onSaved={(message) => { setAdding(null); toast(message); forgetAgencyData(); onChanged(); }} />
      )}
    </div>
  );

  function shelves() {
    if (at === 'all') {
      return (
        <>
          <Shelf title="Producers" people={tree.branches.map((b) => b.lead)} onPick={pick} empty="Start here: add a producer. Then give them clients, and add the writers and cameramen who work with them." add={<AddButton role="producer" onClick={() => add('producer')} />} />
          {tree.loose.length > 0 && <Shelf title="No producer yet" people={tree.loose} onPick={pick} empty="" />}
          <Shelf title="Finance" people={tree.finance} onPick={pick} empty="Nobody yet. Finance enters what clients pay and what scripts cost. Only they and you see amounts." add={<AddButton role="finance" onClick={() => add('finance')} />} />
        </>
      );
    }
    if (at === 'loose') return <Shelf title="No producer yet" people={tree.loose} onPick={pick} empty="" />;
    if (!person) return null;
    if (person.role === 'producer') {
      const branch = tree.branches.find((b) => b.lead.key === person.key);
      return branch && groupsOf(branch).map((g) => (
        <Shelf key={g.title} title={g.title} people={g.people} onPick={pick} empty={admin || g.role ? g.empty : 'No clients yet.'} add={admin && g.role && <AddButton role={g.role} onClick={() => g.role && add(g.role, person.id)} />} />
      ));
    }
    const branch = tree.branches.find((b) => b.lead.id === person.up);
    if (!branch) return null;
    return person.role === 'client'
      ? <Shelf title="Who works on it" people={[branch.lead, ...branch.writers, ...branch.cameramen]} onPick={pick} empty="" />
      : <Shelf title="Clients they work for" people={branch.clients} onPick={pick} empty="Their producer has no clients yet." />;
  }
}

function Shelf({ title, people, empty, add, onPick }: { title: string; people: Person[]; empty: string; add?: ReactNode; onPick?: (key: string) => void }) {
  return (
    <section className="ag-shelf" aria-label={title}>
      <header><h2>{title} <small>{people.length}</small></h2>{add}</header>
      {people.length ? <ul>{people.map((p) => <PersonCard key={p.key} person={p} onPick={onPick} />)}</ul> : <p>{empty}</p>}
    </section>
  );
}
