import { useEffect, useId, useRef, useState } from "react";

/** Measures the chart box so the SVG draws in real pixels (text keeps its size at any width). */
function useBoxSize(fallback: { width: number; height: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState(fallback);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const update = () => {
      const rect = node.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) setSize({ width: Math.round(rect.width), height: Math.round(rect.height) });
    };
    update();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(update);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return [ref, size] as const;
}

/**
 * Small, dependency-free SVG charts for the Dashboard Original.
 * They only draw the numbers they receive: no smoothing of missing values,
 * no interpolation of absent days and no placeholder series.
 */

export function isDrawableSeries(values: readonly number[] | undefined): values is number[] {
  return Array.isArray(values) && values.length >= 2 && values.every(value => Number.isFinite(value));
}

function scale(values: readonly number[], width: number, top: number, bottom: number) {
  const low = Math.min(...values);
  const high = Math.max(...values);
  const span = high - low;
  return values.map((value, index) => ({
    x: values.length === 1 ? width / 2 : (index * width) / (values.length - 1),
    y: span === 0 ? (top + bottom) / 2 : bottom - ((value - low) / span) * (bottom - top),
  }));
}

function smoothPath(points: { x: number; y: number }[]) {
  if (points.length < 2) return "";
  let d = `M${points[0].x.toFixed(2)} ${points[0].y.toFixed(2)}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i - 1] ?? points[i];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[i + 2] ?? p2;
    const c1x = p1.x + (p2.x - p0.x) / 6;
    const c1y = p1.y + (p2.y - p0.y) / 6;
    const c2x = p2.x - (p3.x - p1.x) / 6;
    const c2y = p2.y - (p3.y - p1.y) / 6;
    d += ` C${c1x.toFixed(2)} ${c1y.toFixed(2)} ${c2x.toFixed(2)} ${c2y.toFixed(2)} ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`;
  }
  return d;
}

/** Sparkline that fills its own box (the KPI card reserves the space). */
export function Sparkline({ values, color, className }: { values: number[]; color: string; className?: string }) {
  const gradientId = useId().replace(/:/g, "");
  if (!isDrawableSeries(values)) return null;
  const width = 100;
  const height = 32;
  const points = scale(values, width, 4, height - 3);
  const line = smoothPath(points);
  return (
    <svg aria-hidden="true" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" className={className}>
      <defs>
        <linearGradient id={`spark-${gradientId}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.32" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={`${line} L${width} ${height} L0 ${height} Z`} fill={`url(#spark-${gradientId})`} />
      <path d={line} fill="none" stroke={color} strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

/**
 * Responsive area chart with a labelled value axis and sparse period labels.
 * Interactive: pointer (mouse or touch) or arrow keys select a point and show its
 * label and value; the selection is announced to screen readers.
 */
export function AreaTrend({
  points,
  color = "var(--accent-primary)",
  formatValue,
  formatTooltip,
  label,
  className = "h-40 sm:h-48",
  showValueAxis = true,
}: {
  points: { label: string; value: number; detail?: string }[];
  color?: string;
  formatValue: (value: number) => string;
  /** Full text of a selected point (defaults to "label: formatted value"). */
  formatTooltip?: (point: { label: string; value: number; detail?: string }) => string;
  label: string;
  /** Height classes of the chart box (the SVG fills it). */
  className?: string;
  showValueAxis?: boolean;
}) {
  const gradientId = useId().replace(/:/g, "");
  const [box, { width, height }] = useBoxSize({ width: 320, height: 160 });
  const [active, setActive] = useState<number | null>(null);
  const pointsKey = points.map(point => point.label).join("|");
  useEffect(() => setActive(null), [pointsKey]);
  const values = points.map(point => point.value);
  if (!isDrawableSeries(values)) return null;
  const left = showValueAxis ? 44 : 4;
  const bottom = 22;
  const top = 10;
  const plotWidth = Math.max(10, width - left - 6);
  const max = Math.max(...values, 0);
  const niceMax = max <= 0 ? 1 : niceCeil(max);
  const ticks = [0, 0.5, 1].map(step => step * niceMax);
  const plotBottom = height - bottom;
  const coords = values.map((value, index) => ({
    x: left + (index * plotWidth) / (values.length - 1),
    y: plotBottom - (value / niceMax) * (plotBottom - top),
  }));
  const line = smoothPath(coords);
  const labelIndexes = Array.from(new Set([0, Math.round((points.length - 1) / 2), points.length - 1]));
  const describe = (index: number) => (formatTooltip ? formatTooltip(points[index]) : `${points[index].label}: ${formatValue(points[index].value)}`);
  const pick = (clientX: number, rect: DOMRect) => {
    const x = clientX - rect.left;
    const index = Math.round(((x - left) / plotWidth) * (values.length - 1));
    setActive(Math.min(values.length - 1, Math.max(0, index)));
  };
  const selected = active === null || active >= coords.length ? null : coords[active];
  const tooltipLeft = selected ? Math.min(Math.max(selected.x, 70), width - 70) : 0;
  return (
    <div ref={box} className={"relative w-full min-w-0 touch-pan-y select-none " + className}>
      <svg
        role="group"
        aria-label={`${label}. Use as setas para consultar cada ponto.`}
        tabIndex={0}
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        className="block overflow-visible rounded-lg focus-visible:outline-2 focus-visible:outline-[var(--ring)]"
        onPointerMove={event => pick(event.clientX, event.currentTarget.getBoundingClientRect())}
        onPointerDown={event => pick(event.clientX, event.currentTarget.getBoundingClientRect())}
        onPointerLeave={event => { if (event.pointerType === "mouse") setActive(null); }}
        onBlur={() => setActive(null)}
        onKeyDown={event => {
          if (event.key !== "ArrowLeft" && event.key !== "ArrowRight" && event.key !== "Home" && event.key !== "End") return;
          event.preventDefault();
          setActive(current => {
            if (event.key === "Home") return 0;
            if (event.key === "End") return values.length - 1;
            const start = current ?? values.length - 1;
            return Math.min(values.length - 1, Math.max(0, start + (event.key === "ArrowRight" ? 1 : -1)));
          });
        }}
      >
        <defs>
          <linearGradient id={`area-${gradientId}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity="0.5" />
            <stop offset="100%" stopColor={color} stopOpacity="0.02" />
          </linearGradient>
        </defs>
        {ticks.map(tick => {
          const y = plotBottom - (tick / niceMax) * (plotBottom - top);
          return (
            <g key={tick}>
              <line x1={left} x2={width - 6} y1={y} y2={y} stroke="var(--border-subtle)" strokeWidth="1" strokeDasharray={tick === 0 ? undefined : "2 4"} />
              {showValueAxis ? <text x={left - 6} y={y + 3.5} textAnchor="end" fontSize="10" fill="var(--text-secondary)">{formatValue(tick)}</text> : null}
            </g>
          );
        })}
        <path d={`${line} L${coords[coords.length - 1].x} ${plotBottom} L${left} ${plotBottom} Z`} fill={`url(#area-${gradientId})`} />
        <path d={line} fill="none" stroke={color} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
        {selected ? (
          <g aria-hidden="true">
            <line x1={selected.x} x2={selected.x} y1={top} y2={plotBottom} stroke={color} strokeOpacity="0.45" strokeDasharray="3 3" />
            <circle cx={selected.x} cy={selected.y} r="5" fill={color} stroke="var(--surface-primary)" strokeWidth="2" />
          </g>
        ) : (
          <circle cx={coords[coords.length - 1].x} cy={coords[coords.length - 1].y} r="4" fill={color} stroke="var(--surface-primary)" strokeWidth="1.5" />
        )}
        {labelIndexes.map((index, position) => (
          <text
            key={index}
            x={coords[index].x}
            y={height - 6}
            fontSize="10"
            fill="var(--text-secondary)"
            textAnchor={position === 0 ? "start" : position === labelIndexes.length - 1 ? "end" : "middle"}
          >
            {points[index].label}
          </text>
        ))}
      </svg>
      {selected && active !== null && active < points.length ? (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute top-0 z-10 -translate-x-1/2 whitespace-nowrap rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-primary)] shadow-lg"
          style={{ left: tooltipLeft }}
        >
          {describe(active)}
        </div>
      ) : null}
      <p aria-live="polite" className="sr-only">{active !== null && active < points.length ? describe(active) : ""}</p>
    </div>
  );
}

/** Two series side by side per category (e.g. orders registered vs shipped). */
export function GroupedBars({
  data,
  series,
  label,
  detailLabel,
  formatValue,
  formatAxisValue,
  plotClassName = "h-40 sm:h-48",
}: {
  data: { label: string; values: (number | null)[] }[];
  series: { name: string; color: string }[];
  label: string;
  /** Long form of a category label for the selection line ("06" → "06/12"). */
  detailLabel?: (label: string) => string;
  /** Optional currency formatting for exact selected values and compact axis labels. */
  formatValue?: (value: number) => string;
  formatAxisValue?: (value: number) => string;
  plotClassName?: string;
}) {
  const [box, { width, height }] = useBoxSize({ width: 320, height: 160 });
  const [active, setActive] = useState<number | null>(null);
  // A new dataset (another month, fewer days) must not keep an index from the previous one.
  const dataKey = data.map(item => item.label).join("|");
  useEffect(() => setActive(null), [dataKey]);
  const selected = active !== null && active < data.length ? active : null;
  const bottom = 22;
  const top = 6;
  const plotBottom = height - bottom;
  const all = data.flatMap(item => item.values).filter((value): value is number => typeof value === "number" && Number.isFinite(value));
  if (!data.length || !all.length) return null;
  const niceMax = niceCeil(Math.max(1, ...all));
  const ticks = [...new Set([0, 0.5, 1].map(step => formatAxisValue ? step * niceMax : Math.round(step * niceMax)))];
  const axisText = (value: number) => formatAxisValue ? formatAxisValue(value) : value.toLocaleString("pt-BR");
  // Reserve space for the actual localized labels (including currency symbols).
  const left = Math.max(30, 8 + Math.max(...ticks.map(tick => axisText(tick).length)) * 6);
  const plotWidth = Math.max(10, width - left - 4);
  const band = plotWidth / data.length;
  const barWidth = Math.max(1.5, Math.min(12, (band * 0.72) / series.length));
  const labelEvery = Math.max(1, Math.ceil(data.length / 7));
  return (
    <div className="min-w-0">
      <div ref={box} className={`w-full min-w-0 ${plotClassName}`}>
      <svg
        role="group"
        aria-label={`${label}. Toque em uma coluna ou use as setas para ver os valores.`}
        tabIndex={0}
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        className="block touch-pan-y rounded-lg focus-visible:outline-2 focus-visible:outline-[var(--ring)]"
        onPointerDown={event => {
          const index = Math.floor((event.clientX - event.currentTarget.getBoundingClientRect().left - left) / band);
          if (index >= 0 && index < data.length) setActive(index);
        }}
        onPointerMove={event => {
          if (event.pointerType !== "mouse") return;
          const index = Math.floor((event.clientX - event.currentTarget.getBoundingClientRect().left - left) / band);
          if (index >= 0 && index < data.length) setActive(index);
        }}
        onPointerLeave={event => {
          if (event.pointerType === "mouse") setActive(null);
        }}
        onKeyDown={event => {
          if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
          event.preventDefault();
          setActive(current => Math.min(data.length - 1, Math.max(0, (current ?? data.length - 1) + (event.key === "ArrowRight" ? 1 : -1))));
        }}
      >
        {ticks.map(tick => {
          const y = plotBottom - (tick / niceMax) * (plotBottom - top);
          return (
            <g key={tick}>
              <line x1={left} x2={width - 4} y1={y} y2={y} stroke="var(--border-subtle)" strokeWidth="1" strokeDasharray={tick === 0 ? undefined : "2 4"} vectorEffect="non-scaling-stroke" />
              <text x={left - 5} y={y + 3.5} textAnchor="end" fontSize="10" fill="var(--text-secondary)">{axisText(tick)}</text>
            </g>
          );
        })}
        {data.map((item, index) => {
          const groupWidth = barWidth * series.length + (series.length - 1) * 1.5;
          const start = left + index * band + (band - groupWidth) / 2;
          return (
            <g key={item.label + index} opacity={selected === null || selected === index ? 1 : 0.45}>
              {selected === index ? <rect x={left + index * band} y={top} width={band} height={plotBottom - top} rx="3" fill="var(--text-primary)" opacity="0.06" /> : null}
              {item.values.map((value, seriesIndex) => {
                if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return null;
                const h = (value / niceMax) * (plotBottom - top);
                return <rect key={seriesIndex} x={start + seriesIndex * (barWidth + 1.5)} y={plotBottom - h} width={barWidth} height={h} rx={Math.min(2.5, barWidth / 2)} fill={series[seriesIndex]?.color} />;
              })}
              {index % labelEvery === 0 ? <text x={left + index * band + band / 2} y={height - 6} fontSize="10" textAnchor="middle" fill="var(--text-secondary)">{item.label}</text> : null}
            </g>
          );
        })}
      </svg>
      </div>
      <ul className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-[var(--text-secondary)]">
        {series.map(item => (
          <li key={item.name} className="flex items-center gap-1.5"><span aria-hidden="true" className="size-2.5 rounded-sm" style={{ backgroundColor: item.color }} />{item.name}</li>
        ))}
      </ul>
      <p aria-live="polite" className="mt-1.5 min-h-5 text-xs font-medium text-[var(--text-primary)]">
        {selected !== null ? `${detailLabel ? detailLabel(data[selected].label) : data[selected].label}: ${series.map((item, i) => {
          const value = data[selected].values[i];
          return `${item.name} ${typeof value === "number" && Number.isFinite(value) ? formatValue ? formatValue(value) : value.toLocaleString("pt-BR") : "—"}`;
        }).join(" · ")}` : ""}
      </p>
    </div>
  );
}

export function niceCeil(value: number) {
  if (!Number.isFinite(value) || value <= 0) return 1;
  const exponent = Math.floor(Math.log10(value));
  const base = 10 ** exponent;
  const fraction = value / base;
  const nice = fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 2.5 ? 2.5 : fraction <= 5 ? 5 : 10;
  return nice * base;
}
