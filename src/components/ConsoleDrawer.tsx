import { ChevronDown, ChevronUp, Copy, Terminal, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { TaskLogEvent } from "../types";

interface ConsoleDrawerProps {
  logs: TaskLogEvent[];
  isRunning: boolean;
  activeTaskLabel: string | null;
  progressText: string | null;
  onClear: () => void;
}

export function ConsoleDrawer({
  logs,
  isRunning,
  activeTaskLabel,
  progressText,
  onClear,
}: ConsoleDrawerProps) {
  const [expanded, setExpanded] = useState(false);
  const [copied, setCopied] = useState(false);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (expanded) {
      bottomRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [logs, expanded]);

  const latest = logs[logs.length - 1];

  const copyLogs = async () => {
    const text = logs
      .map((l) => `[${l.timestamp}] [${l.level.toUpperCase()}] (${l.source}) ${l.message}`)
      .join("\n");
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };

  return (
    <div className="shrink-0 bg-[#080809] border-t border-white/[0.08]">
      {/* Compact Status Strip */}
      <div
        onClick={() => setExpanded((v) => !v)}
        className="h-9 px-4 flex items-center justify-between gap-4 cursor-pointer hover:bg-white/[0.025] transition-colors"
      >
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          <Terminal
            className={`w-3.5 h-3.5 shrink-0 ${
              isRunning ? "text-white animate-pulse" : "text-zinc-500"
            }`}
          />
          <span className="text-[11px] font-mono-code uppercase tracking-wider text-zinc-400 shrink-0">
            Output
          </span>
          {progressText && (
            <span className="px-2 py-0.5 rounded bg-white text-black text-[10px] font-mono-code font-bold shrink-0 tabular-nums">
              {progressText}
            </span>
          )}
          <span className="text-[11px] font-mono-code text-zinc-500 truncate pr-2">
            {activeTaskLabel
              ? activeTaskLabel
              : latest
                ? `[${latest.timestamp}] ${latest.source} | ${latest.message}`
                : "Pronto. Nenhuma tarefa em execução."}
          </span>
        </div>

        <div className="flex items-center gap-2.5 shrink-0 pl-2 border-l border-white/[0.06]">
          <span className="text-[10.5px] font-mono-code text-zinc-500 tabular-nums">
            {logs.length} {logs.length === 1 ? "log" : "logs"}
          </span>
          {expanded ? (
            <ChevronDown className="w-3.5 h-3.5 text-zinc-400" />
          ) : (
            <ChevronUp className="w-3.5 h-3.5 text-zinc-400" />
          )}
        </div>
      </div>

      {/* Expanded Monochrome Console */}
      {expanded && (
        <div className="h-52 border-t border-white/[0.07] flex flex-col bg-[#050505]">
          <div className="px-4 py-1.5 flex items-center justify-between border-b border-white/[0.06] bg-[#0A0A0C]">
            <span className="text-[10.5px] font-mono-code text-zinc-500">
              STDOUT / STDERR · winget · GitHub API · PowerShell
            </span>
            <div className="flex items-center gap-2">
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  copyLogs();
                }}
                className="flex items-center gap-1 px-2 py-0.5 rounded text-[11px] text-zinc-400 hover:text-white hover:bg-white/[0.07] transition-colors cursor-pointer"
              >
                <Copy className="w-3 h-3" />
                {copied ? "Copiado" : "Copiar"}
              </button>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  onClear();
                }}
                className="flex items-center gap-1 px-2 py-0.5 rounded text-[11px] text-zinc-400 hover:text-white hover:bg-white/[0.07] transition-colors cursor-pointer"
              >
                <Trash2 className="w-3 h-3" />
                Limpar
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto px-4 py-2.5 font-mono-code text-[11px] space-y-1">
            {logs.length === 0 ? (
              <div className="text-zinc-600">
                // Os logs das instalações e comandos aparecerão aqui em tempo real.
              </div>
            ) : (
              logs.map((log, i) => {
                const prefix =
                  log.level === "success"
                    ? "OK"
                    : log.level === "error"
                      ? "ERR"
                      : log.level === "warn"
                        ? "WRN"
                        : "INF";
                const msgClass =
                  log.level === "success"
                    ? "text-white"
                    : log.level === "error"
                      ? "text-white underline decoration-zinc-500"
                      : log.level === "warn"
                        ? "text-zinc-400 italic"
                        : "text-zinc-300";
                return (
                  <div key={i} className="leading-relaxed break-all">
                    <span className="text-zinc-600 mr-2 tabular-nums">{log.timestamp}</span>
                    <span className="text-zinc-500 mr-2">[{prefix}]</span>
                    <span className="text-zinc-400 mr-2">{log.source}:</span>
                    <span className={msgClass}>{log.message}</span>
                  </div>
                );
              })
            )}
            <div ref={bottomRef} />
          </div>
        </div>
      )}
    </div>
  );
}
