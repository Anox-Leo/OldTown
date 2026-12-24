const PAGE = 'welcome.html';

export async function openWelcome(): Promise<void> {
  const url = chrome.runtime.getURL(PAGE);
  const tabs = await chrome.runtime.getContexts({
    contextTypes: ['TAB' as chrome.runtime.ContextType],
  });
  const open = tabs.find((c) => c.documentUrl?.split(/[?#]/)[0] === url);
  if (!open) {
    await chrome.tabs.create({ url });
    return;
  }
  await chrome.tabs.update(open.tabId, { active: true });
  await chrome.windows.update(open.windowId, { focused: true });
}
