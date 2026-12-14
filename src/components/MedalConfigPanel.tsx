import {
  AlertTriangle,
  Bookmark,
  Camera,
  Check,
  Clapperboard,
  FolderOpen,
  Headphones,
  Keyboard,
  Layers,
  MessageSquareOff,
  Mic,
  MonitorPlay,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Scissors,
  Settings2,
  Upload,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  getMedalStatus,
  openFolder,
  openMedal,
  pickFolder,
  restoreMedalBackup,
  saveMedalConfig,
} from "../lib/tauriBridge";
import type { MedalAudioSource, MedalConfig, MedalRecordingPreset, MedalStatus } from "../types";
import { SpotlightCard } from "./SpotlightCard";

interface MedalConfigPanelProps {
  preset?: MedalConfig | null;
  onSavePreset?: (config: MedalConfig) => void;
  onNotify?: (kind: "success" | "error" | "info", text: string) => void;
}

type KeyField = "clipKey" | "bookmarkKey" | "screenshotKey" | "pushToTalkKey";

const CLIP_LENGTHS = [15, 30, 60, 120, 180, 300];
const FPS_OPTIONS = [24, 30, 60, 120, 144];
const RESOLUTIONS = [
  { label: "360p", width: 640, height: 360 },
  { label: "480p", width: 854, height: 480 },
  { label: "720p", width: 1280, height: 720 },
  { label: "1080p", width: 1920, height: 1080 },
  { label: "1440p", width: 2560, height: 1440 },
  { label: "4K", width: 3840, height: 2160 },
];
/** Bitrate (Mbps) que o próprio Medal usa em cada preset, por codec. */
const PRESET_BITRATE: Record<string, Record<"low" | "high" | "fullHD", number>> = {
  H264: { low: 3, high: 10, fullHD: 15 },
  H265: { low: 3, high: 7, fullHD: 10 },
  AV1: { low: 3, high: 7, fullHD: 10 },
};
const PRESETS: { id: Exclude<MedalRecordingPreset, "custom">; label: string; desc: string; width: number; height: number; fps: number }[] = [
  { id: "low", label: "Leve", desc: "360p · 24 FPS", width: 640, height: 360, fps: 24 },
  { id: "high", label: "Alta", desc: "720p · 60 FPS", width: 1280, height: 720, fps: 60 },
  { id: "fullHD", label: "Full HD", desc: "1080p · 60 FPS", width: 1920, height: 1080, fps: 60 },
];
const SOURCE_LABELS: Record<string, string> = {
  "game-audio": "Áudio do jogo",
  "medalencoder.exe": "Sons do Medal",
  "discord.exe": "Discord",
  "spotify.exe": "Spotify",
};

const sourceLabel = (id: string) => SOURCE_LABELS[id.toLowerCase()] ?? id;
const cloneConfig = (c: MedalConfig): MedalConfig => JSON.parse(JSON.stringify(c));

/**
 * Converte uma tecla do navegador no formato que o Medal grava ("END", "F8", "ALT + F10",
 * "ALT + SHIFT + d"). Só aceita teclas cujo nome no Medal foi confirmado.
 */
function keyEventToMedal(e: KeyboardEvent): string | null | "modifier" {
  const code = e.code;
  if (["ControlLeft", "ControlRight", "AltLeft", "AltRight", "ShiftLeft", "ShiftRight", "MetaLeft", "MetaRight"].includes(code)) {
    return "modifier";
  }
  let key: string | null = null;
  if (/^F([1-9]|1\d|2[0-4])$/.test(code)) key = code;
  else if (/^Key[A-Z]$/.test(code)) key = code.slice(3).toLowerCase();
  else if (/^Digit\d$/.test(code)) key = code.slice(5);
  else if (/^Numpad\d$/.test(code)) key = `NUMPAD ${code.slice(6)}`;
  else {
    const map: Record<string, string> = {
      NumpadAdd: "NUMPAD +",
      NumpadSubtract: "NUMPAD -",
      NumpadMultiply: "NUMPAD *",
      NumpadDivide: "NUMPAD /",
      NumpadDecimal: "NUMPAD .",
      End: "END",
      Home: "HOME",
    };
    key = map[code] ?? null;
  }
  if (!key) return null;
  const mods: string[] = [];
  if (e.ctrlKey) mods.push("CTRL");
  if (e.altKey) mods.push("ALT");
  if (e.shiftKey) mods.push("SHIFT");
  return [...mods, key].join(" + ");
}

function formatKey(value: string): string {
  if (!value) return "Sem atalho";
  return value
    .split(" + ")
    .map((p) => (p.length === 1 ? p.toUpperCase() : p))
    .join(" + ");
}

function formatSeconds(s: number): string {
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const r = s % 60;
  return r ? `${m}m${r}s` : `${m} min`;
}

// ---------------------------------------------------------------------------
// Controles base
// ---------------------------------------------------------------------------

function Toggle({
  checked,
  onChange,
  label,
  hint,
  disabled,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
  hint?: string;
  disabled?: boolean;
}) {
  return (
    <label
      className={`flex items-start justify-between gap-3 py-2 ${disabled ? "opacity-40" : "cursor-pointer"}`}
    >
      <span className="min-w-0">
        <span className="block text-[13px] text-zinc-100">{label}</span>
        {hint && <span className="block text-[11.5px] leading-snug text-zinc-400">{hint}</span>}
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`relative mt-0.5 h-5 w-9 shrink-0 rounded-full border transition-colors duration-150 cursor-pointer disabled:cursor-not-allowed ${
          checked ? "bg-white border-white" : "bg-[#18181B] border-white/[0.16]"
        }`}
      >
        <span
          className={`absolute left-0 top-0.5 h-3.5 w-3.5 rounded-full transition-transform duration-150 ${
            checked ? "translate-x-[18px] bg-black" : "translate-x-0.5 bg-zinc-400"
          }`}
        />
      </button>
    </label>
  );
}

function Slider({
  label,
  value,
  min,
  max,
  step = 1,
  unit = "",
  onChange,
  disabled,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  onChange: (v: number) => void;
  disabled?: boolean;
}) {
  return (
    <div className={`space-y-1.5 py-1.5 ${disabled ? "opacity-40" : ""}`}>
      <div className="flex items-center justify-between text-[12.5px]">
        <span className="text-zinc-300">{label}</span>
        <span className="font-mono-code text-white tabular-nums">
          {value}
          {unit}
        </span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        aria-label={label}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-full accent-white cursor-pointer disabled:cursor-not-allowed"
      />
    </div>
  );
}

function Section({ icon, title, tag, children }: { icon: ReactNode; title: string; tag?: string; children: ReactNode }) {
  return (
    <SpotlightCard className="rounded-xl p-4 space-y-3">
      <div className="flex items-center gap-2 border-b border-white/[0.06] pb-2.5">
        <span className="text-zinc-200">{icon}</span>
        <h3 className="text-[14px] font-semibold tracking-[-0.015em] text-white">{title}</h3>
        {tag && (
          <span className="ml-auto px-2 py-0.5 rounded text-[10.5px] font-mono-code bg-white/[0.06] text-zinc-300 border border-white/[0.1]">
            {tag}
          </span>
        )}
      </div>
      {children}
    </SpotlightCard>
  );
}

const selectClass =
  "w-full px-3 py-2 rounded-lg bg-[#040405] border border-white/[0.12] text-[13px] text-white focus:border-white/40 focus:outline-none disabled:opacity-40";

function Chip({ active, onClick, children, title }: { active: boolean; onClick: () => void; children: ReactNode; title?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-pressed={active}
      className={`px-2.5 py-1.5 rounded-md text-[12px] font-mono-code border transition-colors duration-150 cursor-pointer ${
        active
          ? "bg-white text-black border-white font-semibold"
          : "bg-[#111114] text-zinc-300 border-white/[0.12] hover:border-white/[0.3] hover:text-white"
      }`}
    >
      {children}
    </button>
  );
}

// ---------------------------------------------------------------------------
// Painel
// ---------------------------------------------------------------------------

export function MedalConfigPanel({ preset, onSavePreset, onNotify }: MedalConfigPanelProps) {
  const [status, setStatus] = useState<MedalStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [cfg, setCfg] = useState<MedalConfig | null>(null);
  const [original, setOriginal] = useState<string>("");
  const [capturing, setCapturing] = useState<KeyField | null>(null);
  const [busy, setBusy] = useState<"apply" | "restore" | "open" | null>(null);
  const [confirmRestore, setConfirmRestore] = useState<"last" | "original" | null>(null);
  const [newExe, setNewExe] = useState("");
  const [customSeconds, setCustomSeconds] = useState("");
  const confirmTimer = useRef<number | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const s = await getMedalStatus();
      setStatus(s);
      if (s.config) {
        setCfg(cloneConfig(s.config));
        setOriginal(JSON.stringify(s.config));
      } else {
        setCfg(null);
        setOriginal("");
      }
    } catch (e) {
      onNotify?.("error", `Não consegui ler o Medal: ${String(e)}`);
    } finally {
      setLoading(false);
    }
  }, [onNotify]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  useEffect(() => () => {
    if (confirmTimer.current) window.clearTimeout(confirmTimer.current);
  }, []);

  const dirty = cfg !== null && JSON.stringify(cfg) !== original;
  const update = (patch: Partial<MedalConfig>) => setCfg((prev) => (prev ? { ...prev, ...patch } : prev));

  // Captura de teclas
  useEffect(() => {
    if (!capturing) return;
    const onKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.code === "Escape") {
        setCapturing(null);
        return;
      }
      const mapped = keyEventToMedal(e);
      if (mapped === "modifier") return; // espera a tecla principal
      if (!mapped) {
        onNotify?.("info", "Essa tecla não é aceita aqui. Use F1–F24, letras, números, NUMPAD, END ou HOME (com CTRL/ALT/SHIFT se quiser).");
        return;
      }
      update({ [capturing]: mapped } as Partial<MedalConfig>);
      setCapturing(null);
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [capturing, onNotify]);

  const gpuCodecs = status?.gpuCodecs ?? [];

  const applyVideoPreset = (id: Exclude<MedalRecordingPreset, "custom">) => {
    if (!cfg) return;
    const p = PRESETS.find((x) => x.id === id)!;
    update({
      recordingPreset: id,
      width: p.width,
      height: p.height,
      targetFps: p.fps,
      bitrate: PRESET_BITRATE[cfg.codec]?.[id] ?? PRESET_BITRATE.H264[id],
    });
  };

  const changeCodec = (codec: string) => {
    if (!cfg) return;
    const patch: Partial<MedalConfig> = { codec };
    if (cfg.recordingPreset !== "custom") {
      patch.bitrate = PRESET_BITRATE[codec]?.[cfg.recordingPreset] ?? cfg.bitrate;
    }
    update(patch);
  };

  const setSource = (id: string, patch: Partial<MedalAudioSource>) => {
    if (!cfg) return;
    update({ splitSources: cfg.splitSources.map((s) => (s.id === id ? { ...s, ...patch } : s)) });
  };

  const addSource = () => {
    if (!cfg) return;
    let exe = newExe.trim();
    if (!exe) return;
    if (!exe.toLowerCase().endsWith(".exe")) exe = `${exe}.exe`;
    if (cfg.splitSources.some((s) => s.id.toLowerCase() === exe.toLowerCase())) {
      onNotify?.("info", `${exe} já está na lista.`);
      return;
    }
    update({ splitSources: [...cfg.splitSources, { id: exe, enabled: true, volume: 100 }] });
    setNewExe("");
  };

  const toggleOutput = (name: string) => {
    if (!cfg) return;
    if (name === "Auto") {
      update({ outputDevices: ["Auto"] });
      return;
    }
    const others = cfg.outputDevices.filter((d) => d !== "Auto");
    const next = others.includes(name) ? others.filter((d) => d !== name) : [...others, name];
    update({ outputDevices: next.length ? next : ["Auto"] });
  };

  const handleApply = async () => {
    if (!cfg || !status) return;
    setBusy("apply");
    try {
      const res = await saveMedalConfig(cfg, status.running);
      onNotify?.(res.ok ? "success" : "error", res.message);
      if (res.ok) await refresh();
    } catch (e) {
      onNotify?.("error", String(e));
    } finally {
      setBusy(null);
    }
  };

  const askRestore = (which: "last" | "original") => {
    if (confirmRestore === which) {
      void doRestore(which);
      return;
    }
    setConfirmRestore(which);
    if (confirmTimer.current) window.clearTimeout(confirmTimer.current);
    confirmTimer.current = window.setTimeout(() => setConfirmRestore(null), 4000);
  };

  const doRestore = async (which: "last" | "original") => {
    setConfirmRestore(null);
    setBusy("restore");
    try {
      const res = await restoreMedalBackup(which);
      onNotify?.(res.ok ? "success" : "error", res.message);
      if (res.ok) await refresh();
    } catch (e) {
      onNotify?.("error", String(e));
    } finally {
      setBusy(null);
    }
  };

  const handleOpenMedal = async () => {
    setBusy("open");
    try {
      const res = await openMedal();
      onNotify?.(res.ok ? "info" : "error", res.message);
      window.setTimeout(() => void refresh(), 4000);
    } finally {
      setBusy(null);
    }
  };

  const missingMic = useMemo(
    () => !!cfg && cfg.micDevice !== "Auto" && !!status && status.mics.length > 0 && !status.mics.includes(cfg.micDevice),
    [cfg, status]
  );
  const missingOutputs = useMemo(
    () => (cfg && status ? cfg.outputDevices.filter((d) => d !== "Auto" && status.outputs.length > 0 && !status.outputs.includes(d)) : []),
    [cfg, status]
  );

  // ---------------------------------------------------------------- estados vazios
  if (loading && !status) {
    return (
      <SpotlightCard className="rounded-xl p-6 flex items-center gap-3 text-[13px] text-zinc-300">
        <RefreshCw className="w-4 h-4 animate-spin" /> Lendo as configurações do Medal...
      </SpotlightCard>
    );
  }

  if (!status?.installed || !cfg) {
    return (
      <SpotlightCard className="rounded-xl p-6 space-y-3">
        <div className="flex items-center gap-2 text-white font-semibold">
          <Clapperboard className="w-4 h-4" /> Medal.tv
        </div>
        <p className="text-[13px] text-zinc-300">
          {status?.error ??
            (status?.installed
              ? "Não encontrei as configurações do Medal."
              : "O Medal não está instalado. Instale pela aba Aplicativos (ele está no pacote Gamer) e abra uma vez para entrar na conta.")}
        </p>
        <div className="flex gap-2">
          {status?.installed && (
            <button type="button" onClick={handleOpenMedal} className="btn-mono-primary px-3 py-2 rounded-lg text-[12.5px] flex items-center gap-1.5 cursor-pointer">
              <Play className="w-3.5 h-3.5" /> Abrir Medal
            </button>
          )}
          <button type="button" onClick={refresh} className="btn-mono-secondary px-3 py-2 rounded-lg text-[12.5px] flex items-center gap-1.5 cursor-pointer">
            <RefreshCw className="w-3.5 h-3.5" /> Verificar de novo
          </button>
        </div>
      </SpotlightCard>
    );
  }

  const renderKeyButton = (field: KeyField, label: string, icon: ReactNode, optional: boolean) => {
    const isCap = capturing === field;
    const value = cfg[field];
    return (
      <div className="flex items-center justify-between gap-3 rounded-lg bg-[#0A0A0C] border border-white/[0.07] px-3 py-2">
        <span className="flex items-center gap-2 text-[13px] text-zinc-200">
          <span className="text-zinc-400">{icon}</span>
          {label}
        </span>
        <span className="flex items-center gap-1.5">
          {optional && value && !isCap && (
            <button
              type="button"
              onClick={() => update({ [field]: "" } as Partial<MedalConfig>)}
              className="p-1.5 rounded-md text-zinc-400 hover:text-white hover:bg-white/[0.06] cursor-pointer"
              aria-label={`Remover atalho de ${label}`}
              title="Remover atalho"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={() => setCapturing(isCap ? null : field)}
            title="Clique e pressione a tecla (ESC cancela)"
            className={`min-w-[96px] justify-center flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-[12px] font-mono-code border transition-colors cursor-pointer ${
              isCap
                ? "bg-white text-black border-white font-semibold animate-pulse"
                : "bg-[#111114] text-white border-white/[0.14] hover:border-white/[0.35]"
            }`}
          >
            {isCap ? "Pressione..." : (
              <>
                <Keyboard className="w-3 h-3 text-zinc-400" />
                <span className={value ? "" : "text-zinc-500"}>{formatKey(value)}</span>
              </>
            )}
          </button>
        </span>
      </div>
    );
  };

  const codecOptions = ["H264", "H265", "AV1"];
  const currentRes = RESOLUTIONS.find((r) => r.width === cfg.width && r.height === cfg.height);

  return (
    <div className="space-y-4">
      {/* Cabeçalho + barra de ações */}
      <SpotlightCard className="rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2 flex-wrap">
              <Clapperboard className="w-4 h-4 text-zinc-200" />
              <h2 className="text-base font-semibold tracking-[-0.02em] text-white">Medal.tv — Clipes & Áudio</h2>
              <span
                className={`px-2 py-0.5 rounded text-[10.5px] font-mono-code border ${
                  status.running ? "bg-white/[0.08] text-zinc-100 border-white/[0.16]" : "bg-white/[0.02] text-zinc-400 border-white/[0.08]"
                }`}
              >
                {status.running ? "MEDAL ABERTO" : "MEDAL FECHADO"}
              </span>
              {dirty && (
                <span className="px-2 py-0.5 rounded text-[10.5px] font-mono-code bg-white text-black font-semibold">NÃO APLICADO</span>
              )}
            </div>
            <p className="text-[12.5px] text-zinc-400 max-w-2xl">
              Edita as configurações do próprio Medal. Antes de gravar, o ForgePC faz backup em{" "}
              <span className="font-mono-code text-zinc-300">ForgePC_Data\backups\medal</span>
              {status.running ? " e reinicia o Medal (ele precisa estar fechado para aceitar as mudanças)." : "."}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {!status.running && (
              <button type="button" onClick={handleOpenMedal} disabled={busy !== null} className="btn-mono-secondary px-2.5 py-1.5 rounded-lg text-[12px] flex items-center gap-1.5 cursor-pointer">
                <Play className="w-3.5 h-3.5" /> Abrir Medal
              </button>
            )}
            <button
              type="button"
              onClick={refresh}
              disabled={busy !== null}
              className="btn-mono-secondary p-2 rounded-lg text-zinc-300 cursor-pointer"
              title="Recarregar do Medal (descarta o que não foi aplicado)"
              aria-label="Recarregar do Medal"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 border-t border-white/[0.06] pt-3">
          <button
            type="button"
            onClick={handleApply}
            disabled={!dirty || busy !== null || capturing !== null}
            className="btn-mono-primary px-3.5 py-2 rounded-lg text-[12.5px] font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {busy === "apply" ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
            {status.running ? "Aplicar e reiniciar Medal" : "Aplicar no Medal"}
          </button>
          <button
            type="button"
            onClick={() => {
              onSavePreset?.(cloneConfig(cfg));
              onNotify?.("success", "Preset do Medal salvo no seu perfil (vai junto no ForgePC_Data).");
            }}
            className="btn-mono-secondary px-3 py-2 rounded-lg text-[12.5px] flex items-center gap-1.5 cursor-pointer"
            title="Guarda esta configuração no profile.json para restaurar depois de formatar"
          >
            <Save className="w-3.5 h-3.5" /> Salvar como meu preset
          </button>
          {preset && (
            <button
              type="button"
              onClick={() => {
                setCfg(cloneConfig(preset));
                onNotify?.("info", "Seu preset foi carregado. Confira e clique em Aplicar.");
              }}
              className="btn-mono-secondary px-3 py-2 rounded-lg text-[12.5px] flex items-center gap-1.5 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" /> Carregar meu preset
            </button>
          )}
          <span className="flex-1" />
          {status.hasLastBackup && (
            <button
              type="button"
              onClick={() => askRestore("last")}
              disabled={busy !== null}
              className={`px-3 py-2 rounded-lg text-[12.5px] flex items-center gap-1.5 cursor-pointer ${
                confirmRestore === "last" ? "btn-mono-primary" : "btn-mono-secondary"
              }`}
            >
              <RotateCcw className="w-3.5 h-3.5" />
              {confirmRestore === "last" ? "Confirmar? Clique de novo" : "Desfazer última aplicação"}
            </button>
          )}
          {status.hasOriginalBackup && (
            <button
              type="button"
              onClick={() => askRestore("original")}
              disabled={busy !== null}
              className={`px-3 py-2 rounded-lg text-[12.5px] flex items-center gap-1.5 cursor-pointer ${
                confirmRestore === "original" ? "btn-mono-primary" : "btn-mono-secondary"
              }`}
              title="Volta ao estado de antes da primeira vez que o ForgePC mexeu no Medal"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              {confirmRestore === "original" ? "Confirmar? Clique de novo" : "Voltar ao original"}
            </button>
          )}
        </div>
      </SpotlightCard>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 items-start">
        {/* 1. Clipe & atalhos */}
        <Section icon={<Scissors className="w-4 h-4" />} title="Clipe & Atalhos">
          <div className="space-y-2">
            {renderKeyButton("clipKey", "Tecla de clipar", <Scissors className="w-3.5 h-3.5" />, false)}
            {renderKeyButton("bookmarkKey", "Marcador (bookmark)", <Bookmark className="w-3.5 h-3.5" />, true)}
            {renderKeyButton("screenshotKey", "Captura de tela", <Camera className="w-3.5 h-3.5" />, true)}
          </div>
          <div className="space-y-2 pt-1">
            <div className="text-[12.5px] text-zinc-300">
              Duração do clipe: <span className="font-mono-code text-white">{formatSeconds(cfg.clipSeconds)}</span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {CLIP_LENGTHS.map((s) => (
                <Chip key={s} active={cfg.clipSeconds === s} onClick={() => update({ clipSeconds: s })}>
                  {formatSeconds(s)}
                </Chip>
              ))}
              <div className="flex items-center gap-1">
                <input
                  type="number"
                  min={5}
                  max={600}
                  placeholder="seg."
                  aria-label="Duração personalizada em segundos"
                  value={customSeconds}
                  onChange={(e) => setCustomSeconds(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      const n = Math.round(Number(customSeconds));
                      if (n >= 5 && n <= 600) {
                        update({ clipSeconds: n });
                        setCustomSeconds("");
                      }
                    }
                  }}
                  className="w-20 px-2 py-1.5 rounded-md bg-[#040405] border border-white/[0.12] font-mono-code text-[12px] text-white focus:border-white/40 focus:outline-none"
                />
              </div>
            </div>
            {!CLIP_LENGTHS.includes(cfg.clipSeconds) && (
              <p className="text-[11.5px] text-zinc-400">
                Duração personalizada: o Medal mostra só {CLIP_LENGTHS.map(formatSeconds).join(", ")} no menu dele.
              </p>
            )}
          </div>
        </Section>

        {/* 2. Microfone */}
        <Section icon={<Mic className="w-4 h-4" />} title="Microfone">
          <Toggle checked={cfg.micEnabled} onChange={(v) => update({ micEnabled: v })} label="Gravar microfone" />
          <div className={cfg.micEnabled ? "space-y-1" : "space-y-1 opacity-40 pointer-events-none"}>
            <select
              value={cfg.micDevice}
              onChange={(e) => update({ micDevice: e.target.value })}
              className={selectClass}
              aria-label="Microfone"
            >
              <option value="Auto">Padrão do Windows (Auto)</option>
              {status.mics.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
              {missingMic && <option value={cfg.micDevice}>{cfg.micDevice} (não conectado)</option>}
            </select>
            {missingMic && (
              <p className="flex items-center gap-1.5 text-[11.5px] text-zinc-300">
                <AlertTriangle className="w-3.5 h-3.5" /> Esse microfone não está conectado agora.
              </p>
            )}
            <Slider label="Volume do microfone" value={cfg.micGain} min={0} max={100} unit="%" onChange={(v) => update({ micGain: v })} />
            <Toggle checked={cfg.noiseSuppression} onChange={(v) => update({ noiseSuppression: v })} label="Supressão de ruído" hint="Corta chiado, ventilador e teclado." />
            <Toggle checked={cfg.noiseGate} onChange={(v) => update({ noiseGate: v })} label="Noise gate" hint="Só grava quando o som passa do limite." />
            <Slider
              label="Limite do noise gate"
              value={cfg.noiseGateThreshold}
              min={-100}
              max={0}
              unit=" dB"
              disabled={!cfg.noiseGate}
              onChange={(v) => update({ noiseGateThreshold: v })}
            />
            <Toggle checked={cfg.monoMic} onChange={(v) => update({ monoMic: v })} label="Microfone em mono" hint="Use se sua voz sai só de um lado." />
            <Toggle checked={cfg.pushToTalk} onChange={(v) => update({ pushToTalk: v })} label="Apertar para falar (push-to-talk)" />
            {cfg.pushToTalk && renderKeyButton("pushToTalkKey", "Tecla de falar", <Mic className="w-3.5 h-3.5" />, true)}
          </div>
        </Section>

        {/* 3. Áudio */}
        <Section icon={<Headphones className="w-4 h-4" />} title="Áudio gravado">
          <div className="rounded-lg border border-white/[0.1] bg-white/[0.03] px-3 py-1">
            <Toggle
              checked={cfg.multipleAudioTracks}
              onChange={(v) => update({ multipleAudioTracks: v })}
              label="Faixas de áudio separadas"
              hint="Jogo, Discord e microfone em trilhas diferentes no vídeo: dá para ajustar o volume de cada um depois, no editor."
            />
          </div>
          <div className="grid grid-cols-2 gap-1.5" role="radiogroup" aria-label="Modo de áudio">
            {([
              ["splitByProcess", "Por aplicativo", "Escolhe o que entra"],
              ["allPcAudio", "Todo o áudio do PC", "Grava a saída inteira"],
            ] as const).map(([id, label, desc]) => (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={cfg.audioMode === id}
                onClick={() => update({ audioMode: id })}
                className={`text-left rounded-lg border px-3 py-2 transition-colors cursor-pointer ${
                  cfg.audioMode === id ? "bg-white text-black border-white" : "bg-[#0A0A0C] border-white/[0.1] hover:border-white/[0.3]"
                }`}
              >
                <span className={`block text-[13px] font-semibold ${cfg.audioMode === id ? "text-black" : "text-white"}`}>{label}</span>
                <span className={`block text-[11.5px] ${cfg.audioMode === id ? "text-black/70" : "text-zinc-400"}`}>{desc}</span>
              </button>
            ))}
          </div>

          {cfg.audioMode === "splitByProcess" ? (
            <div className="space-y-2">
              {cfg.splitSources.map((s) => (
                <div key={s.id} className="rounded-lg bg-[#0A0A0C] border border-white/[0.07] px-3 py-2 space-y-1">
                  <div className="flex items-center gap-2">
                    <span className={`flex-1 min-w-0 truncate text-[13px] ${s.enabled ? "text-zinc-100" : "text-zinc-500"}`} title={s.id}>
                      {sourceLabel(s.id)}
                      {sourceLabel(s.id) !== s.id && <span className="ml-1.5 font-mono-code text-[11px] text-zinc-500">{s.id}</span>}
                    </span>
                    {s.id !== "game-audio" && (
                      <button
                        type="button"
                        onClick={() => update({ splitSources: cfg.splitSources.filter((x) => x.id !== s.id) })}
                        className="p-1 rounded text-zinc-500 hover:text-white cursor-pointer"
                        aria-label={`Remover ${sourceLabel(s.id)}`}
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      role="switch"
                      aria-checked={s.enabled}
                      aria-label={`Gravar ${sourceLabel(s.id)}`}
                      onClick={() => setSource(s.id, { enabled: !s.enabled })}
                      className={`relative h-5 w-9 shrink-0 rounded-full border transition-colors cursor-pointer ${
                        s.enabled ? "bg-white border-white" : "bg-[#18181B] border-white/[0.16]"
                      }`}
                    >
                      <span className={`absolute left-0 top-0.5 h-3.5 w-3.5 rounded-full transition-transform ${s.enabled ? "translate-x-[18px] bg-black" : "translate-x-0.5 bg-zinc-400"}`} />
                    </button>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={s.volume}
                    disabled={!s.enabled}
                    aria-label={`Volume de ${sourceLabel(s.id)}`}
                    onChange={(e) => setSource(s.id, { volume: Number(e.target.value) })}
                    className="w-full accent-white cursor-pointer disabled:opacity-30"
                  />
                </div>
              ))}
              <div className="flex gap-1.5">
                <input
                  value={newExe}
                  onChange={(e) => setNewExe(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && addSource()}
                  placeholder="Outro app (ex.: chrome.exe)"
                  aria-label="Adicionar aplicativo pelo nome do .exe"
                  className="flex-1 px-3 py-2 rounded-lg bg-[#040405] border border-white/[0.12] text-[12.5px] font-mono-code text-white focus:border-white/40 focus:outline-none"
                />
                <button type="button" onClick={addSource} className="btn-mono-secondary px-3 rounded-lg text-[12.5px] flex items-center gap-1 cursor-pointer">
                  <Plus className="w-3.5 h-3.5" /> Adicionar
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-2">
              <Toggle checked={cfg.allPcEnabled} onChange={(v) => update({ allPcEnabled: v })} label="Gravar áudio do PC" />
              <Slider label="Volume" value={cfg.allPcVolume} min={0} max={100} unit="%" disabled={!cfg.allPcEnabled} onChange={(v) => update({ allPcVolume: v })} />
              <div className={`space-y-1 ${cfg.allPcEnabled ? "" : "opacity-40 pointer-events-none"}`}>
                <div className="text-[12.5px] text-zinc-300">Saídas gravadas</div>
                {["Auto", ...status.outputs, ...missingOutputs].map((name) => {
                  const checked = cfg.outputDevices.includes(name);
                  return (
                    <label key={name} className="flex items-center gap-2 rounded-md px-2 py-1.5 hover:bg-white/[0.03] cursor-pointer">
                      <input type="checkbox" checked={checked} onChange={() => toggleOutput(name)} className="accent-white" />
                      <span className="text-[12.5px] text-zinc-200 truncate">
                        {name === "Auto" ? "Padrão do Windows (Auto)" : name}
                        {missingOutputs.includes(name) && <span className="text-zinc-500"> (não conectado)</span>}
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>
          )}
          <Toggle checked={cfg.gameAudioOnly} onChange={(v) => update({ gameAudioOnly: v })} label="Só o áudio do jogo" hint="Ignora os outros aplicativos." />
        </Section>

        {/* 4. Vídeo */}
        <Section icon={<MonitorPlay className="w-4 h-4" />} title="Qualidade de vídeo" tag={status.gpuName ?? undefined}>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5" role="radiogroup" aria-label="Preset de gravação">
            {PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                role="radio"
                aria-checked={cfg.recordingPreset === p.id}
                onClick={() => applyVideoPreset(p.id)}
                className={`rounded-lg border px-2.5 py-2 text-left transition-colors cursor-pointer ${
                  cfg.recordingPreset === p.id ? "bg-white border-white" : "bg-[#0A0A0C] border-white/[0.1] hover:border-white/[0.3]"
                }`}
              >
                <span className={`block text-[13px] font-semibold ${cfg.recordingPreset === p.id ? "text-black" : "text-white"}`}>{p.label}</span>
                <span className={`block text-[11px] font-mono-code ${cfg.recordingPreset === p.id ? "text-black/70" : "text-zinc-400"}`}>{p.desc}</span>
              </button>
            ))}
            <button
              type="button"
              role="radio"
              aria-checked={cfg.recordingPreset === "custom"}
              onClick={() => update({ recordingPreset: "custom" })}
              className={`rounded-lg border px-2.5 py-2 text-left transition-colors cursor-pointer ${
                cfg.recordingPreset === "custom" ? "bg-white border-white" : "bg-[#0A0A0C] border-white/[0.1] hover:border-white/[0.3]"
              }`}
            >
              <span className={`block text-[13px] font-semibold ${cfg.recordingPreset === "custom" ? "text-black" : "text-white"}`}>Personalizado</span>
              <span className={`block text-[11px] font-mono-code ${cfg.recordingPreset === "custom" ? "text-black/70" : "text-zinc-400"}`}>Você escolhe</span>
            </button>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <label className="space-y-1">
              <span className="block text-[12px] text-zinc-400">Resolução</span>
              <select
                value={currentRes ? `${currentRes.width}x${currentRes.height}` : `${cfg.width}x${cfg.height}`}
                onChange={(e) => {
                  const [w, h] = e.target.value.split("x").map(Number);
                  update({ width: w, height: h, recordingPreset: "custom" });
                }}
                className={selectClass}
              >
                {RESOLUTIONS.map((r) => (
                  <option key={r.label} value={`${r.width}x${r.height}`}>
                    {r.label} ({r.width}×{r.height})
                  </option>
                ))}
                {!currentRes && <option value={`${cfg.width}x${cfg.height}`}>{cfg.width}×{cfg.height}</option>}
              </select>
            </label>
            <label className="space-y-1">
              <span className="block text-[12px] text-zinc-400">FPS</span>
              <select
                value={cfg.targetFps}
                onChange={(e) => update({ targetFps: Number(e.target.value), recordingPreset: "custom" })}
                className={selectClass}
              >
                {FPS_OPTIONS.map((f) => (
                  <option key={f} value={f}>
                    {f} FPS
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="block text-[12px] text-zinc-400">Codec</span>
              <select value={cfg.codec} onChange={(e) => changeCodec(e.target.value)} className={selectClass}>
                {codecOptions.map((c) => {
                  const unsupported = gpuCodecs.length > 0 && !gpuCodecs.includes(c);
                  return (
                    <option key={c} value={c} disabled={unsupported && c !== cfg.codec}>
                      {c}
                      {c === "H265" ? " (menor arquivo)" : c === "AV1" ? " (mais leve, mais novo)" : " (mais compatível)"}
                      {unsupported ? " — sua GPU não suporta" : ""}
                    </option>
                  );
                })}
              </select>
            </label>
            <label className="space-y-1">
              <span className="block text-[12px] text-zinc-400">Codificador</span>
              <select value={cfg.encoder} onChange={(e) => update({ encoder: e.target.value })} className={selectClass}>
                {(status.encoderOptions.length ? status.encoderOptions : ["GPU", "CPU"]).map((enc) => (
                  <option key={enc} value={enc}>
                    {enc === "GPU" ? "GPU (recomendado)" : "CPU (pesa no jogo)"}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <Slider
            label="Bitrate"
            value={cfg.bitrate}
            min={1}
            max={50}
            unit=" Mbps"
            onChange={(v) => update({ bitrate: v, recordingPreset: "custom" })}
          />
          <div className="flex items-center justify-between gap-3">
            <span className="text-[13px] text-zinc-100">Taxa de quadros</span>
            <div className="flex gap-1.5">
              <Chip active={cfg.fpsMode === "VFR"} onClick={() => update({ fpsMode: "VFR" })} title="Variável: arquivo menor">
                VFR
              </Chip>
              <Chip active={cfg.fpsMode === "CFR"} onClick={() => update({ fpsMode: "CFR" })} title="Constante: melhor para editar">
                CFR
              </Chip>
            </div>
          </div>
          <div className="space-y-1 pt-1">
            <span className="block text-[12px] text-zinc-400">Pasta dos clipes</span>
            <div className="flex gap-1.5">
              <div
                className="flex-1 min-w-0 truncate px-3 py-2 rounded-lg bg-[#040405] border border-white/[0.12] font-mono-code text-[12px] text-zinc-200"
                title={cfg.clipFolder}
              >
                {cfg.clipFolder || "Padrão do Medal"}
              </div>
              <button
                type="button"
                onClick={async () => {
                  const dir = await pickFolder(cfg.clipFolder || undefined);
                  if (dir) update({ clipFolder: dir });
                }}
                className="btn-mono-secondary px-3 rounded-lg text-[12.5px] cursor-pointer"
              >
                Trocar
              </button>
              {cfg.clipFolder && (
                <button
                  type="button"
                  onClick={() => openFolder(cfg.clipFolder, true)}
                  className="btn-mono-secondary px-2.5 rounded-lg cursor-pointer"
                  aria-label="Abrir pasta dos clipes"
                  title="Abrir no Explorer"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        </Section>

        {/* 5. Discord & privacidade */}
        <Section icon={<MessageSquareOff className="w-4 h-4" />} title="Discord & Privacidade">
          <Toggle
            checked={cfg.discordRpc}
            onChange={(v) => update({ discordRpc: v })}
            label="Mostrar Medal no Discord"
            hint="Rich Presence: aparece no seu perfil que você está usando o Medal."
          />
          <Toggle
            checked={cfg.discordRpcSubgame}
            onChange={(v) => update({ discordRpcSubgame: v })}
            label="Mostrar o jogo no status do Discord"
            disabled={!cfg.discordRpc}
          />
          <Toggle checked={cfg.streamerMode} onChange={(v) => update({ streamerMode: v })} label="Modo streamer" hint="Esconde informações pessoais na tela do Medal." />
          <div className="flex items-center justify-between gap-3 py-2">
            <span className="text-[13px] text-zinc-100">Privacidade padrão dos uploads</span>
            <div className="flex gap-1.5">
              <Chip active={cfg.defaultPrivacy === "Public"} onClick={() => update({ defaultPrivacy: "Public" })}>
                Público
              </Chip>
              <Chip active={cfg.defaultPrivacy === "Unlisted"} onClick={() => update({ defaultPrivacy: "Unlisted" })}>
                Não listado
              </Chip>
            </div>
          </div>
        </Section>

        {/* 6. Extras */}
        <Section icon={<Settings2 className="w-4 h-4" />} title="Tela, avisos e inicialização">
          <Toggle checked={cfg.showOverlay} onChange={(v) => update({ showOverlay: v })} label="Overlay no jogo" />
          <Toggle checked={cfg.showCursor} onChange={(v) => update({ showCursor: v })} label="Mostrar o cursor nos clipes" />
          <Toggle checked={cfg.clipSavedSoundAlerts} onChange={(v) => update({ clipSavedSoundAlerts: v })} label="Som ao salvar clipe" />
          <Toggle checked={cfg.globalSoundAlerts} onChange={(v) => update({ globalSoundAlerts: v })} label="Sons de aviso do Medal" />
          <Toggle checked={cfg.allowNotificationPopups} onChange={(v) => update({ allowNotificationPopups: v })} label="Pop-ups de notificação" />
          <Toggle
            checked={cfg.icymiEnabled}
            onChange={(v) => update({ icymiEnabled: v })}
            label="Clipes automáticos (ICYMI)"
            hint="O Medal clipa sozinho kills e momentos marcantes."
          />
          <Toggle checked={cfg.launchAutomatically} onChange={(v) => update({ launchAutomatically: v })} label="Iniciar com o Windows" />
          <Toggle checked={cfg.startMinimized} onChange={(v) => update({ startMinimized: v })} label="Iniciar minimizado" />
          <Toggle checked={cfg.quitOnClose} onChange={(v) => update({ quitOnClose: v })} label="Fechar de verdade no X" hint="Desligado, o Medal continua na bandeja." />
          <Toggle
            checked={cfg.freeUpSpace}
            onChange={(v) => update({ freeUpSpace: v })}
            label="Liberar espaço automaticamente"
            hint="Apaga clipes antigos quando o disco enche."
          />
        </Section>
      </div>

      <div className="flex items-center gap-2 text-[11.5px] text-zinc-400">
        <Layers className="w-3.5 h-3.5" />
        Só as opções que você mudar são gravadas. As outras configurações do Medal ficam como estão.
      </div>
    </div>
  );
}
