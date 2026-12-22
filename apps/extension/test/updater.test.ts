import { describe, expect, it, vi } from 'vitest';

import { type ManifestIdentity, Updater, type UpdaterDeps } from '../src/background/updater';

const LOADED: ManifestIdentity = { version: '1.3.1', version_name: '1.3.1 (aaaaaaaa)' };

function setup(over: Partial<UpdaterDeps> = {}) {
  const reload = vi.fn();
  const deps: UpdaterDeps = {
    loaded: LOADED,
    onDisk: () => Promise.resolve(LOADED),
    settle: () => Promise.resolve(),
    idle: () => Promise.resolve(true),
    reload,
    ...over,
  };
  return { updater: new Updater(deps), reload };
}

function reads(...found: (ManifestIdentity | undefined)[]) {
  return () => Promise.resolve(found.length > 1 ? found.shift() : found[0]);
}

describe('mise à jour de l’extension', () => {
  it('ne recharge rien tant que rien ne change', async () => {
    const { updater, reload } = setup();
    await updater.check();
    expect(reload).not.toHaveBeenCalled();
  });

  it('recharge dès que le navigateur a une version prête', async () => {
    const { updater, reload } = setup();
    await updater.available();
    expect(reload).toHaveBeenCalledOnce();
  });

  it('attend le repos, puis recharge à la vérification suivante', async () => {
    let idle = false;
    const { updater, reload } = setup({ idle: () => Promise.resolve(idle) });
    await updater.available();
    await updater.check();
    expect(reload).not.toHaveBeenCalled();
    idle = true;
    await updater.check();
    expect(reload).toHaveBeenCalledOnce();
  });

  it.each([
    ['une autre version', { version: '1.3.2' }],
    ['une autre construction de la même version', { ...LOADED, version_name: '1.3.1 (bbbbbbbb)' }],
  ])('recharge si le dossier contient %s', async (_, found) => {
    const { updater, reload } = setup({ onDisk: reads(found) });
    await updater.check();
    expect(reload).toHaveBeenCalledOnce();
  });

  it('ne recharge pas un dossier encore en cours de copie', async () => {
    const { updater, reload } = setup({ onDisk: reads({ version: '1.3.2' }, undefined) });
    await updater.check();
    expect(reload).not.toHaveBeenCalled();
  });

  it('ne regarde pas le dossier d’une extension du Web Store', async () => {
    const { updater, reload } = setup({ onDisk: reads(undefined) });
    await updater.check();
    expect(reload).not.toHaveBeenCalled();
  });

  it('ne se superpose pas à une vérification en cours', async () => {
    let release: () => void = () => undefined;
    const settle = () => new Promise<void>((resolve) => (release = resolve));
    const { updater, reload } = setup({ onDisk: reads({ version: '1.3.2' }), settle });
    const first = updater.check();
    await updater.check();
    await Promise.resolve();
    release();
    await first;
    expect(reload).toHaveBeenCalledOnce();
  });
});
