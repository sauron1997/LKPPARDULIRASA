import { TrendingUp } from 'lucide-react';
import {
  AdminSectionCard,
  AdminSidebarPanel,
  AdminTag,
} from './AdminUi';

const chartGradientId = 'admin-dashboard-area-gradient';
const chartWidth = 320;
const chartHeight = 220;
const chartPadding = {
  top: 16,
  right: 12,
  bottom: 32,
  left: 12,
};

function formatTick(value) {
  return Number.isFinite(value) ? Math.round(value) : 0;
}

/**
 * Build smooth bezier curve path data from data points.
 * Uses cubic bezier control points so the line flows elegantly
 * instead of creating sharp angles between data points.
 */
function buildSmoothLinePath(points) {
  if (points.length < 2) {
    return points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' ');
  }

  const tension = 0.3;
  let path = `M ${points[0].x} ${points[0].y}`;

  for (let i = 0; i < points.length - 1; i++) {
    const current = points[i];
    const next = points[i + 1];
    const prev = i > 0 ? points[i - 1] : current;
    const afterNext = i < points.length - 2 ? points[i + 2] : next;

    const cp1x = current.x + (next.x - prev.x) * tension;
    const cp1y = current.y + (next.y - prev.y) * tension;
    const cp2x = next.x - (afterNext.x - current.x) * tension;
    const cp2y = next.y - (afterNext.y - current.y) * tension;

    path += ` C ${cp1x} ${cp1y}, ${cp2x} ${cp2y}, ${next.x} ${next.y}`;
  }

  return path;
}

function buildAreaChart(registrationTrend) {
  if (!registrationTrend.length) {
    return {
      points: [],
      areaPath: '',
      linePath: '',
      ticks: [0, 50, 100],maxValue: 100,
    };
  }

  const innerWidth = chartWidth - chartPadding.left - chartPadding.right;
  const innerHeight = chartHeight - chartPadding.top - chartPadding.bottom;
  const maxValue = Math.max(...registrationTrend.map((item) => Number(item.value) || 0), 1);
  const stepX = registrationTrend.length > 1 ? innerWidth / (registrationTrend.length - 1) : innerWidth / 2;
  const bottomY = chartPadding.top + innerHeight;

  const points = registrationTrend.map((item, index) => {
    const normalizedValue = Number(item.value) || 0;
    const x = chartPadding.left + (registrationTrend.length === 1 ? innerWidth / 2 : index * stepX);
    const y = chartPadding.top + innerHeight - ((normalizedValue / maxValue) * innerHeight);
    return { ...item, value: normalizedValue, x, y };
  });

  // Smooth bezier line path
  const linePath = buildSmoothLinePath(points);

  // Area path closes below the smooth line
  const firstPoint = points[0];
  const lastPoint = points[points.length - 1];
  const areaPath = `${linePath} L ${lastPoint.x} ${bottomY} L ${firstPoint.x} ${bottomY} Z`;

  const ticks = [maxValue, maxValue * 0.5, 0].map((value) => formatTick(value));

  return { points, areaPath, linePath, ticks, maxValue };
}

function buildProgramDistributionStyle(programDistribution) {
  if (!programDistribution.length) {
    return { background: 'conic-gradient(#e2e8f0 0deg360deg)' };
  }

  let currentAngle = 0;
  const segments = programDistribution.map((item) => {
    const segmentAngle = (Number(item.percentage) || 0) * 3.6;
    const nextAngle = currentAngle + segmentAngle;
    const segment = `${item.color} ${currentAngle}deg ${nextAngle}deg`;
    currentAngle = nextAngle;
    return segment;
  });

  if (currentAngle < 360) {
    segments.push(`#e2e8f0 ${currentAngle}deg 360deg`);
  }

  return { background: `conic-gradient(${segments.join(', ')})` };
}

export default function AdminDashboardCharts({
  registrationTrend,
  programDistribution,
  studentCount,
  children,
}) {
  const areaChart = buildAreaChart(registrationTrend);
  const distributionStyle = buildProgramDistributionStyle(programDistribution);
  const hasTrendData = registrationTrend.length > 0;
  const hasDistributionData = programDistribution.length > 0;
  const latestValue = registrationTrend[registrationTrend.length - 1]?.value || 0;
  const earliestValue = registrationTrend[0]?.value || 0;
  const trendDelta = latestValue - earliestValue;
  const trendLabel = trendDelta >= 0 ? `+${trendDelta}` : String(trendDelta);

  return (
    <div className="grid min-w-0 grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] xl:gap-8">
      {/* ── Area chart: Tren Pendaftaran ─────────────────────────────────── */}
      <AdminSectionCard
        title="Tren Pendaftaran Siswa Baru"
        description="Pergerakan jumlah pendaftar selama enam bulan terakhir, ditampilkan apa adanya ketika seri data tersedia."
        action={(
          <AdminTag tone={hasTrendData ? 'emerald' : 'amber'} className="px-3 py-1.5 text-sm">
            {hasTrendData ? `${trendLabel} vs awal periode` : 'Seri data belum tersedia'}
          </AdminTag>
        )}
      >
        {/* Chart header summary */}
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[#eef6f1] text-[#235845]">
            <TrendingUp size={20} />
          </div>
          <div>
            <p className="text-sm font-bold text-slate-900">Aktivitas pendaftaran</p>
            <p className="text-sm text-slate-500">
              {hasTrendData
                ? 'Momentum intake enam bulan terakhir'
                : 'Panel menahan visual tren sampai seri data benar-benar tersedia'}
            </p>
          </div>
        </div>

        {/* SVG Chart */}
        <div className="mt-6 rounded-[28px] border border-[#d7e8df] bg-[linear-gradient(180deg,rgba(238,246,241,0.7),rgba(255,255,255,0.95))] p-4">
          <svg
            viewBox={`0 0 ${chartWidth} ${chartHeight}`}
            className="h-[270px] w-full lg:h-[286px]"
            role="img"
            aria-label="Grafik tren pendaftaran siswa baru"
          ><defs>
              <linearGradient id={chartGradientId} x1="0" x2="0" y1="0" y2="1">
                <stop offset="0%" stopColor="#235845" stopOpacity="0.28" />
                <stop offset="100%" stopColor="#235845" stopOpacity="0.02" />
              </linearGradient>
            </defs>

            {/* Grid lines */}
            {areaChart.ticks.map((tick, index) => {
              const y = chartPadding.top + ((chartHeight - chartPadding.top - chartPadding.bottom) / (areaChart.ticks.length - 1 || 1)) * index;
              return (
                <g key={`tick-${tick}`}>
                  <line
                    x1={chartPadding.left}
                    x2={chartWidth - chartPadding.right}
                    y1={y}
                    y2={y}
                    stroke="#e7eef2"
                    strokeDasharray="48"
                  />
                  <text x={chartWidth - chartPadding.right} y={y - 6} textAnchor="end" fontSize="11" fill="#94a3b8">
                    {tick}
                  </text>
                </g>
              );
            })}

            {/* Area fill */}
            {areaChart.areaPath ? (
              <path d={areaChart.areaPath} fill={`url(#${chartGradientId})`} />
            ) : null}

            {/* Smooth bezier line — strokeLinecap round for elegant endpoints */}
            {areaChart.linePath ? (
              <path
                d={areaChart.linePath}
                fill="none"
                stroke="#235845"
                strokeWidth="2.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            ) : null}

            {/* Data point dots */}
            {areaChart.points.map((point) => (
              <g key={point.month}>
                {/* Outer ring for emphasis */}
                <circle cx={point.x} cy={point.y} r="7" fill="rgba(35,88,69,0.12)" />
                <circle cx={point.x} cy={point.y} r="5" fill="#ffffff" />
                <circle cx={point.x} cy={point.y} r="3.5" fill="#235845" />
                <text x={point.x} y={chartHeight - 6} textAnchor="middle" fontSize="12" fill="#64748b">
                  {point.month}
                </text>
              </g>
            ))}
          </svg>
        </div>

        {/* Chart legend */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3text-sm text-slate-500">
          <div className="flex items-center gap-2">
            <span className="inline-block h-3 w-3 rounded-full bg-[#235845]" />
            Jumlah pendaftaran
          </div>
          <span className="font-semibold text-slate-700">
            {hasTrendData
              ? `${latestValue} pendaftar pada periode terbaru`
              : 'Belum ada angka tren yang valid untuk ditampilkan'}
          </span>
        </div>
      </AdminSectionCard>

      {/* ── Sidebar: Distribusi Paket + children ────────────────────────── */}
      <div className="grid min-w-0 grid-cols-1 gap-6 lg:gap-7"><AdminSidebarPanel
          title="Distribusi Paket Kursus"
          description="Program yang paling banyak dipilih siswa."
          contentClassName="mt-6"
        >
          <div className="grid gap-5xl:grid-cols-[200px_minmax(0,1fr)] xl:items-center">
            {/* Donut chart */}
            <div className="relative flex h-[210px] items-center justify-center">
              <div
                className="h-[176px] w-[176px] rounded-full"
                style={distributionStyle}
                aria-hidden="true"
              />
              {/* Center hole with count */}
              <div className="absolute flex h-[108px] w-[108px] flex-col items-center justify-center rounded-full bg-white shadow-[0_18px_45px_-20px_rgba(15,23,42,0.18)]">
                <span className="text-[0.7rem] font-bold uppercase tracking-[0.2em] text-slate-400">Total</span>
                <span className="mt-1 text-3xl font-extrabold tracking-tight text-slate-900">{studentCount}</span>
                <span className="text-xs font-medium text-slate-500">
                  {hasDistributionData ? 'Siswa aktif' : 'Snapshot'}
                </span>
              </div>
            </div>

            {/* Legend — each item shows color dot, name, and bold percentage */}
            <div className="space-y-2.5">
              {programDistribution.map((item) => (
                <div key={item.name} className="flex items-center justify-between gap-3 text-sm">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span
                      className="h-3 w-3 shrink-0 rounded-full"
                      style={{ backgroundColor: item.color }}
                    />
                    <span className="truncate font-medium text-slate-700">{item.name}</span>
                  </div>
                  <span className="shrink-0 font-extrabold text-slate-700">{item.percentage}%</span>
                </div>
              ))}

              {!hasDistributionData ? (
                <div className="rounded-2xl border border-dashed border-[#f2d7b2] bg-[#fff8ef] px-4 py-6 text-sm text-slate-600">
                  Distribusi paket belum tersedia — panel ini tidak menebak komposisi program.
                </div>
              ) : null}
            </div>
          </div>
        </AdminSidebarPanel>

        {children}
      </div>
    </div>
  );
}