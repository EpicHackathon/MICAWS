import React, { lazy, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import ButtonHint from './components/ButtonHint';
import Welcome from './components/Welcome';

const Workspaces = lazy(() => import('./Workspaces'));
const params = new URLSearchParams(location.search);
const saved = location.pathname === '/workspace';
const live = params.has('live');
if (saved || live) document.title = saved ? 'Saved meetings · MICAWS' : 'Live meeting · MICAWS';

createRoot(document.getElementById('root')!).render(<>
  <ButtonHint />
  {saved || live
    ? <Suspense fallback={<p role="status">Opening workspace…</p>}><Workspaces /></Suspense>
    : <Welcome />}
</>);
