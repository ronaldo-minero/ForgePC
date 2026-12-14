import {
  Activity,
  Check,
  Cpu,
  Gauge,
  Globe,
  MemoryStick,
  Monitor,
  Pause,
  Play,
  Power,
  RefreshCw,
  RotateCcw,
  Search,
  Shield,
  ShieldAlert,
  SlidersHorizontal,
  Trash2,
  Zap,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { TWEAKS_CATALOG } from "../data/defaultProfile";
import {
  applyDnsServers,
  getActiveDns,
  getLivePerfSnapshot,
  subscribePerfStream,
  listStartupItems,
  optimizeRamNow,
  relaunchAsAdmin,
  resetDnsDhcp,
  runDnsBenchmark,
  toggleStartupItem,
} from "../lib/tauriBridge";
import type {
  ActiveDnsInfo,
  DnsBenchResult,
  HardwareInfo,
  LivePerfSnapshot,
  RamCleanResult,
  StartupItem,
  TweakDefinition,
} from "../types";
import { SpotlightCard } from "./SpotlightCard";
import { TabEyebrow } from "./TabEyebrow";

interface TweaksTabProps {
  appliedTweaks: string[];
  hardware: HardwareInfo | null;
  isAdmin: boolean;
  isBusy: boolean;
  onRunTweak: (tweak: TweakDefinition, revert: boolean) => void;
  onCreateRestorePoint: () => void;
  onApplyAllSafe: () => void;
  onNotify?: (kind: "success" | "error" | "info", text: string) => void;
}

type SubTabId = "tweaks" | "startup" | "dns";

/** Intervalo do monitor em tempo real (ms). */
const PERF_STREAM_MS = 1000;

const CATEGORIES = [
  "Todos",
  "Desempenho & Jogos",
  "Interface",
  "Privacidade",
  "Debloat",
] as const;

function fmtGb(mb: number): string {
  return (mb / 1024).toFixed(1);
}

export function TweaksTab({
  appliedTweaks,
  hardware,
  isAdmin,
  isBusy,
  onRunTweak,
  onCreateRestorePoint,
  onApplyAllSafe,
  onNotify,
}: TweaksTabProps) {
  const [subTab, setSubTab] = useState<SubTabId>("tweaks");
  const [cat, setCat] = useState<string>("Todos");

  // Live lightweight perf monitor state
  const [perf, setPerf] = useState<LivePerfSnapshot | null>(null);
  const [paused, setPaused] = useState(false);
  const [expandedMetric, setExpandedMetric] = useState<"ram" | "cpu" | "gpu" | null>(null);
  const [cleaningRam, setCleaningRam] = useState(false);
  const [lastClean, setLastClean] = useState<RamCleanResult | null>(null);

  // Startup manager state (#4)
  const [startupItems, setStartupItems] = useState<StartupItem[]>([]);
  const [loadingStartup, setLoadingStartup] = useState(false);
  const [startupLoaded, setStartupLoaded] = useState(false);
  const [startupQuery, setStartupQuery] = useState("");
  const [togglingStartupId, setTogglingStartupId] = useState<string | null>(null);

  // DNS benchmark state (#7)
  const [activeDns, setActiveDns] = useState<ActiveDnsInfo | null>(null);
  const [dnsResults, setDnsResults] = useState<DnsBenchResult[]>([]);
  const [runningDns, setRunningDns] = useState(false);
  const [applyingDnsId, setApplyingDnsId] = useState<string | null>(null);

  const appliedSet = new Set(appliedTweaks);
  const visibleTweaks = TWEAKS_CATALOG.filter((t) => cat === "Todos" || t.category === cat);

  const pollPerf = useCallback(async () => {
    if (document.visibilityState !== "visible") return;
    try {
      const snap = await getLivePerfSnapshot();
      setPerf(snap);
    } catch {
      // ignore transient read error
    }
  }, []);

  // Tempo real: o backend envia uma leitura por segundo. Só roda com esta aba aberta, a janela
  // visível e o monitor não pausado (para ao minimizar e volta sozinho).
  useEffect(() => {
    if (paused) return;
    let stop: (() => void) | null = null;
    let cancelled = false;

    const start = () => {
      if (stop || document.visibilityState !== "visible") return;
      const pending = subscribePerfStream(setPerf, PERF_STREAM_MS);
      stop = () => {
        void pending.then((fn) => fn());
      };
      pending.catch(() => {
        stop = null;
      });
      if (cancelled) halt();
    };
    const halt = () => {
      stop?.();
      stop = null;
    };
    const handleVis = () => (document.visibilityState === "visible" ? start() : halt());

    start();
    document.addEventListener("visibilitychange", handleVis);
    return () => {
      cancelled = true;
      halt();
      document.removeEventListener("visibilitychange", handleVis);
    };
  }, [paused]);

  const loadStartup = useCallback(async () => {
    setLoadingStartup(true);
    try {
      const list = await listStartupItems();
      setStartupItems(list);
      setStartupLoaded(true);
    } catch (e) {
      onNotify?.("error", `Erro ao ler inicialização: ${String(e)}`);
    } finally {
      setLoadingStartup(false);
    }
  }, [onNotify]);

  const loadActiveDns = useCallback(async () => {
    try {
      const info = await getActiveDns();
      setActiveDns(info);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    if (subTab === "startup" && !startupLoaded) {
      loadStartup();
    }
    if (subTab === "dns" && !activeDns) {
      loadActiveDns();
    }
  }, [subTab, startupLoaded, activeDns, loadStartup, loadActiveDns]);

  const handleOptimizeRam = async (cleanTemp: boolean) => {
    setCleaningRam(true);
    try {
      const res = await optimizeRamNow(cleanTemp);
      setLastClean(res);
      onNotify?.(res.ok ? "success" : "error", res.message);
      await pollPerf();
    } finally {
      setCleaningRam(false);
    }
  };

  const handleToggleStartup = async (item: StartupItem) => {
    setTogglingStartupId(item.id);
    try {
      const nextState = !item.enabled;
      const res = await toggleStartupItem(item.scope, item.rawName, nextState);
      onNotify?.(res.ok ? "success" : "error", res.message);
      if (res.ok) {
        setStartupItems((prev) =>
          prev.map((x) => (x.id === item.id ? { ...x, enabled: nextState } : x))
        );
      }
    } finally {
      setTogglingStartupId(null);
    }
  };

  const handleRunDnsBench = async () => {
    setRunningDns(true);
    try {
      const [results] = await Promise.all([runDnsBenchmark(), loadActiveDns()]);
      setDnsResults(results);
      const best = results.find((r) => r.isFastest);
      if (best && best.avgMs != null) {
        onNotify?.("info", `DNS mais rápido na sua rede: ${best.name} (${best.avgMs} ms)`);
      }
    } catch (e) {
      onNotify?.("error", `Erro no benchmark DNS: ${String(e)}`);
    } finally {
      setRunningDns(false);
    }
  };

  const handleApplyDns = async (item: DnsBenchResult) => {
    setApplyingDnsId(item.id);
    try {
      const res = await applyDnsServers(item.name, item.primary, item.secondary);
      onNotify?.(res.ok ? "success" : "error", res.message);
      await loadActiveDns();
    } finally {
      setApplyingDnsId(null);
    }
  };

  const handleResetDns = async () => {
    setApplyingDnsId("dhcp");
    try {
      const res = await resetDnsDhcp();
      onNotify?.(res.ok ? "success" : "error", res.message);
      await loadActiveDns();
    } finally {
      setApplyingDnsId(null);
    }
  };

  const filteredStartup = useMemo(() => {
    const q = startupQuery.trim().toLowerCase();
    if (!q) return startupItems;
    return startupItems.filter(
      (i) =>
        i.name.toLowerCase().includes(q) ||
        i.command.toLowerCase().includes(q) ||
        i.scopeLabel.toLowerCase().includes(q)
    );
  }, [startupItems, startupQuery]);

  const activeStartupCount = startupItems.filter((s) => s.enabled).length;
  const maxDnsMs = Math.max(
    ...dnsResults.map((r) => r.avgMs ?? 0),
    30
  );

  const ramPct = perf ? Math.min(100, Math.max(0, perf.ramPercent)) : 0;
  const cpuPct = perf ? Math.min(100, Math.max(0, perf.cpuPercent)) : 0;
  const gpuPct = perf?.gpuPercent != null ? Math.min(100, Math.max(0, perf.gpuPercent)) : null;

  return (
    <div className="space-y-6 pb-10 animate-view-enter">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-white/[0.07] pb-5">
        <div className="space-y-1">
          <TabEyebrow tab="tweaks" />
          <h1 className="text-2xl font-semibold tracking-[-0.03em] text-white">
            Otimização do PC & Memória RAM
          </h1>
          <p className="text-[13px] text-zinc-400">
            Otimizador de RAM, monitor leve, gerenciador de inicialização e benchmark rápido de DNS.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={onCreateRestorePoint}
            disabled={isBusy}
            className="btn-mono-secondary flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium cursor-pointer disabled:opacity-40"
          >
            <Shield className="w-3.5 h-3.5" />
            Ponto de Restauração
          </button>
          <button
            onClick={onApplyAllSafe}
            disabled={isBusy}
            className="btn-mono-primary flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs cursor-pointer disabled:opacity-40"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            Aplicar Seguros
          </button>
        </div>
      </div>

      {/* LIVE ULTRA-LIGHTWEIGHT RAM CLEANER + CPU/GPU MONITOR */}
      <SpotlightCard className="rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.06] pb-3.5">
          <div className="flex items-center gap-2.5">
            <Activity className="w-4 h-4 text-white" />
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-[14.5px] font-semibold tracking-[-0.015em] text-white">
                  Otimização na Hora & Monitor Leve
                </h2>
                <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-white/[0.06] border border-white/[0.1] text-[10px] font-mono-code text-zinc-300">
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      paused ? "bg-zinc-500" : "bg-white shadow-[0_0_6px_rgba(255,255,255,0.7)]"
                    }`}
                  />
                  {paused ? "PAUSADO" : "AO VIVO"}
                </span>
              </div>
              <p className="text-[11.5px] text-zinc-500">
                Atualiza em tempo real (1 leitura por segundo) direto da API do Windows/NVAPI, sem processos externos. Desliga ao sair desta aba ou minimizar.
              </p>
            </div>
          </div>

          <button
            onClick={() => setPaused((p) => !p)}
            className="btn-mono-secondary flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-medium cursor-pointer"
          >
            {paused ? <Play className="w-3 h-3" /> : <Pause className="w-3 h-3" />}
            {paused ? "Retomar" : "Pausar"}
          </button>
        </div>

        {/* 3 Real-Time Telemetry Cards: RAM / CPU / GPU (Click any card for detailed live metrics) */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {/* RAM */}
          <button
            type="button"
            onClick={() => setExpandedMetric((cur) => (cur === "ram" ? null : "ram"))}
            className={`text-left rounded-xl p-4 space-y-3 border transition-all cursor-pointer ${
              expandedMetric === "ram"
                ? "bg-white/[0.07] border-white/40"
                : "bg-[#070708] border-white/[0.09] hover:border-white/25"
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-[10.5px] font-mono-code uppercase tracking-[0.14em] text-zinc-500 flex items-center gap-1.5">
                <MemoryStick className="w-3.5 h-3.5 text-zinc-400" />
                MEMÓRIA RAM
              </span>
              <span className="text-xl font-semibold font-mono-code tracking-tight text-white tabular-nums">
                {perf ? `${ramPct.toFixed(1)}%` : "--"}
              </span>
            </div>
            <div className="h-1.5 rounded-full bg-white/[0.08] overflow-hidden">
              <div
                className="h-full w-full origin-left rounded-full bg-white transition-transform duration-300 ease-out will-change-transform"
                style={{ transform: `scaleX(${Math.min(100, Math.max(0, ramPct)) / 100})` }}
              />
            </div>
            <div className="flex items-center justify-between text-[11px] font-mono-code text-zinc-500 tabular-nums">
              <span>
                {perf ? `${fmtGb(perf.ramUsedMb)} / ${fmtGb(perf.ramTotalMb)} GB` : "Lendo..."}
              </span>
              <span className="text-zinc-300">
                {perf ? `${fmtGb(perf.ramAvailableMb)} GB livres` : ""}
              </span>
            </div>
          </button>

          {/* CPU */}
          <button
            type="button"
            onClick={() => setExpandedMetric((cur) => (cur === "cpu" ? null : "cpu"))}
            className={`text-left rounded-xl p-4 space-y-3 border transition-all cursor-pointer ${
              expandedMetric === "cpu"
                ? "bg-white/[0.07] border-white/40"
                : "bg-[#070708] border-white/[0.09] hover:border-white/25"
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-[10.5px] font-mono-code uppercase tracking-[0.14em] text-zinc-500 flex items-center gap-1.5">
                <Cpu className="w-3.5 h-3.5 text-zinc-400" />
                PROCESSADOR (CPU)
              </span>
              <span className="text-xl font-semibold font-mono-code tracking-tight text-white tabular-nums">
                {perf ? `${cpuPct.toFixed(1)}%` : "--"}
              </span>
            </div>
            <div className="h-1.5 rounded-full bg-white/[0.08] overflow-hidden">
              <div
                className="h-full w-full origin-left rounded-full bg-white/90 transition-transform duration-300 ease-out will-change-transform"
                style={{ transform: `scaleX(${Math.min(100, Math.max(0, cpuPct)) / 100})` }}
              />
            </div>
            <div className="flex items-center justify-between text-[11px] font-mono-code text-zinc-500 gap-2">
              <span className="truncate">
                {hardware
                  ? hardware.cpuName.replace(/\(R\)|\(TM\)|Processor/gi, "").trim()
                  : "CPU Local"}
              </span>
              <span className="text-zinc-300 shrink-0 tabular-nums">
                {perf?.cpuTempC != null
                  ? `${perf.cpuTempC.toFixed(0)}°C`
                  : perf?.cpuFreqMhz
                    ? `${(perf.cpuFreqMhz / 1000).toFixed(2)} GHz`
                    : ""}
              </span>
            </div>
          </button>

          {/* GPU */}
          <button
            type="button"
            onClick={() => setExpandedMetric((cur) => (cur === "gpu" ? null : "gpu"))}
            className={`text-left rounded-xl p-4 space-y-3 border transition-all cursor-pointer ${
              expandedMetric === "gpu"
                ? "bg-white/[0.07] border-white/40"
                : "bg-[#070708] border-white/[0.09] hover:border-white/25"
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-[10.5px] font-mono-code uppercase tracking-[0.14em] text-zinc-500 flex items-center gap-1.5">
                <Monitor className="w-3.5 h-3.5 text-zinc-400" />
                PLACA DE VÍDEO (GPU)
              </span>
              <span className="text-xl font-semibold font-mono-code tracking-tight text-white tabular-nums">
                {gpuPct !== null ? `${gpuPct}%` : "N/A"}
              </span>
            </div>
            <div className="h-1.5 rounded-full bg-white/[0.08] overflow-hidden">
              <div
                className="h-full w-full origin-left rounded-full bg-white/90 transition-transform duration-300 ease-out will-change-transform"
                style={{ transform: `scaleX(${Math.min(100, Math.max(0, gpuPct ?? 0)) / 100})` }}
              />
            </div>
            <div className="flex items-center justify-between text-[11px] font-mono-code text-zinc-500 tabular-nums">
              <span>
                {perf?.vramUsedMb != null && perf?.vramTotalMb != null
                  ? `VRAM ${fmtGb(perf.vramUsedMb)} / ${fmtGb(perf.vramTotalMb)} GB`
                  : hardware?.gpus?.[0]?.name ?? "NVIDIA NVAPI"}
              </span>
              {perf?.gpuTempC != null && <span className="text-zinc-300">{perf.gpuTempC}°C</span>}
            </div>
          </button>
        </div>

        {/* Expanded Live Metrics Detail Strip when a card is clicked */}
        {expandedMetric && perf && (
          <div className="rounded-xl bg-[#050506] border border-white/[0.1] p-3.5 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5 text-xs font-mono-code animate-view-enter">
            {expandedMetric === "cpu" && (
              <>
                <div>
                  <div className="text-[10px] text-zinc-500 uppercase">Temperatura CPU</div>
                  <div className="text-sm text-white font-semibold mt-0.5">
                    {perf.cpuTempC != null ? `${perf.cpuTempC.toFixed(0)}°C` : "N/D (ACPI)"}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-zinc-500 uppercase">Clock Atual</div>
                  <div className="text-sm text-white font-semibold mt-0.5 tabular-nums">
                    {perf.cpuFreqMhz ? `${(perf.cpuFreqMhz / 1000).toFixed(2)} GHz` : "--"}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-zinc-500 uppercase">Processos</div>
                  <div className="text-sm text-white font-semibold mt-0.5 tabular-nums">
                    {perf.processCount}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-zinc-500 uppercase">Threads</div>
                  <div className="text-sm text-white font-semibold mt-0.5 tabular-nums">
                    {perf.threadCount}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-zinc-500 uppercase">Tempo Ligado</div>
                  <div className="text-sm text-white font-semibold mt-0.5 tabular-nums">
                    {Math.floor(perf.uptimeSecs / 3600)}h {Math.floor((perf.uptimeSecs % 3600) / 60)}m
                  </div>
                </div>
              </>
            )}

            {expandedMetric === "ram" && (
              <>
                <div>
                  <div className="text-[10px] text-zinc-500 uppercase">Em Uso</div>
                  <div className="text-sm text-white font-semibold mt-0.5 tabular-nums">
                    {fmtGb(perf.ramUsedMb)} GB ({perf.ramPercent.toFixed(1)}%)
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-zinc-500 uppercase">Disponível</div>
                  <div className="text-sm text-white font-semibold mt-0.5 tabular-nums">
                    {fmtGb(perf.ramAvailableMb)} GB
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-zinc-500 uppercase">Cache Sistema</div>
                  <div className="text-sm text-white font-semibold mt-0.5 tabular-nums">
                    {fmtGb(perf.ramCacheMb)} GB
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-zinc-500 uppercase">Commit Usado</div>
                  <div className="text-sm text-white font-semibold mt-0.5 tabular-nums">
                    {fmtGb(perf.ramCommitUsedMb)} / {fmtGb(perf.ramCommitLimitMb)} GB
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-zinc-500 uppercase">Total Físico</div>
                  <div className="text-sm text-white font-semibold mt-0.5 tabular-nums">
                    {fmtGb(perf.ramTotalMb)} GB
                  </div>
                </div>
              </>
            )}

            {expandedMetric === "gpu" && (
              <>
                <div>
                  <div className="text-[10px] text-zinc-500 uppercase">Temperatura GPU</div>
                  <div className="text-sm text-white font-semibold mt-0.5 tabular-nums">
                    {perf.gpuTempC != null ? `${perf.gpuTempC}°C` : "--"}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-zinc-500 uppercase">Clock GPU</div>
                  <div className="text-sm text-white font-semibold mt-0.5 tabular-nums">
                    {perf.gpuCoreMhz ? `${perf.gpuCoreMhz} MHz` : "--"}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-zinc-500 uppercase">Clock VRAM</div>
                  <div className="text-sm text-white font-semibold mt-0.5 tabular-nums">
                    {perf.gpuMemMhz ? `${perf.gpuMemMhz} MHz` : "--"}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-zinc-500 uppercase">Ventoinha</div>
                  <div className="text-sm text-white font-semibold mt-0.5 tabular-nums">
                    {perf.gpuFanRpm != null ? `${perf.gpuFanRpm} RPM` : "--"}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-zinc-500 uppercase">VRAM</div>
                  <div className="text-sm text-white font-semibold mt-0.5 tabular-nums">
                    {perf.vramUsedMb != null && perf.vramTotalMb != null
                      ? `${fmtGb(perf.vramUsedMb)} / ${fmtGb(perf.vramTotalMb)} GB`
                      : "--"}
                  </div>
                </div>
              </>
            )}
          </div>
        )}

        {/* RAM Cleaner Action Row */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-white/[0.06]">
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => handleOptimizeRam(false)}
              disabled={cleaningRam}
              className="btn-mono-primary flex items-center gap-2 px-4 py-2 rounded-xl text-xs cursor-pointer disabled:opacity-40"
            >
              <Zap className="w-3.5 h-3.5" />
              {cleaningRam ? "Otimizando RAM..." : "Otimizar RAM Agora"}
            </button>

            <button
              onClick={() => handleOptimizeRam(true)}
              disabled={cleaningRam}
              className="btn-mono-secondary flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium cursor-pointer disabled:opacity-40"
            >
              <Trash2 className="w-3.5 h-3.5 text-zinc-400" />
              Otimizar RAM + Limpar Temp / Prefetch / Cache
            </button>
          </div>

          {lastClean ? (
            <div className="text-[11px] font-mono-code text-zinc-300 tabular-nums px-2.5 py-1 rounded-md bg-white/[0.05] border border-white/[0.1]">
              {lastClean.beforePercent.toFixed(1)}% -&gt;{" "}
              <strong className="text-white">{lastClean.afterPercent.toFixed(1)}%</strong>{" "}
              ({lastClean.freedMb >= 1024
                ? `-${(lastClean.freedMb / 1024).toFixed(2)} GB`
                : `-${lastClean.freedMb.toFixed(0)} MB`}{" "}
              RAM
              {lastClean.tempFreedMb > 0 ? ` | -${lastClean.tempFreedMb} MB disco` : ""})
            </div>
          ) : (
            <span className="text-[11px] font-mono-code text-zinc-500">
              Limpa RAM + Temp, Windows\Temp, Prefetch, Update Cache, CrashDumps, Shaders e DNS
            </span>
          )}
        </div>
      </SpotlightCard>

      {!isAdmin && (
        <div className="rounded-xl bg-[#0D0D0F] border border-white/[0.14] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-xs text-zinc-300">
            <ShieldAlert className="w-4 h-4 text-white shrink-0" />
            <span>
              Ajustes marcados como <strong className="text-white">ADMIN</strong>, troca de DNS e limpeza de Standby List exigem elevação do Windows.
            </span>
          </div>
          <button
            onClick={() => relaunchAsAdmin()}
            className="btn-mono-primary px-3 py-1.5 rounded-lg text-xs cursor-pointer"
          >
            Reiniciar como Admin
          </button>
        </div>
      )}

      {/* SUB-TABS: AJUSTES WINDOWS | INICIALIZAÇÃO (STARTUP) | BENCHMARK DNS */}
      <div className="flex flex-wrap items-center gap-2 border-b border-white/[0.07] pb-3">
        {[
          {
            id: "tweaks" as const,
            label: "Ajustes do Windows",
            icon: SlidersHorizontal,
            count: TWEAKS_CATALOG.length,
          },
          {
            id: "startup" as const,
            label: "Inicialização (Startup)",
            icon: Power,
            count: startupLoaded ? activeStartupCount : undefined,
          },
          {
            id: "dns" as const,
            label: "Benchmark DNS",
            icon: Globe,
            count: dnsResults.length > 0 ? dnsResults.length : undefined,
          },
        ].map((tab) => {
          const Icon = tab.icon;
          const active = subTab === tab.id;
          return (
            <button
              key={tab.id}
              onClick={() => setSubTab(tab.id)}
              className={`flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-medium transition-all cursor-pointer border ${
                active
                  ? "bg-white text-black border-white font-semibold"
                  : "bg-[#0B0B0D] text-zinc-400 border-white/[0.08] hover:text-white hover:border-white/[0.2]"
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{tab.label}</span>
              {tab.count !== undefined && (
                <span
                  className={`text-[10px] font-mono-code tabular-nums px-1.5 py-0.5 rounded ${
                    active ? "bg-black/10 text-black" : "bg-white/[0.06] text-zinc-500"
                  }`}
                >
                  {tab.count}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* SUB-TAB 1: WINDOWS TWEAKS */}
      {subTab === "tweaks" && (
        <div className="space-y-4 animate-view-enter">
          <div className="flex flex-wrap gap-1.5">
            {CATEGORIES.map((c) => (
              <button
                key={c}
                onClick={() => setCat(c)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all cursor-pointer ${
                  cat === c
                    ? "bg-white text-black font-semibold"
                    : "bg-white/[0.03] text-zinc-400 border border-white/[0.07] hover:text-white"
                }`}
              >
                {c}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {visibleTweaks.map((tweak) => {
              const isApplied = appliedSet.has(tweak.id);
              return (
                <SpotlightCard
                  key={tweak.id}
                  active={isApplied}
                  className="rounded-xl p-4 flex flex-col justify-between gap-4"
                >
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="text-[13.5px] font-semibold tracking-[-0.015em] text-white leading-snug">
                        {tweak.name}
                      </h3>
                      <div className="flex items-center gap-1 shrink-0">
                        <span
                          className={`text-[10px] font-mono-code uppercase px-1.5 py-0.5 rounded border ${
                            tweak.risk === "Seguro"
                              ? "bg-white/[0.06] text-zinc-200 border-white/[0.12]"
                              : "bg-transparent text-zinc-400 border-white/[0.22]"
                          }`}
                        >
                          {tweak.risk}
                        </span>
                        {tweak.needsAdmin && (
                          <span className="text-[10px] font-mono-code uppercase px-1.5 py-0.5 rounded bg-white/[0.03] text-zinc-500">
                            Admin
                          </span>
                        )}
                      </div>
                    </div>
                    <p className="text-xs text-zinc-400 leading-relaxed">{tweak.description}</p>
                  </div>

                  <div className="flex items-center justify-between pt-3 border-t border-white/[0.06]">
                    <div className="text-[11px] font-mono-code">
                      {isApplied ? (
                        <span className="text-white inline-flex items-center gap-1">
                          <Check className="w-3 h-3" />
                          APLICADO
                        </span>
                      ) : (
                        <span className="text-zinc-600 uppercase">{tweak.category}</span>
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      {tweak.reversible && (
                        <button
                          onClick={() => onRunTweak(tweak, true)}
                          disabled={isBusy}
                          className="btn-mono-secondary flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium cursor-pointer disabled:opacity-40"
                        >
                          <RotateCcw className="w-3 h-3" />
                          Reverter
                        </button>
                      )}
                      <button
                        onClick={() => onRunTweak(tweak, false)}
                        disabled={isBusy}
                        className="btn-mono-primary px-3 py-1.5 rounded-lg text-[11px] cursor-pointer disabled:opacity-40"
                      >
                        {isApplied ? "Reaplicar" : "Aplicar"}
                      </button>
                    </div>
                  </div>
                </SpotlightCard>
              );
            })}
          </div>
        </div>
      )}

      {/* SUB-TAB 2: STARTUP MANAGER (#4) */}
      {subTab === "startup" && (
        <div className="space-y-4 animate-view-enter">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="relative flex-1 min-w-[240px]">
              <Search className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                value={startupQuery}
                onChange={(e) => setStartupQuery(e.target.value)}
                placeholder="Filtrar programas da inicialização..."
                className="w-full pl-10 pr-4 py-2 rounded-xl bg-[#0B0B0D] border border-white/[0.09] focus:border-white/35 focus:outline-none text-xs text-white placeholder:text-zinc-600"
              />
            </div>

            <div className="flex items-center gap-2">
              <span className="text-[11px] font-mono-code text-zinc-400 tabular-nums">
                {activeStartupCount} ativos / {startupItems.length} total
              </span>
              <button
                onClick={loadStartup}
                disabled={loadingStartup}
                className="btn-mono-secondary flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium cursor-pointer disabled:opacity-40"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingStartup ? "animate-spin" : ""}`} />
                Atualizar
              </button>
            </div>
          </div>

          <p className="text-xs text-zinc-500">
            Usa o mesmo controle nativo do Gerenciador de Tarefas do Windows (StartupApproved): desativar não apaga o programa e pode ser religado quando quiser.
          </p>

          {loadingStartup && startupItems.length === 0 ? (
            <div className="mono-card rounded-xl p-10 text-center text-xs text-zinc-500 font-mono-code">
              Lendo itens de inicialização...
            </div>
          ) : (
            <div className="space-y-2">
              {filteredStartup.map((item) => {
                const busyThis = togglingStartupId === item.id;
                return (
                  <SpotlightCard
                    key={item.id}
                    className="rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span
                          className={`text-[13.5px] font-semibold ${
                            item.enabled ? "text-white" : "text-zinc-500 line-through"
                          }`}
                        >
                          {item.name}
                        </span>
                        <span className="text-[10px] font-mono-code uppercase px-1.5 py-0.5 rounded bg-white/[0.05] text-zinc-400 border border-white/[0.07]">
                          {item.scopeLabel}
                        </span>
                        {item.isSystem && (
                          <span className="text-[10px] font-mono-code uppercase px-1.5 py-0.5 rounded bg-white/[0.09] text-zinc-200 border border-white/[0.15]">
                            Sistema / Anti-Cheat
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] font-mono-code text-zinc-600 truncate" title={item.command}>
                        {item.command}
                      </div>
                    </div>

                    <button
                      onClick={() => handleToggleStartup(item)}
                      disabled={busyThis}
                      className={`shrink-0 flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-medium transition-all cursor-pointer disabled:opacity-40 ${
                        item.enabled
                          ? "bg-white text-black font-semibold hover:bg-zinc-200"
                          : "btn-mono-secondary text-zinc-400"
                      }`}
                    >
                      <span
                        className={`w-2 h-2 rounded-full ${
                          item.enabled ? "bg-black" : "bg-zinc-600"
                        }`}
                      />
                      {busyThis ? "..." : item.enabled ? "Ativo" : "Desativado"}
                    </button>
                  </SpotlightCard>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* SUB-TAB 3: DNS BENCHMARK (#7) */}
      {subTab === "dns" && (
        <div className="space-y-4 animate-view-enter">
          <SpotlightCard className="rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <Gauge className="w-4 h-4 text-white" />
                <h3 className="text-sm font-semibold text-white">
                  Benchmark Rápido de DNS (Consulta UDP Real)
                </h3>
              </div>
              <p className="text-xs text-zinc-400">
                Adaptador ativo:{" "}
                <span className="font-mono-code text-zinc-200">
                  {activeDns?.adapter ?? "Verificando..."}
                </span>{" "}
                | DNS atual:{" "}
                <span className="font-mono-code text-white">
                  {activeDns && activeDns.servers.length > 0
                    ? activeDns.servers.join(" / ")
                    : "Automático (DHCP)"}
                </span>
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={handleResetDns}
                disabled={applyingDnsId !== null}
                className="btn-mono-secondary flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium cursor-pointer disabled:opacity-40"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Restaurar DHCP
              </button>
              <button
                onClick={handleRunDnsBench}
                disabled={runningDns}
                className="btn-mono-primary flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs cursor-pointer disabled:opacity-40"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${runningDns ? "animate-spin" : ""}`} />
                {runningDns ? "Testando 5 servidores..." : "Testar DNS Agora"}
              </button>
            </div>
          </SpotlightCard>

          {dnsResults.length === 0 ? (
            <div className="mono-card rounded-xl p-10 text-center space-y-2">
              <Globe className="w-7 h-7 text-zinc-400 mx-auto" />
              <p className="text-sm font-medium text-white">
                Descubra qual DNS responde mais rápido na sua internet
              </p>
              <p className="text-xs text-zinc-500 max-w-md mx-auto">
                Testa Cloudflare (1.1.1.1), Google (8.8.8.8), Quad9, OpenDNS e AdGuard em paralelo em cerca de 1 segundo e aplica o vencedor em 1 clique.
              </p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {dnsResults.map((dns) => {
                const isCurrent =
                  activeDns?.servers?.[0] === dns.primary;
                const barPct =
                  dns.avgMs != null
                    ? Math.max(8, Math.min(100, Math.round((dns.avgMs / maxDnsMs) * 100)))
                    : 0;
                return (
                  <SpotlightCard
                    key={dns.id}
                    active={dns.isFastest}
                    className="rounded-xl p-4 flex flex-wrap items-center justify-between gap-4"
                  >
                    <div className="min-w-[200px] flex-1 space-y-2">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-semibold text-white">{dns.name}</span>
                        <span className="text-[10px] font-mono-code text-zinc-400 px-1.5 py-0.5 rounded bg-white/[0.05] border border-white/[0.07]">
                          {dns.primary} / {dns.secondary}
                        </span>
                        <span className="text-[10.5px] text-zinc-500">{dns.tag}</span>
                        {dns.isFastest && (
                          <span className="px-2 py-0.5 rounded bg-white text-black text-[10px] font-mono-code font-bold">
                            MAIS RÁPIDO
                          </span>
                        )}
                        {isCurrent && (
                          <span className="px-2 py-0.5 rounded bg-white/[0.1] border border-white/[0.2] text-white text-[10px] font-mono-code">
                            EM USO
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-3">
                        <div className="flex-1 h-1.5 rounded-full bg-white/[0.07] overflow-hidden max-w-md">
                          <div
                            className={`h-full rounded-full transition-all duration-500 ${
                              dns.isFastest ? "bg-white" : "bg-zinc-500"
                            }`}
                            style={{ width: `${barPct}%` }}
                          />
                        </div>
                        <span className="text-xs font-mono-code text-zinc-200 tabular-nums shrink-0">
                          {dns.avgMs != null
                            ? `${dns.avgMs.toFixed(1)} ms (min ${dns.minMs?.toFixed(1)} ms)`
                            : "Sem resposta"}
                        </span>
                      </div>
                    </div>

                    <button
                      onClick={() => handleApplyDns(dns)}
                      disabled={applyingDnsId !== null || !dns.reachable}
                      className={`shrink-0 px-3.5 py-2 rounded-lg text-xs cursor-pointer disabled:opacity-40 ${
                        dns.isFastest ? "btn-mono-primary" : "btn-mono-secondary font-medium"
                      }`}
                    >
                      {applyingDnsId === dns.id
                        ? "Aplicando..."
                        : isCurrent
                          ? "Reaplicar"
                          : "Aplicar DNS"}
                    </button>
                  </SpotlightCard>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
