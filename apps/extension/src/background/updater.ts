export interface ManifestIdentity {
  version: string;
  version_name?: string;
}

export interface UpdaterDeps {
  loaded: ManifestIdentity;
  onDisk(): Promise<ManifestIdentity | undefined>;
  settle(): Promise<void>;
  idle(): Promise<boolean>;
  reload(): void;
}

function sameBuild(a: ManifestIdentity, b: ManifestIdentity): boolean {
  return a.version === b.version && a.version_name === b.version_name;
}

export class Updater {
  private ready = false;
  private checking = false;

  constructor(private readonly deps: UpdaterDeps) {}

  async available(): Promise<void> {
    this.ready = true;
    await this.check();
  }

  async check(): Promise<void> {
    if (this.checking) return;
    this.checking = true;
    try {
      this.ready ||= await this.replacedOnDisk();
      if (this.ready && (await this.deps.idle())) this.deps.reload();
    } finally {
      this.checking = false;
    }
  }

  private async replacedOnDisk(): Promise<boolean> {
    const found = await this.deps.onDisk();
    if (!found || sameBuild(found, this.deps.loaded)) return false;
    await this.deps.settle();
    const settled = await this.deps.onDisk();
    return settled !== undefined && sameBuild(settled, found);
  }
}
