import { useMemo } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import '../assets/css/workspace.css';
import './agency/agency.css';
import { ownerHealthApi } from '../services/api';
import { HealthDetail } from './agency/HealthDetail';
import { HealthList } from './agency/HealthList';

// The CMS ends its own session (apiFetch), so there is nothing to do here.
const noop = () => {};

/** The morning check for the user's own accounts: the same screens an agency sees. */
export default function HealthPage({ token }: { token: string }) {
  const api = useMemo(() => ownerHealthApi(token), [token]);
  return (
    <main className="ag-scope ag-main">
      <Routes>
        <Route index element={<HealthList api={api} base="/health" onSessionEnd={noop} empty="Connect an Instagram account or Facebook Page under Connected accounts, and it appears here." />} />
        <Route path="accounts/:platform/:id" element={<HealthDetail api={api} base="/health" onSessionEnd={noop} />} />
        <Route path="*" element={<Navigate to="/health" replace />} />
      </Routes>
    </main>
  );
}
