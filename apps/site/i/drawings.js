import { ANDROID as A } from './labels.js';

const NS = 'http://www.w3.org/2000/svg';
const WIDTH = 320;
const CHAR = 0.56;
const HAND =
  'M30 12a8 8 0 0 1 16 0V54a7.5 7.5 0 0 1 15 1v3a7.5 7.5 0 0 1 15 1v3a7 7 0 0 1 14 2V92C90 112 80 126 64 126H52C42 126 36 121 31 113L10 82C4 72 16 64 23 72L30 80Z';
const MARK =
  'M18 118V80A60 60 0 0 1 64 21.66A60 60 0 0 1 110 80V118zM32 118V80A46 46 0 0 1 64 36.18A46 46 0 0 1 96 80V118zM40 118V80A38 38 0 0 1 64 44.67A38 38 0 0 1 88 80V118z';

function node(tag, attributes = {}, ...children) {
  const element = document.createElementNS(NS, tag);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  element.append(...children);
  return element;
}

const box = (x, y, width, height, rx, fill, more) =>
  node('rect', { x, y, width, height, rx, fill, ...more });

const bar = (x, y, width) => box(x, y, width, 8, 4, 'var(--input-border)');

const text = (x, y, content, more) =>
  node('text', { x, y, 'font-size': 16, fill: 'var(--fg)', ...more }, content);

const widthOf = (content, size) => content.length * size * CHAR;

const fitting = (content, size, width) => Math.min(size, width / (content.length * CHAR));

const titleText = (x, y, content) =>
  text(x, y, content, { 'font-size': fitting(content, 16, 288 - x), 'font-weight': 600 });

const target = (x, y, width, height, rx) =>
  box(x - 5, y - 5, width + 10, height + 10, rx + 5, 'none', {
    stroke: 'var(--primary)',
    'stroke-width': 4,
    class: 'target',
  });

const hand = (x, y) =>
  node('path', {
    d: HAND,
    transform: `translate(${x} ${y}) scale(.42) rotate(-14)`,
    fill: 'var(--on-avatar)',
    stroke: 'var(--tile)',
    'stroke-width': 6,
    'stroke-linejoin': 'round',
    class: 'target',
  });

const arrow = (d) =>
  node('path', {
    d,
    fill: 'none',
    stroke: 'var(--fg)',
    'stroke-width': 3,
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
  });

function appIcon(x, y, size) {
  const scale = size / 128;
  return node(
    'g',
    { transform: `translate(${x} ${y}) scale(${scale})` },
    box(0, 0, 128, 128, 28, 'var(--tile)'),
    node('path', {
      d: MARK,
      fill: 'var(--mark)',
      'fill-rule': 'evenodd',
      transform: 'translate(5.5 0) scale(.9133)',
    }),
  );
}

function button(right, y, label, { main = false } = {}) {
  const width = widthOf(label, 15) + 32;
  const x = right - width;
  const parts = [
    box(x, y, width, 38, 19, main ? 'var(--fg)' : 'none'),
    text(x + width / 2, y + 24, label, {
      'font-size': 15,
      'font-weight': 600,
      'text-anchor': 'middle',
      fill: main ? 'var(--card)' : 'var(--muted)',
    }),
  ];
  if (main) parts.push(target(x, y, width, 38, 19), hand(x + width - 26, y + 25));
  return { x, parts };
}

function buttons(y, main, other) {
  const last = button(292, y, main, { main: true });
  if (!other) return last.parts;
  const first = button(last.x - 8, y, other);
  return first.x < 24 ? last.parts : [...first.parts, ...last.parts];
}

function screen(height, ...children) {
  return node(
    'svg',
    { viewBox: `0 0 ${WIDTH} ${height}`, 'aria-hidden': 'true', class: 'drawing' },
    box(0, 0, WIDTH, height, 14, 'var(--grouped)'),
    ...children,
  );
}

function dialog(title, body, main, other) {
  return screen(
    172,
    box(14, 14, 292, 134, 20, 'var(--card)'),
    titleText(32, 44, title),
    ...body,
    ...buttons(98, main, other),
  );
}

const lines = () => [bar(32, 60, 236), bar(32, 76, 170)];

const appRow = () => [appIcon(32, 56, 30), text(72, 77, A.app)];

function toggle(x, y, on) {
  return [
    box(x, y, 52, 30, 15, on ? 'var(--fg)' : 'var(--input-border)'),
    node('circle', { cx: on ? x + 37 : x + 15, cy: y + 15, r: 11, fill: 'var(--card)' }),
  ];
}

const DRAWINGS = {
  warning: () => dialog(A.warningTitle, lines(), A.downloadAnyway),
  downloaded: () =>
    screen(
      96,
      box(14, 14, 292, 60, 14, 'var(--card)'),
      text(30, 40, A.file, { 'font-weight': 600 }),
      bar(30, 52, 100),
      ...button(294, 25, A.open, { main: true }).parts,
    ),
  shade: () =>
    screen(
      172,
      box(14, 0, 292, 128, 0, 'var(--card)'),
      bar(32, 16, 60),
      box(28, 40, 264, 62, 14, 'var(--grouped)'),
      arrow('M50 58V76M42 69L50 77L58 69M42 84H58'),
      text(74, 66, A.file, { 'font-weight': 600 }),
      text(74, 87, A.downloaded, { 'font-size': 13, fill: 'var(--muted)' }),
      target(28, 40, 264, 62, 14),
      hand(238, 74),
      arrow('M160 134V160M150 150L160 160L170 150'),
    ),
  unknown: () => dialog(A.unknownTitle, lines(), A.settings, A.cancel),
  allow: () =>
    screen(
      188,
      box(14, 14, 292, 144, 14, 'var(--card)'),
      arrow('M54 42H34M43 33L34 42L43 51'),
      titleText(74, 47, A.allowTitle),
      box(32, 74, 30, 30, 8, 'var(--input-border)'),
      bar(74, 86, 110),
      text(32, 137, A.allowSource),
      ...toggle(236, 116, true),
      target(236, 116, 52, 30, 15),
      hand(266, 136),
      target(28, 26, 32, 32, 16),
    ),
  blocked: () =>
    screen(
      172,
      box(14, 14, 292, 144, 14, 'var(--card)'),
      titleText(32, 44, A.blockedTitle),
      bar(32, 60, 236),
      bar(32, 76, 150),
      text(32, 129, A.allowSource, { fill: 'var(--muted)' }),
      ...toggle(236, 108, false),
    ),
  install: () => dialog(A.installTitle, appRow(), A.install, A.cancel),
  scan: () => dialog(A.scanTitle, lines(), A.scan),
  installed: () => dialog(A.installed, appRow(), A.open, A.ok),
  failed: () =>
    screen(
      172,
      box(14, 14, 292, 134, 20, 'var(--card)'),
      ...appRow(),
      titleText(32, 44, A.notInstalled),
      ...button(292, 98, A.ok).parts,
    ),
  menu: () =>
    screen(
      190,
      box(0, 0, WIDTH, 56, 0, 'var(--card)'),
      box(16, 12, 236, 32, 16, 'var(--grouped)'),
      bar(32, 24, 130),
      ...[18, 28, 38].map((cy) => node('circle', { cx: 286, cy, r: 3, fill: 'var(--fg)' })),
      target(270, 12, 32, 32, 16),
      box(62, 68, 244, 108, 14, 'var(--card)'),
      bar(80, 88, 120),
      text(80, 126, A.openInBrowser, { 'font-weight': 600 }),
      target(72, 106, 224, 32, 10),
      hand(264, 126),
      bar(80, 156, 90),
    ),
};

export function draw(name) {
  return DRAWINGS[name]();
}

export function drawMessage(address) {
  return screen(
    172,
    box(16, 16, 120, 30, 15, 'var(--card)'),
    box(16, 58, 288, 80, 18, 'var(--card)'),
    bar(34, 76, 170),
    text(34, 116, address, {
      'font-weight': 600,
      fill: 'var(--primary-text)',
      'text-decoration': 'underline',
      'font-size': 15,
    }),
    target(30, 96, 252, 30, 8),
    hand(256, 114),
  );
}

export function drawQr(qr) {
  const margin = 4;
  const count = qr.getModuleCount();
  const size = count + margin * 2;
  let d = '';
  for (let row = 0; row < count; row++) {
    for (let col = 0; col < count; col++) {
      if (qr.isDark(row, col)) d += `M${col + margin} ${row + margin}h1v1h-1z`;
    }
  }
  return node(
    'svg',
    {
      viewBox: `0 0 ${size} ${size}`,
      role: 'img',
      'aria-label': "QR code de l'invitation",
      'shape-rendering': 'crispEdges',
      class: 'qr',
    },
    node('rect', { width: size, height: size, fill: '#ffffff' }),
    node('path', { d, fill: '#000000' }),
  );
}
