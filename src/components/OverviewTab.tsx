import {
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronUp,
  Cpu,
  Download,
  ExternalLink,
  HardDrive,
  MemoryStick,
  Monitor,
  RefreshCw,
  Usb,
  WandSparkles,
} from "lucide-react";
import { useMemo, useState, type KeyboardEvent } from "react";
import { usePerfMonitor } from "../lib/perfMonitorContext";
import { openExternalUrl } from "../lib/tauriBridge";
import type { AppItem, DriverRecommendation, HardwareInfo } from "../types";
import { MetricInspectorPanel, type MetricKind } from "./MetricInspectorPanel";
import { SpotlightCard } from "./SpotlightCard";
import { TabEyebrow } from "./TabEyebrow";
import { MiniSparkline } from "./TelemetryChart";

interface OverviewTabProps {
  hardware: HardwareInfo | null;
  loadingHardware: boolean;
  onRescanHardware: () => void;
  onInstallApp: (item: AppItem) => void;
  onRunPreset: (presetId: "essential" | "gamer" | "dev") => void;
  onOpenPostFormat?: () => void;
  onOpenDiskHealth?: () => void;
  installedIds: Set<string>;
  isBusy: boolean;
}

function fmtSpeedCompact(v?: number | null): string {
  if (v == null || !Number.isFinite(v)) return "--";
  if (v >= 1000) return `${(v / 1024).toFixed(1)} GB/s`;
  if (v >= 10) return `${v.toFixed(0)} MB/s`;
  return `${v.toFixed(1)} MB/s`;
}

export function OverviewTab({
  hardware,
  loadingHardware,
  onRescanHardware,
  onInstallApp,
  onRunPreset,
  onOpenPostFormat,
  onOpenDiskHealth,
  installedIds,
  isBusy,
}: OverviewTabProps) {
  const [selectedMetric, setSelectedMetric] = useState<MetricKind | null>(null);
  const [expandedBrand, setExpandedBrand] = useState<string | null>(null);
  const { latest: livePerf, history } = usePerfMonitor();

  const toggleMetric = (kind: MetricKind) => {
    setSelectedMetric((cur) => (cur === kind ? null : kind));
  };

  const handleCardKeyDown = (kind: MetricKind) => (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Enter") {
      toggleMetric(kind);
    } else if (e.key === " ") {
      e.preventDefault();
    }
  };

  const handleCardKeyUp = (kind: MetricKind) => (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === " ") {
      toggleMetric(kind);
    }
  };

  const sparkSeries = useMemo(
    () => ({
      cpu: history.map((h) => h.cpuPercent),
      gpu: history.map((h) => h.gpuPercent),
      ram: history.map((h) => h.ramPercent),
      disk: history.map((h) =>
        h.diskReadMbps != null || h.diskWriteMbps != null
          ? (h.diskReadMbps ?? 0) + (h.diskWriteMbps ?? 0)
          : h.diskActivePercent
      ),
    }),
    [history]
  );

  // Deduplicate noisy USB audio/HID endpoints by brand, preserving full list for click inspection
  const groupedPeripherals = useMemo(() => {
    if (!hardware) return [];
    const map = new Map<
      string,
      { brand: string; sample: string; count: number; items: { name: string; category: string }[] }
    >();
    for (const p of hardware.peripherals) {
      const existing = map.get(p.brand);
      if (existing) {
        existing.count += 1;
        existing.items.push({ name: p.deviceName, category: p.category });
      } else {
        map.set(p.brand, {
          brand: p.brand,
          sample: p.deviceName,
          count: 1,
          items: [{ name: p.deviceName, category: p.category }],
        });
      }
    }
    return Array.from(map.values());
  }, [hardware]);

  const expandedPeripheralGroup = useMemo(
    () => groupedPeripherals.find((g) => g.brand === expandedBrand) ?? null,
    [groupedPeripherals, expandedBrand]
  );

  const handleInstallRec = (rec: DriverRecommendation) => {
    if (rec.sourceType === "url_page" && rec.url) {
      openExternalUrl(rec.url);
      return;
    }
    const appItem: AppItem = {
      id: rec.id,
      name: rec.name,
      description: rec.reason,
      category: "Drivers & Hardware",
      sourceType: rec.sourceType === "url_page" ? "direct" : rec.sourceType,
      wingetId: rec.wingetId,
      githubRepo: rec.githubRepo,
      assetPattern: rec.assetPattern,
      directUrl: rec.url,
      tags: ["hardware"],
    };
    onInstallApp(appItem);
  };

  const gpu0 = hardware?.gpus[0];
  const cpuL3Label =
    hardware?.cpuL3Kb && hardware.cpuL3Kb >= 1024
      ? `${Math.round(hardware.cpuL3Kb / 1024)}MB L3`
      : null;

  return (
    <div className="space-y-7 pb-10 animate-view-enter">
      {/* Minimal Editorial Header */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-white/[0.07] pb-5">
        <div className="space-y-1">
          <TabEyebrow tab="overview" />
          <h1 className="text-2xl font-semibold tracking-[-0.03em] text-white">
            Diagnóstico do PC & Drivers
          </h1>
          <p className="text-[13px] text-zinc-400">
            Leitura local de CPU, GPU, placa-mãe, discos e periféricos. Clique em qualquer componente para abrir o gráfico ao vivo e detalhes completos.
          </p>
        </div>

        <button
          onClick={onRescanHardware}
          disabled={loadingHardware}
          className="btn-mono-secondary flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-medium cursor-pointer disabled:opacity-40"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loadingHardware ? "animate-spin" : ""}`} />
          Reescanear
        </button>
      </div>

      {/* Hardware Bento Grid */}
      {loadingHardware && !hardware ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
          {[1, 2, 3, 4].map((n) => (
            <div key={n} className="mono-card rounded-xl p-4 h-40 animate-pulse" />
          ))}
        </div>
      ) : hardware ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
          {/* CPU */}
          <SpotlightCard
            role="button"
            tabIndex={0}
            aria-expanded={selectedMetric === "cpu"}
            aria-label={`CPU ${hardware.cpuName}. Clique para ver gráfico e detalhes.`}
            active={selectedMetric === "cpu"}
            onClick={() => toggleMetric("cpu")}
            onKeyDown={handleCardKeyDown("cpu")}
            onKeyUp={handleCardKeyUp("cpu")}
            className="rounded-xl p-4 flex flex-col justify-between gap-3 cursor-pointer focus-visible:outline-2 focus-visible:outline-white/75 focus-visible:outline-offset-2"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-mono-code uppercase tracking-[0.14em] text-zinc-500 flex items-center gap-1.5">
                <Cpu className="w-3.5 h-3.5 text-zinc-400" />
                CPU
              </span>
              <div className="flex items-center gap-1.5">
                {livePerf && (
                  <span className="text-[11px] font-mono-code font-semibold text-white tabular-nums">
                    {livePerf.cpuPercent.toFixed(0)}%
                  </span>
                )}
                <span className="text-[10px] font-mono-code text-zinc-400 px-1.5 py-0.5 rounded bg-white/[0.05] border border-white/[0.07]">
                  {hardware.cpuSocket ? `${hardware.cpuVendor} · ${hardware.cpuSocket}` : hardware.cpuVendor}
                </span>
              </div>
            </div>

            <div className="space-y-2">
              <div className="text-[13.5px] font-semibold tracking-[-0.015em] text-white leading-snug line-clamp-2">
                {hardware.cpuName}
              </div>
              <MiniSparkline values={sparkSeries.cpu} color="#ffffff" minY={0} maxY={100} height={24} />
            </div>

            <div className="text-[11px] font-mono-code text-zinc-500 tabular-nums flex items-center justify-between gap-2">
              <span className="truncate">
                {hardware.cpuCores}C/{hardware.cpuThreads}T
                {cpuL3Label ? ` · ${cpuL3Label}` : ""}
                {livePerf?.cpuFreqMhz ? ` · ${(livePerf.cpuFreqMhz / 1000).toFixed(2)}GHz` : ""}
              </span>
              <span className={`text-[10px] shrink-0 inline-flex items-center gap-0.5 ${selectedMetric === "cpu" ? "text-white" : "text-zinc-500"}`}>
                gráfico {selectedMetric === "cpu" ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
              </span>
            </div>
          </SpotlightCard>

          {/* GPU */}
          <SpotlightCard
            role="button"
            tabIndex={0}
            aria-expanded={selectedMetric === "gpu"}
            aria-label={`GPU ${gpu0?.name ?? "Placa de vídeo"}. Clique para ver gráfico e detalhes.`}
            active={selectedMetric === "gpu"}
            onClick={() => toggleMetric("gpu")}
            onKeyDown={handleCardKeyDown("gpu")}
            onKeyUp={handleCardKeyUp("gpu")}
            className="rounded-xl p-4 flex flex-col justify-between gap-3 cursor-pointer focus-visible:outline-2 focus-visible:outline-white/75 focus-visible:outline-offset-2"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-mono-code uppercase tracking-[0.14em] text-zinc-500 flex items-center gap-1.5">
                <Monitor className="w-3.5 h-3.5 text-zinc-400" />
                GPU
              </span>
              <div className="flex items-center gap-1.5">
                {livePerf?.gpuPercent != null && (
                  <span className="text-[11px] font-mono-code font-semibold text-white tabular-nums">
                    {livePerf.gpuPercent}%
                  </span>
                )}
                <span className="text-[10px] font-mono-code text-zinc-400 px-1.5 py-0.5 rounded bg-white/[0.05] border border-white/[0.07] tabular-nums">
                  {livePerf?.gpuTempC != null
                    ? `${livePerf.gpuTempC}°C · ${gpu0?.vramGb ?? 0}G`
                    : gpu0?.vramGb
                      ? `${gpu0.vramGb} GB`
                      : gpu0?.vendor ?? "GPU"}
                </span>
              </div>
            </div>

            <div className="space-y-2">
              <div className="text-[13.5px] font-semibold tracking-[-0.015em] text-white leading-snug line-clamp-2">
                {gpu0?.name ?? "Não identificada"}
              </div>
              <MiniSparkline values={sparkSeries.gpu} color="#a78bfa" minY={0} maxY={100} height={24} />
            </div>

            <div className="text-[11px] font-mono-code text-zinc-500 tabular-nums flex items-center justify-between gap-2">
              <span className="truncate">
                {livePerf?.gpuDriverShort
                  ? `DRV ${livePerf.gpuDriverShort}`
                  : `DRV ${gpu0?.driverVersion ?? "N/A"}`}
                {gpu0?.refreshHz ? ` · ${gpu0.refreshHz}Hz` : ""}
                {livePerf?.gpuPowerW != null ? ` · ${Math.round(livePerf.gpuPowerW)}W` : ""}
              </span>
              <span className={`text-[10px] shrink-0 inline-flex items-center gap-0.5 ${selectedMetric === "gpu" ? "text-white" : "text-zinc-500"}`}>
                gráfico {selectedMetric === "gpu" ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
              </span>
            </div>
          </SpotlightCard>

          {/* Motherboard & RAM */}
          <SpotlightCard
            role="button"
            tabIndex={0}
            aria-expanded={selectedMetric === "ram"}
            aria-label={`Memória RAM ${hardware.ramTotalGb} GB e Placa-mãe ${hardware.motherboardModel}. Clique para ver gráfico e detalhes.`}
            active={selectedMetric === "ram"}
            onClick={() => toggleMetric("ram")}
            onKeyDown={handleCardKeyDown("ram")}
            onKeyUp={handleCardKeyUp("ram")}
            className="rounded-xl p-4 flex flex-col justify-between gap-3 cursor-pointer focus-visible:outline-2 focus-visible:outline-white/75 focus-visible:outline-offset-2"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-mono-code uppercase tracking-[0.14em] text-zinc-500 flex items-center gap-1.5">
                <MemoryStick className="w-3.5 h-3.5 text-zinc-400" />
                MEMÓRIA & PLACA
              </span>
              <div className="flex items-center gap-1.5">
                {livePerf && (
                  <span className="text-[11px] font-mono-code font-semibold text-white tabular-nums">
                    {livePerf.ramPercent.toFixed(0)}%
                  </span>
                )}
                <span className="text-[10px] font-mono-code text-white px-1.5 py-0.5 rounded bg-white/[0.09] border border-white/[0.12] tabular-nums">
                  {hardware.ramTotalGb} GB{hardware.ramType ? ` ${hardware.ramType}` : ""}
                </span>
              </div>
            </div>

            <div className="space-y-2">
              <div className="text-[13.5px] font-semibold tracking-[-0.015em] text-white truncate">
                {hardware.motherboardModel}
              </div>
              <MiniSparkline values={sparkSeries.ram} color="#38bdf8" minY={0} maxY={100} height={24} />
            </div>

            <div className="text-[11px] font-mono-code text-zinc-500 flex items-center justify-between gap-2 tabular-nums">
              <span className="truncate" title={hardware.motherboardVendor}>
                {hardware.ramSpeedMhz
                  ? `${hardware.ramSpeedMhz} MT/s${hardware.ramSlotsUsed && hardware.ramSlotsTotal ? ` · ${hardware.ramSlotsUsed}/${hardware.ramSlotsTotal} slots` : ""}`
                  : hardware.motherboardVendor}
              </span>
              <span className={`text-[10px] shrink-0 inline-flex items-center gap-0.5 ${selectedMetric === "ram" ? "text-white" : "text-zinc-500"}`}>
                gráfico {selectedMetric === "ram" ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
              </span>
            </div>
          </SpotlightCard>

          {/* Storage */}
          <SpotlightCard
            role="button"
            tabIndex={0}
            aria-expanded={selectedMetric === "disks"}
            aria-label="Discos e armazenamento. Clique para ver gráfico de I/O e saúde SMART."
            active={selectedMetric === "disks"}
            onClick={() => toggleMetric("disks")}
            onKeyDown={handleCardKeyDown("disks")}
            onKeyUp={handleCardKeyUp("disks")}
            className="rounded-xl p-4 flex flex-col justify-between gap-2.5 cursor-pointer focus-visible:outline-2 focus-visible:outline-white/75 focus-visible:outline-offset-2"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-mono-code uppercase tracking-[0.14em] text-zinc-500 flex items-center gap-1.5">
                <HardDrive className="w-3.5 h-3.5 text-zinc-400" />
                DISCOS
              </span>
              <span className="text-[10px] font-mono-code text-zinc-400 tabular-nums">
                {livePerf?.diskActivePercent != null
                  ? `I/O ${livePerf.diskActivePercent.toFixed(0)}%`
                  : `WIN #${hardware.osBuild}`}
              </span>
            </div>

            <div className="space-y-1.5">
              {hardware.disks.slice(0, 2).map((d) => {
                const usedPct =
                  d.totalGb > 0 ? Math.round(((d.totalGb - d.freeGb) / d.totalGb) * 100) : 0;
                return (
                  <div key={d.drive} className="space-y-1">
                    <div className="flex items-center justify-between text-[10.5px] font-mono-code tabular-nums">
                      <span className="text-zinc-200 font-medium inline-flex items-center gap-1">
                        {d.drive}
                        {d.busType && (
                          <span className="text-[9px] text-zinc-500">{d.busType}</span>
                        )}
                        {d.healthPercent != null && (
                          <span
                            className={`text-[9px] ${
                              (d.badSensorCount ?? 0) > 0
                                ? "text-rose-300"
                                : (d.cautionSensorCount ?? 0) > 0 || d.healthPercent <= 20
                                  ? "text-amber-300"
                                  : "text-sky-300"
                            }`}
                          >
                            {d.healthPercent}%
                          </span>
                        )}
                      </span>
                      <span className="text-zinc-500">
                        {d.freeGb} / {d.totalGb} GB
                      </span>
                    </div>
                    <div className="h-[3px] rounded-full bg-white/[0.08] overflow-hidden">
                      <div
                        className="h-full rounded-full bg-white/85 transition-all duration-500"
                        style={{ width: `${Math.min(100, usedPct)}%` }}
                      />
                    </div>
                  </div>
                );
              })}
              <div className="pt-0.5">
                <MiniSparkline values={sparkSeries.disk} color="#34d399" minY={0} height={18} />
              </div>
            </div>

            <div className="text-[10.5px] font-mono-code text-zinc-500 tabular-nums flex items-center justify-between gap-2">
              <span className="truncate">
                {livePerf?.diskReadMbps != null || livePerf?.diskWriteMbps != null
                  ? `L ${fmtSpeedCompact(livePerf.diskReadMbps)} · E ${fmtSpeedCompact(livePerf.diskWriteMbps)}`
                  : `${hardware.disks.length} volume${hardware.disks.length === 1 ? "" : "s"}`}
              </span>
              <span className={`text-[10px] shrink-0 inline-flex items-center gap-0.5 ${selectedMetric === "disks" ? "text-white" : "text-zinc-500"}`}>
                gráfico {selectedMetric === "disks" ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
              </span>
            </div>
          </SpotlightCard>
        </div>
      ) : null}

      {/* Expanded Live Telemetry Chart & Hardware Deep-Dive Panel */}
      {hardware && selectedMetric && (
        <MetricInspectorPanel
          kind={selectedMetric}
          hardware={hardware}
          onClose={() => setSelectedMetric(null)}
          onSwitchKind={(next) => setSelectedMetric(next)}
          onOpenDiskHealth={onOpenDiskHealth}
        />
      )}

      {/* Interactive Deduplicated Peripherals Strip */}
      {groupedPeripherals.length > 0 && (
        <div className="rounded-xl bg-[#0B0B0D] border border-white/[0.07] px-3.5 py-2.5 space-y-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[10.5px] font-mono-code uppercase tracking-wider text-zinc-500 flex items-center gap-1.5 mr-2">
              <Usb className="w-3.5 h-3.5 text-zinc-400" />
              Periféricos
            </span>
            {groupedPeripherals.map((item) => {
              const isOpen = expandedBrand === item.brand;
              return (
                <button
                  key={item.brand}
                  type="button"
                  onClick={() => setExpandedBrand((cur) => (cur === item.brand ? null : item.brand))}
                  aria-expanded={isOpen}
                  title={`${item.sample} — Clique para ver os endpoints detectados`}
                  className={`flex items-center gap-2 px-2.5 py-1 rounded-md border text-xs transition-colors cursor-pointer ${
                    isOpen
                      ? "bg-white/[0.12] border-white/30 text-white"
                      : "bg-white/[0.04] border-white/[0.08] hover:border-white/20 text-zinc-200"
                  }`}
                >
                  <span className="font-semibold text-white">{item.brand}</span>
                  <span className="text-[10.5px] font-mono-code text-zinc-400 tabular-nums">
                    {item.count > 1 ? `${item.count} endpoints` : "conectado"}
                  </span>
                </button>
              );
            })}
          </div>

          {expandedPeripheralGroup && (
            <div className="pt-2 border-t border-white/[0.06] flex flex-wrap gap-2 animate-view-enter">
              {expandedPeripheralGroup.items.map((dev, idx) => (
                <div
                  key={`${dev.name}-${idx}`}
                  className="px-2.5 py-1.5 rounded-lg bg-[#060608] border border-white/[0.07] text-[11px] font-mono-code flex items-center gap-2"
                >
                  <span className="text-zinc-200">{dev.name}</span>
                  <span className="text-[9.5px] text-zinc-500 uppercase">{dev.category}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Hardware Recommendations — Clean Vertical Card Architecture */}
      <section className="space-y-3.5">
        <div className="flex items-baseline justify-between">
          <div>
            <h2 className="text-[15px] font-semibold tracking-[-0.02em] text-white">
              Drivers & Runtimes recomendados
            </h2>
            <p className="text-xs text-zinc-500 mt-0.5">
              Selecionados automaticamente com base nos componentes encontrados acima.
            </p>
          </div>
          <span className="text-[11px] font-mono-code text-zinc-500 tabular-nums">
            {hardware?.recommendations.length ?? 0} itens
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
          {(hardware?.recommendations ?? []).map((rec) => {
            const normalizedRecKey = rec.id.replace(/^rec-/, "").toLowerCase();
            const installed =
              installedIds.has(normalizedRecKey) ||
              (rec.wingetId ? installedIds.has(rec.wingetId.toLowerCase()) : false);
            return (
              <SpotlightCard
                key={rec.id}
                className="rounded-xl p-4 flex flex-col justify-between gap-4"
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-mono-code uppercase tracking-[0.12em] text-zinc-500">
                      {rec.category}
                    </span>
                    {installed && (
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-white/[0.08] border border-white/[0.14] text-[10px] font-mono-code text-zinc-200">
                        <Check className="w-2.5 h-2.5" />
                        Instalado
                      </span>
                    )}
                  </div>
                  <h3 className="text-[14px] font-semibold tracking-[-0.015em] text-white leading-snug">
                    {rec.name}
                  </h3>
                  <p className="text-xs text-zinc-400 leading-relaxed line-clamp-2">
                    {rec.reason}
                  </p>
                </div>

                <div className="pt-3 border-t border-white/[0.06] flex items-center justify-between gap-2">
                  <span className="text-[10.5px] font-mono-code text-zinc-600 truncate">
                    {rec.wingetId
                      ? rec.wingetId
                      : rec.githubRepo
                        ? rec.githubRepo
                        : "site oficial"}
                  </span>
                  <button
                    onClick={() => handleInstallRec(rec)}
                    disabled={isBusy && rec.sourceType !== "url_page"}
                    className={`shrink-0 flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11.5px] cursor-pointer disabled:opacity-40 ${
                      rec.sourceType === "url_page"
                        ? "btn-mono-secondary font-medium"
                        : "btn-mono-primary"
                    }`}
                  >
                    {rec.sourceType === "url_page" ? (
                      <>
                        <ExternalLink className="w-3 h-3" />
                        Abrir site
                      </>
                    ) : (
                      <>
                        <Download className="w-3 h-3" />
                        {installed ? "Reinstalar" : "Baixar última"}
                      </>
                    )}
                  </button>
                </div>
              </SpotlightCard>
            );
          })}
        </div>
      </section>

      {/* Quick Post-Format Guided Wizard Banner + Presets */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-[15px] font-semibold tracking-[-0.02em] text-white">
            Setup pós-formatação
          </h2>
        </div>

        {onOpenPostFormat && (
          <SpotlightCard
            active
            onClick={onOpenPostFormat}
            className="rounded-xl p-4 sm:p-5 cursor-pointer group flex flex-wrap items-center justify-between gap-4"
          >
            <div className="flex items-start gap-3.5 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-white text-black flex items-center justify-center shrink-0 shadow-sm">
                <WandSparkles className="w-5 h-5" />
              </div>
              <div className="space-y-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="text-[14.5px] font-semibold text-white tracking-[-0.015em]">
                    Acabei de Formatar — Assistente Passo a Passo
                  </h3>
                  <span className="px-1.5 py-0.5 rounded bg-white text-black text-[9.5px] font-mono-code font-bold">
                    7 PASSOS
                  </span>
                </div>
                <p className="text-xs text-zinc-400 leading-relaxed">
                  Configure modo escuro, Win 11 limpo, taxa máxima do monitor (Hz), áudio, tweaks, drivers, downloads de apps e suas configs pessoais confirmando item por item.
                </p>
              </div>
            </div>
            <span className="btn-mono-primary inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs shrink-0">
              Abrir assistente
              <ArrowUpRight className="w-3.5 h-3.5 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-transform" />
            </span>
          </SpotlightCard>
        )}

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {[
            {
              num: "01",
              id: "essential" as const,
              title: "Setup Essencial",
              desc: "Brave, Discord, WinRAR, Google Drive, Spotify e Visual C++.",
            },
            {
              num: "02",
              id: "gamer" as const,
              title: "Kit Jogos",
              desc: "Steam, Epic, FiveM, Rockstar, EA App, CurseForge, Medal e Discord.",
            },
            {
              num: "03",
              id: "dev" as const,
              title: "Kit Programação",
              desc: "Antigravity, VS Code, Git Bash, GitHub Desktop, Node.js, MySQL, HeidiSQL e XAMPP.",
            },
          ].map((preset) => (
            <SpotlightCard
              key={preset.id}
              onClick={() => onRunPreset(preset.id)}
              className="rounded-xl p-4 cursor-pointer group flex flex-col justify-between gap-4"
            >
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[10.5px] font-mono-code text-zinc-500">
                    {preset.num}
                  </span>
                  <ArrowUpRight className="w-4 h-4 text-zinc-500 group-hover:text-white group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-all" />
                </div>
                <h3 className="text-sm font-semibold text-white">{preset.title}</h3>
                <p className="text-xs text-zinc-400 leading-relaxed">{preset.desc}</p>
              </div>
              <div className="text-[11px] font-medium text-zinc-400 group-hover:text-white transition-colors">
                Selecionar pacote + drivers do PC
              </div>
            </SpotlightCard>
          ))}
        </div>
      </section>
    </div>
  );
}
