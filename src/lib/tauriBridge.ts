import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import type {
  ActiveDnsInfo,
  AppItem,
  CustomFileTask,
  DnsBenchResult,
  FivemCacheStatus,
  FivemGraphicsStatus,
  FivemKeybindsStatus,
  FivemPluginStatus,
  GameModAction,
  HardwareInfo,
  KeybindEntry,
  KsGraphicStatus,
  LivePerfSnapshot,
  MouseBatteryInfo,
  PeripheralBatteries,
  PluginDownloadProgress,
  PortablePaths,
  RamCleanResult,
  ReShadeConfig,
  ReShadeStatus,
  SelfUpdateInfo,
  SelfUpdateProgress,
  StartupItem,
  TaskLogEvent,
  TaskResult,
  ValorantDisplayStatus,
  WingetUpgradeItem,
} from "../types";

export const isTauriEnv = (): boolean =>
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export async function getFivemPluginStatus(): Promise<FivemPluginStatus> {
  if (!isTauriEnv()) {
    return {
      installed: false,
      source: "none",
      path: "C:\\ForgePC\\ForgePC_Data\\plugins\\fivem_pack.zip",
      pluginsDir: "C:\\ForgePC\\ForgePC_Data\\plugins",
      sizeMb: 0,
      entryCount: 0,
    };
  }
  return invoke<FivemPluginStatus>("get_fivem_plugin_status");
}

export async function installFivemPlugin(): Promise<TaskResult> {
  if (!isTauriEnv()) {
    return { ok: true, message: "[Preview] Plugin FiveM instalado." };
  }
  return invoke<TaskResult>("install_fivem_plugin");
}

export async function importFivemPluginDialog(): Promise<TaskResult | null> {
  if (!isTauriEnv()) return null;
  const selected = await openDialog({
    multiple: false,
    filters: [{ name: "Pacote FiveM ZIP", extensions: ["zip"] }],
    title: "Selecionar arquivo ks_graphic_v3.zip / fivem_pack.zip",
  });
  if (typeof selected !== "string") return null;
  return invoke<TaskResult>("import_fivem_plugin_file", { zipPath: selected });
}

export async function uninstallFivemPlugin(): Promise<TaskResult> {
  if (!isTauriEnv()) {
    return { ok: true, message: "[Preview] Plugin FiveM desinstalado." };
  }
  return invoke<TaskResult>("uninstall_fivem_plugin");
}

export async function subscribePluginDownloadProgress(
  handler: (ev: PluginDownloadProgress) => void
): Promise<UnlistenFn> {
  if (!isTauriEnv()) return () => {};
  return listen<PluginDownloadProgress>("plugin-download-progress", (e) => handler(e.payload));
}

export async function getAppVersion(): Promise<string> {
  if (!isTauriEnv()) return "v1.1.0";
  return invoke<string>("get_app_version");
}

export async function checkSelfUpdate(): Promise<SelfUpdateInfo> {
  if (!isTauriEnv()) {
    return {
      currentVersion: "v1.0.0",
      latestVersion: "v1.0.0",
      updateAvailable: false,
      releaseUrl: "https://github.com/ronaldo-minero/ForgePC/releases/latest",
      downloadUrl: null,
      assetSizeMb: 427,
      notes: "",
      statusMessage: "ForgePC v1.0.0 está atualizado.",
      checkedOk: true,
      usedGhCli: false,
    };
  }
  return invoke<SelfUpdateInfo>("check_self_update");
}

export async function applySelfUpdate(
  downloadUrl: string | null | undefined,
  latestVersion: string,
  expectedMb: number,
  useGhCli: boolean
): Promise<TaskResult> {
  if (!isTauriEnv()) {
    return { ok: true, message: `[Preview] Atualizando para ${latestVersion}...` };
  }
  return invoke<TaskResult>("apply_self_update", {
    downloadUrl: downloadUrl ?? null,
    latestVersion,
    expectedMb,
    useGhCli,
  });
}

export async function subscribeSelfUpdateProgress(
  handler: (ev: SelfUpdateProgress) => void
): Promise<UnlistenFn> {
  if (!isTauriEnv()) return () => {};
  return listen<SelfUpdateProgress>("self-update-progress", (e) => handler(e.payload));
}

export async function subscribeHardwareChanged(handler: () => void): Promise<UnlistenFn> {
  if (!isTauriEnv()) return () => {};
  return listen("hardware-changed", () => handler());
}

export async function getWindowsUsername(): Promise<string> {
  if (!isTauriEnv()) return "Ronaldo";
  return invoke<string>("get_windows_username");
}

export async function getPeripheralBatteries(): Promise<PeripheralBatteries> {
  if (!isTauriEnv()) {
    return {
      mouse: {
        deviceName: "Rapoo VT2",
        brand: "Rapoo",
        percent: 35,
        charging: false,
        connected: true,
        connection: "2.4GHz",
      },
      headset: {
        deviceName: "HyperX Cloud III Wireless",
        brand: "HyperX",
        percent: 73,
        charging: false,
        connected: true,
        connection: "2.4GHz",
      },
      controller: null,
    };
  }
  return invoke<PeripheralBatteries>("get_peripheral_batteries");
}

export async function getHardwareInfo(): Promise<HardwareInfo> {
  if (!isTauriEnv()) {
    return {
      hostname: "FORGE-PREVIEW",
      osName: "Windows 11 Pro (Preview Browser)",
      osBuild: "26100",
      cpuName: "AMD Ryzen 7 7800X3D 8-Core Processor",
      cpuVendor: "AMD",
      cpuCores: 8,
      cpuThreads: 16,
      ramTotalGb: 32,
      motherboardVendor: "ASUS",
      motherboardModel: "ROG STRIX B650E-F",
      gpus: [
        {
          name: "NVIDIA GeForce RTX 4070 SUPER",
          vendor: "NVIDIA",
          driverVersion: "32.0.15.6614",
          vramGb: 12,
        },
      ],
      disks: [
        { drive: "C:", label: "NVMe Sistema", totalGb: 931.5, freeGb: 412.8 },
        { drive: "D:", label: "Jogos", totalGb: 1863.0, freeGb: 980.2 },
      ],
      peripherals: [
        { brand: "Logitech", deviceName: "Logitech G PRO X SUPERLIGHT", category: "Periférico" },
        { brand: "HyperX", deviceName: "HyperX Cloud II Wireless", category: "Áudio / Periférico" },
      ],
      recommendations: [
        {
          id: "rec-nvidia-app",
          name: "NVIDIA App (Drivers Oficiais)",
          reason: "GPU detectada: NVIDIA GeForce RTX 4070 SUPER",
          category: "GPU",
          sourceType: "winget",
          wingetId: "Nvidia.NvidiaApp",
        },
        {
          id: "rec-logitech-ghub",
          name: "Logitech G HUB",
          reason: "Periférico detectado: Logitech G PRO X SUPERLIGHT",
          category: "Periférico",
          sourceType: "winget",
          wingetId: "Logitech.GHUB",
        },
      ],
      isAdmin: true,
    };
  }
  return invoke<HardwareInfo>("get_hardware_info");
}

export async function getPortablePaths(): Promise<PortablePaths> {
  if (!isTauriEnv()) {
    return {
      exeDir: "C:\\ForgePC",
      dataDir: "C:\\ForgePC\\ForgePC_Data",
      downloadsDir: "C:\\ForgePC\\ForgePC_Data\\downloads",
      backupsDir: "C:\\ForgePC\\ForgePC_Data\\backups",
      profilePath: "C:\\ForgePC\\ForgePC_Data\\profile.json",
      isPortableNextToExe: true,
    };
  }
  return invoke<PortablePaths>("get_portable_paths");
}

export async function loadProfileJson(): Promise<string | null> {
  if (!isTauriEnv()) {
    return localStorage.getItem("forgepc_profile_json");
  }
  return invoke<string | null>("load_profile_json");
}

export async function saveProfileJson(profileJson: string): Promise<string> {
  if (!isTauriEnv()) {
    localStorage.setItem("forgepc_profile_json", profileJson);
    return "localStorage";
  }
  return invoke<string>("save_profile_json", { profileJson });
}

export async function fetchRemoteProfile(url: string): Promise<string> {
  if (!isTauriEnv()) {
    const res = await fetch(url);
    return res.text();
  }
  return invoke<string>("fetch_remote_profile", { url });
}

export async function relaunchAsAdmin(): Promise<void> {
  if (!isTauriEnv()) return;
  return invoke("relaunch_as_admin");
}

export async function openFolder(path: string, createIfMissing = false): Promise<string> {
  if (!isTauriEnv()) return path;
  return invoke<string>("open_folder", { path, createIfMissing });
}

export async function openExternalUrl(url: string): Promise<void> {
  if (!isTauriEnv()) {
    window.open(url, "_blank");
    return;
  }
  await openUrl(url);
}

export async function pickFolder(defaultPath?: string): Promise<string | null> {
  if (!isTauriEnv()) return defaultPath ?? null;
  const selected = await openDialog({
    directory: true,
    multiple: false,
    defaultPath,
    title: "Selecionar pasta",
  });
  return typeof selected === "string" ? selected : null;
}

export async function exportProfileDialog(profileJson: string): Promise<boolean> {
  if (!isTauriEnv()) {
    const blob = new Blob([profileJson], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "forgepc-profile.json";
    a.click();
    return true;
  }
  const dest = await saveDialog({
    defaultPath: "forgepc-profile.json",
    filters: [{ name: "ForgePC Profile JSON", extensions: ["json"] }],
    title: "Exportar perfil do ForgePC",
  });
  if (!dest) return false;
  await invoke("export_profile_to_file", { destPath: dest, profileJson });
  return true;
}

export async function importProfileDialog(): Promise<string | null> {
  if (!isTauriEnv()) return null;
  const selected = await openDialog({
    multiple: false,
    filters: [{ name: "ForgePC Profile JSON", extensions: ["json"] }],
    title: "Importar perfil do ForgePC",
  });
  if (typeof selected !== "string") return null;
  return invoke<string>("read_text_file", { path: selected });
}

export async function readLocalFileExpanded(path: string): Promise<string> {
  if (!isTauriEnv()) {
    throw new Error("Disponível apenas no executável ForgePC.exe.");
  }
  return invoke<string>("read_text_file", { path });
}

export async function checkPathExists(path: string): Promise<boolean> {
  if (!isTauriEnv()) return false;
  return invoke<boolean>("check_path_exists", { path });
}

export async function checkInstalledWinget(): Promise<string[]> {
  if (!isTauriEnv()) return ["valve.steam", "discord.discord", "microsoft.visualstudiocode"];
  return invoke<string[]>("check_installed_winget");
}

export async function installApp(
  item: AppItem,
  installRoot?: string | null
): Promise<TaskResult> {
  if (!isTauriEnv()) {
    return { ok: true, message: `[Preview] ${item.name} simulado com sucesso.` };
  }
  return invoke<TaskResult>("install_app", {
    item,
    installRoot: installRoot?.trim() ? installRoot.trim() : null,
  });
}

export async function applyGameAction(
  gameName: string,
  baseGameDir: string,
  action: GameModAction
): Promise<TaskResult> {
  if (!isTauriEnv()) {
    return { ok: true, message: `[Preview] ${action.name} aplicado em ${baseGameDir}.` };
  }
  return invoke<TaskResult>("apply_game_action", { gameName, baseGameDir, action });
}

export async function applyCustomFile(task: CustomFileTask): Promise<TaskResult> {
  if (!isTauriEnv()) {
    return { ok: true, message: `[Preview] ${task.name} aplicado.` };
  }
  return invoke<TaskResult>("apply_custom_file", { task });
}

export async function checkWingetUpgrades(): Promise<WingetUpgradeItem[]> {
  if (!isTauriEnv()) {
    return [
      {
        name: "Discord",
        id: "Discord.Discord",
        currentVersion: "1.0.9165",
        availableVersion: "1.0.9172",
        source: "winget",
      },
      {
        name: "Visual Studio Code",
        id: "Microsoft.VisualStudioCode",
        currentVersion: "1.95.0",
        availableVersion: "1.96.2",
        source: "winget",
      },
    ];
  }
  return invoke<WingetUpgradeItem[]>("check_winget_upgrades");
}

export async function upgradeWingetApp(id?: string): Promise<TaskResult> {
  if (!isTauriEnv()) {
    return { ok: true, message: `[Preview] Atualização ${id ?? "geral"} concluída.` };
  }
  return invoke<TaskResult>("upgrade_winget_app", { id: id ?? null });
}

export async function listInstalledAiSkills(): Promise<string[]> {
  if (!isTauriEnv()) return ["ui-ux-pro-max", "frontend-slides", "humanizer"];
  return invoke<string[]>("list_installed_ai_skills");
}

export async function installAiSkill(skillName: string, repo: string): Promise<TaskResult> {
  if (!isTauriEnv()) {
    return { ok: true, message: `[Preview] Skill ${skillName} instalada.` };
  }
  return invoke<TaskResult>("install_ai_skill", { skillName, repo });
}

export async function createRestorePoint(): Promise<TaskResult> {
  if (!isTauriEnv()) {
    return { ok: true, message: "[Preview] Ponto de restauração criado." };
  }
  return invoke<TaskResult>("create_restore_point");
}

export async function runTweak(tweakId: string, revert = false): Promise<TaskResult> {
  if (!isTauriEnv()) {
    return { ok: true, message: `[Preview] Tweak ${tweakId} ${revert ? "revertido" : "aplicado"}.` };
  }
  return invoke<TaskResult>("run_tweak", { tweakId, revert });
}

export async function previewGithubLatest(
  repo: string,
  assetPattern?: string
): Promise<[string, string, string]> {
  return invoke<[string, string, string]>("preview_github_latest", {
    repo,
    assetPattern: assetPattern || null,
  });
}

export async function getFivemGraphicsStatus(): Promise<FivemGraphicsStatus> {
  if (!isTauriEnv()) {
    return {
      settingsPath: "C:\\Users\\ronal\\AppData\\Roaming\\CitizenFX\\gta5_settings.xml",
      citizenfxDir: "C:\\Users\\ronal\\AppData\\Roaming\\CitizenFX",
      exists: true,
      activePreset: "ultra",
      currentXmlGpu: "NVIDIA GeForce RTX 4060",
    };
  }
  return invoke<FivemGraphicsStatus>("get_fivem_graphics_status");
}

export async function applyFivemGraphicsPreset(
  preset: "ultra" | "low",
  gpuName?: string | null
): Promise<TaskResult> {
  if (!isTauriEnv()) {
    return { ok: true, message: `[Preview] FiveM preset '${preset}' aplicado.` };
  }
  return invoke<TaskResult>("apply_fivem_graphics_preset", {
    preset,
    gpuName: gpuName ?? null,
  });
}

export async function getValorantDisplayStatus(): Promise<ValorantDisplayStatus> {
  if (!isTauriEnv()) {
    return {
      primaryDevice: "\\\\.\\DISPLAY2",
      currentWidth: 1920,
      currentHeight: 1080,
      currentHz: 180,
      has1568Mode: true,
      mode1568Hz: 180,
      has1024Mode: true,
      mode1024Hz: 180,
      has1100Mode: true,
      mode1100Hz: 180,
      isFullscreenScaling: true,
      nvidiaDriverReady: true,
    };
  }
  return invoke<ValorantDisplayStatus>("get_valorant_display_status");
}

export async function setupNvidia1568AndFullscreen(): Promise<TaskResult> {
  if (!isTauriEnv()) {
    return { ok: true, message: "[Preview] 1568x1080 + 1024x1024 + Tela Inteira configurado." };
  }
  return invoke<TaskResult>("setup_nvidia_1568_and_fullscreen");
}

export async function setupNvidiaCustomResolution(
  width: number,
  height: number,
  label: string
): Promise<TaskResult> {
  if (!isTauriEnv()) {
    return { ok: true, message: `[Preview] ${width}x${height} + Tela Inteira configurado.` };
  }
  return invoke<TaskResult>("setup_nvidia_custom_resolution", { width, height, label });
}

export async function switchPrimaryResolution(
  width: number,
  height: number,
  hz?: number
): Promise<TaskResult> {
  if (!isTauriEnv()) {
    return { ok: true, message: `[Preview] Resolução alterada para ${width}x${height}.` };
  }
  return invoke<TaskResult>("switch_primary_resolution", {
    width,
    height,
    hz: hz ?? null,
  });
}

export async function openNvidiaControlPanel(): Promise<void> {
  if (!isTauriEnv()) return;
  return invoke("open_nvidia_control_panel");
}

export async function getLivePerfSnapshot(): Promise<LivePerfSnapshot> {
  if (!isTauriEnv()) {
    return {
      cpuPercent: 14.2,
      cpuFreqMhz: 3500,
      cpuMaxMhz: 4400,
      cpuTempC: 54.0,
      uptimeSecs: 7420,
      processCount: 192,
      threadCount: 2840,
      ramPercent: 52.4,
      ramUsedMb: 8540,
      ramTotalMb: 16280,
      ramAvailableMb: 7740,
      ramCommitUsedMb: 11200,
      ramCommitLimitMb: 24576,
      ramCacheMb: 3420,
      gpuPercent: 6,
      vramUsedMb: 1820,
      vramTotalMb: 8188,
      gpuTempC: 48,
      gpuFanRpm: 1250,
      gpuCoreMhz: 1830,
      gpuMemMhz: 8500,
    };
  }
  return invoke<LivePerfSnapshot>("get_live_perf_snapshot");
}

export async function optimizeRamNow(cleanTemp = false): Promise<RamCleanResult> {
  if (!isTauriEnv()) {
    return {
      ok: true,
      beforePercent: 52.4,
      afterPercent: 38.1,
      beforeUsedMb: 8540,
      afterUsedMb: 6200,
      freedMb: 2340,
      availableMb: 10080,
      tempFreedMb: cleanTemp ? 42.5 : 0,
      message: "[Preview] RAM otimizada: 52.4% -> 38.1% (2340 MB liberados)",
    };
  }
  return invoke<RamCleanResult>("optimize_ram_now", { cleanTemp });
}

export async function listStartupItems(): Promise<StartupItem[]> {
  if (!isTauriEnv()) {
    return [
      {
        id: "HKCU_RUN::Steam",
        name: "Steam",
        rawName: "Steam",
        command: "\"C:\\Program Files (x86)\\Steam\\steam.exe\" -silent",
        scope: "HKCU_RUN",
        scopeLabel: "Usuário",
        enabled: true,
        isSystem: false,
      },
      {
        id: "HKCU_RUN::Spotify",
        name: "Spotify",
        rawName: "Spotify",
        command: "\"C:\\Users\\ronal\\AppData\\Roaming\\Spotify\\Spotify.exe\" --autostart",
        scope: "HKCU_RUN",
        scopeLabel: "Usuário",
        enabled: false,
        isSystem: false,
      },
    ];
  }
  return invoke<StartupItem[]>("list_startup_items");
}

export async function toggleStartupItem(
  scope: string,
  rawName: string,
  enable: boolean
): Promise<TaskResult> {
  if (!isTauriEnv()) {
    return { ok: true, message: `[Preview] ${rawName} ${enable ? "ativado" : "desativado"}.` };
  }
  return invoke<TaskResult>("toggle_startup_item", { scope, rawName, enable });
}

export async function getActiveDns(): Promise<ActiveDnsInfo> {
  if (!isTauriEnv()) {
    return { adapter: "Ethernet", servers: ["1.1.1.1", "1.0.0.1"] };
  }
  return invoke<ActiveDnsInfo>("get_active_dns");
}

export async function runDnsBenchmark(): Promise<DnsBenchResult[]> {
  if (!isTauriEnv()) {
    return [
      {
        id: "cloudflare",
        name: "Cloudflare",
        tag: "Gaming / Privacidade",
        primary: "1.1.1.1",
        secondary: "1.0.0.1",
        avgMs: 9.4,
        minMs: 8.8,
        reachable: true,
        isFastest: true,
      },
      {
        id: "google",
        name: "Google DNS",
        tag: "Estabilidade Global",
        primary: "8.8.8.8",
        secondary: "8.8.4.4",
        avgMs: 14.2,
        minMs: 13.5,
        reachable: true,
        isFastest: false,
      },
    ];
  }
  return invoke<DnsBenchResult[]>("run_dns_benchmark");
}

export async function applyDnsServers(
  providerName: string,
  primary: string,
  secondary: string
): Promise<TaskResult> {
  if (!isTauriEnv()) {
    return { ok: true, message: `[Preview] DNS ${providerName} aplicado.` };
  }
  return invoke<TaskResult>("apply_dns_servers", { providerName, primary, secondary });
}

export async function resetDnsDhcp(): Promise<TaskResult> {
  if (!isTauriEnv()) {
    return { ok: true, message: "[Preview] DNS restaurado para DHCP." };
  }
  return invoke<TaskResult>("reset_dns_dhcp");
}

export async function getKsGraphicStatus(
  gtaOverride?: string | null,
  fivemOverride?: string | null
): Promise<KsGraphicStatus> {
  if (!isTauriEnv()) {
    return {
      payloadReady: true,
      fivemFound: true,
      gtaFound: true,
      fivemPluginsDir: "C:\\Users\\ronal\\AppData\\Local\\FiveM\\FiveM.app\\plugins",
      fivemModsDir: "C:\\Users\\ronal\\AppData\\Local\\FiveM\\FiveM.app\\mods",
      gtaDir: "D:\\EpicGames\\GTAV",
      gtaAudioSfxDir: "D:\\EpicGames\\GTAV\\x64\\audio\\sfx",
      gtaAudioSfxFound: true,
      iksiInstalledFivem: true,
      iksiInstalledGta: false,
      iksmInstalledCount: 11,
      iksmTotalCount: 11,
      soundModInstalled: false,
      soundBackupAvailable: false,
    };
  }
  return invoke<KsGraphicStatus>("get_ks_graphic_status", {
    gtaOverride: gtaOverride ?? null,
    fivemOverride: fivemOverride ?? null,
  });
}

export async function installKsIksi(
  gtaOverride?: string | null,
  fivemOverride?: string | null
): Promise<TaskResult> {
  if (!isTauriEnv()) {
    return { ok: true, message: "[Preview] iKsI aplicado." };
  }
  return invoke<TaskResult>("install_ks_iksi", {
    gtaOverride: gtaOverride ?? null,
    fivemOverride: fivemOverride ?? null,
  });
}

export async function removeKsIksi(
  gtaOverride?: string | null,
  fivemOverride?: string | null
): Promise<TaskResult> {
  if (!isTauriEnv()) {
    return { ok: true, message: "[Preview] iKsI removido." };
  }
  return invoke<TaskResult>("remove_ks_iksi", {
    gtaOverride: gtaOverride ?? null,
    fivemOverride: fivemOverride ?? null,
  });
}

export async function installKsIksm(fivemOverride?: string | null): Promise<TaskResult> {
  if (!isTauriEnv()) {
    return { ok: true, message: "[Preview] iKsM aplicado." };
  }
  return invoke<TaskResult>("install_ks_iksm", { fivemOverride: fivemOverride ?? null });
}

export async function removeKsIksm(fivemOverride?: string | null): Promise<TaskResult> {
  if (!isTauriEnv()) {
    return { ok: true, message: "[Preview] iKsM removido." };
  }
  return invoke<TaskResult>("remove_ks_iksm", { fivemOverride: fivemOverride ?? null });
}

export async function installSoundMod(
  gtaOverride?: string | null,
  fivemOverride?: string | null
): Promise<TaskResult> {
  if (!isTauriEnv()) {
    return { ok: true, message: "[Preview] Mod de Som aplicado." };
  }
  return invoke<TaskResult>("install_sound_mod", {
    gtaOverride: gtaOverride ?? null,
    fivemOverride: fivemOverride ?? null,
  });
}

export async function restoreOriginalSound(
  gtaOverride?: string | null,
  fivemOverride?: string | null
): Promise<TaskResult> {
  if (!isTauriEnv()) {
    return { ok: true, message: "[Preview] Som original restaurado." };
  }
  return invoke<TaskResult>("restore_original_sound", {
    gtaOverride: gtaOverride ?? null,
    fivemOverride: fivemOverride ?? null,
  });
}

export async function getFivemCacheStatus(
  fivemOverride?: string | null
): Promise<FivemCacheStatus> {
  if (!isTauriEnv()) {
    return {
      fivemFound: true,
      dataDir: "C:\\Users\\ronal\\AppData\\Local\\FiveM\\FiveM.app\\data",
      cacheSizeMb: 482.5,
    };
  }
  return invoke<FivemCacheStatus>("get_fivem_cache_status", {
    fivemOverride: fivemOverride ?? null,
  });
}

export async function cleanFivemCache(fivemOverride?: string | null): Promise<TaskResult> {
  if (!isTauriEnv()) {
    return { ok: true, message: "[Preview] Cache do FiveM limpo." };
  }
  return invoke<TaskResult>("clean_fivem_cache", { fivemOverride: fivemOverride ?? null });
}

export async function getReshadeStatus(
  presetsDirOverride?: string | null,
  fivemOverride?: string | null
): Promise<ReShadeStatus> {
  if (!isTauriEnv()) {
    return {
      installed: true,
      shadersInstalled: true,
      payloadReady: true,
      pluginsDir: "C:\\Users\\ronal\\AppData\\Local\\FiveM\\FiveM.app\\plugins",
      iniPath: "C:\\Users\\ronal\\AppData\\Local\\FiveM\\FiveM.app\\plugins\\ReShade.ini",
      defaultPresetsDir: "C:\\Users\\ronal\\AppData\\Local\\FiveM\\FiveM.app\\plugins\\reshades",
      presetsFolder: "C:\\Users\\ronal\\AppData\\Local\\FiveM\\FiveM.app\\plugins\\reshades",
      presetPath:
        "C:\\Users\\ronal\\AppData\\Local\\FiveM\\FiveM.app\\plugins\\reshades\\ByKs - KsGraphicV3.ini",
      availablePresets: ["ByKs - KsGraphicV3.ini", "ByKs - NightX.ini"],
      keyOverlay: "36,0,0,0",
      keyScreenshot: "46,0,0,0",
      screenshotPath: "C:\\Users\\ronal\\Pictures\\FiveM RP\\",
    };
  }
  return invoke<ReShadeStatus>("get_reshade_status", {
    presetsDirOverride: presetsDirOverride ?? null,
    fivemOverride: fivemOverride ?? null,
  });
}

export async function installReshade(fivemOverride?: string | null): Promise<TaskResult> {
  if (!isTauriEnv()) {
    return { ok: true, message: "[Preview] ReShade instalado." };
  }
  return invoke<TaskResult>("install_reshade", { fivemOverride: fivemOverride ?? null });
}

export async function removeReshade(fivemOverride?: string | null): Promise<TaskResult> {
  if (!isTauriEnv()) {
    return { ok: true, message: "[Preview] ReShade removido." };
  }
  return invoke<TaskResult>("remove_reshade", { fivemOverride: fivemOverride ?? null });
}

export async function saveReshadeConfig(
  config: ReShadeConfig,
  fivemOverride?: string | null
): Promise<TaskResult> {
  if (!isTauriEnv()) {
    return { ok: true, message: "[Preview] Configurações do ReShade salvas." };
  }
  return invoke<TaskResult>("save_reshade_config", {
    config,
    fivemOverride: fivemOverride ?? null,
  });
}

export async function getFivemKeybindsStatus(): Promise<FivemKeybindsStatus> {
  if (!isTauriEnv()) {
    return {
      fivemUserXmlPath: "C:\\Users\\ronal\\Saved Games\\CitizenFX\\GTA5\\control\\user.xml",
      fivemUserXmlExists: true,
      fivemCfgPath: "C:\\Users\\ronal\\AppData\\Roaming\\CitizenFX\\fivem.cfg",
      fivemCfgExists: true,
      gtaProfileXmlPaths: [],
      backupAvailable: false,
      entries: [],
    };
  }
  return invoke<FivemKeybindsStatus>("get_fivem_keybinds_status");
}

export async function getRonaldoKeybindsPreset(): Promise<KeybindEntry[]> {
  if (!isTauriEnv()) return [];
  return invoke<KeybindEntry[]>("get_ronaldo_keybinds_preset");
}

export async function saveFivemKeybinds(entries: KeybindEntry[]): Promise<TaskResult> {
  if (!isTauriEnv()) {
    return { ok: true, message: "[Preview] Teclas do FiveM/GTA V salvas." };
  }
  return invoke<TaskResult>("save_fivem_keybinds", { entries });
}

export async function restoreFivemKeybindsBackup(): Promise<TaskResult> {
  if (!isTauriEnv()) {
    return { ok: true, message: "[Preview] Backup original restaurado." };
  }
  return invoke<TaskResult>("restore_fivem_keybinds_backup");
}

export async function subscribeTaskLogs(
  cb: (ev: TaskLogEvent) => void
): Promise<UnlistenFn> {
  if (!isTauriEnv()) return () => {};
  return listen<TaskLogEvent>("task-log", (event) => cb(event.payload));
}
