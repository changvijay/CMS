import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowsClockwise } from '@phosphor-icons/react';
import type { AgencyRole, AgencyShootsApi, AgencyTeamApi, ShootList, ShootRow } from '../../services/agency';
import { localToday } from '../../services/scriptsApi';
import { SkeletonRows } from '../scripts/shared';
import { formatDay, toast } from '../scripts/util';
import { TableSkeleton } from '../Skeleton';
import { LoadError } from './parts';
import { ShootDialog } from './ShootDialog';
import { shootHeat, SHOOT_STATUS, shootWhere, timeText } from './shoots';
import { forgetAgencyData, useAgencyData } from './useAgencyData';

type Show = 'open' | 'done';

const useShoots = (api: AgencyShootsApi, show: Show, page: number, onSessionEnd: () => void) =>
  useAgencyData(`shoots:${show}:${page}`, () => api.list(localToday(), show, page), onSessionEnd, { remember: true });

/** Every shoot of this person: what is still to record, by date, or what is done. ?user= and ?script= open the plan for a new one. */
export function ShootsPage({ api, teamApi, role, onSessionEnd }: { api: AgencyShootsApi; teamApi: AgencyTeamApi; role: AgencyRole; onSessionEnd: () => void }) {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const show: Show = params.get('show') === 'done' ? 'done' : 'open';
  const plans = role !== 'cameraman';
  const startUser = params.get('user') ?? undefined;
  const [planning, setPlanning] = useState(plans && Boolean(startUser));
  const { loading, data, error, retry } = useShoots(api, show, 1, onSessionEnd);
  const refresh = () => { forgetAgencyData(); retry(); };
  const choose = (next: Show) => setParams(next === 'done' ? { show: 'done' } : {}, { replace: true });

  if (error) return <LoadError message={error} onRetry={retry} />;
  const c = data?.counts;
  const notes = c && [
    c.late > 0 && `${c.late} late`, c.today > 0 && `${c.today} today`, plans && c.unassigned > 0 && `${c.unassigned} without a cameraman`,
    c.no_footage > 0 && `${c.no_footage} completed without footage links`,
  ].filter(Boolean).join(', ');
  return (
    <div className="sv ag-look ag-shoots">
      <header className="ag-shoots-top">
        <div>
          <h1>{plans ? 'Shoots' : 'My shoots'}</h1>
          <p>{c ? `${c.open} to do${notes ? `: ${notes}` : ''}` : 'Loading…'}</p>
        </div>
        <button type="button" className="btn btn-secondary" onClick={refresh} title="Load the latest shoots"><ArrowsClockwise size={16} aria-hidden="true" /> Refresh</button>
        {plans && <button type="button" className="btn btn-primary" onClick={() => setPlanning(true)}>Plan a shoot</button>}
      </header>
      <div className="sv-seg" role="group" aria-label="Which shoots">
        <button type="button" className={show === 'open' ? 'active' : ''} aria-pressed={show === 'open'} onClick={() => choose('open')}>To do{c && ` (${c.open})`}</button>
        <button type="button" className={show === 'done' ? 'active' : ''} aria-pressed={show === 'done'} onClick={() => choose('done')}>Done{c && ` (${c.done})`}</button>
      </div>
      {loading || !data ? <TableSkeleton rows={5} />
        : data.shoots.length ? <ul className="ag-rows ag-shoot-rows" key={show}><Rows api={api} show={show} page={1} data={data} plans={plans} onSessionEnd={onSessionEnd} /></ul>
          : (
            <div className="ag-empty">
              <h2>{show === 'done' ? 'No shoot is done yet' : 'No shoots to do'}</h2>
              <p>{show === 'done' ? 'Completed and cancelled shoots appear here.' : plans ? 'Plan one and choose the approved scripts to record.' : 'Your shoots appear here once your producer gives you one.'}</p>
            </div>
          )}
      {planning && (
        <ShootDialog api={api} teamApi={teamApi} startUser={startUser} startScript={params.get('script') ?? undefined} onSessionEnd={onSessionEnd}
          onClose={() => { setPlanning(false); if (startUser) setParams({}, { replace: true }); }}
          onSaved={(id) => { toast('Shoot planned'); navigate(`/agency/shoots/${id}`, { replace: Boolean(startUser) }); }} />
      )}
    </div>
  );
}

interface PageProps { api: AgencyShootsApi; show: Show; page: number; plans: boolean; onSessionEnd: () => void }

function Rows({ data, ...props }: PageProps & { data: ShootList }) {
  const [more, setMore] = useState(false);
  return (
    <>
      {data.shoots.map((s) => <li key={s.id}><Row s={s} show={props.show} plans={props.plans} /></li>)}
      {props.page < data.pages && (more ? <NextPage {...props} page={props.page + 1} /> : <li><button type="button" className="ag-more" onClick={() => setMore(true)}>Show more</button></li>)}
    </>
  );
}

function NextPage(props: PageProps) {
  const { loading, data, error, retry } = useShoots(props.api, props.show, props.page, props.onSessionEnd);
  if (data) return <Rows {...props} data={data} />;
  return <li>{loading ? <SkeletonRows rows={2} /> : <p role="alert">{error} <button type="button" className="sv-link" onClick={retry}>Try again</button></p>}</li>;
}

function Row({ s, show, plans }: { s: ShootRow; show: Show; plans: boolean }) {
  return (
    <Link className="ag-row" to={`/agency/shoots/${s.id}`} state={{ back: `/agency/shoots${show === 'done' ? '?show=done' : ''}` }}>
      <span className={`ag-stub ${shootHeat(s, localToday())}`}><b>{formatDay(s.shoot_date)}</b>{s.start_time && timeText(s.start_time)}</span>
      <strong>{s.username}<small>{plans ? shootWhere(s) : s.place}</small></strong>
      <span className="ag-row-end">
        <small>{s.scripts ? `${s.scripts} ${s.scripts === 1 ? 'script' : 'scripts'}` : 'No scripts yet'}</small>
        {s.status === 'completed' && <small>{s.links ? `${s.links} footage ${s.links === 1 ? 'link' : 'links'}` : 'No footage link'}</small>}
        <span className={`ag-tag is-${s.status}`}>{SHOOT_STATUS[s.status]}</span>
      </span>
    </Link>
  );
}
