export type TabId =
  | "overview"
  | "postformat"
  | "storage"
  | "apps"
  | "games"
  | "files"
  | "skills"
  | "tweaks"
  | "verified"
  | "updater"
  | "settings";

export interface DiskInfo {
  drive: string;
  label: string;
  totalGb: number;
  freeGb: number;
  fileSystem?: string | null;
  model?: string | null;
  mediaType?: string | null;
  busType?: string | null;
  healthStatus?: string | null;
  partitionStyle?: string | null;
  temperatureC?: number | null;
  wearPercent?: number | null;
  powerOnHours?: number | null;
  powerOnCount?: number | null;
  healthPercent?: number | null;
  cautionSensorCount?: number | null;
  badSensorCount?: number | null;
}

export type SmartStatus = "good" | "caution" | "bad" | "unknown";

export interface SmartAttribute {
  id: string;
  name: string;
  current?: number | null;
  worst?: number | null;
  threshold?: number | null;
  rawValue: number;
  rawHex: string;
  displayValue: string;
  status: SmartStatus | string;
  issueReason?: string | null;
  isCritical: boolean;
}

export interface DiskSmartReport {
  deviceIndex: number;
  devicePath: string;
  driveLetters: string[];
  model: string;
  serialNumber?: string | null;
  firmware?: string | null;
  mediaType: string;
  busType: string;
  interfaceLabel: string;
  sizeBytes: number;
  sizeGb: number;
  rotationRateRpm?: number | null;
  healthStatus: SmartStatus | string;
  healthLabel: string;
  healthPercent?: number | null;
  temperatureC?: number | null;
  tempStatus: SmartStatus | string;
  powerOnCount?: number | null;
  startStopCount?: number | null;
  powerOnHours?: number | null;
  totalHostReadsGb?: number | null;
  totalHostWritesGb?: number | null;
  unsafeShutdowns?: number | null;
  availableSparePercent?: number | null;
  availableSpareThreshold?: number | null;
  percentageUsed?: number | null;
  mediaErrors?: number | null;
  features: string[];
  attributes: SmartAttribute[];
  cautionCount: number;
  badCount: number;
  alerts: string[];
  smartSource: string;
  requiresAdminForSmart: boolean;
  smartNote?: string | null;
}

export interface DiskHealthScanResult {
  disks: DiskSmartReport[];
  isAdmin: boolean;
  scannedAt: string;
  totalCautionSensors: number;
  totalBadSensors: number;
}

export interface GpuInfo {
  name: string;
  vendor: string;
  driverVersion: string;
  vramGb: number;
  driverDate?: string | null;
  resolution?: string | null;
  refreshHz?: number | null;
  dacType?: string | null;
}

export interface RamModuleInfo {
  manufacturer: string;
  partNumber: string;
  capacityGb: number;
  speedMhz: number;
  voltageMv?: number | null;
  slot: string;
}

export interface PeripheralMatch {
  brand: string;
  deviceName: string;
  category: string;
}

export interface DriverRecommendation {
  id: string;
  name: string;
  reason: string;
  category: string;
  sourceType: "winget" | "github" | "direct" | "url_page";
  wingetId?: string | null;
  githubRepo?: string | null;
  assetPattern?: string | null;
  url?: string | null;
}

export interface HardwareInfo {
  hostname: string;
  osName: string;
  osBuild: string;
  cpuName: string;
  cpuVendor: string;
  cpuCores: number;
  cpuThreads: number;
  cpuSocket?: string | null;
  cpuBaseMhz?: number | null;
  cpuL2Kb?: number | null;
  cpuL3Kb?: number | null;
  cpuVirtualization?: boolean | null;
  cpuArchitecture?: string | null;
  ramTotalGb: number;
  ramSpeedMhz?: number | null;
  ramType?: string | null;
  ramSlotsUsed?: number | null;
  ramSlotsTotal?: number | null;
  ramMaxGb?: number | null;
  ramModules?: RamModuleInfo[];
  motherboardVendor: string;
  motherboardModel: string;
  biosVersion?: string | null;
  biosDate?: string | null;
  biosVendor?: string | null;
  networkAdapter?: string | null;
  networkLinkSpeed?: string | null;
  gpus: GpuInfo[];
  disks: DiskInfo[];
  peripherals: PeripheralMatch[];
  recommendations: DriverRecommendation[];
  isAdmin: boolean;
}

export interface AppItem {
  id: string;
  name: string;
  description: string;
  category: string;
  sourceType: "winget" | "github" | "direct" | "url_page";
  wingetId?: string | null;
  githubRepo?: string | null;
  assetPattern?: string | null;
  directUrl?: string | null;
  targetDir?: string | null;
  tags: string[];
  hardwareMatch?: string | null;
  /** Fonte do winget: "winget" (padrão) ou "msstore" (apps da Microsoft Store). */
  wingetSource?: "winget" | "msstore" | null;
  /** Argumentos do instalador repassados via `winget --override`. */
  wingetOverride?: string | null;
}

export interface GameModAction {
  id: string;
  name: string;
  description: string;
  actionType: "github_zip" | "github_file" | "direct_zip" | "direct_file" | "write_file";
  githubRepo?: string | null;
  assetPattern?: string | null;
  url?: string | null;
  relativeTargetPath: string;
  fileContent?: string | null;
  fileName?: string | null;
}

export interface GameSnippet {
  id: string;
  label: string;
  code: string;
  hint?: string | null;
}

export interface GameChecklistStep {
  id: string;
  text: string;
  done: boolean;
}

export interface GameLink {
  id: string;
  label: string;
  url: string;
}

export interface GameGuide {
  id: string;
  name: string;
  iconEmoji: string;
  accent: "sky" | "amber" | "emerald" | "violet" | "rose";
  mode: "hybrid" | "auto" | "manual";
  gameFolder: string;
  configFolder?: string | null;
  summary: string;
  autoActions: GameModAction[];
  snippets: GameSnippet[];
  checklist: GameChecklistStep[];
  links: GameLink[];
}

export interface CustomFileTask {
  id: string;
  name: string;
  category: "Addons de Apps" | "Dotfiles" | "Ferramentas Portáteis" | "Fontes & Visual" | "Scripts";
  description: string;
  /** merge_ini: mescla as chaves no arquivo existente (ex.: .gitconfig) sem apagar o resto. */
  actionType: "github_zip" | "direct_zip" | "direct_file" | "write_file" | "merge_ini";
  githubRepo?: string | null;
  assetPattern?: string | null;
  url?: string | null;
  targetDir: string;
  fileName?: string | null;
  fileContent?: string | null;
}

export interface BatteryAlertSettings {
  /** Ativa ou desativa notificações do Windows para bateria de periféricos. */
  enabled: boolean;
  /** Porcentagem mínima (5–50) para disparar o alerta de bateria baixa. */
  lowThreshold: number;
  /** Notificar quando algum periférico carregando atingir 100%. */
  notifyFull: boolean;
  /** Tocar som padrão de notificação do Windows. */
  sound: boolean;
  /** Monitorar mouse sem fio. */
  mouse: boolean;
  /** Monitorar headset sem fio. */
  headset: boolean;
  /** Monitorar controle sem fio. */
  controller: boolean;
}

export interface UserProfile {
  version: number;
  remoteSyncUrl?: string | null;
  customInstallDir?: string | null;
  onboardingDone?: boolean;
  /** Última aba aberta (restaurada na próxima abertura). */
  lastTab?: TabId | null;
  /** Ordem das abas na barra lateral (Configurações → Interface). Ausente = ordem padrão. */
  tabOrder?: TabId[] | null;
  /** Data local (AAAA-MM-DD) da última abertura com a animação completa. */
  lastFullIntroDate?: string | null;
  /** Preset portátil do Medal.tv (restaurado depois de formatar). */
  medalPreset?: MedalConfig | null;
  /** Configurações de notificação do Windows para bateria de periféricos. */
  batteryAlerts?: BatteryAlertSettings | null;
  apps: AppItem[];
  games: GameGuide[];
  customFiles: CustomFileTask[];
  appliedTweaks: string[];
}

export interface WingetUpgradeItem {
  name: string;
  id: string;
  currentVersion: string;
  availableVersion: string;
  source: string;
}

export interface PortablePaths {
  exeDir: string;
  dataDir: string;
  downloadsDir: string;
  backupsDir: string;
  profilePath: string;
  isPortableNextToExe: boolean;
}

export interface TaskLogEvent {
  timestamp: string;
  level: "info" | "success" | "warn" | "error";
  source: string;
  message: string;
}

export interface TaskResult {
  ok: boolean;
  message: string;
  detail?: string | null;
}

export interface FivemGraphicsStatus {
  settingsPath: string;
  citizenfxDir: string;
  exists: boolean;
  activePreset: "ultra" | "low" | "custom" | "missing";
  currentXmlGpu?: string | null;
}

export type FivemCitizenPackId = "ks_v3" | "priv_psiu" | "massinha_catatau";
export type FivemCitizenOption = "keep" | FivemCitizenPackId;

export interface FivemCitizenPackInfo {
  id: FivemCitizenPackId | string;
  name: string;
  shortName: string;
  mode: "ultra" | "low" | string;
  description: string;
  assetName: string;
  sizeMb: number;
  cached: boolean;
  cachedSizeMb: number;
}

export interface FivemCitizensStatus {
  fivemFound: boolean;
  fivemAppDir: string;
  citizenDir: string;
  citizenExists: boolean;
  installedCitizen: FivemCitizenPackId | "custom" | "missing" | string;
  citizensCacheDir: string;
  packs: FivemCitizenPackInfo[];
}

export interface FivemCitizenProgress {
  citizenId: string;
  percent: number;
  downloadedMb: number;
  totalMb: number;
  stage: "downloading" | "verifying" | "replacing" | "done" | string;
}

export interface ValorantDisplayStatus {
  primaryDevice: string;
  currentWidth: number;
  currentHeight: number;
  currentHz: number;
  has1568Mode: boolean;
  mode1568Hz: number;
  has1024Mode: boolean;
  mode1024Hz: number;
  has1100Mode: boolean;
  mode1100Hz: number;
  isFullscreenScaling: boolean;
  nvidiaDriverReady: boolean;
}

export interface MonitorDisplayInfo {
  deviceName: string;
  friendlyName: string;
  isPrimary: boolean;
  width: number;
  height: number;
  currentHz: number;
  maxHz: number;
  needsBoost: boolean;
}

export interface FivemPluginStatus {
  installed: boolean;
  source: "plugin" | "embedded" | "none" | string;
  path: string;
  pluginsDir: string;
  sizeMb: number;
  entryCount: number;
}

export interface PluginDownloadProgress {
  pluginId: string;
  percent: number;
  downloadedMb: number;
  totalMb: number;
  stage: string;
}

export interface SelfUpdateInfo {
  currentVersion: string;
  latestVersion: string;
  updateAvailable: boolean;
  releaseUrl: string;
  downloadUrl?: string | null;
  assetSizeMb: number;
  notes: string;
  statusMessage: string;
  checkedOk: boolean;
}

export interface SelfUpdateProgress {
  percent: number;
  downloadedMb: number;
  totalMb: number;
  stage: string;
}

export interface MouseBatteryInfo {
  deviceName: string;
  brand: string;
  percent: number;
  charging: boolean;
  connected: boolean;
  connection: string;
}

export interface PeripheralBatteries {
  mouse: MouseBatteryInfo | null;
  headset: MouseBatteryInfo | null;
  controller: MouseBatteryInfo | null;
}

export interface LivePerfSnapshot {
  timestampMs: number;
  cpuPercent: number;
  cpuUserPercent: number;
  cpuKernelPercent: number;
  cpuCoresPercent: number[];
  cpuFreqMhz?: number | null;
  cpuAvgFreqMhz?: number | null;
  cpuMaxMhz?: number | null;
  cpuTempC?: number | null;
  uptimeSecs: number;
  processCount: number;
  threadCount: number;
  handleCount: number;
  ramPercent: number;
  ramUsedMb: number;
  ramTotalMb: number;
  ramAvailableMb: number;
  ramCommitUsedMb: number;
  ramCommitLimitMb: number;
  ramCommitPeakMb: number;
  ramCacheMb: number;
  ramPagedPoolMb: number;
  ramNonpagedPoolMb: number;
  ramPagefileUsedMb: number;
  ramPagefileTotalMb: number;
  gpuPercent?: number | null;
  gpuMemUtilPercent?: number | null;
  gpuVideoPercent?: number | null;
  vramUsedMb?: number | null;
  vramTotalMb?: number | null;
  gpuTempC?: number | null;
  gpuTempLimitC?: number | null;
  gpuFanRpm?: number | null;
  gpuFanPercent?: number | null;
  gpuCoreMhz?: number | null;
  gpuMemMhz?: number | null;
  gpuPowerW?: number | null;
  gpuPowerLimitW?: number | null;
  gpuPcieGen?: number | null;
  gpuPcieWidth?: number | null;
  gpuPstate?: string | null;
  gpuDriverShort?: string | null;
  diskActivePercent?: number | null;
  diskReadMbps?: number | null;
  diskWriteMbps?: number | null;
  diskLatencyMs?: number | null;
  diskQueueLength?: number | null;
}

export interface RamCleanResult {
  ok: boolean;
  beforePercent: number;
  afterPercent: number;
  beforeUsedMb: number;
  afterUsedMb: number;
  freedMb: number;
  availableMb: number;
  tempFreedMb: number;
  message: string;
}

export interface StartupItem {
  id: string;
  name: string;
  rawName: string;
  command: string;
  scope: string;
  scopeLabel: string;
  enabled: boolean;
  isSystem: boolean;
}

export interface DnsBenchResult {
  id: string;
  name: string;
  tag: string;
  primary: string;
  secondary: string;
  avgMs?: number | null;
  minMs?: number | null;
  reachable: boolean;
  isFastest: boolean;
}

export interface ActiveDnsInfo {
  adapter: string;
  servers: string[];
}

export interface KsGraphicStatus {
  payloadReady: boolean;
  fivemFound: boolean;
  gtaFound: boolean;
  fivemPluginsDir: string;
  fivemModsDir: string;
  gtaDir: string;
  gtaAudioSfxDir: string;
  gtaAudioSfxFound: boolean;
  iksiInstalledFivem: boolean;
  iksiInstalledGta: boolean;
  iksmInstalledCount: number;
  iksmTotalCount: number;
  soundModInstalled: boolean;
  soundBackupAvailable: boolean;
}

export interface FivemCacheStatus {
  fivemFound: boolean;
  dataDir: string;
  cacheSizeMb: number;
}

export interface ReShadeStatus {
  installed: boolean;
  shadersInstalled: boolean;
  payloadReady: boolean;
  pluginsDir: string;
  iniPath: string;
  defaultPresetsDir: string;
  presetsFolder: string;
  presetPath: string;
  availablePresets: string[];
  keyOverlay: string;
  keyScreenshot: string;
  screenshotPath: string;
}

export interface ReShadeConfig {
  keyOverlay: string;
  keyScreenshot: string;
  screenshotPath: string;
  presetPath: string;
}

export interface KeybindEntry {
  id: string;
  category: "voice" | "aircraft" | string;
  label: string;
  target: "user_xml" | "fivem_cfg" | string;
  inputId: string;
  source: "IOMS_KEYBOARD" | "IOMS_MOUSE_BUTTON" | string;
  key: string;
}

export interface FivemKeybindsStatus {
  fivemUserXmlPath: string;
  fivemUserXmlExists: boolean;
  fivemCfgPath: string;
  fivemCfgExists: boolean;
  gtaProfileXmlPaths: string[];
  backupAvailable: boolean;
  entries: KeybindEntry[];
}

export type TweakCategory = "Desempenho & Jogos" | "Rede & Latência" | "Interface" | "Privacidade" | "Debloat";

export interface TweakDefinition {
  id: string;
  name: string;
  category: TweakCategory;
  risk: "Seguro" | "Avançado";
  needsAdmin: boolean;
  /** O que o ajuste faz, em uma frase. */
  description: string;
  reversible: boolean;
  /** Efeito esperado no uso real. */
  impact: "Alto" | "Médio" | "Baixo" | "Visual";
  /** Lista exata do que muda no Windows (chaves, serviços, planos). */
  changes: string[];
  /** Quando o efeito só aparece depois de reiniciar o PC. */
  needsReboot?: boolean;
  /** Entra no botão "Aplicar recomendados". */
  recommended?: boolean;
}

export interface QuickStep {
  label: string;
  status: "ok" | "warn" | "skip";
  detail: string;
}

export interface QuickModeResult {
  ok: boolean;
  mode: string;
  title: string;
  steps: QuickStep[];
  ramBeforePercent: number | null;
  ramAfterPercent: number | null;
  ramFreedMb: number;
  diskFreedMb: number;
  message: string;
}

export interface HeavyProcess {
  name: string;
  count: number;
  memMb: number;
  cpuPercent: number;
  notResponding: boolean;
  protected: boolean;
}

// ============================================================
// Storage Analyzer (SpaceSniffer-style Treemap & Cleaner)
// ============================================================

export interface StorageDriveInfo {
  rootPath: string;
  driveLetter: string;
  label: string;
  fileSystem: string;
  driveType: string;
  totalBytes: number;
  freeBytes: number;
  usedBytes: number;
  isSystemDrive: boolean;
}

export type StorageFileCategory =
  | "folder"
  | "video"
  | "archive"
  | "installer"
  | "game"
  | "image"
  | "audio"
  | "code"
  | "cache"
  | "system"
  | "other"
  | "grouped"
  | "free";

export interface StorageNodeDto {
  name: string;
  path: string;
  isDir: boolean;
  sizeBytes: number;
  fileCount: number;
  dirCount: number;
  ext: string;
  category: StorageFileCategory | string;
  modifiedTs: number;
  protection: "safe" | "caution" | "protected" | string;
  protectionReason?: string | null;
  isGrouped: boolean;
  groupedCount: number;
  children: StorageNodeDto[];
}

export interface StorageBreadcrumb {
  name: string;
  path: string;
  sizeBytes: number;
}

export interface StorageExtensionStat {
  category: string;
  label: string;
  sizeBytes: number;
  fileCount: number;
  percent: number;
}

export interface StorageSubtreeResponse {
  scanId: number;
  scanRoot: string;
  currentPath: string;
  rootNode: StorageNodeDto;
  breadcrumbs: StorageBreadcrumb[];
  directChildren: StorageNodeDto[];
  largestFiles: StorageNodeDto[];
  categoryStats: StorageExtensionStat[];
  totalScannedBytes: number;
  totalScannedFiles: number;
  totalScannedDirs: number;
  skippedDirs: number;
  driveTotalBytes: number;
  driveFreeBytes: number;
  scanDurationMs: number;
  filterApplied: boolean;
}

export interface StorageScanProgress {
  scanId: number;
  rootPath: string;
  scannedBytes: number;
  scannedFiles: number;
  scannedDirs: number;
  skippedDirs: number;
  currentPath: string;
  elapsedMs: number;
  done: boolean;
  cancelled: boolean;
  previewRoot?: StorageNodeDto | null;
}

export interface CleanupItem {
  id: string;
  label: string;
  description: string;
  category: "sistema" | "jogos" | "navegador" | "apps" | "dev" | string;
  risk: "safe" | "caution" | string;
  requiresAdmin: boolean;
  note: string | null;
  sizeBytes: number;
  fileCount: number;
}

export interface CleanupRunResult {
  ok: boolean;
  freedBytes: number;
  cleanedIds: string[];
  partialIds: string[];
  message: string;
  driveFreeBytes: number;
}

export interface SpaceHotspot {
  label: string;
  path: string;
  sizeBytes: number;
  kind: "folder" | "system" | string;
  hint: string | null;
}

export interface StorageDeleteResult {
  ok: boolean;
  deletedCount: number;
  failedCount: number;
  freedBytes: number;
  permanent: boolean;
  deletedPaths: string[];
  errors: string[];
  message: string;
  driveFreeBytes: number;
}

// ============================================================
// Drivers & BIOS Update Checker / Installer
// ============================================================

export interface BiosUpdateInfo {
  motherboardVendor: string;
  motherboardModel: string;
  cleanModel: string;
  biosVendor: string;
  currentVersion: string;
  releaseDate: string;
  ageDays?: number | null;
  biosMode: string;
  secureBootEnabled?: boolean | null;
  tpmPresent?: boolean | null;
  tpmVersion?: string | null;
  status: "update_available" | "up_to_date" | "check_recommended" | "recent" | string;
  checkSource: "windows_update_capsule" | "asus_api" | "age_heuristic" | string;
  latestVersion?: string | null;
  latestDate?: string | null;
  latestNotes?: string | null;
  downloadUrl?: string | null;
  supportPageUrl: string;
  wuaUpdateId?: string | null;
  summaryMessage: string;
}

export interface DriverUpdateItem {
  id: string;
  name: string;
  category: string;
  manufacturer: string;
  currentVersion?: string | null;
  availableVersion: string;
  releaseDate?: string | null;
  sizeMb: number;
  source: "nvidia_official" | "windows_update" | "vendor_page" | string;
  downloadUrl?: string | null;
  wuaUpdateId?: string | null;
  isBiosFirmware: boolean;
  notes?: string | null;
}

export interface InstalledDriverItem {
  deviceName: string;
  category: string;
  manufacturer: string;
  version: string;
  driverDate: string;
  ageDays?: number | null;
  isOld: boolean;
}

export interface DriverBiosScanReport {
  bios: BiosUpdateInfo;
  pendingUpdates: DriverUpdateItem[];
  installedDrivers: InstalledDriverItem[];
  wuaCheckedOk: boolean;
  wuaError?: string | null;
  gpuCheckedOk: boolean;
  scannedAt: string;
}

export type DriverScanStepId = "local" | "windows_update" | "nvidia" | "motherboard";
export type DriverScanStepState = "running" | "done" | "skipped" | "error";

export interface DriverScanStep {
  step: DriverScanStepId;
  state: DriverScanStepState;
  detail?: string | null;
}

export interface DriverDownloadProgress {
  driverId: string;
  percent: number;
  downloadedMb: number;
  totalMb: number;
  stage: "downloading" | "launching" | "done" | string;
}

// ---------------------------------------------------------------------------
// Medal.tv (espelho de models.rs)
// ---------------------------------------------------------------------------

export interface MedalAudioSource {
  /** "game-audio" ou o executável (ex.: "Discord.exe"). */
  id: string;
  enabled: boolean;
  volume: number;
}

export type MedalAudioMode = "splitByProcess" | "allPcAudio";
export type MedalRecordingPreset = "low" | "high" | "fullHD" | "custom";

export interface MedalConfig {
  clipKey: string;
  clipSeconds: number;
  bookmarkKey: string;
  screenshotKey: string;
  pushToTalkKey: string;
  multipleAudioTracks: boolean;
  audioMode: MedalAudioMode;
  splitSources: MedalAudioSource[];
  allPcEnabled: boolean;
  allPcVolume: number;
  /** "Auto" = padrão do Windows. */
  outputDevices: string[];
  gameAudioOnly: boolean;
  micDevice: string;
  micEnabled: boolean;
  micGain: number;
  monoMic: boolean;
  noiseSuppression: boolean;
  noiseGate: boolean;
  noiseGateThreshold: number;
  pushToTalk: boolean;
  discordRpc: boolean;
  discordRpcSubgame: boolean;
  recordingPreset: MedalRecordingPreset;
  width: number;
  height: number;
  targetFps: number;
  bitrate: number;
  codec: string;
  fpsMode: string;
  encoder: string;
  clipFolder: string;
  showOverlay: boolean;
  showCursor: boolean;
  globalSoundAlerts: boolean;
  clipSavedSoundAlerts: boolean;
  allowNotificationPopups: boolean;
  icymiEnabled: boolean;
  launchAutomatically: boolean;
  startMinimized: boolean;
  quitOnClose: boolean;
  freeUpSpace: boolean;
  streamerMode: boolean;
  defaultPrivacy: "Public" | "Unlisted";
}

export interface MedalStatus {
  installed: boolean;
  running: boolean;
  userId?: string | null;
  dbPath?: string | null;
  config?: MedalConfig | null;
  mics: string[];
  outputs: string[];
  gpuName?: string | null;
  gpuCodecs: string[];
  encoderOptions: string[];
  hasLastBackup: boolean;
  hasOriginalBackup: boolean;
  backupDir?: string | null;
  error?: string | null;
}

// ---------------------------------------------------------------------------
// Verified Optimizations (Research-backed Windows & .ini catalog)
// ---------------------------------------------------------------------------

export type VerifiedOptimizationCategory = "windows" | "ini";
export type VerifiedIniFileName = "Engine.ini" | "Input.ini" | "dxvk.conf";

export interface VerifiedOptimizationDef {
  id: string;
  name: string;
  category: VerifiedOptimizationCategory;
  subCategory: string;
  targetHint?: string;
  expectedFileName?: VerifiedIniFileName;
  risk: "Seguro" | "Avançado";
  needsAdmin: boolean;
  needsReboot: boolean;
  reversible: boolean;
  objectiveGain: string;
  noLossRationale: string;
  mechanism: string[];
  guardrails: string;
  sourceName: string;
  sourceUrl: string;
}

export interface ExcludedTweakNote {
  id: string;
  name: string;
  verdict: "Placebo" | "Degradação Visual" | "Risco de Estabilidade/Segurança";
  reason: string;
  sourceName: string;
  sourceUrl: string;
}

export interface VerifiedIniTarget {
  gameName: string;
  platform: string;
  fileName: string;
  path: string;
  hasBackup: boolean;
}

export interface VerifiedIniTargetStatus {
  fileName: string;
  path: string | null;
  valid: boolean;
  error: string | null;
  hasBackup: boolean;
}

export interface VerifiedOptimizationsStatus {
  states: Record<string, boolean>;
  systemDriveIsSsd: boolean | null;
  detectedVramGb: number | null;
  iniTargetsStatus: Record<string, VerifiedIniTargetStatus>;
}

export interface VerifiedBatchItemResult {
  id: string;
  ok: boolean;
  skipped: boolean;
  message: string;
}


export interface WingetStatus {
  available: boolean;
  version?: string | null;
  message: string;
}
