import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft } from '@phosphor-icons/react';
import type { AgencyScriptsApi } from '../../services/agency';
import { STATUS_LABEL } from '../scripts/util';
import { TableSkeleton } from '../Skeleton';
import { LoadError } from './parts';
import { APPROVAL_LABEL } from './scriptGroups';
import { longDay } from './team';
import { useAgencyData } from './useAgencyData';

/** A script to read, for Finance: they change no scripts. */
export function ScriptReader({ api, onSessionEnd }: { api: AgencyScriptsApi; onSessionEnd: () => void }) {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const came = useLocation().state as { from?: string; back?: string } | null;
  const { loading, data, error, retry } = useAgencyData(`script:${id}`, () => api.script(id), onSessionEnd);
  if (loading) return <TableSkeleton rows={6} />;
  if (error || !data) return <LoadError message={error ?? 'Something went wrong.'} onRetry={retry} />;
  const s = data.script;
  return (
    <div className="sv ag-look ag-shoot">
      <header>
        <button type="button" className="sv-btn sv-btn-ghost sv-btn-sm" onClick={() => navigate(came?.back ?? `/agency/scripts${came?.from ?? ''}`)} aria-label="Back"><ArrowLeft size={16} aria-hidden="true" /></button>
        <h1>{s.title}</h1>
      </header>
      <div className="ag-shoot-grid">
        <div>
          <section className="ag-card ag-shoot-script" aria-label="Script">
            <p>{s.notes || 'This script has no text.'}</p>
            {s.reference && <p>Reference: {/^https?:\/\//.test(s.reference) ? <a href={s.reference} target="_blank" rel="noreferrer">{s.reference}</a> : s.reference}</p>}
          </section>
        </div>
        <section className="ag-card" aria-label="Details">
          <dl>
            <div><dt>Client</dt><dd><Link to={`/agency/finance/clients/${data.user.id}`}>{data.user.username}</Link></dd></div>
            <div><dt>Progress</dt><dd>{STATUS_LABEL[s.status]}</dd></div>
            <div><dt>Approval</dt><dd>{APPROVAL_LABEL[data.approved_status]}</dd></div>
            <div><dt>Deadline</dt><dd>{s.deadline ? longDay(s.deadline) : 'No date'}</dd></div>
            <div><dt>Writer</dt><dd>{data.writer?.name ?? 'Nobody yet'}</dd></div>
          </dl>
        </section>
      </div>
    </div>
  );
}
