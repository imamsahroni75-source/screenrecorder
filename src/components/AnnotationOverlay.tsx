import React, { useEffect, useRef, useState, useCallback } from 'react';
import {
  Pen,
  Highlighter,
  ArrowUpRight,
  Square as SquareIcon,
  Circle,
  Type as TypeIcon,
  Crosshair,
  Eraser,
  Undo2,
  Redo2,
  Trash2,
  Eye,
  EyeOff
} from 'lucide-react';

export type AnnotationTool =
  | 'pen'
  | 'highlighter'
  | 'arrow'
  | 'rect'
  | 'ellipse'
  | 'text'
  | 'laser'
  | 'eraser';

interface Point {
  x: number;
  y: number;
  t?: number;
}

type StrokeItem =
  | {
      kind: 'freehand';
      tool: 'pen' | 'highlighter' | 'eraser';
      points: Point[];
      color: string;
      width: number;
    }
  | {
      kind: 'shape';
      tool: 'arrow' | 'rect' | 'ellipse';
      start: Point;
      end: Point;
      color: string;
      width: number;
    }
  | {
      kind: 'text';
      text: string;
      pos: Point;
      color: string;
      fontSize: number;
    };

interface LaserTrail {
  points: Array<{ x: number; y: number; t: number }>;
  color: string;
  width: number;
}

interface LiveAnnotationStageProps {
  width: number;
  height: number;
  canvasRef: React.RefObject<HTMLCanvasElement | null>;
  visible: boolean;
  onToggleVisible: () => void;
  interactive?: boolean;
  children: React.ReactNode;
}

const COLORS = [
  { name: 'Red', value: '#ef4444' },
  { name: 'Amber', value: '#f59e0b' },
  { name: 'Emerald', value: '#10b981' },
  { name: 'Blue', value: '#3b82f6' },
  { name: 'Violet', value: '#8b5cf6' },
  { name: 'White', value: '#ffffff' }
];

const WIDTHS = [
  { label: 'S', value: 4 },
  { label: 'M', value: 8 },
  { label: 'L', value: 14 }
];

const LASER_DURATION_MS = 1100;

function drawStrokeOnCtx(ctx: CanvasRenderingContext2D, item: StrokeItem) {
  ctx.save();
  if (item.kind === 'freehand') {
    if (item.points.length === 0) {
      ctx.restore();
      return;
    }
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    if (item.tool === 'eraser') {
      ctx.globalCompositeOperation = 'destination-out';
      ctx.strokeStyle = 'rgba(0,0,0,1)';
      ctx.lineWidth = item.width * 2.5;
    } else if (item.tool === 'highlighter') {
      ctx.globalAlpha = 0.35;
      ctx.strokeStyle = item.color;
      ctx.lineWidth = item.width * 3;
    } else {
      ctx.globalAlpha = 1;
      ctx.strokeStyle = item.color;
      ctx.lineWidth = item.width;
    }

    ctx.beginPath();
    ctx.moveTo(item.points[0].x, item.points[0].y);
    if (item.points.length === 1) {
      ctx.lineTo(item.points[0].x + 0.01, item.points[0].y + 0.01);
    } else {
      for (let i = 1; i < item.points.length - 1; i++) {
        const midX = (item.points[i].x + item.points[i + 1].x) / 2;
        const midY = (item.points[i].y + item.points[i + 1].y) / 2;
        ctx.quadraticCurveTo(item.points[i].x, item.points[i].y, midX, midY);
      }
      const last = item.points[item.points.length - 1];
      ctx.lineTo(last.x, last.y);
    }
    ctx.stroke();
  } else if (item.kind === 'shape') {
    ctx.strokeStyle = item.color;
    ctx.fillStyle = item.color;
    ctx.lineWidth = item.width;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    const { start, end } = item;
    if (item.tool === 'rect') {
      const x = Math.min(start.x, end.x);
      const y = Math.min(start.y, end.y);
      const w = Math.abs(end.x - start.x);
      const h = Math.abs(end.y - start.y);
      ctx.strokeRect(x, y, w, h);
    } else if (item.tool === 'ellipse') {
      const cx = (start.x + end.x) / 2;
      const cy = (start.y + end.y) / 2;
      const rx = Math.abs(end.x - start.x) / 2;
      const ry = Math.abs(end.y - start.y) / 2;
      ctx.beginPath();
      ctx.ellipse(cx, cy, Math.max(rx, 1), Math.max(ry, 1), 0, 0, Math.PI * 2);
      ctx.stroke();
    } else if (item.tool === 'arrow') {
      const dx = end.x - start.x;
      const dy = end.y - start.y;
      const angle = Math.atan2(dy, dx);
      const headLen = Math.max(18, item.width * 3.5);

      ctx.beginPath();
      ctx.moveTo(start.x, start.y);
      ctx.lineTo(end.x, end.y);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(end.x, end.y);
      ctx.lineTo(
        end.x - headLen * Math.cos(angle - Math.PI / 6),
        end.y - headLen * Math.sin(angle - Math.PI / 6)
      );
      ctx.lineTo(
        end.x - headLen * Math.cos(angle + Math.PI / 6),
        end.y - headLen * Math.sin(angle + Math.PI / 6)
      );
      ctx.closePath();
      ctx.fill();
    }
  } else if (item.kind === 'text') {
    ctx.font = `700 ${item.fontSize}px system-ui, -apple-system, sans-serif`;
    ctx.textBaseline = 'top';
    ctx.lineWidth = Math.max(4, item.fontSize * 0.14);
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.85)';
    ctx.lineJoin = 'round';
    ctx.strokeText(item.text, item.pos.x, item.pos.y);
    ctx.fillStyle = item.color;
    ctx.fillText(item.text, item.pos.x, item.pos.y);
  }
  ctx.restore();
}

export const LiveAnnotationStage: React.FC<LiveAnnotationStageProps> = ({
  width,
  height,
  canvasRef,
  visible,
  onToggleVisible,
  interactive = true,
  children
}) => {
  const [tool, setTool] = useState<AnnotationTool>('pen');
  const [color, setColor] = useState<string>('#ef4444');
  const [strokeWidth, setStrokeWidth] = useState<number>(8);
  const [strokeCount, setStrokeCount] = useState(0);
  const [redoCount, setRedoCount] = useState(0);

  const [textInput, setTextInput] = useState<{
    canvasPos: Point;
    cssLeftPct: number;
    cssTopPct: number;
    value: string;
  } | null>(null);

  const strokesRef = useRef<StrokeItem[]>([]);
  const redoStackRef = useRef<StrokeItem[]>([]);
  const activeStrokeRef = useRef<StrokeItem | null>(null);
  const laserTrailsRef = useRef<LaserTrail[]>([]);
  const currentLaserTrailRef = useRef<LaserTrail | null>(null);
  const staticCacheCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const isDrawingRef = useRef(false);
  const animLoopRef = useRef<number | null>(null);
  const textInputRef = useRef<HTMLInputElement | null>(null);

  const rebuildStaticCache = useCallback(() => {
    if (!staticCacheCanvasRef.current) {
      staticCacheCanvasRef.current = document.createElement('canvas');
    }
    const cache = staticCacheCanvasRef.current;
    if (cache.width !== width || cache.height !== height) {
      cache.width = width;
      cache.height = height;
    }
    const ctx = cache.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, width, height);
    for (const s of strokesRef.current) {
      drawStrokeOnCtx(ctx, s);
    }
  }, [width, height]);

  const renderAnnotationCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.clearRect(0, 0, width, height);

    if (staticCacheCanvasRef.current) {
      ctx.drawImage(staticCacheCanvasRef.current, 0, 0, width, height);
    }

    if (activeStrokeRef.current) {
      drawStrokeOnCtx(ctx, activeStrokeRef.current);
    }

    const now = Date.now();
    laserTrailsRef.current = laserTrailsRef.current.filter((trail) => {
      trail.points = trail.points.filter((p) => now - p.t < LASER_DURATION_MS);
      return trail.points.length > 0;
    });

    for (const trail of laserTrailsRef.current) {
      if (trail.points.length < 2) {
        const pt = trail.points[0];
        const alpha = Math.max(0, 1 - (now - pt.t) / LASER_DURATION_MS);
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.fillStyle = trail.color;
        ctx.shadowColor = trail.color;
        ctx.shadowBlur = 16;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, trail.width * 0.9, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
        continue;
      }

      for (let i = 1; i < trail.points.length; i++) {
        const p0 = trail.points[i - 1];
        const p1 = trail.points[i];
        const alpha = Math.max(0, 1 - (now - p1.t) / LASER_DURATION_MS);
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.strokeStyle = trail.color;
        ctx.lineWidth = trail.width * (0.5 + 0.7 * alpha);
        ctx.lineCap = 'round';
        ctx.shadowColor = trail.color;
        ctx.shadowBlur = 14;
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p1.x, p1.y);
        ctx.stroke();
        ctx.restore();
      }
    }
  }, [canvasRef, width, height]);

  useEffect(() => {
    let running = true;
    const tick = () => {
      if (!running) return;
      if (laserTrailsRef.current.length > 0) {
        renderAnnotationCanvas();
      }
      animLoopRef.current = requestAnimationFrame(tick);
    };
    animLoopRef.current = requestAnimationFrame(tick);
    return () => {
      running = false;
      if (animLoopRef.current) cancelAnimationFrame(animLoopRef.current);
    };
  }, [renderAnnotationCanvas]);

  useEffect(() => {
    rebuildStaticCache();
    renderAnnotationCanvas();
  }, [rebuildStaticCache, renderAnnotationCanvas]);

  useEffect(() => {
    if (textInput && textInputRef.current) {
      textInputRef.current.focus();
    }
  }, [textInput]);

  const handleUndo = useCallback(() => {
    if (strokesRef.current.length === 0) return;
    const popped = strokesRef.current.pop()!;
    redoStackRef.current.push(popped);
    setStrokeCount(strokesRef.current.length);
    setRedoCount(redoStackRef.current.length);
    rebuildStaticCache();
    renderAnnotationCanvas();
  }, [rebuildStaticCache, renderAnnotationCanvas]);

  const handleRedo = useCallback(() => {
    if (redoStackRef.current.length === 0) return;
    const restored = redoStackRef.current.pop()!;
    strokesRef.current.push(restored);
    setStrokeCount(strokesRef.current.length);
    setRedoCount(redoStackRef.current.length);
    rebuildStaticCache();
    renderAnnotationCanvas();
  }, [rebuildStaticCache, renderAnnotationCanvas]);

  const handleClear = useCallback(() => {
    strokesRef.current = [];
    redoStackRef.current = [];
    activeStrokeRef.current = null;
    laserTrailsRef.current = [];
    setStrokeCount(0);
    setRedoCount(0);
    rebuildStaticCache();
    renderAnnotationCanvas();
  }, [rebuildStaticCache, renderAnnotationCanvas]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (textInput) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) {
          handleRedo();
        } else {
          handleUndo();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [textInput, handleUndo, handleRedo]);

  const getCanvasCoords = (e: React.PointerEvent<HTMLCanvasElement>): Point => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    const scaleX = width / rect.width;
    const scaleY = height / rect.height;
    return {
      x: Math.max(0, Math.min(width, (e.clientX - rect.left) * scaleX)),
      y: Math.max(0, Math.min(height, (e.clientY - rect.top) * scaleY))
    };
  };

  const commitTextInput = () => {
    if (!textInput) return;
    const trimmed = textInput.value.trim();
    if (trimmed) {
      const fontSize = Math.round(strokeWidth * 3.5 + 18);
      strokesRef.current.push({
        kind: 'text',
        text: trimmed,
        pos: textInput.canvasPos,
        color,
        fontSize
      });
      redoStackRef.current = [];
      setStrokeCount(strokesRef.current.length);
      setRedoCount(0);
      rebuildStaticCache();
      renderAnnotationCanvas();
    }
    setTextInput(null);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!interactive || !visible) return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;

    if (textInput) {
      commitTextInput();
      return;
    }

    const pt = getCanvasCoords(e);

    if (tool === 'text') {
      const rect = canvasRef.current!.getBoundingClientRect();
      const leftPct = Math.min(78, Math.max(2, ((e.clientX - rect.left) / rect.width) * 100));
      const topPct = Math.min(84, Math.max(4, ((e.clientY - rect.top) / rect.height) * 100));
      setTextInput({
        canvasPos: pt,
        cssLeftPct: leftPct,
        cssTopPct: topPct,
        value: ''
      });
      return;
    }

    e.currentTarget.setPointerCapture(e.pointerId);
    isDrawingRef.current = true;

    if (tool === 'laser') {
      const trail: LaserTrail = {
        points: [{ x: pt.x, y: pt.y, t: Date.now() }],
        color,
        width: strokeWidth
      };
      currentLaserTrailRef.current = trail;
      laserTrailsRef.current.push(trail);
      renderAnnotationCanvas();
      return;
    }

    if (tool === 'pen' || tool === 'highlighter' || tool === 'eraser') {
      activeStrokeRef.current = {
        kind: 'freehand',
        tool,
        points: [pt],
        color,
        width: strokeWidth
      };
    } else {
      activeStrokeRef.current = {
        kind: 'shape',
        tool,
        start: pt,
        end: pt,
        color,
        width: strokeWidth
      };
    }
    renderAnnotationCanvas();
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current) return;
    const pt = getCanvasCoords(e);

    if (tool === 'laser' && currentLaserTrailRef.current) {
      currentLaserTrailRef.current.points.push({ x: pt.x, y: pt.y, t: Date.now() });
      renderAnnotationCanvas();
      return;
    }

    if (!activeStrokeRef.current) return;
    if (activeStrokeRef.current.kind === 'freehand') {
      activeStrokeRef.current.points.push(pt);
    } else if (activeStrokeRef.current.kind === 'shape') {
      activeStrokeRef.current.end = pt;
    }
    renderAnnotationCanvas();
  };

  const finishDrawing = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current) return;
    isDrawingRef.current = false;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore if not captured
    }

    if (tool === 'laser') {
      currentLaserTrailRef.current = null;
      return;
    }

    if (activeStrokeRef.current) {
      strokesRef.current.push(activeStrokeRef.current);
      activeStrokeRef.current = null;
      redoStackRef.current = [];
      setStrokeCount(strokesRef.current.length);
      setRedoCount(0);
      rebuildStaticCache();
      renderAnnotationCanvas();
    }
  };

  const tools: Array<{ id: AnnotationTool; label: string; icon: React.ReactNode }> = [
    { id: 'pen', label: 'Pen', icon: <Pen className="w-3.5 h-3.5" /> },
    { id: 'highlighter', label: 'Highlight', icon: <Highlighter className="w-3.5 h-3.5" /> },
    { id: 'arrow', label: 'Arrow', icon: <ArrowUpRight className="w-3.5 h-3.5" /> },
    { id: 'rect', label: 'Box', icon: <SquareIcon className="w-3.5 h-3.5" /> },
    { id: 'ellipse', label: 'Circle', icon: <Circle className="w-3.5 h-3.5" /> },
    { id: 'text', label: 'Text', icon: <TypeIcon className="w-3.5 h-3.5" /> },
    { id: 'laser', label: 'Laser', icon: <Crosshair className="w-3.5 h-3.5" /> },
    { id: 'eraser', label: 'Eraser', icon: <Eraser className="w-3.5 h-3.5" /> }
  ];

  return (
    <div className="space-y-3">
      {/* Annotation Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700/80 rounded-xl p-2">
        <div className="flex flex-wrap items-center gap-1">
          {tools.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setTool(t.id);
                if (!visible) onToggleVisible();
              }}
              title={t.label}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 ${
                tool === t.id && visible
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-700/70'
              }`}
            >
              {t.icon}
              <span className="hidden sm:inline">{t.label}</span>
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1.5" role="group" aria-label="Stroke colors">
            {COLORS.map((c) => (
              <button
                key={c.value}
                type="button"
                onClick={() => setColor(c.value)}
                title={c.name}
                aria-label={c.name}
                className={`w-5 h-5 rounded-full border transition-transform ${
                  color === c.value
                    ? 'scale-110 ring-2 ring-indigo-500 ring-offset-2 ring-offset-slate-100 dark:ring-offset-slate-800 border-slate-400'
                    : 'border-slate-300 dark:border-slate-600 hover:scale-105'
                }`}
                style={{ backgroundColor: c.value }}
              />
            ))}
          </div>

          <div className="h-4 w-px bg-slate-300 dark:bg-slate-700" aria-hidden="true" />

          <div className="flex items-center gap-1" role="group" aria-label="Stroke width">
            {WIDTHS.map((w) => (
              <button
                key={w.label}
                type="button"
                onClick={() => setStrokeWidth(w.value)}
                className={`w-7 h-7 rounded-lg text-xs font-semibold transition-colors ${
                  strokeWidth === w.value
                    ? 'bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-sm border border-slate-200 dark:border-slate-700'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {w.label}
              </button>
            ))}
          </div>

          <div className="h-4 w-px bg-slate-300 dark:bg-slate-700" aria-hidden="true" />

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={handleUndo}
              disabled={strokeCount === 0}
              title="Undo (Ctrl+Z)"
              className="p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-700 disabled:opacity-35 transition-colors"
            >
              <Undo2 className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={handleRedo}
              disabled={redoCount === 0}
              title="Redo (Ctrl+Shift+Z)"
              className="p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-700 disabled:opacity-35 transition-colors"
            >
              <Redo2 className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={handleClear}
              disabled={strokeCount === 0}
              title="Clear all annotations"
              className="p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:text-red-500 hover:bg-white dark:hover:bg-slate-700 disabled:opacity-35 transition-colors"
            >
              <Trash2 className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={onToggleVisible}
              title={visible ? 'Hide annotation overlay' : 'Show annotation overlay'}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors flex items-center gap-1 whitespace-nowrap shrink-0 ${
                visible
                  ? 'text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-slate-700'
                  : 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
              }`}
            >
              {visible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
              <span>{visible ? 'Overlay On' : 'Overlay Off'}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Live Video + HTML5 Canvas Drawing Overlay Stage */}
      <div className="relative aspect-video bg-slate-950 rounded-xl overflow-hidden shadow-inner select-none">
        {children}

        <canvas
          ref={canvasRef}
          width={width}
          height={height}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={finishDrawing}
          onPointerCancel={finishDrawing}
          className={`absolute inset-0 w-full h-full touch-none transition-opacity duration-150 ${
            visible ? 'opacity-100' : 'opacity-0 pointer-events-none'
          } ${
            interactive && visible
              ? tool === 'text'
                ? 'cursor-text'
                : tool === 'eraser'
                ? 'cursor-cell'
                : 'cursor-crosshair'
              : 'pointer-events-none'
          }`}
        />

        {textInput && visible && (
          <input
            ref={textInputRef}
            type="text"
            value={textInput.value}
            onChange={(e) => setTextInput({ ...textInput, value: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                commitTextInput();
              } else if (e.key === 'Escape') {
                e.preventDefault();
                setTextInput(null);
              }
            }}
            onBlur={commitTextInput}
            placeholder="Type label..."
            className="absolute z-20 px-2.5 py-1 text-sm font-bold bg-slate-900/90 text-white border border-indigo-400 rounded-lg shadow-lg focus:outline-none min-w-[140px]"
            style={{
              left: `${textInput.cssLeftPct}%`,
              top: `${textInput.cssTopPct}%`,
              color
            }}
          />
        )}
      </div>
    </div>
  );
};
