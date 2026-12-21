import React, { useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import Home from './Home';
import { isAuthReturn, isHomeRoute } from './entryRoute';
import { workspaceRequiresSetup } from './store';
import './style.css';

// Supabase can remove the callback parameters once it has processed them.
const authReturn = isAuthReturn(location);
const showHome = () => !authReturn && isHomeRoute(location);

function subscribeToRoute(callback: () => void) {
  window.addEventListener('hashchange', callback);
  window.addEventListener('popstate', callback);
  return () => {
    window.removeEventListener('hashchange', callback);
    window.removeEventListener('popstate', callback);
  };
}

function CampaignEntry() {
  const home = useSyncExternalStore(subscribeToRoute, showHome);
  if (home) return <Home />;
  if (workspaceRequiresSetup) {
    return (
      <main className="loading">
        <h1>Workspace setup required</h1>
        <p>Connect the production workspace database to sign in and see your campaigns.</p>
        <a className="btn" href="/">
          Back to Campaign
        </a>
      </main>
    );
  }
  return <App />;
}

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <CampaignEntry />
  </React.StrictMode>,
);
