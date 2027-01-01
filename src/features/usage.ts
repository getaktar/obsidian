import { TFile, type TAbstractFile } from 'obsidian';

import { NoteLinkCache, usageId, type RemoteFileUsage } from '../core/remoteUsage.ts';
import type AktarPlugin from '../main.ts';

export { usageId, type RemoteFileUsage };

/**
 * Which bucket files the vault's notes point to, and from where. Every note
 * is read the first time (cached reads); after that only the ones that
 * changed. Kept until a note changes.
 */
export class UsageIndex {
  private readonly plugin: AktarPlugin;
  private readonly links = new NoteLinkCache();
  private cache: Map<string, RemoteFileUsage> | null = null;
  private building: Promise<Map<string, RemoteFileUsage>> | null = null;

  constructor(plugin: AktarPlugin) {
    this.plugin = plugin;
    const changed = (file: TAbstractFile, oldPath?: unknown) => {
      if (!(file instanceof TFile) || file.extension !== 'md') return;
      this.links.forget(file.path);
      if (typeof oldPath === 'string') this.links.forget(oldPath);
      this.drop();
    };
    plugin.registerEvent(plugin.app.vault.on('create', changed));
    plugin.registerEvent(plugin.app.vault.on('modify', changed));
    plugin.registerEvent(plugin.app.vault.on('delete', changed));
    plugin.registerEvent(plugin.app.vault.on('rename', changed));
  }

  /** Reads every note again: the destinations changed, or files are about to be deleted because no note links them. */
  invalidate(): void {
    this.links.forget();
    this.drop();
  }

  private drop(): void {
    this.cache = null;
    // One that's being put together may already have passed the change.
    this.building = null;
  }

  async get(): Promise<Map<string, RemoteFileUsage>> {
    if (this.cache) return this.cache;
    if (!this.building) {
      const { vault } = this.plugin.app;
      const building = this.links.usage(vault.getMarkdownFiles(), this.plugin.matchers(), (note) => vault.cachedRead(note));
      this.building = building;
      void building.then(
        (usage) => {
          if (this.building !== building) return;
          this.cache = usage;
          this.building = null;
        },
        () => {
          if (this.building === building) this.building = null;
        },
      );
    }
    return this.building;
  }
}
