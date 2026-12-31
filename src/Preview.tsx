import { useEffect, useId, useRef, useState, type RefObject } from 'react';
import { styles, type Settings } from './model';
import {
  motionEligible,
  previewGeometry,
  renderingSettings,
  renderingKeys,
  type Geometry,
  type PreviewMode,
  type RenderingSettings,
} from './preview-geometry';
import { createPreviewRenderer, fitScale, type RenderStatus, type RasterFrame } from './preview-renderer';
import { previewScale } from './display';
import { ANIMATED_SPREAD_CAP } from './preview-motion';
const unstretched: [number, number] = [1, 1];
/** Deep value equality for plain data. It compares every field, so one added to Shape or Geometry later counts too. */
export const sameValue = (a: unknown, b: unknown): boolean => {
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return a === b;
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length &&
    keys.every((key) => key in b && sameValue(a[key as keyof typeof a], b[key as keyof typeof b]))
  );
};
// Thumbnails outside the screen wait here for the frames after their list first painted, so opening a
// long list only draws the rows in view. They are not left until scrolled to: that made scrolling jerky
// and showed blank rows on a fast fling.
const waiting = new Set<() => void>();
let waitingFrame = 0;
const drawWaiting = () => {
  waitingFrame = 0;
  for (const start of [...waiting].slice(0, 4)) {
    waiting.delete(start);
    start();
  }
  if (waiting.size) waitingFrame = requestAnimationFrame(drawWaiting);
};
type Props = {
  settings: Settings;
  zoom?: number;
  targetHeight?: number;
  /** Monitor pixels per game pixel on each axis, as the game's output stretch applies them. */
  stretch?: [number, number];
  dynamic?: boolean;
  mode?: PreviewMode;
  fit?: boolean;
  decorative?: boolean;
  paused?: boolean;
  onStatus?: (status: RenderStatus) => void;
  detailCanvas?: RefObject<HTMLCanvasElement | null>;
  onFrame?: (frame: RasterFrame) => void;
};
export function Preview({
  settings,
  zoom = 1,
  targetHeight,
  stretch = unstretched,
  dynamic = false,
  mode = 'crosshair',
  fit = false,
  decorative = false,
  paused = false,
  detailCanvas,
  onStatus,
  onFrame,
}: Props) {
  const ref = useRef<HTMLCanvasElement>(null),
    description = useId(),
    [unavailable, setUnavailable] = useState(false);
  const settingsKey = JSON.stringify([
    ...renderingKeys.map((key) => settings[key]),
    targetHeight ? settings.cl_crosshair_screen_height : null,
  ]);
  // Extracted visual settings, cached on settingsKey so the rAF loop reuses one
  // object instead of running Object.fromEntries per frame.
  const visualKey = useRef(''),
    visual = useRef<RenderingSettings | null>(null);
  if (visual.current === null || visualKey.current !== settingsKey) {
    visual.current = renderingSettings(settings);
    visualKey.current = settingsKey;
  }
  const latest = useRef({
    settings,
    visual: visual.current,
    zoom,
    targetHeight,
    stretch,
    dynamic,
    mode,
    fit,
    paused,
    onStatus,
    onFrame,
  });
  latest.current = {
    settings,
    visual: visual.current,
    zoom,
    targetHeight,
    stretch,
    dynamic,
    mode,
    fit,
    paused,
    onStatus,
    onFrame,
  };
  const invalidate = useRef<() => void>(() => {});
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const context = canvas.getContext('2d');
    if (!context) {
      setUnavailable(true);
      return;
    }
    let render: ReturnType<typeof createPreviewRenderer>;
    try {
      render = createPreviewRenderer(canvas, context, !!detailCanvas);
    } catch {
      setUnavailable(true);
      return;
    }
    let frame = 0,
      start: number | null = null,
      visible = true,
      placed = !decorative,
      active = false;
    // Render guard without per-frame JSON.stringify: compares primitives plus the
    // geometry identity. Settled frames take that object from the caches below;
    // animating frames keep the drawn one until its values change.
    let guard: {
        props: typeof latest.current;
        mode: PreviewMode;
        scale: number;
        sx: number;
        sy: number;
        cw: number;
        ch: number;
        dpr: number;
        geometry: Geometry;
        ink: number[];
      } | null = null,
      lastStatus: RenderStatus | null = null;
    // Geometry caches keyed on value inputs (visual by identity). The peak entry
    // feeds fit scaling and is untouched by per-tick animation; the still entry
    // serves every non-animating draw. Animating draws bypass the still cache
    // because phase/elapsed change every tick.
    const peakCache = {
      visual: null as RenderingSettings | null,
      mode: '' as PreviewMode | '',
      phase: 0,
      cap: Infinity,
      geometry: null as Geometry | null,
    };
    const stillCache = {
      visual: null as RenderingSettings | null,
      mode: '' as PreviewMode | '',
      phase: 0,
      cap: Infinity,
      geometry: null as Geometry | null,
    };
    const cachedGeometry = (
      cache: typeof peakCache,
      v: RenderingSettings,
      m: PreviewMode,
      p: number,
      cap = Infinity,
    ) => {
      if (
        cache.geometry === null ||
        cache.visual !== v ||
        cache.mode !== m ||
        cache.phase !== p ||
        cache.cap !== cap
      ) {
        cache.visual = v;
        cache.mode = m;
        cache.phase = p;
        cache.cap = cap;
        cache.geometry = previewGeometry(v, m, p, 0, cap);
      }
      return cache.geometry;
    };
    let resolution: MediaQueryList;
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(draw);
    };
    function draw(time: number) {
      frame = 0;
      if (!placed) {
        placed = true;
        const { top, bottom } = canvas!.getBoundingClientRect();
        if (top > innerHeight || bottom < 0) {
          visible = false;
          waiting.add(schedule);
          waitingFrame ||= requestAnimationFrame(drawWaiting);
        }
      }
      // A row scrolled into view does not wait for its turn.
      if (visible) waiting.delete(schedule);
      else if (waiting.has(schedule)) return;
      const p = latest.current;
      const animate =
        p.dynamic &&
        motionEligible(p.settings, p.mode) &&
        !p.paused &&
        visible &&
        !document.hidden &&
        !reduced.matches;
      if (animate !== active) {
        start = null;
        active = animate;
      }
      if (animate && start === null) start = time;
      // Without motion the crosshair rests; a reduced-motion visitor who starts the dynamic
      // preview gets the full configured spread as a still image instead.
      const elapsed = animate ? time - start! : 0,
        phaseNow = animate ? (1 - Math.cos(elapsed / 550)) / 2 : p.dynamic && reduced.matches ? 1 : 0;
      let geometry = animate
        ? previewGeometry(p.visual, p.mode, phaseNow, elapsed, ANIMATED_SPREAD_CAP)
        : cachedGeometry(stillCache, p.visual, p.mode, phaseNow);
      // The running animation travels a capped distance, so fit and clipping follow that peak.
      let peak = cachedGeometry(
        peakCache,
        p.visual,
        p.mode,
        p.dynamic ? 1 : 0,
        animate ? ANIMATED_SPREAD_CAP : Infinity,
      );
      if (p.dynamic && p.mode === 'crosshair' && p.settings.cl_crosshair_recoil) {
        // Recoil sweeps the crosshair up to 3 CSS px sideways and 7 up. Widen a
        // copy of the cached peak bounds (never the cached object itself) so
        // fit scaling and clipping cover the full sweep.
        const b = peak.bounds;
        peak = { ...peak, bounds: [b[0] - 3, b[1] - 7, b[2] + 3, b[3] + 7] };
      }
      // Optional estimated game-pixel size, converted to CSS pixels at the current DPR.
      // Only nonnegative-gap Static Cross is calibrated against game captures.
      const requested = previewScale(
        p.zoom,
        p.targetHeight,
        p.settings.cl_crosshair_screen_height,
        devicePixelRatio,
      );
      // The stretch enlarges each axis after rasterizing, so fit against the correspondingly smaller area.
      const [sx, sy] = p.stretch;
      const scale = p.fit
        ? fitScale(peak.bounds, canvas!.clientWidth / sx, canvas!.clientHeight / sy, requested)
        : requested;
      const cw = canvas!.clientWidth,
        ch = canvas!.clientHeight,
        dpr = devicePixelRatio;
      const ink = [
        p.settings.cl_crosshaircolor_r,
        p.settings.cl_crosshaircolor_g,
        p.settings.cl_crosshaircolor_b,
        p.settings.cl_crosshaircolor_a,
        p.settings.cl_crosshairoutline_r,
        p.settings.cl_crosshairoutline_g,
        p.settings.cl_crosshairoutline_b,
        p.settings.cl_crosshairoutline_a,
        p.settings.cl_ironsight_usecrosshaircolor,
      ];
      // Spread and recoil move in whole units, so most animation ticks repeat the picture on screen.
      if (animate && guard && sameValue(guard.geometry, geometry)) geometry = guard.geometry;
      let dirty = guard === null;
      if (!dirty && guard !== null)
        dirty =
          // A tick can run after React rendered new props but before the effect below invalidates.
          (animate && guard.props !== p) ||
          guard.mode !== p.mode ||
          guard.scale !== scale ||
          guard.sx !== sx ||
          guard.sy !== sy ||
          guard.cw !== cw ||
          guard.ch !== ch ||
          guard.dpr !== dpr ||
          guard.geometry !== geometry ||
          guard.ink.length !== ink.length ||
          guard.ink.some((v, i) => v !== ink[i]);
      if (dirty) {
        guard = { props: p, mode: p.mode, scale, sx, sy, cw, ch, dpr, geometry, ink };
        const baseScale = previewScale(
          1,
          p.targetHeight,
          p.settings.cl_crosshair_screen_height,
          devicePixelRatio,
        );
        // The native frame is only magnified by whole pixels; nearest-neighbour scaling by a
        // fractional fit factor drops or repeats rows unevenly. Fit snaps down to a whole
        // magnification, or rasterizes directly at the fitted scale when even 1× is too large.
        let magnification = scale / baseScale,
          drawScale = scale;
        if (p.fit && magnification >= 1)
          drawScale = baseScale * (magnification = Math.floor(magnification + 1e-6));
        // Below native size, the map has its own fitted raster. The inset still
        // needs native pixels, but only the part its 4× viewport can show.
        const inset = detailCanvas?.current;
        const detail =
          magnification < 1 && inset
            ? {
                unit: baseScale * dpr,
                width: Math.ceil((inset.clientWidth * dpr) / 4) + 2,
                height: Math.ceil((inset.clientHeight * dpr) / 4) + 2,
              }
            : undefined;
        const status = {
          ...render(geometry, p.settings, p.mode, drawScale, Math.max(1, magnification), p.stretch, detail),
          magnification,
        };
        p.onFrame?.(status.frame);
        // A hidden or collapsed canvas draws nothing, which says nothing about the settings.
        const empty = status.empty && cw > 0 && ch > 0;
        if (
          !lastStatus ||
          lastStatus.clipped !== status.clipped ||
          lastStatus.scale !== status.scale ||
          lastStatus.sourceClipped !== status.sourceClipped ||
          lastStatus.magnification !== status.magnification ||
          !!lastStatus.empty !== empty
        ) {
          lastStatus = { ...status, empty };
          p.onStatus?.({
            clipped: status.clipped,
            sourceClipped: status.sourceClipped,
            scale: status.scale,
            magnification: status.magnification,
            empty,
          });
        }
        canvas!.dataset.clipped = String(status.clipped);
        canvas!.dataset.scale = String(drawScale);
      }
      if (animate) schedule();
    }
    const invalidateDraw = () => {
      guard = null;
      schedule();
    };
    invalidate.current = invalidateDraw;
    const observeResolution = () => {
      resolution?.removeEventListener('change', observeResolution);
      resolution = matchMedia(`(resolution: ${devicePixelRatio}dppx)`);
      resolution.addEventListener('change', observeResolution);
      invalidateDraw();
    };
    const resize = new ResizeObserver(invalidateDraw);
    resize.observe(canvas);
    if (detailCanvas?.current) resize.observe(detailCanvas.current);
    const intersection = new IntersectionObserver((entries) => {
      // Several changes can arrive together; the last one is current.
      visible = entries[entries.length - 1]!.isIntersecting;
      schedule();
    });
    intersection.observe(canvas);
    document.addEventListener('visibilitychange', schedule);
    reduced.addEventListener('change', schedule);
    observeResolution();
    return () => {
      cancelAnimationFrame(frame);
      waiting.delete(schedule);
      resize.disconnect();
      intersection.disconnect();
      resolution.removeEventListener('change', observeResolution);
      reduced.removeEventListener('change', schedule);
      document.removeEventListener('visibilitychange', schedule);
      invalidate.current = () => {};
    };
  }, [detailCanvas, decorative]);
  useEffect(() => {
    invalidate.current();
  }, [settingsKey, zoom, targetHeight, stretch[0], stretch[1], dynamic, mode, fit, paused]);
  return (
    <>
      <canvas
        ref={ref}
        role={decorative ? undefined : 'img'}
        aria-hidden={decorative || undefined}
        aria-label={
          decorative ? undefined : mode === 'scope' ? 'Scope dot preview' : 'Live crosshair preview'
        }
        aria-describedby={decorative ? undefined : description}
        className="crosshair-canvas"
      />
      {!decorative && (
        <span id={description} className="sr-only">
          {mode === 'scope' ? 'Scope dot' : styles.find(([id]) => id === settings.cl_crosshairstyle)?.[1]}.{' '}
          {zoom}x {targetHeight ? `estimated ${targetHeight}p size` : 'magnification'}.{' '}
          {fit ? 'Shown smaller when it does not fit. ' : ''}Game geometry is approximate.{' '}
          {dynamic ? 'Synthetic motion. With reduced motion, the widest spread is shown still.' : ''}
        </span>
      )}
      {unavailable && (
        <span className="preview-unavailable" role="status">
          Canvas rendering is unavailable. Settings can still be exported.
        </span>
      )}
    </>
  );
}
