// Own simple line icons (24×24 viewBox), stroke = currentColor.
const wrap = (d: string) => `<svg viewBox="0 0 24 24">${d}</svg>`;

export const ICONS = {
  garage: wrap('<path d="M3 10.5 12 4l9 6.5V20H3z"/><path d="M7 20v-6h10v6"/><path d="M7 16.5h10"/>'),
  tune: wrap('<rect x="3.5" y="3.5" width="17" height="17" rx="2"/><path d="M3.5 9.2h17M3.5 14.8h17M9.2 3.5v17M14.8 3.5v17"/>'),
  dyno: wrap('<path d="M4.5 17a8 8 0 1 1 15 0"/><path d="M12 13l4.5-4"/><circle cx="12" cy="13" r="1.2"/>'),
  logs: wrap('<path d="M3 17l5-6 4 4 4-7 5 5"/>'),
  sound: wrap('<path d="M3 12h2l2-6 3 12 3-9 2 6 2-3h4"/>'),
  builder: wrap('<path d="M14.5 5.5a4 4 0 0 0-5 5L4 16v4h4l5.5-5.5a4 4 0 0 0 5-5l-2.5 2.5-3-3z"/>'),
  service: wrap('<path d="M12 3.5c3 4 5.5 7 5.5 10a5.5 5.5 0 0 1-11 0c0-3 2.5-6 5.5-10z"/><path d="M9.5 14.5a2.5 2.5 0 0 0 2.5 2.5"/>'),
  learn: wrap('<path d="M2.5 9 12 4.5 21.5 9 12 13.5z"/><path d="M6.5 11v4.5c3 2.5 8 2.5 11 0V11"/>'),
  career: wrap('<rect x="3.5" y="7.5" width="17" height="12" rx="2"/><path d="M9 7.5V5.5h6v2M3.5 12.5h17"/>'),
  settings: wrap('<circle cx="12" cy="12" r="3.2"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1"/>'),
};

export const BRAND_MARK = `<svg viewBox="0 0 64 64" class="brand-mark">
  <circle cx="32" cy="34" r="19" fill="none" stroke="#2a3240" stroke-width="4"/>
  <path d="M17.5 43 A19 19 0 1 1 46.5 43" fill="none" stroke="#f5a524" stroke-width="4" stroke-linecap="round" stroke-dasharray="70 200"/>
  <line x1="32" y1="34" x2="42" y2="22" stroke="#f3f5f8" stroke-width="3.5" stroke-linecap="round"/>
  <circle cx="32" cy="34" r="4" fill="#f3f5f8"/></svg>`;
