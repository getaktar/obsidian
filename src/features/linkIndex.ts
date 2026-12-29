/** Obsidian's link index: note path -> linked path -> how often. */
export type ResolvedLinks = Record<string, Record<string, number>>;

/** How long a turned-around index may be used. Obsidian's own lags behind typing by about as much. */
const FRESH_MS = 1_000;

/**
 * Obsidian keeps which files each note links to. Asked the other way
 * around (which notes link to this file) that means going through every
 * note, so it's turned around once and used for a whole batch of files.
 */
export class LinkIndex {
  private readonly links: () => ResolvedLinks;
  private readonly now: () => number;
  private sources = new Map<string, string[]>();
  private builtAt = -Infinity;

  constructor(links: () => ResolvedLinks, now: () => number = () => Date.now()) {
    this.links = links;
    this.now = now;
  }

  /** Paths of the documents linking to `path`, in the index's order. */
  linkingTo(path: string): string[] {
    const age = this.now() - this.builtAt;
    if (age < 0 || age >= FRESH_MS) this.build();
    return this.sources.get(path) ?? [];
  }

  private build(): void {
    this.sources = new Map();
    for (const [source, targets] of Object.entries(this.links())) {
      for (const target in targets) {
        if (!targets[target]) continue;
        const known = this.sources.get(target);
        if (known) known.push(source);
        else this.sources.set(target, [source]);
      }
    }
    this.builtAt = this.now();
  }
}
