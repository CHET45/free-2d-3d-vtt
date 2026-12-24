// Per-character sight: the pure core the server runs (see sight.ts for the rules).

export { buildBvh } from './bvh.ts';
export type { Bvh } from './bvh.ts';
export { boxBlocker, boxEntry, buildOccluders, insideBoxes } from './boxes.ts';
export type { OccluderSet, SightBox } from './boxes.ts';
export { buildCells, cellAt, cellKey, cellsAt, CELL_NUDGE, CELL_SIZE, faceOf, findKey, MAX_EXTRA, MAX_PARTS, unpackKey, voxelOf } from './cells.ts';
export type { CellOptions, CellTable } from './cells.ts';
export { cellIds, gridId, gridOf, onceEach } from './grid.ts';
export type { SightGrid } from './grid.ts';
export { applyDiff, decodeIds, diffIds, encodeIds, unionIds } from './codec.ts';
export type { IdDiff } from './codec.ts';
// a character's eye and sample points come from `Sight.stand` only (it checks the stance against the geometry)
export { boxPoints, EYE_HEIGHT, FIGURE_HEIGHT, UP } from './points.ts';
export { createSight, createSightCore } from './sight.ts';
export type { Sight, SightCore, SightOptions, SightTarget, Stance } from './sight.ts';
export { cutsTriangle, firstHitFacing, firstHitT, indexTriangles, segmentBlocker } from './tris.ts';
export type { TriangleIndex } from './tris.ts';
export { decodeSight, encodeSight, sightBuildOf, sightBytes, sightHash, stampBuild } from './file.ts';
export type { SightData, SightFrame, SightGeometry, SightMapPart } from './file.ts';
export { frameOf, occludersOf, splittersOf } from './occluders.ts';
export type { FrameSource } from './occluders.ts';
export { fitSolids, SIGHT_BUDGET, SMALL_CM } from './fit.ts';
export type { FitReport } from './fit.ts';
export { buildSolids, QUANTUM, solidCheck, THICKNESS, trianglesOf } from './solids.ts';
export type { SightMesh, SolidsReport } from './solids.ts';
