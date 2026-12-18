export function ForgeMark() {
  return <svg viewBox="0 0 32 32" className="size-8 shrink-0 text-studio-lime" fill="currentColor" aria-hidden="true">
    <path d="M2 3H31L26 10H2Z M2 14H23L18 21H10V28L2 31Z" />
  </svg>;
}

const customPaths: Readonly<Record<string, string>> = {
  code: 'm8 5-6 7 6 7 M16 5l6 7-6 7',
  workflow: 'M3 3h6v6H3z M15 15h6v6h-6z M6 9v9h9 M15 3h6v6h-6z M9 6h6',
  sparkles: 'm12 2 3 7 7 3-7 3-3 7-3-7-7-3 7-3z',
  scan: 'M3 8V3h5 M16 3h5v5 M3 16v5h5 M16 21h5v-5 M14 14l4 4 M8 11a4 4 0 1 0 8 0a4 4 0 1 0-8 0',
};

function NavigationShape({ name }: { readonly name: string }) {
  switch (name) {
    case 'smartphone':
      return <g strokeWidth="1.8"><rect x="4" y="1.5" width="12" height="17" rx="2.5" /><path d="M9 15.5h2" /></g>;
    case 'apps':
    case 'grid-2x2':
    case 'layout-grid':
      return <>
        <rect x="2" y="2" width="6" height="6" rx="1.4" /><rect x="12" y="2" width="6" height="6" rx="1.4" />
        <rect x="2" y="12" width="6" height="6" rx="1.4" /><rect x="12" y="12" width="6" height="6" rx="1.4" />
      </>;
    case 'folder':
      return <path strokeLinecap="butt" d="M1.5 5a2 2 0 0 1 2-2H8l2 2.5h6.5a2 2 0 0 1 2 2V15a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2Z M2 8h16" />;
    case 'activity':
      return <path strokeWidth="1.75" d="M1 10h4l3-8 4 16 3-8h4" />;
    case 'refresh':
      return <path d="M17 3v5h-5 M3 17v-5h5 M17 8a7.3 7.3 0 0 0-13.5-1 M3 12a7.3 7.3 0 0 0 13.5 1" />;
    case 'motion':
      return <><path d="M2 6h4 M1 10h4 M2 14h4" /><circle cx="13" cy="10" r="5" /></>;
    case 'terminal':
      return <><rect x="1.5" y="3" width="17" height="14" rx="2.5" /><path d="M5 7l3 3-3 3 M11 13h4" /></>;
    case 'store':
      return <path d="M2 5h5V4a2.5 2.5 0 0 1 5 0v1h3v4h1a2.5 2.5 0 0 1 0 5h-1v4h-4v-1a2.5 2.5 0 0 0-5 0v1H2Z" />;
    case 'settings-2':
      return <g strokeWidth="1.7"><path d="M2 6h2 M9 6h9 M2 14h9 M16 14h2" />
        <circle cx="6.5" cy="6" r="2.5" /><circle cx="13.5" cy="14" r="2.5" /></g>;
    case 'list-checks':
      return <><rect x="3" y="2.5" width="14" height="15" rx="2.5" /><path d="M6.5 7h7 M6.5 10h7 M6.5 13h3" /></>;
    case 'more':
      return <g fill="currentColor" stroke="none">
        <circle cx="3.5" cy="10" r="1.6" /><circle cx="10" cy="10" r="1.6" /><circle cx="16.5" cy="10" r="1.6" />
      </g>;
    default:
      return <path d="M10 1.5 18 6v8l-8 4.5L2 14V6z M2 6l8 4.5L18 6 M10 10.5v8" />;
  }
}

export function NavigationIcon({ name = '' }: { readonly name?: string | undefined }) {
  const custom = Object.hasOwn(customPaths, name) ? customPaths[name] : undefined;
  return <svg viewBox={custom ? '0 0 24 24' : '0 0 20 20'} fill="none" stroke="currentColor" strokeWidth="1.65"
    strokeLinecap="round" strokeLinejoin="round" className={custom ? 'size-[18px] shrink-0' : 'size-5 shrink-0'} aria-hidden="true">
    {custom ? <path d={custom} /> : <NavigationShape name={name} />}
  </svg>;
}

export function HeaderIcon({ name }: { readonly name: 'sidebar' | 'search' | 'focus' }) {
  if (name === 'sidebar') return <svg viewBox="0 0 20 20" className="size-5 shrink-0 text-studio-black" fill="none" stroke="currentColor"
    strokeWidth="1.5" strokeLinejoin="round" aria-hidden="true">
    <path d="M2 3h16v14H2Z M7 3v14 M13 8l-2 2 2 2" />
  </svg>;
  return <svg viewBox="0 0 18 18" className="size-[18px] shrink-0 text-studio-black" fill="none" stroke="currentColor"
    strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {name === 'search' && <><circle cx="7.5" cy="7.5" r="5.6" /><path d="M12 12l4 4" /></>}
    {name === 'focus' && <path d="M2 6V2h4 M12 2h4v4 M16 12v4h-4 M6 16H2v-4" />}
  </svg>;
}
