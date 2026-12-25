import type {
  GameActivationMode,
  GameAutoProfile,
  GameAutoProfilesConfig,
  GameProfileModeOverride,
} from "../types";

export const GAME_LAUNCH_DELAY_MIN = 0;
export const GAME_LAUNCH_DELAY_MAX = 15;

export const COMMON_CLOSE_APP_SUGGESTIONS: { exe: string; label: string }[] = [
  { exe: "chrome.exe", label: "Google Chrome" },
  { exe: "brave.exe", label: "Brave Browser" },
  { exe: "msedge.exe", label: "Microsoft Edge" },
  { exe: "opera.exe", label: "Opera / GX" },
  { exe: "Spotify.exe", label: "Spotify" },
  { exe: "Wallpaper32.exe", label: "Wallpaper Engine" },
  { exe: "EpicGamesLauncher.exe", label: "Epic Games Launcher" },
  { exe: "steamwebhelper.exe", label: "Steam WebHelper" },
];

export const RESOLUTION_PRESETS: { label: string; width: number; height: number }[] = [
  { label: "1568 × 1080 (Esticada VALORANT/FiveM)", width: 1568, height: 1080 },
  { label: "1440 × 1080 (4:3 Full HD)", width: 1440, height: 1080 },
  { label: "1280 × 960 (4:3 Clássica)", width: 1280, height: 960 },
  { label: "1100 × 1080 (Ultra Esticada)", width: 1100, height: 1080 },
  { label: "1024 × 1024 (1:1)", width: 1024, height: 1024 },
];

export const DEFAULT_GAME_AUTO_PROFILES: GameAutoProfile[] = [
  {
    id: "auto-valorant",
    name: "VALORANT",
    processNames: ["VALORANT-Win64-Shipping.exe"],
    enabled: true,
    // Mesmo se o usuário colocar o modo global em "Automático", VALORANT começa em "Perguntar antes"
    // por cautela (evita mudar resolução se abriu só para ver a loja ou conversar).
    modeOverride: "ask",
    // Opt-in explícito para resolução no VALORANT.
    switchResolution: false,
    targetWidth: 1568,
    targetHeight: 1080,
    targetHz: null,
    powerPlanHighPerf: true,
    cleanRamStandby: false,
    closeProcesses: [],
    restoreOnExit: true,
    antiCheatLevel: "kernel",
    antiCheatNote:
      "Riot Vanguard (Ring 0): o ForgePC usa apenas APIs nativas do Windows (WTSEnumerateProcessesW sem OpenProcess, ChangeDisplaySettingsEx igual às Configurações de Tela e powercfg) — sem WinExp, sem hooks e sem ler memória do jogo. Como a Riot não mantém whitelist oficial de utilitários, prefira 'Perguntar antes' ou 'Preparar antes de abrir' (aplica antes do jogo iniciar e restaura sozinho quando ele fechar).",
  },
  {
    id: "auto-fivem",
    name: "FiveM / GTA V",
    processNames: ["FiveM.exe", "FiveM*GTAProcess.exe", "GTA5.exe"],
    enabled: true,
    modeOverride: "inherit",
    switchResolution: false,
    targetWidth: 1568,
    targetHeight: 1080,
    targetHz: null,
    powerPlanHighPerf: true,
    cleanRamStandby: true,
    closeProcesses: [],
    restoreOnExit: true,
    antiCheatLevel: "standard",
    antiCheatNote:
      "Detecção passiva por nome de processo com debounce na saída para evitar trocas durante reconexões de servidor no FiveM.",
  },
];

export const DEFAULT_GAME_AUTO_PROFILES_CONFIG: GameAutoProfilesConfig = {
  // SEMPRE desligado por padrão: só monitora quando o usuário ativar explicitamente.
  enabled: false,
  activationMode: "ask",
  launchDelaySecs: 3,
  notifyWindows: true,
  profiles: DEFAULT_GAME_AUTO_PROFILES,
};

function sanitizeActivationMode(raw: unknown): GameActivationMode {
  return raw === "auto" ? "auto" : "ask";
}

function sanitizeModeOverride(raw: unknown): GameProfileModeOverride {
  if (raw === "ask" || raw === "auto" || raw === "manual" || raw === "inherit") {
    return raw;
  }
  return "inherit";
}

function sanitizeExeList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const clean = item.trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
  }
  return out;
}

export function normalizeGameAutoProfilesConfig(
  raw: Partial<GameAutoProfilesConfig> | null | undefined
): GameAutoProfilesConfig {
  const delayRaw = Number(raw?.launchDelaySecs);
  const launchDelaySecs = Number.isFinite(delayRaw)
    ? Math.min(GAME_LAUNCH_DELAY_MAX, Math.max(GAME_LAUNCH_DELAY_MIN, Math.round(delayRaw)))
    : DEFAULT_GAME_AUTO_PROFILES_CONFIG.launchDelaySecs;

  const profiles: GameAutoProfile[] =
    Array.isArray(raw?.profiles) && raw.profiles.length > 0
      ? raw.profiles
          .filter((p): p is GameAutoProfile => Boolean(p && typeof p.id === "string" && typeof p.name === "string"))
          .map((p) => {
            const w = typeof p.targetWidth === "number" && p.targetWidth >= 640 ? Math.round(p.targetWidth) : null;
            const h = typeof p.targetHeight === "number" && p.targetHeight >= 480 ? Math.round(p.targetHeight) : null;
            const hz = typeof p.targetHz === "number" && p.targetHz >= 30 ? Math.round(p.targetHz) : null;
            return {
              id: p.id.trim() || `game-${Date.now()}`,
              name: p.name.trim() || "Jogo",
              processNames: sanitizeExeList(p.processNames),
              enabled: p.enabled !== false,
              modeOverride: sanitizeModeOverride(p.modeOverride),
              switchResolution: Boolean(p.switchResolution && w && h),
              targetWidth: w,
              targetHeight: h,
              targetHz: hz,
              powerPlanHighPerf: p.powerPlanHighPerf !== false,
              cleanRamStandby: Boolean(p.cleanRamStandby),
              closeProcesses: sanitizeExeList(p.closeProcesses),
              restoreOnExit: p.restoreOnExit !== false,
              antiCheatLevel:
                p.antiCheatLevel === "kernel" || p.antiCheatLevel === "standard" || p.antiCheatLevel === "none"
                  ? p.antiCheatLevel
                  : "none",
              antiCheatNote: typeof p.antiCheatNote === "string" && p.antiCheatNote.trim() ? p.antiCheatNote.trim() : null,
            };
          })
      : DEFAULT_GAME_AUTO_PROFILES.map((p) => ({
          ...p,
          processNames: [...p.processNames],
          closeProcesses: [...p.closeProcesses],
        }));

  return {
    enabled: Boolean(raw?.enabled),
    activationMode: sanitizeActivationMode(raw?.activationMode),
    launchDelaySecs,
    notifyWindows: raw?.notifyWindows !== false,
    profiles,
  };
}

/** Resolve qual modo efetivo vale para um perfil específico ("ask" | "auto" | "manual"). */
export function resolveEffectiveProfileMode(
  profile: GameAutoProfile,
  globalMode: GameActivationMode
): "ask" | "auto" | "manual" {
  if (profile.modeOverride === "inherit") return globalMode;
  return profile.modeOverride;
}

/** Lista legível de tudo o que o perfil vai executar. */
export function describeProfileActions(profile: GameAutoProfile): string[] {
  const actions: string[] = [];
  if (profile.switchResolution && profile.targetWidth && profile.targetHeight) {
    const hz = profile.targetHz ? ` @${profile.targetHz}Hz` : "";
    actions.push(`Resolução ${profile.targetWidth}×${profile.targetHeight}${hz}`);
  }
  if (profile.powerPlanHighPerf) {
    actions.push("Energia: Alto Desempenho");
  }
  if (profile.cleanRamStandby) {
    actions.push("Limpar cache de RAM (Standby)");
  }
  if (profile.closeProcesses.length > 0) {
    actions.push(
      profile.closeProcesses.length === 1
        ? `Fechar ${profile.closeProcesses[0]}`
        : `Fechar ${profile.closeProcesses.length} apps`
    );
  }
  return actions;
}
