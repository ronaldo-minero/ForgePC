import {
  Activity,
  Clapperboard,
  Cpu,
  Download,
  FileCode2,
  FolderOpen,
  Gamepad2,
  HardDrive,
  MemoryStick,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Settings,
  ShieldCheck,
  ShieldPlus,
  SlidersHorizontal,
  Sparkles,
  WandSparkles,
  type LucideIcon,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppsTab } from "./components/AppsTab";
import { CommandPalette, type PaletteCommand } from "./components/CommandPalette";
import { ConsoleDrawer } from "./components/ConsoleDrawer";
import { FilesTab } from "./components/FilesTab";
import {
  GamesTab,
  OPEN_AUTO_PROFILES_EVENT,
  OPEN_MEDAL_EVENT,
} from "./components/GamesTab";
import { IntroSplash } from "./components/IntroSplash";
import { OverviewTab } from "./components/OverviewTab";
import { PostFormatTab } from "./components/PostFormatTab";
import { SettingsTab } from "./components/SettingsTab";
import { Sidebar } from "./components/Sidebar";
import { SkillsTab } from "./components/SkillsTab";
import { StorageTab } from "./components/StorageTab";
import { TitleBar } from "./components/TitleBar";
import { TweaksTab } from "./components/TweaksTab";
import { UpdaterTab } from "./components/UpdaterTab";
import { VerifiedOptimizationsTab } from "./components/VerifiedOptimizationsTab";
import { DEFAULT_PROFILE } from "./data/defaultProfile";
import { normalizeGameAutoProfilesConfig } from "./data/gameAutoProfiles";
import { TAB_META, isTabId, normalizeTabOrder } from "./data/navigation";
import { TabOrderContext } from "./components/TabEyebrow";
import {
  evaluateBatteryAlerts,
  normalizeBatteryAlerts,
  type BatteryAlertMemoryMap,
} from "./lib/batteryAlerts";
import { PerfMonitorProvider } from "./lib/perfMonitorContext";
import {
  applyCustomFile,
  applyGameAction,
  applyGameProfileNow,
  applySelfUpdate,
  checkSelfUpdate,
  checkInstalledWinget,
  checkWingetUpgrades,
  createRestorePoint,
  dismissPendingGamePrompt,
  getAppVersion,
  getGameWatcherState,
  getHardwareInfo,
  getPeripheralBatteries,
  getPortablePaths,
  getWindowsUsername,
  installApp,
  loadProfileJson,
  openExternalUrl,
  openFolder,
  optimizeRamNow,
  relaunchAsAdmin,
  restoreActiveGameSession,
  runTweak,
  saveProfileJson,
  sendWindowsNotification,
  setGameWatcherPaused,
  subscribeGameWatcherState,
  subscribeHardwareChanged,
  subscribeTaskLogs,
  syncGameProfilesConfig,
  takePostUpdateVersion,
  upgradeWingetApp,
} from "./lib/tauriBridge";
import type {
  AppItem,
  BatteryAlertSettings,
  CustomFileTask,
  GameAutoProfilesConfig,
  GameGuide,
  GameModAction,
  GameWatcherState,
  HardwareInfo,
  PeripheralBatteries,
  PortablePaths,
  SelfUpdateInfo,
  TabId,
  TaskLogEvent,
  TweakDefinition,
  UserProfile,
  WingetUpgradeItem,
} from "./types";

interface ToastMessage {
  id: number;
  kind: "success" | "error" | "info";
  text: string;
}

export default function App() {
  const [showIntro, setShowIntro] = useState(true);
  const [windowsUsername, setWindowsUsername] = useState<string>("");
  const [appVersion, setAppVersion] = useState<string>("v1.6.0");
  const [selfUpdateInfo, setSelfUpdateInfo] = useState<SelfUpdateInfo | null>(null);
  const [activeTab, setActiveTab] = useState<TabId>("overview");
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [profile, setProfile] = useState<UserProfile>(DEFAULT_PROFILE);
  const [profileLoaded, setProfileLoaded] = useState(false);

  const [hardware, setHardware] = useState<HardwareInfo | null>(null);
  const [loadingHardware, setLoadingHardware] = useState(true);
  const [portablePaths, setPortablePaths] = useState<PortablePaths | null>(null);
  const [batteries, setBatteries] = useState<PeripheralBatteries>({
    mouse: null,
    headset: null,
    controller: null,
  });
  const [installedCheckedOnce, setInstalledCheckedOnce] = useState(false);

  const [selectedAppIds, setSelectedAppIds] = useState<Set<string>>(new Set());
  const [installedIds, setInstalledIds] = useState<Set<string>>(new Set());
  const [checkingInstalled, setCheckingInstalled] = useState(false);

  const [upgrades, setUpgrades] = useState<WingetUpgradeItem[]>([]);
  const [scanningUpgrades, setScanningUpgrades] = useState(false);
  const [hasScannedUpgrades, setHasScannedUpgrades] = useState(false);

  const [isBusy, setIsBusy] = useState(false);
  const [activeTaskLabel, setActiveTaskLabel] = useState<string | null>(null);
  const [progressText, setProgressText] = useState<string | null>(null);
  const [logs, setLogs] = useState<TaskLogEvent[]>([]);
  const [toast, setToast] = useState<ToastMessage | null>(null);

  const pushToast = useCallback((kind: ToastMessage["kind"], text: string) => {
    const id = Date.now();
    setToast({ id, kind, text });
    setTimeout(() => {
      setToast((cur) => (cur?.id === id ? null : cur));
    }, 4200);
  }, []);

  // Aviso único (após a splash) quando este processo foi iniciado pelo auto-updater
  const [postUpdateFrom, setPostUpdateFrom] = useState<string | null>(null);
  const [postUpdateChecked, setPostUpdateChecked] = useState(false);
  useEffect(() => {
    takePostUpdateVersion()
      .then(setPostUpdateFrom)
      .catch(() => {})
      .finally(() => setPostUpdateChecked(true));
  }, []);
  useEffect(() => {
    if (showIntro || !postUpdateFrom) return;
    pushToast("success", `ForgePC atualizado com sucesso (antes: ${postUpdateFrom}).`);
    setPostUpdateFrom(null);
  }, [showIntro, postUpdateFrom, pushToast]);

  // Abertura completa só na 1ª vez do dia, na 1ª execução (onboarding) e logo após uma atualização.
  // Decidida uma única vez, quando perfil e checagem pós-update estão prontos.
  const splashReady = profileLoaded && postUpdateChecked;
  const fullIntroRef = useRef<boolean | null>(null);
  const todayKey = new Date().toLocaleDateString("sv-SE");
  if (splashReady && fullIntroRef.current === null) {
    fullIntroRef.current =
      !profile.onboardingDone || !!postUpdateFrom || profile.lastFullIntroDate !== todayKey;
  }

  // Se a checagem de atualização só terminar depois da splash, atualiza em segundo plano (continua obrigatória).
  const updateAttemptedRef = useRef(false);
  useEffect(() => {
    if (showIntro || updateAttemptedRef.current || !selfUpdateInfo?.updateAvailable) return;
    updateAttemptedRef.current = true;
    pushToast("info", `Baixando ForgePC ${selfUpdateInfo.latestVersion} em segundo plano…`);
    applySelfUpdate()
      .then((res) => {
        if (!res.ok) pushToast("error", res.message);
      })
      .catch((e) => pushToast("error", String(e)));
  }, [showIntro, selfUpdateInfo, pushToast]);

  // Troca de aba lembrada no perfil (restaurada na próxima abertura)
  const selectTab = useCallback((tab: TabId) => {
    setActiveTab(tab);
    setProfile((prev) => (prev.lastTab === tab ? prev : { ...prev, lastTab: tab }));
  }, []);
  const restoredTabRef = useRef(false);
  useEffect(() => {
    if (!profileLoaded || restoredTabRef.current) return;
    restoredTabRef.current = true;
    if (isTabId(profile.lastTab)) setActiveTab(profile.lastTab);
  }, [profileLoaded, profile.lastTab]);

  // Ordem das abas escolhida pelo usuário (Configurações → Interface)
  const tabOrder = useMemo(() => normalizeTabOrder(profile.tabOrder), [profile.tabOrder]);
  const changeTabOrder = useCallback((order: TabId[] | null) => {
    setProfile((prev) => ({ ...prev, tabOrder: order }));
  }, []);

  // Notificações do Windows para bateria dos periféricos (Configurações → Notificações)
  const batteryAlerts = useMemo(
    () => normalizeBatteryAlerts(profile.batteryAlerts),
    [profile.batteryAlerts]
  );
  const changeBatteryAlerts = useCallback((next: BatteryAlertSettings) => {
    setProfile((prev) => ({ ...prev, batteryAlerts: next }));
  }, []);
  const batteryAlertsEnabledRef = useRef(batteryAlerts.enabled);
  batteryAlertsEnabledRef.current = batteryAlerts.enabled;

  // Auto-Perfis por Jogo (Process Watcher Passivo / Anti-Cheat Safe)
  const gameAutoProfiles = useMemo(
    () => normalizeGameAutoProfilesConfig(profile.gameAutoProfiles),
    [profile.gameAutoProfiles]
  );
  const changeGameAutoProfiles = useCallback((next: GameAutoProfilesConfig) => {
    setProfile((prev) => ({ ...prev, gameAutoProfiles: next }));
  }, []);
  const [gameWatcherState, setGameWatcherState] = useState<GameWatcherState>({
    watcherRunning: false,
    pausedForSession: false,
    enabled: false,
    activationMode: "ask",
    activeSession: null,
    pendingPrompt: null,
    runningMatchedProfileId: null,
    runningMatchedProcess: null,
  });

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    getGameWatcherState()
      .then(setGameWatcherState)
      .catch(() => {});
    subscribeGameWatcherState((st) => setGameWatcherState(st)).then((fn) => {
      unlisten = fn;
    });
    return () => {
      if (unlisten) unlisten();
    };
  }, []);

  useEffect(() => {
    if (!profileLoaded) return;
    syncGameProfilesConfig(gameAutoProfiles)
      .then(setGameWatcherState)
      .catch(() => {});
  }, [profileLoaded, gameAutoProfiles]);

  const openGameAutoProfiles = useCallback(() => {
    sessionStorage.setItem(OPEN_AUTO_PROFILES_EVENT, "1");
    selectTab("games");
    window.dispatchEvent(new Event(OPEN_AUTO_PROFILES_EVENT));
  }, [selectTab]);

  const handleRestoreGameSessionGlobal = useCallback(async () => {
    try {
      const res = await restoreActiveGameSession();
      pushToast(res.ok ? "success" : "error", res.message);
    } catch (e) {
      pushToast("error", String(e));
    }
  }, [pushToast]);

  const handleApplyPendingGamePrompt = useCallback(
    async (profileId: string) => {
      try {
        const res = await applyGameProfileNow(profileId);
        pushToast(res.ok ? "success" : "error", res.message);
      } catch (e) {
        pushToast("error", String(e));
      }
    },
    [pushToast]
  );

  const handleDismissPendingGamePrompt = useCallback(
    async (profileId: string) => {
      try {
        const next = await dismissPendingGamePrompt(profileId);
        setGameWatcherState(next);
        pushToast("info", "Perfil ignorado para esta execução do jogo.");
      } catch (e) {
        pushToast("error", String(e));
      }
    },
    [pushToast]
  );

  const handleToggleGameWatcherPause = useCallback(async () => {
    try {
      const next = await setGameWatcherPaused(!gameWatcherState.pausedForSession);
      setGameWatcherState(next);
      pushToast(
        "info",
        next.pausedForSession
          ? "Auto-Perfis pausado para esta sessão."
          : "Auto-Perfis retomado."
      );
    } catch (e) {
      pushToast("error", String(e));
    }
  }, [gameWatcherState.pausedForSession, pushToast]);

  // Atalhos globais: Ctrl+K abre a paleta, Ctrl+1…9 troca de aba (na ordem da barra lateral)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (showIntro || !(e.ctrlKey || e.metaKey) || e.altKey) return;
      if (e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((o) => !o);
        return;
      }
      const n = Number(e.key);
      if (Number.isInteger(n) && n >= 1 && n <= Math.min(9, tabOrder.length)) {
        e.preventDefault();
        setPaletteOpen(false);
        selectTab(tabOrder[n - 1]);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [showIntro, selectTab, tabOrder]);

  const appendLocalLog = useCallback(
    (level: TaskLogEvent["level"], source: string, message: string) => {
      const now = new Date();
      const timestamp = now.toTimeString().slice(0, 8);
      setLogs((prev) => [...prev.slice(-300), { timestamp, level, source, message }]);
    },
    []
  );

  // Subscribe to backend real-time logs
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    subscribeTaskLogs((ev) => {
      setLogs((prev) => [...prev.slice(-300), ev]);
    }).then((fn) => {
      unlisten = fn;
    });
    return () => {
      if (unlisten) unlisten();
    };
  }, []);

  // Load portable paths, saved profile, and scan hardware on startup (supports silent hot-plug refresh)
  const scanHardwareNow = useCallback(
    async (silent = false) => {
      if (!silent) setLoadingHardware(true);
      try {
        const info = await getHardwareInfo();
        setHardware(info);
        appendLocalLog(
          silent ? "info" : "success",
          "Hardware",
          silent
            ? `Dispositivo alterado: ${info.peripherals.length} periférico(s) · ${info.disks.length} disco(s) detectados`
            : `PC detectado: ${info.cpuName} | ${info.gpus[0]?.name ?? "GPU"} | ${info.ramTotalGb} GB RAM`
        );
      } catch (e) {
        if (!silent) {
          appendLocalLog("error", "Hardware", `Falha ao ler hardware: ${String(e)}`);
        }
      } finally {
        if (!silent) setLoadingHardware(false);
      }
    },
    [appendLocalLog]
  );

  const refreshInstalledWinget = useCallback(async () => {
    setCheckingInstalled(true);
    try {
      const ids = await checkInstalledWinget();
      setInstalledIds(new Set(ids));
      appendLocalLog("info", "Winget", `${ids.length} pacotes detectados instalados neste PC.`);
    } catch (e) {
      appendLocalLog("warn", "Winget", `Não foi possível listar instalados: ${String(e)}`);
    } finally {
      setCheckingInstalled(false);
      setInstalledCheckedOnce(true);
    }
  }, [appendLocalLog]);

  // One battery scan at a time; a request that arrives mid-scan (plug event, click, timer)
  // queues exactly one fresh scan after it, so a device that just appeared is never missed.
  const batteryScanRef = useRef<{ running: boolean; again: boolean }>({ running: false, again: false });
  const refreshBatteries = useCallback(async () => {
    const state = batteryScanRef.current;
    if (state.running) {
      state.again = true;
      return;
    }
    state.running = true;
    try {
      do {
        state.again = false;
        try {
          const info = await getPeripheralBatteries();
          setBatteries(info);
        } catch {
          // Ignore if no wireless peripheral battery endpoint is available
        }
      } while (state.again);
    } finally {
      state.running = false;
    }
  }, []);

  useEffect(() => {
    refreshBatteries();
    const visibleTimer = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        refreshBatteries();
      }
    }, 12_000);
    // Quando minimizado (ex.: durante um jogo), continua checando a cada 45s se os alertas estiverem ativos
    const bgTimer = window.setInterval(() => {
      if (document.visibilityState !== "visible" && batteryAlertsEnabledRef.current) {
        refreshBatteries();
      }
    }, 45_000);
    const onVis = () => {
      if (document.visibilityState === "visible") {
        refreshBatteries();
      }
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      window.clearInterval(visibleTimer);
      window.clearInterval(bgTimer);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [refreshBatteries]);

  // Avalia níveis de bateria e dispara notificações nativas do Windows (com histerese anti-spam)
  const batteryAlertMemRef = useRef<BatteryAlertMemoryMap>({});
  const prevAlertThresholdRef = useRef<number>(batteryAlerts.lowThreshold);
  useEffect(() => {
    if (!profileLoaded) return;
    if (prevAlertThresholdRef.current !== batteryAlerts.lowThreshold) {
      prevAlertThresholdRef.current = batteryAlerts.lowThreshold;
      for (const mem of Object.values(batteryAlertMemRef.current)) {
        if (mem) mem.lowNotified = false;
      }
    }
    const alerts = evaluateBatteryAlerts(batteries, batteryAlerts, batteryAlertMemRef.current);
    for (const alert of alerts) {
      void sendWindowsNotification(alert.title, alert.body, {
        silent: alert.silent,
        tag: alert.tag,
      });
    }
  }, [batteries, batteryAlerts, profileLoaded]);

  // Automatic real-time Plug & Play detection (USB / Bluetooth / Controller / Headset / Disk)
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    subscribeHardwareChanged(() => {
      refreshBatteries();
      scanHardwareNow(true);
    }).then((fn) => {
      unlisten = fn;
    });
    return () => {
      if (unlisten) unlisten();
    };
  }, [refreshBatteries, scanHardwareNow]);

  useEffect(() => {
    getAppVersion()
      .then((v) => {
        if (v && v.trim()) setAppVersion(v.trim());
      })
      .catch(() => {});

    getWindowsUsername()
      .then((name) => {
        if (name && name.trim()) setWindowsUsername(name.trim());
      })
      .catch(() => {});

    (async () => {
      try {
        const paths = await getPortablePaths();
        setPortablePaths(paths);
        const raw = await loadProfileJson();
        if (raw) {
          const parsed = JSON.parse(raw) as UserProfile;
          if (
            parsed &&
            parsed.version >= DEFAULT_PROFILE.version &&
            Array.isArray(parsed.apps) &&
            Array.isArray(parsed.games)
          ) {
            // Perfis salvos antes do preset padrão do Medal existir também ganham o preset
            setProfile({ ...parsed, medalPreset: parsed.medalPreset ?? DEFAULT_PROFILE.medalPreset });
          } else {
            // Upgrade old v1 starter profile cleanly to personalized v2 catalog
            await saveProfileJson(JSON.stringify(DEFAULT_PROFILE, null, 2));
          }
        } else {
          // First run: persist default profile next to .exe automatically!
          await saveProfileJson(JSON.stringify(DEFAULT_PROFILE, null, 2));
        }
      } catch (e) {
        appendLocalLog("warn", "Perfil", `Usando perfil padrão (${String(e)})`);
      } finally {
        setProfileLoaded(true);
      }
    })();

    scanHardwareNow();
    refreshInstalledWinget();
  }, [scanHardwareNow, refreshInstalledWinget, appendLocalLog]);

  // Auto-save profile changes to ForgePC_Data/profile.json
  useEffect(() => {
    if (!profileLoaded) return;
    const timer = setTimeout(() => {
      saveProfileJson(JSON.stringify(profile, null, 2)).catch(() => {});
    }, 350);
    return () => clearTimeout(timer);
  }, [profile, profileLoaded]);

  // --- Handlers ---

  const handleInstallSingleApp = async (item: AppItem) => {
    setIsBusy(true);
    setActiveTaskLabel(`Instalando ${item.name}...`);
    setProgressText("1/1");
    try {
      const res = await installApp(item, profile.customInstallDir ?? null);
      pushToast(res.ok ? "success" : "error", res.message);
      if (res.ok) {
        await refreshInstalledWinget();
      }
    } finally {
      setIsBusy(false);
      setActiveTaskLabel(null);
      setProgressText(null);
    }
  };

  const handleInstallSelectedApps = async () => {
    const queue = profile.apps.filter((a) => selectedAppIds.has(a.id));
    if (queue.length === 0) return;

    setIsBusy(true);
    let okCount = 0;
    const failedIds = new Set<string>();
    try {
      for (let i = 0; i < queue.length; i++) {
        const appItem = queue[i];
        setActiveTaskLabel(`Instalando ${appItem.name}...`);
        setProgressText(`${i + 1}/${queue.length}`);
        if (appItem.sourceType === "url_page" && appItem.directUrl) {
          await openExternalUrl(appItem.directUrl);
          okCount++;
          continue;
        }
        const res = await installApp(appItem, profile.customInstallDir ?? null);
        if (res.ok) {
          okCount++;
        } else {
          failedIds.add(appItem.id);
        }
      }
      await refreshInstalledWinget();
      if (failedIds.size === 0) {
        pushToast("success", `Fila concluída: ${okCount}/${queue.length} aplicativos instalados!`);
      } else {
        pushToast(
          "error",
          `Fila concluída: ${okCount}/${queue.length} ok, ${failedIds.size} falha(s). Veja o Console.`
        );
      }
      setSelectedAppIds(failedIds);
    } finally {
      setIsBusy(false);
      setActiveTaskLabel(null);
      setProgressText(null);
    }
  };

  const handleRunPreset = (preset: "essential" | "gamer" | "dev") => {
    const map: Record<typeof preset, string[]> = {
      essential: ["brave", "discord", "vencord", "winrar", "google-drive", "spotify", "vcredist"],
      gamer: ["steam", "epic", "fivem", "rockstar", "ea-app", "curseforge", "medal", "discord", "vencord", "vcredist"],
      dev: [
        "antigravity",
        "vscode",
        "git",
        "github-desktop",
        "nodejs",
        "mysql-server",
        "mysql-workbench",
        "heidisql",
        "xampp",
      ],
    };
    const next = new Set(map[preset]);
    // Also auto-include matching hardware drivers if present in apps list!
    if (hardware) {
      const hwVendors = new Set([
        ...hardware.gpus.map((g) => g.vendor.toUpperCase()),
        ...hardware.peripherals.map((p) => p.brand.toUpperCase()),
      ]);
      profile.apps.forEach((a) => {
        if (a.hardwareMatch && hwVendors.has(a.hardwareMatch.toUpperCase())) {
          next.add(a.id);
        }
      });
    }
    setSelectedAppIds(next);
    selectTab("apps");
    pushToast("info", `${next.size} apps do perfil selecionados (+ drivers do seu hardware).`);
  };

  const handleRunGameAction = async (game: GameGuide, action: GameModAction) => {
    setIsBusy(true);
    setActiveTaskLabel(`${game.name}: ${action.name}...`);
    setProgressText("1/1");
    try {
      const res = await applyGameAction(game.name, game.gameFolder, action);
      pushToast(res.ok ? "success" : "error", res.message);
    } finally {
      setIsBusy(false);
      setActiveTaskLabel(null);
      setProgressText(null);
    }
  };

  const handleRunFileTask = async (task: CustomFileTask) => {
    setIsBusy(true);
    setActiveTaskLabel(`Aplicando ${task.name}...`);
    setProgressText("1/1");
    try {
      const res = await applyCustomFile(task);
      pushToast(res.ok ? "success" : "error", res.message);
    } finally {
      setIsBusy(false);
      setActiveTaskLabel(null);
      setProgressText(null);
    }
  };

  const handleRunTweak = async (tweak: TweakDefinition, revert: boolean) => {
    setIsBusy(true);
    setActiveTaskLabel(`${revert ? "Revertendo" : "Aplicando"}: ${tweak.name}...`);
    try {
      const res = await runTweak(tweak.id, revert);
      pushToast(res.ok ? "success" : "error", res.message);
      if (res.ok) {
        setProfile((prev) => {
          const set = new Set(prev.appliedTweaks);
          if (revert) set.delete(tweak.id);
          else set.add(tweak.id);
          return { ...prev, appliedTweaks: Array.from(set) };
        });
      }
    } finally {
      setIsBusy(false);
      setActiveTaskLabel(null);
    }
  };

  const handleApplyAllSafeTweaks = async (safeList: TweakDefinition[]) => {
    if (safeList.length === 0) return;
    setIsBusy(true);
    let okCount = 0;
    try {
      for (let i = 0; i < safeList.length; i++) {
        const t = safeList[i];
        setActiveTaskLabel(`Otimizando: ${t.name}...`);
        setProgressText(`${i + 1}/${safeList.length}`);
        const res = await runTweak(t.id, false);
        if (res.ok) {
          okCount++;
          setProfile((prev) => ({
            ...prev,
            appliedTweaks: Array.from(new Set([...prev.appliedTweaks, t.id])),
          }));
        }
      }
      pushToast("success", `${okCount}/${safeList.length} ajustes recomendados aplicados!`);
    } finally {
      setIsBusy(false);
      setActiveTaskLabel(null);
      setProgressText(null);
    }
  };

  const handleCreateRestorePoint = async () => {
    setIsBusy(true);
    setActiveTaskLabel("Criando Ponto de Restauração do Windows...");
    try {
      const res = await createRestorePoint();
      pushToast(res.ok ? "success" : "error", res.message);
    } finally {
      setIsBusy(false);
      setActiveTaskLabel(null);
    }
  };

  const handleScanUpgrades = async () => {
    setScanningUpgrades(true);
    try {
      const list = await checkWingetUpgrades();
      setUpgrades(list);
      setHasScannedUpgrades(true);
      appendLocalLog("info", "Atualizador", `${list.length} atualizações disponíveis encontradas.`);
    } catch (e) {
      pushToast("error", `Erro ao buscar atualizações: ${String(e)}`);
    } finally {
      setScanningUpgrades(false);
    }
  };

  const handleUpgradeOne = async (item: WingetUpgradeItem) => {
    setIsBusy(true);
    setActiveTaskLabel(`Atualizando ${item.name}...`);
    try {
      const res = await upgradeWingetApp(item.id);
      pushToast(res.ok ? "success" : "error", res.message);
      if (res.ok) {
        setUpgrades((prev) => prev.filter((u) => u.id !== item.id));
      }
    } finally {
      setIsBusy(false);
      setActiveTaskLabel(null);
    }
  };

  const handleUpgradeAll = async () => {
    setIsBusy(true);
    setActiveTaskLabel("Atualizando todos os aplicativos via winget...");
    try {
      const res = await upgradeWingetApp();
      pushToast(res.ok ? "success" : "error", res.message);
      await handleScanUpgrades();
    } finally {
      setIsBusy(false);
      setActiveTaskLabel(null);
    }
  };

  const handleFinishIntro = useCallback(() => {
    setShowIntro(false);
    if (fullIntroRef.current) {
      setProfile((prev) =>
        prev.lastFullIntroDate === todayKey ? prev : { ...prev, lastFullIntroDate: todayKey }
      );
    }
  }, [todayKey]);

  const runRamOptimize = useCallback(async () => {
    pushToast("info", "Otimizando memória RAM…");
    try {
      const r = await optimizeRamNow(false);
      pushToast(r.ok ? "success" : "error", r.ok ? `RAM otimizada: ${Math.round(r.freedMb)} MB liberados.` : r.message);
    } catch (e) {
      pushToast("error", String(e));
    }
  }, [pushToast]);

  // Comandos da paleta (Ctrl+K)
  const paletteCommands = useMemo<PaletteCommand[]>(() => {
    const tabIcons: Record<TabId, LucideIcon> = {
      overview: Cpu,
      postformat: WandSparkles,
      storage: HardDrive,
      apps: Download,
      games: Gamepad2,
      files: FileCode2,
      skills: Sparkles,
      tweaks: SlidersHorizontal,
      verified: ShieldCheck,
      updater: RefreshCw,
      settings: Settings,
    };
    const nav: PaletteCommand[] = tabOrder.map((tab, i) => ({
      id: `tab-${tab}`,
      group: "Ir para",
      label: TAB_META[tab].label,
      hint: TAB_META[tab].hint,
      keywords: TAB_META[tab].keywords,
      icon: tabIcons[tab],
      shortcut: i < 9 ? `Ctrl+${i + 1}` : undefined,
      run: () => selectTab(tab),
    }));
    const actions: PaletteCommand[] = [
      {
        id: "act-auto-profiles",
        group: "Ações",
        label: "Abrir Auto-Perfis de Jogos",
        hint: "Detector passivo ao abrir jogos (VALORANT, FiveM e personalizados)",
        keywords: "auto perfil jogo detectar valorant fivem resolucao energia vanguard watcher",
        icon: Activity,
        run: () => openGameAutoProfiles(),
      },
      ...(gameAutoProfiles.enabled
        ? [
            {
              id: "act-auto-profiles-pause",
              group: "Ações" as const,
              label: gameWatcherState.pausedForSession
                ? "Retomar Auto-Perfis de Jogos"
                : "Pausar Auto-Perfis nesta sessão",
              hint: gameWatcherState.pausedForSession
                ? "Volta a detectar jogos configurados"
                : "Pausa temporariamente sem apagar sua configuração",
              keywords: "pausar retomar auto perfil jogo watcher desligar",
              icon: gameWatcherState.pausedForSession ? Play : Pause,
              run: () => void handleToggleGameWatcherPause(),
            },
          ]
        : []),
      ...(gameWatcherState.activeSession
        ? [
            {
              id: "act-auto-profiles-restore",
              group: "Ações" as const,
              label: `Restaurar perfil ativo (${gameWatcherState.activeSession.profileName})`,
              hint: "Volta resolução e plano de energia anteriores agora",
              keywords: "restaurar resolucao perfil ativo jogo voltar monitor",
              icon: RotateCcw,
              run: () => void handleRestoreGameSessionGlobal(),
            },
          ]
        : []),
      {
        id: "act-medal",
        group: "Ações",
        label: "Configurar Medal.tv",
        hint: "Tecla de clipar, duração, microfone, faixas de áudio e qualidade",
        keywords: "medal clipe clipar gravar replay microfone mic audio faixas discord rpc bitrate codec",
        icon: Clapperboard,
        run: () => {
          sessionStorage.setItem(OPEN_MEDAL_EVENT, "1");
          selectTab("games");
          window.dispatchEvent(new Event(OPEN_MEDAL_EVENT));
        },
      },
      {
        id: "act-ram",
        group: "Ações",
        label: "Otimizar memória RAM agora",
        hint: "Libera memória de processos em segundo plano",
        keywords: "ram memoria limpar liberar otimizar lento",
        icon: MemoryStick,
        run: () => void runRamOptimize(),
      },
      {
        id: "act-restore",
        group: "Ações",
        label: "Criar ponto de restauração",
        hint: "Recomendado antes de aplicar tweaks (requer Admin)",
        keywords: "ponto restauracao backup seguranca windows",
        icon: ShieldPlus,
        run: () => {
          pushToast("info", "Criando ponto de restauração…");
          createRestorePoint()
            .then((r) => pushToast(r.ok ? "success" : "error", r.message))
            .catch((e) => pushToast("error", String(e)));
        },
      },
      {
        id: "act-rescan",
        group: "Ações",
        label: "Reescanear hardware",
        hint: "Atualiza CPU, GPU, discos e periféricos",
        keywords: "reescanear hardware detectar atualizar periferico",
        icon: Cpu,
        run: () => {
          selectTab("overview");
          void scanHardwareNow(false);
        },
      },
      {
        id: "act-check-update",
        group: "Ações",
        label: "Procurar atualização do ForgePC",
        hint: "Consulta a última versão no GitHub",
        keywords: "atualizar update versao forgepc nova",
        icon: RefreshCw,
        run: () => {
          pushToast("info", "Procurando atualização…");
          checkSelfUpdate()
            .then((info) => {
              setSelfUpdateInfo(info);
              if (!info.updateAvailable) pushToast("success", info.statusMessage);
              // Com versão nova, o efeito de atualização em segundo plano assume.
            })
            .catch((e) => pushToast("error", String(e)));
        },
      },
      {
        id: "act-data-folder",
        group: "Ações",
        label: "Abrir pasta ForgePC_Data",
        hint: "Perfil, downloads, backups e plugins",
        keywords: "pasta dados portatil perfil downloads backups",
        icon: FolderOpen,
        run: () => {
          if (portablePaths?.dataDir) void openFolder(portablePaths.dataDir, true);
        },
      },
    ];
    if (!(hardware?.isAdmin ?? false)) {
      actions.push({
        id: "act-admin",
        group: "Ações",
        label: "Reabrir como Administrador",
        hint: "Necessário para drivers, DNS e alguns tweaks",
        keywords: "admin administrador elevar uac permissao",
        icon: ShieldCheck,
        run: () => void relaunchAsAdmin(),
      });
    }
    return [...nav, ...actions];
  }, [
    selectTab,
    tabOrder,
    runRamOptimize,
    pushToast,
    scanHardwareNow,
    portablePaths,
    hardware?.isAdmin,
    openGameAutoProfiles,
    gameAutoProfiles.enabled,
    gameWatcherState.pausedForSession,
    gameWatcherState.activeSession,
    handleToggleGameWatcherPause,
    handleRestoreGameSessionGlobal,
  ]);

  const bootProgress =
    15 +
    (profileLoaded ? 25 : 0) +
    (!loadingHardware ? 35 : 0) +
    (installedCheckedOnce ? 25 : 0);

  const bootStatusText = !profileLoaded
    ? "Carregando perfil e configurações..."
    : loadingHardware
      ? "Escaneando hardware e periféricos..."
      : !installedCheckedOnce
        ? "Verificando aplicativos instalados..."
        : "Tudo carregado!";

  return (
    <div
      className={`h-screen w-screen flex flex-col bg-[#050505] text-zinc-100 overflow-hidden border border-white/[0.09] ${
        showIntro ? "" : "app-reveal"
      }`}
    >
      {showIntro && !splashReady && <div className="fixed inset-0 z-50 bg-[#050505]" />}
      {showIntro && splashReady && (
        <IntroSplash
          quick={!fullIntroRef.current}
          onUpdateAttempted={() => {
            updateAttemptedRef.current = true;
          }}
          username={windowsUsername}
          appVersion={appVersion}
          bootProgress={bootProgress}
          bootStatusText={bootStatusText}
          needsOnboarding={profileLoaded ? !profile.onboardingDone : true}
          onCompleteOnboarding={() => {
            setProfile((prev) => ({ ...prev, onboardingDone: true }));
          }}
          onUpdateChecked={setSelfUpdateInfo}
          onFinish={handleFinishIntro}
        />
      )}
      <TitleBar
        isAdmin={hardware?.isAdmin ?? false}
        appVersion={appVersion}
        activeTaskLabel={activeTaskLabel}
        batteries={batteries}
        onRefreshBatteries={refreshBatteries}
        gameWatcherState={gameWatcherState}
        onOpenGameProfiles={openGameAutoProfiles}
        onRestoreGameSession={() => void handleRestoreGameSessionGlobal()}
      />

      <PerfMonitorProvider>
      <TabOrderContext.Provider value={tabOrder}>
      <div className="flex-1 flex min-h-0 overflow-hidden">
        <Sidebar
          order={tabOrder}
          activeTab={activeTab}
          onSelectTab={selectTab}
          onOpenPalette={() => setPaletteOpen(true)}
          hardware={hardware}
          selectedAppsCount={selectedAppIds.size}
          gamesCount={profile.games.length}
          upgradesCount={upgrades.length}
        />

        <main className="flex-1 min-w-0 overflow-y-auto px-7 py-6 bg-obsidian-grid">
          {activeTab === "overview" && (
            <OverviewTab
              hardware={hardware}
              loadingHardware={loadingHardware}
              onRescanHardware={() => scanHardwareNow(false)}
              onInstallApp={handleInstallSingleApp}
              onRunPreset={handleRunPreset}
              onOpenPostFormat={() => selectTab("postformat")}
              installedIds={installedIds}
              isBusy={isBusy}
            />
          )}

          {activeTab === "postformat" && (
            <PostFormatTab
              hardware={hardware}
              apps={profile.apps}
              customFiles={profile.customFiles}
              medalPreset={profile.medalPreset ?? null}
              customInstallDir={profile.customInstallDir ?? null}
              installedIds={installedIds}
              isAdmin={hardware?.isAdmin ?? false}
              isBusy={isBusy}
              onChangeInstallDir={(dir) => {
                setProfile((prev) => ({ ...prev, customInstallDir: dir }));
                pushToast(
                  "info",
                  dir
                    ? `Pasta de instalação definida: ${dir}`
                    : "Pasta de instalação restaurada para o padrão do Windows."
                );
              }}
              onRefreshInstalled={refreshInstalledWinget}
              onMarkTweaksApplied={(ids) => {
                setProfile((prev) => ({
                  ...prev,
                  appliedTweaks: Array.from(new Set([...prev.appliedTweaks, ...ids])),
                }));
              }}
              onNotify={pushToast}
            />
          )}

          {activeTab === "storage" && <StorageTab onNotify={pushToast} />}

          {activeTab === "apps" && (
            <AppsTab
              apps={profile.apps}
              hardware={hardware}
              customInstallDir={profile.customInstallDir ?? null}
              selectedAppIds={selectedAppIds}
              installedIds={installedIds}
              checkingInstalled={checkingInstalled}
              isBusy={isBusy}
              onChangeInstallDir={(dir) => {
                setProfile((prev) => ({ ...prev, customInstallDir: dir }));
                pushToast(
                  "info",
                  dir
                    ? `Pasta de instalação definida: ${dir}`
                    : "Pasta de instalação restaurada para o padrão do Windows."
                );
              }}
              onToggleSelect={(id) =>
                setSelectedAppIds((prev) => {
                  const next = new Set(prev);
                  if (next.has(id)) next.delete(id);
                  else next.add(id);
                  return next;
                })
              }
              onClearSelection={() => setSelectedAppIds(new Set())}
              onInstallSingle={handleInstallSingleApp}
              onInstallSelected={handleInstallSelectedApps}
              onRefreshInstalled={refreshInstalledWinget}
              onAddApp={(item) => {
                setProfile((prev) => ({ ...prev, apps: [item, ...prev.apps] }));
                pushToast("success", `${item.name} adicionado ao seu perfil!`);
              }}
              onDeleteApp={(id) => {
                setProfile((prev) => ({
                  ...prev,
                  apps: prev.apps.filter((a) => a.id !== id),
                }));
                setSelectedAppIds((prev) => {
                  const next = new Set(prev);
                  next.delete(id);
                  return next;
                });
              }}
            />
          )}

          {activeTab === "games" && (
            <GamesTab
              games={profile.games}
              detectedGpu={hardware?.gpus?.[0]?.name ?? null}
              isBusy={isBusy}
              onUpdateGames={(nextGames) =>
                setProfile((prev) => ({ ...prev, games: nextGames }))
              }
              onRunGameAction={handleRunGameAction}
              onOpenSettings={() => selectTab("settings")}
              onNotify={pushToast}
              medalPreset={profile.medalPreset ?? null}
              onSaveMedalPreset={(preset) => setProfile((prev) => ({ ...prev, medalPreset: preset }))}
              gameAutoProfiles={gameAutoProfiles}
              gameWatcherState={gameWatcherState}
              onChangeGameAutoProfiles={changeGameAutoProfiles}
              onChangeGameWatcherState={setGameWatcherState}
            />
          )}

          {activeTab === "files" && (
            <FilesTab
              files={profile.customFiles}
              isBusy={isBusy}
              onRunFileTask={handleRunFileTask}
              onUpdateFiles={(nextFiles) =>
                setProfile((prev) => ({ ...prev, customFiles: nextFiles }))
              }
              onNotify={pushToast}
            />
          )}

          {activeTab === "skills" && (
            <SkillsTab isBusy={isBusy} onNotify={pushToast} />
          )}

          {activeTab === "tweaks" && (
            <TweaksTab
              appliedTweaks={profile.appliedTweaks}
              hardware={hardware}
              isAdmin={hardware?.isAdmin ?? false}
              isBusy={isBusy}
              onRunTweak={handleRunTweak}
              onCreateRestorePoint={handleCreateRestorePoint}
              onApplyAllSafe={handleApplyAllSafeTweaks}
              onNotify={pushToast}
            />
          )}

          {activeTab === "verified" && (
            <VerifiedOptimizationsTab
              hardware={hardware}
              isAdmin={hardware?.isAdmin ?? false}
              isBusy={isBusy}
              onCreateRestorePoint={handleCreateRestorePoint}
              onNotify={pushToast}
            />
          )}

          {activeTab === "updater" && (
            <UpdaterTab
              appVersion={appVersion}
              isAdmin={hardware?.isAdmin ?? false}
              selfUpdate={selfUpdateInfo}
              onSelfUpdateInfo={setSelfUpdateInfo}
              upgrades={upgrades}
              scanning={scanningUpgrades}
              hasScanned={hasScannedUpgrades}
              isBusy={isBusy}
              onScan={handleScanUpgrades}
              onUpgradeOne={handleUpgradeOne}
              onUpgradeAll={handleUpgradeAll}
              onNotify={pushToast}
            />
          )}

          {activeTab === "settings" && (
            <SettingsTab
              onNotify={pushToast}
              tabOrder={tabOrder}
              onChangeTabOrder={changeTabOrder}
              batteryAlerts={batteryAlerts}
              onChangeBatteryAlerts={changeBatteryAlerts}
              batteries={batteries}
              portablePaths={portablePaths}
              appVersion={appVersion}
            />
          )}
        </main>
      </div>
      </TabOrderContext.Provider>
      </PerfMonitorProvider>

      <ConsoleDrawer
        logs={logs}
        isRunning={isBusy}
        activeTaskLabel={activeTaskLabel}
        progressText={progressText}
        onClear={() => setLogs([])}
      />

      <CommandPalette open={paletteOpen} commands={paletteCommands} onClose={() => setPaletteOpen(false)} />

      {/* Floating Game Detected Prompt ("Perguntar antes" — visível em qualquer aba) */}
      {gameWatcherState.pendingPrompt && !gameWatcherState.activeSession && !showIntro && (
        <div
          role="dialog"
          aria-label="Perfil de jogo detectado"
          className="fixed bottom-12 left-5 z-[56] w-[360px] max-w-[calc(100vw-2.5rem)] rounded-xl border border-white/25 bg-[#0C0C0F]/95 backdrop-blur-xl p-3.5 shadow-[0_16px_48px_rgba(0,0,0,0.9)] space-y-2.5 animate-view-enter"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="space-y-0.5 min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
                <span className="text-[10px] font-mono-code uppercase tracking-wider text-zinc-400">
                  Jogo detectado
                </span>
              </div>
              <div className="text-xs font-semibold text-white truncate">
                {gameWatcherState.pendingPrompt.profileName}{" "}
                <span className="font-mono-code font-normal text-zinc-500">
                  ({gameWatcherState.pendingPrompt.matchedProcess})
                </span>
              </div>
            </div>
            <button
              onClick={() => openGameAutoProfiles()}
              className="text-[11px] text-zinc-400 hover:text-white cursor-pointer shrink-0"
            >
              Configurar
            </button>
          </div>

          {gameWatcherState.pendingPrompt.actionsSummary.length > 0 && (
            <p className="text-[11.5px] text-zinc-300 leading-snug">
              {gameWatcherState.pendingPrompt.actionsSummary.join(" · ")}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
            <button
              onClick={() =>
                void handleApplyPendingGamePrompt(gameWatcherState.pendingPrompt!.profileId)
              }
              className="btn-mono-primary flex items-center gap-1 px-3 py-1.5 rounded-lg text-[11.5px] cursor-pointer"
            >
              <Play className="w-3 h-3 fill-current" />
              Aplicar
            </button>
            <button
              onClick={() =>
                void handleDismissPendingGamePrompt(gameWatcherState.pendingPrompt!.profileId)
              }
              className="btn-mono-secondary px-2.5 py-1.5 rounded-lg text-[11.5px] cursor-pointer"
            >
              Ignorar
            </button>
            <button
              onClick={() => void handleToggleGameWatcherPause()}
              className="btn-mono-secondary px-2.5 py-1.5 rounded-lg text-[11.5px] text-zinc-400 hover:text-white cursor-pointer"
            >
              Pausar hoje
            </button>
          </div>
        </div>
      )}

      {/* Monochrome Toast Notification (embaixo à direita: não cobre os botões do cabeçalho) */}
      {toast && !showIntro && (
        <div
          role="status"
          aria-live="polite"
          className={`fixed bottom-12 right-5 z-[55] max-w-sm px-4 py-2.5 rounded-xl border text-xs font-medium shadow-[0_12px_40px_rgba(0,0,0,0.85)] backdrop-blur-xl transition-all animate-view-enter ${
            toast.kind === "success"
              ? "bg-white text-black border-white font-semibold"
              : toast.kind === "error"
                ? "bg-[#121214] text-white border-white/40"
                : "bg-[#101012]/95 text-zinc-100 border-white/20"
          }`}
        >
          {toast.text}
        </div>
      )}
    </div>
  );
}
