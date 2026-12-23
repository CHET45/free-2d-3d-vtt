/**
 * Where the code of this table lies: «Исходный код» in the menu of the panel, on every page. The licence (GNU AGPL,
 * section 13) asks whoever lets others play on a changed version to offer them its code: put its address here.
 */
export const SOURCE_URL = 'https://github.com/CHET45/free-2d-3d-vtt';

/** Written into a build by tools/config.mjs: the version of package.json and the first digits of the build's id. */
declare const __TABLE_VERSION__: string | undefined;

/** «0.1.0 · a1b2c3d», shown beside «Исходный код»: what to name in a report of a mistake. */
export const VERSION: string = typeof __TABLE_VERSION__ === 'string' ? __TABLE_VERSION__ : '';
