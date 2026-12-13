import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  Minus,
  ShieldAlert,
  ShieldCheck,
  Square,
  X,
} from "lucide-react";
import { isTauriEnv, relaunchAsAdmin } from "../lib/tauriBridge";
import type { PortablePaths } from "../types";

interface TitleBarProps {
  isAdmin: boolean;
  portablePaths: PortablePaths | null;
  activeTaskLabel: string | null;
}

export function TitleBar({ isAdmin, portablePaths, activeTaskLabel }: TitleBarProps) {
  const handleMin = async () => {
    if (isTauriEnv()) await getCurrentWindow().minimize();
  };
  const handleMax = async () => {
    if (isTauriEnv()) await getCurrentWindow().toggleMaximize();
  };
  const handleClose = async () => {
    if (isTauriEnv()) await getCurrentWindow().close();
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
            v1.0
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
