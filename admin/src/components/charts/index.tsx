// nivo chart wrappers. Every chart sits on a panel with grey grid lines and
// the same brand colours, so mixed charts still look like one system. Colours
// are theme-aware so charts stay readable in dark mode too.
import type { ReactNode } from "react";
import { ResponsiveLine } from "@nivo/line";
import { ResponsiveBar } from "@nivo/bar";
import { ResponsivePie } from "@nivo/pie";
import { useTheme } from "@/context/ThemeContext";

// Same hues as the light palette, brightened so they read on dark panels.
const CHART_COLORS = ["#005098", "#289030", "#101D29", "#64748B", "#94A3B8"];
const CHART_COLORS_DARK = ["#3B9AE5", "#3FBF56", "#94A3B8", "#CBD5E1", "#64748B"];

// Per-render chart palette: grid/tick/tooltip colours follow the theme.
function useChartColors() {
  const { resolved } = useTheme();
  const dark = resolved === "dark";
  return {
    dark,
    series: dark ? CHART_COLORS_DARK : CHART_COLORS,
    tickColor: dark ? "#334155" : "#E2E8F0",
    tickText: dark ? "#94A3B8" : "#64748B",
    legendText: dark ? "#94A3B8" : "#475569",
    tooltipBg: dark ? "#1E293B" : "#FFFFFF",
    tooltipText: dark ? "#E2E8F0" : "#101D29",
    tooltipBorder: dark ? "#334155" : "#E2E8F0",
    axisTheme: {
      domain: { line: { stroke: dark ? "#334155" : "#E2E8F0" } },
      ticks: {
        tickColor: dark ? "#334155" : "#E2E8F0",
        text: { fontSize: 11, fill: dark ? "#94A3B8" : "#64748B" },
      },
      legend: { text: { fontSize: 11, fill: dark ? "#94A3B8" : "#64748B" } },
    },
    emptyClass: "text-slate-500 dark:text-slate-400",
  };
}

export interface SeriesPoint {
  x: string;
  y: number;
}

export interface Series {
  id: string;
  data: SeriesPoint[];
}

interface ChartFrameProps {
  height?: number;
  empty?: boolean;
}

function Frame({ height = 280, empty, children }: ChartFrameProps & { children: ReactNode }) {
  if (empty) {
    return (
      <div className="flex h-40 items-center justify-center text-sm text-slate-500 dark:text-slate-400">
        No data in this period yet.
      </div>
    );
  }
  return (
    <div style={{ height }} className="w-full">
      {children}
    </div>
  );
}

// Keeps the x axis readable: show at most `max` labels, evenly spaced, no
// matter how many days are in the range.
function thinTicks(values: string[], max = 8): string[] {
  if (values.length <= max) return values;
  const step = Math.ceil(values.length / max);
  return values.filter((_, i) => i % step === 0);
}

function collectX(series: Series[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const s of series) {
    for (const p of s.data) {
      const key = String(p.x);
      if (!seen.has(key)) {
        seen.add(key);
        out.push(key);
      }
    }
  }
  return out.sort();
}

const commonProps = {
  margin: { top: 12, right: 20, bottom: 46, left: 64 },
  enableGridX: false,
  animate: false,
};

// Multi-series line chart (trends, cumulative totals).
export function TrendChart({
  series,
  formatValue = (v: number) => String(v),
  height = 300,
  yLegend,
}: {
  series: Series[];
  formatValue?: (v: number) => string;
  height?: number;
  yLegend?: string;
}) {
  const empty = series.every((s) => s.data.length === 0);
  const tickValues = thinTicks(collectX(series), 8);
  const rotate = tickValues.length > 6;
  const c = useChartColors();
  return (
    <Frame height={height} empty={empty}>
      <ResponsiveLine
        data={series}
        colors={c.series.slice(0, series.length)}
        {...commonProps}
        margin={{
          ...commonProps.margin,
          bottom: rotate ? 62 : commonProps.margin.bottom,
        }}
        xScale={{ type: "point" }}
        yScale={{ type: "linear", stacked: false, min: "auto" }}
        curve="monotoneX"
        axisBottom={{
          tickValues,
          tickSize: 0,
          tickPadding: 8,
          tickRotation: rotate ? -40 : 0,
          format: (v) => {
            const s = String(v);
            return s.length > 7 ? s.slice(5) : s;
          },
        }}
        axisLeft={{
          tickSize: 0,
          tickPadding: 8,
          format: formatValue,
          legend: yLegend,
          legendPosition: "middle",
          legendOffset: -52,
        }}
        pointSize={0}
        enableTouchCrosshair
        useMesh
        legends={[
          {
            anchor: "top-right",
            direction: "row",
            itemWidth: 110,
            itemHeight: 18,
            symbolShape: "circle",
            itemTextColor: c.legendText,
            translateX: 4,
            translateY: -8,
          },
        ]}
        theme={{
          axis: { ...c.axisTheme },
          tooltip: {
            container: {
              background: c.tooltipBg,
              color: c.tooltipText,
              fontSize: 12,
              border: `1px solid ${c.tooltipBorder}`,
              borderRadius: 6,
              boxShadow: "0 4px 14px rgba(16,29,41,.12)",
            },
          },
        }}
      />
    </Frame>
  );
}

// Single-series bars (bookings per day, payments per day, top debtors).
export function BarsChart({
  data,
  formatValue = (v: number) => String(v),
  height = 260,
  color = "#005098",
  yLegend,
}: {
  data: { label: string; value: number }[];
  formatValue?: (v: number) => string;
  height?: number;
  color?: string;
  yLegend?: string;
}) {
  const empty = data.length === 0 || data.every((d) => !d.value);
  const tickValues = thinTicks(data.map((d) => d.label), 8);
  const rotate = tickValues.length > 6;
  const c = useChartColors();
  return (
    <Frame height={height} empty={empty}>
      <ResponsiveBar
        data={data}
        keys={["value"]}
        indexBy="label"
        margin={{ top: 12, right: 16, bottom: rotate ? 62 : 46, left: 64 }}
        padding={0.25}
        colors={color}
        animate={false}
        axisBottom={{
          tickValues,
          tickSize: 0,
          tickPadding: 8,
          tickRotation: rotate ? -40 : 0,
        }}
        axisLeft={{
          tickSize: 0,
          tickPadding: 8,
          format: formatValue,
          legend: yLegend,
          legendPosition: "middle",
          legendOffset: -52,
        }}
        enableLabel={false}
        theme={{
          axis: { ...c.axisTheme },
          tooltip: {
            container: {
              background: c.tooltipBg,
              color: c.tooltipText,
              fontSize: 12,
              border: `1px solid ${c.tooltipBorder}`,
              borderRadius: 6,
            },
          },
        }}
        tooltip={({ value, indexValue }) => (
          <div className="rounded-md border border-slate-200 bg-white px-3 py-2 text-xs shadow dark:border-slate-700 dark:bg-slate-800">
            <span className="text-slate-500 dark:text-slate-400">{indexValue}</span>
            <div className="font-semibold text-brand-navy dark:text-slate-100">{formatValue(Number(value))}</div>
          </div>
        )}
      />
    </Frame>
  );
}

// Donut for shares (collections by method, ageing split).
export function DonutChart({
  data,
  formatValue = (v: number) => String(v),
  height = 260,
}: {
  data: { id: string; value: number }[];
  formatValue?: (v: number) => string;
  height?: number;
}) {
  const empty = data.length === 0 || data.every((d) => !d.value);
  const c = useChartColors();
  return (
    <Frame height={height} empty={empty}>
      <ResponsivePie
        data={data}
        colors={c.series}
        margin={{ top: 10, right: 110, bottom: 10, left: 110 }}
        innerRadius={0.62}
        padAngle={1.5}
        activeOuterRadiusOffset={6}
        animate={false}
        enableArcLinkLabels
        arcLinkLabelsTextColor={c.legendText}
        arcLinkLabelsThickness={1}
        legends={[
          {
            anchor: "right",
            direction: "column",
            justify: false,
            translateX: 90,
            itemWidth: 90,
            itemHeight: 18,
            itemsSpacing: 6,
            symbolShape: "circle",
          },
        ]}
        tooltip={({ datum }) => (
          <div className="rounded-md border border-slate-200 bg-white px-3 py-2 text-xs shadow dark:border-slate-700 dark:bg-slate-800">
            <span className="text-slate-500 dark:text-slate-400">{String(datum.id)}</span>
            <div className="font-semibold text-brand-navy dark:text-slate-100">
              {formatValue(Number(datum.value))}
            </div>
          </div>
        )}
      />
    </Frame>
  );
}
