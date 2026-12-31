import { useCallback, useEffect, useId, useRef, useState, type RefObject } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  Maximize,
  Minimize,
  RotateCcw,
  Undo2,
  Redo2,
  Play,
  Pause,
  AlertTriangle,
} from 'lucide-react';
import { Preview } from '../Preview';
import { styles, type Settings } from '../model';
import { motionEligible, type PreviewMode } from '../preview-geometry';
import { paintRasterFrame, type RasterFrame, type RenderStatus } from '../preview-renderer';
import type { GameView } from '../preferences';
import type { PreferenceSyncStatus } from '../preference-sync';
import { GameViewOptions } from './GameViewOptions';
import mapPlaceholders from '../map-placeholders.json';
type MapName = keyof typeof mapPlaceholders;
const maps: MapName[] = ['dust2', 'nuke', 'mirage', 'ancient', 'anubis', 'cache', 'inferno'];
const mapNames = ['Dust II', 'Nuke', 'Mirage', 'Ancient', 'Anubis', 'Cache', 'Inferno'];
/**
 * Background layers, sharpest first. The built-in blurred copy lies under the real image, so a map shows at once
 * and stays if the download fails. All layers share one size and position in the CSS, so nothing moves on arrival.
 */
function mapLayers(name: MapName) {
  return [`/maps/${name}.webp`, mapPlaceholders[name]].map((source) => `url(${source})`).join(', ');
}
export type MapPreviewProps = {
  s: Settings;
  map: number;
  setMap: (value: number) => void;
  zoom: number;
  setZoom: (value: number) => void;
  effectiveHeight: number;
  stretch?: [number, number];
  gameView: GameView;
  setGameView: (value: GameView) => void;
  gameViewSync: PreferenceSyncStatus;
  viewSaved: boolean;
  display: { width: number; height: number };
  dynamic: boolean;
  previewMode: PreviewMode;
  setPreviewMode: (value: PreviewMode) => void;
  fullscreen: boolean;
  modal: 'help' | null;
  previewStatus: RenderStatus;
  mapRef: RefObject<HTMLDivElement | null>;
  setPreviewStatus: (value: RenderStatus) => void;
  toggleFullscreen: () => void;
  goBack: () => void;
  reset: () => void;
  canUndo: boolean;
  controls: React.ReactNode;
  retry: () => void;
  accept: () => void;
  redo: () => void;
  canRedo: boolean;
};

export function MapPreview({
  s,
  map,
  setMap,
  zoom,
  setZoom,
  effectiveHeight,
  stretch,
  gameView,
  setGameView,
  gameViewSync,
  viewSaved,
  display,
  dynamic,
  previewMode,
  setPreviewMode,
  fullscreen,
  modal,
  previewStatus,
  mapRef,
  setPreviewStatus,
  toggleFullscreen,
  goBack,
  reset,
  canUndo,
  controls,
  retry,
  accept,
  redo,
  canRedo,
  previewExpanded,
  setPreviewExpanded,
  setDynamic,
}: MapPreviewProps & {
  previewExpanded: boolean;
  setPreviewExpanded: (value: boolean) => void;
  setDynamic: (value: boolean) => void;
}) {
  // A crosshair too large for the preview is drawn smaller; say so instead of leaving the zoom label wrong.
  const shown = previewStatus.magnification ?? zoom,
    fitted = shown < zoom - 1e-6;
  const optionsRef = useRef<HTMLDetailsElement>(null);
  const detailRef = useRef<HTMLCanvasElement>(null);
  const [detailClipped, setDetailClipped] = useState(false);
  const paintDetail = useCallback((frame: RasterFrame) => {
    if (detailRef.current) setDetailClipped(paintRasterFrame(frame, detailRef.current, 4));
  }, []);
  useEffect(() => {
    const dismiss = (event: PointerEvent) => {
      const options = optionsRef.current;
      if (modal === null && options && event.target instanceof Node && !options.contains(event.target)) {
        options.open = false;
      }
    };
    const dismissOnEscape = (event: KeyboardEvent) => {
      const options = optionsRef.current;
      if (event.key === 'Escape' && modal === null && options?.open) {
        options.open = false;
        options.querySelector('summary')?.focus();
        event.stopPropagation();
      }
    };
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('keydown', dismissOnEscape);
    return () => {
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('keydown', dismissOnEscape);
    };
  }, [modal]);
  // Fullscreen hides the toolbar, so the zoom choices are repeated over the map there.
  const zoomButtons = (
    <div className="zoom-buttons">
      {[1, 2, 4, 8].map((n) => (
        <button
          key={n}
          className={zoom === n ? 'active' : ''}
          onClick={() => setZoom(n)}
          aria-label={`${n}x preview zoom`}
          aria-pressed={zoom === n}
        >
          {n}×
        </button>
      ))}
    </div>
  );
  // A valid export can still draw nothing; say which setting hides it instead of showing a bare map.
  const colorAlpha =
    previewMode === 'crosshair' || s.cl_ironsight_usecrosshaircolor ? s.cl_crosshaircolor_a : 255;
  const outlineShown =
    previewMode === 'crosshair' && s.cl_crosshair_drawoutline !== 0 && s.cl_crosshairoutline_a > 0;
  const emptyNotice = previewStatus.empty && (
    <div className="fit-note empty-note" role="status">
      {colorAlpha === 0 && !outlineShown
        ? 'Opacity is 0, so this crosshair is invisible. Raise Opacity under Color to see it.'
        : previewMode === 'crosshair' && s.cl_crosshair_thickness === 0
          ? 'Thickness is 0, so this crosshair has nothing to draw. Raise Thickness to see it.'
          : 'These settings draw no visible pixels. Check Opacity, Length and Center Dot.'}
    </div>
  );
  // Motion only exists for dynamic styles and Follow Recoil; explain a button that would otherwise do nothing.
  const motionHintId = useId();
  const motionHint =
    previewMode === 'crosshair' && !motionEligible(s, previewMode)
      ? [0, 1, 7].includes(s.cl_crosshairstyle)
        ? 'Dynamic Spread Limit is 0, so this crosshair stays still. Raise it or turn on Follow Recoil to see motion.'
        : `${styles.find(([id]) => id === s.cl_crosshairstyle)?.[1] ?? 'This style'} stays still in game. Turn on Follow Recoil or choose a dynamic style to see motion.`
      : null;
  const sizeNotice = previewStatus.clipped ? (
    <div className="clipping-warning" role="status">
      <AlertTriangle size={16} />
      <span>This crosshair is too large to preview completely.</span>
    </div>
  ) : (
    fitted && (
      <div className="fit-note" role="status">
        Too large for {zoom}×, so it is shown at {Number(shown.toFixed(2))}× to fit.
      </div>
    )
  );
  // Both can apply at once: a large crosshair that is also invisible.
  const notices = (sizeNotice || emptyNotice) && (
    <div className="preview-notices">
      {sizeNotice}
      {emptyNotice}
    </div>
  );
  return (
    <section className="preview-section" aria-label="Crosshair preview">
      <div className="preview-toolbar">
        <button
          className="mobile-preview-toggle"
          aria-label={previewExpanded ? 'Compact preview' : 'Expand preview'}
          aria-expanded={previewExpanded}
          onClick={() => setPreviewExpanded(!previewExpanded)}
        >
          <span>
            {previewExpanded ? 'Compact' : 'Expand'}
            <span className="wide-label"> preview</span>
          </span>
        </button>
        <span>
          <span className="live-dot" />
          LIVE PREVIEW
        </span>
        <small className="preview-target">
          {gameView.enabled ? (
            <>
              {gameView.width}×{gameView.height}
              <span className="wide-label">{gameView.stretched ? ' stretched' : ' in game'}</span>
            </>
          ) : (
            <>
              {effectiveHeight}p<span className="wide-label"> as designed</span>
            </>
          )}
        </small>
        {zoomButtons}
        <button
          className="fullscreen-button"
          aria-label="Fullscreen game-size preview"
          title="Fullscreen"
          onClick={() => void toggleFullscreen()}
        >
          <Maximize size={15} />
        </button>
        <details
          ref={optionsRef}
          className="preview-options"
          onToggle={(event) => {
            // On short viewports the panel can open below the fold; bring it into view.
            if (event.currentTarget.open)
              event.currentTarget
                .querySelector('.preview-options-panel')
                ?.scrollIntoView({ block: 'nearest' });
          }}
        >
          <summary aria-label="Preview options">
            <span>
              <span className="wide-label">Preview </span>options
            </span>{' '}
            <ChevronDown size={14} aria-hidden="true" />
          </summary>
          <div className="preview-options-panel">
            <GameViewOptions
              viewSaved={viewSaved}
              retry={retry}
              accept={accept}
              view={gameView}
              setView={setGameView}
              monitor={display}
              syncStatus={gameViewSync}
            />
            <select
              aria-label="Preview mode"
              value={previewMode}
              onChange={(e) => setPreviewMode(e.target.value as PreviewMode)}
            >
              <option value="crosshair">Crosshair</option>
              <option value="scope">Scope dot</option>
            </select>
            {previewMode === 'crosshair' && (
              <button
                className="dynamic-button"
                aria-pressed={dynamic}
                aria-describedby={motionHint ? motionHintId : undefined}
                onClick={() => setDynamic(!dynamic)}
              >
                {dynamic ? <Pause size={14} /> : <Play size={14} />} {dynamic ? 'Stop' : 'Start'} dynamic
                preview
              </button>
            )}
            {motionHint && (
              <small id={motionHintId} className="motion-hint">
                {motionHint}
              </small>
            )}

            <div className="preview-caption">
              <span>Estimated preview. Verify the final crosshair in CS2.</span>
              <span>
                {zoom}x /{' '}
                {gameView.enabled
                  ? `${gameView.width} × ${gameView.height}${gameView.stretched ? ' stretched' : ''}`
                  : `${effectiveHeight}p as designed`}
              </span>
            </div>
          </div>
        </details>
      </div>
      <div ref={mapRef} className="map-preview" style={{ backgroundImage: mapLayers(maps[map]!) }}>
        <div className="map-label">
          <span>{mapNames[map]}</span>
          <small>{previewMode === 'scope' ? 'Scope dot preview' : 'Crosshair preview'}</small>
        </div>
        <Preview
          settings={s}
          zoom={zoom}
          targetHeight={effectiveHeight || undefined}
          stretch={stretch}
          dynamic={dynamic}
          mode={previewMode}
          fit
          paused={modal !== null}
          onStatus={setPreviewStatus}
          detailCanvas={detailRef}
          onFrame={paintDetail}
        />
        <button
          className="map-arrow previous"
          aria-label="Previous map"
          onClick={() => setMap((map + 6) % 7)}
        >
          <ChevronLeft size={28} />
        </button>
        <button className="map-arrow next" aria-label="Next map" onClick={() => setMap((map + 1) % 7)}>
          <ChevronRight size={28} />
        </button>
        {fullscreen && (
          <div className="fullscreen-controls">
            {zoomButtons}
            <button
              className="exit-fullscreen"
              aria-label="Exit fullscreen preview"
              onClick={() => void toggleFullscreen()}
            >
              <Minimize size={15} />
              Exit fullscreen
            </button>
          </div>
        )}
        {fullscreen && notices}
        <div className="detail-preview">
          <span>
            {detailClipped ? '4× detail · cropped' : '4× detail'}
            <small className="detail-explainer">
              {detailClipped
                ? 'The crosshair is larger than this box. The map preview shows all of it.'
                : 'Each crosshair pixel drawn four times larger.'}
            </small>
          </span>
          <div>
            <canvas ref={detailRef} className="crosshair-canvas" aria-hidden="true" />
          </div>
        </div>
        <div className="preview-actions">
          <div>
            <button aria-label="Undo changes" onClick={goBack} disabled={!canUndo}>
              <Undo2 size={14} />
              <span>Undo changes</span>
            </button>
            <button aria-label="Redo changes" title="Redo changes" disabled={!canRedo} onClick={redo}>
              <Redo2 size={14} />
            </button>
            <button aria-label="Reset crosshair" onClick={reset}>
              <RotateCcw size={14} />
              <span>Reset crosshair</span>
            </button>
          </div>
        </div>
      </div>
      {controls}
      {!fullscreen && notices}
    </section>
  );
}
