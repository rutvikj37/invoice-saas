import React, { useEffect, useRef, useState } from 'react';
import { Eraser } from 'lucide-react';

/**
 * Draw-to-sign canvas. Calls onChange(dataUrl | null) after each stroke.
 * Works with mouse, pen and touch via pointer events.
 */
export function SignaturePad({ onChange, height = 150, penColor = '#0f172a' }) {
  const canvasRef = useRef(null);
  const drawing = useRef(false);
  const last = useRef(null);
  const [empty, setEmpty] = useState(true);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;

    const setup = () => {
      const ratio = window.devicePixelRatio || 1;
      const rect = canvas.getBoundingClientRect();
      const targetW = Math.max(1, Math.round(rect.width * ratio));
      const targetH = Math.max(1, Math.round(height * ratio));
      if (canvas.width !== targetW || canvas.height !== targetH) {
        let snapshot = null;
        if (canvas.width > 0 && canvas.height > 0 && !empty) {
          snapshot = document.createElement('canvas');
          snapshot.width = canvas.width;
          snapshot.height = canvas.height;
          snapshot.getContext('2d')?.drawImage(canvas, 0, 0);
        }
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
        ctx.lineWidth = 2.2;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.strokeStyle = penColor;
        ctx.fillStyle = penColor;
        if (snapshot) {
          ctx.drawImage(snapshot, 0, 0, rect.width, height);
        }
      } else {
        const ctx = canvas.getContext('2d');
        ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
        ctx.lineWidth = 2.2;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.strokeStyle = penColor;
        ctx.fillStyle = penColor;
      }
    };

    setup();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(setup);
      ro.observe(canvas);
      return () => ro.disconnect();
    }
    return undefined;
  }, [height, penColor, empty]);

  const point = (e) => {
    const rect = canvasRef.current.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };

  const start = (e) => {
    if (e.button !== undefined && e.button !== 0 && e.pointerType === 'mouse') return;
    e.preventDefault();
    const canvas = canvasRef.current;
    try {
      canvas.setPointerCapture?.(e.pointerId);
    } catch {
      // Ignore capture errors on unsupported devices
    }
    const p = point(e);
    const ctx = canvas.getContext('2d');
    ctx.strokeStyle = penColor;
    ctx.fillStyle = penColor;
    ctx.beginPath();
    ctx.arc(p.x, p.y, 1.1, 0, Math.PI * 2);
    ctx.fill();
    drawing.current = true;
    last.current = p;
    if (empty) setEmpty(false);
  };

  const move = (e) => {
    if (!drawing.current) return;
    e.preventDefault();
    const ctx = canvasRef.current.getContext('2d');
    const p = point(e);
    ctx.beginPath();
    ctx.moveTo(last.current.x, last.current.y);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
    last.current = p;
    if (empty) setEmpty(false);
  };

  const end = (e) => {
    if (!drawing.current) return;
    drawing.current = false;
    try {
      if (e?.pointerId !== undefined && canvasRef.current?.hasPointerCapture?.(e.pointerId)) {
        canvasRef.current.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore release errors
    }
    onChange?.(canvasRef.current.toDataURL('image/png'));
  };

  const clear = () => {
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.restore();
    setEmpty(true);
    onChange?.(null);
  };

  return (
    <div className="flex flex-col gap-1.5">
      <div className="relative rounded-md border border-dashed border-slate-300 bg-white overflow-hidden">
        <canvas
          ref={canvasRef}
          className="block w-full cursor-crosshair select-none"
          style={{ width: '100%', height, touchAction: 'none' }}
          onPointerDown={start}
          onPointerMove={move}
          onPointerUp={end}
          onPointerCancel={end}
          aria-label="Signature drawing area"
        />
        {empty && (
          <span className="pointer-events-none absolute inset-0 flex items-center justify-center text-[13px] text-slate-400 select-none">
            Sign here with mouse, pen or finger
          </span>
        )}
      </div>
      <button type="button" onClick={clear} className="self-end inline-flex items-center gap-1 text-[12px] text-slate-500 hover:text-red-700">
        <Eraser className="w-3.5 h-3.5" /> Clear
      </button>
    </div>
  );
}
