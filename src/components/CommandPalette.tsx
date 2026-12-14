import { CornerDownLeft, Search, type LucideIcon } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { normalizeSearch } from "../data/navigation";

export interface PaletteCommand {
  id: string;
  group: "Ir para" | "Ações";
  label: string;
  hint?: string;
  keywords?: string;
  icon: LucideIcon;
  shortcut?: string;
  run: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  commands: PaletteCommand[];
  onClose: () => void;
}

function score(cmd: PaletteCommand, tokens: string[]): number {
  if (tokens.length === 0) return 1;
  const label = normalizeSearch(cmd.label);
  const haystack = `${label} ${normalizeSearch(cmd.hint ?? "")} ${normalizeSearch(cmd.keywords ?? "")}`;
  let total = 0;
  for (const t of tokens) {
    if (!haystack.includes(t)) return 0;
    total += label.startsWith(t) ? 6 : label.includes(t) ? 4 : 1;
  }
  return total;
}

/** Paleta de comandos (Ctrl+K): busca tolerante a acentos, setas para navegar, Enter executa. */
export function CommandPalette({ open, commands, onClose }: CommandPaletteProps) {
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (open) {
      setQuery("");
      setSelected(0);
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [open]);

  const results = useMemo(() => {
    const tokens = normalizeSearch(query).split(/\s+/).filter(Boolean);
    return commands
      .map((cmd, index) => ({ cmd, index, s: score(cmd, tokens) }))
      .filter((r) => r.s > 0)
      .sort((a, b) => (tokens.length ? b.s - a.s : 0) || a.index - b.index)
      .map((r) => r.cmd);
  }, [commands, query]);

  useEffect(() => {
    setSelected(0);
  }, [query]);

  useEffect(() => {
    listRef.current
      ?.querySelector<HTMLElement>(`[data-index="${selected}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [selected]);

  if (!open) return null;

  const runAt = (i: number) => {
    const cmd = results[i];
    if (!cmd) return;
    onClose();
    cmd.run();
  };

  const onKeyDown = (e: ReactKeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setSelected((s) => (results.length ? (s + 1) % results.length : 0));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSelected((s) => (results.length ? (s - 1 + results.length) % results.length : 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      runAt(selected);
    } else if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    }
  };

  // Agrupa preservando a ordem do ranking
  const groups: { name: string; items: { cmd: PaletteCommand; i: number }[] }[] = [];
  results.forEach((cmd, i) => {
    let g = groups.find((x) => x.name === cmd.group);
    if (!g) {
      g = { name: cmd.group, items: [] };
      groups.push(g);
    }
    g.items.push({ cmd, i });
  });

  return (
    <div
      className="fixed inset-0 z-[60] flex items-start justify-center pt-[14vh] bg-black/60 backdrop-blur-[3px] animate-view-enter"
      onMouseDown={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Paleta de comandos"
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={onKeyDown}
        className="w-[min(580px,92vw)] rounded-2xl border border-white/[0.12] bg-[#0B0B0D]/95 shadow-[0_30px_90px_rgba(0,0,0,0.9)] overflow-hidden"
      >
        <div className="flex items-center gap-3 px-4 py-3.5 border-b border-white/[0.08]">
          <Search className="w-4 h-4 text-zinc-400 shrink-0" aria-hidden="true" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar aba ou ação… (ex.: ram, dns, valorant)"
            aria-label="Buscar aba ou ação"
            aria-controls="palette-results"
            aria-activedescendant={results[selected] ? `palette-opt-${selected}` : undefined}
            className="flex-1 bg-transparent text-sm text-white placeholder:text-zinc-500 outline-none"
          />
          <kbd className="text-[11px] font-mono-code text-zinc-400 border border-white/15 rounded px-1.5 py-0.5">
            Esc
          </kbd>
        </div>

        <div id="palette-results" ref={listRef} role="listbox" className="max-h-[min(400px,55vh)] overflow-y-auto py-2">
          {results.length === 0 && (
            <p className="px-4 py-8 text-center text-sm text-zinc-400">
              Nada encontrado para “{query}”.
            </p>
          )}
          {groups.map((g) => (
            <div key={g.name} className="pb-1">
              <div className="px-4 pt-2 pb-1 text-[11px] font-mono-code uppercase tracking-[0.18em] text-zinc-500">
                {g.name}
              </div>
              {g.items.map(({ cmd, i }) => {
                const Icon = cmd.icon;
                const active = i === selected;
                return (
                  <button
                    key={cmd.id}
                    id={`palette-opt-${i}`}
                    data-index={i}
                    role="option"
                    aria-selected={active}
                    onMouseMove={() => setSelected(i)}
                    onClick={() => runAt(i)}
                    className={`w-full flex items-center gap-3 px-4 py-2.5 text-left cursor-pointer transition-colors duration-100 ${
                      active ? "bg-white/[0.08]" : "hover:bg-white/[0.04]"
                    }`}
                  >
                    <span
                      className={`w-8 h-8 shrink-0 rounded-lg border flex items-center justify-center ${
                        active ? "border-white/30 bg-white/[0.08]" : "border-white/10 bg-white/[0.03]"
                      }`}
                    >
                      <Icon className="w-4 h-4 text-zinc-200" aria-hidden="true" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm text-white truncate">{cmd.label}</span>
                      {cmd.hint && <span className="block text-xs text-zinc-400 truncate">{cmd.hint}</span>}
                    </span>
                    {cmd.shortcut && (
                      <kbd className="text-[11px] font-mono-code text-zinc-400 border border-white/15 rounded px-1.5 py-0.5 shrink-0">
                        {cmd.shortcut}
                      </kbd>
                    )}
                    {active && <CornerDownLeft className="w-3.5 h-3.5 text-zinc-400 shrink-0" aria-hidden="true" />}
                  </button>
                );
              })}
            </div>
          ))}
        </div>

        <div className="flex items-center gap-4 px-4 py-2 border-t border-white/[0.08] text-[11px] font-mono-code text-zinc-500">
          <span>↑↓ navegar</span>
          <span>Enter executar</span>
          <span className="ml-auto">Ctrl+1…9 troca de aba</span>
        </div>
      </div>
    </div>
  );
}
