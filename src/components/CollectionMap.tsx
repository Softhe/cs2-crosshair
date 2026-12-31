import { useRef } from 'react';
import { useMapImage } from '../map-image';
import type { Settings } from '../model';
import { Preview } from '../Preview';

/** The selected crosshair over a map, in the Library and Pros detail panels. */
export function CollectionMap({ settings }: { settings: Settings }) {
  const ref = useRef<HTMLDivElement>(null);
  useMapImage(ref, 'dust2');
  return (
    <div ref={ref} className="collection-map">
      <Preview settings={settings} zoom={2} fit paused />
    </div>
  );
}
