// engine/settings/software.ts
// Whether the browser draws without the video card: hardware acceleration off, a remote-desktop session, a virtual
// machine, a missing driver. WebGL then runs on a software rasteriser (SwiftShader, llvmpipe, Microsoft's Basic Render
// Driver / WARP) that shades every pixel on the processor, tens of times slower than any video card. Told before the
// renderer is made, from a throwaway context: the name of its renderer, or a context refused for a major performance
// caveat (`failIfMajorPerformanceCaveat`), which is how a browser says it would fall back to software. Such a page
// counts as a weak device (no smoothing), starts on the lowest preset and tells the player (notice.ts).

/** Renderer names of the software rasterisers browsers fall back to. */
const SOFTWARE_NAMES = /swiftshader|llvmpipe|softpipe|basic render|software|\bwarp\b|mesa offscreen/i;

export interface GlInfo {
  /** The renderer's name as the browser gives it (unmasked where it can), or null when no context was made. */
  renderer: string | null;
  /** A context was made only once the performance caveat was allowed. */
  caveat: boolean;
}

/** Whether a renderer name is a software rasteriser's. */
export function softwareName(name: string | null | undefined): boolean {
  return typeof name === 'string' && SOFTWARE_NAMES.test(name);
}

/** Whether the page draws without the video card, from what a throwaway context told. */
export function isSoftware(info: GlInfo): boolean {
  return info.caveat || softwareName(info.renderer);
}

/** The `?debug&software=on|off` switch of a measurement, or null to detect. */
export function softwareOverride(search: string): boolean | null {
  const q = new URLSearchParams(search);
  if (!q.has('debug')) return null;
  const v = q.get('software');
  return v === 'on' ? true : v === 'off' ? false : null;
}

type Gl = WebGLRenderingContext | WebGL2RenderingContext;

function rendererName(gl: Gl): string | null {
  const plain = gl.getParameter(gl.RENDERER) as unknown;
  // Chrome and Safari hide the real name behind «WebKit WebGL» unless asked through the extension
  if (typeof plain === 'string' && plain && !/^webkit webgl$/i.test(plain)) return plain;
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  const named = ext ? (gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) as unknown) : null;
  return typeof named === 'string' && named ? named : typeof plain === 'string' ? plain : null;
}

function context(doc: Document, attrs: WebGLContextAttributes): Gl | null {
  try {
    const canvas = doc.createElement('canvas');
    return (canvas.getContext('webgl2', attrs) ?? canvas.getContext('webgl', attrs)) as Gl | null;
  } catch {
    return null;
  }
}

/** Asks a throwaway context, then lets it go at once (a page holds only so many). */
export function readGl(doc: Document = document): GlInfo {
  const strict = context(doc, { failIfMajorPerformanceCaveat: true });
  const gl = strict ?? context(doc, {});
  if (!gl) return { renderer: null, caveat: false };
  let renderer: string | null = null;
  try {
    renderer = rendererName(gl);
  } catch {
    renderer = null;
  }
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  return { renderer, caveat: strict === null };
}
