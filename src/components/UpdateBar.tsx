import { useEffect, useRef, useSyncExternalStore } from 'react';
import { useLocation } from 'react-router-dom';
import { firstTime, isSaving, newerBuild, onNewerBuild } from '../services/appVersion';
import { menuOf } from './menuOf';

/** Shown when the server has a newer version than this tab. Opening another menu loads it, once saving is done. */
export function UpdateBar() {
  const build = useSyncExternalStore(onNewerBuild, newerBuild);
  const menu = menuOf(useLocation().pathname);
  const opened = useRef(menu);

  useEffect(() => {
    if (opened.current === menu) return;
    opened.current = menu;
    if (!build) return;
    const timer = setInterval(() => {
      if (isSaving()) return;
      clearInterval(timer);
      if (firstTime('updatedTo', build)) window.location.reload();
    }, 100);
    return () => clearInterval(timer);
  }, [menu, build]);

  if (!build) return null;
  return (
    <div className="update-bar" role="status">
      <span>New version ready</span>
      <button type="button" onClick={() => window.location.reload()}>Refresh</button>
    </div>
  );
}
