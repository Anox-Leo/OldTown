export type OwnPage = 'messages' | 'settings' | 'admin' | 'welcome';

export interface View {
  documentUrl?: string;
  tabId: number;
  windowId: number;
}

const PAGES: Readonly<Record<string, OwnPage>> = {
  '/index.html': 'messages',
  '/options.html': 'settings',
  '/admin.html': 'admin',
  '/welcome.html': 'welcome',
};
const PANEL = '/panel.html';
const NO_TAB = -1;

export function watchedPage(
  views: readonly View[],
  frontTab: number | undefined,
): OwnPage | undefined {
  const seen = views.filter((v) => v.tabId === NO_TAB || v.tabId === frontTab);
  const pages = seen.map((v) => v.documentUrl && PAGES[new URL(v.documentUrl).pathname]);
  return pages.includes('messages') ? 'messages' : pages.find((p) => !!p) || undefined;
}

export function watchedPanel(
  views: readonly View[],
  frontWindow: number | undefined,
): string | undefined {
  for (const { documentUrl, windowId } of views) {
    const url = documentUrl && new URL(documentUrl);
    if (url && url.pathname === PANEL && windowId === frontWindow)
      return decodeURIComponent(url.hash.slice(1));
  }
  return undefined;
}

export interface Watched {
  page?: OwnPage | undefined;
  panel?: 'same' | 'other' | undefined;
}

export type Arrival = 'stay' | 'notify' | 'open';

export function isRead({ page, panel }: Watched): boolean {
  return page === 'messages' || panel === 'same';
}

export function onArrival(
  watched: Watched,
  { recent, inTab }: { recent: boolean; inTab: boolean },
): Arrival {
  const { page, panel } = watched;
  if (page === undefined && recent && (inTab || panel === undefined)) return 'open';
  return isRead(watched) ? 'stay' : 'notify';
}

export async function unlessErased(
  erased: () => boolean,
  deliver: () => Promise<void>,
  clear: () => Promise<unknown>,
): Promise<void> {
  if (erased()) return;
  try {
    await deliver();
  } finally {
    if (erased()) await clear();
  }
}
