/** Every size, count and range the table enforces. The single place for these numbers. */
export const LIMITS = {
  // string lengths
  playerName: 24, charName: 60, subtitle: 80, label: 40, notes: 16_000, counterName: 40,
  abilityName: 60, description: 2_000, cost: 120, source: 500, glyph: 8, iconSvg: 8_000, remarkText: 2_000,
  title: 80, statLabel: 12, wealthText: 200, assetName: 80,
  // counts
  counters: 24, abilitiesPerChar: 40, remarks: 200, castTargets: 16, tokensPerAdd: 20, removeIds: 50, saveOps: 200,
  characters: 500, abilities: 1_000, tokens: 200, liveCasts: 8, issuesPerFile: 20,
  // players stop short of the folder and scene caps, so the GM can always create and place; a name may leave only
  // a few characters it made and let go, so creating and releasing in a loop cannot fill the folder
  playerCharacters: 400, playerTokens: 160, releasedPerName: 3,
  // ranges, inclusive
  stat: [0, 99], defense: [0, 99], speed: [0, 2_000], nightSight: [0, 1_000], hp: [-9_999, 99_999], hpMax: [0, 99_999], hpTemp: [0, 99_999],
  /** `over`: what of a step had no room on the sender's number (shared/vitals.ts). */
  counter: [-99_999, 999_999], over: [-2_000_000, 2_000_000], range: [0, 10_000], scale: [0.2, 6], scalePlayer: [0.5, 1.5], maxOwned: [1, 12],
  /** Every world coordinate, metres. */
  world: 2_000,
  // JSON sizes of hook-owned values
  lookBytes: 16_000, targetBytes: 4_000, fxBytes: 16_384, aimBytes: 2_000,
  /** A sheet as one reader gets it. Its file holds two such: what the owner and the GM keep from each other stands in both. */
  sheetBytes: 1_000_000,
  fileBytes: {
    characters: 2_000_000, abilities: 512_000, settings: 64_000, table: 2_000_000, assetIndex: 8_000_000, state: 64_000_000,
    objects: 8_000_000, library: 64_000, players: 64_000, masks: 2_000_000, walls: 8_000_000, sketches: 2_000_000,
    binds: 1_000_000, encounters: 64_000,
    sound: 128_000, shown: 4_000_000,
    /** campaign/journal.json: six rings of `journalHistory` lines with every version of each, and the open requests for a roll. */
    journal: 4_000_000,
  },
  // Bytes of one frame. `open`: what the transport reads of any socket that is not an authenticated GM (one not yet
  // joined, a player, a spectator) before it cuts the link; a player is also cut after decoding past `player`. `whole`:
  // everybody's, when the caps by connection cannot work (server/frames.ts). `gm`: an
  // authenticated GM socket, whose frame carries the sight geometry in one binary attachment (`sight.bytes`) with room
  // for its envelope. Over the polling fallback engine.io sends binary as base64 (4/3): the largest sight file the
  // limits allow (12.4 MB) would not fit there; WebSocket, the page's first choice, carries it as it is.
  frameBytes: { player: 64_000, open: 256_000, whole: 8_000_000, gm: 16_000_000 },
  upload: {
    player: { image: 4_000_000, model: 8_000_000, sound: 0 },
    // the picture of a map goes as it is, whatever its maker made of it
    gm: { image: 40_000_000, model: 24_000_000, sound: 60_000_000 },
    inbox: { image: 24_000_000, model: 32_000_000, sound: 60_000_000 },
  },
  /** The deleted characters, and the deleted things of the library, the GM is offered to bring back: the newest. */
  removedList: 100,
  /** Bytes per player name per server run. */
  uploadQuota: 60_000_000,
  /** Bytes of all players together per server run: another name is not another quota. */
  uploadQuotaAll: 600_000_000,
  /** Files per player name per server run, and of all players together: thousands of tiny ones would weigh nothing. */
  uploadFiles: 200, uploadFilesAll: 1_500,
  /** Files of the campaign the index can name (`fileBytes.assetIndex`); the last of them are the GM's. */
  assetFiles: 10_000, assetFilesGm: 2_000,
  assetsDirBytes: 4_000_000_000,
  /** The end of the folder is the GM's: players' uploads stop this far before `assetsDirBytes`. */
  assetsDirGm: 500_000_000,
  imageSide: { player: 2_048, gm: 4_096, inbox: 4_096 },
  /** The picture of a map the GM sends as it is; past `imageSide.gm` it has a smaller copy for the players. A WebP ends at 16383. */
  mapSide: 16_000,
  glbTris: { player: 60_000, gm: 300_000, inbox: 300_000 },
  glbDraws: { player: 24, gm: 64, inbox: 64 },
  glbJsonBytes: 4_000_000,
  /** The pictures inside a player's model: how many, and the pixels of all of them (three of 4096×4096, or twelve of 2048×2048). */
  glbImages: 16, glbPixels: 52_000_000,
  /** The points, corners and other numbers of a model once unpacked, bytes: a file of a kilobyte may ask a page for any amount. */
  glbUnpacked: { player: 64_000_000, gm: 200_000_000, inbox: 200_000_000 },
  /** Nodes of a model looked at one by one, and how deep they may lie in one another: what lies past either is not counted. */
  glbNodes: 10_000, glbDepth: 512,
  /**
   * The GLB file a 3D scene is made of: a level's (server/level.ts) or one a scene of code names in `assets`. Every page
   * draws it whole, so the caps are the same wherever the file comes from; an upload alone may be no bigger than a
   * Cloudflare tunnel lets through in one request.
   */
  sceneModel: {
    bytes: 250_000_000, upload: 100_000_000, triangles: 2_000_000, draws: 4_096, nodes: 10_000, depth: 64, doors: 200,
    /** Storeys of a level that has any. */
    floors: { least: 2, most: 20 },
    unpacked: 500_000_000,
    /** Pictures, the pixels of them all (48 of 4096×4096) and of one of them (8192×8192). */
    images: 512, pixels: 806_000_000, picture: 67_108_864,
  },
  // spectators (screens without a name) have a cap of their own, so they can never lock named players out
  sockets: 64, screensPerName: 6, spectators: 8,
  // televisions open by the GM's link (server/player-keys.ts), apart from both
  tvs: 4,
  // screens that wait for the GM to let them in under a name (server/name-door.ts), apart from the spectators
  knocks: 8,
  // the players of the roster (campaign/players.json)
  players: 32,
  // the browsers known under a typed name (campaign/name-binds.json)
  devicesPerName: 12, boundNames: 200,
  // a name without characters held in memory (server/name-binds.ts) makes room for another once nobody played under it for so long
  heldNameMs: 12 * 3600_000,
  /** Characters of a sheet's records and «О себе» the whole party reads: every change of the sheet sends them to every screen. */
  partyText: 200_000,
  castLeadMs: 300, castMaxMs: 60_000,
  /**
   * The GM's fog of a scene drawn by hand (shared/mask.ts): actions, the points of all of them and of one (a page thins a
   * stroke before it sends it), the radius of a brush, metres.
   */
  maskActions: 400, maskPoints: 20_000, maskActionPoints: 2_000, maskRadius: [0.05, 30], maskOpId: 64,
  /** The round counter of the table stops at the top. */
  rounds: [0, 9_999],
  /** A place in the order of turns; kept to hundredths, so that the GM can part a tie. */
  initiative: [-99, 999],
  // objects of the scene: a page bounds the models it draws again by its own budget
  objects: 300, objectsPerAdd: 20, objectModels: 12, objName: 60, objNote: 2000, objScale: [0.1, 10], tough: [0, 999],
  /** A thrown thing, metres: the straight way from where it leaves to where it ends, and how far up or down it ends. */
  throwMetres: 40, throwRise: 15,
  // shapes, metres: no coordinate of a shape lies farther than shapeSize from its origin
  shapeParts: 24, tubePoints: 64, outlinePoints: 64, shapeBytes: 12_000, shapeSize: 40,
  /** How far the light of a thing reaches, metres. */
  lightRadius: [1, 30],
  /** How far a character may see in the dark of a 3D scene, metres: nearer than ten feet his eyes would not reach the floor round him. */
  darkRange: [3, 100],
  // zones, metres: a radius, length or width of an area, and every point of a polygon area, within zoneSize; the casts
  // stop short of the scene's cap, so that the game master's own zones always have room
  zoneSize: [0.1, 60], zones: 60, zonesCast: 30, zonesPerCaster: 6, zoneRounds: [1, 999], zoneHeight: [0, 20],
  // wrecks
  wreckPieces: 32, pieces: 1_000, pieceVerts: 24, pieceFaces: 20, restWrecks: 100,
  /** Steps of the journal, and as many of the redo list. */
  objectUndo: 20,
  /** The journal and the redo list together, as printObjects writes them. */
  objectUndoBytes: 2_000_000,
  /** Places of a scene the GM page sends for the chronicle, and the length of a name. */
  chroniclePlaces: 500, chroniclePlaceName: 80,
  /** Files in campaign/library/. */
  library: 400,
  /** Prepared encounters in use, each of at most `removeIds` figurines. */
  encounters: 200,
  // a roll: the text of a formula and of its label, the dice of one throw (all of them stay on the scene), the terms of
  // a formula, the largest constant, the length of the reference to where it was rolled from
  rollFormula: 80, rollLabel: 80, rollDice: 30, rollTerms: 12, rollConst: 999, rollRef: 64,
  /** The longest a throw holds its result back: the others get it at t0 + rollMaxMs at the latest, on the server's clock. */
  rollMaxMs: 4_000,
  /** Requests of the GM for a roll open at once, and his words beside one. */
  rollAsks: 10, rollAskNote: 120,
  // the sheet of version 2 (spec «Пределы»)
  features: 40, attacks: 40, items: 200, sections: 16, customSkills: 30, people: 100, pages: 200, diary: 200,
  bioBlocks: 16, sectionRows: 30, bonuses: 8, conditions: 16,
  /** A condition's count (levels of exhaustion) and its duration in rounds of a fight. */
  conditionN: [1, 99], conditionRounds: [1, 99],
  /** Condition steps of a figurine in one request (token:patch): a removal and a change of each condition at most. */
  conditionSteps: 32,
  /** Every override key a full sheet can have: 6 fixed, 6 saves, 18 skills, 30 own skills, 40 attacks. */
  overrides: 100,
  /** Authors with a visibility of their own for the inventory: owners come and go. */
  inventoryAuthors: 64,
  quickLines: 200, tags: 8, listItems: 30,
  barRows: [1, 4], barCols: [3, 40], level: [1, 20], wealth: [0, 6], session: [0, 9_999], qty: [0, 99_999],
  bonus: [-99, 99], override: [-99, 999], deathSaves: [0, 3],
  // the texts of version 2
  shortText: 60, tag: 24, formula: 60, rangeText: 40, met: 120, who: 80, date: 20, attackNote: 500, quickLine: 500,
  itemNote: 2_000, personNotes: 4_000, featureText: 4_000, bioText: 8_000, pageText: 16_000,
  /** Ops of the sheet in one request. */
  sheetOps: 200,
  /** The longest message of the journal, one line. */
  sayText: 500,
  /** A service line of the journal: an order of a crowd is cut at it. */
  serviceText: 4_000,
  /** The words under a picture the GM shows, or the title over his text. */
  pictureTitle: 200,
  /** A text the GM shows (a letter, a note): a few paragraphs. */
  handoutText: 2_000,
  /** Pictures the GM has prepared to show. */
  pictureDeck: 100,
  /** Tracks in the list of the music, and the length of one, ms: up to a day. */
  soundList: 200,
  soundMs: [3_000, 86_400_000],
  /** Tracks the GM marks for his helper. */
  soundMarks: 100,
  /** Pictures shown that stay on the players' shelf: so many shown to everyone, and so many shown to some. */
  pictureShelf: 200,
  /**
   * Lines of the journal the server keeps of each kind: rolls, casts and rounds; messages to everyone; private ones; the
   * GM's service lines; what his helper did. A page gets on connect those of them it may see: a player at most three times
   * this, a GM showing service lines five times, and the pictures shown besides (`pictureShelf`).
   */
  journalHistory: 200,
  /**
   * The sight geometry of a scene (campaign/sight/<scene>.bin, sent by the GM page in one frame): its bytes, welded
   * vertices, triangles, closed solids, frames of the scene's things, map parts and the bytes of their JSON. The bytes
   * hold the largest file the other limits allow (40 + 12 V + 12 T + 4 (S + 1) + JSON ≈ 12.4 MB), so a scene over
   * the budget is refused for its triangles or vertices, never for its size alone; a GM frame holds it
   * (`frameBytes.gm`). The scenes' own budget is far lower: `node tools/sight.mjs <scene> --check`.
   */
  sight: { bytes: 12_500_000, vertices: 400_000, tris: 500_000, solids: 300_000, frames: 2_000, parts: 1_000, lamps: 500, metaBytes: 400_000 },
  // a move with a path: segments, and points of all of them together (grips included); the pace along it, metres per
  // second, which the server keeps within these bounds, and the longest it lasts, ms: a longer way goes faster
  pathSegments: 64, pathPoints: 512, pathSpeed: [0.5, 30], pathMs: 20_000,
  // a figurine's lasting states (a rig's held, smash 3; the condition icons) and the range of a state's number
  tokenStates: 8, stateN: [-99_999, 999_999],
  // the lasting effects a figurine carries at once: a new one past it takes the place of the oldest; the bytes of one
  // effect's block as it is kept and sent
  tokenEffects: 4, effectBlockBytes: 2_048,
  // the circle that goes with a figurine, feet
  auraFeet: [1, 500],
  // how high a figurine of a flat map stands over its floor (flying, on a balcony), whole feet; 0 is the floor itself
  heightFeet: [0, 1000],
} as const;
