import React from 'react';

const paths = {
  tree: 'M8 3h8v5H8zM12 8v4M5 16v-4h14v4M2 16h6v5H2zM16 16h6v5h-6z',
  linear: 'M2 9h6v6H2zM15 3h7v5h-7zM15 16h7v5h-7zM8 12h3.5M15 5.5h-3.5v13H15',
  bubble: 'M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0M12 9V6M14.5 14l3 2.5M9.5 14l-3 2.5M14 4a2 2 0 1 1-4 0 2 2 0 1 1 4 0M7 18a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0M22 18a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0',
  undo: 'M9 5 4 10l5 5M4 10h10a6 6 0 0 1 6 6v3',
  redo: 'M15 5l5 5-5 5m5-5H10a6 6 0 0 0-6 6v3',
  edit: 'm4 15 12-12a2 2 0 0 1 3 0l2 2a2 2 0 0 1 0 3L9 20l-6 1 1-6ZM14 5l5 5',
  done: 'm4 12 5 5L20 6',
  newTree: 'M9 3h6v5H9zM12 8v4H5v4M2 16h6v5H2zM15 17h7m-3.5-3.5v7',
  fullscreen: 'M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6',
  restore: 'M3 9h6V3m6 0v6h6m0 6h-6v6m-6 0v-6H3',
  focus: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Zm13 0a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  expand: 'M3 3h18M3 21h18M8 10l4-4 4 4m-8 4 4 4 4-4',
  collapse: 'M3 12h18M8 4l4 4 4-4m-8 16 4-4 4 4',
  locate: 'M20 12a8 8 0 1 1-16 0 8 8 0 1 1 16 0M2 12h5m10 0h5M12 2v5m0 10v5',
  sample: 'M4 4h16v16H4zM10 8l6 4-6 4z',
  returnLive: 'M10 4H4v16h6M8 12h14m-5-5 5 5-5 5',
  permissions: 'M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3m-4 4v3',
  mark: 'M3 11v2m4-6v10m5-14v18m5-14v10m4-6v2',
  map: 'M6 9V5h12v4H6ZM3 19v-4h6v4H3Zm12 0v-4h6v4h-6ZM12 9v3m-6 3v-3h12v3',
  transcript: 'M4 4h16v13H9l-5 4V4Zm4 5h8m-8 4h5',
  library: 'M3 6h7l2 2h9v11H3V6Z',
  notes: 'M5 3h14v18H5zM9 8h6m-6 4h6m-6 4h3',
  tasks: 'M3 6l2 2 4-4m3 2h9M3 13l2 2 4-4m3 2h9M3 20h6m3 0h9',
  arrow: 'M6 18 18 6M7 6h11v11',
  attach: 'M20 11 11 20a5 5 0 0 1-7-7L14 3a4 4 0 0 1 5 6l-9 9a2 2 0 0 1-3-3l8-8',
};

export function MapAction({ icon, label }: { icon: keyof typeof paths; label: string }) {
  return <><WorkspaceIcon name={icon}/><span className="map-action-label">{label}</span></>;
}

export default function WorkspaceIcon({ name }: {name: keyof typeof paths}) {
  return <svg className="workspace-icon" aria-hidden="true" viewBox="0 0 24 24" width="1em" height="1em"
    fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth={name === 'mark' ? 2.5 : 1.8}>
    <path d={paths[name]}/>
  </svg>;
}
