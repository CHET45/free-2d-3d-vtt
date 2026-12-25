// What the server tells the GM's page of the content kits (server/kits.ts, engine/gm/table/kits.ts).

export interface KitInfo {
  id: string;
  name: string;
  about: string;
  /** How many abilities and things it holds, the borrowed starter ones among them. */
  abilities: number;
  library: number;
  taken: boolean;
  /** Whether it may (still) take the place of the starter set. */
  instead: boolean;
}

export interface KitsState {
  kits: KitInfo[];
  /** Nobody has played yet and the starter set may still be given up for one of the kits. */
  fresh: boolean;
}
