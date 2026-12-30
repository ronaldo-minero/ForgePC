import {
  Activity,
  Cpu,
  Fan,
  Flame,
  Gauge,
  HardDrive,
  HeartPulse,
  Layers,
  MemoryStick,
  Monitor,
  Network,
  Pause,
  Play,
  RotateCcw,
  ShieldCheck,
  Thermometer,
  X,
  Zap,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { usePerfMonitor, type PerfWindowSecs } from "../lib/perfMonitorContext";
import type { HardwareInfo, LivePerfSnapshot } from "../types";
import { SpotlightCard } from "./SpotlightCard";
import { TelemetryAreaChart, type ChartPoint } from "./TelemetryChart";

export type MetricKind = "cpu" | "gpu" | "ram" | "disks";

interface MetricInspectorPanelProps {
  kind: MetricKind;
  hardware: HardwareInfo | null;
  onClose: () => void;
  onSwitchKind?: (kind: MetricKind) => void;
  onOpenDiskHealth?: () => void;
  /** Render inside an existing SpotlightCard (TweaksTab) vs standalone SpotlightCard (OverviewTab). */
  embedded?: boolean;
}

type CpuLens = "usage" | "clock" | "temp";
type GpuLens = "usage" | "thermal" | "vram" | "power";
type RamLens = "usage" | "breakdown" | "commit";
type DiskLens = "throughput" | "active" | "latency";

function fmtGb(mb: number): string {
  return (mb / 1024).toFixed(1);
}

function fmtCacheKb(kb?: number | null): string {
  if (!kb || kb <= 0) return "—";
  return kb >= 1024 ? `${(kb / 1024).toFixed(kb % 1024 === 0 ? 0 : 1)} MB` : `${kb} KB`;
}

function fmtUptime(secs: number): string {
  const d = Math.floor(secs / 86400);
  const h = Math.floor((secs % 86400) / 3600);
  const m = Math.floor((secs % 3600) / 60);
  if (d > 0) return `${d}d ${h}h ${m}m`;
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

function fmtHours(hours?: number | null): string {
  if (!hours || hours <= 0) return "—";
  const days = Math.floor(hours / 24);
  if (days >= 365) {
    const yrs = (days / 365).toFixed(1);
    return `${hours.toLocaleString("pt-BR")}h (~${yrs}a)`;
  }
  return days >= 2
    ? `${hours.toLocaleString("pt-BR")}h (${days}d)`
    : `${hours.toLocaleString("pt-BR")}h`;
}

function fmtSpeedMbps(v?: number | null): string {
  if (v == null || !Number.isFinite(v)) return "--";
  if (v >= 1000) return `${(v / 1024).toFixed(2)} GB/s`;
  if (v >= 10) return `${v.toFixed(1)} MB/s`;
  if (v >= 0.1) return `${v.toFixed(2)} MB/s`;
  return `${Math.round(v * 1024)} KB/s`;
}

function translateHealth(h?: string | null): { label: string; healthy: boolean } {
  if (!h) return { label: "Desconhecido", healthy: true };
  const low = h.toLowerCase();
  if (low === "healthy" || low === "ok") return { label: "Saudável", healthy: true };
  if (low === "warning") return { label: "Atenção", healthy: false };
  if (low === "unhealthy") return { label: "Crítico", healthy: false };
  return { label: h, healthy: true };
}

function StatTile({
  label,
  value,
  sub,
  icon: Icon,
  accent,
}: {
  label: string;
  value: string;
  sub?: string;
  icon?: typeof Cpu;
  accent?: boolean;
}) {
  return (
    <div className="rounded-lg bg-[#060608] border border-white/[0.07] px-3 py-2.5 flex flex-col justify-between gap-1 hover:border-white/[0.14] transition-colors">
      <div className="text-[10px] font-mono-code uppercase tracking-[0.1em] text-zinc-500 flex items-center gap-1.5">
        {Icon && <Icon className="w-3 h-3 text-zinc-400 shrink-0" />}
        <span className="truncate">{label}</span>
      </div>
      <div
        className={`text-[14.5px] font-semibold font-mono-code tabular-nums leading-tight ${
          accent ? "text-amber-300" : "text-white"
        }`}
      >
        {value}
      </div>
      {sub && (
        <div className="text-[10px] font-mono-code text-zinc-500 truncate tabular-nums">
          {sub}
        </div>
      )}
    </div>
  );
}

function SpecRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-3 py-1.5 border-b border-white/[0.05] last:border-b-0 text-[11.5px]">
      <span className="text-zinc-500 shrink-0">{label}</span>
      <span className="font-mono-code text-zinc-200 text-right truncate tabular-nums" title={value}>
        {value}
      </span>
    </div>
  );
}

function GaugeBar({
  label,
  valueText,
  percent,
  color = "#ffffff",
  sub,
}: {
  label: string;
  valueText: string;
  percent: number;
  color?: string;
  sub?: string;
}) {
  const clamped = Math.min(100, Math.max(0, percent));
  return (
    <div className="rounded-lg bg-[#060608] border border-white/[0.07] px-3 py-2.5 space-y-1.5">
      <div className="flex items-center justify-between gap-2 text-[11px] font-mono-code">
        <span className="text-zinc-400 uppercase tracking-wider text-[10px]">{label}</span>
        <span className="text-white font-semibold tabular-nums">{valueText}</span>
      </div>
      <div className="h-1.5 rounded-full bg-white/[0.08] overflow-hidden">
        <div
          className="h-full rounded-full transition-all duration-300 ease-out"
          style={{ width: `${clamped}%`, backgroundColor: color }}
        />
      </div>
      {sub && <div className="text-[10px] font-mono-code text-zinc-500 tabular-nums">{sub}</div>}
    </div>
  );
}

const WINDOWS: { secs: PerfWindowSecs; label: string }[] = [
  { secs: 30, label: "30s" },
  { secs: 60, label: "1m" },
  { secs: 180, label: "3m" },
];

const KIND_TABS: { id: MetricKind; label: string; icon: typeof Cpu }[] = [
  { id: "cpu", label: "CPU", icon: Cpu },
  { id: "gpu", label: "GPU", icon: Monitor },
  { id: "ram", label: "RAM", icon: MemoryStick },
  { id: "disks", label: "Discos", icon: HardDrive },
];

export function MetricInspectorPanel({
  kind,
  hardware,
  onClose,
  onSwitchKind,
  onOpenDiskHealth,
  embedded = false,
}: MetricInspectorPanelProps) {
  const { latest, history, paused, togglePaused, windowSecs, setWindowSecs, clearHistory } =
    usePerfMonitor();

  const [cpuLens, setCpuLens] = useState<CpuLens>("usage");
  const [gpuLens, setGpuLens] = useState<GpuLens>("usage");
  const [ramLens, setRamLens] = useState<RamLens>("usage");
  const [diskLens, setDiskLens] = useState<DiskLens>("throughput");

  // Reset to primary lens if user switches GPU/CPU/etc. and preferred sensor is unavailable
  useEffect(() => {
    if (kind === "gpu" && gpuLens === "power" && latest?.gpuPowerW == null && latest?.gpuCoreMhz == null) {
      setGpuLens("usage");
    }
  }, [kind, gpuLens, latest?.gpuPowerW, latest?.gpuCoreMhz]);

  const gpu0 = hardware?.gpus?.[0];
  const hasCpuTemp = useMemo(
    () => history.some((h) => h.cpuTempC != null) || latest?.cpuTempC != null,
    [history, latest?.cpuTempC]
  );
  const hasGpuPower = useMemo(
    () => history.some((h) => h.gpuPowerW != null) || latest?.gpuPowerW != null,
    [history, latest?.gpuPowerW]
  );

  // ---- Build Chart Data & Config per Kind + Active Lens ----
  const chartSpec = useMemo(() => {
    const mapPts = (
      fn: (s: LivePerfSnapshot) => Omit<ChartPoint, "timestampMs">
    ): ChartPoint[] =>
      history.map((s) => ({
        timestampMs: s.timestampMs,
        ...fn(s),
      }));

    if (kind === "cpu") {
      if (cpuLens === "clock") {
        const maxGhz = Math.max(
          (latest?.cpuMaxMhz ?? hardware?.cpuBaseMhz ?? 4500) / 1000 + 0.6,
          4.5
        );
        return {
          title: "Evolução da Frequência da CPU",
          points: mapPts((s) => ({
            value: s.cpuFreqMhz ? Number((s.cpuFreqMhz / 1000).toFixed(2)) : null,
            secondary: s.cpuAvgFreqMhz ? Number((s.cpuAvgFreqMhz / 1000).toFixed(2)) : null,
            extra: `Uso ${s.cpuPercent.toFixed(1)}%${s.cpuTempC != null ? ` · ${s.cpuTempC.toFixed(0)}°C` : ""}`,
          })),
          primary: {
            label: "Clock Pico",
            color: "#38bdf8",
            format: (v: number) => `${v.toFixed(2)} GHz`,
          },
          secondary: {
            label: "Média Núcleos",
            color: "#a1a1aa",
            format: (v: number) => `${v.toFixed(2)} GHz`,
          },
          minY: 0,
          maxY: Number(maxGhz.toFixed(1)),
          minAutoMax: 4.5,
          warningThreshold: undefined,
          emptyMessage: "Aguardando leitura de clock dos núcleos...",
        };
      }
      if (cpuLens === "temp") {
        return {
          title: "Evolução Térmica da CPU",
          points: mapPts((s) => ({
            value: s.cpuTempC ?? null,
            extra: `Uso ${s.cpuPercent.toFixed(1)}%${s.cpuFreqMhz ? ` · ${(s.cpuFreqMhz / 1000).toFixed(2)} GHz` : ""}`,
          })),
          primary: {
            label: "Temperatura CPU",
            color: "#fbbf24",
            format: (v: number) => `${v.toFixed(0)}°C`,
          },
          secondary: undefined,
          minY: 20,
          maxY: 105,
          minAutoMax: 95,
          warningThreshold: { value: 85, label: "85°C alerta" },
          emptyMessage:
            "Sensor térmico ACPI bloqueado pelo Windows/BIOS. Abra LibreHardwareMonitor ou execute como Admin para ler a temperatura da CPU.",
        };
      }
      return {
        title: "Evolução de Uso da CPU",
        points: mapPts((s) => ({
          value: s.cpuPercent,
          secondary: s.cpuKernelPercent,
          extra: `Usuário ${s.cpuUserPercent.toFixed(1)}%${s.cpuFreqMhz ? ` · ${(s.cpuFreqMhz / 1000).toFixed(2)} GHz` : ""}`,
        })),
        primary: {
          label: "CPU Total",
          color: "#ffffff",
          format: (v: number) => `${v.toFixed(1)}%`,
        },
        secondary: {
          label: "Kernel / Sistema",
          color: "#38bdf8",
          format: (v: number) => `${v.toFixed(1)}%`,
        },
        minY: 0,
        maxY: 100,
        minAutoMax: 100,
        warningThreshold: { value: 85, label: "85% carga alta" },
        emptyMessage: "Coletando amostras de CPU...",
      };
    }

    if (kind === "gpu") {
      if (gpuLens === "thermal") {
        const tLim = latest?.gpuTempLimitC ?? 83;
        return {
          title: "Evolução Térmica e Ventoinha da GPU",
          points: mapPts((s) => ({
            value: s.gpuTempC ?? null,
            secondary: s.gpuFanPercent ?? null,
            extra: `${s.gpuFanRpm != null ? `${s.gpuFanRpm} RPM` : ""}${s.gpuPowerW != null ? ` · ${s.gpuPowerW.toFixed(0)}W` : ""}`.replace(/^ · /, ""),
          })),
          primary: {
            label: "Temperatura",
            color: "#fbbf24",
            format: (v: number) => `${Math.round(v)}°C`,
          },
          secondary:
            latest?.gpuFanPercent != null
              ? {
                  label: "Ventoinha",
                  color: "#38bdf8",
                  format: (v: number) => `${Math.round(v)}%`,
                }
              : undefined,
          minY: 20,
          maxY: 100,
          minAutoMax: 100,
          warningThreshold: { value: tLim, label: `${tLim}°C limite` },
          emptyMessage: "Sensor térmico de GPU indisponível (requer NVAPI/NVML).",
        };
      }
      if (gpuLens === "vram") {
        const totalGb =
          latest?.vramTotalMb != null
            ? Math.ceil((latest.vramTotalMb / 1024) * 10) / 10
            : gpu0?.vramGb || 8;
        return {
          title: "Evolução de Uso de VRAM",
          points: mapPts((s) => ({
            value: s.vramUsedMb != null ? Number((s.vramUsedMb / 1024).toFixed(2)) : null,
            extra:
              s.vramUsedMb != null && s.vramTotalMb
                ? `${Math.round((s.vramUsedMb / s.vramTotalMb) * 100)}% de ${(s.vramTotalMb / 1024).toFixed(1)} GB · GPU ${s.gpuPercent ?? 0}%`
                : undefined,
          })),
          primary: {
            label: "VRAM Usada",
            color: "#a78bfa",
            format: (v: number) => `${v.toFixed(2)} GB`,
          },
          secondary: undefined,
          minY: 0,
          maxY: Math.max(1, totalGb),
          minAutoMax: Math.max(1, totalGb),
          warningThreshold: { value: totalGb * 0.9, label: "90% VRAM" },
          emptyMessage: "Leitura de VRAM dedicada indisponível.",
        };
      }
      if (gpuLens === "power") {
        if (hasGpuPower) {
          const pLim = latest?.gpuPowerLimitW ?? undefined;
          return {
            title: "Consumo Energético da GPU (Watts)",
            points: mapPts((s) => ({
              value: s.gpuPowerW ?? null,
              extra: `${s.gpuCoreMhz ? `${s.gpuCoreMhz} MHz` : ""}${s.gpuPstate ? ` · ${s.gpuPstate}` : ""}${s.gpuTempC != null ? ` · ${s.gpuTempC}°C` : ""}`.replace(/^ · /, ""),
            })),
            primary: {
              label: "Consumo GPU",
              color: "#34d399",
              format: (v: number) => `${v.toFixed(1)} W`,
            },
            secondary: undefined,
            minY: 0,
            maxY: pLim ? Math.ceil(pLim * 1.1) : undefined,
            minAutoMax: 80,
            warningThreshold: pLim ? { value: pLim, label: `TDP ${Math.round(pLim)}W` } : undefined,
            emptyMessage: "Leitura de energia GPU indisponível.",
          };
        }
        return {
          title: "Evolução de Clock da GPU",
          points: mapPts((s) => ({
            value: s.gpuCoreMhz ?? null,
            extra: `${s.gpuMemMhz ? `VRAM ${s.gpuMemMhz} MHz` : ""}${s.gpuTempC != null ? ` · ${s.gpuTempC}°C` : ""}`.replace(/^ · /, ""),
          })),
          primary: {
            label: "Clock Núcleo",
            color: "#34d399",
            format: (v: number) => `${Math.round(v)} MHz`,
          },
          secondary: undefined,
          minY: 0,
          maxY: undefined,
          minAutoMax: 2400,
          warningThreshold: undefined,
          emptyMessage: "Leitura de clock GPU indisponível.",
        };
      }
      return {
        title: "Evolução de Uso da GPU",
        points: mapPts((s) => ({
          value: s.gpuPercent ?? null,
          secondary: s.gpuMemUtilPercent ?? null,
          extra: `${s.gpuTempC != null ? `${s.gpuTempC}°C` : ""}${s.gpuCoreMhz ? ` · ${s.gpuCoreMhz} MHz` : ""}${s.gpuPowerW != null ? ` · ${s.gpuPowerW.toFixed(0)}W` : ""}`.replace(/^ · /, ""),
        })),
        primary: {
          label: "GPU 3D / Núcleo",
          color: "#ffffff",
          format: (v: number) => `${Math.round(v)}%`,
        },
        secondary:
          latest?.gpuMemUtilPercent != null
            ? {
                label: "Controlador Memória",
                color: "#a78bfa",
                format: (v: number) => `${Math.round(v)}%`,
              }
            : undefined,
        minY: 0,
        maxY: 100,
        minAutoMax: 100,
        warningThreshold: { value: 95, label: "95% saturação" },
        emptyMessage: "Telemetria de GPU ao vivo disponível para placas NVIDIA (NVAPI/NVML).",
      };
    }

    if (kind === "ram") {
      if (ramLens === "breakdown") {
        const maxGb = latest ? Math.ceil((latest.ramTotalMb / 1024) * 10) / 10 : hardware?.ramTotalGb || 16;
        return {
          title: "Memória em Uso vs Cache do Sistema",
          points: mapPts((s) => ({
            value: Number((s.ramUsedMb / 1024).toFixed(2)),
            secondary: Number((s.ramCacheMb / 1024).toFixed(2)),
            extra: `Livre ${(s.ramAvailableMb / 1024).toFixed(1)} GB · Commit ${(s.ramCommitUsedMb / 1024).toFixed(1)} GB`,
          })),
          primary: {
            label: "Em Uso",
            color: "#ffffff",
            format: (v: number) => `${v.toFixed(1)} GB`,
          },
          secondary: {
            label: "Cache Sistema",
            color: "#34d399",
            format: (v: number) => `${v.toFixed(1)} GB`,
          },
          minY: 0,
          maxY: Math.max(2, maxGb),
          minAutoMax: Math.max(2, maxGb),
          warningThreshold: undefined,
          emptyMessage: "Coletando métricas de memória...",
        };
      }
      if (ramLens === "commit") {
        const limitGb = latest ? Math.max(4, Math.ceil(latest.ramCommitLimitMb / 1024)) : 24;
        return {
          title: "Evolução de Memória Confirmada (Commit)",
          points: mapPts((s) => ({
            value: Number((s.ramCommitUsedMb / 1024).toFixed(2)),
            secondary: Number((s.ramUsedMb / 1024).toFixed(2)),
            extra: `Pico ${(s.ramCommitPeakMb / 1024).toFixed(1)} GB · Pagefile ${(s.ramPagefileUsedMb / 1024).toFixed(1)} GB`,
          })),
          primary: {
            label: "Commit Total",
            color: "#38bdf8",
            format: (v: number) => `${v.toFixed(1)} GB`,
          },
          secondary: {
            label: "RAM Física",
            color: "#a1a1aa",
            format: (v: number) => `${v.toFixed(1)} GB`,
          },
          minY: 0,
          maxY: limitGb,
          minAutoMax: limitGb,
          warningThreshold: { value: limitGb * 0.85, label: "85% limite" },
          emptyMessage: "Coletando contadores de commit...",
        };
      }
      return {
        title: "Evolução de Uso de Memória RAM",
        points: mapPts((s) => {
          const commitPct =
            s.ramCommitLimitMb > 0
              ? Math.round((s.ramCommitUsedMb / s.ramCommitLimitMb) * 1000) / 10
              : null;
          return {
            value: s.ramPercent,
            secondary: commitPct,
            extra: `${fmtGb(s.ramUsedMb)} / ${fmtGb(s.ramTotalMb)} GB · Livre ${fmtGb(s.ramAvailableMb)} GB`,
          };
        }),
        primary: {
          label: "RAM Física",
          color: "#ffffff",
          format: (v: number) => `${v.toFixed(1)}%`,
        },
        secondary: {
          label: "Commit %",
          color: "#38bdf8",
          format: (v: number) => `${v.toFixed(1)}%`,
        },
        minY: 0,
        maxY: 100,
        minAutoMax: 100,
        warningThreshold: { value: 85, label: "85% pressão" },
        emptyMessage: "Coletando métricas de RAM...",
      };
    }

    // Disks
    if (diskLens === "active") {
      return {
        title: "Tempo de Atividade dos Discos (%)",
        points: mapPts((s) => ({
          value: s.diskActivePercent ?? null,
          extra: `L: ${fmtSpeedMbps(s.diskReadMbps)} · E: ${fmtSpeedMbps(s.diskWriteMbps)}`,
        })),
        primary: {
          label: "Atividade Disco",
          color: "#ffffff",
          format: (v: number) => `${v.toFixed(1)}%`,
        },
        secondary: undefined,
        minY: 0,
        maxY: 100,
        minAutoMax: 100,
        warningThreshold: { value: 90, label: "90% gargalo" },
        emptyMessage: "Inicializando contadores PDH de disco...",
      };
    }
    if (diskLens === "latency") {
      return {
        title: "Latência Média de Resposta de Disco (ms)",
        points: mapPts((s) => ({
          value: s.diskLatencyMs ?? null,
          extra: `Fila I/O: ${s.diskQueueLength != null ? s.diskQueueLength.toFixed(2) : "--"} · Ativo ${s.diskActivePercent != null ? `${s.diskActivePercent.toFixed(0)}%` : "--"}`,
        })),
        primary: {
          label: "Latência Média",
          color: "#a78bfa",
          format: (v: number) => `${v.toFixed(2)} ms`,
        },
        secondary: undefined,
        minY: 0,
        maxY: undefined,
        minAutoMax: 5,
        warningThreshold: undefined,
        emptyMessage: "Inicializando contadores PDH de latência...",
      };
    }
    return {
      title: "Taxa de Leitura e Escrita dos Discos",
      points: mapPts((s) => ({
        value: s.diskReadMbps ?? null,
        secondary: s.diskWriteMbps ?? null,
        extra: `Ativo ${s.diskActivePercent != null ? `${s.diskActivePercent.toFixed(1)}%` : "--"} · Latência ${s.diskLatencyMs != null ? `${s.diskLatencyMs.toFixed(2)}ms` : "--"}`,
      })),
      primary: {
        label: "Leitura",
        color: "#34d399",
        format: (v: number) => fmtSpeedMbps(v),
      },
      secondary: {
        label: "Escrita",
        color: "#fbbf24",
        format: (v: number) => fmtSpeedMbps(v),
      },
      minY: 0,
      maxY: undefined,
      minAutoMax: 10,
      warningThreshold: undefined,
      emptyMessage: "Inicializando contadores PDH de leitura/escrita...",
    };
  }, [kind, cpuLens, gpuLens, ramLens, diskLens, history, latest, hardware, gpu0, hasGpuPower]);

  // RAM composition bar segments
  const ramSegments = useMemo(() => {
    if (!latest || latest.ramTotalMb <= 0) return null;
    const total = latest.ramTotalMb;
    const kernelMb = latest.ramPagedPoolMb + latest.ramNonpagedPoolMb;
    const activeAppMb = Math.max(0, latest.ramUsedMb - kernelMb);
    const cacheStandbyMb = Math.min(latest.ramAvailableMb, latest.ramCacheMb);
    const freeMb = Math.max(0, latest.ramAvailableMb - cacheStandbyMb);
    return {
      activePct: (activeAppMb / total) * 100,
      kernelPct: (kernelMb / total) * 100,
      cachePct: (cacheStandbyMb / total) * 100,
      freePct: (freeMb / total) * 100,
      activeGb: fmtGb(activeAppMb),
      kernelGb: fmtGb(kernelMb),
      cacheGb: fmtGb(cacheStandbyMb),
      freeGb: fmtGb(freeMb),
    };
  }, [latest]);

  const headerTitle = useMemo(() => {
    if (kind === "cpu") return hardware?.cpuName ?? "Processador";
    if (kind === "gpu") return gpu0?.name ?? "Placa de Vídeo";
    if (kind === "ram") {
      const parts = [
        hardware ? `${hardware.ramTotalGb} GB` : null,
        hardware?.ramType ?? null,
        hardware?.ramSpeedMhz ? `${hardware.ramSpeedMhz} MT/s` : null,
      ].filter(Boolean);
      return `Memória RAM${parts.length > 0 ? ` · ${parts.join(" ")}` : ""}`;
    }
    const count = hardware?.disks?.length ?? 0;
    return `Armazenamento & I/O${count > 0 ? ` · ${count} unidade${count > 1 ? "s" : ""}` : ""}`;
  }, [kind, hardware, gpu0]);

  const HeaderIcon =
    kind === "cpu" ? Cpu : kind === "gpu" ? Monitor : kind === "ram" ? MemoryStick : HardDrive;

  const lensButtons: { id: string; label: string; active: boolean; onSelect: () => void }[] =
    kind === "cpu"
      ? [
          { id: "usage", label: "Uso & Kernel", active: cpuLens === "usage", onSelect: () => setCpuLens("usage") },
          { id: "clock", label: "Clock (GHz)", active: cpuLens === "clock", onSelect: () => setCpuLens("clock") },
          {
            id: "temp",
            label: hasCpuTemp ? "Temperatura" : "Temp (ACPI)",
            active: cpuLens === "temp",
            onSelect: () => setCpuLens("temp"),
          },
        ]
      : kind === "gpu"
        ? [
            { id: "usage", label: "Uso & Memória", active: gpuLens === "usage", onSelect: () => setGpuLens("usage") },
            { id: "thermal", label: "Temp & Fan", active: gpuLens === "thermal", onSelect: () => setGpuLens("thermal") },
            { id: "vram", label: "VRAM (GB)", active: gpuLens === "vram", onSelect: () => setGpuLens("vram") },
            {
              id: "power",
              label: hasGpuPower ? "Energia (W)" : "Clock (MHz)",
              active: gpuLens === "power",
              onSelect: () => setGpuLens("power"),
            },
          ]
        : kind === "ram"
          ? [
              { id: "usage", label: "Uso & Commit %", active: ramLens === "usage", onSelect: () => setRamLens("usage") },
              { id: "breakdown", label: "Uso vs Cache (GB)", active: ramLens === "breakdown", onSelect: () => setRamLens("breakdown") },
              { id: "commit", label: "Commit (GB)", active: ramLens === "commit", onSelect: () => setRamLens("commit") },
            ]
          : [
              { id: "throughput", label: "Leitura & Escrita", active: diskLens === "throughput", onSelect: () => setDiskLens("throughput") },
              { id: "active", label: "Atividade (%)", active: diskLens === "active", onSelect: () => setDiskLens("active") },
              { id: "latency", label: "Latência (ms)", active: diskLens === "latency", onSelect: () => setDiskLens("latency") },
            ];

  const innerContent = (
    <div className="space-y-4">
      {/* Top Bar: Title + Live Badge + Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] pb-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-7 h-7 rounded-lg bg-white/[0.08] border border-white/[0.12] flex items-center justify-center shrink-0">
            <HeaderIcon className="w-3.5 h-3.5 text-white" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-[13.5px] font-semibold tracking-[-0.015em] text-white truncate">
                {headerTitle}
              </h3>
              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-white/[0.06] border border-white/[0.1] text-[9.5px] font-mono-code text-zinc-300 shrink-0">
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    paused
                      ? "bg-zinc-500"
                      : "bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.85)]"
                  }`}
                />
                {paused ? "PAUSADO" : "AO VIVO · 1s"}
              </span>
            </div>
            <div className="text-[10.5px] font-mono-code text-zinc-500 mt-0.5 tabular-nums">
              Passe o mouse no gráfico para inspecionar cada segundo · {history.length} amostra
              {history.length === 1 ? "" : "s"}
            </div>
          </div>
        </div>

        {/* Right Controls: Time Range, Pause, Reset, Close */}
        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          <div
            role="group"
            aria-label="Janela de tempo do gráfico"
            className="inline-flex items-center rounded-lg bg-[#060608] border border-white/[0.09] p-0.5"
          >
            {WINDOWS.map((w) => (
              <button
                key={w.secs}
                type="button"
                onClick={() => setWindowSecs(w.secs)}
                aria-pressed={windowSecs === w.secs}
                className={`px-2 py-1 rounded-md text-[10.5px] font-mono-code transition-colors cursor-pointer ${
                  windowSecs === w.secs
                    ? "bg-white text-black font-semibold"
                    : "text-zinc-400 hover:text-white"
                }`}
              >
                {w.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={togglePaused}
            title={paused ? "Retomar coleta ao vivo" : "Pausar gráfico"}
            aria-label={paused ? "Retomar coleta ao vivo" : "Pausar gráfico"}
            className="btn-mono-secondary inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium cursor-pointer"
          >
            {paused ? <Play className="w-3 h-3" /> : <Pause className="w-3 h-3" />}
            <span className="hidden sm:inline">{paused ? "Retomar" : "Pausar"}</span>
          </button>

          <button
            type="button"
            onClick={clearHistory}
            title="Limpar histórico do gráfico"
            aria-label="Limpar histórico do gráfico"
            className="btn-mono-secondary p-1.5 rounded-lg text-zinc-400 hover:text-white cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={onClose}
            title="Fechar painel de métricas"
            aria-label="Fechar painel de métricas"
            className="p-1.5 rounded-lg text-zinc-500 hover:text-white hover:bg-white/[0.08] transition-colors cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Lens Switcher + Optional Quick Resource Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          role="tablist"
          aria-label="Métrica exibida no gráfico"
          className="flex flex-wrap items-center gap-1.5"
        >
          {lensButtons.map((btn) => (
            <button
              key={btn.id}
              type="button"
              role="tab"
              aria-selected={btn.active}
              onClick={btn.onSelect}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-medium transition-all cursor-pointer border ${
                btn.active
                  ? "bg-white/[0.12] text-white border-white/30 shadow-[0_0_16px_rgba(255,255,255,0.06)]"
                  : "bg-white/[0.025] text-zinc-400 border-white/[0.07] hover:text-zinc-200 hover:border-white/[0.16]"
              }`}
            >
              {btn.label}
            </button>
          ))}
        </div>

        {onSwitchKind && (
          <div className="hidden md:flex items-center gap-1 rounded-lg bg-[#060608] border border-white/[0.07] p-0.5">
            {KIND_TABS.map((t) => {
              const Icon = t.icon;
              const active = t.id === kind;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => onSwitchKind(t.id)}
                  className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[10.5px] font-mono-code transition-colors cursor-pointer ${
                    active
                      ? "bg-white/[0.12] text-white"
                      : "text-zinc-500 hover:text-zinc-200"
                  }`}
                >
                  <Icon className="w-3 h-3" />
                  {t.label}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Main Interactive Time-Series Chart */}
      <TelemetryAreaChart
        title={chartSpec.title}
        points={chartSpec.points}
        primary={chartSpec.primary}
        secondary={chartSpec.secondary}
        minY={chartSpec.minY}
        maxY={chartSpec.maxY}
        minAutoMax={chartSpec.minAutoMax}
        warningThreshold={chartSpec.warningThreshold}
        windowSecs={windowSecs}
        paused={paused}
        height={186}
        emptyMessage={chartSpec.emptyMessage}
      />

      {/* ================== CPU DEEP DIVE ================== */}
      {kind === "cpu" && (
        <div className="space-y-3.5 pt-1">
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
            <StatTile
              icon={Activity}
              label="Uso Total"
              value={latest ? `${latest.cpuPercent.toFixed(1)}%` : "--"}
              sub={
                latest
                  ? `Usr ${latest.cpuUserPercent.toFixed(0)}% · Sys ${latest.cpuKernelPercent.toFixed(0)}%`
                  : undefined
              }
              accent={(latest?.cpuPercent ?? 0) >= 85}
            />
            <StatTile
              icon={Gauge}
              label="Clock Atual"
              value={latest?.cpuFreqMhz ? `${(latest.cpuFreqMhz / 1000).toFixed(2)} GHz` : "--"}
              sub={
                latest?.cpuAvgFreqMhz
                  ? `Méd ${(latest.cpuAvgFreqMhz / 1000).toFixed(2)} GHz`
                  : hardware?.cpuBaseMhz
                    ? `Base ${(hardware.cpuBaseMhz / 1000).toFixed(2)} GHz`
                    : undefined
              }
            />
            <StatTile
              icon={Thermometer}
              label="Temperatura"
              value={latest?.cpuTempC != null ? `${latest.cpuTempC.toFixed(0)}°C` : "N/D"}
              sub={latest && latest.cpuTempC == null ? "ACPI restrito" : "Sensor ativo"}
              accent={(latest?.cpuTempC ?? 0) >= 85}
            />
            <StatTile
              label="Processos"
              value={latest ? String(latest.processCount) : "--"}
              sub={latest ? `${latest.threadCount.toLocaleString("pt-BR")} threads` : undefined}
            />
            <StatTile
              label="Handles"
              value={latest ? latest.handleCount.toLocaleString("pt-BR") : "--"}
              sub="Kernel Win32"
            />
            <StatTile
              label="Tempo Ligado"
              value={latest ? fmtUptime(latest.uptimeSecs) : "--"}
              sub="Desde último boot"
            />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
            {/* Live Per-Thread Core Load Matrix */}
            {latest && latest.cpuCoresPercent.length > 0 && (
              <div className="lg:col-span-7 rounded-xl bg-[#060608] border border-white/[0.07] p-3.5 space-y-2.5">
                <div className="flex items-center justify-between text-[10.5px] font-mono-code">
                  <span className="uppercase tracking-[0.12em] text-zinc-400 flex items-center gap-1.5">
                    <Layers className="w-3.5 h-3.5 text-zinc-400" />
                    Carga por Thread ({latest.cpuCoresPercent.length} lógicos)
                  </span>
                  <span className="text-zinc-500 tabular-nums">
                    Pico:{" "}
                    <strong className="text-zinc-200">
                      {Math.max(...latest.cpuCoresPercent).toFixed(0)}%
                    </strong>
                  </span>
                </div>
                <div className="grid grid-cols-4 sm:grid-cols-6 gap-2">
                  {latest.cpuCoresPercent.map((pct, i) => {
                    const hot = pct >= 80;
                    const warm = pct >= 45 && pct < 80;
                    return (
                      <div
                        key={i}
                        className="rounded-md bg-white/[0.025] border border-white/[0.06] px-2 py-1.5 space-y-1"
                      >
                        <div className="flex items-center justify-between text-[9.5px] font-mono-code tabular-nums">
                          <span className="text-zinc-500">T{i}</span>
                          <span className={hot ? "text-amber-300 font-semibold" : "text-zinc-200"}>
                            {pct.toFixed(0)}%
                          </span>
                        </div>
                        <div className="h-1.5 rounded-full bg-white/[0.07] overflow-hidden">
                          <div
                            className="h-full rounded-full transition-all duration-300"
                            style={{
                              width: `${Math.min(100, Math.max(2, pct))}%`,
                              backgroundColor: hot ? "#fbbf24" : warm ? "#38bdf8" : "rgba(255,255,255,0.82)",
                            }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Static CPU Architecture & Cache Sheet */}
            <div
              className={`${
                latest && latest.cpuCoresPercent.length > 0 ? "lg:col-span-5" : "lg:col-span-12"
              } rounded-xl bg-[#060608] border border-white/[0.07] p-3.5`}
            >
              <div className="text-[10.5px] font-mono-code uppercase tracking-[0.12em] text-zinc-400 mb-2 flex items-center gap-1.5">
                <Cpu className="w-3.5 h-3.5 text-zinc-400" />
                Especificações da CPU
              </div>
              <div>
                <SpecRow
                  label="Núcleos / Threads"
                  value={hardware ? `${hardware.cpuCores} físicos / ${hardware.cpuThreads} lógicos` : "—"}
                />
                <SpecRow label="Socket" value={hardware?.cpuSocket ?? "—"} />
                <SpecRow
                  label="Clock Base / Máx"
                  value={
                    hardware?.cpuBaseMhz || latest?.cpuMaxMhz
                      ? `${hardware?.cpuBaseMhz ? `${(hardware.cpuBaseMhz / 1000).toFixed(2)} GHz` : "—"} / ${latest?.cpuMaxMhz ? `${(latest.cpuMaxMhz / 1000).toFixed(2)} GHz` : "—"}`
                      : "—"
                  }
                />
                <SpecRow
                  label="Cache L2 / L3"
                  value={`${fmtCacheKb(hardware?.cpuL2Kb)} / ${fmtCacheKb(hardware?.cpuL3Kb)}`}
                />
                <SpecRow
                  label="Virtualização (VT-x / SVM)"
                  value={
                    hardware?.cpuVirtualization == null
                      ? "—"
                      : hardware.cpuVirtualization
                        ? "Ativada"
                        : "Desativada"
                  }
                />
                <SpecRow label="Arquitetura" value={hardware?.cpuArchitecture ?? "x64"} />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ================== GPU DEEP DIVE ================== */}
      {kind === "gpu" && (
        <div className="space-y-3.5 pt-1">
          {/* Top Visual Gauges: VRAM, Power TDP, Thermal */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
            <GaugeBar
              label="Memória VRAM"
              valueText={
                latest?.vramUsedMb != null && latest?.vramTotalMb != null
                  ? `${fmtGb(latest.vramUsedMb)} / ${fmtGb(latest.vramTotalMb)} GB`
                  : gpu0?.vramGb
                    ? `${gpu0.vramGb} GB total`
                    : "--"
              }
              percent={
                latest?.vramUsedMb != null && latest?.vramTotalMb
                  ? (latest.vramUsedMb / latest.vramTotalMb) * 100
                  : 0
              }
              color="#a78bfa"
              sub={
                latest?.vramUsedMb != null && latest?.vramTotalMb
                  ? `${Math.round((latest.vramUsedMb / latest.vramTotalMb) * 100)}% alocado · ${fmtGb(Math.max(0, latest.vramTotalMb - latest.vramUsedMb))} GB livres`
                  : undefined
              }
            />
            <GaugeBar
              label={latest?.gpuPowerW != null ? "Energia / TDP" : "Clock & TDP"}
              valueText={
                latest?.gpuPowerW != null
                  ? `${latest.gpuPowerW.toFixed(1)} W${latest.gpuPowerLimitW ? ` / ${Math.round(latest.gpuPowerLimitW)} W` : ""}`
                  : latest?.gpuCoreMhz
                    ? `${latest.gpuCoreMhz} MHz${latest.gpuPowerLimitW ? ` · TDP ${Math.round(latest.gpuPowerLimitW)}W` : ""}`
                    : latest?.gpuPowerLimitW
                      ? `TDP ${Math.round(latest.gpuPowerLimitW)} W`
                      : "N/D"
              }
              percent={
                latest?.gpuPowerW != null && latest?.gpuPowerLimitW
                  ? (latest.gpuPowerW / latest.gpuPowerLimitW) * 100
                  : latest?.gpuCoreMhz
                    ? (latest.gpuCoreMhz / 2600) * 100
                    : 0
              }
              color="#34d399"
              sub={
                latest?.gpuPstate
                  ? `Estado ${latest.gpuPstate}${latest.gpuPcieGen && latest.gpuPcieWidth ? ` · PCIe ${latest.gpuPcieGen}.0 ×${latest.gpuPcieWidth}` : ""}`
                  : latest?.gpuPcieGen && latest?.gpuPcieWidth
                    ? `Link PCIe ${latest.gpuPcieGen}.0 ×${latest.gpuPcieWidth}`
                    : "Sensor NVML"
              }
            />
            <GaugeBar
              label="Margem Térmica"
              valueText={
                latest?.gpuTempC != null
                  ? `${latest.gpuTempC}°C${latest.gpuTempLimitC ? ` / ${latest.gpuTempLimitC}°C` : ""}`
                  : "--"
              }
              percent={
                latest?.gpuTempC != null
                  ? (latest.gpuTempC / (latest.gpuTempLimitC ?? 90)) * 100
                  : 0
              }
              color={(latest?.gpuTempC ?? 0) >= 80 ? "#fbbf24" : "#38bdf8"}
              sub={
                latest?.gpuFanRpm != null || latest?.gpuFanPercent != null
                  ? `Ventoinha: ${latest?.gpuFanPercent != null ? `${latest.gpuFanPercent}%` : ""}${latest?.gpuFanRpm != null ? ` (${latest.gpuFanRpm} RPM)` : ""}`.trim()
                  : "Resfriamento automático"
              }
            />
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
            <StatTile
              icon={Activity}
              label="Uso Núcleo"
              value={latest?.gpuPercent != null ? `${latest.gpuPercent}%` : "--"}
              sub="Motor 3D"
            />
            <StatTile
              label="Controlador Mem."
              value={latest?.gpuMemUtilPercent != null ? `${latest.gpuMemUtilPercent}%` : "--"}
              sub="Largura de banda"
            />
            <StatTile
              label="Vídeo / NVENC"
              value={latest?.gpuVideoPercent != null ? `${latest.gpuVideoPercent}%` : "--"}
              sub="Encode / Decode"
            />
            <StatTile
              icon={Zap}
              label="Clock GPU"
              value={latest?.gpuCoreMhz ? `${latest.gpuCoreMhz} MHz` : "--"}
              sub="Núcleo gráfico"
            />
            <StatTile
              label="Clock VRAM"
              value={latest?.gpuMemMhz ? `${latest.gpuMemMhz} MHz` : "--"}
              sub="Memória vídeo"
            />
            <StatTile
              icon={Fan}
              label="Ventoinha"
              value={
                latest?.gpuFanRpm != null
                  ? `${latest.gpuFanRpm} RPM`
                  : latest?.gpuFanPercent != null
                    ? `${latest.gpuFanPercent}%`
                    : "--"
              }
              sub={latest?.gpuFanPercent != null ? `${latest.gpuFanPercent}% rotação` : undefined}
            />
          </div>

          <div className="rounded-xl bg-[#060608] border border-white/[0.07] p-3.5 grid grid-cols-1 md:grid-cols-2 gap-x-6">
            <div>
              <SpecRow label="Modelo / Fabricante" value={`${gpu0?.name ?? "—"} (${gpu0?.vendor ?? "—"})`} />
              <SpecRow
                label="Driver Instalado"
                value={
                  latest?.gpuDriverShort
                    ? `${latest.gpuDriverShort} (${gpu0?.driverVersion ?? "—"})`
                    : gpu0?.driverVersion ?? "—"
                }
              />
              <SpecRow label="Data do Driver" value={gpu0?.driverDate ?? "—"} />
            </div>
            <div>
              <SpecRow
                label="Saída de Vídeo"
                value={
                  gpu0?.resolution
                    ? `${gpu0.resolution}${gpu0.refreshHz ? ` @ ${gpu0.refreshHz} Hz` : ""}`
                    : "—"
                }
              />
              <SpecRow
                label="Interface PCIe"
                value={
                  latest?.gpuPcieGen && latest?.gpuPcieWidth
                    ? `PCIe Gen ${latest.gpuPcieGen}.0 ×${latest.gpuPcieWidth}${latest.gpuPstate ? ` · ${latest.gpuPstate}` : ""}`
                    : gpu0?.dacType ?? "—"
                }
              />
              <SpecRow
                label="VRAM Dedicada"
                value={
                  latest?.vramTotalMb
                    ? `${(latest.vramTotalMb / 1024).toFixed(1)} GB (${latest.vramTotalMb} MB)`
                    : gpu0?.vramGb
                      ? `${gpu0.vramGb} GB`
                      : "—"
                }
              />
            </div>
          </div>
        </div>
      )}

      {/* ================== RAM & MOTHERBOARD DEEP DIVE ================== */}
      {kind === "ram" && (
        <div className="space-y-3.5 pt-1">
          {/* Segmented Memory Composition Bar */}
          {ramSegments && (
            <div className="rounded-xl bg-[#060608] border border-white/[0.07] p-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[10.5px] font-mono-code">
                <span className="uppercase tracking-[0.12em] text-zinc-400">
                  Composição da Memória Física
                </span>
                <span className="text-zinc-300 tabular-nums">
                  {latest ? `${fmtGb(latest.ramUsedMb)} / ${fmtGb(latest.ramTotalMb)} GB (${latest.ramPercent.toFixed(1)}%)` : "--"}
                </span>
              </div>
              <div className="h-2.5 rounded-full bg-white/[0.06] overflow-hidden flex gap-[2px]">
                <div
                  className="h-full bg-white transition-all duration-300"
                  style={{ width: `${Math.max(1, ramSegments.activePct)}%` }}
                  title={`Apps em uso: ${ramSegments.activeGb} GB`}
                />
                <div
                  className="h-full bg-sky-400 transition-all duration-300"
                  style={{ width: `${Math.max(0.5, ramSegments.kernelPct)}%` }}
                  title={`Kernel Pools: ${ramSegments.kernelGb} GB`}
                />
                <div
                  className="h-full bg-emerald-400/75 transition-all duration-300"
                  style={{ width: `${Math.max(0.5, ramSegments.cachePct)}%` }}
                  title={`Cache do Sistema: ${ramSegments.cacheGb} GB`}
                />
              </div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[10.5px] font-mono-code text-zinc-400 tabular-nums">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-white" />
                  Ativa <strong className="text-zinc-200">{ramSegments.activeGb} GB</strong>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-sky-400" />
                  Kernel <strong className="text-zinc-200">{ramSegments.kernelGb} GB</strong>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-emerald-400/80" />
                  Cache <strong className="text-zinc-200">{ramSegments.cacheGb} GB</strong>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-white/15" />
                  Livre <strong className="text-zinc-200">{ramSegments.freeGb} GB</strong>
                </span>
              </div>
            </div>
          )}

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
            <StatTile
              label="Em Uso"
              value={latest ? `${fmtGb(latest.ramUsedMb)} GB` : "--"}
              sub={latest ? `${latest.ramPercent.toFixed(1)}% usada` : undefined}
              accent={(latest?.ramPercent ?? 0) >= 85}
            />
            <StatTile
              label="Disponível"
              value={latest ? `${fmtGb(latest.ramAvailableMb)} GB` : "--"}
              sub="Pronta para apps"
            />
            <StatTile
              label="Cache Sistema"
              value={latest ? `${fmtGb(latest.ramCacheMb)} GB` : "--"}
              sub="Standby / Cache"
            />
            <StatTile
              label="Commit"
              value={
                latest
                  ? `${fmtGb(latest.ramCommitUsedMb)}/${Math.round(latest.ramCommitLimitMb / 1024)}G`
                  : "--"
              }
              sub={latest ? `Pico ${fmtGb(latest.ramCommitPeakMb)} GB` : undefined}
            />
            <StatTile
              label="Pools Kernel"
              value={latest ? `${Math.round(latest.ramPagedPoolMb + latest.ramNonpagedPoolMb)} MB` : "--"}
              sub={
                latest
                  ? `Pag ${Math.round(latest.ramPagedPoolMb)} · NP ${Math.round(latest.ramNonpagedPoolMb)}`
                  : undefined
              }
            />
            <StatTile
              label="Pagefile"
              value={
                latest
                  ? `${fmtGb(latest.ramPagefileUsedMb)}/${fmtGb(latest.ramPagefileTotalMb)}G`
                  : "--"
              }
              sub="Memória virtual"
            />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
            {/* Physical DIMM Sticks */}
            <div className="lg:col-span-7 rounded-xl bg-[#060608] border border-white/[0.07] p-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[10.5px] font-mono-code">
                <span className="uppercase tracking-[0.12em] text-zinc-400 flex items-center gap-1.5">
                  <MemoryStick className="w-3.5 h-3.5 text-zinc-400" />
                  Módulos Instalados
                </span>
                <span className="text-zinc-300 tabular-nums">
                  {hardware?.ramSlotsUsed ?? 0}
                  {hardware?.ramSlotsTotal ? ` / ${hardware.ramSlotsTotal}` : ""} slots
                  {hardware?.ramSlotsUsed === 2
                    ? " · Dual Channel"
                    : hardware?.ramSlotsUsed === 4
                      ? " · Quad/Dual"
                      : ""}
                </span>
              </div>

              {hardware?.ramModules && hardware.ramModules.length > 0 ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {hardware.ramModules.map((mod, idx) => (
                    <div
                      key={`${mod.slot}-${idx}`}
                      className="rounded-lg bg-white/[0.025] border border-white/[0.07] p-2.5 space-y-1 font-mono-code"
                    >
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-white font-semibold">
                          {mod.capacityGb} GB {hardware.ramType ?? "RAM"}
                        </span>
                        <span className="text-zinc-400 text-[10px]">
                          {mod.slot}
                        </span>
                      </div>
                      <div className="text-[10.5px] text-zinc-300 tabular-nums">
                        {mod.speedMhz > 0 ? `${mod.speedMhz} MT/s` : "—"}
                        {mod.voltageMv ? ` · ${(mod.voltageMv / 1000).toFixed(2)} V` : ""}
                      </div>
                      <div className="text-[10px] text-zinc-500 truncate" title={`${mod.manufacturer} ${mod.partNumber}`}>
                        {mod.partNumber !== "—" ? mod.partNumber : mod.manufacturer}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="text-xs text-zinc-500 py-2">
                  Detalhes individuais dos pentes SMBIOS indisponíveis.
                </div>
              )}
            </div>

            {/* Motherboard, BIOS & Network */}
            <div className="lg:col-span-5 rounded-xl bg-[#060608] border border-white/[0.07] p-3.5">
              <div className="text-[10.5px] font-mono-code uppercase tracking-[0.12em] text-zinc-400 mb-2 flex items-center gap-1.5">
                <Network className="w-3.5 h-3.5 text-zinc-400" />
                Placa-Mãe, BIOS & Rede
              </div>
              <div>
                <SpecRow label="Placa-mãe" value={hardware?.motherboardModel ?? "—"} />
                <SpecRow label="Fabricante" value={hardware?.motherboardVendor ?? "—"} />
                <SpecRow
                  label="BIOS"
                  value={
                    hardware?.biosVersion
                      ? `${hardware.biosVersion}${hardware.biosDate ? ` (${hardware.biosDate})` : ""}`
                      : "—"
                  }
                />
                <SpecRow
                  label="Capacidade Máx."
                  value={hardware?.ramMaxGb ? `${hardware.ramMaxGb} GB` : "—"}
                />
                <SpecRow
                  label="Rede Ativa"
                  value={
                    hardware?.networkAdapter
                      ? `${hardware.networkLinkSpeed ? `${hardware.networkLinkSpeed} · ` : ""}${hardware.networkAdapter}`
                      : "—"
                  }
                />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ================== DISKS & SMART DEEP DIVE ================== */}
      {kind === "disks" && (
        <div className="space-y-3.5 pt-1">
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
            <StatTile
              icon={Activity}
              label="Atividade"
              value={latest?.diskActivePercent != null ? `${latest.diskActivePercent.toFixed(1)}%` : "--"}
              sub="Uso I/O global"
              accent={(latest?.diskActivePercent ?? 0) >= 90}
            />
            <StatTile
              label="Leitura"
              value={fmtSpeedMbps(latest?.diskReadMbps)}
              sub="Tempo real"
            />
            <StatTile
              label="Escrita"
              value={fmtSpeedMbps(latest?.diskWriteMbps)}
              sub="Tempo real"
            />
            <StatTile
              label="Latência Média"
              value={latest?.diskLatencyMs != null ? `${latest.diskLatencyMs.toFixed(2)} ms` : "--"}
              sub="Tempo de resposta"
            />
            <StatTile
              label="Fila de I/O"
              value={latest?.diskQueueLength != null ? latest.diskQueueLength.toFixed(2) : "--"}
              sub="Requisições ativas"
            />
          </div>

          {hardware && hardware.disks.length > 0 && (
            <div className="space-y-3">
              {onOpenDiskHealth && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white/[0.03] border border-white/[0.08] px-3.5 py-2.5">
                  <div className="flex items-center gap-2 text-xs text-zinc-300">
                    <HeartPulse className="w-4 h-4 text-sky-300 shrink-0" />
                    <span>
                      Inspecione todos os sensores S.M.A.R.T., ciclos, horas executadas, saúde % e alertas estilo CrystalDiskInfo.
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={onOpenDiskHealth}
                    className="btn-mono-primary px-3 py-1.5 rounded-lg text-[11px] shrink-0 cursor-pointer"
                  >
                    Abrir S.M.A.R.T. completo
                  </button>
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {hardware.disks.map((d) => {
                  const usedGb = Math.max(0, d.totalGb - d.freeGb);
                  const usedPct = d.totalGb > 0 ? Math.round((usedGb / d.totalGb) * 100) : 0;
                  const health = translateHealth(d.healthStatus);
                  const sensorIssues = (d.badSensorCount ?? 0) + (d.cautionSensorCount ?? 0);
                  const hasBad = (d.badSensorCount ?? 0) > 0;
                  const healthDisplayPct =
                    d.healthPercent != null
                      ? d.healthPercent
                      : d.wearPercent != null
                        ? Math.max(0, 100 - d.wearPercent)
                        : null;
                  return (
                    <div
                      key={d.drive}
                      className="rounded-xl bg-[#060608] border border-white/[0.07] p-3.5 space-y-2.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-sm font-semibold font-mono-code text-white">
                              {d.drive}
                            </span>
                            <span className="text-xs text-zinc-400 truncate">{d.label}</span>
                            {d.busType && (
                              <span className="px-1.5 py-0.5 rounded bg-white/[0.08] border border-white/[0.12] text-[9.5px] font-mono-code text-zinc-200">
                                {d.busType}
                              </span>
                            )}
                            {d.mediaType && (
                              <span className="px-1.5 py-0.5 rounded bg-white/[0.04] border border-white/[0.08] text-[9.5px] font-mono-code text-zinc-400">
                                {d.mediaType}
                              </span>
                            )}
                          </div>
                          {d.model && (
                            <div className="text-[11px] font-mono-code text-zinc-500 mt-0.5 truncate" title={d.model}>
                              {d.model}
                              {d.fileSystem ? ` · ${d.fileSystem}` : ""}
                              {d.partitionStyle ? ` · ${d.partitionStyle}` : ""}
                            </div>
                          )}
                        </div>

                        {(d.healthStatus || healthDisplayPct != null) && (
                          <span
                            className={`shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-mono-code border tabular-nums ${
                              hasBad
                                ? "bg-rose-500/15 text-rose-300 border-rose-400/35"
                                : health.healthy && sensorIssues === 0
                                  ? "bg-emerald-500/10 text-emerald-300 border-emerald-400/25"
                                  : "bg-amber-500/10 text-amber-300 border-amber-400/30"
                            }`}
                          >
                            {health.healthy && sensorIssues === 0 ? (
                              <ShieldCheck className="w-3 h-3" />
                            ) : (
                              <HeartPulse className="w-3 h-3" />
                            )}
                            {health.label}
                            {healthDisplayPct != null ? ` · ${healthDisplayPct}%` : ""}
                          </span>
                        )}
                      </div>

                      <div className="space-y-1.5">
                        <div className="h-1.5 rounded-full bg-white/[0.08] overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all duration-500 ${
                              usedPct >= 90 ? "bg-amber-300" : "bg-white/90"
                            }`}
                            style={{ width: `${Math.min(100, usedPct)}%` }}
                          />
                        </div>
                        <div className="flex items-center justify-between text-[11px] font-mono-code text-zinc-400 tabular-nums">
                          <span>
                            Usado: <strong className="text-zinc-200">{usedGb.toFixed(1)} GB</strong> ({usedPct}%)
                          </span>
                          <span>
                            Livre: <strong className="text-white">{d.freeGb.toFixed(1)}</strong> / {d.totalGb.toFixed(1)} GB
                          </span>
                        </div>
                      </div>

                      {(d.temperatureC != null ||
                        d.powerOnHours != null ||
                        d.powerOnCount != null ||
                        healthDisplayPct != null ||
                        sensorIssues > 0) && (
                        <div className="pt-2 border-t border-white/[0.06] flex flex-wrap items-center gap-x-4 gap-y-1 text-[10.5px] font-mono-code text-zinc-400 tabular-nums">
                          {healthDisplayPct != null && (
                            <span>
                              Saúde: <strong className="text-zinc-200">{healthDisplayPct}%</strong>
                            </span>
                          )}
                          {d.powerOnCount != null && (
                            <span>
                              Ciclos: <strong className="text-zinc-200">{d.powerOnCount.toLocaleString("pt-BR")}</strong>
                            </span>
                          )}
                          {d.powerOnHours != null && (
                            <span>
                              Horas: <strong className="text-zinc-200">{fmtHours(d.powerOnHours)}</strong>
                            </span>
                          )}
                          {d.temperatureC != null && (
                            <span className="inline-flex items-center gap-1">
                              <Flame className="w-3 h-3 text-amber-300/80" />
                              Temp: <strong className="text-zinc-200">{d.temperatureC}°C</strong>
                            </span>
                          )}
                          {sensorIssues > 0 && (
                            <span className={hasBad ? "text-rose-300 font-semibold" : "text-amber-300 font-semibold"}>
                              {sensorIssues} sensor{sensorIssues > 1 ? "es" : ""} com alerta
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );

  if (embedded) {
    return (
      <div className="rounded-xl bg-[#070709] border border-white/[0.11] p-4 animate-view-enter">
        {innerContent}
      </div>
    );
  }

  return (
    <SpotlightCard active className="rounded-xl p-4 sm:p-5 animate-view-enter">
      {innerContent}
    </SpotlightCard>
  );
}
