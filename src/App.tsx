import { useCallback, useEffect, useState } from "react";
import { AppsTab } from "./components/AppsTab";
import { ConsoleDrawer } from "./components/ConsoleDrawer";
import { FilesTab } from "./components/FilesTab";
import { GamesTab } from "./components/GamesTab";
import { IntroSplash } from "./components/IntroSplash";
import { OverviewTab } from "./components/OverviewTab";
import { SettingsTab } from "./components/SettingsTab";
import { Sidebar } from "./components/Sidebar";
import { SkillsTab } from "./components/SkillsTab";
import { StorageTab } from "./components/StorageTab";
import { TitleBar } from "./components/TitleBar";
import { TweaksTab } from "./components/TweaksTab";
import { UpdaterTab } from "./components/UpdaterTab";
import { DEFAULT_PROFILE, TWEAKS_CATALOG } from "./data/defaultProfile";
import {
  applyCustomFile,
  applyGameAction,
  checkInstalledWinget,
  checkWingetUpgrades,
  createRestorePoint,
  getAppVersion,
  getHardwareInfo,
  getPeripheralBatteries,
  getPortablePaths,
  getWindowsUsername,
  installApp,
  loadProfileJson,
  openExternalUrl,
  runTweak,
  saveProfileJson,
  subscribeHardwareChanged,
  subscribeTaskLogs,
  takePostUpdateVersion,
  upgradeWingetApp,
} from "./lib/tauriBridge";
import type {
  AppItem,
  CustomFileTask,
  GameGuide,
  GameModAction,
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
  const [appVersion, setAppVersion] = useState<string>("v1.2.0");
  const [selfUpdateInfo, setSelfUpdateInfo] = useState<SelfUpdateInfo | null>(null);
  const [activeTab, setActiveTab] = useState<TabId>("overview");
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
  useEffect(() => {
    takePostUpdateVersion()
      .then(setPostUpdateFrom)
      .catch(() => {});
  }, []);
  useEffect(() => {
    if (showIntro || !postUpdateFrom) return;
    pushToast("success", `ForgePC atualizado com sucesso (antes: ${postUpdateFrom}).`);
    setPostUpdateFrom(null);
  }, [showIntro, postUpdateFrom, pushToast]);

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

  const refreshBatteries = useCallback(async () => {
    try {
      const info = await getPeripheralBatteries();
      setBatteries(info);
    } catch {
      // Ignore if no wireless peripheral battery endpoint is available
    }
  }, []);

  useEffect(() => {
    refreshBatteries();
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        refreshBatteries();
      }
    }, 12_000);
    const onVis = () => {
      if (document.visibilityState === "visible") {
        refreshBatteries();
      }
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [refreshBatteries]);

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
            setProfile(parsed);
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
    setActiveTab("apps");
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

  const handleApplyAllSafeTweaks = async () => {
    const safeList = TWEAKS_CATALOG.filter(
      (t) => t.risk === "Seguro" && (!t.needsAdmin || hardware?.isAdmin)
    );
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
      pushToast("success", `${okCount}/${safeList.length} otimizações seguras aplicadas!`);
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
  }, []);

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
    <div className="h-screen w-screen flex flex-col bg-[#050505] text-zinc-100 overflow-hidden border border-white/[0.09]">
      {showIntro && (
        <IntroSplash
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
        portablePaths={portablePaths}
        activeTaskLabel={activeTaskLabel}
        batteries={batteries}
        onRefreshBatteries={refreshBatteries}
      />

      <div className="flex-1 flex min-h-0 overflow-hidden">
        <Sidebar
          activeTab={activeTab}
          onSelectTab={setActiveTab}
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
              installedIds={installedIds}
              isBusy={isBusy}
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
              onOpenSettings={() => setActiveTab("settings")}
              onNotify={pushToast}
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

          {activeTab === "settings" && <SettingsTab onNotify={pushToast} />}
        </main>
      </div>

      <ConsoleDrawer
        logs={logs}
        isRunning={isBusy}
        activeTaskLabel={activeTaskLabel}
        progressText={progressText}
        onClear={() => setLogs([])}
      />

      {/* Monochrome Toast Notification */}
      {toast && (
        <div
          className={`fixed top-14 right-5 z-50 max-w-sm px-4 py-2.5 rounded-xl border text-xs font-medium shadow-[0_12px_40px_rgba(0,0,0,0.85)] backdrop-blur-xl transition-all animate-view-enter ${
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
