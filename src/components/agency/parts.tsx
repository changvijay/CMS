import { useState } from 'react';
import { Check, CheckCircle, FacebookLogo, InstagramLogo, Question, Warning, WarningCircle } from '@phosphor-icons/react';
import type { FlagStatus, HealthStatus, Platform } from '../../services/agency';

const STATUS = {
  attention: { label: 'Problem', Icon: WarningCircle },
  unchecked: { label: 'Not checked', Icon: Question },
  clear: { label: 'OK', Icon: CheckCircle },
} as const;

export function StatusMark({ status }: { status: HealthStatus }) {
  const { label, Icon } = STATUS[status];
  return <span className={`ag-status is-${status}`}><Icon size={18} weight="fill" aria-hidden="true" />{label}</span>;
}

const FLAG = { attention: Warning, unchecked: Question, clear: Check } as const;

/** The red, green or grey button-like mark in the table. */
export function FlagMark({ status }: { status: FlagStatus }) {
  if (status === 'not_applicable') return <span className="ag-flag is-none">Not for Pages</span>;
  const Icon = FLAG[status];
  return <span className={`ag-flag is-${status}`}><Icon size={15} weight="bold" aria-hidden="true" />{STATUS[status].label}</span>;
}

export function AccountPicture({ name, picture, platform }: { name: string; picture: string | null; platform: Platform }) {
  const [broken, setBroken] = useState(false); // Meta's picture links expire
  const Logo = platform === 'instagram' ? InstagramLogo : FacebookLogo;
  return (
    <span className="ag-picture">
      {picture && !broken
        ? <img src={picture} alt="" referrerPolicy="no-referrer" onError={() => setBroken(true)} />
        : <span aria-hidden="true">{name.replace(/^@/, '').charAt(0).toUpperCase()}</span>}
      <i className={`is-${platform}`}><Logo size={14} weight="fill" aria-hidden="true" /></i>
    </span>
  );
}

export function LoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="ag-empty" role="alert">
      <h2>This page didn’t load</h2>
      <p>{message}</p>
      <button type="button" className="btn btn-primary" onClick={onRetry}>Try again</button>
    </div>
  );
}
