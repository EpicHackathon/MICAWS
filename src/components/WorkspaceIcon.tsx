import React from 'react';

const paths = {
  mark: 'M3 11v2m4-6v10m5-14v18m5-14v10m4-6v2',
  map: 'M6 9V5h12v4H6ZM3 19v-4h6v4H3Zm12 0v-4h6v4h-6ZM12 9v3m-6 3v-3h12v3',
  transcript: 'M4 4h16v13H9l-5 4V4Zm4 5h8m-8 4h5',
  library: 'M3 6h7l2 2h9v11H3V6Z',
  notes: 'M5 3h14v18H5zM9 8h6m-6 4h6m-6 4h3',
  tasks: 'M3 6l2 2 4-4m3 2h9M3 13l2 2 4-4m3 2h9M3 20h6m3 0h9',
  arrow: 'M6 18 18 6M7 6h11v11',
  attach: 'M20 11 11 20a5 5 0 0 1-7-7L14 3a4 4 0 0 1 5 6l-9 9a2 2 0 0 1-3-3l8-8',
};

export default function WorkspaceIcon({ name }: {name: keyof typeof paths}) {
  return <svg className="workspace-icon" aria-hidden="true" viewBox="0 0 24 24" width="1em" height="1em"
    fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth={name === 'mark' ? 2.5 : 1.8}>
    <path d={paths[name]}/>
  </svg>;
}
