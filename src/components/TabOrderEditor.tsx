import {
  ArrowDown,
  ArrowUp,
  Cpu,
  Download,
  FileCode2,
  Gamepad2,
  GripVertical,
  HardDrive,
  Lock,
  RefreshCw,
  RotateCcw,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  WandSparkles,
  type LucideIcon,
} from "lucide-react";
import { useState } from "react";
import { PINNED_LAST_TAB, TAB_META, isDefaultTabOrder } from "../data/navigation";
import type { TabId } from "../types";

const TAB_ICONS: Record<TabId, LucideIcon> = {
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

interface TabOrderEditorProps {
  /** Ordem atual (normalizada; Configurações sempre por último). */
  order: TabId[];
  /** Nova ordem, ou null para voltar à ordem padrão. */
  onChange: (order: TabId[] | null) => void;
}

/**
 * Lista das abas da barra lateral: arraste pela alça ou use as setas para mudar a ordem.
 * Vale na hora para a barra lateral, Ctrl+1…9, a busca (Ctrl+K) e a numeração das páginas.
 */
export function TabOrderEditor({ order, onChange }: TabOrderEditorProps) {
  const movable = order.filter((t) => t !== PINNED_LAST_TAB);
  const [dragging, setDragging] = useState<TabId | null>(null);
  const [overIndex, setOverIndex] = useState<number | null>(null);

  const commit = (next: TabId[]) => {
    const full = [...next, PINNED_LAST_TAB];
    onChange(isDefaultTabOrder(full) ? null : full);
  };

  const move = (from: number, to: number) => {
    if (to < 0 || to >= movable.length || from === to) return;
    const next = [...movable];
    const [item] = next.splice(from, 1);
    next.splice(to, 0, item);
    commit(next);
  };

  const endDrag = () => {
    setDragging(null);
    setOverIndex(null);
  };

  const isDefault = isDefaultTabOrder(order);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-zinc-400">
          Arraste pela alça ou use as setas. A ordem vale para a barra lateral, os atalhos{" "}
          <span className="font-mono-code text-zinc-300">Ctrl+1…9</span> e a busca.
        </p>
        <button
          onClick={() => onChange(null)}
          disabled={isDefault}
          className="btn-mono-secondary flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer disabled:opacity-40 disabled:cursor-default"
        >
          <RotateCcw className="w-3.5 h-3.5 text-zinc-400" />
          Restaurar ordem padrão
        </button>
      </div>

      <ol className="rounded-xl border border-white/[0.08] bg-[#0A0A0C] divide-y divide-white/[0.05] overflow-hidden">
        {movable.map((tab, index) => {
          const Icon = TAB_ICONS[tab];
          const isDragging = dragging === tab;
          const showDropLine = dragging !== null && overIndex === index && !isDragging;
          return (
            <li
              key={tab}
              draggable
              onDragStart={(e) => {
                setDragging(tab);
                e.dataTransfer.effectAllowed = "move";
                e.dataTransfer.setData("text/plain", tab);
              }}
              onDragOver={(e) => {
                if (dragging === null) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = "move";
                if (overIndex !== index) setOverIndex(index);
              }}
              onDrop={(e) => {
                e.preventDefault();
                if (dragging !== null) move(movable.indexOf(dragging), index);
                endDrag();
              }}
              onDragEnd={endDrag}
              className={`relative flex items-center gap-3 px-3 py-2.5 transition-colors ${
                isDragging ? "opacity-40" : "hover:bg-white/[0.025]"
              }`}
            >
              {showDropLine && (
                <span className="absolute left-2 right-2 top-0 h-[2px] rounded bg-white shadow-[0_0_10px_rgba(255,255,255,0.7)]" />
              )}
              <GripVertical
                className="w-4 h-4 shrink-0 text-zinc-600 cursor-grab active:cursor-grabbing"
                aria-hidden="true"
              />
              <span className="w-6 shrink-0 text-[11px] font-mono-code tabular-nums text-zinc-500">
                {String(index + 1).padStart(2, "0")}
              </span>
              <Icon className="w-4 h-4 shrink-0 text-zinc-300" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <div className="text-[13px] font-medium text-zinc-100 truncate">{TAB_META[tab].label}</div>
                <div className="text-[11px] text-zinc-500 truncate">{TAB_META[tab].hint}</div>
              </div>
              {index < 9 && (
                <kbd className="hidden sm:inline text-[10px] font-mono-code text-zinc-500 border border-white/10 rounded px-1 py-px shrink-0">
                  Ctrl {index + 1}
                </kbd>
              )}
              <div className="flex items-center gap-0.5 shrink-0">
                <button
                  onClick={() => move(index, index - 1)}
                  disabled={index === 0}
                  title="Subir"
                  aria-label={`Subir ${TAB_META[tab].label}`}
                  className="p-1.5 rounded-md text-zinc-400 hover:text-white hover:bg-white/[0.08] disabled:opacity-25 disabled:hover:bg-transparent cursor-pointer disabled:cursor-default"
                >
                  <ArrowUp className="w-3.5 h-3.5" />
                </button>
                <button
                  onClick={() => move(index, index + 1)}
                  disabled={index === movable.length - 1}
                  title="Descer"
                  aria-label={`Descer ${TAB_META[tab].label}`}
                  className="p-1.5 rounded-md text-zinc-400 hover:text-white hover:bg-white/[0.08] disabled:opacity-25 disabled:hover:bg-transparent cursor-pointer disabled:cursor-default"
                >
                  <ArrowDown className="w-3.5 h-3.5" />
                </button>
              </div>
            </li>
          );
        })}
        <li className="flex items-center gap-3 px-3 py-2.5 bg-white/[0.015]">
          <Lock className="w-4 h-4 shrink-0 text-zinc-700" aria-hidden="true" />
          <span className="w-6 shrink-0 text-[11px] font-mono-code tabular-nums text-zinc-600">
            {String(order.length).padStart(2, "0")}
          </span>
          <Settings className="w-4 h-4 shrink-0 text-zinc-500" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <div className="text-[13px] font-medium text-zinc-400 truncate">{TAB_META.settings.label}</div>
            <div className="text-[11px] text-zinc-600 truncate">Fica sempre no rodapé da barra lateral</div>
          </div>
        </li>
      </ol>
    </div>
  );
}
