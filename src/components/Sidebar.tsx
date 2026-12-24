import {
  Cpu,
  Download,
  FileCode2,
  Gamepad2,
  HardDrive,
  RefreshCw,
  Search,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  WandSparkles,
} from "lucide-react";
import type { HardwareInfo, TabId } from "../types";

interface SidebarProps {
  /** Ordem das abas (personalizável em Configurações); a última é sempre Configurações. */
  order: TabId[];
  activeTab: TabId;
  onSelectTab: (tab: TabId) => void;
  onOpenPalette: () => void;
  hardware: HardwareInfo | null;
  selectedAppsCount: number;
  gamesCount: number;
  upgradesCount: number;
}

export function Sidebar({
  order,
  activeTab,
  onSelectTab,
  onOpenPalette,
  hardware,
  selectedAppsCount,
  gamesCount,
  upgradesCount,
}: SidebarProps) {
  const allItems: {
    id: TabId;
    label: string;
    icon: typeof Cpu;
    badge?: number;
    highlightBadge?: boolean;
  }[] = [
    {
      id: "overview",
      label: "Hardware & Início",
      icon: Cpu,
      badge: hardware ? hardware.recommendations.length : undefined,
    },
    {
      id: "postformat",
      label: "Pós-Formatação",
      icon: WandSparkles,
    },
    {
      id: "storage",
      label: "Armazenamento",
      icon: HardDrive,
      badge: hardware && hardware.disks.length > 0 ? hardware.disks.length : undefined,
    },
    {
      id: "apps",
      label: "Aplicativos",
      icon: Download,
      badge: selectedAppsCount > 0 ? selectedAppsCount : undefined,
      highlightBadge: selectedAppsCount > 0,
    },
    {
      id: "games",
      label: "Jogos & Mods",
      icon: Gamepad2,
      badge: gamesCount,
    },
    {
      id: "files",
      label: "Addons & Dotfiles",
      icon: FileCode2,
    },
    {
      id: "skills",
      label: "Skills de IA",
      icon: Sparkles,
    },
    {
      id: "tweaks",
      label: "Otimização",
      icon: SlidersHorizontal,
    },
    {
      id: "verified",
      label: "Ajustes Verificados",
      icon: ShieldCheck,
    },
    {
      id: "updater",
      label: "Drivers & Updates",
      icon: RefreshCw,
      badge: upgradesCount > 0 ? upgradesCount : undefined,
      highlightBadge: upgradesCount > 0,
    },
    {
      id: "settings",
      label: "Configurações",
      icon: Settings,
    },
  ];

  const byId = new Map(allItems.map((item) => [item.id, item]));
  const ordered = order.map((id) => byId.get(id)).filter((item): item is (typeof allItems)[number] => !!item);
  const pinned = ordered.length > 0 ? ordered[ordered.length - 1] : undefined;
  const navItems = ordered.slice(0, -1);

  const renderItem = (item: (typeof allItems)[number], index: number) => {
    const Icon = item.icon;
    const active = activeTab === item.id;
    return (
      <button
        key={item.id}
        onClick={() => onSelectTab(item.id)}
        title={index < 9 ? `${item.label} (Ctrl+${index + 1})` : item.label}
        aria-current={active ? "page" : undefined}
        className={`relative w-full flex items-center justify-between gap-2.5 px-2.5 py-2 rounded-lg text-left transition-all duration-150 cursor-pointer group ${
          active
            ? "bg-white/[0.08] text-white"
            : "text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.035]"
        }`}
      >
        {/* Razor-sharp white active bar with soft studio glow */}
        {active && (
          <span className="absolute left-0 top-1.5 bottom-1.5 w-[2px] rounded-r bg-white shadow-[0_0_12px_rgba(255,255,255,0.85)]" />
        )}

        <div className="flex items-center gap-2.5 min-w-0">
          <Icon
            className={`w-4 h-4 shrink-0 transition-all duration-150 ${
              active ? "text-white scale-[1.03]" : "text-zinc-500 group-hover:text-zinc-200 group-hover:translate-x-[1px]"
            }`}
          />
          <span className="text-[13px] font-medium tracking-[-0.01em] truncate">
            {item.label}
          </span>
        </div>

        {item.badge !== undefined && (
          <span
            className={`text-[10px] font-mono-code tabular-nums px-1.5 py-0.5 rounded-md leading-none shrink-0 ${
              item.highlightBadge
                ? "bg-white text-black font-bold"
                : active
                  ? "bg-white/15 text-white"
                  : "bg-white/[0.05] text-zinc-500"
            }`}
          >
            {item.badge}
          </span>
        )}
      </button>
    );
  };

  const mainGpu = hardware?.gpus?.[0];
  const shortCpu = hardware
    ? hardware.cpuName
        .replace(/\(R\)|\(TM\)|Processor|CPU|6-Core|8-Core|12-Core|16-Core/gi, "")
        .replace(/\s+/g, " ")
        .trim()
    : "";

  return (
    <aside className="w-[218px] shrink-0 bg-[#080809] border-r border-white/[0.07] flex flex-col justify-between p-2.5">
      <nav className="space-y-0.5 pt-1">
        <button
          onClick={onOpenPalette}
          title="Buscar abas e ações (Ctrl+K)"
          className="w-full mb-2 flex items-center gap-2 px-2.5 py-2 rounded-lg border border-white/[0.08] bg-white/[0.025] text-zinc-400 hover:text-zinc-100 hover:border-white/20 hover:bg-white/[0.05] transition-colors duration-150 cursor-pointer"
        >
          <Search className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span className="text-[12.5px] flex-1 text-left">Buscar…</span>
          <kbd className="text-[10.5px] font-mono-code text-zinc-500 border border-white/10 rounded px-1 py-px">
            Ctrl K
          </kbd>
        </button>

        <div className="px-2.5 pb-2 text-[10px] font-mono-code uppercase tracking-[0.14em] text-zinc-600">
          Workspace
        </div>

        {navItems.map((item, index) => renderItem(item, index))}
      </nav>

      <div className="mt-auto space-y-3">
        {pinned && (
          <div className="pt-2 border-t border-white/[0.06]">{renderItem(pinned, ordered.length - 1)}</div>
        )}

      {/* Bottom Telemetry Panel */}
      <div className=" p-3 rounded-xl bg-[#0D0D0F] border border-white/[0.07] space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-[9.5px] font-mono-code uppercase tracking-[0.14em] text-zinc-500">
            SYS // LOCAL
          </span>
          <span
            className="w-1.5 h-1.5 rounded-full bg-white shadow-[0_0_8px_rgba(255,255,255,0.6)]"
            title="Hardware online"
          />
        </div>

        {hardware ? (
          <div className="space-y-1 text-[11px]">
            <div className="text-zinc-100 font-medium truncate" title={hardware.cpuName}>
              {shortCpu}
            </div>
            {mainGpu && (
              <div className="text-zinc-400 truncate" title={mainGpu.name}>
                {mainGpu.name.replace(/^NVIDIA GeForce\s+/i, "")}
                {mainGpu.vramGb > 0 ? ` · ${mainGpu.vramGb}G` : ""}
              </div>
            )}
            <div className="pt-1.5 mt-1 border-t border-white/[0.06] flex items-center justify-between font-mono-code text-[10px] text-zinc-500 tabular-nums">
              <span>{hardware.ramTotalGb} GB RAM</span>
              <span>#{hardware.osBuild}</span>
            </div>
          </div>
        ) : (
          <div className="text-[11px] font-mono-code text-zinc-600 animate-pulse">
            Escaneando PC...
          </div>
        )}
      </div>
      </div>
    </aside>
  );
}
