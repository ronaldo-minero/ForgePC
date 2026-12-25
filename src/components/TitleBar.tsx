import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  Activity,
  BatteryCharging,
  BatteryFull,
  BatteryLow,
  BatteryMedium,
  Gamepad2,
  Headphones,
  Minus,
  Mouse,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Square,
  X,
  Zap,
} from "lucide-react";
import { isTauriEnv, relaunchAsAdmin } from "../lib/tauriBridge";
import type { GameWatcherState, MouseBatteryInfo, PeripheralBatteries } from "../types";

interface TitleBarProps {
  isAdmin: boolean;
  appVersion: string;
  activeTaskLabel: string | null;
  batteries: PeripheralBatteries;
  onRefreshBatteries?: () => void;
  gameWatcherState?: GameWatcherState | null;
  onOpenGameProfiles?: () => void;
  onRestoreGameSession?: () => void;
}

export function TitleBar({
  isAdmin,
  appVersion,
  activeTaskLabel,
  batteries,
  onRefreshBatteries,
  gameWatcherState,
  onOpenGameProfiles,
  onRestoreGameSession,
}: TitleBarProps) {
  const handleMin = async () => {
    if (isTauriEnv()) await getCurrentWindow().minimize();
  };
  const handleMax = async () => {
    if (isTauriEnv()) await getCurrentWindow().toggleMaximize();
  };
  const handleClose = async () => {
    if (isTauriEnv()) await getCurrentWindow().close();
  };

  const renderBatteryIcon = (info: MouseBatteryInfo) => {
    if (!info.connected) return null;
    if (info.charging) return <BatteryCharging className="w-3.5 h-3.5 text-white" />;
    if (info.percent >= 70) return <BatteryFull className="w-3.5 h-3.5 text-zinc-200" />;
    if (info.percent >= 25) return <BatteryMedium className="w-3.5 h-3.5 text-zinc-300" />;
    return <BatteryLow className="w-3.5 h-3.5 text-white" />;
  };

  const renderPeripheralPill = (
    info: MouseBatteryInfo,
    kind: "headset" | "mouse" | "controller"
  ) => {
    const Icon = kind === "headset" ? Headphones : kind === "controller" ? Gamepad2 : Mouse;
    const statusLabel = !info.connected
      ? "Desligado / Desconectado"
      : info.charging
        ? `${info.percent}% (Carregando)`
        : `${info.percent}%`;

    return (
      <button
        onClick={() => onRefreshBatteries?.()}
        title={`${info.deviceName} (${info.connection}) - ${statusLabel} - Clique para atualizar`}
        className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-[11px] font-mono-code tabular-nums transition-colors cursor-pointer ${
          !info.connected
            ? "bg-white/[0.025] hover:bg-white/[0.06] border-white/[0.07] text-zinc-500"
            : info.charging
              ? "bg-white/[0.1] hover:bg-white/[0.14] border-white/30 text-white"
              : "bg-white/[0.05] hover:bg-white/[0.09] border-white/[0.1] text-zinc-200"
        }`}
      >
        <Icon className={`w-3 h-3 ${!info.connected ? "text-zinc-600" : info.charging ? "text-white" : "text-zinc-400"}`} />
        {renderBatteryIcon(info)}
        {!info.connected ? (
          <span className="text-[10px] uppercase tracking-wider text-zinc-500">Off</span>
        ) : (
          <span className="inline-flex items-center gap-0.5">
            <span className={info.percent <= 20 && !info.charging ? "text-white font-semibold" : ""}>
              {info.percent}%
            </span>
            {info.charging && <Zap className="w-2.5 h-2.5 text-white fill-white" />}
          </span>
        )}
      </button>
    );
  };

  return (
    <header
      data-tauri-drag-region
      className="relative h-11 shrink-0 bg-[#080809] border-b border-white/[0.08] flex items-center justify-between px-3.5 select-none"
    >
      {/* Active Task Top Shimmer Line */}
      {activeTaskLabel && (
        <div className="absolute bottom-0 left-0 right-0 h-[1.5px] bg-white/[0.06] overflow-hidden pointer-events-none">
          <div className="h-full w-1/3 bg-gradient-to-r from-transparent via-white/90 to-transparent animate-scan-bar" />
        </div>
      )}

      {/* Left Brand — Minimal Geometric Mark */}
      <div data-tauri-drag-region className="flex items-center gap-2.5 min-w-0">
        <div className="w-6 h-6 rounded-md bg-white text-black flex items-center justify-center shrink-0 shadow-sm">
          <svg viewBox="0 0 24 24" className="w-3.5 h-3.5" fill="none">
            <path
              d="M5 4.5H19V8H9V11H16.5V14.5H9V19.5H5V4.5Z"
              fill="currentColor"
            />
            <rect x="15" y="16" width="4" height="3.5" fill="currentColor" opacity="0.45" />
          </svg>
        </div>

        <div data-tauri-drag-region className="flex items-center gap-2 min-w-0">
          <span className="text-[13px] font-semibold tracking-[-0.02em] text-white">
            ForgePC
          </span>
          <span className="text-zinc-700 text-xs">/</span>
          <span className="text-[11px] font-mono-code text-zinc-500 tracking-tight truncate">
            {appVersion}
          </span>
        </div>

        {activeTaskLabel && (
          <div className="ml-2 hidden md:flex items-center gap-2 px-2.5 py-0.5 rounded-full bg-white/[0.06] border border-white/[0.12] text-[11px] text-zinc-200">
            <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
            <span className="truncate max-w-[260px]">{activeTaskLabel}</span>
          </div>
        )}
      </div>

      {/* Right Status Controls */}
      <div className="flex items-center gap-1.5 shrink-0">
        {gameWatcherState?.activeSession ? (
          <div className="flex items-center rounded-md border border-emerald-400/35 bg-emerald-500/15 overflow-hidden text-[11px] font-mono-code">
            <button
              onClick={() => onOpenGameProfiles?.()}
              title="Abrir painel de Auto-Perfis de Jogos"
              className="flex items-center gap-1.5 px-2.5 py-1 text-emerald-100 hover:bg-emerald-500/20 transition-colors cursor-pointer"
            >
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-300 animate-pulse" />
              <span className="max-w-[160px] truncate">
                {gameWatcherState.activeSession.profileName}
                {gameWatcherState.activeSession.appliedResolution
                  ? ` · ${gameWatcherState.activeSession.appliedResolution.split(" ")[0]}`
                  : ""}
              </span>
            </button>
            <button
              onClick={() => onRestoreGameSession?.()}
              title="Restaurar resolução e plano de energia agora"
              aria-label="Restaurar perfil de jogo ativo"
              className="px-2 py-1 border-l border-emerald-400/25 text-emerald-200 hover:bg-emerald-400/25 hover:text-white transition-colors cursor-pointer flex items-center gap-1"
            >
              <RotateCcw className="w-3 h-3" />
              <span className="hidden sm:inline">Restaurar</span>
            </button>
          </div>
        ) : gameWatcherState?.pendingPrompt ? (
          <button
            onClick={() => onOpenGameProfiles?.()}
            title="Jogo detectado — clique para aplicar ou ignorar"
            className="flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-white/35 bg-white/15 hover:bg-white/20 text-[11px] font-medium text-white transition-colors cursor-pointer"
          >
            <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
            <span>{gameWatcherState.pendingPrompt.profileName} detectado</span>
          </button>
        ) : gameWatcherState?.enabled ? (
          <button
            onClick={() => onOpenGameProfiles?.()}
            title="Auto-Perfis de Jogos armado — clique para pausar ou configurar"
            className="hidden md:flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-white/[0.1] bg-white/[0.04] hover:bg-white/[0.08] text-[11px] font-mono-code text-zinc-300 transition-colors cursor-pointer"
          >
            <Activity className="w-3 h-3 text-zinc-400" />
            <span>
              {gameWatcherState.pausedForSession
                ? "Auto-Perfis: Pausa"
                : gameWatcherState.activationMode === "auto"
                  ? "Auto-Perfis: Auto"
                  : "Auto-Perfis: Aviso"}
            </span>
          </button>
        ) : null}

        {batteries.controller && renderPeripheralPill(batteries.controller, "controller")}
        {batteries.headset && renderPeripheralPill(batteries.headset, "headset")}
        {batteries.mouse && renderPeripheralPill(batteries.mouse, "mouse")}

        {isAdmin ? (
          <div
            title="Privilégios de Administrador ativos"
            className="flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-white/[0.05] border border-white/[0.1] text-[11px] font-medium text-zinc-200"
          >
            <span className="w-1.5 h-1.5 rounded-full bg-white" />
            <ShieldCheck className="w-3 h-3 text-zinc-400" />
            <span>Admin</span>
          </div>
        ) : (
          <button
            onClick={() => relaunchAsAdmin()}
            title="Reiniciar como Administrador"
            className="flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-white text-black hover:bg-zinc-200 text-[11px] font-semibold transition-colors cursor-pointer"
          >
            <ShieldAlert className="w-3.5 h-3.5" />
            <span>Elevar Admin</span>
          </button>
        )}

        <div className="w-px h-3.5 bg-white/[0.1] mx-1" />

        <button
          onClick={handleMin}
          aria-label="Minimizar"
          className="w-7 h-7 rounded-md flex items-center justify-center text-zinc-500 hover:text-white hover:bg-white/[0.08] transition-colors cursor-pointer"
        >
          <Minus className="w-3.5 h-3.5" />
        </button>
        <button
          onClick={handleMax}
          aria-label="Maximizar"
          className="w-7 h-7 rounded-md flex items-center justify-center text-zinc-500 hover:text-white hover:bg-white/[0.08] transition-colors cursor-pointer"
        >
          <Square className="w-3 h-3" />
        </button>
        <button
          onClick={handleClose}
          aria-label="Fechar"
          className="w-7 h-7 rounded-md flex items-center justify-center text-zinc-500 hover:text-black hover:bg-white transition-colors cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </header>
  );
}
