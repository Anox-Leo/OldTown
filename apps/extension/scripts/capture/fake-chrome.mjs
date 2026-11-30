export function installFakeChrome({ theme, state, items, replies, failures, granted }) {
  localStorage.setItem('theme', theme);
  const listeners = [];
  const port = {
    onMessage: { addListener: (f) => listeners.push(f) },
    onDisconnect: { addListener: () => undefined },
    postMessage: () => undefined,
    disconnect: () => undefined,
  };
  const push = (message) => listeners.forEach((f) => f(message));
  globalThis.__otPush = push;
  const noop = async () => undefined;
  globalThis.chrome = {
    runtime: {
      connect: () => {
        setTimeout(() => push({ type: 'state', state }), 0);
        return port;
      },
      sendMessage: async (req) => {
        const failure = failures[req.type];
        if (failure) return { ok: false, error: failure.error, kind: failure.kind };
        if (req.type === 'history') return { ok: true, value: items };
        if (req.type === 'state') return { ok: true, value: state };
        if (req.type in replies) return { ok: true, value: replies[req.type] };
        return { ok: true, value: req.type === 'send' ? undefined : state };
      },
      openOptionsPage: noop,
      getURL: (path) => `/${path}`,
    },
    tabs: { create: async () => ({}) },
    windows: { create: async () => ({}) },
    permissions: { contains: async () => granted, request: async () => granted },
    action: { openPopup: noop },
  };
}
