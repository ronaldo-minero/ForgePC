import {
  BookOpen,
  Box,
  Check,
  CheckSquare,
  ClipboardCopy,
  Crosshair,
  Download,
  ExternalLink,
  FileText,
  Flame,
  FolderOpen,
  FolderSearch,
  Clapperboard,
  Gamepad2,
  Gauge,
  Github,
  Globe,
  Layers,
  Monitor,
  Play,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Square,
  Terminal,
  Trash2,
  Volume2,
  Wand2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import {
  applyFivemGraphicsPreset,
  checkPathExists,
  getFivemCitizensStatus,
  getFivemGraphicsStatus,
  getKsGraphicStatus,
  getValorantDisplayStatus,
  installKsIksi,
  installKsIksm,
  installSoundMod,
  openExternalUrl,
  openFolder,
  openNvidiaControlPanel,
  pickFolder,
  removeKsIksi,
  removeKsIksm,
  restoreOriginalSound,
  setupNvidia1568AndFullscreen,
  setupNvidiaCustomResolution,
  subscribeFivemCitizenProgress,
  switchPrimaryResolution,
} from "../lib/tauriBridge";
import {
  LOW_CITIZEN_CHOICES,
  ULTRA_CITIZEN_CHOICES,
  findPackInfo,
  formatCitizenStageText,
  formatInstalledCitizenLabel,
  getApplyPresetButtonLabel,
} from "../lib/fivemCitizens";
import type {
  FivemCitizenOption,
  FivemCitizenPackId,
  FivemCitizenProgress,
  FivemCitizensStatus,
  FivemGraphicsStatus,
  GameGuide,
  GameModAction,
  KsGraphicStatus,
  MedalConfig,
  ValorantDisplayStatus,
} from "../types";
import { FivemKeybindsPanel } from "./FivemKeybindsPanel";
import { MedalConfigPanel } from "./MedalConfigPanel";
import { ReShadePanel } from "./ReShadePanel";
import { SpotlightCard } from "./SpotlightCard";
import { TabEyebrow } from "./TabEyebrow";

interface GamesTabProps {
  games: GameGuide[];
  detectedGpu?: string | null;
  isBusy: boolean;
  onUpdateGames: (next: GameGuide[]) => void;
  onRunGameAction: (game: GameGuide, action: GameModAction) => void;
  onOpenSettings?: () => void;
  onNotify?: (kind: "success" | "error" | "info", text: string) => void;
  medalPreset?: MedalConfig | null;
  onSaveMedalPreset?: (config: MedalConfig) => void;
}

/** Sub-aba fixa do configurador do Medal.tv (não é um jogo do perfil). */
export const MEDAL_TAB_ID = "__medal";
/** Evento global para abrir a sub-aba do Medal (usado pela paleta de comandos). */
export const OPEN_MEDAL_EVENT = "forgepc:open-medal";

function GameIcon({ gameId, className = "w-3.5 h-3.5" }: { gameId: string; className?: string }) {
  const id = gameId.toLowerCase();
  if (id.includes("cs")) return <Crosshair className={className} />;
  if (id.includes("cyber")) return <Terminal className={className} />;
  if (id.includes("mine")) return <Box className={className} />;
  if (id.includes("val")) return <Flame className={className} />;
  return <Gamepad2 className={className} />;
}

type FivemSection = "graphics" | "mods" | "reshade" | "keys";
const FIVEM_SECTION_KEY = "forgepc.fivemSection";
const FIVEM_SECTIONS: { id: FivemSection; label: string; hint: string }[] = [
  { id: "graphics", label: "Gráficos & Resolução", hint: "Preset bonito/batata e resolução esticada NVIDIA" },
  { id: "mods", label: "Mods (Ks Graphic)", hint: "Ks Graphic V3, mods .rpf e mod de som" },
  { id: "reshade", label: "ReShade & Cache", hint: "Instalador do ReShade, presets e limpeza de cache" },
  { id: "keys", label: "Teclas (Voz & Aeronaves)", hint: "Keybinds de voz, rádio e aeronaves" },
];

export function GamesTab({
  games,
  detectedGpu,
  isBusy,
  onUpdateGames,
  onRunGameAction,
  onOpenSettings,
  onNotify,
  medalPreset,
  onSaveMedalPreset,
}: GamesTabProps) {
  const [activeGameId, setActiveGameId] = useState<string>(() => {
    if (typeof sessionStorage !== "undefined" && sessionStorage.getItem(OPEN_MEDAL_EVENT)) {
      sessionStorage.removeItem(OPEN_MEDAL_EVENT);
      return MEDAL_TAB_ID;
    }
    return games[0]?.id ?? "";
  });
  const medalActive = activeGameId === MEDAL_TAB_ID;

  useEffect(() => {
    const open = () => {
      if (typeof sessionStorage !== "undefined") sessionStorage.removeItem(OPEN_MEDAL_EVENT);
      setActiveGameId(MEDAL_TAB_ID);
    };
    window.addEventListener(OPEN_MEDAL_EVENT, open);
    return () => window.removeEventListener(OPEN_MEDAL_EVENT, open);
  }, []);
  const [folderExists, setFolderExists] = useState<boolean | null>(null);
  const [fivemSection, setFivemSection] = useState<FivemSection>(() => {
    const saved =
      typeof sessionStorage !== "undefined" ? sessionStorage.getItem(FIVEM_SECTION_KEY) : null;
    return FIVEM_SECTIONS.some((s) => s.id === saved) ? (saved as FivemSection) : "graphics";
  });
  const selectFivemSection = (s: FivemSection) => {
    setFivemSection(s);
    if (typeof sessionStorage !== "undefined") sessionStorage.setItem(FIVEM_SECTION_KEY, s);
  };
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [fivemStatus, setFivemStatus] = useState<FivemGraphicsStatus | null>(null);
  const [citizensStatus, setCitizensStatus] = useState<FivemCitizensStatus | null>(null);
  const [ultraCitizenOption, setUltraCitizenOption] = useState<"ks_v3" | "keep">("ks_v3");
  const [lowCitizenOption, setLowCitizenOption] = useState<"priv_psiu" | "massinha_catatau" | "keep">("priv_psiu");
  const [citizenProgress, setCitizenProgress] = useState<FivemCitizenProgress | null>(null);
  const [applyingPreset, setApplyingPreset] = useState<"ultra" | "low" | null>(null);
  const [ksStatus, setKsStatus] = useState<KsGraphicStatus | null>(null);
  const [gtaOverride, setGtaOverride] = useState<string | null>(null);
  const [fivemOverride, setFivemOverride] = useState<string | null>(null);
  const [busyKs, setBusyKs] = useState<
    "iksi_in" | "iksi_rm" | "iksm_in" | "iksm_rm" | "sound_in" | "sound_rm" | null
  >(null);
  const [valDisplay, setValDisplay] = useState<ValorantDisplayStatus | null>(null);
  const [applyingValDisplay, setApplyingValDisplay] = useState(false);

  const [newStepText, setNewStepText] = useState("");
  const [showNewGameModal, setShowNewGameModal] = useState(false);
  const [showNewActionModal, setShowNewActionModal] = useState(false);
  const [showNewSnippetModal, setShowNewSnippetModal] = useState(false);
  const [showNewLinkModal, setShowNewLinkModal] = useState(false);

  const [gName, setGName] = useState("");
  const [gMode, setGMode] = useState<"hybrid" | "auto" | "manual">("hybrid");
  const [gFolder, setGFolder] = useState("C:\\Program Files (x86)\\Steam\\steamapps\\common\\");
  const [gSummary, setGSummary] = useState("");

  const [aName, setAName] = useState("");
  const [aDesc, setADesc] = useState("");
  const [aType, setAType] = useState<GameModAction["actionType"]>("github_zip");
  const [aRepo, setARepo] = useState("");
  const [aPattern, setAPattern] = useState(".zip");
  const [aUrl, setAUrl] = useState("");
  const [aRelPath, setARelPath] = useState(".");
  const [aFileName, setAFileName] = useState("config.cfg");
  const [aContent, setAContent] = useState("");

  const [sLabel, setSLabel] = useState("");
  const [sCode, setSCode] = useState("");
  const [sHint, setSHint] = useState("");

  const [lLabel, setLLabel] = useState("");
  const [lUrl, setLUrl] = useState("");

  const activeGame = games.find((g) => g.id === activeGameId) ?? games[0] ?? null;
  const isFivemTab = Boolean(
    activeGame &&
      (activeGame.id.toLowerCase().includes("fivem") ||
        activeGame.name.toLowerCase().includes("fivem"))
  );
  const isValorantTab = Boolean(
    activeGame &&
      (activeGame.id.toLowerCase().includes("valorant") ||
        activeGame.name.toLowerCase().includes("valorant"))
  );

  const refreshFivemStatus = useCallback(async () => {
    try {
      const [status, ks, citizens] = await Promise.all([
        getFivemGraphicsStatus(),
        getKsGraphicStatus(gtaOverride, fivemOverride),
        getFivemCitizensStatus(fivemOverride),
      ]);
      setFivemStatus(status);
      setKsStatus(ks);
      setCitizensStatus(citizens);
    } catch {
      setFivemStatus(null);
    }
  }, [gtaOverride, fivemOverride]);

  const handleKsAction = async (
    kind: "iksi_in" | "iksi_rm" | "iksm_in" | "iksm_rm" | "sound_in" | "sound_rm"
  ) => {
    setBusyKs(kind);
    try {
      let effectiveGta = gtaOverride;
      let effectiveFivem = fivemOverride;

      const needsFivem = kind === "iksi_in" || kind === "iksm_in";
      if (needsFivem && ksStatus && !ksStatus.fivemFound) {
        onNotify?.(
          "info",
          "Pasta FiveM.app não encontrada automaticamente. Selecione a pasta onde o FiveM está instalado!"
        );
        const picked = await pickFolder();
        if (!picked) {
          onNotify?.("error", "Seleção cancelada. Selecione a pasta FiveM.app para continuar.");
          return;
        }
        effectiveFivem = picked;
        setFivemOverride(picked);
      }

      const needsGta = kind === "sound_in" || kind === "sound_rm" || kind === "iksi_in";
      if (
        needsGta &&
        ksStatus &&
        (!ksStatus.gtaFound || (kind.startsWith("sound") && !ksStatus.gtaAudioSfxFound))
      ) {
        onNotify?.(
          "info",
          kind.startsWith("sound")
            ? "Pasta x64\\audio\\sfx do GTA V não encontrada automaticamente. Selecione a pasta raiz do GTA V (Steam/Epic/Rockstar) ou x64\\audio\\sfx."
            : "Pasta nativa do GTA V não encontrada automaticamente. Selecione a pasta onde está o GTA5.exe."
        );
        const picked = await pickFolder(ksStatus.gtaDir);
        if (picked) {
          effectiveGta = picked;
          setGtaOverride(picked);
        } else {
          onNotify?.(
            "error",
            "Seleção cancelada. Selecione a pasta do GTA V (Steam, Epic ou Rockstar) para aplicar."
          );
          return;
        }
      }

      const runOnce = async (gta: string | null, fivem: string | null) =>
        kind === "iksi_in"
          ? installKsIksi(gta, fivem)
          : kind === "iksi_rm"
            ? removeKsIksi(gta, fivem)
            : kind === "iksm_in"
              ? installKsIksm(fivem)
              : kind === "iksm_rm"
                ? removeKsIksm(fivem)
                : kind === "sound_in"
                  ? installSoundMod(gta, fivem)
                  : restoreOriginalSound(gta, fivem);

      let res = await runOnce(effectiveGta, effectiveFivem);

      if (!res.ok && res.detail === "NEED_FIVEM_FOLDER") {
        onNotify?.(
          "info",
          "Pasta FiveM.app não encontrada. Selecione a pasta onde o FiveM está instalado!"
        );
        const picked = await pickFolder();
        if (picked) {
          effectiveFivem = picked;
          setFivemOverride(picked);
          res = await runOnce(effectiveGta, effectiveFivem);
        }
      }

      if (!res.ok && res.detail === "NEED_GTA_FOLDER") {
        onNotify?.(
          "info",
          "Pasta do GTA V (ou x64\\audio\\sfx) não encontrada nesse caminho. Selecione a pasta correta do GTA V!"
        );
        const picked = await pickFolder();
        if (picked) {
          effectiveGta = picked;
          setGtaOverride(picked);
          res = await runOnce(effectiveGta, effectiveFivem);
        }
      }

      onNotify?.(res.ok ? "success" : "error", res.message);
      const updated = await getKsGraphicStatus(effectiveGta, effectiveFivem);
      setKsStatus(updated);
    } finally {
      setBusyKs(null);
    }
  };

  const handlePickGtaForKs = async () => {
    const picked = await pickFolder(ksStatus?.gtaDir);
    if (picked) {
      setGtaOverride(picked);
      const ks = await getKsGraphicStatus(picked, fivemOverride);
      setKsStatus(ks);
    }
  };

  const handlePickFivemDir = async () => {
    const picked = await pickFolder();
    if (picked) {
      setFivemOverride(picked);
      const [ks, citizens] = await Promise.all([
        getKsGraphicStatus(gtaOverride, picked),
        getFivemCitizensStatus(picked),
      ]);
      setKsStatus(ks);
      setCitizensStatus(citizens);
    }
  };

  const refreshValorantDisplay = useCallback(async () => {
    try {
      const st = await getValorantDisplayStatus();
      setValDisplay(st);
    } catch {
      setValDisplay(null);
    }
  }, []);

  useEffect(() => {
    if (!isFivemTab) return;
    refreshFivemStatus();
    refreshValorantDisplay();
    let unlisten: (() => void) | undefined;
    subscribeFivemCitizenProgress((ev) => setCitizenProgress(ev)).then((fn) => {
      unlisten = fn;
    });
    return () => {
      if (unlisten) unlisten();
    };
  }, [isFivemTab, refreshFivemStatus, refreshValorantDisplay]);

  useEffect(() => {
    if (isValorantTab) refreshValorantDisplay();
  }, [isValorantTab, refreshValorantDisplay]);

  const handleSwitchFivemPreset = async (preset: "ultra" | "low") => {
    const chosenCitizen: FivemCitizenOption =
      preset === "ultra" ? ultraCitizenOption : lowCitizenOption;
    setApplyingPreset(preset);
    setCitizenProgress(null);
    try {
      let effectiveFivem = fivemOverride;

      if (chosenCitizen !== "keep" && citizensStatus && !citizensStatus.fivemFound) {
        onNotify?.(
          "info",
          "Pasta FiveM.app não encontrada automaticamente. Selecione a pasta onde o FiveM está instalado!"
        );
        const picked = await pickFolder();
        if (!picked) {
          onNotify?.("error", "Seleção cancelada. Selecione a pasta FiveM.app para trocar a Citizen.");
          return;
        }
        effectiveFivem = picked;
        setFivemOverride(picked);
      }

      let res = await applyFivemGraphicsPreset(
        preset,
        detectedGpu ?? null,
        chosenCitizen,
        effectiveFivem
      );

      if (!res.ok && res.detail === "NEED_FIVEM_FOLDER") {
        onNotify?.(
          "info",
          "Pasta FiveM.app não encontrada. Selecione a pasta onde o FiveM está instalado!"
        );
        const picked = await pickFolder();
        if (picked) {
          effectiveFivem = picked;
          setFivemOverride(picked);
          res = await applyFivemGraphicsPreset(
            preset,
            detectedGpu ?? null,
            chosenCitizen,
            effectiveFivem
          );
        }
      }

      onNotify?.(res.ok ? "success" : "error", res.message);
      await refreshFivemStatus();
    } finally {
      setApplyingPreset(null);
      setCitizenProgress(null);
    }
  };

  const handleSetupValorantNvidia = async () => {
    setApplyingValDisplay(true);
    try {
      const res = await setupNvidia1568AndFullscreen();
      onNotify?.(res.ok ? "success" : "error", res.message);
      await refreshValorantDisplay();
    } finally {
      setApplyingValDisplay(false);
    }
  };

  const handleSetupCustomNvidia = async (width: number, height: number, label: string) => {
    setApplyingValDisplay(true);
    try {
      const res = await setupNvidiaCustomResolution(width, height, label);
      onNotify?.(res.ok ? "success" : "error", res.message);
      await refreshValorantDisplay();
    } finally {
      setApplyingValDisplay(false);
    }
  };

  const handleSwitchResolution = async (w: number, h: number, preferredHz?: number) => {
    setApplyingValDisplay(true);
    try {
      const targetHz = preferredHz ?? valDisplay?.currentHz ?? 180;
      const res = await switchPrimaryResolution(w, h, targetHz);
      onNotify?.(res.ok ? "success" : "error", res.message);
      await refreshValorantDisplay();
    } finally {
      setApplyingValDisplay(false);
    }
  };

  useEffect(() => {
    if (!activeGame && games.length > 0) setActiveGameId(games[0].id);
  }, [games, activeGame]);

  useEffect(() => {
    let cancelled = false;
    if (!activeGame?.gameFolder) {
      setFolderExists(null);
      return;
    }
    checkPathExists(activeGame.gameFolder).then((exists) => {
      if (!cancelled) setFolderExists(exists);
    });
    return () => {
      cancelled = true;
    };
  }, [activeGame?.id, activeGame?.gameFolder]);

  const mutateActiveGame = (updater: (g: GameGuide) => GameGuide) => {
    if (!activeGame) return;
    onUpdateGames(games.map((g) => (g.id === activeGame.id ? updater(g) : g)));
  };

  const handleCopySnippet = async (id: string, code: string) => {
    await navigator.clipboard.writeText(code);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1600);
  };

  const handleBrowseGameFolder = async () => {
    if (!activeGame) return;
    const picked = await pickFolder(activeGame.gameFolder);
    if (picked) mutateActiveGame((g) => ({ ...g, gameFolder: picked }));
  };

  const handleToggleChecklist = (stepId: string) => {
    mutateActiveGame((g) => ({
      ...g,
      checklist: g.checklist.map((s) => (s.id === stepId ? { ...s, done: !s.done } : s)),
    }));
  };

  const handleAddChecklistStep = () => {
    if (!newStepText.trim()) return;
    mutateActiveGame((g) => ({
      ...g,
      checklist: [
        ...g.checklist,
        { id: `step-${Date.now()}`, text: newStepText.trim(), done: false },
      ],
    }));
    setNewStepText("");
  };

  const handleResetChecklist = () => {
    mutateActiveGame((g) => ({
      ...g,
      checklist: g.checklist.map((s) => ({ ...s, done: false })),
    }));
  };

  const handleCreateGame = () => {
    if (!gName.trim()) return;
    const newGame: GameGuide = {
      id: `game-${Date.now()}`,
      name: gName.trim(),
      iconEmoji: "",
      accent: "sky",
      mode: gMode,
      gameFolder: gFolder.trim(),
      configFolder: null,
      summary:
        gSummary.trim() ||
        "Automações de mods e colinha rápida para configurar após formatar.",
      autoActions: [],
      snippets: [],
      checklist: [],
      links: [],
    };
    onUpdateGames([...games, newGame]);
    setActiveGameId(newGame.id);
    setGName("");
    setGSummary("");
    setShowNewGameModal(false);
  };

  const handleDeleteActiveGame = () => {
    if (!activeGame) return;
    const next = games.filter((g) => g.id !== activeGame.id);
    onUpdateGames(next);
    setActiveGameId(next[0]?.id ?? "");
  };

  const handleCreateAction = () => {
    if (!aName.trim()) return;
    const action: GameModAction = {
      id: `act-${Date.now()}`,
      name: aName.trim(),
      description: aDesc.trim() || "Ação automática personalizada.",
      actionType: aType,
      githubRepo: aType.startsWith("github") ? aRepo.trim() : null,
      assetPattern: aType.startsWith("github") ? aPattern.trim() : null,
      url: aType.startsWith("direct") ? aUrl.trim() : null,
      relativeTargetPath: aRelPath.trim() || ".",
      fileName: aType === "write_file" || aType.endsWith("_file") ? aFileName.trim() : null,
      fileContent: aType === "write_file" ? aContent : null,
    };
    mutateActiveGame((g) => ({
      ...g,
      mode: g.mode === "manual" ? "hybrid" : g.mode,
      autoActions: [...g.autoActions, action],
    }));
    setAName("");
    setADesc("");
    setARepo("");
    setAUrl("");
    setAContent("");
    setShowNewActionModal(false);
  };

  const handleCreateSnippet = () => {
    if (!sLabel.trim() || !sCode.trim()) return;
    mutateActiveGame((g) => ({
      ...g,
      snippets: [
        ...g.snippets,
        {
          id: `snip-${Date.now()}`,
          label: sLabel.trim(),
          code: sCode.trim(),
          hint: sHint.trim() || null,
        },
      ],
    }));
    setSLabel("");
    setSCode("");
    setSHint("");
    setShowNewSnippetModal(false);
  };

  const handleCreateLink = () => {
    if (!lLabel.trim() || !lUrl.trim()) return;
    mutateActiveGame((g) => ({
      ...g,
      links: [...g.links, { id: `lnk-${Date.now()}`, label: lLabel.trim(), url: lUrl.trim() }],
    }));
    setLLabel("");
    setLUrl("");
    setShowNewLinkModal(false);
  };

  const doneCount = activeGame?.checklist.filter((c) => c.done).length ?? 0;
  const totalChecks = activeGame?.checklist.length ?? 0;

  return (
    <div className="space-y-6 pb-10 animate-view-enter">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-white/[0.07] pb-5">
        <div className="space-y-1">
          <TabEyebrow tab="games" />
          <h1 className="text-2xl font-semibold tracking-[-0.03em] text-white">
            Jogos & Mods
          </h1>
          <p className="text-[13px] text-zinc-400">
            Configurações nativas prontas para FiveM, VALORANT e Medal.tv em um clique.
          </p>
        </div>
      </div>

      {/* Multi-Tab Strip */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
        {games.map((g) => {
          const active = !medalActive && activeGame?.id === g.id;
          return (
            <button
              key={g.id}
              onClick={() => setActiveGameId(g.id)}
              className={`shrink-0 flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-medium transition-all cursor-pointer border ${
                active
                  ? "bg-white text-black border-white font-semibold shadow-sm"
                  : "bg-[#0C0C0E] border-white/[0.08] text-zinc-400 hover:text-white hover:border-white/[0.2]"
              }`}
            >
              <GameIcon
                gameId={g.id}
                className={`w-3.5 h-3.5 ${active ? "text-black" : "text-zinc-500"}`}
              />
              <span>{g.name}</span>
              <span
                className={`text-[9.5px] font-mono-code uppercase px-1.5 py-0.5 rounded ${
                  active
                    ? "bg-black/10 text-black/80"
                    : "bg-white/[0.05] text-zinc-500"
                }`}
              >
                {g.id.includes("fivem") || g.id.includes("valorant") || g.autoActions.length > 0
                  ? "AUTO"
                  : "GUIA"}
              </span>
            </button>
          );
        })}
        <span className="mx-1 h-5 w-px shrink-0 bg-white/[0.1]" aria-hidden="true" />
        <button
          onClick={() => setActiveGameId(MEDAL_TAB_ID)}
          aria-pressed={medalActive}
          className={`shrink-0 flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-medium transition-all cursor-pointer border ${
            medalActive
              ? "bg-white text-black border-white font-semibold shadow-sm"
              : "bg-[#0C0C0E] border-white/[0.08] text-zinc-400 hover:text-white hover:border-white/[0.2]"
          }`}
        >
          <Clapperboard className={`w-3.5 h-3.5 ${medalActive ? "text-black" : "text-zinc-500"}`} />
          <span>Medal.tv</span>
          <span
            className={`text-[9.5px] font-mono-code uppercase px-1.5 py-0.5 rounded ${
              medalActive ? "bg-black/10 text-black/80" : "bg-white/[0.05] text-zinc-500"
            }`}
          >
            CLIPES
          </span>
        </button>
      </div>

      {/* Active Game Content */}
      {medalActive ? (
        <div className="animate-view-enter">
          <MedalConfigPanel preset={medalPreset} onSavePreset={onSaveMedalPreset} onNotify={onNotify} />
        </div>
      ) : activeGame ? (
        <div key={activeGame.id} className="space-y-4 animate-view-enter">
          {/* Folder & Identity Header — shown only for non-native custom game tabs */}
          {!isFivemTab && !isValorantTab && (
          <SpotlightCard className="rounded-xl p-4 space-y-3.5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1">
                <div className="flex items-center gap-2.5 flex-wrap">
                  <div className="w-7 h-7 rounded-lg bg-white/[0.07] border border-white/[0.1] flex items-center justify-center">
                    <GameIcon gameId={activeGame.id} className="w-4 h-4 text-white" />
                  </div>
                  <h2 className="text-base font-semibold tracking-[-0.02em] text-white">
                    {activeGame.name}
                  </h2>
                  <span className="px-2 py-0.5 rounded text-[10px] font-mono-code uppercase bg-white/[0.06] text-zinc-300 border border-white/[0.09]">
                    {activeGame.autoActions.length > 0 ? "Auto + Colinha" : "Colinha Manual"}
                  </span>
                </div>
                <p className="text-xs text-zinc-400">{activeGame.summary}</p>
              </div>

              <button
                onClick={handleDeleteActiveGame}
                title="Remover esta aba"
                className="p-1.5 rounded-lg text-zinc-600 hover:text-white hover:bg-white/[0.08] transition-colors cursor-pointer"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-white/[0.06]">
              <div className="flex-1 min-w-[260px] flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#050505] border border-white/[0.09]">
                <FolderSearch className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                <input
                  value={activeGame.gameFolder}
                  onChange={(e) =>
                    mutateActiveGame((g) => ({ ...g, gameFolder: e.target.value }))
                  }
                  className="w-full bg-transparent text-xs font-mono-code text-zinc-200 focus:outline-none"
                  placeholder="Caminho da pasta do jogo..."
                />
                {folderExists !== null && (
                  <span
                    className={`shrink-0 text-[10px] font-mono-code px-1.5 py-0.5 rounded ${
                      folderExists
                        ? "bg-white text-black font-semibold"
                        : "bg-white/[0.05] text-zinc-500"
                    }`}
                  >
                    {folderExists ? "OK" : "AUSENTE"}
                  </span>
                )}
              </div>

              <button
                onClick={handleBrowseGameFolder}
                className="btn-mono-secondary px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer"
              >
                Escolher Pasta
              </button>
              <button
                onClick={() => openFolder(activeGame.gameFolder, false)}
                className="btn-mono-secondary flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer"
              >
                <FolderOpen className="w-3.5 h-3.5 text-zinc-400" />
                Abrir Pasta
              </button>
              {activeGame.configFolder && (
                <button
                  onClick={() => openFolder(activeGame.configFolder!, true)}
                  className="btn-mono-secondary flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer"
                >
                  <FolderOpen className="w-3.5 h-3.5 text-zinc-400" />
                  Configs
                </button>
              )}
            </div>
          </SpotlightCard>
          )}

          {/* FiveM is split into sections so the page isn't one endless scroll */}
          {isFivemTab && (
            <div
              role="tablist"
              aria-label="Seções do FiveM"
              className="flex flex-wrap items-center gap-1 p-1 rounded-xl bg-[#0B0B0D] border border-white/[0.09] w-fit"
            >
              {FIVEM_SECTIONS.map((s) => {
                const active = fivemSection === s.id;
                return (
                  <button
                    key={s.id}
                    role="tab"
                    aria-selected={active}
                    onClick={() => selectFivemSection(s.id)}
                    title={s.hint}
                    className={`px-3.5 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                      active ? "bg-white text-black font-semibold" : "text-zinc-400 hover:text-white"
                    }`}
                  >
                    {s.label}
                  </button>
                );
              })}
            </div>
          )}

          {/* Native FiveM Graphics Switcher (2K ULTRA vs FULL HD LOW + Citizen Selector + Auto GPU Inject) */}
          {isFivemTab && fivemSection === "graphics" && (
            <SpotlightCard className="rounded-xl p-4 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-white/[0.06] pb-3.5">
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <SlidersHorizontal className="w-4 h-4 text-white shrink-0" />
                    <h3 className="text-[14px] font-semibold tracking-[-0.015em] text-white">
                      Troca Rápida de Gráfico & Citizen - FiveM
                    </h3>
                    {fivemStatus && (
                      <span className="px-2 py-0.5 rounded text-[10px] font-mono-code uppercase bg-white/[0.07] text-zinc-200 border border-white/[0.12]">
                        {fivemStatus.exists ? "gta5_settings.xml ok" : "criará xml"}
                      </span>
                    )}
                    {citizensStatus && (
                      <span className="px-2 py-0.5 rounded text-[10px] font-mono-code bg-white/[0.07] text-zinc-200 border border-white/[0.12]">
                        Citizen atual: {formatInstalledCitizenLabel(citizensStatus.installedCitizen)}
                      </span>
                    )}
                  </div>
                  <p className="text-[11.5px] text-zinc-400">
                    Substitui <span className="font-mono-code text-zinc-300">CitizenFX\gta5_settings.xml</span> (injetando{" "}
                    <span className="font-mono-code text-zinc-200">
                      {detectedGpu || fivemStatus?.currentXmlGpu || "GPU do PC"}
                    </span>
                    ) e, se selecionado, apaga a pasta <span className="font-mono-code text-zinc-300">FiveM.app\citizen</span> antiga e instala a nova automaticamente via GitHub.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  {fivemStatus && (
                    <button
                      onClick={() => openFolder(fivemStatus.citizenfxDir, true)}
                      className="btn-mono-secondary flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-medium cursor-pointer"
                    >
                      <FolderOpen className="w-3 h-3 text-zinc-400" />
                      CitizenFX
                    </button>
                  )}
                  {citizensStatus && (
                    <button
                      onClick={() => openFolder(citizensStatus.citizenDir, false)}
                      className="btn-mono-secondary flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-medium cursor-pointer"
                    >
                      <FolderOpen className="w-3 h-3 text-zinc-400" />
                      Abrir citizen
                    </button>
                  )}
                  <button
                    onClick={handlePickFivemDir}
                    title="Alterar pasta FiveM.app se instalado em outro local"
                    className="btn-mono-secondary flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-medium cursor-pointer"
                  >
                    <FolderSearch className="w-3 h-3 text-zinc-400" />
                    Pasta FiveM
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                {/* 2K ULTRA — MODO BONITO */}
                <div
                  className={`rounded-xl p-4 border transition-all flex flex-col justify-between gap-4 ${
                    fivemStatus?.activePreset === "ultra"
                      ? "bg-white/[0.06] border-white/45 shadow-[0_0_24px_rgba(255,255,255,0.05)]"
                      : "bg-[#070708] border-white/[0.09]"
                  }`}
                >
                  <div className="space-y-3">
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-[10px] font-mono-code uppercase tracking-[0.14em] text-zinc-400">
                          <Monitor className="w-3.5 h-3.5 text-white" />
                          MODO BONITO
                        </span>
                        {fivemStatus?.activePreset === "ultra" && (
                          <span className="px-2 py-0.5 rounded bg-white text-black text-[10px] font-mono-code font-bold inline-flex items-center gap-1">
                            <Check className="w-3 h-3 stroke-[3]" />
                            XML ATIVO
                          </span>
                        )}
                      </div>
                      <div className="text-base font-semibold tracking-[-0.02em] text-white">
                        2K ULTRA
                      </div>
                      <p className="text-xs text-zinc-400 leading-relaxed">
                        SamplingMode 5 (escala 2K), sombras/reflexos Ultra, PostFX 3, Anisotropic 16x e 180Hz.
                      </p>
                    </div>

                    {/* Seletor de Citizen para Modo Bonito */}
                    <div className="space-y-1.5 pt-2 border-t border-white/[0.06]">
                      <div className="text-[10px] font-mono-code uppercase tracking-[0.12em] text-zinc-500">
                        Pasta Citizen ao aplicar
                      </div>
                      <div className="space-y-1.5" role="radiogroup" aria-label="Citizen para Modo Bonito">
                        {ULTRA_CITIZEN_CHOICES.map((choice) => {
                          const selected = ultraCitizenOption === choice.id;
                          const pack =
                            choice.id !== "keep"
                              ? findPackInfo(citizensStatus?.packs, choice.id as FivemCitizenPackId)
                              : undefined;
                          const isInstalledNow =
                            choice.id !== "keep" && citizensStatus?.installedCitizen === choice.id;
                          return (
                            <button
                              key={choice.id}
                              type="button"
                              role="radio"
                              aria-checked={selected}
                              disabled={applyingPreset !== null}
                              onClick={() => setUltraCitizenOption(choice.id as "ks_v3" | "keep")}
                              className={`w-full text-left px-3 py-2 rounded-lg border transition-all cursor-pointer disabled:opacity-50 flex items-start gap-2.5 ${
                                selected
                                  ? "bg-white/[0.09] border-white/40 text-white"
                                  : "bg-[#050506] border-white/[0.07] text-zinc-400 hover:border-white/20 hover:text-zinc-200"
                              }`}
                            >
                              <span
                                aria-hidden="true"
                                className={`mt-0.5 w-3.5 h-3.5 rounded-full border shrink-0 flex items-center justify-center ${
                                  selected ? "border-white bg-white" : "border-white/30"
                                }`}
                              >
                                {selected && <span className="w-1.5 h-1.5 rounded-full bg-black" />}
                              </span>
                              <div className="min-w-0 flex-1 space-y-0.5">
                                <div className="flex flex-wrap items-center justify-between gap-1.5">
                                  <span className="text-xs font-medium text-inherit leading-snug">
                                    {choice.label}
                                  </span>
                                  <div className="flex items-center gap-1 shrink-0">
                                    {isInstalledNow && (
                                      <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-400/30 text-[9.5px] font-mono-code text-emerald-300">
                                        ATIVA
                                      </span>
                                    )}
                                    {pack && (
                                      <span className="px-1.5 py-0.5 rounded bg-white/[0.06] text-[9.5px] font-mono-code text-zinc-400 tabular-nums">
                                        {pack.cached ? "CACHE" : `${pack.sizeMb.toFixed(1)} MB`}
                                      </span>
                                    )}
                                  </div>
                                </div>
                                <div className="text-[10.5px] text-zinc-500 leading-snug">
                                  {choice.subtitle}
                                </div>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>

                  <div className="space-y-2.5 pt-2 border-t border-white/[0.06]">
                    {applyingPreset === "ultra" && citizenProgress && (
                      <div className="space-y-1">
                        <div className="flex items-center justify-between gap-2 text-[10.5px] font-mono-code text-zinc-300 tabular-nums">
                          <span className="truncate">
                            {formatCitizenStageText(citizenProgress.stage, "Ks Graphic V3")}
                          </span>
                          <span className="shrink-0">
                            {citizenProgress.percent}%
                            {citizenProgress.stage === "downloading"
                              ? ` (${citizenProgress.downloadedMb.toFixed(1)}/${citizenProgress.totalMb.toFixed(1)} MB)`
                              : ""}
                          </span>
                        </div>
                        <div className="w-full h-1.5 rounded-full bg-white/[0.08] overflow-hidden">
                          <div
                            className="h-full bg-white transition-all duration-150"
                            style={{ width: `${Math.max(3, citizenProgress.percent)}%` }}
                          />
                        </div>
                      </div>
                    )}

                    <button
                      type="button"
                      onClick={() => handleSwitchFivemPreset("ultra")}
                      disabled={applyingPreset !== null}
                      className="btn-mono-primary w-full py-2.5 px-3.5 rounded-lg text-xs cursor-pointer disabled:opacity-45 flex items-center justify-center gap-1.5"
                    >
                      <Monitor className="w-3.5 h-3.5 shrink-0" />
                      {getApplyPresetButtonLabel("ultra", ultraCitizenOption, applyingPreset === "ultra")}
                    </button>
                  </div>
                </div>

                {/* FULL HD LOW — MODO BATATA / GRÁFICO FEIO */}
                <div
                  className={`rounded-xl p-4 border transition-all flex flex-col justify-between gap-4 ${
                    fivemStatus?.activePreset === "low"
                      ? "bg-white/[0.06] border-white/45 shadow-[0_0_24px_rgba(255,255,255,0.05)]"
                      : "bg-[#070708] border-white/[0.09]"
                  }`}
                >
                  <div className="space-y-3">
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-[10px] font-mono-code uppercase tracking-[0.14em] text-zinc-400">
                          <Gauge className="w-3.5 h-3.5 text-white" />
                          MODO BATATA · GRÁFICO FEIO
                        </span>
                        {fivemStatus?.activePreset === "low" && (
                          <span className="px-2 py-0.5 rounded bg-white text-black text-[10px] font-mono-code font-bold inline-flex items-center gap-1">
                            <Check className="w-3 h-3 stroke-[3]" />
                            XML ATIVO
                          </span>
                        )}
                      </div>
                      <div className="text-base font-semibold tracking-[-0.02em] text-white">
                        FULL HD LOW
                      </div>
                      <p className="text-xs text-zinc-400 leading-relaxed">
                        Foco total em FPS estável em 1920×1080: sombras, reflexos, grama, água e PostFX zerados.
                      </p>
                    </div>

                    {/* Seletor de Citizen para Modo Batata / Gráfico Feio */}
                    <div className="space-y-1.5 pt-2 border-t border-white/[0.06]">
                      <div className="text-[10px] font-mono-code uppercase tracking-[0.12em] text-zinc-500">
                        Escolha a Citizen ao aplicar
                      </div>
                      <div className="space-y-1.5" role="radiogroup" aria-label="Citizen para Modo Batata">
                        {LOW_CITIZEN_CHOICES.map((choice) => {
                          const selected = lowCitizenOption === choice.id;
                          const pack =
                            choice.id !== "keep"
                              ? findPackInfo(citizensStatus?.packs, choice.id as FivemCitizenPackId)
                              : undefined;
                          const isInstalledNow =
                            choice.id !== "keep" && citizensStatus?.installedCitizen === choice.id;
                          return (
                            <button
                              key={choice.id}
                              type="button"
                              role="radio"
                              aria-checked={selected}
                              disabled={applyingPreset !== null}
                              onClick={() =>
                                setLowCitizenOption(
                                  choice.id as "priv_psiu" | "massinha_catatau" | "keep"
                                )
                              }
                              className={`w-full text-left px-3 py-2 rounded-lg border transition-all cursor-pointer disabled:opacity-50 flex items-start gap-2.5 ${
                                selected
                                  ? "bg-white/[0.09] border-white/40 text-white"
                                  : "bg-[#050506] border-white/[0.07] text-zinc-400 hover:border-white/20 hover:text-zinc-200"
                              }`}
                            >
                              <span
                                aria-hidden="true"
                                className={`mt-0.5 w-3.5 h-3.5 rounded-full border shrink-0 flex items-center justify-center ${
                                  selected ? "border-white bg-white" : "border-white/30"
                                }`}
                              >
                                {selected && <span className="w-1.5 h-1.5 rounded-full bg-black" />}
                              </span>
                              <div className="min-w-0 flex-1 space-y-0.5">
                                <div className="flex flex-wrap items-center justify-between gap-1.5">
                                  <span className="text-xs font-medium text-inherit leading-snug">
                                    {choice.label}
                                  </span>
                                  <div className="flex items-center gap-1 shrink-0">
                                    {isInstalledNow && (
                                      <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-400/30 text-[9.5px] font-mono-code text-emerald-300">
                                        ATIVA
                                      </span>
                                    )}
                                    {pack && (
                                      <span className="px-1.5 py-0.5 rounded bg-white/[0.06] text-[9.5px] font-mono-code text-zinc-400 tabular-nums">
                                        {pack.cached ? "CACHE" : `${pack.sizeMb.toFixed(1)} MB`}
                                      </span>
                                    )}
                                  </div>
                                </div>
                                <div className="text-[10.5px] text-zinc-500 leading-snug">
                                  {choice.subtitle}
                                </div>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>

                  <div className="space-y-2.5 pt-2 border-t border-white/[0.06]">
                    {applyingPreset === "low" && citizenProgress && (
                      <div className="space-y-1">
                        <div className="flex items-center justify-between gap-2 text-[10.5px] font-mono-code text-zinc-300 tabular-nums">
                          <span className="truncate">
                            {formatCitizenStageText(
                              citizenProgress.stage,
                              lowCitizenOption === "massinha_catatau"
                                ? "Massinha (catatau)"
                                : "@priv psiu"
                            )}
                          </span>
                          <span className="shrink-0">
                            {citizenProgress.percent}%
                            {citizenProgress.stage === "downloading"
                              ? ` (${citizenProgress.downloadedMb.toFixed(1)}/${citizenProgress.totalMb.toFixed(1)} MB)`
                              : ""}
                          </span>
                        </div>
                        <div className="w-full h-1.5 rounded-full bg-white/[0.08] overflow-hidden">
                          <div
                            className="h-full bg-white transition-all duration-150"
                            style={{ width: `${Math.max(3, citizenProgress.percent)}%` }}
                          />
                        </div>
                      </div>
                    )}

                    <button
                      type="button"
                      onClick={() => handleSwitchFivemPreset("low")}
                      disabled={applyingPreset !== null}
                      className="btn-mono-primary w-full py-2.5 px-3.5 rounded-lg text-xs cursor-pointer disabled:opacity-45 flex items-center justify-center gap-1.5"
                    >
                      <Gauge className="w-3.5 h-3.5 shrink-0" />
                      {getApplyPresetButtonLabel("low", lowCitizenOption, applyingPreset === "low")}
                    </button>
                  </div>
                </div>
              </div>

              {(fivemStatus || citizensStatus) && (
                <div className="space-y-1 pt-1 text-[10.5px] font-mono-code text-zinc-500">
                  {fivemStatus && (
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="truncate">XML: {fivemStatus.settingsPath}</span>
                      {fivemStatus.currentXmlGpu && (
                        <span className="text-zinc-400 shrink-0">
                          GPU no XML atual: <strong className="text-zinc-200">{fivemStatus.currentXmlGpu}</strong>
                        </span>
                      )}
                    </div>
                  )}
                  {citizensStatus && (
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="truncate">
                        Citizen: {citizensStatus.citizenDir}{" "}
                        {!citizensStatus.fivemFound && (
                          <span className="text-amber-300">(FiveM não detectado automaticamente)</span>
                        )}
                      </span>
                      <span className="text-zinc-500 shrink-0 flex items-center gap-1">
                        <Download className="w-3 h-3" />
                        Download sob demanda do GitHub + cache local
                      </span>
                    </div>
                  )}
                </div>
              )}
            </SpotlightCard>
          )}

          {/* Native FiveM NVIDIA 1100x1080 + Full-Screen Scaling Configurator */}
          {isFivemTab && fivemSection === "graphics" && (
            <SpotlightCard className="rounded-xl p-4 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-white/[0.06] pb-3.5">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <Monitor className="w-4 h-4 text-white" />
                    <h3 className="text-[14px] font-semibold tracking-[-0.015em] text-white">
                      Resolução Personalizada NVIDIA - 1100 x 1080 (FiveM)
                    </h3>
                  </div>
                  <p className="text-[11.5px] text-zinc-400">
                    Cria <span className="font-mono-code text-zinc-200">1100 x 1080 (progressivo)</span> no monitor principal e ativa o modo de escala <span className="text-white font-medium">Tela inteira</span> para jogar FiveM esticado.
                  </p>
                </div>

                <button
                  onClick={() => openNvidiaControlPanel()}
                  className="btn-mono-secondary shrink-0 flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer"
                >
                  <ExternalLink className="w-3.5 h-3.5 text-zinc-400" />
                  Abrir Painel NVIDIA
                </button>
              </div>

              <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5">
                <div className="rounded-lg bg-[#070708] border border-white/[0.08] p-3 space-y-1">
                  <div className="text-[10px] font-mono-code uppercase tracking-wider text-zinc-500">
                    Resolução FiveM
                  </div>
                  <div className="text-sm font-semibold font-mono-code text-white tabular-nums">
                    1100 x 1080
                  </div>
                  <div className="text-[10.5px] font-mono-code text-zinc-400">
                    {valDisplay?.has1100Mode
                      ? `Criada (@${valDisplay.mode1100Hz}Hz)`
                      : "Não criada ainda"}
                  </div>
                </div>

                <div className="rounded-lg bg-[#070708] border border-white/[0.08] p-3 space-y-1">
                  <div className="text-[10px] font-mono-code uppercase tracking-wider text-zinc-500">
                    Modo de Escala
                  </div>
                  <div className="text-sm font-semibold text-white">
                    {valDisplay?.isFullscreenScaling ? "Tela inteira" : "Padrão / Outra"}
                  </div>
                  <div className="text-[10.5px] font-mono-code text-zinc-400">
                    Escala em Vídeo
                  </div>
                </div>

                <div className="rounded-lg bg-[#070708] border border-white/[0.08] p-3 space-y-1">
                  <div className="text-[10px] font-mono-code uppercase tracking-wider text-zinc-500">
                    Resolução Atual
                  </div>
                  <div className="text-sm font-semibold font-mono-code text-white tabular-nums">
                    {valDisplay
                      ? `${valDisplay.currentWidth} x ${valDisplay.currentHeight}`
                      : "--"}
                  </div>
                  <div className="text-[10.5px] font-mono-code text-zinc-400 tabular-nums">
                    {valDisplay ? `${valDisplay.currentHz}Hz · ${valDisplay.primaryDevice}` : "Lendo..."}
                  </div>
                </div>

                <div className="rounded-lg bg-[#070708] border border-white/[0.08] p-3 space-y-1">
                  <div className="text-[10px] font-mono-code uppercase tracking-wider text-zinc-500">
                    Driver NVIDIA
                  </div>
                  <div className="text-sm font-semibold text-white">
                    {valDisplay?.nvidiaDriverReady ? "Detectado" : "Pendente"}
                  </div>
                  <div className="text-[10.5px] font-mono-code text-zinc-400">
                    {valDisplay?.nvidiaDriverReady ? "nvapi64.dll OK" : "Instale o driver antes"}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-white/[0.06]">
                <button
                  onClick={() => handleSetupCustomNvidia(1100, 1080, "FiveM")}
                  disabled={applyingValDisplay}
                  className="btn-mono-primary flex items-center gap-2 px-4 py-2 rounded-xl text-xs cursor-pointer disabled:opacity-40"
                >
                  <Wand2 className="w-3.5 h-3.5" />
                  {applyingValDisplay
                    ? "Configurando no Painel NVIDIA..."
                    : "Criar 1100x1080 + Ativar Tela Inteira (NVIDIA)"}
                </button>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    onClick={() => handleSwitchResolution(1100, 1080, valDisplay?.mode1100Hz)}
                    disabled={applyingValDisplay || !valDisplay?.has1100Mode}
                    className={`px-3 py-2 rounded-lg text-xs font-medium cursor-pointer disabled:opacity-35 transition-colors ${
                      valDisplay?.currentWidth === 1100 && valDisplay?.currentHeight === 1080
                        ? "bg-white text-black font-semibold"
                        : "btn-mono-secondary"
                    }`}
                  >
                    Aplicar 1100x1080 Agora
                  </button>
                  <button
                    onClick={() => handleSwitchResolution(1920, 1080)}
                    disabled={applyingValDisplay}
                    className={`px-3 py-2 rounded-lg text-xs font-medium cursor-pointer disabled:opacity-35 transition-colors ${
                      valDisplay?.currentWidth === 1920 && valDisplay?.currentHeight === 1080
                        ? "bg-white/[0.12] border border-white/25 text-white"
                        : "btn-mono-secondary"
                    }`}
                  >
                    Voltar 1920x1080
                  </button>
                </div>
              </div>
            </SpotlightCard>
          )}

          {/* Native Ks Graphic V3 Mod Pack (Optional Plugin) */}
          {isFivemTab && fivemSection === "mods" && (
            <SpotlightCard className="rounded-xl p-4 space-y-4">
              {ksStatus && !ksStatus.payloadReady && (
                <div className="rounded-xl bg-white/[0.04] border border-white/15 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                  <div className="space-y-0.5 min-w-0">
                    <div className="text-xs font-semibold text-white">
                      Plugin FiveM não instalado (Modo Leve ~5 MB)
                    </div>
                    <p className="text-[11.5px] text-zinc-400">
                      Instale o Pacote FiveM (421 MB) na aba Configurações para liberar Ks Graphic V3, Mods .rpf, Mod de Som e ReShade.
                    </p>
                  </div>
                  {onOpenSettings && (
                    <button
                      onClick={onOpenSettings}
                      className="btn-mono-primary shrink-0 px-3.5 py-2 rounded-lg text-xs cursor-pointer"
                    >
                      Instalar Plugin em Configurações
                    </button>
                  )}
                </div>
              )}

              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-white/[0.06] pb-3.5">
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <Layers className="w-4 h-4 text-white shrink-0" />
                    <h3 className="text-[14px] font-semibold tracking-[-0.015em] text-white">
                      Ks Graphic V3 - Mod Gráfico (Plugin FiveM)
                    </h3>
                    <span className="px-2 py-0.5 rounded text-[10px] font-mono-code uppercase bg-white/[0.07] text-zinc-200 border border-white/[0.12]">
                      {ksStatus?.payloadReady ? "PLUGIN ATIVO" : "PLUGIN AUSENTE"}
                    </span>
                  </div>
                  <p className="text-[11.5px] text-zinc-400">
                    Instala ou remove <span className="font-mono-code text-zinc-200">iKsI</span> (FiveM/plugins + GTA V nativo) e{" "}
                    <span className="font-mono-code text-zinc-200">iKsM</span> (11 arquivos .rpf em FiveM/mods) em 1 clique.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  {ksStatus && (
                    <>
                      <button
                        onClick={() => openFolder(ksStatus.fivemPluginsDir, true)}
                        className="btn-mono-secondary flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium cursor-pointer"
                      >
                        <FolderOpen className="w-3 h-3 text-zinc-400" />
                        plugins
                      </button>
                      <button
                        onClick={() => openFolder(ksStatus.fivemModsDir, true)}
                        className="btn-mono-secondary flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium cursor-pointer"
                      >
                        <FolderOpen className="w-3 h-3 text-zinc-400" />
                        mods
                      </button>
                      <button
                        onClick={handlePickFivemDir}
                        className="btn-mono-secondary flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium cursor-pointer"
                        title="Alterar pasta FiveM.app se instalado em outro local"
                      >
                        <FolderSearch className="w-3 h-3 text-zinc-400" />
                        Pasta FiveM
                      </button>
                      <button
                        onClick={handlePickGtaForKs}
                        className="btn-mono-secondary flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium cursor-pointer"
                        title="Alterar pasta nativa do GTA V se necessário"
                      >
                        <FolderSearch className="w-3 h-3 text-zinc-400" />
                        Pasta GTA V
                      </button>
                    </>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {/* iKsI Card */}
                <div className="rounded-xl bg-[#070708] border border-white/[0.09] p-4 flex flex-col justify-between gap-4">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] font-mono-code uppercase tracking-[0.14em] text-zinc-400">
                        PLUGINS + GTA V NATIVO
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-mono-code ${
                          ksStatus?.iksiInstalledFivem && ksStatus?.iksiInstalledGta
                            ? "bg-white text-black font-bold"
                            : ksStatus?.iksiInstalledFivem
                              ? "bg-white/[0.12] text-white"
                              : "bg-white/[0.04] text-zinc-500"
                        }`}
                      >
                        {ksStatus?.iksiInstalledFivem && ksStatus?.iksiInstalledGta
                          ? "APLICADO (2/2)"
                          : ksStatus?.iksiInstalledFivem
                            ? "SÓ FIVEM (1/2)"
                            : "DESATIVADO"}
                      </span>
                    </div>

                    <div className="text-sm font-semibold text-white">
                      iKsI - ENB & QuantV (353 arquivos)
                    </div>
                    <p className="text-xs text-zinc-400 leading-relaxed">
                      Copia d3d11.dll, enbfeeder.asi, enbseries e presets direto pra{" "}
                      <span className="font-mono-code text-zinc-300">FiveM/plugins</span> e para a pasta do{" "}
                      <span className="font-mono-code text-zinc-300">GTA V</span>.
                    </p>

                    {ksStatus && (
                      <div className="pt-1 space-y-1 text-[10.5px] font-mono-code text-zinc-500">
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate">GTA V: {ksStatus.gtaDir}</span>
                          <span className={ksStatus.gtaFound ? "text-zinc-200 shrink-0" : "text-zinc-600 shrink-0"}>
                            {ksStatus.gtaFound ? "OK" : "NÃO ACHOU"}
                          </span>
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-2 pt-3 border-t border-white/[0.06]">
                    <button
                      onClick={() => handleKsAction("iksi_in")}
                      disabled={busyKs !== null || !ksStatus?.payloadReady}
                      className="btn-mono-primary flex-1 py-2 rounded-lg text-xs cursor-pointer disabled:opacity-40"
                    >
                      {busyKs === "iksi_in" ? "Instalando iKsI..." : "Aplicar iKsI"}
                    </button>
                    <button
                      onClick={() => handleKsAction("iksi_rm")}
                      disabled={busyKs !== null || !ksStatus?.payloadReady}
                      className="btn-mono-secondary px-3 py-2 rounded-lg text-xs font-medium cursor-pointer disabled:opacity-40 flex items-center gap-1"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      {busyKs === "iksi_rm" ? "..." : "Remover"}
                    </button>
                  </div>
                </div>

                {/* iKsM Card */}
                <div className="rounded-xl bg-[#070708] border border-white/[0.09] p-4 flex flex-col justify-between gap-4">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] font-mono-code uppercase tracking-[0.14em] text-zinc-400">
                        FIVEM / MODS (.RPF)
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-mono-code tabular-nums ${
                          ksStatus && ksStatus.iksmInstalledCount === ksStatus.iksmTotalCount
                            ? "bg-white text-black font-bold"
                            : ksStatus && ksStatus.iksmInstalledCount > 0
                              ? "bg-white/[0.12] text-white"
                              : "bg-white/[0.04] text-zinc-500"
                        }`}
                      >
                        {ksStatus
                          ? `${ksStatus.iksmInstalledCount}/${ksStatus.iksmTotalCount} ATIVOS`
                          : "0/11"}
                      </span>
                    </div>

                    <div className="text-sm font-semibold text-white">
                      iKsM - Mods Gráficos (11 .rpf | 266 MB)
                    </div>
                    <p className="text-xs text-zinc-400 leading-relaxed">
                      Aplica ou remove os 11 arquivos .rpf (8k_Water, iKsCreaM, KsGraphicV3, volumetrics e texturas) na pasta{" "}
                      <span className="font-mono-code text-zinc-300">FiveM.app\mods</span>.
                    </p>

                    {ksStatus && (
                      <div className="pt-1 text-[10.5px] font-mono-code text-zinc-500 truncate">
                        Alvo: {ksStatus.fivemModsDir}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-2 pt-3 border-t border-white/[0.06]">
                    <button
                      onClick={() => handleKsAction("iksm_in")}
                      disabled={busyKs !== null || !ksStatus?.payloadReady}
                      className="btn-mono-primary flex-1 py-2 rounded-lg text-xs cursor-pointer disabled:opacity-40"
                    >
                      {busyKs === "iksm_in" ? "Extraindo mods..." : "Aplicar Mods (iKsM)"}
                    </button>
                    <button
                      onClick={() => handleKsAction("iksm_rm")}
                      disabled={busyKs !== null || !ksStatus?.payloadReady}
                      className="btn-mono-secondary px-3 py-2 rounded-lg text-xs font-medium cursor-pointer disabled:opacity-40 flex items-center gap-1"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      {busyKs === "iksm_rm" ? "..." : "Remover"}
                    </button>
                  </div>
                </div>
              </div>

              {/* Mod de Som: Pack Paintball by catatau */}
              <div className="rounded-xl bg-[#070708] border border-white/[0.09] p-4 space-y-3.5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <Volume2 className="w-4 h-4 text-white shrink-0" />
                      <span className="text-[10px] font-mono-code uppercase tracking-[0.14em] text-zinc-400">
                        MOD DE SOM | GTA V SFX (128 MB)
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-mono-code ${
                          ksStatus?.soundModInstalled
                            ? "bg-white text-black font-bold"
                            : "bg-white/[0.05] text-zinc-400"
                        }`}
                      >
                        {ksStatus?.soundModInstalled ? "PAINTBALL ATIVO" : "SOM ORIGINAL"}
                      </span>
                    </div>

                    <div className="text-sm font-semibold text-white">
                      Pack Paintball (by catatau) - RESIDENT.rpf + WEAPONS_PLAYER.rpf
                    </div>
                    <p className="text-xs text-zinc-400 leading-relaxed">
                      Localiza automaticamente <span className="font-mono-code text-zinc-300">GTA V\x64\audio\sfx</span> (ou pede pra você selecionar a pasta caso não encontre) e salva backup do som original na 1a aplicação.
                    </p>
                  </div>

                  {ksStatus && (
                    <button
                      onClick={() => openFolder(ksStatus.gtaAudioSfxDir, false)}
                      className="btn-mono-secondary shrink-0 flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-medium cursor-pointer"
                    >
                      <FolderOpen className="w-3 h-3 text-zinc-400" />
                      Abrir sfx
                    </button>
                  )}
                </div>

                {ksStatus && (
                  <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[#050505] border border-white/[0.07] text-[11px] font-mono-code">
                    <span className="text-zinc-400 truncate">
                      Alvo: <span className="text-zinc-200">{ksStatus.gtaAudioSfxDir}</span>
                    </span>
                    <div className="flex items-center gap-2 shrink-0">
                      {ksStatus.gtaAudioSfxFound ? (
                        <span className="px-1.5 py-0.5 rounded bg-white text-black text-[10px] font-bold">
                          PASTA OK
                        </span>
                      ) : (
                        <button
                          onClick={handlePickGtaForKs}
                          className="px-2 py-0.5 rounded bg-white text-black text-[10px] font-bold cursor-pointer"
                        >
                          NÃO ACHOU - SELECIONAR PASTA
                        </button>
                      )}
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/[0.06]">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      onClick={() => handleKsAction("sound_in")}
                      disabled={busyKs !== null || !ksStatus?.payloadReady}
                      className="btn-mono-primary px-4 py-2 rounded-lg text-xs cursor-pointer disabled:opacity-40"
                    >
                      {busyKs === "sound_in" ? "Aplicando Mod de Som..." : "Aplicar Mod de Som (Paintball)"}
                    </button>
                    <button
                      onClick={() => handleKsAction("sound_rm")}
                      disabled={busyKs !== null || !ksStatus?.soundBackupAvailable}
                      title={
                        ksStatus?.soundBackupAvailable
                          ? "Restaura o RESIDENT.rpf e WEAPONS_PLAYER.rpf originais salvos antes da instalação"
                          : "O backup automático do som original é criado na primeira vez que você aplicar o mod"
                      }
                      className="btn-mono-secondary px-3 py-2 rounded-lg text-xs font-medium cursor-pointer disabled:opacity-35 flex items-center gap-1.5"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      {busyKs === "sound_rm" ? "Restaurando..." : "Restaurar Som Original"}
                    </button>
                  </div>

                  <span className="text-[10.5px] font-mono-code text-zinc-500">
                    {ksStatus?.soundBackupAvailable
                      ? "Backup do som original salvo"
                      : "Backup automático criado ao aplicar"}
                  </span>
                </div>
              </div>
            </SpotlightCard>
          )}

          {/* FiveM Cache Cleaner + ReShade Installer & Configurator */}
          {isFivemTab && fivemSection === "reshade" && (
            <ReShadePanel
              fivemOverride={fivemOverride}
              onFivemOverrideChange={(p) => setFivemOverride(p)}
              onNotify={onNotify}
            />
          )}

          {/* FiveM + GTA V Keybinds (Voice & Aircraft Controls) */}
          {isFivemTab && fivemSection === "keys" && <FivemKeybindsPanel onNotify={onNotify} />}

          {/* Native VALORANT NVIDIA 1568x1080 + 1024x1024 + Full-Screen Scaling Configurator */}
          {isValorantTab && (
            <SpotlightCard className="rounded-xl p-5 space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-white/[0.06] pb-4">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <Monitor className="w-4 h-4 text-white" />
                    <h3 className="text-[15px] font-semibold tracking-[-0.02em] text-white">
                      Resoluções Personalizadas NVIDIA - 1568 x 1080 e 1024 x 1024 (Tela Inteira)
                    </h3>
                  </div>
                  <p className="text-xs text-zinc-400">
                    Após instalar o driver da NVIDIA, cria <span className="font-mono-code text-zinc-200">1568 x 1080</span> e <span className="font-mono-code text-zinc-200">1024 x 1024</span> (progressivo) no monitor principal e define o modo de escala para <span className="text-white font-medium">Tela inteira</span>.
                  </p>
                </div>

                <button
                  onClick={() => openNvidiaControlPanel()}
                  className="btn-mono-secondary shrink-0 flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer"
                >
                  <ExternalLink className="w-3.5 h-3.5 text-zinc-400" />
                  Abrir Painel NVIDIA
                </button>
              </div>

              {/* Live Status Readout */}
              <div className="grid grid-cols-2 md:grid-cols-5 gap-2.5">
                <div className="rounded-lg bg-[#070708] border border-white/[0.08] p-3 space-y-1">
                  <div className="text-[10px] font-mono-code uppercase tracking-wider text-zinc-500">
                    Resolução 1
                  </div>
                  <div className="text-sm font-semibold font-mono-code text-white tabular-nums">
                    1568 x 1080
                  </div>
                  <div className="text-[10.5px] font-mono-code text-zinc-400">
                    {valDisplay?.has1568Mode
                      ? `Criada (@${valDisplay.mode1568Hz}Hz)`
                      : "Não criada ainda"}
                  </div>
                </div>

                <div className="rounded-lg bg-[#070708] border border-white/[0.08] p-3 space-y-1">
                  <div className="text-[10px] font-mono-code uppercase tracking-wider text-zinc-500">
                    Resolução 2
                  </div>
                  <div className="text-sm font-semibold font-mono-code text-white tabular-nums">
                    1024 x 1024
                  </div>
                  <div className="text-[10.5px] font-mono-code text-zinc-400">
                    {valDisplay?.has1024Mode
                      ? `Criada (@${valDisplay.mode1024Hz}Hz)`
                      : "Não criada ainda"}
                  </div>
                </div>

                <div className="rounded-lg bg-[#070708] border border-white/[0.08] p-3 space-y-1">
                  <div className="text-[10px] font-mono-code uppercase tracking-wider text-zinc-500">
                    Modo de Escala
                  </div>
                  <div className="text-sm font-semibold text-white">
                    {valDisplay?.isFullscreenScaling ? "Tela inteira" : "Padrão / Outra"}
                  </div>
                  <div className="text-[10.5px] font-mono-code text-zinc-400">
                    Escala em Vídeo
                  </div>
                </div>

                <div className="rounded-lg bg-[#070708] border border-white/[0.08] p-3 space-y-1">
                  <div className="text-[10px] font-mono-code uppercase tracking-wider text-zinc-500">
                    Resolução Atual
                  </div>
                  <div className="text-sm font-semibold font-mono-code text-white tabular-nums">
                    {valDisplay
                      ? `${valDisplay.currentWidth} x ${valDisplay.currentHeight}`
                      : "--"}
                  </div>
                  <div className="text-[10.5px] font-mono-code text-zinc-400 tabular-nums">
                    {valDisplay ? `${valDisplay.currentHz}Hz · ${valDisplay.primaryDevice}` : "Lendo..."}
                  </div>
                </div>

                <div className="rounded-lg bg-[#070708] border border-white/[0.08] p-3 space-y-1">
                  <div className="text-[10px] font-mono-code uppercase tracking-wider text-zinc-500">
                    Driver NVIDIA
                  </div>
                  <div className="text-sm font-semibold text-white">
                    {valDisplay?.nvidiaDriverReady ? "Detectado" : "Pendente"}
                  </div>
                  <div className="text-[10.5px] font-mono-code text-zinc-400">
                    {valDisplay?.nvidiaDriverReady ? "nvapi64.dll OK" : "Instale o driver antes"}
                  </div>
                </div>
              </div>

              {/* Action Buttons */}
              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-white/[0.06]">
                <button
                  onClick={handleSetupValorantNvidia}
                  disabled={applyingValDisplay}
                  className="btn-mono-primary flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs cursor-pointer disabled:opacity-40"
                >
                  <Wand2 className="w-3.5 h-3.5" />
                  {applyingValDisplay
                    ? "Configurando no Painel NVIDIA..."
                    : "Criar 1568x1080 + 1024x1024 + Tela Inteira (NVIDIA)"}
                </button>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    onClick={() => handleSwitchResolution(1568, 1080, valDisplay?.mode1568Hz)}
                    disabled={applyingValDisplay || !valDisplay?.has1568Mode}
                    className={`px-3 py-2 rounded-lg text-xs font-medium cursor-pointer disabled:opacity-35 transition-colors ${
                      valDisplay?.currentWidth === 1568 && valDisplay?.currentHeight === 1080
                        ? "bg-white text-black font-semibold"
                        : "btn-mono-secondary"
                    }`}
                  >
                    Aplicar 1568x1080
                  </button>
                  <button
                    onClick={() => handleSwitchResolution(1024, 1024, valDisplay?.mode1024Hz)}
                    disabled={applyingValDisplay || !valDisplay?.has1024Mode}
                    className={`px-3 py-2 rounded-lg text-xs font-medium cursor-pointer disabled:opacity-35 transition-colors ${
                      valDisplay?.currentWidth === 1024 && valDisplay?.currentHeight === 1024
                        ? "bg-white text-black font-semibold"
                        : "btn-mono-secondary"
                    }`}
                  >
                    Aplicar 1024x1024
                  </button>
                  <button
                    onClick={() => handleSwitchResolution(1920, 1080)}
                    disabled={applyingValDisplay}
                    className={`px-3 py-2 rounded-lg text-xs font-medium cursor-pointer disabled:opacity-35 transition-colors ${
                      valDisplay?.currentWidth === 1920 && valDisplay?.currentHeight === 1080
                        ? "bg-white/[0.12] border border-white/25 text-white"
                        : "btn-mono-secondary"
                    }`}
                  >
                    Voltar 1920x1080
                  </button>
                </div>
              </div>

              {/* Quick Compact Reference */}
              <div className="rounded-lg bg-[#050505] border border-white/[0.07] px-3.5 py-2.5 text-[11px] text-zinc-400 flex flex-wrap items-center justify-between gap-2">
                <span>
                  <strong className="text-zinc-200">Referência Painel NVIDIA:</strong> Mudar resolução -&gt; Personalizar -&gt;{" "}
                  <span className="font-mono-code text-zinc-200">1568 x 1080</span> e{" "}
                  <span className="font-mono-code text-zinc-200">1024 x 1024</span> (progressivo) | Tamanho e posição -&gt;{" "}
                  <span className="text-zinc-200 font-medium">Tela inteira</span> (Escala em Vídeo).
                </span>
              </div>
            </SpotlightCard>
          )}

          {/* 2-Column Split: Automação (Left) + Colinha (Right) — hidden on FiveM/Valorant unless custom items exist */}
          {((!isFivemTab && !isValorantTab) ||
            activeGame.autoActions.length > 0 ||
            activeGame.snippets.length > 0 ||
            activeGame.checklist.length > 0 ||
            activeGame.links.length > 0) && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* LEFT: AUTO ACTIONS */}
            <SpotlightCard className="rounded-xl p-4 flex flex-col justify-between gap-4">
              <div className="space-y-3.5">
                <div className="flex items-center justify-between border-b border-white/[0.06] pb-3">
                  <div className="flex items-center gap-2.5">
                    <Wand2 className="w-4 h-4 text-white" />
                    <div>
                      <h3 className="text-[13.5px] font-semibold text-white">
                        Automação (1 Clique)
                      </h3>
                      <p className="text-[11px] text-zinc-500">
                        Baixa mods do GitHub ou grava arquivos de config
                      </p>
                    </div>
                  </div>
                  <button
                    onClick={() => setShowNewActionModal(true)}
                    className="btn-mono-secondary flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer"
                  >
                    <Plus className="w-3 h-3" />
                    Ação
                  </button>
                </div>

                {activeGame.autoActions.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-white/[0.12] bg-[#070708] p-6 text-center space-y-1.5">
                    <p className="text-xs font-medium text-zinc-300">
                      Nenhuma ação automática cadastrada
                    </p>
                    <p className="text-[11px] text-zinc-500 leading-relaxed">
                      Use a colinha ao lado ou clique em <strong>+ Ação</strong> para automatizar downloads de mods (.zip) e arquivos .cfg/.ini.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {activeGame.autoActions.map((act) => (
                      <div
                        key={act.id}
                        className="rounded-xl bg-[#070708] border border-white/[0.08] p-3.5 space-y-2.5"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="space-y-1 min-w-0">
                            <div className="text-xs font-semibold text-white flex items-center gap-1.5">
                              {act.actionType.startsWith("github") && (
                                <Github className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                              )}
                              {act.actionType === "write_file" && (
                                <FileText className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                              )}
                              {act.actionType.startsWith("direct") && (
                                <Globe className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                              )}
                              <span className="truncate">{act.name}</span>
                            </div>
                            <p className="text-[11px] text-zinc-400 leading-relaxed">
                              {act.description}
                            </p>
                          </div>
                          <button
                            onClick={() =>
                              mutateActiveGame((g) => ({
                                ...g,
                                autoActions: g.autoActions.filter((a) => a.id !== act.id),
                              }))
                            }
                            className="p-1 text-zinc-600 hover:text-white cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>

                        <div className="flex items-center justify-between gap-2 pt-2 border-t border-white/[0.06]">
                          <span className="text-[10.5px] font-mono-code text-zinc-500 truncate">
                            → {act.relativeTargetPath}
                            {act.fileName ? `\\${act.fileName}` : ""}
                          </span>
                          <button
                            onClick={() => onRunGameAction(activeGame, act)}
                            disabled={isBusy}
                            className="btn-mono-primary shrink-0 flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] cursor-pointer disabled:opacity-40"
                          >
                            <Play className="w-3 h-3 fill-current" />
                            {act.actionType === "write_file"
                              ? "Gerar Config"
                              : "Baixar & Aplicar"}
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Quick Links */}
              <div className="pt-3 border-t border-white/[0.06] space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-mono-code text-zinc-500 uppercase tracking-[0.14em]">
                    Links Rápidos
                  </span>
                  <button
                    onClick={() => setShowNewLinkModal(true)}
                    className="text-[11px] text-zinc-400 hover:text-white cursor-pointer flex items-center gap-1"
                  >
                    <Plus className="w-3 h-3" />
                    Link
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {activeGame.links.length === 0 ? (
                    <span className="text-[11px] text-zinc-600">Nenhum link salvo.</span>
                  ) : (
                    activeGame.links.map((lnk) => (
                      <div
                        key={lnk.id}
                        className="flex items-center gap-1 pl-2.5 pr-1.5 py-1 rounded-md bg-white/[0.04] border border-white/[0.09] text-xs text-zinc-200 hover:border-white/[0.2] transition-colors"
                      >
                        <button
                          onClick={() => openExternalUrl(lnk.url)}
                          className="flex items-center gap-1.5 hover:text-white cursor-pointer"
                        >
                          <ExternalLink className="w-3 h-3 text-zinc-400" />
                          <span>{lnk.label}</span>
                        </button>
                        <button
                          onClick={() =>
                            mutateActiveGame((g) => ({
                              ...g,
                              links: g.links.filter((l) => l.id !== lnk.id),
                            }))
                          }
                          className="ml-1 text-zinc-600 hover:text-white cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </SpotlightCard>

            {/* RIGHT: COLINHA MANUAL */}
            <SpotlightCard className="rounded-xl p-4 space-y-4">
              <div className="flex items-center justify-between border-b border-white/[0.06] pb-3">
                <div className="flex items-center gap-2.5">
                  <BookOpen className="w-4 h-4 text-white" />
                  <div>
                    <h3 className="text-[13.5px] font-semibold text-white">
                      Colinha & Checklist Manual
                    </h3>
                    <p className="text-[11px] text-zinc-500">
                      Códigos copiáveis e passos salvos pra fazer na mão
                    </p>
                  </div>
                </div>
                <button
                  onClick={() => setShowNewSnippetModal(true)}
                  className="btn-mono-secondary flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer"
                >
                  <Plus className="w-3 h-3" />
                  Snippet
                </button>
              </div>

              {/* Copyable Snippets */}
              {activeGame.snippets.length > 0 && (
                <div className="space-y-2.5">
                  {activeGame.snippets.map((sn) => {
                    const isCopied = copiedId === sn.id;
                    return (
                      <div
                        key={sn.id}
                        className="rounded-xl bg-[#070708] border border-white/[0.08] p-3 space-y-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-medium text-zinc-200">{sn.label}</span>
                          <div className="flex items-center gap-1">
                            <button
                              onClick={() => handleCopySnippet(sn.id, sn.code)}
                              className={`flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
                                isCopied
                                  ? "bg-white text-black font-semibold"
                                  : "btn-mono-secondary"
                              }`}
                            >
                              {isCopied ? (
                                <>
                                  <Check className="w-3 h-3" />
                                  Copiado
                                </>
                              ) : (
                                <>
                                  <ClipboardCopy className="w-3 h-3" />
                                  Copiar
                                </>
                              )}
                            </button>
                            <button
                              onClick={() =>
                                mutateActiveGame((g) => ({
                                  ...g,
                                  snippets: g.snippets.filter((x) => x.id !== sn.id),
                                }))
                              }
                              className="p-1 text-zinc-600 hover:text-white cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                        <pre className="p-2.5 rounded-lg bg-[#030304] border border-white/[0.06] text-[11.5px] font-mono-code text-zinc-100 overflow-x-auto whitespace-pre-wrap break-all">
                          {sn.code}
                        </pre>
                        {sn.hint && (
                          <p className="text-[11px] text-zinc-500 leading-snug">{sn.hint}</p>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Checklist */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-mono-code text-zinc-400 tabular-nums">
                    CHECKLIST · {doneCount}/{totalChecks}
                  </span>
                  {doneCount > 0 && (
                    <button
                      onClick={handleResetChecklist}
                      className="flex items-center gap-1 text-[11px] text-zinc-500 hover:text-white cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" />
                      Resetar
                    </button>
                  )}
                </div>

                {totalChecks > 0 && (
                  <div className="h-[3px] rounded-full bg-white/[0.08] overflow-hidden">
                    <div
                      className="h-full rounded-full bg-white transition-all duration-300"
                      style={{ width: `${Math.round((doneCount / totalChecks) * 100)}%` }}
                    />
                  </div>
                )}

                <div className="space-y-1.5">
                  {activeGame.checklist.map((step) => (
                    <div
                      key={step.id}
                      className={`flex items-start justify-between gap-2 p-2.5 rounded-lg border transition-colors ${
                        step.done
                          ? "bg-white/[0.03] border-white/[0.06]"
                          : "bg-[#070708] border-white/[0.08] hover:border-white/[0.18]"
                      }`}
                    >
                      <button
                        onClick={() => handleToggleChecklist(step.id)}
                        className="flex items-start gap-2.5 text-left flex-1 cursor-pointer"
                      >
                        {step.done ? (
                          <CheckSquare className="w-4 h-4 text-white shrink-0 mt-0.5" />
                        ) : (
                          <Square className="w-4 h-4 text-zinc-600 shrink-0 mt-0.5" />
                        )}
                        <span
                          className={`text-xs leading-relaxed ${
                            step.done ? "line-through text-zinc-600" : "text-zinc-200"
                          }`}
                        >
                          {step.text}
                        </span>
                      </button>
                      <button
                        onClick={() =>
                          mutateActiveGame((g) => ({
                            ...g,
                            checklist: g.checklist.filter((s) => s.id !== step.id),
                          }))
                        }
                        className="p-0.5 text-zinc-700 hover:text-white cursor-pointer shrink-0"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>

                <div className="flex gap-2 pt-1">
                  <input
                    value={newStepText}
                    onChange={(e) => setNewStepText(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && handleAddChecklistStep()}
                    placeholder="Novo passo na colinha (Enter)..."
                    className="flex-1 px-3 py-2 rounded-lg bg-[#050505] border border-white/[0.09] focus:border-white/35 focus:outline-none text-xs text-white placeholder:text-zinc-600"
                  />
                  <button
                    onClick={handleAddChecklistStep}
                    className="btn-mono-secondary px-3 py-2 rounded-lg text-xs font-medium cursor-pointer"
                  >
                    Adicionar
                  </button>
                </div>
              </div>
            </SpotlightCard>
          </div>
          )}
        </div>
      ) : (
        <div className="mono-card rounded-xl p-10 text-center text-zinc-500 text-sm">
          Nenhuma aba de jogo cadastrada. Clique em <strong className="text-white">Nova Aba de Jogo</strong>.
        </div>
      )}

      {/* MODAL: NEW GAME */}
      {showNewGameModal && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-[#0C0C0E] border border-white/[0.14] p-5 space-y-4 shadow-2xl text-xs">
            <div className="flex items-center justify-between border-b border-white/[0.07] pb-3">
              <h2 className="text-sm font-semibold text-white">Nova Aba de Jogo</h2>
              <button onClick={() => setShowNewGameModal(false)} className="text-zinc-500 hover:text-white cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div>
              <label className="block text-zinc-400 mb-1">Nome do Jogo *</label>
              <input
                value={gName}
                onChange={(e) => setGName(e.target.value)}
                placeholder="Ex: GTA V, Elden Ring, Skyrim..."
                className="w-full px-3 py-2 rounded-lg bg-[#050505] border border-white/[0.12] text-white focus:outline-none focus:border-white/40"
              />
            </div>
            <div>
              <label className="block text-zinc-400 mb-1">Modo</label>
              <div className="grid grid-cols-3 gap-2">
                {([
                  ["hybrid", "Auto + Colinha"],
                  ["auto", "Automático"],
                  ["manual", "Só Colinha"],
                ] as const).map(([val, label]) => (
                  <button
                    key={val}
                    onClick={() => setGMode(val)}
                    className={`py-2 rounded-lg border font-medium cursor-pointer ${
                      gMode === val
                        ? "bg-white text-black border-white font-semibold"
                        : "bg-white/[0.03] border-white/[0.1] text-zinc-400"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <label className="block text-zinc-400 mb-1">Pasta do Jogo</label>
              <input
                value={gFolder}
                onChange={(e) => setGFolder(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#050505] border border-white/[0.12] font-mono-code text-white focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-zinc-400 mb-1">Resumo / Lembrete</label>
              <input
                value={gSummary}
                onChange={(e) => setGSummary(e.target.value)}
                placeholder="Ex: Mods gráficos + config de FPS"
                className="w-full px-3 py-2 rounded-lg bg-[#050505] border border-white/[0.12] text-white focus:outline-none"
              />
            </div>
            <div className="flex justify-end gap-2 pt-3 border-t border-white/[0.07]">
              <button onClick={() => setShowNewGameModal(false)} className="px-3 py-2 text-zinc-400 hover:text-white cursor-pointer">
                Cancelar
              </button>
              <button onClick={handleCreateGame} className="btn-mono-primary px-4 py-2 rounded-lg cursor-pointer">
                Criar Aba
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: NEW AUTO ACTION */}
      {showNewActionModal && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4">
          <div className="w-full max-w-lg rounded-2xl bg-[#0C0C0E] border border-white/[0.14] p-5 space-y-3.5 shadow-2xl text-xs">
            <div className="flex items-center justify-between border-b border-white/[0.07] pb-3">
              <h2 className="text-sm font-semibold text-white">Nova Ação Automática</h2>
              <button onClick={() => setShowNewActionModal(false)} className="text-zinc-500 hover:text-white cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div>
              <label className="block text-zinc-400 mb-1">Nome *</label>
              <input
                value={aName}
                onChange={(e) => setAName(e.target.value)}
                placeholder="Ex: Instalar Mod Loader ou Gerar autoexec.cfg"
                className="w-full px-3 py-2 rounded-lg bg-[#050505] border border-white/[0.12] text-white"
              />
            </div>
            <div>
              <label className="block text-zinc-400 mb-1">Descrição</label>
              <input
                value={aDesc}
                onChange={(e) => setADesc(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#050505] border border-white/[0.12] text-white"
              />
            </div>
            <div>
              <label className="block text-zinc-400 mb-1">Tipo</label>
              <select
                value={aType}
                onChange={(e) => setAType(e.target.value as GameModAction["actionType"])}
                className="w-full px-3 py-2 rounded-lg bg-[#050505] border border-white/[0.12] text-white"
              >
                <option value="github_zip">GitHub Latest (.zip → extrai na pasta)</option>
                <option value="github_file">GitHub Latest (arquivo único → copia)</option>
                <option value="direct_zip">URL Direta (.zip → extrai na pasta)</option>
                <option value="direct_file">URL Direta (arquivo único → copia)</option>
                <option value="write_file">Gerar arquivo de config (.cfg / .ini / .json)</option>
              </select>
            </div>
            {aType.startsWith("github") && (
              <div className="grid grid-cols-3 gap-2">
                <div className="col-span-2">
                  <label className="block text-zinc-400 mb-1">GitHub Repo (dono/repo)</label>
                  <input
                    value={aRepo}
                    onChange={(e) => setARepo(e.target.value)}
                    placeholder="dono/repositorio"
                    className="w-full px-3 py-2 rounded-lg bg-[#050505] border border-white/[0.12] font-mono-code text-white"
                  />
                </div>
                <div>
                  <label className="block text-zinc-400 mb-1">Filtro asset</label>
                  <input
                    value={aPattern}
                    onChange={(e) => setAPattern(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-[#050505] border border-white/[0.12] font-mono-code text-white"
                  />
                </div>
              </div>
            )}
            {aType.startsWith("direct") && (
              <div>
                <label className="block text-zinc-400 mb-1">URL Direta</label>
                <input
                  value={aUrl}
                  onChange={(e) => setAUrl(e.target.value)}
                  placeholder="https://..."
                  className="w-full px-3 py-2 rounded-lg bg-[#050505] border border-white/[0.12] font-mono-code text-white"
                />
              </div>
            )}
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-zinc-400 mb-1">Subpasta destino (`.` = raiz)</label>
                <input
                  value={aRelPath}
                  onChange={(e) => setARelPath(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#050505] border border-white/[0.12] font-mono-code text-white"
                />
              </div>
              {(aType === "write_file" || aType.endsWith("_file")) && (
                <div>
                  <label className="block text-zinc-400 mb-1">Nome do arquivo</label>
                  <input
                    value={aFileName}
                    onChange={(e) => setAFileName(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-[#050505] border border-white/[0.12] font-mono-code text-white"
                  />
                </div>
              )}
            </div>
            {aType === "write_file" && (
              <div>
                <label className="block text-zinc-400 mb-1">Conteúdo</label>
                <textarea
                  rows={5}
                  value={aContent}
                  onChange={(e) => setAContent(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#050505] border border-white/[0.12] font-mono-code text-white"
                />
              </div>
            )}
            <div className="flex justify-end gap-2 pt-3 border-t border-white/[0.07]">
              <button onClick={() => setShowNewActionModal(false)} className="px-3 py-2 text-zinc-400 hover:text-white cursor-pointer">
                Cancelar
              </button>
              <button onClick={handleCreateAction} className="btn-mono-primary px-4 py-2 rounded-lg cursor-pointer">
                Salvar Ação
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: NEW SNIPPET */}
      {showNewSnippetModal && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-[#0C0C0E] border border-white/[0.14] p-5 space-y-3.5 shadow-2xl text-xs">
            <div className="flex items-center justify-between border-b border-white/[0.07] pb-3">
              <h2 className="text-sm font-semibold text-white">Novo Snippet na Colinha</h2>
              <button onClick={() => setShowNewSnippetModal(false)} className="text-zinc-500 hover:text-white cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div>
              <label className="block text-zinc-400 mb-1">Título *</label>
              <input
                value={sLabel}
                onChange={(e) => setSLabel(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#050505] border border-white/[0.12] text-white"
              />
            </div>
            <div>
              <label className="block text-zinc-400 mb-1">Código / Comando *</label>
              <textarea
                rows={3}
                value={sCode}
                onChange={(e) => setSCode(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#050505] border border-white/[0.12] font-mono-code text-white"
              />
            </div>
            <div>
              <label className="block text-zinc-400 mb-1">Dica (opcional)</label>
              <input
                value={sHint}
                onChange={(e) => setSHint(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#050505] border border-white/[0.12] text-white"
              />
            </div>
            <div className="flex justify-end gap-2 pt-3 border-t border-white/[0.07]">
              <button onClick={() => setShowNewSnippetModal(false)} className="px-3 py-2 text-zinc-400 hover:text-white cursor-pointer">
                Cancelar
              </button>
              <button onClick={handleCreateSnippet} className="btn-mono-primary px-4 py-2 rounded-lg cursor-pointer">
                Salvar Snippet
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: NEW LINK */}
      {showNewLinkModal && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-[#0C0C0E] border border-white/[0.14] p-5 space-y-3.5 shadow-2xl text-xs">
            <div className="flex items-center justify-between border-b border-white/[0.07] pb-3">
              <h2 className="text-sm font-semibold text-white">Novo Link Rápido</h2>
              <button onClick={() => setShowNewLinkModal(false)} className="text-zinc-500 hover:text-white cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div>
              <label className="block text-zinc-400 mb-1">Nome *</label>
              <input
                value={lLabel}
                onChange={(e) => setLLabel(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#050505] border border-white/[0.12] text-white"
              />
            </div>
            <div>
              <label className="block text-zinc-400 mb-1">URL *</label>
              <input
                value={lUrl}
                onChange={(e) => setLUrl(e.target.value)}
                placeholder="https://..."
                className="w-full px-3 py-2 rounded-lg bg-[#050505] border border-white/[0.12] font-mono-code text-white"
              />
            </div>
            <div className="flex justify-end gap-2 pt-3 border-t border-white/[0.07]">
              <button onClick={() => setShowNewLinkModal(false)} className="px-3 py-2 text-zinc-400 hover:text-white cursor-pointer">
                Cancelar
              </button>
              <button onClick={handleCreateLink} className="btn-mono-primary px-4 py-2 rounded-lg cursor-pointer">
                Salvar Link
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
