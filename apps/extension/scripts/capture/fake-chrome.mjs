export function installFakeChrome({
  theme,
  state,
  items,
  replies,
  failures,
  granted,
  pinned,
  clipboard,
  camera,
}) {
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
    windows: { create: async () => ({}), update: noop },
    permissions: { contains: async () => granted, request: async () => granted },
    action: { openPopup: noop, getUserSettings: async () => ({ isOnToolbar: pinned }) },
  };
  Object.defineProperty(navigator, 'clipboard', {
    value: {
      writeText: noop,
      readText: async () => {
        if (clipboard === undefined) throw new Error('lecture refusée');
        return clipboard;
      },
    },
  });
  Object.defineProperty(navigator, 'mediaDevices', {
    value: {
      getUserMedia: async () => {
        if (!camera) throw new Error('caméra absente');
        const canvas = document.createElement('canvas');
        canvas.width = 1280;
        canvas.height = 960;
        const ctx = canvas.getContext('2d');
        const paint = () => {
          ctx.fillStyle = '#6d7389';
          ctx.fillRect(0, 0, 1280, 960);
          ctx.fillStyle = '#10121f';
          ctx.fillRect(430, 160, 420, 800);
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(480, 330, 320, 320);
        };
        paint();
        setInterval(paint, 100);
        return canvas.captureStream(10);
      },
    },
  });
}
