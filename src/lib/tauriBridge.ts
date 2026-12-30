import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  VERIFIED_OPTIMIZATIONS,
  validateClientIniPath,
} from "../data/verifiedOptimizations";
import type {
  ActiveDnsInfo,
  AppItem,
  CustomFileTask,
  DiskHealthScanResult,
  DnsBenchResult,
  DriverBiosScanReport,
  DriverDownloadProgress,
  DriverScanStep,
  FivemCacheStatus,
  FivemCitizenOption,
  FivemCitizenProgress,
  FivemCitizensStatus,
  FivemGraphicsStatus,
  FivemKeybindsStatus,
  FivemPluginStatus,
  GameModAction,
  HardwareInfo,
  HeavyProcess,
  KeybindEntry,
  KsGraphicStatus,
  LivePerfSnapshot,
  MedalConfig,
  MedalStatus,
  MonitorDisplayInfo,
  PeripheralBatteries,
  PluginDownloadProgress,
  PortablePaths,
  QuickModeResult,
  RamCleanResult,
  ReShadeConfig,
  ReShadeStatus,
  SelfUpdateInfo,
  SelfUpdateProgress,
  StartupItem,
  CleanupItem,
  CleanupRunResult,
  SpaceHotspot,
  StorageDeleteResult,
  StorageDriveInfo,
  StorageScanProgress,
  StorageSubtreeResponse,
  TaskLogEvent,
  TaskResult,
  ValorantDisplayStatus,
  VerifiedBatchItemResult,
  VerifiedIniTarget,
  VerifiedIniTargetStatus,
  VerifiedOptimizationsStatus,
  WingetStatus,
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
  if (!isTauriEnv()) return "v1.10.0";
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
    };
  }
  return invoke<SelfUpdateInfo>("check_self_update");
}

/** Baixa, verifica (SHA256) e aplica a versão encontrada na última checagem. O Rust escolhe a URL. */
export async function applySelfUpdate(): Promise<TaskResult> {
  if (!isTauriEnv()) {
    return { ok: true, message: "[Preview] Atualizando..." };
  }
  return invoke<TaskResult>("apply_self_update");
}

/** Versão anterior quando o app acabou de ser atualizado (só retorna uma vez por execução). */
export async function takePostUpdateVersion(): Promise<string | null> {
  if (!isTauriEnv()) return null;
  return (await invoke<string | null>("take_post_update_version")) ?? null;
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

export async function sendWindowsNotification(
  title: string,
  body: string,
  options?: { silent?: boolean; tag?: string }
): Promise<TaskResult> {
  if (!isTauriEnv()) {
    return { ok: true, message: `[Preview] Notificação: ${title}` };
  }
  return invoke<TaskResult>("send_windows_notification", {
    title,
    body,
    silent: options?.silent ?? false,
    tag: options?.tag ?? null,
  });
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
      cpuName: "AMD Ryzen 5 5600 6-Core Processor",
      cpuVendor: "AMD",
      cpuCores: 6,
      cpuThreads: 12,
      cpuSocket: "AM4",
      cpuBaseMhz: 3501,
      cpuL2Kb: 3072,
      cpuL3Kb: 32768,
      cpuVirtualization: true,
      cpuArchitecture: "x64",
      ramTotalGb: 16,
      ramSpeedMhz: 3200,
      ramType: "DDR4",
      ramSlotsUsed: 2,
      ramSlotsTotal: 4,
      ramMaxGb: 128,
      ramModules: [
        {
          manufacturer: "Genérico",
          partNumber: "TYP4U3200E16082C",
          capacityGb: 8,
          speedMhz: 3200,
          voltageMv: 1200,
          slot: "DIMM A2",
        },
        {
          manufacturer: "Genérico",
          partNumber: "TYP4U3200E16082C",
          capacityGb: 8,
          speedMhz: 3200,
          voltageMv: 1200,
          slot: "DIMM B2",
        },
      ],
      motherboardVendor: "Gigabyte Technology Co., Ltd.",
      motherboardModel: "B450M DS3H V2",
      biosVersion: "F56a",
      biosDate: "27/07/2022",
      biosVendor: "American Megatrends International, LLC.",
      networkAdapter: "Realtek PCIe GbE Family Controller",
      networkLinkSpeed: "1 Gbps",
      gpus: [
        {
          name: "NVIDIA GeForce RTX 4060",
          vendor: "NVIDIA",
          driverVersion: "32.0.16.2101",
          vramGb: 8,
          driverDate: "19/10/2026",
          resolution: "1920x1080",
          refreshHz: 180,
          dacType: "Integrated RAMDAC",
        },
      ],
      disks: [
        {
          drive: "C:",
          label: "NVMe Sistema",
          totalGb: 238.5,
          freeGb: 94.2,
          fileSystem: "NTFS",
          model: "NE-256",
          mediaType: "SSD",
          busType: "NVMe",
          healthStatus: "Healthy",
          partitionStyle: "GPT",
          temperatureC: 38,
          wearPercent: 21,
          powerOnHours: 14778,
          powerOnCount: 2578,
          healthPercent: 79,
          cautionSensorCount: 0,
          badSensorCount: 0,
        },
        {
          drive: "D:",
          label: "Jogos",
          totalGb: 476.9,
          freeGb: 182.4,
          fileSystem: "NTFS",
          model: "SATA3 512GB SSD",
          mediaType: "SSD",
          busType: "SATA",
          healthStatus: "Healthy",
          partitionStyle: "GPT",
          temperatureC: 40,
          wearPercent: 4,
          powerOnHours: 17461,
          powerOnCount: 1920,
          healthPercent: 96,
          cautionSensorCount: 0,
          badSensorCount: 0,
        },
      ],
      peripherals: [
        { brand: "Rapoo", deviceName: "Rapoo VT2 2.4GHz Wireless Mouse", category: "Mouse / Periférico" },
        { brand: "HyperX", deviceName: "HyperX Cloud III Wireless", category: "Áudio / Periférico" },
        { brand: "HyperX", deviceName: "HyperX Cloud III Wireless Chat", category: "Áudio / Periférico" },
      ],
      recommendations: [
        {
          id: "rec-nvidia-app",
          name: "NVIDIA App (Drivers Oficiais)",
          reason: "GPU detectada: NVIDIA GeForce RTX 4060",
          category: "GPU",
          sourceType: "winget",
          wingetId: "Nvidia.NvidiaApp",
        },
        {
          id: "rec-rapoo-ahub",
          name: "Rapoo A HUB",
          reason: "Periférico detectado: Rapoo VT2 2.4GHz Wireless Mouse",
          category: "Periférico",
          sourceType: "url_page",
          url: "https://www.rapoo.com/en/support/downloadcenter",
        },
      ],
      isAdmin: true,
    };
  }
  return invoke<HardwareInfo>("get_hardware_info");
}

export async function getDiskHealthReport(): Promise<DiskHealthScanResult> {
  if (!isTauriEnv()) {
    return {
      isAdmin: true,
      scannedAt: "30/12/2026 15:10:00",
      totalCautionSensors: 2,
      totalBadSensors: 0,
      disks: [
        {
          deviceIndex: 1,
          devicePath: "\\\\.\\PhysicalDrive1",
          driveLetters: ["C:"],
          model: "NE-256",
          serialNumber: "0000_0000_0000_0001",
          firmware: "T1102A0L",
          mediaType: "NVMe SSD",
          busType: "NVMe",
          interfaceLabel: "NVM Express (PCIe)",
          sizeBytes: 256_060_514_304,
          sizeGb: 256.1,
          rotationRateRpm: 0,
          healthStatus: "good",
          healthLabel: "Saudável",
          healthPercent: 79,
          temperatureC: 41,
          tempStatus: "good",
          powerOnCount: 2578,
          startStopCount: null,
          powerOnHours: 14778,
          totalHostReadsGb: 101592.3,
          totalHostWritesGb: 82400.1,
          unsafeShutdowns: 166,
          availableSparePercent: 100,
          availableSpareThreshold: 10,
          percentageUsed: 21,
          mediaErrors: 0,
          features: ["S.M.A.R.T.", "NVMe", "TRIM"],
          attributes: [
            {
              id: "01",
              name: "Aviso Crítico (Critical Warning)",
              current: null,
              worst: null,
              threshold: null,
              rawValue: 0,
              rawHex: "000000000000",
              displayValue: "0 (Normal)",
              status: "good",
              issueReason: null,
              isCritical: true,
            },
            {
              id: "02",
              name: "Temperatura Composta (Composite Temperature)",
              current: null,
              worst: null,
              threshold: null,
              rawValue: 314,
              rawHex: "00000000013A",
              displayValue: "41 °C (314 K)",
              status: "good",
              issueReason: null,
              isCritical: false,
            },
            {
              id: "03",
              name: "Reserva Disponível (Available Spare)",
              current: 100,
              worst: null,
              threshold: 10,
              rawValue: 100,
              rawHex: "000000000064",
              displayValue: "100%",
              status: "good",
              issueReason: null,
              isCritical: true,
            },
            {
              id: "05",
              name: "Porcentagem Utilizada (Percentage Used)",
              current: 79,
              worst: null,
              threshold: 10,
              rawValue: 21,
              rawHex: "000000000015",
              displayValue: "21% usado (79% restante)",
              status: "good",
              issueReason: null,
              isCritical: true,
            },
            {
              id: "0B",
              name: "Ciclos de Energia (Power Cycles)",
              current: null,
              worst: null,
              threshold: null,
              rawValue: 2578,
              rawHex: "000000000A12",
              displayValue: "2.578 vezes",
              status: "good",
              issueReason: null,
              isCritical: false,
            },
            {
              id: "0C",
              name: "Horas Ligado (Power On Hours)",
              current: null,
              worst: null,
              threshold: null,
              rawValue: 14778,
              rawHex: "0000000039BA",
              displayValue: "14.778 h (~1.7 anos)",
              status: "good",
              issueReason: null,
              isCritical: false,
            },
            {
              id: "0E",
              name: "Erros de Mídia e Integridade (Media and Data Integrity Errors)",
              current: null,
              worst: null,
              threshold: null,
              rawValue: 0,
              rawHex: "000000000000",
              displayValue: "0 erros",
              status: "good",
              issueReason: null,
              isCritical: true,
            },
          ],
          cautionCount: 0,
          badCount: 0,
          alerts: [],
          smartSource: "nvme_ioctl",
          requiresAdminForSmart: false,
          smartNote: null,
        },
        {
          deviceIndex: 0,
          devicePath: "\\\\.\\PhysicalDrive0",
          driveLetters: ["D:"],
          model: "SATA3 512GB SSD",
          serialNumber: "2020091900815",
          firmware: "T0311A0",
          mediaType: "SSD",
          busType: "SATA",
          interfaceLabel: "Serial ATA (SATA)",
          sizeBytes: 512_110_190_592,
          sizeGb: 512.1,
          rotationRateRpm: 0,
          healthStatus: "caution",
          healthLabel: "Alerta",
          healthPercent: 92,
          temperatureC: 39,
          tempStatus: "good",
          powerOnCount: 1920,
          startStopCount: null,
          powerOnHours: 17461,
          totalHostReadsGb: 34210.5,
          totalHostWritesGb: 28940.0,
          unsafeShutdowns: 42,
          availableSparePercent: null,
          availableSpareThreshold: null,
          percentageUsed: 8,
          mediaErrors: 2,
          features: ["S.M.A.R.T.", "NCQ", "TRIM"],
          attributes: [
            {
              id: "05",
              name: "Setores Realocados (Reallocated Sectors Count)",
              current: 98,
              worst: 98,
              threshold: 10,
              rawValue: 2,
              rawHex: "000000000002",
              displayValue: "2 setor(es)",
              status: "caution",
              issueReason:
                "[05] 2 setor(es) realocado(s) — o disco já precisou substituir blocos defeituosos.",
              isCritical: true,
            },
            {
              id: "09",
              name: "Horas Ligado (Power-On Hours)",
              current: 100,
              worst: 100,
              threshold: 0,
              rawValue: 17461,
              rawHex: "000000004435",
              displayValue: "17.461 h (~2.0 anos)",
              status: "good",
              issueReason: null,
              isCritical: false,
            },
            {
              id: "0C",
              name: "Ciclos de Energia (Power Cycle Count)",
              current: 100,
              worst: 100,
              threshold: 0,
              rawValue: 1920,
              rawHex: "000000000780",
              displayValue: "1.920 vezes",
              status: "good",
              issueReason: null,
              isCritical: false,
            },
            {
              id: "C7",
              name: "Erros CRC UltraDMA (UltraDMA CRC Error Count)",
              current: 100,
              worst: 100,
              threshold: 0,
              rawValue: 3,
              rawHex: "000000000003",
              displayValue: "3 erro(s)",
              status: "caution",
              issueReason:
                "[C7] 3 erro(s) CRC UltraDMA — geralmente indica cabo SATA com folga/defeito ou porta instável.",
              isCritical: false,
            },
            {
              id: "E7",
              name: "Vida Útil Restante do SSD (SSD Life Left)",
              current: 92,
              worst: 92,
              threshold: 10,
              rawValue: 8,
              rawHex: "000000000008",
              displayValue: "92% restante",
              status: "good",
              issueReason: null,
              isCritical: false,
            },
          ],
          cautionCount: 2,
          badCount: 0,
          alerts: [
            "[05] 2 setor(es) realocado(s) — o disco já precisou substituir blocos defeituosos.",
            "[C7] 3 erro(s) CRC UltraDMA — geralmente indica cabo SATA com folga/defeito ou porta instável.",
          ],
          smartSource: "ata_smart_ioctl",
          requiresAdminForSmart: false,
          smartNote: null,
        },
      ],
    };
  }
  return invoke<DiskHealthScanResult>("get_disk_health_report");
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

export async function getWingetStatus(): Promise<WingetStatus> {
  if (!isTauriEnv()) return { available: true, version: "v1.12.0", message: "[Preview] winget disponível" };
  return invoke<WingetStatus>("get_winget_status");
}

export async function repairWinget(): Promise<TaskResult> {
  if (!isTauriEnv()) return { ok: true, message: "[Preview] winget reparado." };
  return invoke<TaskResult>("repair_winget");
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

export async function getFivemCitizensStatus(
  fivemOverride?: string | null
): Promise<FivemCitizensStatus> {
  if (!isTauriEnv()) {
    return {
      fivemFound: true,
      fivemAppDir: "C:\\Users\\ronal\\AppData\\Local\\FiveM\\FiveM.app",
      citizenDir: "C:\\Users\\ronal\\AppData\\Local\\FiveM\\FiveM.app\\citizen",
      citizenExists: true,
      installedCitizen: "ks_v3",
      citizensCacheDir: "C:\\ForgePC\\ForgePC_Data\\plugins\\citizens",
      packs: [
        {
          id: "ks_v3",
          name: "Citizen Ks Graphic V3 (iKsC)",
          shortName: "Ks Graphic V3 (iKsC)",
          mode: "ultra",
          description:
            "Citizen oficial do Ks Graphic V3 (iKsC) com iluminação, clima e texturas para o Modo Bonito.",
          assetName: "citizen_ks_v3.zip",
          sizeMb: 5.67,
          cached: true,
          cachedSizeMb: 5.67,
        },
        {
          id: "priv_psiu",
          name: "Citizen @priv psiu (@silvathek1ng)",
          shortName: "@priv psiu",
          mode: "low",
          description:
            "Citizen leve otimizada para desempenho no FiveM (@priv psiu / @silvathek1ng).",
          assetName: "citizen_priv_psiu.zip",
          sizeMb: 39.66,
          cached: false,
          cachedSizeMb: 0,
        },
        {
          id: "massinha_catatau",
          name: "Citizen Massinha muito leve (by catatau)",
          shortName: "Massinha (catatau)",
          mode: "low",
          description:
            "Citizen Massinha super leve (by catatau) focada em FPS máximo no Modo Batata.",
          assetName: "citizen_massinha_catatau.zip",
          sizeMb: 184.8,
          cached: false,
          cachedSizeMb: 0,
        },
      ],
    };
  }
  return invoke<FivemCitizensStatus>("get_fivem_citizens_status", {
    fivemOverride: fivemOverride ?? null,
  });
}

export async function downloadFivemCitizenPack(citizenId: string): Promise<TaskResult> {
  if (!isTauriEnv()) {
    return { ok: true, message: `[Preview] Citizen '${citizenId}' baixada no cache.` };
  }
  return invoke<TaskResult>("download_fivem_citizen_pack", { citizenId });
}

export async function removeFivemCitizenCache(citizenId: string): Promise<TaskResult> {
  if (!isTauriEnv()) {
    return { ok: true, message: `[Preview] Cache da Citizen '${citizenId}' removido.` };
  }
  return invoke<TaskResult>("remove_fivem_citizen_cache", { citizenId });
}

export async function subscribeFivemCitizenProgress(
  handler: (ev: FivemCitizenProgress) => void
): Promise<UnlistenFn> {
  if (!isTauriEnv()) return () => {};
  return listen<FivemCitizenProgress>("fivem-citizen-progress", (e) => handler(e.payload));
}

export async function applyFivemGraphicsPreset(
  preset: "ultra" | "low",
  gpuName?: string | null,
  citizenOption?: FivemCitizenOption | null,
  fivemOverride?: string | null
): Promise<TaskResult> {
  if (!isTauriEnv()) {
    const cLabel =
      !citizenOption || citizenOption === "keep"
        ? "Citizen atual mantida"
        : `Citizen '${citizenOption}' substituída`;
    return { ok: true, message: `[Preview] FiveM preset '${preset}' aplicado (${cLabel}).` };
  }
  return invoke<TaskResult>("apply_fivem_graphics_preset", {
    preset,
    gpuName: gpuName ?? null,
    citizenOption: citizenOption ?? null,
    fivemOverride: fivemOverride ?? null,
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

export async function listMonitorsRefreshRates(): Promise<MonitorDisplayInfo[]> {
  if (!isTauriEnv()) {
    return [
      {
        deviceName: "\\\\.\\DISPLAY1",
        friendlyName: "Monitor Principal (DISPLAY1)",
        isPrimary: true,
        width: 1920,
        height: 1080,
        currentHz: 60,
        maxHz: 180,
        needsBoost: true,
      },
      {
        deviceName: "\\\\.\\DISPLAY2",
        friendlyName: "Monitor Secundário (DISPLAY2)",
        isPrimary: false,
        width: 1920,
        height: 1080,
        currentHz: 75,
        maxHz: 75,
        needsBoost: false,
      },
    ];
  }
  return invoke<MonitorDisplayInfo[]>("list_monitors_refresh_rates");
}

export async function applyMaxRefreshRate(deviceName?: string | null): Promise<TaskResult> {
  if (!isTauriEnv()) {
    return {
      ok: true,
      message: "[Preview] Monitor Principal atualizado: 60Hz → 180Hz.",
    };
  }
  return invoke<TaskResult>("apply_max_refresh_rate", {
    deviceName: deviceName ?? null,
  });
}

export async function openNvidiaControlPanel(): Promise<void> {
  if (!isTauriEnv()) return;
  return invoke("open_nvidia_control_panel");
}

function makeMockPerfSnapshot(tsMs = Date.now(), seed = 0): LivePerfSnapshot {
  const wave = Math.sin(seed * 0.35);
  const cpuTotal = Math.round((24 + wave * 12 + (Math.random() - 0.5) * 9) * 10) / 10;
  const cpuKernel = Math.round(Math.max(1.5, cpuTotal * (0.22 + Math.random() * 0.08)) * 10) / 10;
  const cpuUser = Math.round(Math.max(0, cpuTotal - cpuKernel) * 10) / 10;
  const cores = Array.from({ length: 12 }, (_, idx) => {
    const c = cpuTotal + Math.sin(seed * 0.45 + idx * 0.9) * 18 + (Math.random() - 0.5) * 14;
    return Math.round(Math.min(100, Math.max(1, c)) * 10) / 10;
  });
  const gpuUtil = Math.round(Math.min(100, Math.max(3, 28 + Math.cos(seed * 0.25) * 16 + (Math.random() - 0.5) * 10)));
  const gpuTemp = Math.round(49 + gpuUtil * 0.22 + (Math.random() - 0.5) * 2);
  const vramUsed = Math.round(2340 + Math.sin(seed * 0.15) * 220 + (Math.random() - 0.5) * 60);
  const ramUsed = Math.round(9240 + Math.sin(seed * 0.1) * 180 + (Math.random() - 0.5) * 90);
  const ramTotal = 16280;
  const diskRead = Math.round(Math.max(0, (Math.random() < 0.25 ? 45 + Math.random() * 140 : 1.2 + Math.random() * 12)) * 100) / 100;
  const diskWrite = Math.round(Math.max(0, (Math.random() < 0.3 ? 18 + Math.random() * 65 : 0.6 + Math.random() * 6)) * 100) / 100;
  const diskActive = Math.round(Math.min(100, Math.max(0.5, (diskRead + diskWrite) * 0.18 + Math.random() * 4)) * 10) / 10;
  return {
    timestampMs: tsMs,
    cpuPercent: Math.min(100, Math.max(2, cpuTotal)),
    cpuUserPercent: cpuUser,
    cpuKernelPercent: cpuKernel,
    cpuCoresPercent: cores,
    cpuFreqMhz: Math.round(3950 + wave * 320 + (Math.random() - 0.5) * 120),
    cpuAvgFreqMhz: Math.round(3720 + wave * 240 + (Math.random() - 0.5) * 100),
    cpuMaxMhz: 4450,
    cpuTempC: Math.round((54 + cpuTotal * 0.22 + (Math.random() - 0.5) * 1.5) * 10) / 10,
    uptimeSecs: 14820 + Math.floor(seed),
    processCount: 196 + Math.round((Math.random() - 0.5) * 4),
    threadCount: 2890 + Math.round((Math.random() - 0.5) * 40),
    handleCount: 94210 + Math.round((Math.random() - 0.5) * 500),
    ramPercent: Math.round((ramUsed / ramTotal) * 1000) / 10,
    ramUsedMb: ramUsed,
    ramTotalMb: ramTotal,
    ramAvailableMb: ramTotal - ramUsed,
    ramCommitUsedMb: ramUsed + 2860,
    ramCommitLimitMb: 24576,
    ramCommitPeakMb: 14920,
    ramCacheMb: 3420 + Math.round((Math.random() - 0.5) * 80),
    ramPagedPoolMb: 540,
    ramNonpagedPoolMb: 312,
    ramPagefileUsedMb: 2860,
    ramPagefileTotalMb: 8296,
    gpuPercent: gpuUtil,
    gpuMemUtilPercent: Math.min(100, Math.max(2, Math.round(gpuUtil * 0.65 + (Math.random() - 0.5) * 6))),
    gpuVideoPercent: Math.min(100, Math.max(0, Math.round(4 + Math.random() * 8))),
    vramUsedMb: vramUsed,
    vramTotalMb: 8188,
    gpuTempC: gpuTemp,
    gpuTempLimitC: 83,
    gpuFanRpm: Math.round(1150 + gpuTemp * 12),
    gpuFanPercent: Math.min(100, Math.max(25, Math.round((gpuTemp - 30) * 1.3))),
    gpuCoreMhz: Math.round(1680 + gpuUtil * 9.5),
    gpuMemMhz: 8500,
    gpuPowerW: Math.round((24 + gpuUtil * 0.92 + (Math.random() - 0.5) * 4) * 10) / 10,
    gpuPowerLimitW: 115,
    gpuPcieGen: 4,
    gpuPcieWidth: 8,
    gpuPstate: gpuUtil > 15 ? "P0" : "P8",
    gpuDriverShort: "621.01",
    diskActivePercent: diskActive,
    diskReadMbps: diskRead,
    diskWriteMbps: diskWrite,
    diskLatencyMs: Math.round((0.4 + diskActive * 0.08 + Math.random() * 0.4) * 100) / 100,
    diskQueueLength: Math.round(Math.max(0, diskActive * 0.02 + Math.random() * 0.2) * 100) / 100,
  };
}

let mockSeedCounter = 32;

export async function getLivePerfSnapshot(): Promise<LivePerfSnapshot> {
  if (!isTauriEnv()) {
    mockSeedCounter += 1;
    return makeMockPerfSnapshot(Date.now(), mockSeedCounter);
  }
  return invoke<LivePerfSnapshot>("get_live_perf_snapshot");
}

export async function getPerfHistory(): Promise<LivePerfSnapshot[]> {
  if (!isTauriEnv()) {
    const now = Date.now();
    return Array.from({ length: 30 }, (_, i) =>
      makeMockPerfSnapshot(now - (30 - i) * 1000, i)
    );
  }
  return invoke<LivePerfSnapshot[]>("get_perf_history");
}

export async function clearPerfHistory(): Promise<void> {
  if (!isTauriEnv()) return;
  return invoke<void>("clear_perf_history");
}

/**
 * Monitor em tempo real: o backend lê os sensores numa thread própria e envia "perf-snapshot"
 * a cada intervalMs. Devolve a função que para a stream (chame ao sair da tela).
 */
export async function subscribePerfStream(
  cb: (snap: LivePerfSnapshot) => void,
  intervalMs = 1000
): Promise<() => void> {
  if (!isTauriEnv()) {
    const tick = () => {
      mockSeedCounter += 1;
      cb(makeMockPerfSnapshot(Date.now(), mockSeedCounter));
    };
    tick();
    const id = window.setInterval(tick, intervalMs);
    return () => window.clearInterval(id);
  }
  const unlisten = await listen<LivePerfSnapshot>("perf-snapshot", (ev) => cb(ev.payload));
  const generation = await invoke<number>("start_perf_stream", { intervalMs });
  return () => {
    unlisten();
    void invoke("stop_perf_stream", { generation });
  };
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

export async function getTweaksState(): Promise<Record<string, boolean>> {
  if (!isTauriEnv()) {
    return {
      "dark-mode": false,
      "show-extensions": false,
      "show-hidden": false,
      "classic-context-menu": false,
      "clean-taskbar-win11": false,
      "explorer-this-pc": false,
      "clipboard-history-on": false,
      "end-task-taskbar": false,
      "numlock-on-boot": true,
      "mouse-accel-off": false,
      "audio-no-ducking": false,
      "disable-sticky-keys": false,
      "usb-suspend-off": false,
      "ultimate-power": false,
      "game-mode": true,
      "disable-game-dvr": false,
      "fullscreen-opt-off": false,
      "mmcss-games": false,
      "startup-delay-off": false,
      "delivery-opt-off": false,
      "disable-ads": false,
      "disable-bing-search": false,
    };
  }
  return invoke<Record<string, boolean>>("get_tweaks_state");
}

export async function runQuickMode(mode: "unfreeze" | "game" | "game-off" | "clean"): Promise<QuickModeResult> {
  if (!isTauriEnv()) {
    return {
      ok: true,
      mode,
      title: "Preview",
      steps: [
        { label: "Liberar memória RAM (Working Sets + Standby List)", status: "ok", detail: "RAM em uso: 71.2% → 48.9% (3560 MB devolvidos ao sistema)." },
        { label: "Arquivos temporários do usuário (%TEMP%)", status: "ok", detail: "412.0 MB liberados (1280 itens)." },
        { label: "Renovar cache de DNS", status: "ok", detail: "Cache de DNS limpo." },
        { label: "Verificar apps travados", status: "ok", detail: "Nenhum app travado (todos respondendo)." },
      ],
      ramBeforePercent: 71.2,
      ramAfterPercent: 48.9,
      ramFreedMb: 3560,
      diskFreedMb: 412,
      message: "[Preview] Modo rápido concluído.",
    };
  }
  return invoke<QuickModeResult>("run_quick_mode", { mode });
}

export async function listHeavyProcesses(): Promise<HeavyProcess[]> {
  if (!isTauriEnv()) {
    return [
      { name: "chrome", count: 14, memMb: 2140, cpuPercent: 6.2, notResponding: false, protected: false },
      { name: "Discord", count: 6, memMb: 780, cpuPercent: 1.4, notResponding: false, protected: false },
      { name: "explorer", count: 1, memMb: 210, cpuPercent: 0.3, notResponding: false, protected: true },
    ];
  }
  return invoke<HeavyProcess[]>("list_heavy_processes");
}

export async function endProcessByName(name: string): Promise<TaskResult> {
  if (!isTauriEnv()) return { ok: true, message: `[Preview] ${name} encerrado.` };
  return invoke<TaskResult>("end_process_by_name", { name });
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

// ---------------------------------------------------------------------------
// Medal.tv
// ---------------------------------------------------------------------------

const PREVIEW_MEDAL_CONFIG: MedalConfig = {
  clipKey: "END",
  clipSeconds: 120,
  bookmarkKey: "F8",
  screenshotKey: "",
  pushToTalkKey: "",
  multipleAudioTracks: true,
  audioMode: "splitByProcess",
  splitSources: [
    { id: "game-audio", enabled: true, volume: 100 },
    { id: "MedalEncoder.exe", enabled: true, volume: 100 },
    { id: "Discord.exe", enabled: true, volume: 100 },
    { id: "Spotify.exe", enabled: true, volume: 100 },
  ],
  allPcEnabled: true,
  allPcVolume: 100,
  outputDevices: ["Auto"],
  gameAudioOnly: false,
  micDevice: "Microfone (fifine Microphone)",
  micEnabled: true,
  micGain: 100,
  monoMic: false,
  noiseSuppression: true,
  noiseGate: true,
  noiseGateThreshold: -87,
  pushToTalk: false,
  discordRpc: false,
  discordRpcSubgame: true,
  recordingPreset: "high",
  width: 1280,
  height: 720,
  targetFps: 60,
  bitrate: 10,
  codec: "H265",
  fpsMode: "VFR",
  encoder: "GPU",
  clipFolder: "C:\\Users\\ronal\\Videos\\Medal",
  showOverlay: true,
  showCursor: false,
  globalSoundAlerts: true,
  clipSavedSoundAlerts: true,
  allowNotificationPopups: true,
  icymiEnabled: false,
  launchAutomatically: true,
  startMinimized: false,
  quitOnClose: false,
  freeUpSpace: false,
  streamerMode: false,
  defaultPrivacy: "Public",
};

export async function getMedalStatus(): Promise<MedalStatus> {
  if (!isTauriEnv()) {
    return {
      installed: true,
      running: true,
      userId: "preview",
      dbPath: "C:\\Users\\ronal\\AppData\\Roaming\\Medal\\medal-preview.db",
      config: { ...PREVIEW_MEDAL_CONFIG, splitSources: PREVIEW_MEDAL_CONFIG.splitSources.map((s) => ({ ...s })) },
      mics: ["Microfone (DroidCam Audio)", "Microfone (fifine Microphone)", "Microfone (HyperX Cloud III Wireless)"],
      outputs: ["Fones de ouvido (HyperX Cloud III Wireless)", "QG240Y S3 (NVIDIA High Definition Audio)", "Realtek Digital Output (Realtek(R) Audio)"],
      gpuName: "NVIDIA GeForce RTX 4060",
      gpuCodecs: ["AV1", "H264", "H265"],
      encoderOptions: ["GPU", "CPU"],
      hasLastBackup: false,
      hasOriginalBackup: false,
      backupDir: "ForgePC_Data\\backups\\medal",
      error: null,
    };
  }
  return invoke<MedalStatus>("get_medal_status");
}

export async function saveMedalConfig(config: MedalConfig, restartMedal: boolean): Promise<TaskResult> {
  if (!isTauriEnv()) {
    return { ok: true, message: "[Preview] Configurações do Medal aplicadas.", detail: "Hotkeys, MultipleAudioTracks" };
  }
  return invoke<TaskResult>("save_medal_config", { config, restartMedal });
}

export async function restoreMedalBackup(which: "last" | "original"): Promise<TaskResult> {
  if (!isTauriEnv()) {
    return { ok: true, message: "[Preview] Configurações anteriores do Medal restauradas." };
  }
  return invoke<TaskResult>("restore_medal_backup", { which });
}

export async function openMedal(): Promise<TaskResult> {
  if (!isTauriEnv()) return { ok: true, message: "[Preview] Abrindo o Medal..." };
  return invoke<TaskResult>("open_medal");
}

export async function subscribeTaskLogs(
  cb: (ev: TaskLogEvent) => void
): Promise<UnlistenFn> {
  if (!isTauriEnv()) return () => {};
  return listen<TaskLogEvent>("task-log", (event) => cb(event.payload));
}

// ============================================================
// Storage Analyzer (SpaceSniffer-style Treemap & Cleaner)
// ============================================================

export async function listStorageDrives(): Promise<StorageDriveInfo[]> {
  if (!isTauriEnv()) {
    return [
      {
        rootPath: "C:\\",
        driveLetter: "C:",
        label: "NVMe Sistema",
        fileSystem: "NTFS",
        driveType: "Local",
        totalBytes: 1_000_204_886_016,
        freeBytes: 312_400_000_000,
        usedBytes: 687_804_886_016,
        isSystemDrive: true,
      },
      {
        rootPath: "D:\\",
        driveLetter: "D:",
        label: "Jogos & Mídia",
        fileSystem: "NTFS",
        driveType: "Local",
        totalBytes: 2_000_398_934_016,
        freeBytes: 745_200_000_000,
        usedBytes: 1_255_198_934_016,
        isSystemDrive: false,
      },
    ];
  }
  return invoke<StorageDriveInfo[]>("list_storage_drives");
}

export async function scanStorageDisk(
  rootPath: string,
  forceRescan = false
): Promise<StorageSubtreeResponse> {
  if (!isTauriEnv()) {
    const gb = 1_073_741_824;
    const mockRoot = {
      name: rootPath.replace(/\\$/, ""),
      path: rootPath,
      isDir: true,
      sizeBytes: Math.round(520 * gb),
      fileCount: 148200,
      dirCount: 18420,
      ext: "",
      category: "folder" as const,
      modifiedTs: 0,
      protection: "protected" as const,
      protectionReason: "Raiz do escaneamento.",
      isGrouped: false,
      groupedCount: 0,
      children: [
        {
          name: "Program Files (x86)",
          path: `${rootPath}Program Files (x86)`,
          isDir: true,
          sizeBytes: Math.round(215 * gb),
          fileCount: 42300,
          dirCount: 3100,
          ext: "",
          category: "folder" as const,
          modifiedTs: 0,
          protection: "protected" as const,
          protectionReason: "Pasta estrutural crítica do Windows.",
          isGrouped: false,
          groupedCount: 0,
          children: [
            {
              name: "Steam",
              path: `${rootPath}Program Files (x86)\\Steam`,
              isDir: true,
              sizeBytes: Math.round(182 * gb),
              fileCount: 28400,
              dirCount: 1920,
              ext: "",
              category: "folder" as const,
              modifiedTs: 0,
              protection: "caution" as const,
              protectionReason: "Pasta de aplicativo instalado.",
              isGrouped: false,
              groupedCount: 0,
              children: [],
            },
            {
              name: "Epic Games",
              path: `${rootPath}Program Files (x86)\\Epic Games`,
              isDir: true,
              sizeBytes: Math.round(33 * gb),
              fileCount: 9100,
              dirCount: 840,
              ext: "",
              category: "folder" as const,
              modifiedTs: 0,
              protection: "caution" as const,
              protectionReason: "Pasta de aplicativo instalado.",
              isGrouped: false,
              groupedCount: 0,
              children: [],
            },
          ],
        },
        {
          name: "Users",
          path: `${rootPath}Users`,
          isDir: true,
          sizeBytes: Math.round(168 * gb),
          fileCount: 61000,
          dirCount: 8200,
          ext: "",
          category: "folder" as const,
          modifiedTs: 0,
          protection: "protected" as const,
          protectionReason: "Pasta estrutural crítica do Windows.",
          isGrouped: false,
          groupedCount: 0,
          children: [
            {
              name: "Videos",
              path: `${rootPath}Users\\ronal\\Videos`,
              isDir: true,
              sizeBytes: Math.round(74 * gb),
              fileCount: 240,
              dirCount: 18,
              ext: "",
              category: "folder" as const,
              modifiedTs: 0,
              protection: "safe" as const,
              protectionReason: null,
              isGrouped: false,
              groupedCount: 0,
              children: [],
            },
            {
              name: "Downloads",
              path: `${rootPath}Users\\ronal\\Downloads`,
              isDir: true,
              sizeBytes: Math.round(52 * gb),
              fileCount: 840,
              dirCount: 45,
              ext: "",
              category: "folder" as const,
              modifiedTs: 0,
              protection: "safe" as const,
              protectionReason: null,
              isGrouped: false,
              groupedCount: 0,
              children: [],
            },
            {
              name: "AppData",
              path: `${rootPath}Users\\ronal\\AppData`,
              isDir: true,
              sizeBytes: Math.round(42 * gb),
              fileCount: 54000,
              dirCount: 7900,
              ext: "",
              category: "folder" as const,
              modifiedTs: 0,
              protection: "safe" as const,
              protectionReason: null,
              isGrouped: false,
              groupedCount: 0,
              children: [],
            },
          ],
        },
        {
          name: "Windows",
          path: `${rootPath}Windows`,
          isDir: true,
          sizeBytes: Math.round(44 * gb),
          fileCount: 38000,
          dirCount: 6500,
          ext: "",
          category: "folder" as const,
          modifiedTs: 0,
          protection: "protected" as const,
          protectionReason: "Pasta estrutural crítica do Windows.",
          isGrouped: false,
          groupedCount: 0,
          children: [],
        },
        {
          name: "GTA_RP_Clip_4K.mp4",
          path: `${rootPath}GTA_RP_Clip_4K.mp4`,
          isDir: false,
          sizeBytes: Math.round(28 * gb),
          fileCount: 1,
          dirCount: 0,
          ext: "mp4",
          category: "video" as const,
          modifiedTs: 0,
          protection: "safe" as const,
          protectionReason: null,
          isGrouped: false,
          groupedCount: 0,
          children: [],
        },
        {
          name: "backup_antigo.zip",
          path: `${rootPath}backup_antigo.zip`,
          isDir: false,
          sizeBytes: Math.round(19 * gb),
          fileCount: 1,
          dirCount: 0,
          ext: "zip",
          category: "archive" as const,
          modifiedTs: 0,
          protection: "safe" as const,
          protectionReason: null,
          isGrouped: false,
          groupedCount: 0,
          children: [],
        },
      ],
    };
    return {
      scanId: 1,
      scanRoot: rootPath,
      currentPath: rootPath,
      rootNode: mockRoot,
      breadcrumbs: [{ name: mockRoot.name, path: rootPath, sizeBytes: mockRoot.sizeBytes }],
      directChildren: mockRoot.children,
      largestFiles: mockRoot.children.filter((c) => !c.isDir),
      categoryStats: [
        { category: "game", label: "Dados de Jogos", sizeBytes: Math.round(215 * gb), fileCount: 35000, percent: 45 },
        { category: "video", label: "Vídeos & Clipes", sizeBytes: Math.round(102 * gb), fileCount: 241, percent: 22 },
        { category: "archive", label: "Compactados & ISOs", sizeBytes: Math.round(71 * gb), fileCount: 112, percent: 15 },
      ],
      totalScannedBytes: mockRoot.sizeBytes,
      totalScannedFiles: mockRoot.fileCount,
      totalScannedDirs: mockRoot.dirCount,
      skippedDirs: 4,
      driveTotalBytes: 1_000_204_886_016,
      driveFreeBytes: 312_400_000_000,
      scanDurationMs: 1420,
      filterApplied: false,
    };
  }
  return invoke<StorageSubtreeResponse>("scan_storage_disk", { rootPath, forceRescan });
}

export async function cancelStorageScan(): Promise<void> {
  if (!isTauriEnv()) return;
  return invoke<void>("cancel_storage_scan");
}

export async function getStorageSubtree(params: {
  scanRoot: string;
  targetPath: string;
  maxDepth?: number;
  searchQuery?: string | null;
  categoryFilter?: string | null;
  minSizeBytes?: number | null;
}): Promise<StorageSubtreeResponse> {
  if (!isTauriEnv()) {
    return scanStorageDisk(params.scanRoot, false);
  }
  return invoke<StorageSubtreeResponse>("get_storage_subtree", {
    scanRoot: params.scanRoot,
    targetPath: params.targetPath,
    maxDepth: params.maxDepth ?? 2,
    searchQuery: params.searchQuery ?? null,
    categoryFilter: params.categoryFilter ?? null,
    minSizeBytes: params.minSizeBytes ?? null,
  });
}

export async function deleteStorageItems(
  scanRoot: string,
  paths: string[],
  permanent: boolean
): Promise<StorageDeleteResult> {
  if (!isTauriEnv()) {
    return {
      ok: true,
      deletedCount: paths.length,
      failedCount: 0,
      freedBytes: 2_147_483_648,
      permanent,
      deletedPaths: paths,
      errors: [],
      message: `[Preview] ${paths.length} item(ns) limpo(s).`,
      driveFreeBytes: 315_000_000_000,
    };
  }
  return invoke<StorageDeleteResult>("delete_storage_items", {
    scanRoot,
    paths,
    permanent,
  });
}

export async function scanQuickCleanup(): Promise<CleanupItem[]> {
  if (!isTauriEnv()) {
    return [
      {
        id: "spotify-cache",
        label: "Cache do Spotify",
        description: "Músicas em cache do streaming.",
        category: "apps",
        risk: "caution",
        requiresAdmin: false,
        note: "Músicas baixadas offline podem precisar ser baixadas de novo.",
        sizeBytes: 10_600_000_000,
        fileCount: 4210,
      },
      {
        id: "user-temp",
        label: "Temporários do usuário",
        description: "Arquivos temporários (%TEMP%).",
        category: "sistema",
        risk: "safe",
        requiresAdmin: false,
        note: null,
        sizeBytes: 390_000_000,
        fileCount: 1830,
      },
    ];
  }
  return invoke<CleanupItem[]>("scan_quick_cleanup");
}

export async function runQuickCleanup(ids: string[]): Promise<CleanupRunResult> {
  if (!isTauriEnv()) {
    return {
      ok: true,
      freedBytes: 1_000_000_000,
      cleanedIds: ids,
      partialIds: [],
      message: "[Preview] Limpeza concluída.",
      driveFreeBytes: 20_000_000_000,
    };
  }
  return invoke<CleanupRunResult>("run_quick_cleanup", { ids });
}

export async function scanSpaceHotspots(): Promise<SpaceHotspot[]> {
  if (!isTauriEnv()) {
    return [
      {
        label: "Downloads",
        path: "C:\\Users\\preview\\Downloads",
        sizeBytes: 14_000_000_000,
        kind: "folder",
        hint: "Instaladores e arquivos antigos costumam ficar aqui.",
      },
    ];
  }
  return invoke<SpaceHotspot[]>("scan_space_hotspots");
}

export async function revealStorageInExplorer(path: string): Promise<void> {
  if (!isTauriEnv()) return;
  return invoke<void>("reveal_storage_in_explorer", { path });
}

export async function emptyStorageRecycleBin(driveRoot?: string | null): Promise<TaskResult> {
  if (!isTauriEnv()) {
    return { ok: true, message: "[Preview] Lixeira esvaziada." };
  }
  return invoke<TaskResult>("empty_storage_recycle_bin", { driveRoot: driveRoot ?? null });
}

export async function pickStorageFolderDialog(): Promise<string | null> {
  if (!isTauriEnv()) return null;
  const selected = await openDialog({
    directory: true,
    multiple: false,
    title: "Selecionar pasta para analisar espaço",
  });
  return typeof selected === "string" ? selected : null;
}

export async function subscribeStorageScanProgress(
  handler: (ev: StorageScanProgress) => void
): Promise<UnlistenFn> {
  if (!isTauriEnv()) return () => {};
  return listen<StorageScanProgress>("storage-scan-progress", (e) => handler(e.payload));
}

// ============================================================
// Drivers & BIOS Update Checker / Installer
// ============================================================

/** Preview (navegador): simula as etapas da varredura com os tempos aproximados do app real. */
const previewScanListeners = new Set<(ev: DriverScanStep) => void>();
const sleepMs = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function subscribeDriverScanSteps(handler: (ev: DriverScanStep) => void): Promise<UnlistenFn> {
  if (!isTauriEnv()) {
    previewScanListeners.add(handler);
    return () => previewScanListeners.delete(handler);
  }
  return listen<DriverScanStep>("driver-scan-step", (e) => handler(e.payload));
}

export async function scanDriversAndBios(): Promise<DriverBiosScanReport> {
  if (!isTauriEnv()) {
    const step = (ev: DriverScanStep) => previewScanListeners.forEach((fn) => fn(ev));
    step({ step: "local", state: "running" });
    await sleepMs(1200);
    step({ step: "local", state: "done", detail: "Gigabyte A320M-S2H-CF" });
    step({ step: "windows_update", state: "running" });
    step({ step: "nvidia", state: "running" });
    step({ step: "motherboard", state: "skipped" });
    await sleepMs(1500);
    step({ step: "nvidia", state: "done" });
    await sleepMs(3500);
    step({ step: "windows_update", state: "done" });
    return {
      bios: {
        motherboardVendor: "Gigabyte Technology Co., Ltd.",
        motherboardModel: "A320M-S2H-CF",
        cleanModel: "A320M-S2H",
        biosVendor: "American Megatrends Inc.",
        currentVersion: "F56a",
        releaseDate: "2022-07-27",
        ageDays: 1600,
        biosMode: "UEFI",
        secureBootEnabled: true,
        tpmPresent: true,
        tpmVersion: "2.0",
        status: "check_recommended",
        checkSource: "age_heuristic",
        latestVersion: null,
        latestDate: null,
        latestNotes: null,
        downloadUrl: null,
        supportPageUrl: "https://www.gigabyte.com/br/Search?kw=A320M-S2H",
        wuaUpdateId: null,
        summaryMessage:
          "BIOS F56a tem 4.4 ano(s) (2022-07-27). Nenhum firmware pendente no Windows Update — recomenda-se conferir se há versão mais nova no site oficial da Gigabyte.",
      },
      pendingUpdates: [
        {
          id: "nvidia-grd-621.47",
          name: "NVIDIA GeForce Game Ready (NVIDIA GeForce RTX 4060)",
          category: "GPU",
          manufacturer: "NVIDIA",
          currentVersion: "621.01",
          availableVersion: "621.47",
          releaseDate: "2026 dezembro 1",
          sizeMb: 1065,
          source: "nvidia_official",
          downloadUrl: "https://us.download.nvidia.com/Windows/621.47/621.47-desktop-win10-win11-64bit-international-dch-whql.exe",
          wuaUpdateId: null,
          isBiosFirmware: false,
          notes: "Driver oficial WHQL Game Ready direto dos servidores da NVIDIA.",
        },
      ],
      installedDrivers: [
        {
          deviceName: "NVIDIA GeForce RTX 4060",
          category: "GPU",
          manufacturer: "NVIDIA",
          version: "32.0.16.2101",
          driverDate: "2026-10-15",
          ageDays: 59,
          isOld: false,
        },
        {
          deviceName: "Realtek PCIe GbE Family Controller",
          category: "Rede",
          manufacturer: "Realtek",
          version: "10.68.815.2023",
          driverDate: "2023-08-15",
          ageDays: 1216,
          isOld: true,
        },
      ],
      wuaCheckedOk: true,
      wuaError: null,
      gpuCheckedOk: true,
      scannedAt: "20:45:00",
    };
  }
  return invoke<DriverBiosScanReport>("scan_drivers_and_bios");
}

export async function installWindowsDriverUpdates(
  updateIds: string[]
): Promise<TaskResult> {
  if (!isTauriEnv()) {
    return {
      ok: true,
      message: `[Preview] ${updateIds.length || "Todos os"} driver(s) instalados via Windows Update.`,
    };
  }
  return invoke<TaskResult>("install_windows_driver_updates", { updateIds });
}

export async function downloadAndRunDriverInstaller(params: {
  driverId: string;
  name: string;
  url: string;
  version: string;
}): Promise<TaskResult> {
  if (!isTauriEnv()) {
    return {
      ok: true,
      message: `[Preview] Instalador ${params.name} (${params.version}) aberto.`,
    };
  }
  return invoke<TaskResult>("download_and_run_driver_installer", {
    driverId: params.driverId,
    name: params.name,
    url: params.url,
    version: params.version,
  });
}

export async function subscribeDriverDownloadProgress(
  handler: (ev: DriverDownloadProgress) => void
): Promise<UnlistenFn> {
  if (!isTauriEnv()) return () => {};
  return listen<DriverDownloadProgress>("driver-download-progress", (e) => handler(e.payload));
}

// ============================================================
// Verified Optimizations (Windows & .ini Engine)
// ============================================================

interface PreviewVirtualIniEntry {
  gameName: string;
  platform: string;
  fileName: "Engine.ini" | "Input.ini" | "dxvk.conf";
  path: string;
  hasBackup: boolean;
  appliedIds: Set<string>;
}

const previewVerifiedWindowsStates: Record<string, boolean> = Object.fromEntries(
  VERIFIED_OPTIMIZATIONS.filter((item) => item.category === "windows").map((item) => [
    item.id,
    false,
  ])
);

const previewVirtualIniTargets: PreviewVirtualIniEntry[] = [
  {
    gameName: "SampleGame",
    platform: "WindowsClient",
    fileName: "Engine.ini",
    path: "C:\\Users\\Preview\\AppData\\Local\\SampleGame\\Saved\\Config\\WindowsClient\\Engine.ini",
    hasBackup: false,
    appliedIds: new Set<string>(),
  },
  {
    gameName: "SampleGame",
    platform: "WindowsClient",
    fileName: "Input.ini",
    path: "C:\\Users\\Preview\\AppData\\Local\\SampleGame\\Saved\\Config\\WindowsClient\\Input.ini",
    hasBackup: false,
    appliedIds: new Set<string>(),
  },
  {
    gameName: "SampleGame (DXVK)",
    platform: "Custom",
    fileName: "dxvk.conf",
    path: "C:\\Games\\SampleGame\\dxvk.conf",
    hasBackup: false,
    appliedIds: new Set<string>(),
  },
];

function findPreviewIniEntry(rawPath?: string | null): PreviewVirtualIniEntry | undefined {
  if (!rawPath) return undefined;
  const normalized = rawPath.trim().replace(/\//g, "\\").toLowerCase();
  return previewVirtualIniTargets.find(
    (entry) => entry.path.replace(/\//g, "\\").toLowerCase() === normalized
  );
}

function applyPreviewVerifiedSync(
  id: string,
  revert: boolean,
  iniPath?: string | null
): TaskResult {
  const def = VERIFIED_OPTIMIZATIONS.find((item) => item.id === id);
  if (!def) {
    return { ok: false, message: `Otimização verificada desconhecida: '${id}'.` };
  }

  if (def.category === "windows") {
    previewVerifiedWindowsStates[id] = !revert;
    return {
      ok: true,
      message: `[Preview] ${def.name} ${revert ? "revertido" : "aplicado"}.`,
    };
  }

  const trimmedPath = (iniPath ?? "").trim();
  const validation = validateClientIniPath(trimmedPath, def.expectedFileName);
  if (!validation.valid) {
    return {
      ok: false,
      message: validation.error ?? "Caminho do arquivo .ini inválido.",
    };
  }

  const entry = findPreviewIniEntry(trimmedPath);
  if (!entry) {
    return {
      ok: false,
      message: `Arquivo alvo não encontrado: ${trimmedPath}`,
    };
  }

  if (revert) {
    entry.appliedIds.delete(id);
    return {
      ok: true,
      message: `[Preview] ${def.name} revertido em ${entry.path}.`,
    };
  }

  const createdBackup = !entry.hasBackup;
  entry.hasBackup = true;
  entry.appliedIds.add(id);
  return {
    ok: true,
    message: `[Preview] ${def.name} aplicado em ${entry.path}${
      createdBackup ? " (backup .forgepc.bak criado)" : ""
    }.`,
  };
}

export async function pickIniFile(defaultPath?: string): Promise<string | null> {
  if (!isTauriEnv()) return defaultPath ?? null;
  const selected = await openDialog({
    multiple: false,
    defaultPath,
    filters: [{ name: "Configuração (.ini / .conf)", extensions: ["ini", "conf"] }],
    title: "Selecionar arquivo .ini ou .conf",
  });
  return typeof selected === "string" ? selected : null;
}

export async function scanVerifiedIniTargets(): Promise<VerifiedIniTarget[]> {
  if (!isTauriEnv()) {
    return previewVirtualIniTargets.map((entry) => ({
      gameName: entry.gameName,
      platform: entry.platform,
      fileName: entry.fileName,
      path: entry.path,
      hasBackup: entry.hasBackup,
    }));
  }
  return invoke<VerifiedIniTarget[]>("scan_verified_ini_targets");
}

export async function getVerifiedOptimizationsStatus(
  iniPaths?: Record<string, string>
): Promise<VerifiedOptimizationsStatus> {
  if (!isTauriEnv()) {
    const expectedFiles: Array<"Engine.ini" | "Input.ini" | "dxvk.conf"> = [
      "Engine.ini",
      "Input.ini",
      "dxvk.conf",
    ];
    const iniTargetsStatus: Record<string, VerifiedIniTargetStatus> = {};
    const resolvedEntries: Record<string, PreviewVirtualIniEntry | undefined> = {};

    for (const fileName of expectedFiles) {
      const raw = iniPaths?.[fileName]?.trim() ?? "";
      if (!raw) {
        iniTargetsStatus[fileName] = {
          fileName,
          path: null,
          valid: false,
          error: "Nenhum arquivo selecionado.",
          hasBackup: false,
        };
        continue;
      }
      const check = validateClientIniPath(raw, fileName);
      if (!check.valid) {
        iniTargetsStatus[fileName] = {
          fileName,
          path: raw,
          valid: false,
          error: check.error ?? "Caminho inválido.",
          hasBackup: false,
        };
        continue;
      }
      const entry = findPreviewIniEntry(raw);
      if (!entry) {
        iniTargetsStatus[fileName] = {
          fileName,
          path: raw,
          valid: false,
          error: `Arquivo alvo não encontrado: ${raw}`,
          hasBackup: false,
        };
        continue;
      }
      resolvedEntries[fileName] = entry;
      iniTargetsStatus[fileName] = {
        fileName,
        path: entry.path,
        valid: true,
        error: null,
        hasBackup: entry.hasBackup,
      };
    }

    const states: Record<string, boolean> = {};
    for (const item of VERIFIED_OPTIMIZATIONS) {
      if (item.category === "windows") {
        states[item.id] = Boolean(previewVerifiedWindowsStates[item.id]);
      } else {
        const entry = item.expectedFileName
          ? resolvedEntries[item.expectedFileName]
          : undefined;
        states[item.id] = entry ? entry.appliedIds.has(item.id) : false;
      }
    }

    return {
      states,
      systemDriveIsSsd: true,
      detectedVramGb: 8,
      iniTargetsStatus,
    };
  }
  return invoke<VerifiedOptimizationsStatus>("get_verified_optimizations_status", {
    iniPaths: iniPaths ?? {},
  });
}

export async function applyVerifiedOptimization(
  id: string,
  revert: boolean,
  iniPath?: string | null,
  vramGb?: number | null
): Promise<TaskResult> {
  if (!isTauriEnv()) {
    return applyPreviewVerifiedSync(id, revert, iniPath);
  }
  return invoke<TaskResult>("apply_verified_optimization", {
    id,
    revert,
    iniPath: iniPath ?? null,
    vramGb: vramGb ?? null,
  });
}

export async function revertVerifiedIniBackup(iniPath: string): Promise<TaskResult> {
  if (!isTauriEnv()) {
    const trimmed = iniPath.trim();
    const check = validateClientIniPath(trimmed);
    if (!check.valid) {
      return { ok: false, message: check.error ?? "Caminho inválido." };
    }
    const entry = findPreviewIniEntry(trimmed);
    if (!entry) {
      return { ok: false, message: `Arquivo alvo não encontrado: ${trimmed}` };
    }
    if (!entry.hasBackup) {
      return {
        ok: false,
        message: "Backup .forgepc.bak não encontrado para este arquivo.",
      };
    }
    entry.appliedIds.clear();
    entry.hasBackup = false;
    return {
      ok: true,
      message: `[Preview] Backup .forgepc.bak restaurado em ${entry.path}.`,
    };
  }
  return invoke<TaskResult>("revert_verified_ini_backup", { iniPath });
}

export async function applyVerifiedOptimizationsBatch(
  ids: string[],
  revert: boolean,
  iniPaths?: Record<string, string>,
  vramGb?: number | null
): Promise<VerifiedBatchItemResult[]> {
  if (!isTauriEnv()) {
    return ids.map((id) => {
      const def = VERIFIED_OPTIMIZATIONS.find((item) => item.id === id);
      const iniPath =
        def?.category === "ini" && def.expectedFileName
          ? iniPaths?.[def.expectedFileName]
          : undefined;
      const res = applyPreviewVerifiedSync(id, revert, iniPath);
      return {
        id,
        ok: res.ok,
        skipped: false,
        message: res.message,
      };
    });
  }
  return invoke<VerifiedBatchItemResult[]>("apply_verified_optimizations_batch", {
    ids,
    revert,
    iniPaths: iniPaths ?? {},
    vramGb: vramGb ?? null,
  });
}

