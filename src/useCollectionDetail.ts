import { useEffect, useRef, useState } from 'react';

/** Below this width the detail panel sits under the list (style.css `.collection-layout`). */
const SINGLE_COLUMN = '(max-width: 820px)';

export function useCollectionDetail() {
  const detailHeading = useRef<HTMLHeadingElement>(null);
  const [reveal, setReveal] = useState(0);
  useEffect(() => {
    if (!reveal || !matchMedia(SINGLE_COLUMN).matches) return;
    const heading = detailHeading.current;
    if (!heading) return;
    heading.scrollIntoView({
      block: 'start',
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
    });
    heading.focus({ preventScroll: true });
  }, [reveal]);
  return { detailHeading, revealDetail: () => setReveal((n) => n + 1) };
}
