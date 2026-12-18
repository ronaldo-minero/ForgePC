import {
  Activity,
  ChevronDown,
  CircleAlert,
  CircleCheck,
  CircleMinus,
  Cpu,
  Eraser,
  Gamepad2,
  Gauge,
  Globe,
  Info,
  ListChecks,
  Lock,
  MemoryStick,
  Monitor,
  Pause,
  Play,
  Power,
  RefreshCw,
  RotateCcw,
  Rocket,
  Search,
  Shield,
  ShieldAlert,
  SlidersHorizontal,
  TriangleAlert,
  WandSparkles,
  X,
  Zap,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { TWEAKS_CATALOG } from "../data/defaultProfile";
import {
  applyDnsServers,
  endProcessByName,
  getActiveDns,
  getLivePerfSnapshot,
  getTweaksState,
  listHeavyProcesses,
  listStartupItems,
  relaunchAsAdmin,
  resetDnsDhcp,
  runDnsBenchmark,
  runQuickMode,
  subscribePerfStream,
  toggleStartupItem,
} from "../lib/tauriBridge";
import type {
  ActiveDnsInfo,
  DnsBenchResult,
  HardwareInfo,
  HeavyProcess,
  LivePerfSnapshot,
  QuickModeResult,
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
  onApplyAllSafe: (tweaks: TweakDefinition[]) => void;
  onNotify?: (kind: "success" | "error" | "info", text: string) => void;
}

type SubTabId = "tweaks" | "processes" | "startup" | "dns";
type QuickMode = "unfreeze" | "game" | "game-off" | "clean";

/** Intervalo do monitor em tempo real (ms). */
const PERF_STREAM_MS = 1000;

const CATEGORIES = [
  "Todos",
  "Desempenho & Jogos",
  "Rede & Latência",
  "Interface",
  "Privacidade",
  "Debloat",
] as const;

const IMPACT_STYLE: Record<TweakDefinition["impact"], string> = {
  Alto: "bg-white text-black border-white font-semibold",
  Médio: "bg-white/[0.14] text-white border-white/25",
  Baixo: "bg-transparent text-zinc-300 border-white/[0.18]",
  Visual: "bg-transparent text-zinc-500 border-white/[0.1]",
};

function fmtGb(mb: number): string {
  return (mb / 1024).toFixed(1);
}

function fmtMb(mb: number): string {
  return mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${Math.round(mb)} MB`;
}

/** Barra + número de um recurso do monitor ao vivo. */
function MetricCard({
  icon: Icon,
  label,
  value,
  pct,
  left,
  right,
  active,
  danger,
  onClick,
}: {
  icon: typeof Cpu;
  label: string;
  value: string;
  pct: number;
  left: string;
  right?: string;
  active: boolean;
  danger: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`text-left rounded-xl p-4 space-y-3 border transition-all cursor-pointer ${
        active
          ? "bg-white/[0.07] border-white/40"
          : danger
            ? "bg-[#0d0a0a] border-white/30 hover:border-white/50"
            : "bg-[#070708] border-white/[0.09] hover:border-white/25"
      }`}
    >
      <div className="flex items-center justify-between">
        <span className="text-[10.5px] font-mono-code uppercase tracking-[0.14em] text-zinc-500 flex items-center gap-1.5">
          <Icon className="w-3.5 h-3.5 text-zinc-400" />
          {label}
        </span>
        <span className="text-xl font-semibold font-mono-code tracking-tight text-white tabular-nums">{value}</span>
      </div>
      <div className="h-1.5 rounded-full bg-white/[0.08] overflow-hidden">
        <div
          className={`h-full w-full origin-left rounded-full transition-transform duration-300 ease-out will-change-transform ${
            danger ? "bg-white" : "bg-white/80"
          }`}
          style={{ transform: `scaleX(${Math.min(100, Math.max(0, pct)) / 100})` }}
        />
      </div>
      <div className="flex items-center justify-between text-[11px] font-mono-code text-zinc-500 gap-2 tabular-nums">
        <span className="truncate">{left}</span>
        {right && <span className="text-zinc-300 shrink-0">{right}</span>}
      </div>
    </button>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="text-[10px] text-zinc-500 uppercase">{label}</div>
      <div className="text-sm text-white font-semibold mt-0.5 tabular-nums">{value}</div>
    </div>
  );
}

function StepIcon({ status }: { status: string }) {
  if (status === "ok") return <CircleCheck className="w-4 h-4 text-white shrink-0 mt-0.5" />;
  if (status === "warn") return <TriangleAlert className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />;
  return <CircleMinus className="w-4 h-4 text-zinc-600 shrink-0 mt-0.5" />;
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
  const [expandedTweak, setExpandedTweak] = useState<string | null>(null);

  // Estado REAL dos ajustes, lido do Windows (e não só o que o app "lembra").
  const [sysState, setSysState] = useState<Record<string, boolean> | null>(null);

  // Monitor leve em tempo real
  const [perf, setPerf] = useState<LivePerfSnapshot | null>(null);
  const [paused, setPaused] = useState(false);
  const [expandedMetric, setExpandedMetric] = useState<"ram" | "cpu" | "gpu" | null>(null);

  // Modos rápidos
  const [quickRunning, setQuickRunning] = useState<QuickMode | null>(null);
  const [quickResult, setQuickResult] = useState<QuickModeResult | null>(null);

  // Processos pesados
  const [procs, setProcs] = useState<HeavyProcess[]>([]);
  const [procsLoaded, setProcsLoaded] = useState(false);
  const [loadingProcs, setLoadingProcs] = useState(false);
  const [procSort, setProcSort] = useState<"mem" | "cpu">("mem");
  const [endingProc, setEndingProc] = useState<string | null>(null);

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
  const isApplied = (t: TweakDefinition): boolean =>
    sysState && t.id in sysState ? sysState[t.id] : appliedSet.has(t.id);

  const visibleTweaks = TWEAKS_CATALOG.filter((t) => cat === "Todos" || t.category === cat);
  const trackedTweaks = TWEAKS_CATALOG.filter((t) => t.id !== "debloat-apps");
  const activeTweakCount = trackedTweaks.filter(isApplied).length;
  const pendingRecommended = TWEAKS_CATALOG.filter(
    (t) => t.recommended && !isApplied(t) && (!t.needsAdmin || isAdmin)
  );
  const recommendedNeedAdmin = TWEAKS_CATALOG.filter(
    (t) => t.recommended && !isApplied(t) && t.needsAdmin && !isAdmin
  ).length;

  const refreshTweakState = useCallback(async () => {
    try {
      setSysState(await getTweaksState());
    } catch {
      // mantém o último estado conhecido
    }
  }, []);

  useEffect(() => {
    void refreshTweakState();
  }, [refreshTweakState]);

  // Depois de aplicar/reverter algo (isBusy volta a false), relê o estado real do Windows.
  const wasBusy = useRef(false);
  useEffect(() => {
    if (wasBusy.current && !isBusy) void refreshTweakState();
    wasBusy.current = isBusy;
  }, [isBusy, refreshTweakState]);

  const pollPerf = useCallback(async () => {
    if (document.visibilityState !== "visible") return;
    try {
      setPerf(await getLivePerfSnapshot());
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

  const loadProcesses = useCallback(async () => {
    setLoadingProcs(true);
    try {
      setProcs(await listHeavyProcesses());
      setProcsLoaded(true);
    } catch (e) {
      onNotify?.("error", `Erro ao listar processos: ${String(e)}`);
    } finally {
      setLoadingProcs(false);
    }
  }, [onNotify]);

  useEffect(() => {
    if (subTab === "processes" && !procsLoaded) void loadProcesses();
    if (subTab === "startup" && !startupLoaded) void loadStartup();
    if (subTab === "dns" && !activeDns) void loadActiveDns();
  }, [subTab, procsLoaded, startupLoaded, activeDns, loadProcesses, loadStartup, loadActiveDns]);

  const handleQuick = async (mode: QuickMode) => {
    setQuickRunning(mode);
    setQuickResult(null);
    try {
      const res = await runQuickMode(mode);
      setQuickResult(res);
      onNotify?.(res.ok ? "success" : "error", res.message);
      await pollPerf();
      void refreshTweakState();
      if (procsLoaded) void loadProcesses();
    } catch (e) {
      onNotify?.("error", `Falha no modo rápido: ${String(e)}`);
    } finally {
      setQuickRunning(null);
    }
  };

  const handleEndProcess = async (p: HeavyProcess) => {
    setEndingProc(p.name);
    try {
      const res = await endProcessByName(p.name);
      onNotify?.(res.ok ? "success" : "error", res.message);
      await loadProcesses();
      await pollPerf();
    } finally {
      setEndingProc(null);
    }
  };

  const sortedProcs = useMemo(() => {
    const list = [...procs];
    list.sort((a, b) =>
      a.notResponding !== b.notResponding
        ? a.notResponding
          ? -1
          : 1
        : procSort === "mem"
          ? b.memMb - a.memMb
          : b.cpuPercent - a.cpuPercent
    );
    return list;
  }, [procs, procSort]);

  const ramPct = perf ? Math.min(100, Math.max(0, perf.ramPercent)) : 0;
  const cpuPct = perf ? Math.min(100, Math.max(0, perf.cpuPercent)) : 0;
  const gpuPct = perf?.gpuPercent != null ? Math.min(100, Math.max(0, perf.gpuPercent)) : null;
  const underLoad = perf != null && (ramPct >= 85 || cpuPct >= 90);

  const quickCards: {
    id: "unfreeze" | "game" | "clean";
    icon: typeof Rocket;
    title: string;
    tagline: string;
    does: string[];
    note?: string;
    primary?: boolean;
  }[] = [
    {
      id: "unfreeze",
      icon: Rocket,
      title: "Destravar PC",
      tagline: "PC lento ou travando? Um clique.",
      does: [
        "Esvazia a RAM: Working Sets e Standby List",
        "Apaga temporários, cache do Windows Update e relatórios de erro",
        "Renova o cache de DNS",
        "Avisa se algum app está travado",
      ],
      note: "Não fecha nenhum programa seu.",
      primary: true,
    },
    {
      id: "game",
      icon: Gamepad2,
      title: "Modo Jogo",
      tagline: "Antes de abrir o jogo.",
      does: [
        "Plano de energia Alto Desempenho",
        "Libera só o cache de RAM (não tira apps abertos da memória)",
        "Liga o Modo de Jogo do Windows",
        "Renova o cache de DNS",
      ],
      note: "Sair do modo volta ao plano Equilibrado.",
    },
    {
      id: "clean",
      icon: Eraser,
      title: "Limpeza profunda",
      tagline: "Libera espaço em disco.",
      does: [
        "Tudo da limpeza padrão",
        "Cache de Chrome, Edge e Brave (só cache, nunca senhas ou histórico)",
        "Caches de shaders DirectX, NVIDIA e AMD",
        "Cache da Otimização de Entrega",
      ],
      note: "Ao abrir um jogo depois, os shaders são recriados: pode haver stutter só na primeira vez.",
    },
  ];

  return (
    <div className="space-y-6 pb-10 animate-view-enter">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-white/[0.07] pb-5">
        <div className="space-y-1">
          <TabEyebrow tab="tweaks" />
          <h1 className="text-2xl font-semibold tracking-[-0.03em] text-white">Otimização do PC</h1>
          <p className="text-[13px] text-zinc-400">
            Modos de 1 clique para destravar ou preparar o PC, e ajustes do Windows com a lista exata do que muda.
          </p>
        </div>

        <button
          onClick={onCreateRestorePoint}
          disabled={isBusy}
          className="btn-mono-secondary flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium cursor-pointer disabled:opacity-40"
          title="Cria um ponto de restauração do Windows antes de mexer nos ajustes"
        >
          <Shield className="w-3.5 h-3.5" />
          Criar ponto de restauração
        </button>
      </div>

      {!isAdmin && (
        <div className="rounded-xl bg-[#0D0D0F] border border-white/[0.14] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-xs text-zinc-300">
            <ShieldAlert className="w-4 h-4 text-white shrink-0" />
            <span>
              Sem Administrador, a limpeza de RAM e os ajustes marcados com{" "}
              <Lock className="inline w-3 h-3 -mt-0.5" /> ficam bloqueados.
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

      {/* MODOS RÁPIDOS */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-[11px] font-mono-code uppercase tracking-[0.16em] text-zinc-500">Modos rápidos</h2>
          {underLoad && (
            <span className="inline-flex items-center gap-1.5 text-[11.5px] text-zinc-200 px-2.5 py-1 rounded-md bg-white/[0.07] border border-white/[0.18]">
              <CircleAlert className="w-3.5 h-3.5" />
              {ramPct >= 85 ? `RAM em ${ramPct.toFixed(0)}%` : `CPU em ${cpuPct.toFixed(0)}%`}: o Destravar PC deve ajudar agora.
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
          {quickCards.map((card) => {
            const Icon = card.icon;
            const running = quickRunning === card.id;
            const anyRunning = quickRunning !== null;
            return (
              <SpotlightCard key={card.id} active={card.primary} className="rounded-xl p-5 flex flex-col gap-4">
                <div className="flex items-start gap-3">
                  <div
                    className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                      card.primary ? "bg-white text-black" : "bg-white/[0.07] text-white border border-white/[0.12]"
                    }`}
                  >
                    <Icon className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-[15px] font-semibold tracking-[-0.02em] text-white">{card.title}</h3>
                    <p className="text-xs text-zinc-400">{card.tagline}</p>
                  </div>
                </div>

                <div className="space-y-1.5 flex-1">
                  <div className="text-[10px] font-mono-code uppercase tracking-[0.14em] text-zinc-600">O que muda</div>
                  <ul className="space-y-1">
                    {card.does.map((d) => (
                      <li key={d} className="text-[12px] text-zinc-300 leading-snug flex gap-2">
                        <span className="text-zinc-600 select-none">+</span>
                        <span>{d}</span>
                      </li>
                    ))}
                  </ul>
                  {card.note && (
                    <p className="text-[11.5px] text-zinc-500 leading-snug pt-1 flex gap-1.5">
                      <Info className="w-3 h-3 mt-0.5 shrink-0" />
                      {card.note}
                    </p>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <button
                    onClick={() => handleQuick(card.id)}
                    disabled={anyRunning}
                    className={`flex-1 flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-[13px] cursor-pointer disabled:opacity-40 ${
                      card.primary ? "btn-mono-primary" : "btn-mono-secondary font-medium"
                    }`}
                  >
                    {running ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Zap className="w-4 h-4" />}
                    {running ? "Executando..." : card.id === "game" ? "Ligar" : card.title}
                  </button>
                  {card.id === "game" && (
                    <button
                      onClick={() => handleQuick("game-off")}
                      disabled={anyRunning}
                      className="btn-mono-secondary px-3 py-2.5 rounded-xl text-xs font-medium cursor-pointer disabled:opacity-40"
                    >
                      Sair
                    </button>
                  )}
                </div>
              </SpotlightCard>
            );
          })}
        </div>

        {/* Resultado do último modo rápido */}
        {quickResult && (
          <SpotlightCard className="rounded-xl p-5 space-y-4 animate-view-enter">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <ListChecks className="w-4 h-4 text-white" />
                <h3 className="text-sm font-semibold text-white">{quickResult.title}: o que foi feito</h3>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {quickResult.ramBeforePercent != null && quickResult.ramAfterPercent != null && (
                  <span className="text-[11.5px] font-mono-code tabular-nums px-2.5 py-1 rounded-md bg-white/[0.06] border border-white/[0.12] text-zinc-300">
                    RAM {quickResult.ramBeforePercent.toFixed(1)}% →{" "}
                    <strong className="text-white">{quickResult.ramAfterPercent.toFixed(1)}%</strong>
                  </span>
                )}
                {quickResult.diskFreedMb > 0 && (
                  <span className="text-[11.5px] font-mono-code tabular-nums px-2.5 py-1 rounded-md bg-white/[0.06] border border-white/[0.12] text-zinc-300">
                    Disco <strong className="text-white">-{fmtMb(quickResult.diskFreedMb)}</strong>
                  </span>
                )}
                <button
                  onClick={() => setQuickResult(null)}
                  className="p-1.5 rounded-md text-zinc-500 hover:text-white hover:bg-white/[0.06] cursor-pointer"
                  aria-label="Fechar resultado"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <ul className="space-y-2">
              {quickResult.steps.map((s, i) => (
                <li key={`${s.label}-${i}`} className="flex gap-2.5">
                  <StepIcon status={s.status} />
                  <div className="min-w-0">
                    <div className={`text-[12.5px] font-medium ${s.status === "skip" ? "text-zinc-500" : "text-white"}`}>
                      {s.label}
                    </div>
                    <div className="text-[11.5px] text-zinc-500 leading-snug">{s.detail}</div>
                  </div>
                </li>
              ))}
            </ul>

            {quickResult.steps.some((s) => s.status === "warn") && (
              <button
                onClick={() => setSubTab("processes")}
                className="btn-mono-secondary px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer"
              >
                Ver processos pesados
              </button>
            )}
          </SpotlightCard>
        )}
      </section>

      {/* MONITOR AO VIVO */}
      <SpotlightCard className="rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Activity className="w-4 h-4 text-white" />
            <h2 className="text-[14px] font-semibold tracking-[-0.015em] text-white">Monitor em tempo real</h2>
            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-white/[0.06] border border-white/[0.1] text-[10px] font-mono-code text-zinc-300">
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  paused ? "bg-zinc-500" : "bg-white shadow-[0_0_6px_rgba(255,255,255,0.7)]"
                }`}
              />
              {paused ? "PAUSADO" : "AO VIVO"}
            </span>
          </div>
          <button
            onClick={() => setPaused((p) => !p)}
            className="btn-mono-secondary flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-medium cursor-pointer"
          >
            {paused ? <Play className="w-3 h-3" /> : <Pause className="w-3 h-3" />}
            {paused ? "Retomar" : "Pausar"}
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <MetricCard
            icon={MemoryStick}
            label="Memória RAM"
            value={perf ? `${ramPct.toFixed(1)}%` : "--"}
            pct={ramPct}
            left={perf ? `${fmtGb(perf.ramUsedMb)} / ${fmtGb(perf.ramTotalMb)} GB` : "Lendo..."}
            right={perf ? `${fmtGb(perf.ramAvailableMb)} GB livres` : undefined}
            active={expandedMetric === "ram"}
            danger={ramPct >= 85}
            onClick={() => setExpandedMetric((c) => (c === "ram" ? null : "ram"))}
          />
          <MetricCard
            icon={Cpu}
            label="Processador"
            value={perf ? `${cpuPct.toFixed(1)}%` : "--"}
            pct={cpuPct}
            left={hardware ? hardware.cpuName.replace(/\(R\)|\(TM\)|Processor/gi, "").trim() : "CPU local"}
            right={
              perf?.cpuTempC != null
                ? `${perf.cpuTempC.toFixed(0)}°C`
                : perf?.cpuFreqMhz
                  ? `${(perf.cpuFreqMhz / 1000).toFixed(2)} GHz`
                  : undefined
            }
            active={expandedMetric === "cpu"}
            danger={cpuPct >= 90}
            onClick={() => setExpandedMetric((c) => (c === "cpu" ? null : "cpu"))}
          />
          <MetricCard
            icon={Monitor}
            label="Placa de vídeo"
            value={gpuPct !== null ? `${gpuPct}%` : "N/A"}
            pct={gpuPct ?? 0}
            left={
              perf?.vramUsedMb != null && perf?.vramTotalMb != null
                ? `VRAM ${fmtGb(perf.vramUsedMb)} / ${fmtGb(perf.vramTotalMb)} GB`
                : (hardware?.gpus?.[0]?.name ?? "NVIDIA NVAPI")
            }
            right={perf?.gpuTempC != null ? `${perf.gpuTempC}°C` : undefined}
            active={expandedMetric === "gpu"}
            danger={(gpuPct ?? 0) >= 98}
            onClick={() => setExpandedMetric((c) => (c === "gpu" ? null : "gpu"))}
          />
        </div>

        {expandedMetric && perf && (
          <div className="rounded-xl bg-[#050506] border border-white/[0.1] p-3.5 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5 text-xs font-mono-code animate-view-enter">
            {expandedMetric === "cpu" && (
              <>
                <Stat label="Temperatura CPU" value={perf.cpuTempC != null ? `${perf.cpuTempC.toFixed(0)}°C` : "N/D (ACPI)"} />
                <Stat label="Clock atual" value={perf.cpuFreqMhz ? `${(perf.cpuFreqMhz / 1000).toFixed(2)} GHz` : "--"} />
                <Stat label="Processos" value={String(perf.processCount)} />
                <Stat label="Threads" value={String(perf.threadCount)} />
                <Stat
                  label="Tempo ligado"
                  value={`${Math.floor(perf.uptimeSecs / 3600)}h ${Math.floor((perf.uptimeSecs % 3600) / 60)}m`}
                />
              </>
            )}
            {expandedMetric === "ram" && (
              <>
                <Stat label="Em uso" value={`${fmtGb(perf.ramUsedMb)} GB (${perf.ramPercent.toFixed(1)}%)`} />
                <Stat label="Disponível" value={`${fmtGb(perf.ramAvailableMb)} GB`} />
                <Stat label="Cache do sistema" value={`${fmtGb(perf.ramCacheMb)} GB`} />
                <Stat label="Commit usado" value={`${fmtGb(perf.ramCommitUsedMb)} / ${fmtGb(perf.ramCommitLimitMb)} GB`} />
                <Stat label="Total físico" value={`${fmtGb(perf.ramTotalMb)} GB`} />
              </>
            )}
            {expandedMetric === "gpu" && (
              <>
                <Stat label="Temperatura GPU" value={perf.gpuTempC != null ? `${perf.gpuTempC}°C` : "--"} />
                <Stat label="Clock GPU" value={perf.gpuCoreMhz ? `${perf.gpuCoreMhz} MHz` : "--"} />
                <Stat label="Clock VRAM" value={perf.gpuMemMhz ? `${perf.gpuMemMhz} MHz` : "--"} />
                <Stat label="Ventoinha" value={perf.gpuFanRpm != null ? `${perf.gpuFanRpm} RPM` : "--"} />
                <Stat
                  label="VRAM"
                  value={
                    perf.vramUsedMb != null && perf.vramTotalMb != null
                      ? `${fmtGb(perf.vramUsedMb)} / ${fmtGb(perf.vramTotalMb)} GB`
                      : "--"
                  }
                />
              </>
            )}
          </div>
        )}
      </SpotlightCard>

      {/* SUB-ABAS */}
      <div className="flex flex-wrap items-center gap-2 border-b border-white/[0.07] pb-3">
        {[
          { id: "tweaks" as const, label: "Ajustes do Windows", icon: SlidersHorizontal, count: `${activeTweakCount}/${trackedTweaks.length}` },
          { id: "processes" as const, label: "Processos pesados", icon: Gauge, count: procsLoaded ? String(procs.length) : undefined },
          { id: "startup" as const, label: "Inicialização", icon: Power, count: startupLoaded ? String(activeStartupCount) : undefined },
          { id: "dns" as const, label: "Benchmark DNS", icon: Globe, count: dnsResults.length > 0 ? String(dnsResults.length) : undefined },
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

      {/* SUB-ABA: AJUSTES DO WINDOWS */}
      {subTab === "tweaks" && (
        <div className="space-y-4 animate-view-enter">
          <SpotlightCard className="rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
            <div className="flex-1 min-w-[240px] space-y-2">
              <div className="flex items-baseline gap-2">
                <span className="text-lg font-semibold text-white tabular-nums font-mono-code">
                  {activeTweakCount}
                  <span className="text-zinc-500"> / {trackedTweaks.length}</span>
                </span>
                <span className="text-xs text-zinc-400">ajustes ativos no seu Windows agora</span>
              </div>
              <div className="h-1.5 rounded-full bg-white/[0.08] overflow-hidden max-w-sm">
                <div
                  className="h-full rounded-full bg-white transition-all duration-500"
                  style={{ width: `${(activeTweakCount / Math.max(1, trackedTweaks.length)) * 100}%` }}
                />
              </div>
              <p className="text-[11.5px] text-zinc-500">
                O estado é lido do próprio Windows, então reflete também mudanças feitas fora do ForgePC.
              </p>
            </div>
            <div className="flex flex-col items-end gap-1.5">
              <button
                onClick={() => onApplyAllSafe(pendingRecommended)}
                disabled={isBusy || pendingRecommended.length === 0}
                className="btn-mono-primary flex items-center gap-2 px-4 py-2.5 rounded-xl text-[13px] cursor-pointer disabled:opacity-40"
              >
                <WandSparkles className="w-4 h-4" />
                {pendingRecommended.length > 0
                  ? `Aplicar recomendados (${pendingRecommended.length})`
                  : "Recomendados já ativos"}
              </button>
              {recommendedNeedAdmin > 0 && (
                <span className="text-[11px] text-zinc-500">+{recommendedNeedAdmin} exigem Administrador</span>
              )}
            </div>
          </SpotlightCard>

          <div className="flex flex-wrap gap-1.5">
            {CATEGORIES.map((c) => {
              const n = c === "Todos" ? TWEAKS_CATALOG.length : TWEAKS_CATALOG.filter((t) => t.category === c).length;
              return (
                <button
                  key={c}
                  onClick={() => setCat(c)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all cursor-pointer flex items-center gap-1.5 ${
                    cat === c
                      ? "bg-white text-black font-semibold"
                      : "bg-white/[0.03] text-zinc-400 border border-white/[0.07] hover:text-white"
                  }`}
                >
                  {c}
                  <span className={`text-[10px] font-mono-code ${cat === c ? "text-black/60" : "text-zinc-600"}`}>{n}</span>
                </button>
              );
            })}
          </div>

          <div className="space-y-2">
            {visibleTweaks.map((tweak) => {
              const on = isApplied(tweak);
              const open = expandedTweak === tweak.id;
              const locked = tweak.needsAdmin && !isAdmin;
              return (
                <SpotlightCard key={tweak.id} active={on} className="rounded-xl">
                  <div className="p-4 flex items-start gap-4">
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <h3 className="text-[13.5px] font-semibold tracking-[-0.015em] text-white">{tweak.name}</h3>
                        <span className={`text-[10px] font-mono-code uppercase px-1.5 py-0.5 rounded border ${IMPACT_STYLE[tweak.impact]}`}>
                          {tweak.impact === "Visual" ? "Visual" : `Impacto ${tweak.impact.toLowerCase()}`}
                        </span>
                        {tweak.recommended && (
                          <span className="text-[10px] font-mono-code uppercase px-1.5 py-0.5 rounded bg-white/[0.06] text-zinc-300 border border-white/[0.12]">
                            Recomendado
                          </span>
                        )}
                        {tweak.risk === "Avançado" && (
                          <span className="text-[10px] font-mono-code uppercase px-1.5 py-0.5 rounded border border-white/[0.22] text-zinc-400">
                            Avançado
                          </span>
                        )}
                        {tweak.needsAdmin && (
                          <span className="inline-flex items-center gap-1 text-[10px] font-mono-code uppercase px-1.5 py-0.5 rounded bg-white/[0.03] text-zinc-500">
                            <Lock className="w-2.5 h-2.5" />
                            Admin
                          </span>
                        )}
                        {tweak.needsReboot && (
                          <span className="inline-flex items-center gap-1 text-[10px] font-mono-code uppercase px-1.5 py-0.5 rounded bg-white/[0.03] text-zinc-500">
                            <RotateCcw className="w-2.5 h-2.5" />
                            Reiniciar o PC
                          </span>
                        )}
                        {!tweak.reversible && (
                          <span className="text-[10px] font-mono-code uppercase px-1.5 py-0.5 rounded bg-white/[0.03] text-zinc-500">
                            Sem desfazer
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-zinc-400 leading-relaxed">{tweak.description}</p>

                      <button
                        onClick={() => setExpandedTweak(open ? null : tweak.id)}
                        className="inline-flex items-center gap-1 text-[11px] text-zinc-500 hover:text-white cursor-pointer transition-colors"
                      >
                        <ChevronDown className={`w-3 h-3 transition-transform ${open ? "rotate-180" : ""}`} />
                        {open ? "Ocultar o que muda" : "Ver exatamente o que muda"}
                      </button>

                      {open && (
                        <ul className="mt-1 rounded-lg bg-[#050506] border border-white/[0.08] p-3 space-y-1.5 animate-view-enter">
                          {tweak.changes.map((c) => (
                            <li key={c} className="text-[11.5px] font-mono-code text-zinc-400 leading-snug flex gap-2">
                              <span className="text-zinc-600 select-none">›</span>
                              <span className="break-words min-w-0">{c}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>

                    <div className="shrink-0 flex flex-col items-end gap-1.5 pt-0.5">
                      {tweak.reversible ? (
                        <button
                          role="switch"
                          aria-checked={on}
                          aria-label={`${on ? "Reverter" : "Aplicar"} ${tweak.name}`}
                          disabled={isBusy || locked}
                          title={locked ? "Exige o ForgePC como Administrador" : on ? "Clique para reverter" : "Clique para aplicar"}
                          onClick={() => onRunTweak(tweak, on)}
                          className={`relative w-11 h-6 rounded-full border transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                            on ? "bg-white border-white" : "bg-white/[0.06] border-white/[0.18]"
                          }`}
                        >
                          <span
                            className={`absolute top-0.5 left-0.5 w-[18px] h-[18px] rounded-full transition-transform ${
                              on ? "translate-x-5 bg-black" : "translate-x-0 bg-zinc-400"
                            }`}
                          />
                        </button>
                      ) : (
                        <button
                          disabled={isBusy || locked}
                          onClick={() => onRunTweak(tweak, false)}
                          title={locked ? "Exige o ForgePC como Administrador" : undefined}
                          className="btn-mono-secondary px-3 py-1.5 rounded-lg text-[11px] font-medium cursor-pointer disabled:opacity-40"
                        >
                          {on ? "Executar de novo" : "Executar"}
                        </button>
                      )}
                      <span className={`text-[10px] font-mono-code uppercase ${on ? "text-white" : "text-zinc-600"}`}>
                        {locked ? "Requer admin" : on ? "Ativo" : "Desativado"}
                      </span>
                    </div>
                  </div>
                </SpotlightCard>
              );
            })}
          </div>
        </div>
      )}

      {/* SUB-ABA: PROCESSOS PESADOS */}
      {subTab === "processes" && (
        <div className="space-y-4 animate-view-enter">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1.5">
              {(
                [
                  ["mem", "Mais RAM"],
                  ["cpu", "Mais CPU"],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  onClick={() => setProcSort(id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition-all ${
                    procSort === id
                      ? "bg-white text-black font-semibold"
                      : "bg-white/[0.03] text-zinc-400 border border-white/[0.07] hover:text-white"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <button
              onClick={loadProcesses}
              disabled={loadingProcs}
              className="btn-mono-secondary flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium cursor-pointer disabled:opacity-40"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingProcs ? "animate-spin" : ""}`} />
              Atualizar
            </button>
          </div>

          <p className="text-xs text-zinc-500">
            Programas agrupados por nome (o Chrome, por exemplo, tem vários processos). Encerrar fecha todos de uma vez
            e você perde o que não salvou nele. Processos do sistema, antivírus e anti-cheat ficam protegidos.
          </p>

          {loadingProcs && procs.length === 0 ? (
            <div className="mono-card rounded-xl p-10 text-center text-xs text-zinc-500 font-mono-code">
              Medindo uso de RAM e CPU por programa...
            </div>
          ) : procs.length === 0 ? (
            <div className="mono-card rounded-xl p-10 text-center text-xs text-zinc-500">
              Nenhum processo relevante encontrado.
            </div>
          ) : (
            <div className="space-y-2">
              {sortedProcs.map((p) => {
                const maxMem = Math.max(...procs.map((x) => x.memMb), 1);
                return (
                  <SpotlightCard
                    key={p.name}
                    active={p.notResponding}
                    className="rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3"
                  >
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[13.5px] font-semibold text-white">{p.name}</span>
                        {p.count > 1 && (
                          <span className="text-[10px] font-mono-code px-1.5 py-0.5 rounded bg-white/[0.05] text-zinc-400 border border-white/[0.07]">
                            {p.count} processos
                          </span>
                        )}
                        {p.notResponding && (
                          <span className="text-[10px] font-mono-code uppercase px-1.5 py-0.5 rounded bg-white text-black font-semibold">
                            Não responde
                          </span>
                        )}
                        {p.protected && (
                          <span className="inline-flex items-center gap-1 text-[10px] font-mono-code uppercase px-1.5 py-0.5 rounded bg-white/[0.03] text-zinc-500">
                            <Lock className="w-2.5 h-2.5" />
                            Protegido
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-3">
                        <div className="flex-1 h-1.5 rounded-full bg-white/[0.07] overflow-hidden max-w-xs">
                          <div
                            className="h-full rounded-full bg-white/80"
                            style={{ width: `${Math.max(3, (p.memMb / maxMem) * 100)}%` }}
                          />
                        </div>
                        <span className="text-[11.5px] font-mono-code text-zinc-300 tabular-nums">
                          {fmtMb(p.memMb)} · CPU {p.cpuPercent.toFixed(1)}%
                        </span>
                      </div>
                    </div>
                    <button
                      onClick={() => handleEndProcess(p)}
                      disabled={p.protected || endingProc !== null}
                      className="btn-mono-secondary shrink-0 flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
                    >
                      <X className="w-3.5 h-3.5" />
                      {endingProc === p.name ? "Encerrando..." : "Encerrar"}
                    </button>
                  </SpotlightCard>
                );
              })}
            </div>
          )}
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
