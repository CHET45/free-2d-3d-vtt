// Everything a scene file needs. GM files import from './gm' instead.
export { defineScene } from './scene';
export type { ActionDef, LevelDef, ObjectDef, Place, PlaceDef, SceneBuilder, SceneDef, Vec3, ViewDef, WallDef } from './scene';
export { room, slab } from './room';
export type { Opening, Room, RoomDef } from './room';
export { stairs } from './stairs.ts';
export type { StairsDef } from './stairs.ts';
export type { Lifted, RoomFloor, RoomInfo, RoomSide, ScenePiece, ScenePieces } from './scene-pieces';
export { Kit, StaticBatch, metricBox, metricPlane, mesh } from './core/kit';
export type { BatchPart } from './core/kit';
export type { AssetPick } from './scene-assets.ts';
export type { Materials } from './core/materials';
export { mulberry32, range, smoothNoise, smoothstep, TileNoise } from './core/random';
export { cloth, flagstones, noiseSurface, planks, plaque, plaster, tiled } from './core/textures';
export type { RGB } from './core/textures';
export type { LightPreset } from './world/lights';
