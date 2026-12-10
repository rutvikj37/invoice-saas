import React, { useLayoutEffect, useRef, useState } from 'react';

/**
 * Shows a document at its real paper width (A4 ≈ 794px) and shrinks it to fit
 * narrow screens, like a PDF viewer, instead of squeezing the columns.
 * Printing is unaffected (scale is removed in print).
 */
export function FitToWidth({ width = 794, children }) {
  const outer = useRef(null);
  const inner = useRef(null);
  const [scale, setScale] = useState(1);
  const [height, setHeight] = useState(null);

  useLayoutEffect(() => {
    const measure = () => {
      if (!outer.current || !inner.current) return;
      const s = Math.min(1, outer.current.clientWidth / width);
      setScale(s);
      setHeight(inner.current.scrollHeight * s);
    };
    measure();
    const ro = new ResizeObserver(measure);
    if (outer.current) ro.observe(outer.current);
    if (inner.current) ro.observe(inner.current);
    return () => ro.disconnect();
  }, [width]);

  const scaled = scale < 1;
  return (
    <div ref={outer} className="fit-to-width" style={scaled ? { height: height ?? undefined, overflow: 'hidden' } : undefined}>
      <div ref={inner} className="fit-to-width-inner" style={scaled ? { width, transform: `scale(${scale})`, transformOrigin: 'top left' } : undefined}>
        {children}
      </div>
    </div>
  );
}
