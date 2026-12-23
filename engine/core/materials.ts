import * as THREE from 'three';
import { lazy, paintTextures, tiled } from './textures';

export type Materials = ReturnType<typeof createMaterials>;

/**
 * One shared material library. Every entry is built on first use, so a scene pays only for
 * what it touches. Static geometry is merged per material instance (see `Kit`), so reuse
 * these instead of creating near-identical copies.
 */
export function createMaterials() {
  const tx = paintTextures();

  const wood = (canvas: () => HTMLCanvasElement, metres: number, roughness: number, bump = 0.6, color = 0xffffff) => () => {
    const map = tiled(canvas(), metres);
    return new THREE.MeshStandardMaterial({ map, bumpMap: map, bumpScale: bump, roughness, metalness: 0, color });
  };
  const surface = (canvas: () => HTMLCanvasElement, metres: number, roughness: number, bump = 0, color = 0xffffff) => () => {
    const map = tiled(canvas(), metres);
    return new THREE.MeshStandardMaterial({ map, bumpMap: bump ? map : null, bumpScale: bump, roughness, metalness: 0, color });
  };
  const plain = (params: THREE.MeshStandardMaterialParameters) => () => new THREE.MeshStandardMaterial(params);

  return lazy({
    // Timber
    floor: wood(() => tx.floor, 1.8, 0.78, 0.5, 0xd9d2ca),
    deck: wood(() => tx.deck, 1.8, 0.8, 0.6),
    darkWood: wood(() => tx.darkWood, 1.2, 0.55, 0.4),
    beam: wood(() => tx.darkWood, 1.6, 0.62, 0.5, 0xd8cfc6),
    wainscot: wood(() => tx.wainscot, 1.2, 0.7, 0.5),
    siding: wood(() => tx.siding, 2.4, 0.85, 0.8),
    lightWood: wood(() => tx.floor, 1.2, 0.7, 0.4, 0xe8d8c4),
    plaster: surface(() => tx.plaster, 2.0, 0.95),
    // Stone and ground
    stone: surface(() => tx.flagstone, 2.2, 0.92, 0.9),
    rubble: surface(() => tx.rubble, 2.6, 0.95, 1.0),
    gravel: surface(() => tx.gravel, 3.0, 1.0),
    grass: surface(() => tx.grass, 6.0, 1.0),
    dirt: surface(() => tx.dirt, 5.0, 1.0),
    sand: surface(() => tx.sand, 1.5, 1.0),
    roof: surface(() => tx.roof, 1.6, 0.7, 0.6),
    bark: surface(() => tx.bark, 1.2, 0.95, 0.8),
    channelBed: surface(() => tx.rubble, 1.4, 0.9, 0.6, 0x58605a),
    // Metal
    steel: () => new THREE.MeshStandardMaterial({ map: tiled(tx.metal, 1), color: 0xb8bcc0, roughness: 0.45, metalness: 0.75 }),
    darkSteel: () => new THREE.MeshStandardMaterial({ map: tiled(tx.metal, 1), color: 0x6a6e72, roughness: 0.55, metalness: 0.7 }),
    brass: plain({ color: 0x9a7a44, roughness: 0.4, metalness: 0.85 }),
    grille: () => new THREE.MeshStandardMaterial({
      color: 0x6f7478, roughness: 0.5, metalness: 0.7, alphaMap: tiled(tx.grille, 0.5, false), alphaTest: 0.5, side: THREE.DoubleSide,
    }),
    slot: plain({ color: 0x141414, roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -2 }),
    // Liquids, glass, fire. Animate water with `m.water.normalMap.offset` in an ambient loop.
    water: () => new THREE.MeshStandardMaterial({
      color: 0x12302c, roughness: 0.07, metalness: 0.0, transparent: true, opacity: 0.5,
      normalMap: tiled(tx.water, 4.5, false), normalScale: new THREE.Vector2(0.16, 0.16), depthWrite: false,
    }),
    glass: plain({ color: 0xcfe4e8, roughness: 0.05, metalness: 0.0, transparent: true, opacity: 0.3, depthWrite: false, side: THREE.DoubleSide }),
    embers: () => {
      const map = tiled(tx.ember, 1.6);
      return new THREE.MeshStandardMaterial({ map, emissive: 0xff7a34, emissiveMap: map, emissiveIntensity: 1.1, roughness: 0.95 });
    },
    coal: () => new THREE.MeshStandardMaterial({
      color: 0x2a2421, emissive: 0xff5a1a, emissiveMap: tiled(tx.ember, 1.6), emissiveIntensity: 0.45, roughness: 0.9,
    }),
    // Magic accents: thin, cold, sparse
    seam: plain({ color: 0x0a0c18, emissive: 0x7c86ff, emissiveIntensity: 1.2, roughness: 0.6 }),
    sigil: () => {
      const map = new THREE.CanvasTexture(tx.sigil);
      return new THREE.MeshStandardMaterial({
        color: 0x101020, emissive: 0x8d8cff, emissiveMap: map, map, transparent: true,
        emissiveIntensity: 1.0, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, side: THREE.DoubleSide,
      });
    },
    // Props
    egg: plain({ color: 0xf3eee2, roughness: 0.38, metalness: 0 }),
    cloth: surface(() => tx.cloth, 0.6, 0.95),
    darkCloth: plain({ color: 0x3a3430, roughness: 0.95 }),
    leather: plain({ color: 0x5c3e2a, roughness: 0.5 }),
    ceramic: () => new THREE.MeshStandardMaterial({ map: tiled(tx.ceramic, 0.4), color: 0xc8d2d0, roughness: 0.35, metalness: 0.05 }),
    inkRed: plain({ color: 0x8e2a22, roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -2 }),
    eyeGlow: plain({ color: 0x111111, emissive: 0x9fb4ff, emissiveIntensity: 0.6 }),
    ofuda: () => {
      const map = new THREE.CanvasTexture(tx.ofuda);
      map.colorSpace = THREE.SRGBColorSpace;
      return new THREE.MeshStandardMaterial({ map, roughness: 0.9, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2 });
    },
    rope: plain({ color: 0x8a6e4a, roughness: 1.0 }),
    straw: plain({ color: 0xb59a5e, roughness: 1.0 }),
    padding: plain({ color: 0x5a4c3e, roughness: 0.95 }),
    paperLamp: plain({ color: 0xf4ead2, emissive: 0xffc98a, emissiveIntensity: 0.9, roughness: 0.9 }),
    candle: plain({ color: 0xf2e6c8, emissive: 0xffb45a, emissiveIntensity: 0.25, roughness: 0.7 }),
    flame: () => new THREE.MeshBasicMaterial({ color: 0xff8a2a, transparent: true, opacity: 0.85, toneMapped: false, depthWrite: false }),
    gold: plain({ color: 0xd4a640, roughness: 0.3, metalness: 1.0 }),
    // Buildings and landscape
    vermilion: plain({ color: 0x8e3324, roughness: 0.75 }),
    blackLacquer: plain({ color: 0x1d1a18, roughness: 0.5 }),
    window: plain({ color: 0x2b2a26, emissive: 0x3a2e1e, emissiveIntensity: 0.35, roughness: 0.3 }),
    shoji: plain({ color: 0xe9e1cc, emissive: 0x6b5a3e, emissiveIntensity: 0.25, roughness: 0.9 }),
    cedar: () => new THREE.MeshStandardMaterial({ map: tiled(tx.leaves, 2), color: 0x9fb39a, roughness: 0.95 }),
    broadleaf: () => new THREE.MeshStandardMaterial({ map: tiled(tx.leaves, 2), color: 0xc6d6a8, roughness: 0.95 }),
    mountain: plain({ color: 0x51644f, roughness: 1.0 }),
    moss: plain({ color: 0x55683a, roughness: 1.0 }),
  });
}
