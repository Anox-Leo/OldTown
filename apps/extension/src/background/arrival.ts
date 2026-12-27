export type OwnPage = 'messages' | 'settings' | 'admin' | 'welcome';

export interface View {
  documentUrl?: string;
  tabId: number;
}

const PAGES: Readonly<Record<string, OwnPage>> = {
  '/index.html': 'messages',
  '/options.html': 'settings',
  '/admin.html': 'admin',
  '/welcome.html': 'welcome',
};
const NO_TAB = -1;

export function watchedPage(
  views: readonly View[],
  frontTab: number | undefined,
): OwnPage | undefined {
  const seen = views.filter((v) => v.tabId === NO_TAB || v.tabId === frontTab);
  const pages = seen.map((v) => v.documentUrl && PAGES[new URL(v.documentUrl).pathname]);
  return pages.includes('messages') ? 'messages' : pages.find((p) => !!p) || undefined;
}

export type Arrival = 'stay' | 'notify' | 'open';

export function onArrival(page: OwnPage | undefined, recent: boolean): Arrival {
  if (page === 'messages') return 'stay';
  return page === undefined && recent ? 'open' : 'notify';
}
