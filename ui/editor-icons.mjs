const paths={
  select:'<path d="M5 3.5 18.5 13l-6.2 1.1-2.7 5.7L5 3.5Z"/>',
  text:'<path d="M5 7V4.5h14V7m-7-2.5v15m-3 0h6"/>',
  part:'<rect x="3.5" y="3.5" width="17" height="17" rx="1.5"/><path d="m8 16 4-8 4 8m-6.7-2.5h5.4"/>',
  mask:'<rect x="3.5" y="6" width="17" height="12" rx="1.5"/><path d="M7 12h10" stroke-width="3"/>',
  pen:'<path d="m4 20 1.2-5 10.9-11a1.6 1.6 0 0 1 2.2 0l1.7 1.7a1.6 1.6 0 0 1 0 2.2L9 18.8 4 20Zm10.3-14.2 3.9 3.9M5.2 15 9 18.8"/>',
  highlight:'<path d="m5 15 4 4 3-3 2 .1 6.3-6.3a1.4 1.4 0 0 0 0-2L16.2 3.7a1.4 1.4 0 0 0-2 0L8 10l.1 2L5 15Zm3.1-3 3.9 4M5 15l-2 4 4-2m6 3h8"/>',
  erase:'<path d="m10 20-5.5-5.5a1.7 1.7 0 0 1 0-2.4l7.6-7.6a1.7 1.7 0 0 1 2.4 0l5 5a1.7 1.7 0 0 1 0 2.4l-7.1 7.1A3.4 3.4 0 0 1 10 20Zm-2.4-11 7.4 7.4M10 20h10"/>',
  slash:'<path d="M6 19 18 5"/>',
  cross:'<path d="m6 6 12 12M18 6 6 18"/>',
  arrow:'<path d="M4 12h15m-6-6 6 6-6 6"/>',
  down:'<path d="m6 9 6 6 6-6"/>',
  'align-left':'<path d="M4 3v18"/><rect x="7" y="6" width="12" height="4" rx="1"/><rect x="7" y="14" width="7" height="4" rx="1"/>',
  'align-hcenter':'<path d="M12 3v18"/><rect x="5" y="6" width="14" height="4" rx="1"/><rect x="8" y="14" width="8" height="4" rx="1"/>',
  'align-right':'<path d="M20 3v18"/><rect x="5" y="6" width="12" height="4" rx="1"/><rect x="10" y="14" width="7" height="4" rx="1"/>',
  'align-top':'<path d="M3 4h18"/><rect x="6" y="7" width="4" height="12" rx="1"/><rect x="14" y="7" width="4" height="7" rx="1"/>',
  'align-vcenter':'<path d="M3 12h18"/><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="8" width="4" height="8" rx="1"/>',
  'align-bottom':'<path d="M3 20h18"/><rect x="6" y="5" width="4" height="12" rx="1"/><rect x="14" y="10" width="4" height="7" rx="1"/>',
  check:'<path d="m5 12 4.5 4.5L19 7"/>',
  'swatch-check':'<path d="M6.5 12.5l3.5 3.5 7.5-8"/>',
  undo:'<path d="M8 4 4 8l4 4M4 8h9.5a5.5 5.5 0 0 1 0 11H10"/>',
  redo:'<path d="m16 4 4 4-4 4m4-4h-9.5a5.5 5.5 0 0 0 0 11H14"/>',
  copy:'<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 5V4a1 1 0 0 0-1-1H5a2 2 0 0 0-2 2v10a1 1 0 0 0 1 1h1"/>',
  paste:'<rect x="8.5" y="3" width="7" height="4.5" rx="1.3"/><path d="M8.5 5.5H6A2 2 0 0 0 4 7.5V19a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5a2 2 0 0 0-2-2h-2.5M8 12h8m-8 4h6"/>',
  delete:'<path d="M4 6h16m-11 0V3.5h6V6M6 6l.8 13a1.6 1.6 0 0 0 1.6 1.5h7.2a1.6 1.6 0 0 0 1.6-1.5L18 6m-8 4v6m4-6v6"/>',
  minus:'<path d="M5 12h14"/>',
  pan:'<path d="M8 12V6a1.5 1.5 0 0 1 3 0v5-7a1.5 1.5 0 0 1 3 0v7-5a1.5 1.5 0 0 1 3 0v6-3a1.5 1.5 0 0 1 3 0v5a7 7 0 0 1-7 7h-.5a6 6 0 0 1-4.6-2.2L4.2 14a1.6 1.6 0 0 1 2.4-2.1L8 13"/>',
  plus:'<path d="M5 12h14m-7-7v14"/>',
  fit:'<path d="M3.5 9V4H9m6 0h5.5v5m0 6v5H15m-6 0H3.5v-5"/><rect x="9" y="8" width="6" height="8" rx=".7"/>',
};

export function editorIcon(name,className='score-editor__icon') {
  return `<svg class="${className}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${paths[name]}</svg>`;
}
