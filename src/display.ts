import { useEffect, useState } from 'react';

export function previewScale(
  zoom: number,
  targetHeight: number | undefined,
  referenceHeight: number,
  dpr: number,
) {
  const magnification = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  return (
    magnification *
    (targetHeight && Number.isFinite(targetHeight) && targetHeight > 0
      ? targetHeight / Math.max(1, referenceHeight) / Math.max(0.1, dpr || 1)
      : 1)
  );
}

// Screen dimensions are CSS pixels. This is an estimate, not EDID or game detection.
// Keep the initial physical estimate when browser zoom alone changes DPR.
// Some embedded browsers report a screen smaller than the window itself; a display is never
// smaller than the viewport it shows, so the viewport size is a lower bound. The outer window
// size is not: maximized Windows windows overhang every screen edge by their resize border,
// so a 1440-row display reports outerHeight 1456.
export function screenSize(
  screenWidth: number,
  screenHeight: number,
  windowWidth: number,
  windowHeight: number,
) {
  return {
    width: Math.max(screenWidth || 0, windowWidth || 0),
    height: Math.max(screenHeight || 0, windowHeight || 0),
  };
}
// Raise a kept estimate to the current viewport in physical pixels. Viewport size times DPR is
// unchanged by browser zoom, so this preserves the zoom protection while tracking window growth.
export function raiseToViewport(
  previous: { width: number; height: number; dpr: number },
  viewportWidth: number,
  viewportHeight: number,
  dpr: number,
) {
  return {
    width: Math.max(previous.width, Math.round(viewportWidth * dpr)),
    height: Math.max(previous.height, Math.round(viewportHeight * dpr)),
    dpr,
  };
}
export function useDisplayEstimate() {
  const sample = () => {
    const size = screenSize(screen.width, screen.height, innerWidth, innerHeight);
    return {
      width: Math.round(size.width * (devicePixelRatio || 1)),
      height: Math.round(size.height * (devicePixelRatio || 1)),
      dpr: devicePixelRatio || 1,
    };
  };
  const [display, setDisplay] = useState(sample);
  useEffect(() => {
    let width = screen.width,
      height = screen.height,
      resolution: MediaQueryList;
    const update = () => {
      const changedScreen = width !== screen.width || height !== screen.height;
      width = screen.width;
      height = screen.height;
      setDisplay((previous) =>
        changedScreen ? sample() : raiseToViewport(previous, innerWidth, innerHeight, devicePixelRatio || 1),
      );
      resolution?.removeEventListener('change', update);
      resolution = matchMedia(`(resolution: ${devicePixelRatio}dppx)`);
      resolution.addEventListener('change', update);
    };
    window.addEventListener('resize', update);
    update();
    return () => {
      window.removeEventListener('resize', update);
      resolution?.removeEventListener('change', update);
    };
  }, []);
  return display;
}
