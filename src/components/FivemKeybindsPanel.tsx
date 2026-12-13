import {
  FolderOpen,
  Keyboard,
  Mic,
  Mouse,
  Plane,
  RefreshCw,
  RotateCcw,
  Save,
  Sparkles,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  getFivemKeybindsStatus,
  getRonaldoKeybindsPreset,
  openFolder,
  restoreFivemKeybindsBackup,
  saveFivemKeybinds,
} from "../lib/tauriBridge";
import type { FivemKeybindsStatus, KeybindEntry } from "../types";
import { SpotlightCard } from "./SpotlightCard";

interface FivemKeybindsPanelProps {
  onNotify?: (kind: "success" | "error" | "info", text: string) => void;
}

const KEY_LABELS: Record<string, string> = {
  MOUSE_LEFT: "Mouse Esq.",
  MOUSE_RIGHT: "Mouse Dir.",
  MOUSE_MIDDLE: "Mouse Meio",
  MOUSE_EXTRABTN1: "Mouse 4",
  MOUSE_EXTRABTN2: "Mouse 5",
  KEY_LSHIFT: "L Shift",
  KEY_RSHIFT: "R Shift",
  KEY_LCONTROL: "L Ctrl",
  KEY_RCONTROL: "R Ctrl",
  KEY_LMENU: "L Alt",
  KEY_RMENU: "R Alt",
  KEY_CAPITAL: "Caps Lock",
  KEY_SPACE: "Espaço",
  KEY_RETURN: "Enter",
  KEY_BACK: "Backspace",
  KEY_TAB: "Tab",
  KEY_INSERT: "Insert",
  KEY_DELETE: "Delete",
  KEY_HOME: "Home",
  KEY_END: "End",
  KEY_PAGEUP: "Page Up",
  KEY_PAGEDOWN: "Page Down",
  KEY_UP: "Seta Cima",
  KEY_DOWN: "Seta Baixo",
  KEY_LEFT: "Seta Esq.",
  KEY_RIGHT: "Seta Dir.",
  KEY_SEMICOLON: ";",
  KEY_LBRACKET: "[",
  KEY_RBRACKET: "]",
  KEY_SLASH: "/",
  KEY_BACKSLASH: "\\",
  KEY_COMMA: ",",
  KEY_PERIOD: ".",
  KEY_MINUS: "-",
  KEY_EQUALS: "=",
  KEY_GRAVE: "' / ~",
};

function formatKeyLabel(key: string): string {
  const up = key.toUpperCase();
  if (KEY_LABELS[up]) return KEY_LABELS[up];
  if (up.startsWith("KEY_NUMPAD")) return `Num ${up.replace("KEY_NUMPAD", "")}`;
  if (up.startsWith("KEY_")) return up.replace("KEY_", "");
  return up;
}

function domCodeToRageKey(code: string): string | null {
  if (/^Key[A-Z]$/.test(code)) return `KEY_${code.slice(3)}`;
  if (/^Digit[0-9]$/.test(code)) return `KEY_${code.slice(5)}`;
  if (/^Numpad[0-9]$/.test(code)) return `KEY_NUMPAD${code.slice(6)}`;
  if (/^F([1-9]|1[0-2])$/.test(code)) return `KEY_${code}`;

  const map: Record<string, string> = {
    ShiftLeft: "KEY_LSHIFT",
    ShiftRight: "KEY_RSHIFT",
    ControlLeft: "KEY_LCONTROL",
    ControlRight: "KEY_RCONTROL",
    AltLeft: "KEY_LMENU",
    AltRight: "KEY_RMENU",
    CapsLock: "KEY_CAPITAL",
    Space: "KEY_SPACE",
    Enter: "KEY_RETURN",
    Backspace: "KEY_BACK",
    Tab: "KEY_TAB",
    Insert: "KEY_INSERT",
    Delete: "KEY_DELETE",
    Home: "KEY_HOME",
    End: "KEY_END",
    PageUp: "KEY_PAGEUP",
    PageDown: "KEY_PAGEDOWN",
    ArrowUp: "KEY_UP",
    ArrowDown: "KEY_DOWN",
    ArrowLeft: "KEY_LEFT",
    ArrowRight: "KEY_RIGHT",
    Semicolon: "KEY_SEMICOLON",
    BracketLeft: "KEY_LBRACKET",
    BracketRight: "KEY_RBRACKET",
    Slash: "KEY_SLASH",
    Backslash: "KEY_BACKSLASH",
    Comma: "KEY_COMMA",
    Period: "KEY_PERIOD",
    Minus: "KEY_MINUS",
    Equal: "KEY_EQUALS",
    Backquote: "KEY_GRAVE",
    NumpadAdd: "KEY_ADD",
    NumpadSubtract: "KEY_SUBTRACT",
    NumpadMultiply: "KEY_MULTIPLY",
    NumpadDivide: "KEY_DIVIDE",
    NumpadDecimal: "KEY_DECIMAL",
  };
  return map[code] ?? null;
}

function mouseButtonToRage(button: number): string | null {
  switch (button) {
    case 0:
      return "MOUSE_LEFT";
    case 1:
      return "MOUSE_MIDDLE";
    case 2:
      return "MOUSE_RIGHT";
    case 3:
      return "MOUSE_EXTRABTN1";
    case 4:
      return "MOUSE_EXTRABTN2";
    default:
      return null;
  }
}

function parentDir(path: string): string {
  const idx = Math.max(path.lastIndexOf("\\"), path.lastIndexOf("/"));
  return idx > 0 ? path.slice(0, idx) : path;
}

export function FivemKeybindsPanel({ onNotify }: FivemKeybindsPanelProps) {
  const [status, setStatus] = useState<FivemKeybindsStatus | null>(null);
  const [entries, setEntries] = useState<KeybindEntry[]>([]);
  const [dirty, setDirty] = useState(false);
  const [capturingId, setCapturingId] = useState<string | null>(null);
  const [busy, setBusy] = useState<"save" | "preset" | "restore" | null>(null);
  const captureReadyAtRef = useRef<number>(0);

  const refresh = useCallback(async () => {
    try {
      const s = await getFivemKeybindsStatus();
      setStatus(s);
      setEntries(s.entries);
      setDirty(false);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const startCapture = (id: string) => {
    captureReadyAtRef.current = performance.now() + 140;
    setCapturingId(id);
  };

  useEffect(() => {
    if (!capturingId) return;

    const applyCaptured = (source: "IOMS_KEYBOARD" | "IOMS_MOUSE_BUTTON", key: string) => {
      setEntries((prev) =>
        prev.map((item) =>
          item.id === capturingId ? { ...item, source, key } : item
        )
      );
      setDirty(true);
      setCapturingId(null);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.code === "Escape") {
        setCapturingId(null);
        return;
      }
      const mapped = domCodeToRageKey(e.code);
      if (mapped) {
        applyCaptured("IOMS_KEYBOARD", mapped);
      }
    };

    const onMouseDown = (e: MouseEvent) => {
      if (performance.now() < captureReadyAtRef.current) return;
      e.preventDefault();
      e.stopPropagation();
      const mapped = mouseButtonToRage(e.button);
      if (mapped) {
        applyCaptured("IOMS_MOUSE_BUTTON", mapped);
      }
    };

    const blockContext = (e: MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
    };

    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("mousedown", onMouseDown, true);
    window.addEventListener("contextmenu", blockContext, true);
    window.addEventListener("auxclick", blockContext, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("mousedown", onMouseDown, true);
      window.removeEventListener("contextmenu", blockContext, true);
      window.removeEventListener("auxclick", blockContext, true);
    };
  }, [capturingId]);

  const handleSave = async () => {
    setBusy("save");
    try {
      const res = await saveFivemKeybinds(entries);
      onNotify?.(res.ok ? "success" : "error", res.message);
      if (res.ok) await refresh();
    } catch (e) {
      onNotify?.("error", String(e));
    } finally {
      setBusy(null);
    }
  };

  const handleApplyRonaldoPreset = async () => {
    setBusy("preset");
    try {
      const preset = await getRonaldoKeybindsPreset();
      if (preset.length > 0) {
        setEntries(preset);
        const res = await saveFivemKeybinds(preset);
        onNotify?.(
          res.ok ? "success" : "error",
          res.ok
            ? "Preset Ronaldo (Voz + Aeronaves) aplicado no FiveM e GTA V!"
            : res.message
        );
        if (res.ok) await refresh();
      }
    } catch (e) {
      onNotify?.("error", String(e));
    } finally {
      setBusy(null);
    }
  };

  const handleRestoreBackup = async () => {
    setBusy("restore");
    try {
      const res = await restoreFivemKeybindsBackup();
      onNotify?.(res.ok ? "success" : "error", res.message);
      if (res.ok) await refresh();
    } catch (e) {
      onNotify?.("error", String(e));
    } finally {
      setBusy(null);
    }
  };

  const voiceEntries = entries.filter((e) => e.category === "voice");
  const aircraftEntries = entries.filter((e) => e.category === "aircraft");

  const renderBindRow = (entry: KeybindEntry) => {
    const isCapturing = capturingId === entry.id;
    const isMouse = entry.source === "IOMS_MOUSE_BUTTON";
    return (
      <div
        key={entry.id}
        className="flex items-center justify-between gap-3 rounded-lg bg-[#0A0A0C] border border-white/[0.07] px-3 py-2 hover:border-white/[0.15] transition-colors"
      >
        <div className="min-w-0">
          <div className="text-xs font-medium text-zinc-200 truncate">{entry.label}</div>
          <div className="text-[10px] font-mono-code text-zinc-600 truncate">
            {entry.target === "fivem_cfg" ? `fivem.cfg | ${entry.inputId}` : entry.inputId}
          </div>
        </div>

        <button
          type="button"
          onClick={() => (isCapturing ? setCapturingId(null) : startCapture(entry.id))}
          title="Clique e pressione qualquer tecla ou botão do mouse (ESC cancela)"
          className={`shrink-0 flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-[11px] font-mono-code transition-all cursor-pointer border ${
            isCapturing
              ? "bg-white text-black border-white font-semibold animate-pulse"
              : "bg-[#111114] text-white border-white/[0.14] hover:border-white/[0.35]"
          }`}
        >
          {isCapturing ? (
            <span>Pressione tecla / mouse...</span>
          ) : (
            <>
              {isMouse ? (
                <Mouse className="w-3 h-3 text-zinc-400" />
              ) : (
                <Keyboard className="w-3 h-3 text-zinc-400" />
              )}
              <span>{formatKeyLabel(entry.key)}</span>
            </>
          )}
        </button>
      </div>
    );
  };

  return (
    <SpotlightCard className="rounded-xl p-5 space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-white/[0.06] pb-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 flex-wrap">
            <Keyboard className="w-4 h-4 text-zinc-200" />
            <span className="text-sm font-semibold text-white">
              Teclas & Binds (Voz + Aeronaves)
            </span>
            <span className="px-2 py-0.5 rounded text-[10px] font-mono-code bg-white/[0.08] text-zinc-200 border border-white/[0.1]">
              FIVEM + GTA V
            </span>
            {dirty && (
              <span className="px-2 py-0.5 rounded text-[10px] font-mono-code bg-white text-black font-semibold">
                NÃO SALVO
              </span>
            )}
          </div>
          <p className="text-xs text-zinc-400">
            Edita direto o{" "}
            <span className="font-mono-code text-zinc-300">Saved Games\CitizenFX\GTA5\control\user.xml</span>,{" "}
            <span className="font-mono-code text-zinc-300">fivem.cfg</span> e perfis do{" "}
            <span className="font-mono-code text-zinc-300">GTA V</span>. Clique em qualquer tecla ou botão do mouse para trocar.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {status && (
            <button
              type="button"
              onClick={() => openFolder(parentDir(status.fivemUserXmlPath))}
              className="btn-mono-secondary px-2.5 py-1.5 rounded-lg text-[11px] flex items-center gap-1.5 cursor-pointer"
              title="Abrir pasta control do FiveM"
            >
              <FolderOpen className="w-3.5 h-3.5" />
              Pasta Binds
            </button>
          )}
          <button
            type="button"
            onClick={refresh}
            className="btn-mono-secondary p-1.5 rounded-lg text-zinc-300 cursor-pointer"
            title="Recarregar teclas do PC"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Detected targets summary */}
      {status && (
        <div className="flex flex-wrap items-center gap-2 text-[10.5px] font-mono-code">
          <span
            className={`px-2 py-1 rounded border ${
              status.fivemUserXmlExists
                ? "bg-white/[0.06] border-white/[0.12] text-zinc-200"
                : "bg-white/[0.02] border-white/[0.06] text-zinc-500"
            }`}
          >
            FiveM user.xml: {status.fivemUserXmlExists ? "DETECTADO" : "SERÁ CRIADO"}
          </span>
          <span
            className={`px-2 py-1 rounded border ${
              status.fivemCfgExists
                ? "bg-white/[0.06] border-white/[0.12] text-zinc-200"
                : "bg-white/[0.02] border-white/[0.06] text-zinc-500"
            }`}
          >
            fivem.cfg: {status.fivemCfgExists ? "DETECTADO" : "SERÁ CRIADO"}
          </span>
          <span className="px-2 py-1 rounded border bg-white/[0.04] border-white/[0.08] text-zinc-400">
            Perfis GTA V sincronizados: {status.gtaProfileXmlPaths.length}
          </span>
        </div>
      )}

      {/* Section 1: Voice & Radio */}
      <div className="space-y-2.5">
        <div className="flex items-center gap-2 text-[11px] font-mono-code uppercase tracking-[0.14em] text-zinc-400">
          <Mic className="w-3.5 h-3.5 text-zinc-300" />
          <span>Comunicação (Voz & Rádio)</span>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
          {voiceEntries.map(renderBindRow)}
        </div>
      </div>

      {/* Section 2: Aircraft Controls */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-[11px] font-mono-code uppercase tracking-[0.14em] text-zinc-400">
            <Plane className="w-3.5 h-3.5 text-zinc-300" />
            <span>Comandos de Aeronaves</span>
          </div>
          <span className="text-[10.5px] font-mono-code text-zinc-500">
            ESC cancela captura
          </span>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
          {aircraftEntries.map(renderBindRow)}
        </div>
      </div>

      {/* Action bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-white/[0.06]">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleApplyRonaldoPreset}
            disabled={busy !== null}
            className="btn-mono-primary px-4 py-2 rounded-lg text-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
          >
            <Sparkles className="w-3.5 h-3.5" />
            {busy === "preset" ? "Aplicando..." : "Aplicar Meu Preset (Voz + Aeronaves)"}
          </button>

          <button
            type="button"
            onClick={handleSave}
            disabled={busy !== null}
            className={`px-3.5 py-2 rounded-lg text-xs font-medium flex items-center gap-1.5 cursor-pointer disabled:opacity-40 transition-colors ${
              dirty
                ? "bg-white text-black font-semibold hover:bg-zinc-200"
                : "btn-mono-secondary"
            }`}
          >
            <Save className="w-3.5 h-3.5" />
            {busy === "save" ? "Salvando..." : "Salvar Teclas"}
          </button>

          {status?.backupAvailable && (
            <button
              type="button"
              onClick={handleRestoreBackup}
              disabled={busy !== null}
              className="btn-mono-secondary px-3 py-2 rounded-lg text-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
              title="Restaura os arquivos user.xml e fivem.cfg originais antes da primeira edição"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              {busy === "restore" ? "..." : "Restaurar Backup"}
            </button>
          )}
        </div>

        <span className="text-[10.5px] font-mono-code text-zinc-500">
          {status?.backupAvailable
            ? "Backup original salvo em ForgePC_Data"
            : "Backup automático criado ao salvar"}
        </span>
      </div>
    </SpotlightCard>
  );
}
