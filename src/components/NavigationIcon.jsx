const paths = {
  orders: <><rect x="5" y="4" width="14" height="17" rx="2" /><path d="M9 4V2h6v2M9 10h6M9 14h6M9 18h4" /></>,
  inventory: <><path d="M12 2 3 6.5v11L12 22l9-4.5v-11L12 2ZM3 6.5l9 4.5 9-4.5M12 11v11" /></>,
  chat: <path d="M4 4h16v13H9l-5 4V4Z" />,
  store: <><path d="M3 10.5 12 3l9 7.5M5 9v11h14V9M9 20v-6h6v6" /></>,
  recalculate: <><path d="M20 7v5h-5M4 17v-5h5" /><path d="M5 9a7 7 0 0 1 12-2l3 5M4 12l3 5a7 7 0 0 0 12-2" /></>,
  logout: <><path d="M10 4H5v16h5M14 8l4 4-4 4M8 12h10" /></>,
  finance: <><path d="M3 21h18M6 17v-6M12 17V4M18 17V8" /></>,
  more: <><circle cx="5" cy="12" r="1" /><circle cx="12" cy="12" r="1" /><circle cx="19" cy="12" r="1" /></>,
  available: <><path d="M5 8h14l-1 13H6L5 8ZM9 8V6a3 3 0 0 1 6 0v2" /></>,
  deliveries: <><path d="M3 11 21 3l-7 18-3-7-8-3ZM11 14l5-5" /></>,
  finished: <><circle cx="12" cy="12" r="9" /><path d="m8 12 3 3 5-6" /></>,
  wallet: <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M3 9h18M16 14h2" /></>
};

export default function NavigationIcon({ name }) {
  return <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>;
}
