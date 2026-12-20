import React from 'react';
import App from './App';
import SavedWorkspace from './components/SavedWorkspace.tsx';
import './styles.css';
import './workspace.css';
import './live.css';

export default function Workspaces() {
  return window.location.pathname === '/workspace' ? <SavedWorkspace /> : <App />;
}
