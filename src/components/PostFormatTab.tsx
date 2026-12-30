import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronRight,
  CircleAlert,
  CircleCheck,
  CircleDashed,
  Clapperboard,
  Cpu,
  Download,
  ExternalLink,
  FolderOpen,
  Gamepad2,
  Gauge,
  Globe,
  Lock,
  Monitor,
  Palette,
  Play,
  Power,
  RefreshCw,
  Rocket,
  RotateCcw,
  Search,
  Shield,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Square,
  TriangleAlert,
  WandSparkles,
  Wrench,
  X,
  Zap,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AI_SKILLS_CATALOG } from "../data/aiSkills";
import { APP_CATEGORIES, MEDAL_DEFAULT_PRESET, TWEAKS_CATALOG } from "../data/defaultProfile";
import {
  applyCustomFile,
  applyDnsServers,
  applyFivemGraphicsPreset,
  applyMaxRefreshRate,
  createRestorePoint,
  getRonaldoKeybindsPreset,
  getTweaksState,
  getWingetStatus,
  installAiSkill,
  installApp,
  listInstalledAiSkills,
  listMonitorsRefreshRates,
  listStartupItems,
  openExternalUrl,
  pickFolder,
  relaunchAsAdmin,
  repairWinget,
  runDnsBenchmark,
  runTweak,
  saveFivemKeybinds,
  saveMedalConfig,
  setupNvidia1568AndFullscreen,
  toggleStartupItem,
} from "../lib/tauriBridge";
import type {
  AppItem,
  CustomFileTask,
  DriverRecommendation,
  HardwareInfo,
  MedalConfig,
  MonitorDisplayInfo,
  TweakDefinition,
  WingetStatus,
} from "../types";
import { SpotlightCard } from "./SpotlightCard";
import { TabEyebrow } from "./TabEyebrow";

interface PostFormatTabProps {
  hardware: HardwareInfo | null;
  apps: AppItem[];
  customFiles: CustomFileTask[];
  medalPreset: MedalConfig | null;
  customInstallDir: string | null;
  installedIds: Set<string>;
  isAdmin: boolean;
  isBusy: boolean;
  onChangeInstallDir: (dir: string | null) => void;
  onRefreshInstalled: () => Promise<void>;
  onMarkTweaksApplied: (ids: string[]) => void;
  onNotify: (kind: "success" | "error" | "info", text: string) => void;
}

type StepId =
  | "start"
  | "visual"
  | "display"
  | "perf"
  | "drivers"
  | "apps"
  | "personal";

interface PlannedAction {
  id: string;
  stepId: StepId;
  group: string;
  label: string;
  detail: string;
  needsAdmin?: boolean;
  needsReboot?: boolean;
  alreadyDone?: boolean;
  /** Depende do winget: a fila checa/repara o winget uma vez antes de rodar. */
  needsWinget?: boolean;
  run: () => Promise<{ status: "ok" | "skip" | "warn" | "error"; detail: string }>;
}

interface RunLogItem {
  id: string;
  group: string;
  label: string;
  status: "pending" | "running" | "ok" | "skip" | "warn" | "error";
  detail: string;
}

const STEPS: {
  id: StepId;
  num: string;
  short: string;
  title: string;
  subtitle: string;
  icon: typeof WandSparkles;
}[] = [
  {
    id: "start",
    num: "01",
    short: "Início",
    title: "Diagnóstico & Segurança",
    subtitle: "Veja o que falta no PC, escolha um ponto de partida opcional e ative proteção antes de começar.",
    icon: ShieldCheck,
  },
  {
    id: "visual",
    num: "02",
    short: "Visual",
    title: "Visual & Interface do Windows",
    subtitle: "Modo escuro, menu de contexto clássico, barra limpa, extensões, Win+V, Finalizar tarefa e mais.",
    icon: Palette,
  },
  {
    id: "display",
    num: "03",
    short: "Tela & Áudio",
    title: "Monitor (Hz), Áudio & Periféricos",
    subtitle: "Garanta a taxa de atualização máxima nos monitores, mira 1:1 no mouse e áudio sem redução em calls.",
    icon: Monitor,
  },
  {
    id: "perf",
    num: "04",
    short: "Desempenho",
    title: "Desempenho, Rede & Privacidade",
    subtitle: "Plano de energia, otimizações de jogos, benchmark/aplicação do DNS mais rápido e limpeza de anúncios.",
    icon: Gauge,
  },
  {
    id: "drivers",
    num: "05",
    short: "Drivers",
    title: "Runtimes & Drivers do Hardware",
    subtitle: "Pacotes essenciais pós-formatação e drivers selecionados para o hardware detectado neste PC.",
    icon: Cpu,
  },
  {
    id: "apps",
    num: "06",
    short: "Apps",
    title: "Aplicativos & Downloads",
    subtitle: "Marque os programas que deseja baixar e instalar automaticamente — ou aplique só este passo já agora.",
    icon: Download,
  },
  {
    id: "personal",
    num: "07",
    short: "Configs & Rodar",
    title: "Jogos, Configs Pessoais & Confirmação",
    subtitle: "Restaure Vencord, Medal, FiveM, Valorant, Git, VS Code, Skills de IA e confirme o plano completo.",
    icon: Rocket,
  },
];

// Partition TWEAKS_CATALOG cleanly by wizard step
const VISUAL_TWEAK_IDS = [
  "dark-mode",
  "classic-context-menu",
  "clean-taskbar-win11",
  "taskbar-left",
  "show-extensions",
  "show-hidden",
  "explorer-this-pc",
  "clipboard-history-on",
  "end-task-taskbar",
  "numlock-on-boot",
  "disable-transparency",
  "disable-animations",
] as const;

const PERIPHERAL_TWEAK_IDS = [
  "mouse-accel-off",
  "audio-no-ducking",
  "disable-sticky-keys",
  "usb-suspend-off",
] as const;

const PERF_GAME_TWEAK_IDS = [
  "ultimate-power",
  "game-mode",
  "disable-game-dvr",
  "fullscreen-opt-off",
  "mmcss-games",
  "foreground-priority",
  "power-throttling-off",
  "startup-delay-off",
  "disable-bg-apps",
] as const;

const NET_PRIVACY_TWEAK_IDS = [
  "delivery-opt-off",
  "network-no-nagle",
  "disable-ads",
  "disable-bing-search",
  "disable-lockscreen-tips",
  "disable-copilot",
  "disable-telemetry",
  "disable-hibernation",
  "debloat-apps",
] as const;

const PRESET_APP_IDS = {
  essential: ["brave", "discord", "vencord", "whatsapp", "winrar", "google-drive", "spotify", "vcredist", "vcredist-x86"],
  gamer: [
    "steam",
    "epic",
    "fivem",
    "rockstar",
    "ea-app",
    "ubisoft-connect",
    "curseforge",
    "medal",
    "discord",
    "vencord",
    "vcredist",
    "vcredist-x86",
    "dotnet-desktop-8",
  ],
  dev: [
    "antigravity",
    "vscode",
    "claude",
    "git",
    "github-desktop",
    "github-cli",
    "nodejs",
    "python",
    "rustup",
    "vs-buildtools",
    "windows-terminal",
    "mysql-server",
    "mysql-workbench",
    "heidisql",
    "xampp",
  ],
};

const HEAVY_LAUNCHER_KEYWORDS = [
  "steam",
  "epic",
  "spotify",
  "discord",
  "eaapp",
  "eadesktop",
  "overwolf",
  "curseforge",
  "riot",
  "rockstar",
  "medal",
  "teams",
  "onedrive",
];

function SelectableTweakRow({
  tweak,
  selected,
  alreadyActive,
  isAdmin,
  onToggle,
}: {
  tweak: TweakDefinition;
  selected: boolean;
  alreadyActive: boolean;
  isAdmin: boolean;
  onToggle: () => void;
}) {
  const blockedByAdmin = tweak.needsAdmin && !isAdmin;
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-pressed={selected}
      className={`text-left rounded-xl p-3.5 border transition-all cursor-pointer flex items-start gap-3 focus-visible:outline-2 focus-visible:outline-white/75 focus-visible:outline-offset-2 ${
        selected
          ? "bg-white/[0.075] border-white/40 shadow-[0_0_20px_rgba(255,255,255,0.04)]"
          : "bg-[#08080a] border-white/[0.08] hover:border-white/22"
      }`}
    >
      <span
        aria-hidden="true"
        className={`mt-0.5 w-4 h-4 rounded flex items-center justify-center shrink-0 border transition-colors ${
          selected
            ? "bg-white border-white text-black"
            : "bg-white/[0.03] border-white/25 text-transparent"
        }`}
      >
        <Check className="w-3 h-3 stroke-[3]" />
      </span>

      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[13px] font-semibold text-white leading-snug">
            {tweak.name}
          </span>
          {alreadyActive && (
            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-500/12 border border-emerald-400/25 text-[9.5px] font-mono-code text-emerald-300">
              <Check className="w-2.5 h-2.5" />
              Já ativo
            </span>
          )}
          {tweak.needsAdmin && (
            <span
              className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[9.5px] font-mono-code border ${
                blockedByAdmin
                  ? "bg-amber-500/12 border-amber-400/30 text-amber-300"
                  : "bg-white/[0.05] border-white/[0.12] text-zinc-400"
              }`}
            >
              <Lock className="w-2.5 h-2.5" />
              ADMIN
            </span>
          )}
          {tweak.needsReboot && (
            <span className="px-1.5 py-0.5 rounded bg-white/[0.04] border border-white/[0.09] text-[9.5px] font-mono-code text-zinc-500">
              reinício
            </span>
          )}
        </div>
        <p className="text-[11.5px] text-zinc-400 leading-relaxed">{tweak.description}</p>
      </div>
    </button>
  );
}

export function PostFormatTab({
  hardware,
  apps,
  customFiles,
  medalPreset,
  customInstallDir,
  installedIds,
  isAdmin,
  isBusy,
  onChangeInstallDir,
  onRefreshInstalled,
  onMarkTweaksApplied,
  onNotify,
}: PostFormatTabProps) {
  const [stepIdx, setStepIdx] = useState(0);
  const currentStep = STEPS[stepIdx];

  // Real system states read from Windows
  const [sysState, setSysState] = useState<Record<string, boolean>>({});
  const [loadingSys, setLoadingSys] = useState(true);
  const [monitors, setMonitors] = useState<MonitorDisplayInfo[]>([]);
  const [loadingMonitors, setLoadingMonitors] = useState(true);
  const [installedSkills, setInstalledSkills] = useState<Set<string>>(new Set());

  // User selections (explicit, toggleable on every step!)
  const [wantRestorePoint, setWantRestorePoint] = useState(false);
  const [selectedTweaks, setSelectedTweaks] = useState<Set<string>>(new Set());
  const [wantMaxHz, setWantMaxHz] = useState(false);
  const [wantAutoFastDns, setWantAutoFastDns] = useState(false);
  const [selectedRecIds, setSelectedRecIds] = useState<Set<string>>(new Set());
  const [selectedAppIds, setSelectedAppIds] = useState<Set<string>>(new Set());
  const [appCategory, setAppCategory] = useState<string>("Todos");
  const [appSearch, setAppSearch] = useState("");

  // Personal restores (Step 07)
  const [selectedFileIds, setSelectedFileIds] = useState<Set<string>>(new Set());
  const [gitUserName, setGitUserName] = useState("");
  const [gitUserEmail, setGitUserEmail] = useState("");
  const [wantMedalPreset, setWantMedalPreset] = useState(false);
  const [wantFivemGraphics, setWantFivemGraphics] = useState<"none" | "ultra" | "low">("none");
  const [wantFivemKeybinds, setWantFivemKeybinds] = useState(false);
  const [wantValorantDisplay, setWantValorantDisplay] = useState(false);
  const [selectedSkillIds, setSelectedSkillIds] = useState<Set<string>>(new Set());
  const [wantCleanStartup, setWantCleanStartup] = useState(false);
  const [skipAlreadyDone, setSkipAlreadyDone] = useState(true);
  const [wingetStatus, setWingetStatus] = useState<WingetStatus | null>(null);
  const [repairingWinget, setRepairingWinget] = useState(false);

  // Confirmation modal & execution runner
  const confirmDialogRef = useRef<HTMLDialogElement | null>(null);
  const [pendingConfirm, setPendingConfirm] = useState<{
    title: string;
    subtitle: string;
    actions: PlannedAction[];
    stepCompleted?: StepId;
  } | null>(null);
  const [completedSteps, setCompletedSteps] = useState<Set<StepId>>(new Set());

  const [runningQueue, setRunningQueue] = useState(false);
  const cancelRef = useRef(false);
  const [runItems, setRunItems] = useState<RunLogItem[]>([]);
  const [runTitle, setRunTitle] = useState<string>("");
  const [runFinishedSummary, setRunFinishedSummary] = useState<{
    ok: number;
    skip: number;
    warn: number;
    error: number;
    needsReboot: boolean;
  } | null>(null);

  const tweaksById = useMemo(
    () => new Map(TWEAKS_CATALOG.map((t) => [t.id, t])),
    []
  );

  const loadSystemDiagnostics = useCallback(async () => {
    setLoadingSys(true);
    setLoadingMonitors(true);
    try {
      const [tw, mons, skills] = await Promise.all([
        getTweaksState().catch(() => ({})),
        listMonitorsRefreshRates().catch(() => []),
        listInstalledAiSkills().catch(() => []),
      ]);
      setSysState(tw);
      setMonitors(mons);
      setInstalledSkills(new Set(skills.map((s) => s.toLowerCase())));
    } finally {
      setLoadingSys(false);
      setLoadingMonitors(false);
    }
  }, []);

  useEffect(() => {
    void loadSystemDiagnostics();
  }, [loadSystemDiagnostics]);

  useEffect(() => {
    getWingetStatus()
      .then(setWingetStatus)
      .catch(() => setWingetStatus(null));
  }, []);

  const handleRepairWinget = async () => {
    setRepairingWinget(true);
    try {
      const res = await repairWinget();
      onNotify(res.ok ? "success" : "error", res.message);
      setWingetStatus(await getWingetStatus().catch(() => null));
      if (res.ok) await onRefreshInstalled();
    } finally {
      setRepairingWinget(false);
    }
  };

  // Open/close native <dialog> smoothly when pendingConfirm changes
  useEffect(() => {
    const dlg = confirmDialogRef.current;
    if (!dlg) return;
    if (pendingConfirm && !dlg.open) {
      dlg.showModal();
    } else if (!pendingConfirm && dlg.open) {
      dlg.close();
    }
  }, [pendingConfirm]);

  const isAppInstalled = useCallback(
    (app: AppItem): boolean => {
      if (app.wingetId && installedIds.has(app.wingetId.toLowerCase())) return true;
      return installedIds.has(app.id.toLowerCase());
    },
    [installedIds]
  );

  const isRecInstalled = useCallback(
    (rec: DriverRecommendation): boolean => {
      const norm = rec.id.replace(/^rec-/, "").toLowerCase();
      if (installedIds.has(norm)) return true;
      return rec.wingetId ? installedIds.has(rec.wingetId.toLowerCase()) : false;
    },
    [installedIds]
  );

  // Readiness Score (0-100%) based on real system inspection
  const readinessChecks = useMemo(() => {
    const monitorsBoostNeeded = monitors.some((m) => m.needsBoost);
    const hasVcRedist = Array.from(installedIds).some((id) => id.includes("vcredist"));
    return [
      { label: "Modo Escuro global", ok: !!sysState["dark-mode"], step: 1 },
      { label: "Extensões de arquivo visíveis", ok: !!sysState["show-extensions"], step: 1 },
      { label: "Monitor no Hz máximo", ok: monitors.length > 0 && !monitorsBoostNeeded, step: 2 },
      { label: "Aceleração do mouse desligada", ok: !!sysState["mouse-accel-off"], step: 2 },
      { label: "Áudio sem redução em calls", ok: !!sysState["audio-no-ducking"], step: 2 },
      { label: "Teclas de Aderência desativadas", ok: !!sysState["disable-sticky-keys"], step: 2 },
      { label: "Plano Alto Desempenho", ok: !!sysState["ultimate-power"], step: 3 },
      { label: "Game DVR desligado", ok: !!sysState["disable-game-dvr"], step: 3 },
      { label: "Sem anúncios & busca Bing", ok: !!sysState["disable-ads"] && !!sysState["disable-bing-search"], step: 3 },
      { label: "Visual C++ instalado", ok: hasVcRedist, step: 4 },
    ];
  }, [sysState, monitors, installedIds]);

  const readinessScore = useMemo(() => {
    const passed = readinessChecks.filter((c) => c.ok).length;
    return Math.round((passed / readinessChecks.length) * 100);
  }, [readinessChecks]);

  // Preset helper (ONLY pre-selects checkboxes; user ALWAYS reviews & clicks confirm!)
  const applyPresetSelection = (mode: "recommended" | "gamer" | "devgamer" | "clear") => {
    if (mode === "clear") {
      setWantRestorePoint(false);
      setSelectedTweaks(new Set());
      setWantMaxHz(false);
      setWantAutoFastDns(false);
      setSelectedRecIds(new Set());
      setSelectedAppIds(new Set());
      setSelectedFileIds(new Set());
      setWantMedalPreset(false);
      setWantFivemGraphics("none");
      setWantFivemKeybinds(false);
      setWantValorantDisplay(false);
      setSelectedSkillIds(new Set());
      setWantCleanStartup(false);
      onNotify("info", "Seleção limpa. Agora escolha manualmente nos steps o que deseja aplicar.");
      return;
    }

    const baseVisual = [
      "dark-mode",
      "classic-context-menu",
      "clean-taskbar-win11",
      "show-extensions",
      "show-hidden",
      "explorer-this-pc",
      "clipboard-history-on",
      "end-task-taskbar",
      "numlock-on-boot",
    ];
    const basePeriph = ["mouse-accel-off", "audio-no-ducking", "disable-sticky-keys", "usb-suspend-off"];
    const basePerf = TWEAKS_CATALOG.filter(
      (t) =>
        t.recommended &&
        (!t.needsAdmin || isAdmin) &&
        (PERF_GAME_TWEAK_IDS.includes(t.id as (typeof PERF_GAME_TWEAK_IDS)[number]) ||
          NET_PRIVACY_TWEAK_IDS.includes(t.id as (typeof NET_PRIVACY_TWEAK_IDS)[number]))
    ).map((t) => t.id);
    const privacySafe = ["disable-ads", "disable-bing-search", "disable-lockscreen-tips", "disable-copilot"];

    const nextTweaks = new Set<string>([...baseVisual, ...basePeriph, ...basePerf, ...privacySafe]);
    if (mode === "gamer" || mode === "devgamer") {
      nextTweaks.add("disable-animations");
    }

    // Drivers & runtimes not yet installed
    const nextRecs = new Set<string>();
    (hardware?.recommendations ?? []).forEach((r) => {
      if (r.sourceType !== "url_page" && !isRecInstalled(r)) {
        nextRecs.add(r.id);
      }
    });

    // Apps not yet installed
    const rawAppIds =
      mode === "recommended"
        ? PRESET_APP_IDS.essential
        : mode === "gamer"
          ? [...PRESET_APP_IDS.essential, ...PRESET_APP_IDS.gamer]
          : [...PRESET_APP_IDS.essential, ...PRESET_APP_IDS.gamer, ...PRESET_APP_IDS.dev];
    const nextApps = new Set<string>();
    for (const id of rawAppIds) {
      const found = apps.find((a) => a.id === id);
      if (found && !isAppInstalled(found)) {
        nextApps.add(id);
      }
    }

    const nextFiles = new Set<string>();
    if (customFiles.some((f) => f.id === "addon-vencord-settings")) {
      nextFiles.add("addon-vencord-settings");
    }
    if (mode === "devgamer") {
      customFiles.forEach((f) => nextFiles.add(f.id));
    }

    const nextSkills = new Set<string>();
    if (mode === "devgamer") {
      ["ui-ux-pro-max", "frontend-slides", "humanizer"].forEach((s) => nextSkills.add(s));
    }

    setWantRestorePoint(isAdmin);
    setSelectedTweaks(nextTweaks);
    setWantMaxHz(monitors.some((m) => m.needsBoost));
    setWantAutoFastDns(isAdmin);
    setSelectedRecIds(nextRecs);
    setSelectedAppIds(nextApps);
    setSelectedFileIds(nextFiles);
    setWantMedalPreset(mode === "gamer" || mode === "devgamer");
    setWantFivemGraphics(mode === "gamer" || mode === "devgamer" ? "ultra" : "none");
    setWantFivemKeybinds(mode === "gamer" || mode === "devgamer");
    setWantValorantDisplay(mode === "gamer" || mode === "devgamer");
    setSelectedSkillIds(nextSkills);
    setWantCleanStartup(true);

    const label =
      mode === "recommended"
        ? "Recomendado Completo"
        : mode === "gamer"
          ? "Setup Gamer"
          : "Setup Dev + Gamer";
    onNotify("info", `Preset "${label}" pré-selecionado! Revise cada passo e confirme quando estiver pronto.`);
  };

  const toggleSet = (setter: React.Dispatch<React.SetStateAction<Set<string>>>, id: string) => {
    setter((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectGroupTweaks = (ids: readonly string[], mode: "pending" | "recommended" | "clear") => {
    setSelectedTweaks((prev) => {
      const next = new Set(prev);
      for (const id of ids) {
        if (mode === "clear") {
          next.delete(id);
        } else if (mode === "pending") {
          const t = tweaksById.get(id);
          if (!sysState[id] && t && (!t.needsAdmin || isAdmin)) {
            next.add(id);
          }
        } else {
          const t = tweaksById.get(id);
          if (t && (t.recommended || id === "dark-mode" || id === "show-extensions" || id === "show-hidden" || id === "explorer-this-pc" || id === "clean-taskbar-win11" || id === "disable-ads" || id === "disable-bing-search")) {
            if (!t.needsAdmin || isAdmin) next.add(id);
          }
        }
      }
      return next;
    });
  };

  const addAppGroup = (ids: string[]) => {
    setSelectedAppIds((prev) => {
      const next = new Set(prev);
      for (const id of ids) {
        const found = apps.find((a) => a.id === id);
        if (found && !isAppInstalled(found)) next.add(id);
      }
      return next;
    });
  };

  // Build executable action plan from all current selections (optionally scoped to one step)
  const buildPlannedActions = useCallback(
    (onlyStep?: StepId): PlannedAction[] => {
      const list: PlannedAction[] = [];
      const include = (s: StepId) => !onlyStep || onlyStep === s;

      // Step 01: Restore Point
      if (include("start") && wantRestorePoint) {
        list.push({
          id: "restore-point",
          stepId: "start",
          group: "Segurança",
          label: "Criar Ponto de Restauração do Windows",
          detail: "Salva um ponto de retorno antes das mudanças no registro.",
          needsAdmin: true,
          run: async () => {
            const res = await createRestorePoint();
            return { status: res.ok ? "ok" : "warn", detail: res.message };
          },
        });
      }

      // Helper for tweak groups
      const pushTweakActions = (stepId: StepId, group: string, ids: readonly string[]) => {
        if (!include(stepId)) return;
        for (const id of ids) {
          if (!selectedTweaks.has(id)) continue;
          const t = tweaksById.get(id);
          if (!t) continue;
          const already = id !== "debloat-apps" && !!sysState[id];
          list.push({
            id: `tweak-${id}`,
            stepId,
            group,
            label: t.name,
            detail: t.description,
            needsAdmin: t.needsAdmin,
            needsReboot: t.needsReboot,
            alreadyDone: already,
            run: async () => {
              if (skipAlreadyDone && already) {
                return { status: "skip", detail: "Já estava ativo no Windows." };
              }
              const res = await runTweak(id, false);
              if (res.ok) onMarkTweaksApplied([id]);
              return { status: res.ok ? "ok" : "error", detail: res.message };
            },
          });
        }
      };

      // Step 02: Visual & Interface
      pushTweakActions("visual", "Visual & Windows", VISUAL_TWEAK_IDS);

      // Step 03: Monitor Hz + Peripherals/Audio
      if (include("display") && wantMaxHz) {
        const boostable = monitors.filter((m) => m.needsBoost);
        const alreadyMax = monitors.length > 0 && boostable.length === 0;
        list.push({
          id: "monitor-max-hz",
          stepId: "display",
          group: "Tela & Monitores",
          label:
            boostable.length > 0
              ? `Aplicar taxa máxima (${boostable.map((m) => `${m.currentHz}→${m.maxHz}Hz`).join(", ")})`
              : "Aplicar taxa de atualização máxima (Hz)",
          detail: "Mantém a resolução atual e ativa o maior Hz suportado por cada monitor.",
          alreadyDone: alreadyMax,
          run: async () => {
            if (skipAlreadyDone && alreadyMax) {
              return { status: "skip", detail: "Monitores já estão no Hz máximo." };
            }
            const res = await applyMaxRefreshRate(null);
            return { status: res.ok ? "ok" : "error", detail: res.message };
          },
        });
      }
      pushTweakActions("display", "Áudio & Periféricos", PERIPHERAL_TWEAK_IDS);

      // Step 04: Performance, Network & Privacy
      pushTweakActions("perf", "Desempenho & Jogos", PERF_GAME_TWEAK_IDS);
      if (include("perf") && wantAutoFastDns) {
        list.push({
          id: "auto-fastest-dns",
          stepId: "perf",
          group: "Rede & DNS",
          label: "Testar e aplicar DNS mais rápido automaticamente",
          detail: "Executa benchmark local (Cloudflare, Google, Quad9...) e aplica o de menor ping.",
          needsAdmin: true,
          run: async () => {
            const results = await runDnsBenchmark();
            const best = results.find((r) => r.isFastest && r.reachable) ?? results.find((r) => r.reachable);
            if (!best) {
              return { status: "warn", detail: "Nenhum servidor DNS respondeu ao teste." };
            }
            const res = await applyDnsServers(best.name, best.primary, best.secondary);
            return {
              status: res.ok ? "ok" : "error",
              detail: res.ok
                ? `${best.name} (${best.avgMs != null ? `${best.avgMs} ms` : best.primary}) aplicado.`
                : res.message,
            };
          },
        });
      }
      pushTweakActions("perf", "Rede & Privacidade", NET_PRIVACY_TWEAK_IDS);

      // Step 05: Drivers & Runtimes
      if (include("drivers")) {
        for (const rec of hardware?.recommendations ?? []) {
          if (!selectedRecIds.has(rec.id)) continue;
          const already = isRecInstalled(rec);
          list.push({
            id: `rec-${rec.id}`,
            stepId: "drivers",
            group: "Drivers & Runtimes",
            label: rec.name,
            detail: rec.reason,
            alreadyDone: already && rec.sourceType !== "url_page",
            needsWinget: rec.sourceType === "winget",
            run: async () => {
              if (rec.sourceType === "url_page" && rec.url) {
                await openExternalUrl(rec.url);
                return { status: "ok", detail: "Página oficial aberta no navegador." };
              }
              if (skipAlreadyDone && already) {
                return { status: "skip", detail: "Já instalado neste PC." };
              }
              const item: AppItem = {
                id: rec.id,
                name: rec.name,
                description: rec.reason,
                category: "Drivers & Hardware",
                sourceType: rec.sourceType,
                wingetId: rec.wingetId,
                githubRepo: rec.githubRepo,
                assetPattern: rec.assetPattern,
                directUrl: rec.url,
                tags: ["hardware"],
              };
              const res = await installApp(item, customInstallDir);
              return { status: res.ok ? "ok" : "error", detail: res.message };
            },
          });
        }
      }

      // Step 06: Apps & Downloads
      if (include("apps")) {
        for (const app of apps) {
          if (!selectedAppIds.has(app.id)) continue;
          const already = isAppInstalled(app);
          list.push({
            id: `app-${app.id}`,
            stepId: "apps",
            group: "Aplicativos",
            label: app.name,
            detail: app.wingetId ? `winget · ${app.wingetId}` : app.sourceType === "url_page" ? "Site oficial" : app.description,
            alreadyDone: already && app.sourceType !== "url_page",
            needsWinget: app.sourceType === "winget",
            run: async () => {
              if (app.sourceType === "url_page" && app.directUrl) {
                await openExternalUrl(app.directUrl);
                return { status: "ok", detail: "Página oficial de download aberta." };
              }
              if (skipAlreadyDone && already) {
                return { status: "skip", detail: "Aplicativo já está instalado." };
              }
              const res = await installApp(app, customInstallDir);
              return { status: res.ok ? "ok" : "error", detail: res.message };
            },
          });
        }
      }

      // Step 07: Personal Configs, Games & AI Skills
      if (include("personal")) {
        for (const file of customFiles) {
          if (!selectedFileIds.has(file.id)) continue;
          list.push({
            id: `file-${file.id}`,
            stepId: "personal",
            group: "Dotfiles & Addons",
            label: file.name,
            detail: `${file.targetDir}${file.fileName ? `\\${file.fileName}` : ""}`,
            run: async () => {
              let taskToRun = file;
              if (file.id === "file-gitconfig" && (gitUserName.trim() || gitUserEmail.trim())) {
                const userLines = [
                  "[user]",
                  gitUserName.trim() ? `\tname = ${gitUserName.trim()}` : "",
                  gitUserEmail.trim() ? `\temail = ${gitUserEmail.trim()}` : "",
                ]
                  .filter(Boolean)
                  .join("\n");
                taskToRun = {
                  ...file,
                  fileContent: `${userLines}\n${file.fileContent ?? ""}`,
                };
              }
              const res = await applyCustomFile(taskToRun);
              return { status: res.ok ? "ok" : "error", detail: res.message };
            },
          });
        }

        if (wantMedalPreset) {
          list.push({
            id: "personal-medal",
            stepId: "personal",
            group: "Jogos & Configs",
            label: "Medal.tv — Aplicar preset salvo",
            detail: "Restaura tecla de clipe, duração, faixas de áudio por processo e qualidade.",
            run: async () => {
              const cfg = medalPreset ?? MEDAL_DEFAULT_PRESET;
              const res = await saveMedalConfig(cfg, false);
              return { status: res.ok ? "ok" : "warn", detail: res.message };
            },
          });
        }

        if (wantFivemGraphics !== "none") {
          list.push({
            id: "personal-fivem-gfx",
            stepId: "personal",
            group: "Jogos & Configs",
            label: `FiveM — Gráficos ${wantFivemGraphics === "ultra" ? "2K Ultra" : "Full HD Low"}`,
            detail: "Aplica gta5_settings.xml ajustado para a GPU detectada.",
            run: async () => {
              const res = await applyFivemGraphicsPreset(
                wantFivemGraphics,
                hardware?.gpus?.[0]?.name ?? null
              );
              return { status: res.ok ? "ok" : "warn", detail: res.message };
            },
          });
        }

        if (wantFivemKeybinds) {
          list.push({
            id: "personal-fivem-keys",
            stepId: "personal",
            group: "Jogos & Configs",
            label: "FiveM — Restaurar Keybinds salvos",
            detail: "Aplica atalhos de voz e aeronaves em user.xml / fivem.cfg.",
            run: async () => {
              const entries = await getRonaldoKeybindsPreset();
              const res = await saveFivemKeybinds(entries);
              return { status: res.ok ? "ok" : "warn", detail: res.message };
            },
          });
        }

        if (wantValorantDisplay) {
          list.push({
            id: "personal-valorant",
            stepId: "personal",
            group: "Jogos & Configs",
            label: "VALORANT — Resolução 1568×1080 + Tela Inteira",
            detail: "Registra modo personalizado NVIDIA e força escala Tela Inteira.",
            needsAdmin: true,
            run: async () => {
              const res = await setupNvidia1568AndFullscreen();
              return { status: res.ok ? "ok" : "warn", detail: res.message };
            },
          });
        }

        for (const skill of AI_SKILLS_CATALOG) {
          if (!selectedSkillIds.has(skill.id)) continue;
          const already = skill.folderHints.some((h) => installedSkills.has(h.toLowerCase()));
          list.push({
            id: `skill-${skill.id}`,
            stepId: "personal",
            group: "Skills de IA",
            label: `Skill: ${skill.name}`,
            detail: skill.repo,
            alreadyDone: already,
            run: async () => {
              if (skipAlreadyDone && already) {
                return { status: "skip", detail: "Skill já instalada globalmente." };
              }
              const res = await installAiSkill(skill.name, skill.repo);
              return { status: res.ok ? "ok" : "error", detail: res.message };
            },
          });
        }

        if (wantCleanStartup) {
          list.push({
            id: "personal-clean-startup",
            stepId: "personal",
            group: "Inicialização",
            label: "Limpar inicialização de launchers pesados",
            detail: "Desativa abertura automática de Steam, Epic, Spotify, Discord, Overwolf, etc.",
            run: async () => {
              const items = await listStartupItems();
              const targets = items.filter(
                (i) =>
                  i.enabled &&
                  !i.isSystem &&
                  HEAVY_LAUNCHER_KEYWORDS.some(
                    (kw) =>
                      i.name.toLowerCase().includes(kw) || i.command.toLowerCase().includes(kw)
                  )
              );
              if (targets.length === 0) {
                return { status: "skip", detail: "Nenhum launcher pesado ativo na inicialização." };
              }
              let disabled = 0;
              for (const t of targets) {
                const r = await toggleStartupItem(t.scope, t.rawName, false);
                if (r.ok) disabled++;
              }
              return {
                status: disabled > 0 ? "ok" : "warn",
                detail: `${disabled}/${targets.length} launchers removidos da inicialização automática.`,
              };
            },
          });
        }
      }

      return list;
    },
    [
      wantRestorePoint,
      selectedTweaks,
      tweaksById,
      sysState,
      skipAlreadyDone,
      onMarkTweaksApplied,
      wantMaxHz,
      monitors,
      wantAutoFastDns,
      hardware,
      selectedRecIds,
      isRecInstalled,
      customInstallDir,
      apps,
      selectedAppIds,
      isAppInstalled,
      customFiles,
      selectedFileIds,
      gitUserName,
      gitUserEmail,
      wantMedalPreset,
      medalPreset,
      wantFivemGraphics,
      wantFivemKeybinds,
      wantValorantDisplay,
      selectedSkillIds,
      installedSkills,
      wantCleanStartup,
    ]
  );

  const allPlannedActions = useMemo(() => buildPlannedActions(), [buildPlannedActions]);
  const currentStepActions = useMemo(
    () => buildPlannedActions(currentStep.id),
    [buildPlannedActions, currentStep.id]
  );

  const countByStep = useMemo(() => {
    const map: Record<StepId, number> = {
      start: 0,
      visual: 0,
      display: 0,
      perf: 0,
      drivers: 0,
      apps: 0,
      personal: 0,
    };
    for (const a of allPlannedActions) {
      map[a.stepId] += 1;
    }
    return map;
  }, [allPlannedActions]);

  // Open explicit confirmation dialog before running ANY batch
  const requestConfirmation = (title: string, subtitle: string, actions: PlannedAction[], stepCompleted?: StepId) => {
    if (actions.length === 0) {
      onNotify("info", "Nenhuma opção marcada nesta etapa ainda. Selecione o que deseja aplicar.");
      return;
    }
    setPendingConfirm({ title, subtitle, actions, stepCompleted });
  };

  // Run confirmed queue sequentially with live per-item progress
  const executeConfirmedPlan = async () => {
    if (!pendingConfirm) return;
    const { title, actions, stepCompleted } = pendingConfirm;
    setPendingConfirm(null);

    cancelRef.current = false;
    setRunningQueue(true);
    setRunTitle(title);
    setRunFinishedSummary(null);
    setRunItems(
      actions.map((a) => ({
        id: a.id,
        group: a.group,
        label: a.label,
        status: "pending",
        detail: a.detail,
      }))
    );

    let ok = 0;
    let skip = 0;
    let warn = 0;
    let error = 0;
    let needsReboot = false;
    let ranAnyAppOrDriver = false;

    // Preflight do winget: num Windows recém-instalado ele pode ainda não estar registrado.
    let wingetReady = true;
    if (actions.some((a) => a.needsWinget && !(skipAlreadyDone && a.alreadyDone))) {
      let st = await getWingetStatus().catch(() => null);
      if (!st?.available) {
        onNotify("info", "winget não encontrado. Tentando registrar o Instalador de Aplicativo...");
        await repairWinget().catch(() => null);
        st = await getWingetStatus().catch(() => null);
      }
      wingetReady = !!st?.available;
      setWingetStatus(st);
      if (!wingetReady) {
        onNotify(
          "error",
          "winget indisponível: os apps via winget serão pulados. Atualize o \"Instalador de Aplicativo\" na Microsoft Store e rode de novo."
        );
      }
    }

    for (let i = 0; i < actions.length; i++) {
      const action = actions[i];
      if (cancelRef.current) {
        setRunItems((prev) =>
          prev.map((it, idx) =>
            idx >= i ? { ...it, status: "skip", detail: "Cancelado pelo usuário." } : it
          )
        );
        skip += actions.length - i;
        break;
      }

      setRunItems((prev) =>
        prev.map((it, idx) =>
          idx === i ? { ...it, status: "running", detail: "Executando..." } : it
        )
      );

      try {
        const res =
          action.needsWinget && !wingetReady && !(skipAlreadyDone && action.alreadyDone)
            ? {
                status: "error" as const,
                detail: "winget indisponível neste Windows. Atualize o Instalador de Aplicativo na Microsoft Store.",
              }
            : await action.run();
        if (res.status === "ok") {
          ok++;
          if (action.needsReboot) needsReboot = true;
          if (action.stepId === "apps" || action.stepId === "drivers") ranAnyAppOrDriver = true;
        } else if (res.status === "skip") {
          skip++;
        } else if (res.status === "warn") {
          warn++;
        } else {
          error++;
        }
        setRunItems((prev) =>
          prev.map((it, idx) =>
            idx === i ? { ...it, status: res.status, detail: res.detail } : it
          )
        );
      } catch (err) {
        error++;
        setRunItems((prev) =>
          prev.map((it, idx) =>
            idx === i ? { ...it, status: "error", detail: String(err) } : it
          )
        );
      }
    }

    setRunningQueue(false);
    setRunFinishedSummary({ ok, skip, warn, error, needsReboot });
    if (stepCompleted) {
      setCompletedSteps((prev) => new Set(prev).add(stepCompleted));
    } else {
      const touched = new Set<StepId>(actions.map((a) => a.stepId));
      setCompletedSteps((prev) => new Set([...prev, ...touched]));
    }

    await loadSystemDiagnostics();
    if (ranAnyAppOrDriver) {
      await onRefreshInstalled();
    }

    onNotify(
      error === 0 ? "success" : "info",
      `${title} finalizado: ${ok} aplicados, ${skip} pulados${warn > 0 ? `, ${warn} aviso(s)` : ""}${error > 0 ? `, ${error} erro(s)` : ""}.`
    );
  };

  const doneCount = useMemo(
    () => runItems.filter((i) => i.status !== "pending" && i.status !== "running").length,
    [runItems]
  );

  const filteredApps = useMemo(() => {
    const q = appSearch.trim().toLowerCase();
    return apps.filter((a) => {
      if (appCategory !== "Todos" && a.category !== appCategory) return false;
      if (!q) return true;
      return (
        a.name.toLowerCase().includes(q) ||
        a.description.toLowerCase().includes(q) ||
        (a.wingetId ?? "").toLowerCase().includes(q) ||
        a.tags.some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [apps, appCategory, appSearch]);

  const groupedSummary = useMemo(() => {
    const map = new Map<string, PlannedAction[]>();
    for (const a of allPlannedActions) {
      const arr = map.get(a.group) ?? [];
      arr.push(a);
      map.set(a.group, arr);
    }
    return Array.from(map.entries());
  }, [allPlannedActions]);

  const pendingConfirmAdminBlocked = useMemo(
    () =>
      !isAdmin && pendingConfirm
        ? pendingConfirm.actions.filter((a) => a.needsAdmin).length
        : 0,
    [isAdmin, pendingConfirm]
  );

  const StepIcon = currentStep.icon;

  return (
    <div className="space-y-6 pb-10 animate-view-enter">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-white/[0.07] pb-5">
        <div className="space-y-1">
          <TabEyebrow tab="postformat" />
          <h1 className="text-2xl font-semibold tracking-[-0.03em] text-white flex items-center gap-2.5">
            <WandSparkles className="w-6 h-6 text-white shrink-0" />
            Assistente Pós-Formatação
          </h1>
          <p className="text-[13px] text-zinc-400">
            Configure o Windows, monitores, desempenho, drivers, apps e configs pessoais passo a passo — nada é alterado sem você selecionar e confirmar.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <span className="px-2.5 py-1.5 rounded-lg bg-white/[0.05] border border-white/[0.1] text-[11px] font-mono-code text-zinc-200 tabular-nums">
            {allPlannedActions.length} {allPlannedActions.length === 1 ? "ação selecionada" : "ações selecionadas"}
          </span>
          <button
            type="button"
            onClick={() => void loadSystemDiagnostics()}
            disabled={loadingSys || runningQueue}
            className="btn-mono-secondary flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer disabled:opacity-40"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingSys ? "animate-spin" : ""}`} />
            Rever PC
          </button>
        </div>
      </div>

      {/* Interactive 7-Step Progress Bar */}
      <div className="space-y-3">
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2">
          {STEPS.map((s, idx) => {
            const Icon = s.icon;
            const active = idx === stepIdx;
            const count = countByStep[s.id];
            const done = completedSteps.has(s.id);
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => setStepIdx(idx)}
                aria-current={active ? "step" : undefined}
                className={`text-left rounded-xl px-3 py-2.5 border transition-all cursor-pointer focus-visible:outline-2 focus-visible:outline-white/75 focus-visible:outline-offset-2 ${
                  active
                    ? "bg-white/[0.1] border-white/45 shadow-[0_0_20px_rgba(255,255,255,0.06)]"
                    : done
                      ? "bg-emerald-500/[0.06] border-emerald-400/25 hover:border-emerald-400/45"
                      : "bg-[#09090b] border-white/[0.08] hover:border-white/22"
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[10px] font-mono-code text-zinc-500">{s.num}</span>
                  {done ? (
                    <CircleCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  ) : count > 0 ? (
                    <span className="px-1.5 py-0.5 rounded bg-white text-black text-[9.5px] font-mono-code font-bold leading-none tabular-nums">
                      {count}
                    </span>
                  ) : (
                    <Icon className={`w-3.5 h-3.5 ${active ? "text-white" : "text-zinc-600"}`} />
                  )}
                </div>
                <div
                  className={`text-[12px] font-medium mt-1 truncate ${
                    active ? "text-white" : "text-zinc-300"
                  }`}
                >
                  {s.short}
                </div>
              </button>
            );
          })}
        </div>

        <progress
          className="forge-progress"
          value={stepIdx + 1}
          max={STEPS.length}
          aria-label={`Etapa ${stepIdx + 1} de ${STEPS.length}: ${currentStep.title}`}
        />
      </div>

      {/* LIVE EXECUTION RUNNER PANEL (when executing or right after finishing a batch) */}
      {(runningQueue || runItems.length > 0) && (
        <SpotlightCard active className="rounded-xl p-5 space-y-4 animate-view-enter">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0 flex-1">
              {runningQueue ? (
                <RefreshCw className="w-4 h-4 text-white animate-spin shrink-0" />
              ) : (
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              )}
              <div className="min-w-0">
                <h2 className="text-sm font-semibold text-white truncate">{runTitle}</h2>
                <p className="text-[11px] font-mono-code text-zinc-400 tabular-nums">
                  {doneCount} / {runItems.length} tarefas processadas (
                  {runItems.length > 0 ? Math.round((doneCount / runItems.length) * 100) : 0}%)
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              {runningQueue ? (
                <button
                  type="button"
                  onClick={() => {
                    cancelRef.current = true;
                    onNotify("info", "Cancelamento solicitado — parando após a tarefa atual...");
                  }}
                  className="btn-mono-secondary flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs cursor-pointer"
                >
                  <Square className="w-3 h-3" />
                  Parar restante
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setRunItems([]);
                    setRunFinishedSummary(null);
                  }}
                  className="p-1.5 rounded-lg text-zinc-500 hover:text-white hover:bg-white/[0.08] cursor-pointer"
                  aria-label="Fechar relatório de execução"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>

          <progress
            className="forge-progress"
            value={doneCount}
            max={Math.max(1, runItems.length)}
            aria-label="Progresso das ações em execução"
          />

          {runFinishedSummary && (
            <div
              role="status"
              aria-live="polite"
              className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-[#060608] border border-white/[0.1] px-3.5 py-2.5 text-xs"
            >
              <div className="flex flex-wrap items-center gap-3 font-mono-code tabular-nums">
                <span className="text-emerald-300 font-semibold">{runFinishedSummary.ok} ok</span>
                <span className="text-zinc-400">{runFinishedSummary.skip} pulado(s)</span>
                {runFinishedSummary.warn > 0 && (
                  <span className="text-amber-300">{runFinishedSummary.warn} aviso(s)</span>
                )}
                {runFinishedSummary.error > 0 && (
                  <span className="text-rose-300">{runFinishedSummary.error} erro(s)</span>
                )}
              </div>
              {runFinishedSummary.needsReboot && (
                <span className="inline-flex items-center gap-1.5 text-[11px] text-amber-300 font-medium">
                  <TriangleAlert className="w-3.5 h-3.5" />
                  Alguns ajustes exigem reiniciar o PC (ou Explorer) para fazer efeito completo.
                </span>
              )}
            </div>
          )}

          <ul className="max-h-60 overflow-y-auto space-y-1.5 pr-1">
            {runItems.map((item) => (
              <li
                key={item.id}
                className="flex items-start gap-2.5 rounded-lg bg-[#060608] border border-white/[0.06] px-3 py-2 text-xs"
              >
                {item.status === "running" ? (
                  <RefreshCw className="w-3.5 h-3.5 text-white animate-spin shrink-0 mt-0.5" />
                ) : item.status === "ok" ? (
                  <CircleCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                ) : item.status === "skip" ? (
                  <CircleDashed className="w-3.5 h-3.5 text-zinc-500 shrink-0 mt-0.5" />
                ) : item.status === "warn" ? (
                  <TriangleAlert className="w-3.5 h-3.5 text-amber-300 shrink-0 mt-0.5" />
                ) : item.status === "error" ? (
                  <CircleAlert className="w-3.5 h-3.5 text-rose-400 shrink-0 mt-0.5" />
                ) : (
                  <span className="w-3.5 h-3.5 rounded-full border border-white/20 shrink-0 mt-0.5" />
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-zinc-100 truncate">{item.label}</span>
                    <span className="text-[10px] font-mono-code text-zinc-500 shrink-0">
                      {item.group}
                    </span>
                  </div>
                  <div className="text-[11px] text-zinc-400 truncate" title={item.detail}>
                    {item.detail}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </SpotlightCard>
      )}

      {/* CURRENT STEP CONTENT CARD */}
      <SpotlightCard className="rounded-xl p-5 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-white/[0.07] pb-4">
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-xl bg-white/[0.08] border border-white/[0.12] flex items-center justify-center shrink-0">
              <StepIcon className="w-4 h-4 text-white" />
            </div>
            <div>
              <div className="text-[10px] font-mono-code uppercase tracking-[0.16em] text-zinc-500">
                Passo {currentStep.num} de 0{STEPS.length}
              </div>
              <h2 className="text-[16px] font-semibold tracking-[-0.02em] text-white">
                {currentStep.title}
              </h2>
              <p className="text-xs text-zinc-400 mt-0.5">{currentStep.subtitle}</p>
            </div>
          </div>

          {currentStepActions.length > 0 && currentStep.id !== "personal" && (
            <button
              type="button"
              disabled={runningQueue || isBusy}
              onClick={() =>
                requestConfirmation(
                  `Aplicar Passo ${currentStep.num} · ${currentStep.short}`,
                  `Revise e confirme as ${currentStepActions.length} ação(ões) selecionadas nesta etapa.`,
                  currentStepActions,
                  currentStep.id
                )
              }
              className="btn-mono-secondary flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer disabled:opacity-40 shrink-0"
            >
              <Play className="w-3 h-3" />
              Aplicar só este passo ({currentStepActions.length})
            </button>
          )}
        </div>

        {/* ───────────── STEP 01: DIAGNÓSTICO & SEGURANÇA ───────────── */}
        {currentStep.id === "start" && (
          <div className="space-y-5">
            {!isAdmin && (
              <div className="rounded-xl bg-[#0D0D0F] border border-amber-400/25 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 text-xs text-zinc-200">
                  <ShieldAlert className="w-4 h-4 text-amber-300 shrink-0" />
                  <span>
                    Você está sem privilégios de <strong>Administrador</strong>. Ajustes visuais e apps funcionam normalmente, mas Ponto de Restauração, DNS e tweaks <span className="font-mono-code">ADMIN</span> precisam elevar.
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => void relaunchAsAdmin()}
                  className="btn-mono-primary px-3 py-1.5 rounded-lg text-xs cursor-pointer"
                >
                  Reiniciar como Admin
                </button>
              </div>
            )}

            {/* PC Readiness Score Card */}
            <div className="rounded-xl bg-[#060608] border border-white/[0.08] p-4 space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="text-[10.5px] font-mono-code uppercase tracking-[0.14em] text-zinc-500">
                    Checklist automático do estado atual do PC
                  </div>
                  <div className="text-sm font-semibold text-white mt-0.5">
                    Prontidão Pós-Formatação:{" "}
                    <span className="font-mono-code tabular-nums">
                      {loadingSys ? "..." : `${readinessScore}%`}
                    </span>
                  </div>
                </div>
                <span className="text-[11px] font-mono-code text-zinc-400 tabular-nums">
                  {readinessChecks.filter((c) => c.ok).length}/{readinessChecks.length} itens ok
                </span>
              </div>

              <progress
                className="forge-progress"
                value={readinessScore}
                max={100}
                aria-label="Pontuação de prontidão pós-formatação"
              />

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
                {readinessChecks.map((chk) => (
                  <button
                    key={chk.label}
                    type="button"
                    onClick={() => setStepIdx(chk.step)}
                    className={`text-left rounded-lg px-2.5 py-2 border text-[11px] flex items-center gap-2 transition-colors cursor-pointer ${
                      chk.ok
                        ? "bg-emerald-500/[0.06] border-emerald-400/20 text-emerald-200"
                        : "bg-white/[0.02] border-white/[0.08] text-zinc-300 hover:border-white/25"
                    }`}
                  >
                    {chk.ok ? (
                      <CircleCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    ) : (
                      <CircleAlert className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                    )}
                    <span className="truncate">{chk.label}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* Quick Starting Recipes (only pre-selects; user confirms everything!) */}
            <div className="space-y-2.5">
              <div className="text-[10.5px] font-mono-code uppercase tracking-[0.14em] text-zinc-500">
                Ponto de partida rápido (só pré-marca as opções — você revisa e escolhe tudo nos próximos passos)
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-2.5">
                {[
                  {
                    id: "recommended" as const,
                    title: "Recomendado Completo",
                    desc: "Modo escuro, Win 11 limpo, Hz máx, tweaks seguros, runtimes e apps essenciais.",
                    icon: Sparkles,
                  },
                  {
                    id: "gamer" as const,
                    title: "Setup Gamer",
                    desc: "Foco FPS/latência, Hz máx, Kit Jogos, Medal.tv, FiveM e VALORANT.",
                    icon: Gamepad2,
                  },
                  {
                    id: "devgamer" as const,
                    title: "Setup Dev + Gamer",
                    desc: "Tudo do Gamer + VS Code, Git, Node, bancos, Dotfiles e Skills de IA.",
                    icon: Zap,
                  },
                  {
                    id: "clear" as const,
                    title: "Escolher do zero",
                    desc: "Desmarca tudo para você selecionar manualmente só o que quiser.",
                    icon: RotateCcw,
                  },
                ].map((preset) => {
                  const PIcon = preset.icon;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => applyPresetSelection(preset.id)}
                      className="text-left rounded-xl bg-[#08080a] border border-white/[0.09] hover:border-white/30 hover:bg-white/[0.04] p-3.5 space-y-1.5 transition-all cursor-pointer"
                    >
                      <div className="flex items-center justify-between">
                        <PIcon className="w-4 h-4 text-white" />
                        <span className="text-[10px] font-mono-code text-zinc-500">pré-marcar</span>
                      </div>
                      <div className="text-[13px] font-semibold text-white">{preset.title}</div>
                      <p className="text-[11.5px] text-zinc-400 leading-snug">{preset.desc}</p>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Restore Point toggle */}
            <button
              type="button"
              onClick={() => setWantRestorePoint((v) => !v)}
              aria-pressed={wantRestorePoint}
              className={`w-full text-left rounded-xl p-4 border transition-all cursor-pointer flex items-start gap-3 ${
                wantRestorePoint
                  ? "bg-white/[0.07] border-white/40"
                  : "bg-[#08080a] border-white/[0.08] hover:border-white/22"
              }`}
            >
              <span
                aria-hidden="true"
                className={`mt-0.5 w-4 h-4 rounded flex items-center justify-center shrink-0 border ${
                  wantRestorePoint
                    ? "bg-white border-white text-black"
                    : "bg-white/[0.03] border-white/25 text-transparent"
                }`}
              >
                <Check className="w-3 h-3 stroke-[3]" />
              </span>
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <Shield className="w-4 h-4 text-white" />
                  <span className="text-[13px] font-semibold text-white">
                    Criar Ponto de Restauração do Windows antes de aplicar
                  </span>
                  <span className="px-1.5 py-0.5 rounded bg-white/[0.06] border border-white/[0.12] text-[9.5px] font-mono-code text-zinc-400">
                    ADMIN
                  </span>
                </div>
                <p className="text-xs text-zinc-400">
                  Recomendado antes de alterar ajustes do sistema — permite voltar o Windows ao estado exato de agora se precisar.
                </p>
              </div>
            </button>
          </div>
        )}

        {/* ───────────── STEP 02: VISUAL & WINDOWS ───────────── */}
        {currentStep.id === "visual" && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs text-zinc-400">
                Personalizações diretas no tema, barra de tarefas, Explorador e atalhos úteis do Windows 10/11.
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => selectGroupTweaks(VISUAL_TWEAK_IDS, "recommended")}
                  className="btn-mono-secondary px-2.5 py-1 rounded-lg text-[11px] cursor-pointer"
                >
                  Recomendados
                </button>
                <button
                  type="button"
                  onClick={() => selectGroupTweaks(VISUAL_TWEAK_IDS, "pending")}
                  className="btn-mono-secondary px-2.5 py-1 rounded-lg text-[11px] cursor-pointer"
                >
                  Marcar pendentes
                </button>
                <button
                  type="button"
                  onClick={() => selectGroupTweaks(VISUAL_TWEAK_IDS, "clear")}
                  className="btn-mono-secondary px-2.5 py-1 rounded-lg text-[11px] cursor-pointer"
                >
                  Limpar
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              {VISUAL_TWEAK_IDS.map((id) => {
                const t = tweaksById.get(id);
                if (!t) return null;
                return (
                  <SelectableTweakRow
                    key={id}
                    tweak={t}
                    selected={selectedTweaks.has(id)}
                    alreadyActive={!!sysState[id]}
                    isAdmin={isAdmin}
                    onToggle={() => toggleSet(setSelectedTweaks, id)}
                  />
                );
              })}
            </div>
          </div>
        )}

        {/* ───────────── STEP 03: TELA (HZ), ÁUDIO & PERIFÉRICOS ───────────── */}
        {currentStep.id === "display" && (
          <div className="space-y-5">
            {/* Monitor Refresh Rates Card */}
            <div className="rounded-xl bg-[#060608] border border-white/[0.08] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Monitor className="w-4 h-4 text-white" />
                  <span className="text-[13px] font-semibold text-white">
                    Taxa de Atualização dos Monitores (Hz)
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => void loadSystemDiagnostics()}
                  disabled={loadingMonitors}
                  className="btn-mono-secondary flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] cursor-pointer"
                >
                  <RefreshCw className={`w-3 h-3 ${loadingMonitors ? "animate-spin" : ""}`} />
                  Reescanear telas
                </button>
              </div>

              {monitors.length > 0 ? (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  {monitors.map((m) => (
                    <div
                      key={m.deviceName}
                      className="rounded-lg bg-white/[0.03] border border-white/[0.08] p-3 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-white truncate">
                          {m.friendlyName}
                        </div>
                        <div className="text-[11px] font-mono-code text-zinc-400 mt-0.5 tabular-nums">
                          {m.width}×{m.height} · atual{" "}
                          <strong className={m.needsBoost ? "text-amber-300" : "text-white"}>
                            {m.currentHz} Hz
                          </strong>{" "}
                          (máx {m.maxHz} Hz)
                        </div>
                      </div>
                      {m.needsBoost ? (
                        <span className="shrink-0 px-2 py-0.5 rounded bg-amber-500/15 border border-amber-400/30 text-[10px] font-mono-code text-amber-300">
                          Abaixo do máx
                        </span>
                      ) : (
                        <span className="shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-500/12 border border-emerald-400/25 text-[10px] font-mono-code text-emerald-300">
                          <Check className="w-2.5 h-2.5" />
                          No máximo
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              ) : (
                <div className="text-xs text-zinc-500">Nenhum monitor ativo encontrado.</div>
              )}

              <button
                type="button"
                onClick={() => setWantMaxHz((v) => !v)}
                aria-pressed={wantMaxHz}
                className={`w-full text-left rounded-xl p-3 border transition-all cursor-pointer flex items-center gap-3 ${
                  wantMaxHz
                    ? "bg-white/[0.08] border-white/40"
                    : "bg-white/[0.02] border-white/[0.08] hover:border-white/22"
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`w-4 h-4 rounded flex items-center justify-center shrink-0 border ${
                    wantMaxHz
                      ? "bg-white border-white text-black"
                      : "bg-white/[0.03] border-white/25 text-transparent"
                  }`}
                >
                  <Check className="w-3 h-3 stroke-[3]" />
                </span>
                <div className="text-xs">
                  <span className="font-semibold text-white">
                    Aplicar taxa de atualização máxima (Hz) em todos os monitores
                  </span>
                  <span className="block text-zinc-400 mt-0.5">
                    O Windows sempre volta monitores 144Hz/180Hz/240Hz para 60Hz após formatar. Isso mantém sua resolução e aplica o maior Hz oficial do monitor.
                  </span>
                </div>
              </button>
            </div>

            {/* Audio, Mouse & Peripherals Tweaks */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-mono-code uppercase tracking-[0.14em] text-zinc-500">
                  Mouse, Teclado, USB & Áudio
                </span>
                <button
                  type="button"
                  onClick={() => selectGroupTweaks(PERIPHERAL_TWEAK_IDS, "recommended")}
                  className="btn-mono-secondary px-2.5 py-1 rounded-lg text-[11px] cursor-pointer"
                >
                  Marcar todos
                </button>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                {PERIPHERAL_TWEAK_IDS.map((id) => {
                  const t = tweaksById.get(id);
                  if (!t) return null;
                  return (
                    <SelectableTweakRow
                      key={id}
                      tweak={t}
                      selected={selectedTweaks.has(id)}
                      alreadyActive={!!sysState[id]}
                      isAdmin={isAdmin}
                      onToggle={() => toggleSet(setSelectedTweaks, id)}
                    />
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {/* ───────────── STEP 04: DESEMPENHO, REDE & PRIVACIDADE ───────────── */}
        {currentStep.id === "perf" && (
          <div className="space-y-5">
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-mono-code uppercase tracking-[0.14em] text-zinc-500">
                  Desempenho & Jogos
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => selectGroupTweaks(PERF_GAME_TWEAK_IDS, "recommended")}
                    className="btn-mono-secondary px-2.5 py-1 rounded-lg text-[11px] cursor-pointer"
                  >
                    Recomendados
                  </button>
                  <button
                    type="button"
                    onClick={() => selectGroupTweaks(PERF_GAME_TWEAK_IDS, "clear")}
                    className="btn-mono-secondary px-2.5 py-1 rounded-lg text-[11px] cursor-pointer"
                  >
                    Limpar
                  </button>
                </div>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                {PERF_GAME_TWEAK_IDS.map((id) => {
                  const t = tweaksById.get(id);
                  if (!t) return null;
                  return (
                    <SelectableTweakRow
                      key={id}
                      tweak={t}
                      selected={selectedTweaks.has(id)}
                      alreadyActive={!!sysState[id]}
                      isAdmin={isAdmin}
                      onToggle={() => toggleSet(setSelectedTweaks, id)}
                    />
                  );
                })}
              </div>
            </div>

            <div className="space-y-2.5 pt-2 border-t border-white/[0.06]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-mono-code uppercase tracking-[0.14em] text-zinc-500">
                  Rede, DNS, Privacidade & Limpeza
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => selectGroupTweaks(NET_PRIVACY_TWEAK_IDS, "recommended")}
                    className="btn-mono-secondary px-2.5 py-1 rounded-lg text-[11px] cursor-pointer"
                  >
                    Recomendados
                  </button>
                  <button
                    type="button"
                    onClick={() => selectGroupTweaks(NET_PRIVACY_TWEAK_IDS, "clear")}
                    className="btn-mono-secondary px-2.5 py-1 rounded-lg text-[11px] cursor-pointer"
                  >
                    Limpar
                  </button>
                </div>
              </div>

              {/* Automatic fastest DNS benchmark + apply */}
              <button
                type="button"
                onClick={() => setWantAutoFastDns((v) => !v)}
                aria-pressed={wantAutoFastDns}
                className={`w-full text-left rounded-xl p-3.5 border transition-all cursor-pointer flex items-start gap-3 ${
                  wantAutoFastDns
                    ? "bg-white/[0.075] border-white/40"
                    : "bg-[#08080a] border-white/[0.08] hover:border-white/22"
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`mt-0.5 w-4 h-4 rounded flex items-center justify-center shrink-0 border ${
                    wantAutoFastDns
                      ? "bg-white border-white text-black"
                      : "bg-white/[0.03] border-white/25 text-transparent"
                  }`}
                >
                  <Check className="w-3 h-3 stroke-[3]" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Globe className="w-3.5 h-3.5 text-white" />
                    <span className="text-[13px] font-semibold text-white">
                      Testar e aplicar automaticamente o DNS mais rápido
                    </span>
                    <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-white/[0.05] border border-white/[0.12] text-[9.5px] font-mono-code text-zinc-400">
                      <Lock className="w-2.5 h-2.5" />
                      ADMIN
                    </span>
                  </div>
                  <p className="text-[11.5px] text-zinc-400 mt-1">
                    Mede latência real de Cloudflare, Google, Quad9, OpenDNS e AdGuard na sua rede e configura o mais rápido.
                  </p>
                </div>
              </button>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                {NET_PRIVACY_TWEAK_IDS.map((id) => {
                  const t = tweaksById.get(id);
                  if (!t) return null;
                  return (
                    <SelectableTweakRow
                      key={id}
                      tweak={t}
                      selected={selectedTweaks.has(id)}
                      alreadyActive={!!sysState[id]}
                      isAdmin={isAdmin}
                      onToggle={() => toggleSet(setSelectedTweaks, id)}
                    />
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {/* ───────────── STEP 05: DRIVERS & RUNTIMES ───────────── */}
        {currentStep.id === "drivers" && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs text-zinc-400">
                Detectados automaticamente para{" "}
                <strong className="text-zinc-200">{hardware?.cpuName ?? "este PC"}</strong> e{" "}
                <strong className="text-zinc-200">{hardware?.gpus?.[0]?.name ?? "GPU local"}</strong>.
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    const next = new Set<string>();
                    (hardware?.recommendations ?? []).forEach((r) => {
                      if (r.sourceType !== "url_page" && !isRecInstalled(r)) next.add(r.id);
                    });
                    setSelectedRecIds(next);
                  }}
                  className="btn-mono-secondary px-2.5 py-1 rounded-lg text-[11px] cursor-pointer"
                >
                  Marcar automáticos faltantes
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedRecIds(new Set())}
                  className="btn-mono-secondary px-2.5 py-1 rounded-lg text-[11px] cursor-pointer"
                >
                  Limpar
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              {(hardware?.recommendations ?? []).map((rec) => {
                const selected = selectedRecIds.has(rec.id);
                const installed = isRecInstalled(rec);
                const isUrl = rec.sourceType === "url_page";
                return (
                  <button
                    key={rec.id}
                    type="button"
                    onClick={() => toggleSet(setSelectedRecIds, rec.id)}
                    aria-pressed={selected}
                    className={`text-left rounded-xl p-3.5 border transition-all cursor-pointer flex items-start gap-3 ${
                      selected
                        ? "bg-white/[0.075] border-white/40"
                        : "bg-[#08080a] border-white/[0.08] hover:border-white/22"
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className={`mt-0.5 w-4 h-4 rounded flex items-center justify-center shrink-0 border ${
                        selected
                          ? "bg-white border-white text-black"
                          : "bg-white/[0.03] border-white/25 text-transparent"
                      }`}
                    >
                      <Check className="w-3 h-3 stroke-[3]" />
                    </span>
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[13px] font-semibold text-white">{rec.name}</span>
                        <span className="px-1.5 py-0.5 rounded bg-white/[0.05] text-[9.5px] font-mono-code text-zinc-400">
                          {rec.category}
                        </span>
                        {installed && (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-500/12 border border-emerald-400/25 text-[9.5px] font-mono-code text-emerald-300">
                            <Check className="w-2.5 h-2.5" />
                            Instalado
                          </span>
                        )}
                        {isUrl && (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-white/[0.05] text-[9.5px] font-mono-code text-zinc-400">
                            <ExternalLink className="w-2.5 h-2.5" />
                            abre site
                          </span>
                        )}
                      </div>
                      <p className="text-[11.5px] text-zinc-400 leading-snug">{rec.reason}</p>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* ───────────── STEP 06: APLICATIVOS & DOWNLOADS ───────────── */}
        {currentStep.id === "apps" && (
          <div className="space-y-4">
            {wingetStatus && !wingetStatus.available && (
              <div className="rounded-xl bg-[#0D0D0F] border border-amber-400/30 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 text-xs text-zinc-200">
                  <TriangleAlert className="w-4 h-4 text-amber-300 shrink-0" />
                  <span>
                    <strong>winget indisponível</strong> ({wingetStatus.message}). Sem ele os apps marcados como winget não instalam.
                    Comum logo depois de formatar: rode o Windows Update ou repare abaixo.
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => void handleRepairWinget()}
                  disabled={repairingWinget}
                  className="btn-mono-primary px-3 py-1.5 rounded-lg text-xs cursor-pointer disabled:opacity-40"
                >
                  {repairingWinget ? "Reparando..." : "Reparar winget"}
                </button>
              </div>
            )}
            {/* Quick packs + Install folder */}
            <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl bg-[#060608] border border-white/[0.08] p-3">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => addAppGroup(PRESET_APP_IDS.essential)}
                  className="btn-mono-secondary px-2.5 py-1.5 rounded-lg text-[11px] font-medium cursor-pointer"
                >
                  + Essenciais
                </button>
                <button
                  type="button"
                  onClick={() => addAppGroup(PRESET_APP_IDS.gamer)}
                  className="btn-mono-secondary px-2.5 py-1.5 rounded-lg text-[11px] font-medium cursor-pointer"
                >
                  + Kit Jogos
                </button>
                <button
                  type="button"
                  onClick={() => addAppGroup(PRESET_APP_IDS.dev)}
                  className="btn-mono-secondary px-2.5 py-1.5 rounded-lg text-[11px] font-medium cursor-pointer"
                >
                  + Kit Dev
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedAppIds(new Set())}
                  className="btn-mono-secondary px-2.5 py-1.5 rounded-lg text-[11px] cursor-pointer"
                >
                  Limpar ({selectedAppIds.size})
                </button>
              </div>

              <div className="flex items-center gap-2 text-[11px]">
                <span className="font-mono-code text-zinc-500 truncate max-w-[200px]" title={customInstallDir ?? "Pasta padrão do Windows"}>
                  Destino: {customInstallDir ?? "Padrão Windows"}
                </span>
                <button
                  type="button"
                  onClick={async () => {
                    const picked = await pickFolder(customInstallDir ?? undefined);
                    if (picked) onChangeInstallDir(picked);
                  }}
                  className="btn-mono-secondary flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] cursor-pointer"
                >
                  <FolderOpen className="w-3 h-3" />
                  Pasta
                </button>
                {customInstallDir && (
                  <button
                    type="button"
                    onClick={() => onChangeInstallDir(null)}
                    className="text-zinc-500 hover:text-white cursor-pointer"
                    aria-label="Restaurar pasta padrão"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            {/* Search & Category Pills */}
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={appSearch}
                  onChange={(e) => setAppSearch(e.target.value)}
                  placeholder="Filtrar aplicativos (Steam, Discord, VS Code, Node...)"
                  className="w-full pl-9 pr-3 py-2 rounded-lg bg-[#060608] border border-white/[0.1] text-xs text-white placeholder:text-zinc-600 focus:outline-none focus:border-white/35"
                />
              </div>
              <div className="flex flex-wrap items-center gap-1">
                {APP_CATEGORIES.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setAppCategory(c)}
                    className={`px-2.5 py-1.5 rounded-lg text-[11px] border transition-colors cursor-pointer ${
                      appCategory === c
                        ? "bg-white text-black border-white font-semibold"
                        : "bg-white/[0.03] text-zinc-400 border-white/[0.08] hover:text-white"
                    }`}
                  >
                    {c}
                  </button>
                ))}
              </div>
            </div>

            {/* Apps Checkboxes Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 max-h-[380px] overflow-y-auto pr-1">
              {filteredApps.map((app) => {
                const selected = selectedAppIds.has(app.id);
                const installed = isAppInstalled(app);
                return (
                  <button
                    key={app.id}
                    type="button"
                    onClick={() => toggleSet(setSelectedAppIds, app.id)}
                    aria-pressed={selected}
                    className={`text-left rounded-xl p-3 border transition-all cursor-pointer flex items-start gap-2.5 ${
                      selected
                        ? "bg-white/[0.08] border-white/40"
                        : "bg-[#08080a] border-white/[0.08] hover:border-white/22"
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className={`mt-0.5 w-4 h-4 rounded flex items-center justify-center shrink-0 border ${
                        selected
                          ? "bg-white border-white text-black"
                          : "bg-white/[0.03] border-white/25 text-transparent"
                      }`}
                    >
                      <Check className="w-3 h-3 stroke-[3]" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="text-[12.5px] font-semibold text-white truncate">
                          {app.name}
                        </span>
                        {installed && (
                          <span className="shrink-0 px-1.5 py-0.5 rounded bg-emerald-500/12 border border-emerald-400/25 text-[9px] font-mono-code text-emerald-300">
                            Instalado
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-zinc-400 line-clamp-2 mt-0.5 leading-snug">
                        {app.description}
                      </p>
                      <div className="text-[9.5px] font-mono-code text-zinc-600 mt-1 truncate">
                        {app.wingetId ?? (app.sourceType === "url_page" ? "abre site oficial" : app.category)}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* ───────────── STEP 07: JOGOS, CONFIGS PESSOAIS & REVISÃO FINAL ───────────── */}
        {currentStep.id === "personal" && (
          <div className="space-y-6">
            {/* Personal Restores Grid */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
              {/* Dotfiles & Vencord */}
              <div className="rounded-xl bg-[#060608] border border-white/[0.08] p-4 space-y-3">
                <div className="text-[11px] font-mono-code uppercase tracking-[0.14em] text-zinc-400 flex items-center gap-1.5">
                  <Wrench className="w-3.5 h-3.5" />
                  Addons & Dotfiles
                </div>
                <div className="space-y-2">
                  {customFiles.map((file) => {
                    const selected = selectedFileIds.has(file.id);
                    return (
                      <div key={file.id} className="space-y-2">
                        <button
                          type="button"
                          onClick={() => toggleSet(setSelectedFileIds, file.id)}
                          aria-pressed={selected}
                          className={`w-full text-left rounded-lg p-3 border transition-all cursor-pointer flex items-start gap-2.5 ${
                            selected
                              ? "bg-white/[0.08] border-white/40"
                              : "bg-white/[0.02] border-white/[0.07] hover:border-white/20"
                          }`}
                        >
                          <span
                            aria-hidden="true"
                            className={`mt-0.5 w-4 h-4 rounded flex items-center justify-center shrink-0 border ${
                              selected
                                ? "bg-white border-white text-black"
                                : "bg-white/[0.03] border-white/25 text-transparent"
                            }`}
                          >
                            <Check className="w-3 h-3 stroke-[3]" />
                          </span>
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-white">{file.name}</div>
                            <div className="text-[11px] text-zinc-400 mt-0.5">{file.description}</div>
                          </div>
                        </button>

                        {file.id === "file-gitconfig" && selected && (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pl-6">
                            <input
                              type="text"
                              value={gitUserName}
                              onChange={(e) => setGitUserName(e.target.value)}
                              placeholder="git user.name (opcional)"
                              aria-label="Nome de usuário do Git"
                              className="px-2.5 py-1.5 rounded-lg bg-[#0B0B0D] border border-white/[0.12] text-xs text-white placeholder:text-zinc-600 focus:outline-none focus:border-white/35"
                            />
                            <input
                              type="email"
                              value={gitUserEmail}
                              onChange={(e) => setGitUserEmail(e.target.value)}
                              placeholder="git user.email (opcional)"
                              aria-label="Email do Git"
                              className="px-2.5 py-1.5 rounded-lg bg-[#0B0B0D] border border-white/[0.12] text-xs text-white placeholder:text-zinc-600 focus:outline-none focus:border-white/35"
                            />
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Games & Medal & Startup */}
              <div className="rounded-xl bg-[#060608] border border-white/[0.08] p-4 space-y-2.5">
                <div className="text-[11px] font-mono-code uppercase tracking-[0.14em] text-zinc-400 flex items-center gap-1.5">
                  <Clapperboard className="w-3.5 h-3.5" />
                  Jogos, Medal.tv & Inicialização
                </div>

                {/* Medal */}
                <button
                  type="button"
                  onClick={() => setWantMedalPreset((v) => !v)}
                  aria-pressed={wantMedalPreset}
                  className={`w-full text-left rounded-lg p-3 border transition-all cursor-pointer flex items-start gap-2.5 ${
                    wantMedalPreset
                      ? "bg-white/[0.08] border-white/40"
                      : "bg-white/[0.02] border-white/[0.07] hover:border-white/20"
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className={`mt-0.5 w-4 h-4 rounded flex items-center justify-center shrink-0 border ${
                      wantMedalPreset ? "bg-white border-white text-black" : "bg-white/[0.03] border-white/25 text-transparent"
                    }`}
                  >
                    <Check className="w-3 h-3 stroke-[3]" />
                  </span>
                  <div>
                    <div className="text-xs font-semibold text-white">Medal.tv — Restaurar meu preset</div>
                    <div className="text-[11px] text-zinc-400">
                      Tecla de clipe ({(medalPreset ?? MEDAL_DEFAULT_PRESET).clipKey || "END"}), faixas separadas e qualidade.
                    </div>
                  </div>
                </button>

                {/* FiveM Graphics */}
                <div className="rounded-lg p-3 border bg-white/[0.02] border-white/[0.07] flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-semibold text-white">FiveM — Preset Gráfico</div>
                    <div className="text-[11px] text-zinc-400">Grava gta5_settings.xml com sua GPU.</div>
                  </div>
                  <div className="inline-flex rounded-lg bg-[#050506] border border-white/[0.1] p-0.5 text-[11px] font-mono-code">
                    {[
                      { id: "none" as const, label: "Não mexer" },
                      { id: "ultra" as const, label: "2K Ultra" },
                      { id: "low" as const, label: "FHD Low" },
                    ].map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setWantFivemGraphics(opt.id)}
                        className={`px-2 py-1 rounded-md cursor-pointer transition-colors ${
                          wantFivemGraphics === opt.id
                            ? "bg-white text-black font-semibold"
                            : "text-zinc-400 hover:text-white"
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* FiveM Keybinds */}
                <button
                  type="button"
                  onClick={() => setWantFivemKeybinds((v) => !v)}
                  aria-pressed={wantFivemKeybinds}
                  className={`w-full text-left rounded-lg p-3 border transition-all cursor-pointer flex items-start gap-2.5 ${
                    wantFivemKeybinds
                      ? "bg-white/[0.08] border-white/40"
                      : "bg-white/[0.02] border-white/[0.07] hover:border-white/20"
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className={`mt-0.5 w-4 h-4 rounded flex items-center justify-center shrink-0 border ${
                      wantFivemKeybinds ? "bg-white border-white text-black" : "bg-white/[0.03] border-white/25 text-transparent"
                    }`}
                  >
                    <Check className="w-3 h-3 stroke-[3]" />
                  </span>
                  <div>
                    <div className="text-xs font-semibold text-white">FiveM — Restaurar Keybinds salvos</div>
                    <div className="text-[11px] text-zinc-400">Atalhos de voz e pilotagem em user.xml e fivem.cfg.</div>
                  </div>
                </button>

                {/* VALORANT */}
                <button
                  type="button"
                  onClick={() => setWantValorantDisplay((v) => !v)}
                  aria-pressed={wantValorantDisplay}
                  className={`w-full text-left rounded-lg p-3 border transition-all cursor-pointer flex items-start gap-2.5 ${
                    wantValorantDisplay
                      ? "bg-white/[0.08] border-white/40"
                      : "bg-white/[0.02] border-white/[0.07] hover:border-white/20"
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className={`mt-0.5 w-4 h-4 rounded flex items-center justify-center shrink-0 border ${
                      wantValorantDisplay ? "bg-white border-white text-black" : "bg-white/[0.03] border-white/25 text-transparent"
                    }`}
                  >
                    <Check className="w-3 h-3 stroke-[3]" />
                  </span>
                  <div>
                    <div className="text-xs font-semibold text-white flex items-center gap-1.5">
                      VALORANT — Resolução 1568×1080 + Tela Inteira
                      <span className="px-1 py-0.5 rounded bg-white/[0.06] text-[9px] font-mono-code text-zinc-400">
                        ADMIN
                      </span>
                    </div>
                    <div className="text-[11px] text-zinc-400">Cria a resolução esticada no driver NVIDIA.</div>
                  </div>
                </button>

                {/* Startup cleanup */}
                <button
                  type="button"
                  onClick={() => setWantCleanStartup((v) => !v)}
                  aria-pressed={wantCleanStartup}
                  className={`w-full text-left rounded-lg p-3 border transition-all cursor-pointer flex items-start gap-2.5 ${
                    wantCleanStartup
                      ? "bg-white/[0.08] border-white/40"
                      : "bg-white/[0.02] border-white/[0.07] hover:border-white/20"
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className={`mt-0.5 w-4 h-4 rounded flex items-center justify-center shrink-0 border ${
                      wantCleanStartup ? "bg-white border-white text-black" : "bg-white/[0.03] border-white/25 text-transparent"
                    }`}
                  >
                    <Check className="w-3 h-3 stroke-[3]" />
                  </span>
                  <div>
                    <div className="text-xs font-semibold text-white flex items-center gap-1.5">
                      <Power className="w-3 h-3" />
                      Limpar inicialização de launchers pesados
                    </div>
                    <div className="text-[11px] text-zinc-400">
                      Desativa abertura automática de Steam, Epic, Spotify, Discord, Overwolf e afins no boot.
                    </div>
                  </div>
                </button>
              </div>
            </div>

            {/* AI Skills */}
            <div className="rounded-xl bg-[#060608] border border-white/[0.08] p-4 space-y-2.5">
              <div className="text-[11px] font-mono-code uppercase tracking-[0.14em] text-zinc-400 flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5" />
                Skills de IA (Antigravity / Claude / Codex / Cursor)
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                {AI_SKILLS_CATALOG.map((sk) => {
                  const selected = selectedSkillIds.has(sk.id);
                  const installed = sk.folderHints.some((h) => installedSkills.has(h.toLowerCase()));
                  return (
                    <button
                      key={sk.id}
                      type="button"
                      onClick={() => toggleSet(setSelectedSkillIds, sk.id)}
                      aria-pressed={selected}
                      className={`text-left rounded-lg p-2.5 border transition-all cursor-pointer flex items-center gap-2.5 ${
                        selected
                          ? "bg-white/[0.08] border-white/40"
                          : "bg-white/[0.02] border-white/[0.07] hover:border-white/20"
                      }`}
                    >
                      <span
                        aria-hidden="true"
                        className={`w-4 h-4 rounded flex items-center justify-center shrink-0 border ${
                          selected ? "bg-white border-white text-black" : "bg-white/[0.03] border-white/25 text-transparent"
                        }`}
                      >
                        <Check className="w-3 h-3 stroke-[3]" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-xs font-medium text-white truncate">{sk.name}</span>
                          {installed && (
                            <span className="text-[9px] font-mono-code text-emerald-300 shrink-0">OK</span>
                          )}
                        </div>
                        <div className="text-[10px] font-mono-code text-zinc-500 truncate">{sk.repo}</div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Final Plan Summary & Confirm Launcher */}
            <div className="rounded-xl bg-white/[0.04] border border-white/20 p-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-white">
                    Resumo do seu Plano Pós-Formatação ({allPlannedActions.length}{" "}
                    {allPlannedActions.length === 1 ? "ação" : "ações"})
                  </h3>
                  <p className="text-xs text-zinc-400">
                    Revise abaixo o que você marcou nos 7 passos e clique em confirmar para executar tudo automaticamente em sequência.
                  </p>
                </div>

                <label className="inline-flex items-center gap-2 text-xs text-zinc-300 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={skipAlreadyDone}
                    onChange={(e) => setSkipAlreadyDone(e.target.checked)}
                    className="accent-white w-3.5 h-3.5 cursor-pointer"
                  />
                  Pular itens já ativos / instalados
                </label>
              </div>

              {groupedSummary.length === 0 ? (
                <div className="rounded-lg bg-[#060608] border border-white/[0.07] px-4 py-5 text-center text-xs text-zinc-400">
                  Você ainda não marcou nenhuma ação. Volte pelos passos acima (ou escolha um ponto de partida no Passo 01) para montar sua fila.
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                  {groupedSummary.map(([group, items]) => (
                    <div
                      key={group}
                      className="rounded-lg bg-[#060608] border border-white/[0.08] p-3 space-y-1.5"
                    >
                      <div className="flex items-center justify-between text-[11px] font-mono-code">
                        <span className="text-zinc-400 uppercase">{group}</span>
                        <span className="text-white font-semibold tabular-nums">{items.length}</span>
                      </div>
                      <ul className="space-y-0.5 text-[11.5px] text-zinc-300">
                        {items.slice(0, 5).map((it) => (
                          <li key={it.id} className="truncate flex items-center gap-1.5">
                            <ChevronRight className="w-3 h-3 text-zinc-600 shrink-0" />
                            <span className="truncate">{it.label}</span>
                          </li>
                        ))}
                        {items.length > 5 && (
                          <li className="text-[10.5px] font-mono-code text-zinc-500 pl-4">
                            +{items.length - 5} mais...
                          </li>
                        )}
                      </ul>
                    </div>
                  ))}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2 border-t border-white/[0.08]">
                <button
                  type="button"
                  disabled={allPlannedActions.length === 0 || runningQueue || isBusy}
                  onClick={() =>
                    requestConfirmation(
                      "Confirmar Setup Pós-Formatação Completo",
                      `O ForgePC vai executar ${allPlannedActions.length} ação(ões) na sequência abaixo.`,
                      allPlannedActions
                    )
                  }
                  className="btn-mono-primary flex items-center gap-2 px-5 py-2.5 rounded-xl text-[13px] cursor-pointer disabled:opacity-40"
                >
                  <Rocket className="w-4 h-4" />
                  Confirmar e Iniciar Setup ({allPlannedActions.length} ações)
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Step Navigation Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-white/[0.07]">
          <button
            type="button"
            disabled={stepIdx === 0}
            onClick={() => setStepIdx((i) => Math.max(0, i - 1))}
            className="btn-mono-secondary flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium cursor-pointer disabled:opacity-35"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Anterior
          </button>

          <div className="flex flex-wrap items-center gap-2">
            {currentStep.id === "apps" && selectedAppIds.size > 0 && (
              <button
                type="button"
                disabled={runningQueue || isBusy}
                onClick={() =>
                  requestConfirmation(
                    `Baixar e instalar ${currentStepActions.length} aplicativo(s) agora`,
                    "Confirme os aplicativos abaixo para iniciar os downloads imediatamente.",
                    currentStepActions,
                    "apps"
                  )
                }
                className="btn-mono-secondary flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium cursor-pointer disabled:opacity-40"
              >
                <Download className="w-3.5 h-3.5" />
                Confirmar & baixar agora ({currentStepActions.length})
              </button>
            )}

            {stepIdx < STEPS.length - 1 ? (
              <button
                type="button"
                onClick={() => setStepIdx((i) => Math.min(STEPS.length - 1, i + 1))}
                className="btn-mono-primary flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs cursor-pointer"
              >
                Próximo: {STEPS[stepIdx + 1].short}
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            ) : (
              <button
                type="button"
                disabled={allPlannedActions.length === 0 || runningQueue || isBusy}
                onClick={() =>
                  requestConfirmation(
                    "Confirmar Setup Pós-Formatação Completo",
                    `O ForgePC vai executar ${allPlannedActions.length} ação(ões) na sequência abaixo.`,
                    allPlannedActions
                  )
                }
                className="btn-mono-primary flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs cursor-pointer disabled:opacity-40"
              >
                <Rocket className="w-3.5 h-3.5" />
                Confirmar e Executar ({allPlannedActions.length})
              </button>
            )}
          </div>
        </div>
      </SpotlightCard>

      {/* Native Accessible Confirmation <dialog> */}
      <dialog
        ref={confirmDialogRef}
        aria-labelledby="postformat-confirm-title"
        onCancel={(e) => {
          e.preventDefault();
          setPendingConfirm(null);
        }}
        className="forge-dialog"
      >
        {pendingConfirm && (
          <div className="rounded-2xl bg-[#0e0e11] border border-white/20 shadow-[0_24px_80px_rgba(0,0,0,0.9)] p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 id="postformat-confirm-title" className="text-base font-semibold text-white">
                  {pendingConfirm.title}
                </h2>
                <p className="text-xs text-zinc-400 mt-1">{pendingConfirm.subtitle}</p>
              </div>
              <button
                type="button"
                onClick={() => setPendingConfirm(null)}
                aria-label="Cancelar confirmação"
                className="p-1.5 rounded-lg text-zinc-500 hover:text-white hover:bg-white/[0.08] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {pendingConfirmAdminBlocked > 0 && (
              <div className="rounded-lg bg-amber-500/10 border border-amber-400/30 px-3 py-2 text-xs text-amber-200 flex items-center gap-2">
                <TriangleAlert className="w-4 h-4 text-amber-300 shrink-0" />
                <span>
                  {pendingConfirmAdminBlocked} item(ns) marcado(s) exigem Administrador e podem falhar sem elevação.
                </span>
              </div>
            )}

            <ul className="max-h-64 overflow-y-auto space-y-1.5 pr-1">
              {pendingConfirm.actions.map((a) => (
                <li
                  key={a.id}
                  className="rounded-lg bg-[#060608] border border-white/[0.07] px-3 py-2 flex items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="text-zinc-100 font-medium truncate">{a.label}</div>
                    <div className="text-[10.5px] text-zinc-500 truncate">{a.group}</div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {skipAlreadyDone && a.alreadyDone && (
                      <span className="px-1.5 py-0.5 rounded bg-white/[0.06] text-[9.5px] font-mono-code text-zinc-400">
                        será pulado
                      </span>
                    )}
                    {a.needsAdmin && (
                      <span className="px-1.5 py-0.5 rounded bg-white/[0.06] text-[9.5px] font-mono-code text-zinc-400">
                        ADMIN
                      </span>
                    )}
                  </div>
                </li>
              ))}
            </ul>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-white/[0.08]">
              <button
                type="button"
                onClick={() => setPendingConfirm(null)}
                className="btn-mono-secondary px-4 py-2 rounded-lg text-xs font-medium cursor-pointer"
              >
                Voltar e ajustar
              </button>
              <button
                type="button"
                onClick={() => void executeConfirmedPlan()}
                className="btn-mono-primary flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs cursor-pointer"
              >
                <Play className="w-3.5 h-3.5" />
                Confirmar e executar agora
              </button>
            </div>
          </div>
        )}
      </dialog>
    </div>
  );
}
