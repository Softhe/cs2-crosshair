import type { Settings } from './model';
import type { Geometry, PreviewMode, Shape } from './preview-geometry';
export type RenderStatus = {
  clipped: boolean;
  sourceClipped?: boolean;
  scale: number;
  /** Effective magnification relative to the requested 1× size; below zoom when fit reduces the scale. */
  magnification?: number;
  /** The settled main frame has no visible pixels. */
  empty?: boolean;
};
export type Coverage = {
  clipped: boolean;
  left: number;
  top: number;
  width: number;
  height: number;
  fg: Float32Array;
  edge: Float32Array;
};
export function fitScale(b: Geometry['bounds'], width: number, height: number, requested: number) {
  return Math.min(
    requested,
    Math.max(1, width - 16) / Math.max(1, 2 * Math.max(Math.abs(b[0]), Math.abs(b[2]))),
    Math.max(1, height - 16) / Math.max(1, 2 * Math.max(Math.abs(b[1]), Math.abs(b[3]))),
  );
}

function staticCrossInterval(start: number, length: number, unit: number, center: number): [number, number] {
  const midpoint = start + length / 2;
  if (Math.abs(midpoint) < 1e-8) return snapInterval(start, length, unit, center);
  const pixels = Math.max(1, Math.round(length * unit));
  const phase = center - Math.floor(center);
  // CS2 rounds arm length and inner distance independently. Reflect the
  // resulting interval around the same odd/even center used by the dot.
  const inner = Math.round(Math.min(Math.abs(start), Math.abs(start + length)) * unit) - phase;
  return [midpoint > 0 ? center + inner : center - inner - pixels, pixels];
}

function snapInterval(start: number, length: number, unit: number, center: number): [number, number] {
  let pixels = Math.max(1, Math.round(length * unit));
  const midpoint = (start + length / 2) * unit,
    centerPhase = center - Math.floor(center);
  if (Math.abs(midpoint) < 1e-8) {
    // A centered interval must share the center's odd/even pixel parity.
    if (pixels % 2 !== centerPhase * 2) pixels++;
    return [center - pixels / 2, pixels];
  }
  const phase = Math.abs((pixels % 2) / 2 - centerPhase);
  const distance = Math.max(phase, Math.round(Math.abs(midpoint) - phase) + phase);
  // Quantize the distance once, then reflect it for the opposite arm.
  return [center + Math.sign(midpoint) * distance - pixels / 2, pixels];
}
// Same-layer overlap uses maximum coverage, including independently faded split arms,
// so intersections never become brighter or more opaque than a single shape.
function fillMax(
  target: Float32Array,
  width: number,
  height: number,
  x: number,
  y: number,
  w: number,
  h: number,
  alpha: number,
) {
  const x1 = Math.min(width, Math.round(x + w)),
    y1 = Math.min(height, Math.round(y + h));
  for (let row = Math.max(0, Math.round(y)); row < y1; row++)
    for (let i = row * width + Math.max(0, Math.round(x)), end = row * width + x1; i < end; i++)
      if (target[i]! < alpha) target[i] = alpha;
}
const TAU = Math.PI * 2;
// 4×4 supersampling with offsets symmetric about the pixel center, so mirrored pixels
// around a whole- or half-pixel center receive identical coverage.
const SAMPLES = [-0.375, -0.125, 0.125, 0.375];
// Annulus (or disc when inner is 0) coverage, optionally limited to the clockwise angle range
// start..end in canvas coordinates. Curves are evaluated analytically instead of through canvas
// antialiasing, whose rasterization is not mirror-symmetric.
function fillBand(
  target: Float32Array,
  width: number,
  height: number,
  cx: number,
  cy: number,
  inner: number,
  outer: number,
  start: number,
  end: number,
  alpha: number,
) {
  if (outer <= 0 || outer <= inner || alpha <= 0) return;
  inner = Math.max(0, inner);
  const full = end - start >= TAU - 1e-9,
    reach = outer + 1,
    margin = 0.75;
  // An arc of at most half a turn is the overlap of two half-planes, one per end ray (wider arcs are
  // not, so they keep sampling). The signed distances from a pixel center to the two ray lines settle
  // the angle of all its samples at once, except next to a line, which includes the origin.
  // Samples are at most 0.531 from the center, so none can cross a line farther away than rayMargin.
  const wedge = !full && end - start <= Math.PI,
    rayMargin = 0.54,
    startX = Math.cos(start),
    startY = Math.sin(start),
    endX = Math.cos(end),
    endY = Math.sin(end);
  const inside = (dx: number, dy: number, anyAngle: boolean) => {
    const d = dx * dx + dy * dy;
    if (d < inner * inner || d > outer * outer) return false;
    if (anyAngle) return true;
    const angle = start + ((((Math.atan2(dy, dx) - start) % TAU) + TAU) % TAU);
    return angle <= end;
  };
  for (
    let row = Math.max(0, Math.floor(cy - reach)), rowEnd = Math.min(height, Math.ceil(cy + reach));
    row < rowEnd;
    row++
  ) {
    const dy = row + 0.5 - cy,
      span = Math.sqrt(Math.max(0, reach * reach - dy * dy));
    // Pixels well inside the inner radius cannot be covered; skip that run of the row.
    const hole =
      inner > 1 + margin && Math.abs(dy) < inner - 1 - margin
        ? Math.sqrt((inner - 1 - margin) ** 2 - dy * dy)
        : -1;
    for (
      let col = Math.max(0, Math.floor(cx - span)), colEnd = Math.min(width, Math.ceil(cx + span));
      col < colEnd;
      col++
    ) {
      const dx = col + 0.5 - cx;
      if (hole > 0 && Math.abs(dx) < hole) {
        col = Math.max(col, Math.floor(cx + hole) - 1);
        continue;
      }
      let anyAngle = full;
      if (wedge) {
        const pastStart = startX * dy - startY * dx,
          beforeEnd = endY * dx - endX * dy;
        if (pastStart < -rayMargin || beforeEnd < -rayMargin) continue;
        anyAngle = pastStart > rayMargin && beforeEnd > rayMargin;
      }
      const distance = Math.hypot(dx, dy);
      if (distance < inner - margin || distance > outer + margin) continue;
      let coverage: number;
      if (anyAngle && distance >= inner + margin && distance <= outer - margin) coverage = 1;
      else {
        let hits = 0;
        for (const sy of SAMPLES) for (const sx of SAMPLES) if (inside(dx + sx, dy + sy, anyAngle)) hits++;
        coverage = hits / 16;
      }
      const value = coverage * alpha,
        i = row * width + col;
      if (target[i]! < value) target[i] = value;
    }
  }
}
// Pooled scratch buffers, scoped per renderer and reused across renders,
// grown on demand so the steady-state animation loop allocates nothing per frame.
export function createCoverage() {
  let fgPool = new Float32Array(0),
    edgePool = new Float32Array(0);
  return (
    g: Geometry,
    thickness: number,
    scale: number,
    pw: number,
    ph: number,
    dpr: number,
    calibratedCross = false,
  ): Coverage => {
    const unit = scale * dpr,
      phase = (Math.max(1, Math.round(thickness * unit)) % 2) / 2;
    const centerRound = calibratedCross ? Math.floor : Math.round;
    const cx = centerRound(pw / 2 - phase) + phase,
      cy = centerRound(ph / 2 - phase) + phase,
      b = g.bounds;
    const clipped =
      cx + b[0] * unit < 0 || cy + b[1] * unit < 0 || cx + b[2] * unit > pw || cy + b[3] * unit > ph;
    // Outlines are whole backing pixels, as in the game, rather than a fractional halo.
    const ow = g.outline ? Math.max(1, Math.round(unit)) : 0,
      pad = 3;
    const left = Math.max(0, Math.floor(cx + b[0] * unit) - pad),
      top = Math.max(0, Math.floor(cy + b[1] * unit) - pad),
      right = Math.min(pw, Math.ceil(cx + b[2] * unit) + pad),
      bottom = Math.min(ph, Math.ceil(cy + b[3] * unit) + pad);
    const w = Math.max(0, right - left),
      h = Math.max(0, bottom - top);
    if (fgPool.length < w * h) {
      fgPool = new Float32Array(w * h);
      edgePool = new Float32Array(w * h);
    }
    const fg = fgPool.subarray(0, w * h).fill(0),
      edge = edgePool.subarray(0, w * h).fill(0);
    if (!w || !h || !g.shapes.length) return { clipped, left, top, width: 0, height: 0, fg, edge };
    const x0 = cx + Math.round(g.offset[0] * unit) - left,
      y0 = cy + Math.round(g.offset[1] * unit) - top;
    for (const shape of g.shapes as Shape[]) {
      if (shape.kind === 'rect') {
        // Rects are axis-aligned and snapped to whole device pixels, keeping opposing arms
        // symmetric via center parity. Full outlines grow every side; half outlines grow
        // only the min (top/left) sides, mirroring previewGeometry's bounds halo.
        const interval = calibratedCross ? staticCrossInterval : snapInterval;
        const [x, rw] = interval(shape.x, shape.width, unit, x0);
        const [y, rh] = interval(shape.y, shape.height, unit, y0);
        fillMax(fg, w, h, x, y, rw, rh, shape.alpha);
        if (ow) {
          const after = g.outline === 1 ? ow : 0;
          fillMax(edge, w, h, x - ow, y - ow, rw + ow + after, rh + ow + after, shape.alpha);
        }
      } else if (shape.kind === 'disc') {
        const radius = shape.radius * unit;
        // A subpixel scope dot fits within its center pixel. Sampling alone
        // misses the smallest supported discs between the sample points.
        if (radius <= 0.5 && x0 % 1 === 0.5 && y0 % 1 === 0.5)
          fillMax(fg, w, h, Math.floor(x0), Math.floor(y0), 1, 1, Math.PI * radius * radius * shape.alpha);
        else fillBand(fg, w, h, x0, y0, 0, radius, 0, TAU, shape.alpha);
      } else {
        const radius = shape.radius * unit,
          half = (shape.thickness * unit) / 2;
        fillBand(fg, w, h, x0, y0, radius - half, radius + half, shape.start, shape.end, shape.alpha);
        if (g.outline === 1)
          fillBand(
            edge,
            w,
            h,
            x0,
            y0,
            radius - half - ow,
            radius + half + ow,
            shape.start,
            shape.end,
            shape.alpha,
          );
        else if (g.outline === 2)
          fillBand(
            edge,
            w,
            h,
            x0 - ow / 2,
            y0 - ow / 2,
            radius - half - ow / 2,
            radius + half + ow / 2,
            shape.start,
            shape.end,
            shape.alpha,
          );
      }
    }
    return { clipped, left, top, width: w, height: h, fg, edge };
  };
}
// Foreground and the outline border (outline minus foreground) are composed once per pixel,
// so an opaque outline never makes a transparent foreground interior opaque.
export function composite(c: Coverage, s: Settings, mode: PreviewMode, out: Uint8ClampedArray) {
  const useColor = mode === 'crosshair' || s.cl_ironsight_usecrosshaircolor;
  const color = useColor
      ? [s.cl_crosshaircolor_r, s.cl_crosshaircolor_g, s.cl_crosshaircolor_b]
      : [226, 41, 36],
    alpha = useColor ? s.cl_crosshaircolor_a / 255 : 1;
  const border = [s.cl_crosshairoutline_r, s.cl_crosshairoutline_g, s.cl_crosshairoutline_b],
    borderAlpha = s.cl_crosshairoutline_a / 255;
  const { fg, edge } = c;
  for (let i = 0; i < c.width * c.height; i++) {
    const a = fg[i]! * alpha,
      oa = Math.max(0, edge[i]! - fg[i]!) * borderAlpha,
      combined = a + oa * (1 - a),
      p = i * 4;
    if (!combined) {
      out[p] = out[p + 1] = out[p + 2] = out[p + 3] = 0;
      continue;
    }
    for (let ch = 0; ch < 3; ch++) out[p + ch] = (color[ch]! * a + border[ch]! * oa * (1 - a)) / combined;
    out[p + 3] = combined * 255;
  }
}
function createRasterRenderer() {
  const canvas = document.createElement('canvas'),
    context = canvas.getContext('2d');
  if (!context) throw Error('Canvas rendering is unavailable.');
  const coverage = createCoverage();
  let image: ImageData | null = null;
  return (g: Geometry, s: Settings, mode: PreviewMode, unit: number, pw: number, ph: number): RasterFrame => {
    if (canvas.width !== pw || canvas.height !== ph) {
      canvas.width = pw;
      canvas.height = ph;
    }
    context.clearRect(0, 0, pw, ph);
    const centerThickness = mode === 'scope' ? s.cl_ironsight_dot_scale * 3 : s.cl_crosshair_thickness;
    const c = coverage(
      g,
      centerThickness,
      unit,
      pw,
      ph,
      1,
      mode === 'crosshair' && s.cl_crosshairstyle === 4 && s.cl_crosshair_gap >= 0,
    );
    const bounds: RasterFrame['bounds'] = [pw, ph, 0, 0];
    if (c.width && c.height) {
      if (!image || image.width !== c.width || image.height !== c.height)
        image = context.createImageData(c.width, c.height);
      composite(c, s, mode, image.data);
      context.putImageData(image, c.left, c.top);
      for (let y = 0; y < c.height; y++)
        for (let x = 0; x < c.width; x++) {
          if (!image.data[(y * c.width + x) * 4 + 3]) continue;
          bounds[0] = Math.min(bounds[0], c.left + x);
          bounds[1] = Math.min(bounds[1], c.top + y);
          bounds[2] = Math.max(bounds[2], c.left + x + 1);
          bounds[3] = Math.max(bounds[3], c.top + y + 1);
        }
    }
    return { canvas, bounds: bounds[2] ? bounds : [0, 0, 0, 0], clipped: c.clipped };
  };
}

/** One native raster frame, shared by every magnified view. Bounds use exclusive max edges. */
export type RasterFrame = {
  canvas: HTMLCanvasElement;
  bounds: [number, number, number, number];
  clipped: boolean;
  id?: number;
};

/**
 * Screen pixels per native pixel on each axis. At 1× a fractional game stretch (960 → 1080 rows) stays
 * fractional and is filtered, as GPU and monitor scalers do, so the size on screen is true. Zoomed views
 * exist to inspect game pixels, so each axis rounds to whole screen pixels and stays crisp; otherwise
 * 1280 × 960 on a 1080p monitor (1.5 × 1.125) would blur at 2× and 4× and sharpen only at 8×.
 */
export function presentationScale(magnification: number, stretch: [number, number]): [number, number] {
  const mx = magnification * stretch[0],
    my = magnification * stretch[1];
  return magnification > 1 ? [Math.max(1, Math.round(mx)), Math.max(1, Math.round(my))] : [mx, my];
}

export function paintRasterFrame(
  frame: RasterFrame,
  canvas: HTMLCanvasElement,
  magnification: number,
  stretch: [number, number] = [1, 1],
) {
  const context = canvas.getContext('2d');
  if (!context) return false;
  const dpr = window.devicePixelRatio || 1;
  const width = Math.round(canvas.clientWidth * dpr),
    height = Math.round(canvas.clientHeight * dpr);
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.clearRect(0, 0, width, height);
  const [mx, my] = presentationScale(magnification, stretch);
  const smooth = Math.abs(mx - Math.round(mx)) > 1e-6 || Math.abs(my - Math.round(my)) > 1e-6;
  context.imageSmoothingEnabled = smooth;
  if (smooth) context.imageSmoothingQuality = 'low';
  const x = Math.floor((width - frame.canvas.width * mx) / 2);
  const y = Math.floor((height - frame.canvas.height * my) / 2);
  let [left, top, right, bottom] = frame.bounds;
  if (right > left && bottom > top) {
    // Filtering blends with neighbouring transparent pixels, so include them in the copied area.
    if (smooth) {
      left = Math.max(0, left - 1);
      top = Math.max(0, top - 1);
      right = Math.min(frame.canvas.width, right + 1);
      bottom = Math.min(frame.canvas.height, bottom + 1);
    }
    // Copy only occupied pixels, preserving their placement in the native frame.
    context.drawImage(
      frame.canvas,
      left,
      top,
      right - left,
      bottom - top,
      x + left * mx,
      y + top * my,
      (right - left) * mx,
      (bottom - top) * my,
    );
  }
  const clipped =
    frame.clipped ||
    (right > left &&
      bottom > top &&
      (x + left * mx < 0 || y + top * my < 0 || x + right * mx > width || y + bottom * my > height));
  canvas.dataset.clipped = String(clipped);
  canvas.dataset.sourceClipped = String(frame.clipped);
  canvas.dataset.magnification = String(magnification);
  canvas.dataset.stretch = `${stretch[0]},${stretch[1]}`;
  canvas.dataset.frame = String(frame.id ?? 0);
  return clipped;
}

export function createPreviewRenderer(
  canvas: HTMLCanvasElement,
  context: CanvasRenderingContext2D,
  withDetail = false,
) {
  context.imageSmoothingEnabled = false;
  const rasterize = createRasterRenderer();
  const rasterizeDetail = withDetail ? createRasterRenderer() : null;
  let frameId = 0;
  return (
    g: Geometry,
    s: Settings,
    mode: PreviewMode,
    scale: number,
    magnification = 1,
    stretch: [number, number] = [1, 1],
    detail?: { unit: number; width: number; height: number },
  ) => {
    const dpr = window.devicePixelRatio || 1;
    const unit = (scale * dpr) / magnification;
    // Retain the complete native shape when a fitted view is smaller than it.
    // Cap scratch dimensions so extreme imported settings cannot allocate unbounded buffers.
    const sourceSize = (size: number, min: number, max: number) => {
      const viewport = Math.round(size * dpr);
      const needed = Math.ceil(2 * Math.max(Math.abs(min), Math.abs(max)) * unit + 8);
      const expanded = Math.min(4096, Math.max(viewport, needed));
      return expanded + ((((expanded - viewport) % 2) + 2) % 2);
    };
    const frame = rasterize(
      g,
      s,
      mode,
      unit,
      sourceSize(canvas.clientWidth, g.bounds[0], g.bounds[2]),
      sourceSize(canvas.clientHeight, g.bounds[1], g.bounds[3]),
    );
    frame.id = ++frameId;
    const clipped = paintRasterFrame(frame, canvas, magnification, stretch);
    // A separate buffer for the native center crop avoids resizing the
    // map's scratch canvas twice per frame during fitted animation.
    let detailFrame = frame;
    if (detail && rasterizeDetail) {
      const sameParity = (size: number, source: number) => size + Number(size % 2 !== source % 2);
      detailFrame = rasterizeDetail(
        g,
        s,
        mode,
        detail.unit,
        sameParity(detail.width, frame.canvas.width),
        sameParity(detail.height, frame.canvas.height),
      );
      detailFrame.id = frame.id;
    }
    return { clipped, sourceClipped: frame.clipped, scale, empty: !frame.bounds[2], frame: detailFrame };
  };
}
