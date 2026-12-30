import { describe, expect, it } from 'vitest';

import {
  type JsonObject,
  chromiumManifest,
  firefoxManifest,
  mergePatch,
} from '../scripts/manifest.mjs';

const chromium = chromiumManifest();
const firefox = firefoxManifest();

describe('rustine JSON (RFC 7396)', () => {
  it('retire, remplace et ajoute, sans toucher au reste', () => {
    const target = { a: 1, b: { c: 2, d: 3 }, list: [1, 2] };
    expect(mergePatch(target, { a: null, b: { c: null, e: 4 }, list: [3] })).toEqual({
      b: { d: 3, e: 4 },
      list: [3],
    });
    expect(target).toEqual({ a: 1, b: { c: 2, d: 3 }, list: [1, 2] });
  });

  it('un objet neuf perd ses propres « null »', () => {
    expect(mergePatch({ a: 1 }, { a: { b: null, c: 2 } })).toEqual({ a: { c: 2 } });
  });
});

describe('manifeste Firefox', () => {
  it('mêmes permissions que Chromium, sans offscreen et avec unlimitedStorage', () => {
    const expected = (chromium['permissions'] as string[]).filter((p) => p !== 'offscreen');
    expect(firefox['permissions']).toEqual([...expected, 'unlimitedStorage']);
    expect(firefox['optional_host_permissions']).toEqual(chromium['optional_host_permissions']);
    expect(Object.keys(firefox)).not.toContain('host_permissions');
  });

  it('un arrière-plan en page, pas de service worker', () => {
    expect(firefox['background']).toEqual({ scripts: ['background.js'], type: 'module' });
  });

  it('rien de propre à Chromium, et le reste inchangé', () => {
    const own = ['key', 'minimum_chrome_version', 'background', 'permissions', 'action'];
    for (const [key, value] of Object.entries(chromium)) {
      if (!own.includes(key)) expect(firefox[key]).toEqual(value);
    }
    const kept = Object.keys(chromium).filter(
      (k) => !['key', 'minimum_chrome_version'].includes(k),
    );
    expect(Object.keys(firefox).sort()).toEqual(
      [...kept, 'browser_specific_settings', 'sidebar_action'].sort(),
    );
  });

  it('l’icône ouvre la popup dans Chromium, le volet dans Firefox', () => {
    const { default_popup, ...action } = chromium['action'] as JsonObject;
    expect(default_popup).toBe('index.html');
    expect(firefox['action']).toEqual({ ...action, default_area: 'navbar' });
  });

  it('un volet qui ne s’ouvre pas à l’installation', () => {
    expect(firefox['sidebar_action']).toMatchObject({
      default_panel: 'panel.html',
      open_at_install: false,
    });
    expect(Object.keys(chromium)).not.toContain('sidebar_action');
  });

  it('identifiant définitif', () => {
    expect(firefox['browser_specific_settings']).toMatchObject({
      gecko: { id: 'extension@oldtown' },
    });
  });
});
