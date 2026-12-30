import { useEffect, useMemo, useState } from 'react';
import { Link, Navigate, NavLink, Route, Routes, useLocation } from 'react-router-dom';
import { agencyFinanceApi, agencyHealthApi, agencyScriptsApi, AgencySessionError, agencyShootsApi, agencyTeamApi, fetchAgency, getAgencyProfile, getAgencyToken, saveAgencyProfile, saveAgencyToken, type Agency } from '../../services/agency';
import '../../assets/css/workspace.css';
import '../Navbar.css';
import '../scripts/scripts.css';
import './agency.css';
import { FeedbackHost } from '../scripts/shared';
import { AgencyLogin } from './AgencyLogin';
import { ClientFinancePage } from './ClientFinancePage';
import { ClientPage } from './ClientPage';
import { FinancePage } from './FinancePage';
import { HealthDetail } from './HealthDetail';
import { HealthList } from './HealthList';
import { MemberPage, MyPage } from './MemberPage';
import { EditScript, NewScript } from './ScriptEditor';
import { ScriptReader } from './ScriptReader';
import { ScriptsOverview } from './ScriptsOverview';
import { ShootPage } from './ShootPage';
import { ShootsPage } from './ShootsPage';
import { TeamPage } from './TeamPage';
import { LoadError } from './parts';
import { ROLE_LABEL } from './team';
import { TableSkeleton } from '../Skeleton';
import { forgetAgencyData } from './useAgencyData';

/** Everything under /agency: its own login, separate from the CMS. The agency's own login sees everything; its employees see the pages of their role. */
export default function AgencyApp() {
  const [token, setToken] = useState<string | null>(getAgencyToken);
  const [agency, setProfile] = useState<Agency | null>(() => (getAgencyToken() ? getAgencyProfile() : null));
  const [failed, setFailed] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const api = useMemo(() => agencyHealthApi(token ?? ''), [token]);
  const scriptsApi = useMemo(() => agencyScriptsApi(token ?? ''), [token]);
  const teamApi = useMemo(() => agencyTeamApi(token ?? ''), [token]);
  const shootsApi = useMemo(() => agencyShootsApi(token ?? ''), [token]);
  const financeApi = useMemo(() => agencyFinanceApi(token ?? ''), [token]);
  const { pathname } = useLocation();
  const onAccounts = !/^\/agency\/(scripts|shoots|team|finance|me)/.test(pathname);
  const needsProfile = Boolean(token) && !agency && !failed;

  const setAgency = (a: Agency | null) => { saveAgencyProfile(a); setProfile(a); };

  const signOut = (message: string | null) => {
    saveAgencyToken(null);
    forgetAgencyData();
    setToken(null);
    setAgency(null);
    setNotice(message);
  };
  const onSessionEnd = () => signOut('Your sign-in ended. Sign in again.');

  useEffect(() => {
    document.title = 'Analytics Studio for agencies';
    return () => { document.title = 'CMS Analytics Studio'; };
  }, []);

  // The role decides which pages there are. It is remembered from the sign-in, so this runs only when it isn't there.
  useEffect(() => {
    if (!token || !needsProfile) return;
    let stale = false;
    fetchAgency(token).then((a) => { if (!stale) setAgency(a); }, (err) => {
      if (stale) return;
      if (err instanceof AgencySessionError) onSessionEnd();
      else setFailed(true);
    });
    return () => { stale = true; };
    // `onSessionEnd` and `setAgency` are new functions on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, needsProfile]);

  const role = agency?.role;
  const leads = role === 'admin' || role === 'producer';
  const money = role === 'admin' || role === 'finance';
  const team = role && role !== 'finance';
  const home = role === 'admin' ? '/agency' : role === 'finance' ? '/agency/finance' : role === 'cameraman' ? '/agency/shoots' : '/agency/scripts';

  return (
    <div className="agency ag-scope">
      {token ? (
        <>
          <header className="navbar ag-bar">
            <Link to={home} className="nav-brand" aria-label="CMS Analytics Studio, first page">
              <img className="brand-logo" src="/brand/logo-mark.webp" alt="" width="83" height="32" />
              <span className="brand-title">Analytics Studio</span>
            </Link>
            <nav className="ag-nav" aria-label="Agency">
              {role === 'admin' && <Link to="/agency" className={`platform-tab ${onAccounts ? 'active' : ''}`} aria-current={onAccounts ? 'page' : undefined}>Accounts</Link>}
              {role === 'finance' && <NavLink to="/agency/finance" className="platform-tab">Finance</NavLink>}
              {role && role !== 'cameraman' && <NavLink to="/agency/scripts" className="platform-tab">Scripts</NavLink>}
              {team && role !== 'writer' && <NavLink to="/agency/shoots" className="platform-tab">Shoots</NavLink>}
              {team && <NavLink to="/agency/team" className="platform-tab">{leads ? 'Team' : 'Clients'}</NavLink>}
              {role === 'admin' && <NavLink to="/agency/finance" className="platform-tab">Finance</NavLink>}
            </nav>
            {agency && role === 'admin' && <span className="ag-bar-name"><span className="avatar-circle" aria-hidden="true">{agency.person.charAt(0).toUpperCase()}</span><span>{agency.person}</span></span>}
            {agency && role && role !== 'admin' && (
              <NavLink to="/agency/me" className="ag-bar-name" aria-label="My page"><span className="avatar-circle" aria-hidden="true">{agency.person.charAt(0).toUpperCase()}</span><span>{agency.person}<small>{ROLE_LABEL[role]}</small></span></NavLink>
            )}
            <button type="button" className="btn btn-secondary" onClick={() => signOut(null)}>Sign out</button>
          </header>
          <main className="ag-main">
            {!role ? (failed ? <LoadError message="No connection. Check your internet and try again." onRetry={() => setFailed(false)} /> : <TableSkeleton rows={6} />) : (
            <Routes>
              {role === 'admin' && <Route path="/agency" element={<HealthList api={api} base="/agency" onSessionEnd={onSessionEnd} empty="Accounts appear here once they are shared with your agency. Ask the person who gave you this login to add them." />} />}
              {role === 'admin' && <Route path="/agency/accounts/:platform/:id" element={<HealthDetail api={api} base="/agency" onSessionEnd={onSessionEnd} />} />}
              {money && <Route path="/agency/finance" element={<FinancePage api={financeApi} onSessionEnd={onSessionEnd} />} />}
              {money && <Route path="/agency/finance/clients/:id" element={<ClientFinancePage api={financeApi} onSessionEnd={onSessionEnd} />} />}
              {role === 'finance' && <Route path="/agency/scripts/:id" element={<ScriptReader api={scriptsApi} onSessionEnd={onSessionEnd} />} />}
              {role !== 'cameraman' && role !== 'finance' && <Route path="/agency/scripts/new" element={<NewScript api={scriptsApi} role={role} onSessionEnd={onSessionEnd} />} />}
              {role !== 'cameraman' && role !== 'finance' && <Route path="/agency/scripts/:id" element={<EditScript api={scriptsApi} role={role} onSessionEnd={onSessionEnd} />} />}
              {role !== 'cameraman' && <Route path="/agency/scripts" element={<ScriptsOverview api={scriptsApi} role={role} onAgency={setAgency} onSessionEnd={onSessionEnd} />} />}
              {team && <Route path="/agency/team" element={<TeamPage api={teamApi} role={role} onSessionEnd={onSessionEnd} />} />}
              {team && <Route path="/agency/team/clients/:id" element={<ClientPage api={teamApi} role={role} onSessionEnd={onSessionEnd} />} />}
              {leads && <Route path="/agency/team/members/:id" element={<MemberPage api={teamApi} role={role} onSessionEnd={onSessionEnd} />} />}
              {role !== 'admin' && <Route path="/agency/me" element={<MyPage api={teamApi} role={role} onSessionEnd={onSessionEnd} />} />}
              {team && role !== 'writer' && <Route path="/agency/shoots" element={<ShootsPage api={shootsApi} teamApi={teamApi} role={role} onSessionEnd={onSessionEnd} />} />}
              {team && role !== 'writer' && <Route path="/agency/shoots/:id" element={<ShootPage api={shootsApi} teamApi={teamApi} role={role} onSessionEnd={onSessionEnd} />} />}
              <Route path="*" element={<Navigate to={home} replace />} />
            </Routes>
            )}
          </main>
          <div className="sv"><FeedbackHost /></div>
        </>
      ) : (
        <Routes>
          <Route path="/agency/login" element={(
            <AgencyLogin notice={notice} onSignIn={(next, a) => { saveAgencyToken(next); setNotice(null); setAgency(a); setToken(next); }} />
          )} />
          <Route path="*" element={<Navigate to="/agency/login" replace />} />
        </Routes>
      )}
    </div>
  );
}
