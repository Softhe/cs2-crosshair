import { useLayoutEffect, type RefObject } from 'react';
import mapPlaceholders from './map-placeholders.json';

export type MapName = keyof typeof mapPlaceholders;
/** Width of the copies in public/maps/1440, which are about a third of the size of the full 2560 px files. */
const smallWidth = 1440;
/** Files that have arrived since the page was opened. */
const loaded = new Set<string>();

/** Device pixels the 16:9 map spans when it covers the element, including pinch zoom. 0 while it is not laid out. */
function neededWidth(element: HTMLElement) {
  const width = Math.max(element.clientWidth, (element.clientHeight * 16) / 9);
  return width * devicePixelRatio * (window.visualViewport?.scale ?? 1);
}

/**
 * Shows a map as the element's background, sharpest layer first: the full file if the small copy has too few pixels,
 * the small copy, and the built-in blurred copy. A layer stays under a sharper one, so nothing disappears while that
 * one downloads or if it fails. All layers share one size and position in the CSS, so nothing moves on arrival.
 */
export function useMapImage(ref: RefObject<HTMLElement | null>, name: MapName) {
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const full = `/maps/${name}.webp`,
      small = `/maps/1440/${name}.webp`;
    // A background reports no errors, so an image element follows each download. Both share one request.
    const requests = new Map<string, HTMLImageElement>();
    let needsFull = loaded.has(full);
    const update = () => {
      const width = neededWidth(element);
      if (!width) return;
      // Once needed, the full file stays: a smaller view must not become less sharp or download again.
      needsFull ||= width > smallWidth;
      const wanted = needsFull ? full : small;
      if (requests.has(wanted)) return;
      const image = new Image();
      image.onload = () => loaded.add(wanted);
      // The small copy can be missing for a moment during a deployment, or its download can break.
      if (wanted === small)
        image.onerror = () => {
          needsFull = true;
          requests.delete(small);
          update();
        };
      requests.set(wanted, image);
      const layers = [wanted];
      if (wanted === full && (requests.has(small) || loaded.has(small))) layers.push(small);
      layers.push(mapPlaceholders[name]);
      element.style.backgroundImage = layers.map((source) => `url(${source})`).join(', ');
      image.src = wanted;
    };
    element.style.backgroundImage = `url(${mapPlaceholders[name]})`;
    // Reports the first size before the next paint, so only the right file is requested. Measuring here instead would
    // force an extra page layout, which slow phones notice. A background tab gets no report until it is opened.
    const resize = new ResizeObserver(update);
    resize.observe(element);
    if (document.hidden) update();
    // Moving to a sharper monitor changes the density but not the size.
    let resolution: MediaQueryList;
    const observeResolution = () => {
      resolution = matchMedia(`(resolution: ${devicePixelRatio}dppx)`);
      resolution.addEventListener('change', densityChanged);
    };
    const densityChanged = () => {
      resolution.removeEventListener('change', densityChanged);
      observeResolution();
      update();
    };
    observeResolution();
    window.visualViewport?.addEventListener('resize', update);
    return () => {
      resize.disconnect();
      resolution.removeEventListener('change', densityChanged);
      window.visualViewport?.removeEventListener('resize', update);
      // The element may show another map by now, which a late failure must not replace.
      for (const image of requests.values()) image.onerror = null;
    };
  }, [ref, name]);
}
