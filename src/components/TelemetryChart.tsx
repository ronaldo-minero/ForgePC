import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
} from "react";

export interface ChartPoint {
  timestampMs: number;
  value: number | null;
  secondary?: number | null;
  extra?: string;
}

export interface TelemetryChartSeriesMeta {
  label: string;
  color: string;
  unit?: string;
  format?: (val: number) => string;
}

interface TelemetryAreaChartProps {
  title: string;
  points: ChartPoint[];
  primary: TelemetryChartSeriesMeta;
  secondary?: TelemetryChartSeriesMeta;
  /** Fixed Y bounds (e.g. [0, 100] for percentages). Omit max for smart auto-ceiling. */
  minY?: number;
  maxY?: number;
  /** Minimum ceiling when auto-scaling so tiny noise doesn't look huge. */
  minAutoMax?: number;
  /** Optional threshold line (e.g. 85% or 80°C) drawn subtly with label. */
  warningThreshold?: { value: number; label: string };
  /** Total visible time window in seconds (used to position points smoothly from right edge). */
  windowSecs: number;
  paused?: boolean;
  height?: number;
  emptyMessage?: string;
}

/** Fritsch-Carlson monotone cubic spline: smooth curves with zero overshoot past bounds. */
function buildMonotonePath(coords: { x: number; y: number }[]): string {
  if (coords.length === 0) return "";
  if (coords.length === 1) return `M ${coords[0].x.toFixed(2)} ${coords[0].y.toFixed(2)}`;
  if (coords.length === 2) {
    return `M ${coords[0].x.toFixed(2)} ${coords[0].y.toFixed(2)} L ${coords[1].x.toFixed(2)} ${coords[1].y.toFixed(2)}`;
  }

  const n = coords.length;
  const dx: number[] = new Array(n - 1);
  const dy: number[] = new Array(n - 1);
  const slope: number[] = new Array(n - 1);
  for (let i = 0; i < n - 1; i++) {
    dx[i] = coords[i + 1].x - coords[i].x;
    dy[i] = coords[i + 1].y - coords[i].y;
    slope[i] = dx[i] > 0.0001 ? dy[i] / dx[i] : 0;
  }

  const tangent: number[] = new Array(n);
  tangent[0] = slope[0];
  tangent[n - 1] = slope[n - 2];
  for (let i = 1; i < n - 1; i++) {
    if (slope[i - 1] * slope[i] <= 0) {
      tangent[i] = 0;
    } else {
      tangent[i] = (slope[i - 1] + slope[i]) / 2;
    }
  }

  // Enforce monotonicity
  for (let i = 0; i < n - 1; i++) {
    if (Math.abs(slope[i]) < 1e-6) {
      tangent[i] = 0;
      tangent[i + 1] = 0;
    } else {
      const a = tangent[i] / slope[i];
      const b = tangent[i + 1] / slope[i];
      const h = Math.hypot(a, b);
      if (h > 3) {
        const t = 3 / h;
        tangent[i] = t * a * slope[i];
        tangent[i + 1] = t * b * slope[i];
      }
    }
  }

  let d = `M ${coords[0].x.toFixed(2)} ${coords[0].y.toFixed(2)}`;
  for (let i = 0; i < n - 1; i++) {
    const seg = dx[i] / 3;
    const cp1x = coords[i].x + seg;
    const cp1y = coords[i].y + tangent[i] * seg;
    const cp2x = coords[i + 1].x - seg;
    const cp2y = coords[i + 1].y - tangent[i + 1] * seg;
    d += ` C ${cp1x.toFixed(2)} ${cp1y.toFixed(2)}, ${cp2x.toFixed(2)} ${cp2y.toFixed(2)}, ${coords[i + 1].x.toFixed(2)} ${coords[i + 1].y.toFixed(2)}`;
  }
  return d;
}

function niceCeiling(rawMax: number, floorMax: number): number {
  const target = Math.max(rawMax * 1.18, floorMax);
  if (target <= 0) return floorMax;
  const mag = Math.pow(10, Math.floor(Math.log10(target)));
  const norm = target / mag;
  const step =
    norm <= 1.2
      ? 1.2
      : norm <= 1.5
        ? 1.5
        : norm <= 2
          ? 2
          : norm <= 2.5
            ? 2.5
            : norm <= 3
              ? 3
              : norm <= 4
                ? 4
                : norm <= 5
                  ? 5
                  : norm <= 6
                    ? 6
                    : norm <= 8
                      ? 8
                      : 10;
  return Math.ceil(step * mag * 100) / 100;
}

function formatClockTime(tsMs: number): string {
  if (!tsMs) return "--:--:--";
  try {
    return new Date(tsMs).toLocaleTimeString("pt-BR", {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  } catch {
    return "--:--:--";
  }
}

function defaultFmt(v: number, unit?: string): string {
  const txt =
    Math.abs(v) >= 100
      ? v.toFixed(0)
      : Math.abs(v) >= 10
        ? v.toFixed(1)
        : v.toFixed(2).replace(/\.00$/, "");
  return unit ? `${txt}${unit}` : txt;
}

export function TelemetryAreaChart({
  title,
  points,
  primary,
  secondary,
  minY = 0,
  maxY,
  minAutoMax = 10,
  warningThreshold,
  windowSecs,
  paused = false,
  height = 178,
  emptyMessage = "Coletando amostras dos sensores...",
}: TelemetryAreaChartProps) {
  const uid = useId().replace(/:/g, "");
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [chartWidth, setChartWidth] = useState<number>(760);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  // Pixel-exact SVG width via ResizeObserver so text, circles, and strokes render crisp 1:1
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const sync = () => {
      const w = Math.round(el.clientWidth);
      if (w >= 200) setChartWidth(w);
    };
    sync();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const fmtPrimary = primary.format ?? ((v: number) => defaultFmt(v, primary.unit));
  const fmtSecondary = secondary?.format ?? ((v: number) => defaultFmt(v, secondary?.unit));

  const visiblePoints = useMemo(() => {
    const cap = Math.max(2, windowSecs);
    return points.length > cap ? points.slice(points.length - cap) : points;
  }, [points, windowSecs]);

  const stats = useMemo(() => {
    const vals = visiblePoints
      .map((p) => p.value)
      .filter((v): v is number => v != null && Number.isFinite(v));
    const secVals = secondary
      ? visiblePoints
          .map((p) => p.secondary)
          .filter((v): v is number => v != null && Number.isFinite(v))
      : [];

    if (vals.length === 0 && secVals.length === 0) {
      return null;
    }

    const current = vals.length > 0 ? vals[vals.length - 1] : null;
    const min = vals.length > 0 ? Math.min(...vals) : 0;
    const max = vals.length > 0 ? Math.max(...vals) : 0;
    const avg = vals.length > 0 ? vals.reduce((a, b) => a + b, 0) / vals.length : 0;
    const secMax = secVals.length > 0 ? Math.max(...secVals) : 0;
    const secCurrent = secVals.length > 0 ? secVals[secVals.length - 1] : null;

    const computedMax =
      maxY !== undefined
        ? maxY
        : niceCeiling(Math.max(max, secMax), minAutoMax);

    return {
      current,
      secCurrent,
      min,
      max,
      avg,
      yMin: minY,
      yMax: Math.max(computedMax, minY + 1),
      count: vals.length,
    };
  }, [visiblePoints, secondary, minY, maxY, minAutoMax]);

  const vbW = Math.max(280, chartWidth);
  const vbH = height;
  const padR = 16;
  const padT = 16;
  const padB = 24;

  const geometry = useMemo(() => {
    if (!stats || visiblePoints.length === 0) return null;

    const rawTicks = [0, 0.25, 0.5, 0.75, 1].map(
      (t) => stats.yMin + t * (stats.yMax - stats.yMin)
    );
    const tickLabels = rawTicks.map((v) => fmtPrimary(v));
    const maxChars = Math.max(...tickLabels.map((l) => l.length), 4);
    // Reserve true pixel width for widest Y-axis label so wide labels (e.g. "127.0 W", "180.5 MB/s") never clip
    const padL = Math.min(Math.floor(vbW * 0.26), Math.max(52, Math.ceil(maxChars * 6.8) + 16));
    const plotW = Math.max(80, vbW - padL - padR);
    const plotH = Math.max(40, vbH - padT - padB);

    const slots = Math.max(windowSecs - 1, visiblePoints.length - 1, 1);
    const offsetSlots = Math.max(0, slots - (visiblePoints.length - 1));
    const xAt = (i: number) => padL + ((offsetSlots + i) / slots) * plotW;
    const yAt = (v: number) => {
      const ratio = (v - stats.yMin) / (stats.yMax - stats.yMin);
      const clamped = Math.min(1, Math.max(0, ratio));
      return padT + plotH - clamped * plotH;
    };

    const primaryCoords: { x: number; y: number; idx: number; val: number }[] = [];
    const secondaryCoords: { x: number; y: number; idx: number; val: number }[] = [];

    visiblePoints.forEach((p, idx) => {
      const x = xAt(idx);
      if (p.value != null && Number.isFinite(p.value)) {
        primaryCoords.push({ x, y: yAt(p.value), idx, val: p.value });
      }
      if (secondary && p.secondary != null && Number.isFinite(p.secondary)) {
        secondaryCoords.push({ x, y: yAt(p.secondary), idx, val: p.secondary });
      }
    });

    const primaryLine = buildMonotonePath(primaryCoords);
    const baseY = padT + plotH;
    const primaryArea =
      primaryCoords.length >= 2
        ? `${primaryLine} L ${primaryCoords[primaryCoords.length - 1].x.toFixed(2)} ${baseY.toFixed(2)} L ${primaryCoords[0].x.toFixed(2)} ${baseY.toFixed(2)} Z`
        : "";

    const secondaryLine = buildMonotonePath(secondaryCoords);
    const secondaryArea =
      secondaryCoords.length >= 2
        ? `${secondaryLine} L ${secondaryCoords[secondaryCoords.length - 1].x.toFixed(2)} ${baseY.toFixed(2)} L ${secondaryCoords[0].x.toFixed(2)} ${baseY.toFixed(2)} Z`
        : "";

    const avgY = yAt(stats.avg);
    const warnY =
      warningThreshold &&
      warningThreshold.value > stats.yMin &&
      warningThreshold.value < stats.yMax
        ? yAt(warningThreshold.value)
        : null;

    const yTicks = rawTicks.map((v, idx) => ({
      value: v,
      label: tickLabels[idx],
      y: yAt(v),
    }));

    return {
      padL,
      plotW,
      plotH,
      xAt,
      yAt,
      primaryCoords,
      secondaryCoords,
      primaryLine,
      primaryArea,
      secondaryLine,
      secondaryArea,
      avgY,
      warnY,
      yTicks,
      baseY,
    };
  }, [stats, visiblePoints, secondary, windowSecs, vbW, vbH, fmtPrimary, warningThreshold]);

  const handleMouseMove = (e: MouseEvent<HTMLDivElement>) => {
    if (!geometry || visiblePoints.length === 0 || !containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const relX = ((e.clientX - rect.left) / Math.max(1, rect.width)) * vbW;
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < visiblePoints.length; i++) {
      const px = geometry.xAt(i);
      const d = Math.abs(px - relX);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    setHoverIdx(bestIdx);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (visiblePoints.length === 0) return;
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      setHoverIdx((cur) => (cur === null ? visiblePoints.length - 1 : Math.max(0, cur - 1)));
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      setHoverIdx((cur) =>
        cur === null ? visiblePoints.length - 1 : Math.min(visiblePoints.length - 1, cur + 1)
      );
    } else if (e.key === "Home") {
      e.preventDefault();
      setHoverIdx(0);
    } else if (e.key === "End") {
      e.preventDefault();
      setHoverIdx(visiblePoints.length - 1);
    } else if (e.key === "Escape") {
      setHoverIdx(null);
    }
  };

  const activeHoverIdx =
    hoverIdx !== null && hoverIdx >= 0 && hoverIdx < visiblePoints.length ? hoverIdx : null;
  const activePoint = activeHoverIdx !== null ? visiblePoints[activeHoverIdx] : null;
  const latestTs = visiblePoints[visiblePoints.length - 1]?.timestampMs ?? 0;

  const hoverX = activeHoverIdx !== null && geometry ? geometry.xAt(activeHoverIdx) : null;
  const hoverPrimaryY =
    activePoint?.value != null && geometry ? geometry.yAt(activePoint.value) : null;
  const hoverSecondaryY =
    secondary && activePoint?.secondary != null && geometry
      ? geometry.yAt(activePoint.secondary)
      : null;

  const tooltipPercentX = hoverX !== null ? (hoverX / vbW) * 100 : 50;
  const flipLeft = tooltipPercentX > 66;

  const lastPrimaryCoord =
    geometry && geometry.primaryCoords.length > 0
      ? geometry.primaryCoords[geometry.primaryCoords.length - 1]
      : null;

  const srSummary = stats
    ? `${title}: atual ${stats.current != null ? fmtPrimary(stats.current) : "indisponível"}, média ${fmtPrimary(stats.avg)}, mínimo ${fmtPrimary(stats.min)}, pico ${fmtPrimary(stats.max)} nos últimos ${windowSecs} segundos.`
    : `${title}: sem dados disponíveis ainda.`;

  const xLabels = useMemo(() => {
    const half = Math.round(windowSecs / 2);
    const fmtSec = (s: number) => (s >= 60 ? `-${Math.round(s / 60)}m` : `-${s}s`);
    return {
      left: fmtSec(windowSecs),
      mid: fmtSec(half),
      right: paused ? "Pausado" : "Agora",
    };
  }, [windowSecs, paused]);

  return (
    <figure className="m-0 space-y-2.5">
      {/* Legend + Live KPI Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono-code">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1.5 text-zinc-200">
            <span
              className="w-2.5 h-[2.5px] rounded-full shrink-0"
              style={{ backgroundColor: primary.color, boxShadow: `0 0 8px ${primary.color}` }}
            />
            <span>{primary.label}</span>
            {stats?.current != null && (
              <strong className="text-white tabular-nums">{fmtPrimary(stats.current)}</strong>
            )}
          </span>
          {secondary && (
            <span className="inline-flex items-center gap-1.5 text-zinc-400">
              <span
                className="w-3 h-0 border-t-[2px] border-dashed shrink-0"
                style={{ borderColor: secondary.color }}
              />
              <span>{secondary.label}</span>
              {stats?.secCurrent != null && (
                <strong className="text-zinc-200 tabular-nums">{fmtSecondary(stats.secCurrent)}</strong>
              )}
            </span>
          )}
        </div>

        {stats && (
          <div className="flex items-center gap-3 text-[10.5px] text-zinc-500 tabular-nums">
            <span>
              MÍN <strong className="text-zinc-300 font-medium">{fmtPrimary(stats.min)}</strong>
            </span>
            <span>
              MÉD <strong className="text-zinc-200 font-medium">{fmtPrimary(stats.avg)}</strong>
            </span>
            <span>
              PICO <strong className="text-white font-semibold">{fmtPrimary(stats.max)}</strong>
            </span>
          </div>
        )}
      </div>

      {/* Interactive Chart Viewport */}
      <div
        ref={containerRef}
        tabIndex={0}
        role="application"
        aria-label={`${title}. Use as setas esquerda e direita para inspecionar pontos no histórico.`}
        onMouseMove={handleMouseMove}
        onMouseLeave={() => setHoverIdx(null)}
        onKeyDown={handleKeyDown}
        className="relative rounded-xl bg-[#050507] border border-white/[0.08] overflow-hidden select-none focus-visible:outline-2 focus-visible:outline-white/70 focus-visible:outline-offset-2 cursor-crosshair"
      >
        {!geometry ? (
          <div
            style={{ height }}
            className="flex flex-col items-center justify-center gap-1.5 text-xs text-zinc-500 font-mono-code px-4 text-center"
          >
            <span className="w-2 h-2 rounded-full bg-white/40 animate-pulse" />
            <span>{emptyMessage}</span>
          </div>
        ) : (
          <svg
            role="img"
            aria-label={srSummary}
            viewBox={`0 0 ${vbW} ${vbH}`}
            width={vbW}
            height={vbH}
            className="w-full block"
          >
            <defs>
              <linearGradient id={`grad-p-${uid}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={primary.color} stopOpacity="0.26" />
                <stop offset="65%" stopColor={primary.color} stopOpacity="0.06" />
                <stop offset="100%" stopColor={primary.color} stopOpacity="0" />
              </linearGradient>
              {secondary && (
                <linearGradient id={`grad-s-${uid}`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={secondary.color} stopOpacity="0.14" />
                  <stop offset="100%" stopColor={secondary.color} stopOpacity="0" />
                </linearGradient>
              )}
              <filter id={`glow-${uid}`} x="-10%" y="-25%" width="120%" height="150%">
                <feGaussianBlur stdDeviation="2" result="blur" />
                <feMerge>
                  <feMergeNode in="blur" />
                  <feMergeNode in="SourceGraphic" />
                </feMerge>
              </filter>
            </defs>

            {/* Optional Warning Band */}
            {geometry.warnY !== null && warningThreshold && (
              <g>
                <rect
                  x={geometry.padL}
                  y={padT}
                  width={geometry.plotW}
                  height={Math.max(0, geometry.warnY - padT)}
                  fill="rgba(251, 191, 36, 0.045)"
                />
                <line
                  x1={geometry.padL}
                  y1={geometry.warnY}
                  x2={geometry.padL + geometry.plotW}
                  y2={geometry.warnY}
                  stroke="rgba(251, 191, 36, 0.3)"
                  strokeWidth="1"
                  strokeDasharray="3 4"
                />
                <text
                  x={geometry.padL + geometry.plotW - 4}
                  y={Math.max(padT + 9, geometry.warnY - 4)}
                  textAnchor="end"
                  fill="rgba(251, 191, 36, 0.72)"
                  fontSize="10"
                  fontFamily="Cascadia Code, JetBrains Mono, monospace"
                >
                  {warningThreshold.label}
                </text>
              </g>
            )}

            {/* Horizontal Grid Lines + Y-Axis Labels */}
            {geometry.yTicks.map((tick, i) => (
              <g key={i}>
                <line
                  x1={geometry.padL}
                  y1={tick.y}
                  x2={geometry.padL + geometry.plotW}
                  y2={tick.y}
                  stroke={i === 0 ? "rgba(255,255,255,0.12)" : "rgba(255,255,255,0.05)"}
                  strokeWidth="1"
                />
                <text
                  x={geometry.padL - 9}
                  y={tick.y + 3.5}
                  textAnchor="end"
                  fill="#71717a"
                  fontSize="10.5"
                  fontFamily="Cascadia Code, JetBrains Mono, monospace"
                >
                  {tick.label}
                </text>
              </g>
            ))}

            {/* Vertical Subtle Time Guides */}
            {[0, 0.25, 0.5, 0.75, 1].map((t, i) => {
              const x = geometry.padL + t * geometry.plotW;
              return (
                <line
                  key={`vx-${i}`}
                  x1={x}
                  y1={padT}
                  x2={x}
                  y2={geometry.baseY}
                  stroke="rgba(255,255,255,0.032)"
                  strokeWidth="1"
                />
              );
            })}

            {/* Average Reference Line */}
            {stats && stats.count >= 3 && (
              <line
                x1={geometry.padL}
                y1={geometry.avgY}
                x2={geometry.padL + geometry.plotW}
                y2={geometry.avgY}
                stroke="rgba(255,255,255,0.18)"
                strokeWidth="1"
                strokeDasharray="2 4"
              />
            )}

            {/* Secondary Series (dashed + subtle fill) */}
            {secondary && geometry.secondaryArea && (
              <path d={geometry.secondaryArea} fill={`url(#grad-s-${uid})`} />
            )}
            {secondary && geometry.secondaryLine && (
              <path
                d={geometry.secondaryLine}
                fill="none"
                stroke={secondary.color}
                strokeWidth="1.5"
                strokeDasharray="4 3"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            )}

            {/* Primary Series (glowing solid curve + vertical gradient fill) */}
            {geometry.primaryArea && (
              <path d={geometry.primaryArea} fill={`url(#grad-p-${uid})`} />
            )}
            {geometry.primaryLine && (
              <path
                d={geometry.primaryLine}
                fill="none"
                stroke={primary.color}
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                filter={`url(#glow-${uid})`}
              />
            )}

            {/* Live Beacon at Latest Point */}
            {lastPrimaryCoord && activeHoverIdx === null && (
              <g>
                {!paused && (
                  <circle
                    cx={lastPrimaryCoord.x}
                    cy={lastPrimaryCoord.y}
                    r="6.5"
                    fill={primary.color}
                    className="telemetry-beacon-ring"
                  />
                )}
                <circle
                  cx={lastPrimaryCoord.x}
                  cy={lastPrimaryCoord.y}
                  r="3.5"
                  fill="#050507"
                  stroke={primary.color}
                  strokeWidth="2"
                />
              </g>
            )}

            {/* Interactive Scrubbing Crosshair */}
            {hoverX !== null && (
              <g>
                <line
                  x1={hoverX}
                  y1={padT}
                  x2={hoverX}
                  y2={geometry.baseY}
                  stroke="rgba(255,255,255,0.38)"
                  strokeWidth="1"
                  strokeDasharray="2 2"
                />
                {hoverSecondaryY !== null && secondary && (
                  <circle
                    cx={hoverX}
                    cy={hoverSecondaryY}
                    r="3.5"
                    fill="#050507"
                    stroke={secondary.color}
                    strokeWidth="2"
                  />
                )}
                {hoverPrimaryY !== null && (
                  <>
                    <circle
                      cx={hoverX}
                      cy={hoverPrimaryY}
                      r="7.5"
                      fill={primary.color}
                      opacity="0.22"
                    />
                    <circle
                      cx={hoverX}
                      cy={hoverPrimaryY}
                      r="4"
                      fill="#ffffff"
                      stroke={primary.color}
                      strokeWidth="2"
                    />
                  </>
                )}
              </g>
            )}

            {/* X-Axis Time Labels */}
            <text
              x={geometry.padL}
              y={vbH - 6}
              textAnchor="start"
              fill="#52525b"
              fontSize="10"
              fontFamily="Cascadia Code, JetBrains Mono, monospace"
            >
              {xLabels.left}
            </text>
            <text
              x={geometry.padL + geometry.plotW / 2}
              y={vbH - 6}
              textAnchor="middle"
              fill="#52525b"
              fontSize="10"
              fontFamily="Cascadia Code, JetBrains Mono, monospace"
            >
              {xLabels.mid}
            </text>
            <text
              x={geometry.padL + geometry.plotW}
              y={vbH - 6}
              textAnchor="end"
              fill="#a1a1aa"
              fontSize="10"
              fontFamily="Cascadia Code, JetBrains Mono, monospace"
            >
              {xLabels.right}
            </text>
          </svg>
        )}

        {/* Edge-Aware Floating Glassmorphic HUD Tooltip */}
        {activePoint && hoverX !== null && (
          <div
            style={{
              left: `${Math.min(96, Math.max(4, tooltipPercentX))}%`,
              transform: flipLeft ? "translateX(calc(-100% - 12px))" : "translateX(12px)",
            }}
            className="pointer-events-none absolute top-2.5 z-10 min-w-[156px] max-w-[240px] rounded-lg bg-[#0d0d10]/95 backdrop-blur-md border border-white/18 shadow-[0_10px_28px_rgba(0,0,0,0.8)] px-2.5 py-2 text-[11px] font-mono-code space-y-1"
          >
            <div className="flex items-center justify-between gap-2 text-[10px] text-zinc-400 border-b border-white/[0.08] pb-1">
              <span>{formatClockTime(activePoint.timestampMs)}</span>
              {latestTs > 0 && activePoint.timestampMs > 0 && (
                <span className="text-zinc-500 tabular-nums">
                  {Math.max(0, Math.round((latestTs - activePoint.timestampMs) / 1000)) === 0
                    ? "agora"
                    : `há ${Math.round((latestTs - activePoint.timestampMs) / 1000)}s`}
                </span>
              )}
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="inline-flex items-center gap-1.5 text-zinc-300 truncate">
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: primary.color }}
                />
                {primary.label}
              </span>
              <span className="text-white font-semibold tabular-nums">
                {activePoint.value != null ? fmtPrimary(activePoint.value) : "N/D"}
              </span>
            </div>
            {secondary && activePoint.secondary != null && (
              <div className="flex items-center justify-between gap-3">
                <span className="inline-flex items-center gap-1.5 text-zinc-400 truncate">
                  <span
                    className="w-2 h-0 border-t-2 border-dashed shrink-0"
                    style={{ borderColor: secondary.color }}
                  />
                  {secondary.label}
                </span>
                <span className="text-zinc-200 font-medium tabular-nums">
                  {fmtSecondary(activePoint.secondary)}
                </span>
              </div>
            )}
            {activePoint.extra && (
              <div className="text-[10px] text-zinc-400 pt-0.5 border-t border-white/[0.06] truncate">
                {activePoint.extra}
              </div>
            )}
          </div>
        )}
      </div>
      <figcaption className="sr-only">{srSummary}</figcaption>
    </figure>
  );
}

/** Compact live inline sparkline for hardware & real-time monitor cards. */
export function MiniSparkline({
  values,
  color = "#ffffff",
  minY = 0,
  maxY,
  height = 24,
}: {
  values: (number | null | undefined)[];
  color?: string;
  minY?: number;
  maxY?: number;
  height?: number;
}) {
  const uid = useId().replace(/:/g, "");
  const clean = useMemo(
    () => values.slice(-30).filter((v): v is number => v != null && Number.isFinite(v)),
    [values]
  );

  if (clean.length < 2) {
    return (
      <div
        style={{ height }}
        className="w-full rounded bg-white/[0.025] border border-white/[0.04] flex items-center justify-center pointer-events-none"
        aria-hidden="true"
      >
        <div className="w-full h-px bg-white/[0.08] mx-2" />
      </div>
    );
  }

  const w = 160;
  const h = height;
  const padX = 3;
  const padY = 3;
  const hi = maxY !== undefined ? maxY : Math.max(Math.max(...clean) * 1.15, minY + 5);
  const lo = minY;
  const range = Math.max(1, hi - lo);

  const slots = Math.max(29, clean.length - 1);
  const offset = Math.max(0, slots - (clean.length - 1));
  const coords = clean.map((v, i) => ({
    x: ((offset + i) / slots) * (w - padX * 2) + padX,
    y: h - padY - Math.min(1, Math.max(0, (v - lo) / range)) * (h - padY * 2),
  }));

  const line = buildMonotonePath(coords);
  const area = `${line} L ${coords[coords.length - 1].x.toFixed(2)} ${h} L ${coords[0].x.toFixed(2)} ${h} Z`;
  const last = coords[coords.length - 1];
  const tipLeftPct = (last.x / w) * 100;
  const tipTopPct = (last.y / h) * 100;

  return (
    <div
      style={{ height }}
      className="relative w-full pointer-events-none"
      aria-hidden="true"
    >
      <svg
        viewBox={`0 0 ${w} ${h}`}
        className="w-full h-full block"
        preserveAspectRatio="none"
      >
        <defs>
          <linearGradient id={`sp-${uid}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity="0.24" />
            <stop offset="100%" stopColor={color} stopOpacity="0" />
          </linearGradient>
        </defs>
        <path d={area} fill={`url(#sp-${uid})`} />
        <path
          d={line}
          fill="none"
          stroke={color}
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      {/* Perfect circular tip dot unaffected by SVG horizontal stretching */}
      <span
        style={{
          left: `${tipLeftPct}%`,
          top: `${tipTopPct}%`,
          backgroundColor: color,
          boxShadow: `0 0 6px ${color}`,
        }}
        className="absolute w-[5px] h-[5px] rounded-full -translate-x-1/2 -translate-y-1/2"
      />
    </div>
  );
}
