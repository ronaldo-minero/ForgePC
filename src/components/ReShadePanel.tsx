import {
  Camera,
  FolderOpen,
  FolderSearch,
  HardDrive,
  Keyboard,
  Palette,
  RefreshCw,
  Save,
  Trash2,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import {
  cleanFivemCache,
  getFivemCacheStatus,
  getReshadeStatus,
  installReshade,
  openFolder,
  pickFolder,
  removeReshade,
  saveReshadeConfig,
} from "../lib/tauriBridge";
import type { FivemCacheStatus, ReShadeStatus } from "../types";
import { SpotlightCard } from "./SpotlightCard";

interface ReShadePanelProps {
  fivemOverride?: string | null;
  onFivemOverrideChange?: (path: string) => void;
  onNotify?: (kind: "success" | "error" | "info", text: string) => void;
}

const VK_NAMES: Record<number, string> = {
  8: "Backspace",
  9: "Tab",
  13: "Enter",
  19: "Pause",
  20: "CapsLock",
  27: "Esc",
  32: "Space",
  33: "Page Up",
  34: "Page Down",
  35: "End",
  36: "Home",
  37: "Left",
  38: "Up",
  39: "Right",
  40: "Down",
  44: "Print Screen",
  45: "Insert",
  46: "Delete",
  96: "Num 0",
  97: "Num 1",
  98: "Num 2",
  99: "Num 3",
  100: "Num 4",
  101: "Num 5",
  102: "Num 6",
  103: "Num 7",
  104: "Num 8",
  105: "Num 9",
  106: "Num *",
  107: "Num +",
  109: "Num -",
  110: "Num .",
  111: "Num /",
  112: "F1",
  113: "F2",
  114: "F3",
  115: "F4",
  116: "F5",
  117: "F6",
  118: "F7",
  119: "F8",
  120: "F9",
  121: "F10",
  122: "F11",
  123: "F12",
  144: "NumLock",
  145: "ScrollLock",
  192: "' / ~",
};

function formatReshadeKey(raw: string): string {
  const parts = raw.split(",").map((p) => parseInt(p.trim(), 10) || 0);
  const vk = parts[0] ?? 0;
  if (vk === 0) return "Nenhuma";
  const mods: string[] = [];
  if (parts[1] === 1) mods.push("Ctrl");
  if (parts[2] === 1) mods.push("Shift");
  if (parts[3] === 1) mods.push("Alt");
  const keyName =
    VK_NAMES[vk] ??
    (vk >= 48 && vk <= 90 ? String.fromCharCode(vk) : `VK ${vk}`);
  return mods.length > 0 ? `${mods.join(" + ")} + ${keyName}` : keyName;
}

function keyEventToReshade(e: KeyboardEvent): string | null {
  // Ignore pure modifier presses until actual key is hit
  if (["Control", "Shift", "Alt", "Meta"].includes(e.key)) return null;

  let vk = e.keyCode || 0;
  if (e.code === "PrintScreen") vk = 44;
  else if (e.code === "Home") vk = 36;
  else if (e.code === "Insert") vk = 45;
  else if (e.code === "Delete") vk = 46;
  else if (e.code === "End") vk = 35;
  else if (e.code === "PageUp") vk = 33;
  else if (e.code === "PageDown") vk = 34;

  if (!vk) return null;
  const ctrl = e.ctrlKey ? 1 : 0;
  const shift = e.shiftKey ? 1 : 0;
  const alt = e.altKey ? 1 : 0;
  return `${vk},${ctrl},${shift},${alt}`;
}

export function ReShadePanel({
  fivemOverride,
  onFivemOverrideChange,
  onNotify,
}: ReShadePanelProps) {
  const [cacheStatus, setCacheStatus] = useState<FivemCacheStatus | null>(null);
  const [cleaningCache, setCleaningCache] = useState(false);

  const [rs, setRs] = useState<ReShadeStatus | null>(null);
  const [presetsFolderOverride, setPresetsFolderOverride] = useState<string | null>(null);
  const [busyRs, setBusyRs] = useState<"install" | "remove" | "save" | null>(null);

  // Editable ReShade config fields
  const [keyOverlay, setKeyOverlay] = useState("36,0,0,0");
  const [keyScreenshot, setKeyScreenshot] = useState("46,0,0,0");
  const [screenshotPath, setScreenshotPath] = useState("");
  const [presetsFolder, setPresetsFolder] = useState("");
  const [selectedPresetRel, setSelectedPresetRel] = useState("");
  const [capturing, setCapturing] = useState<"overlay" | "screenshot" | null>(null);

  const refreshAll = useCallback(
    async (folderOverride?: string | null, fivemPathOverride?: string | null) => {
      try {
        const effFolder = folderOverride !== undefined ? folderOverride : presetsFolderOverride;
        const effFivem = fivemPathOverride !== undefined ? fivemPathOverride : fivemOverride;
        const [c, r] = await Promise.all([
          getFivemCacheStatus(effFivem),
          getReshadeStatus(effFolder, effFivem),
        ]);
        setCacheStatus(c);
        setRs(r);
        setKeyOverlay(r.keyOverlay);
        setKeyScreenshot(r.keyScreenshot);
        setScreenshotPath(r.screenshotPath);
        setPresetsFolder(r.presetsFolder);

        // Match currently active PresetPath to one of availablePresets
        const normPreset = r.presetPath.toLowerCase();
        const matched = r.availablePresets.find((rel) =>
          normPreset.endsWith(rel.toLowerCase())
        );
        if (matched) {
          setSelectedPresetRel(matched);
        } else if (r.availablePresets.length > 0) {
          const def =
            r.availablePresets.find((p) => p.toLowerCase().includes("ksgraphicv3")) ??
            r.availablePresets[0];
          setSelectedPresetRel(def);
        } else {
          setSelectedPresetRel("");
        }
      } catch {
        // ignore
      }
    },
    [presetsFolderOverride, fivemOverride]
  );

  useEffect(() => {
    refreshAll();
  }, [refreshAll]);

  // Global keyboard listener while capturing a shortcut key
  useEffect(() => {
    if (!capturing) return;
    const onKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Escape") {
        setCapturing(null);
        return;
      }
      const code = keyEventToReshade(e);
      if (!code) return;
      if (capturing === "overlay") setKeyOverlay(code);
      else setKeyScreenshot(code);
      setCapturing(null);
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [capturing]);

  const handleCleanCache = async () => {
    setCleaningCache(true);
    try {
      let effFivem = fivemOverride ?? null;
      if (cacheStatus && !cacheStatus.fivemFound) {
        onNotify?.(
          "info",
          "Pasta FiveM.app não encontrada automaticamente. Selecione a pasta do FiveM para limpar o cache!"
        );
        const picked = await pickFolder();
        if (!picked) {
          onNotify?.("error", "Seleção cancelada.");
          return;
        }
        effFivem = picked;
        onFivemOverrideChange?.(picked);
      }
      let res = await cleanFivemCache(effFivem);
      if (!res.ok && res.detail === "NEED_FIVEM_FOLDER") {
        onNotify?.("info", "Selecione a pasta FiveM.app (onde fica a pasta data).");
        const picked = await pickFolder();
        if (picked) {
          effFivem = picked;
          onFivemOverrideChange?.(picked);
          res = await cleanFivemCache(picked);
        }
      }
      onNotify?.(res.ok ? "success" : "error", res.message);
      await refreshAll(undefined, effFivem);
    } finally {
      setCleaningCache(false);
    }
  };

  const handleInstallReshade = async () => {
    setBusyRs("install");
    try {
      let effFivem = fivemOverride ?? null;
      if (cacheStatus && !cacheStatus.fivemFound) {
        onNotify?.(
          "info",
          "Pasta FiveM.app não encontrada automaticamente. Selecione a pasta onde o FiveM está instalado!"
        );
        const picked = await pickFolder();
        if (!picked) {
          onNotify?.("error", "Seleção cancelada. Selecione a pasta do FiveM para instalar o ReShade.");
          return;
        }
        effFivem = picked;
        onFivemOverrideChange?.(picked);
      }
      let res = await installReshade(effFivem);
      if (!res.ok && res.detail === "NEED_FIVEM_FOLDER") {
        onNotify?.("info", "Selecione a pasta FiveM.app para instalar o ReShade!");
        const picked = await pickFolder();
        if (picked) {
          effFivem = picked;
          onFivemOverrideChange?.(picked);
          res = await installReshade(picked);
        }
      }
      onNotify?.(res.ok ? "success" : "error", res.message);
      setPresetsFolderOverride(null);
      await refreshAll(null, effFivem);
    } finally {
      setBusyRs(null);
    }
  };

  const handleRemoveReshade = async () => {
    setBusyRs("remove");
    try {
      const res = await removeReshade(fivemOverride);
      onNotify?.(res.ok ? "success" : "error", res.message);
      await refreshAll();
    } finally {
      setBusyRs(null);
    }
  };

  const handlePickScreenshotsDir = async () => {
    const picked = await pickFolder(screenshotPath || undefined);
    if (picked) {
      setScreenshotPath(picked.endsWith("\\") ? picked : `${picked}\\`);
    }
  };

  const handlePickPresetsDir = async () => {
    const picked = await pickFolder(presetsFolder || rs?.defaultPresetsDir);
    if (picked) {
      setPresetsFolderOverride(picked);
      await refreshAll(picked);
    }
  };

  const handleUseDefaultPresetsDir = async () => {
    if (!rs) return;
    setPresetsFolderOverride(rs.defaultPresetsDir);
    await refreshAll(rs.defaultPresetsDir);
  };

  const handleSaveConfig = async () => {
    setBusyRs("save");
    try {
      const baseFolder = presetsFolder.replace(/\\+$/, "");
      const fullPresetPath = selectedPresetRel
        ? `${baseFolder}\\${selectedPresetRel}`
        : rs?.presetPath ?? "";

      const res = await saveReshadeConfig(
        {
          keyOverlay,
          keyScreenshot,
          screenshotPath,
          presetPath: fullPresetPath,
        },
        fivemOverride
      );
      onNotify?.(res.ok ? "success" : "error", res.message);
      await refreshAll(presetsFolder);
    } finally {
      setBusyRs(null);
    }
  };

  const cacheText = cacheStatus
    ? cacheStatus.cacheSizeMb >= 1024
      ? `${(cacheStatus.cacheSizeMb / 1024).toFixed(2)} GB`
      : `${cacheStatus.cacheSizeMb.toFixed(1)} MB`
    : "--";

  return (
    <div className="space-y-4">
      {/* 1. FiveM Cache Cleaner */}
      <SpotlightCard className="rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <HardDrive className="w-4 h-4 text-white shrink-0" />
            <h3 className="text-[14px] font-semibold tracking-[-0.015em] text-white">
              Limpeza de Cache do FiveM
            </h3>
            <span className="px-2 py-0.5 rounded bg-white/[0.07] border border-white/[0.12] text-[10.5px] font-mono-code text-zinc-200 tabular-nums">
              {cacheText} acumulados
            </span>
          </div>
          <p className="text-xs text-zinc-400">
            Apaga <span className="font-mono-code text-zinc-300">cache</span>,{" "}
            <span className="font-mono-code text-zinc-300">server-cache</span>,{" "}
            <span className="font-mono-code text-zinc-300">server-cache-priv</span>,{" "}
            <span className="font-mono-code text-zinc-300">nui-storage</span> e{" "}
            <span className="font-mono-code text-zinc-300">crashes</span> mantendo{" "}
            <span className="text-white font-medium">game-storage</span> intacto.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {cacheStatus && (
            <button
              onClick={() => openFolder(cacheStatus.dataDir, false)}
              className="btn-mono-secondary flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium cursor-pointer"
            >
              <FolderOpen className="w-3.5 h-3.5 text-zinc-400" />
              Abrir data
            </button>
          )}
          <button
            onClick={handleCleanCache}
            disabled={cleaningCache}
            className="btn-mono-primary flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs cursor-pointer disabled:opacity-40"
          >
            <Trash2 className="w-3.5 h-3.5" />
            {cleaningCache ? "Limpando..." : "Limpar Cache"}
          </button>
        </div>
      </SpotlightCard>

      {/* 2. ReShade Installer & Configurator */}
      <SpotlightCard className="rounded-xl p-4 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-white/[0.06] pb-3.5">
          <div className="space-y-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <Palette className="w-4 h-4 text-white shrink-0" />
              <h3 className="text-[14px] font-semibold tracking-[-0.015em] text-white">
                ReShade + 28 Presets (iKsR) - Instalador & Configurador
              </h3>
              <span
                className={`px-2 py-0.5 rounded text-[10px] font-mono-code uppercase ${
                  rs?.installed
                    ? "bg-white text-black font-bold"
                    : "bg-white/[0.06] text-zinc-400 border border-white/[0.1]"
                }`}
              >
                {rs?.installed ? "RESHADE INSTALADO" : "NÃO INSTALADO"}
              </span>
            </div>
            <p className="text-[11.5px] text-zinc-400">
              Instala o ReShade + Shaders em <span className="font-mono-code text-zinc-300">FiveM\plugins</span>, cria{" "}
              <span className="font-mono-code text-zinc-300">plugins\reshades</span> com todos os 28 presets e edita o{" "}
              <span className="font-mono-code text-zinc-300">ReShade.ini</span> direto por aqui.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              onClick={handleInstallReshade}
              disabled={busyRs !== null || !rs?.payloadReady}
              className="btn-mono-primary px-3.5 py-2 rounded-lg text-xs cursor-pointer disabled:opacity-40"
            >
              {busyRs === "install"
                ? "Instalando ReShade..."
                : rs?.installed
                  ? "Reinstalar ReShade + Presets"
                  : "Instalar ReShade + 28 Presets"}
            </button>
            {rs?.installed && (
              <button
                onClick={handleRemoveReshade}
                disabled={busyRs !== null}
                className="btn-mono-secondary flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium cursor-pointer disabled:opacity-40"
              >
                <Trash2 className="w-3.5 h-3.5" />
                {busyRs === "remove" ? "..." : "Remover"}
              </button>
            )}
          </div>
        </div>

        {/* 4 Config Controls (Active when ReShade is installed, shown cleanly with hint if not installed) */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {/* 1. Tecla do Menu do ReShade */}
          <div className="rounded-xl bg-[#070708] border border-white/[0.09] p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10.5px] font-mono-code uppercase tracking-wider text-zinc-400 flex items-center gap-1.5">
                <Keyboard className="w-3.5 h-3.5 text-white" />
                1. Tecla do Menu ReShade
              </span>
              <span className="text-[10px] font-mono-code text-zinc-600">KeyOverlay</span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <div className="px-3 py-1.5 rounded-lg bg-[#040405] border border-white/[0.1] font-mono-code text-xs text-white">
                {capturing === "overlay"
                  ? "Pressione a nova tecla (Esc cancela)..."
                  : formatReshadeKey(keyOverlay)}
              </div>
              <button
                onClick={() => setCapturing(capturing === "overlay" ? null : "overlay")}
                disabled={!rs?.installed}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer disabled:opacity-35 ${
                  capturing === "overlay" ? "bg-white text-black font-semibold" : "btn-mono-secondary"
                }`}
              >
                {capturing === "overlay" ? "Aguardando..." : "Trocar Tecla"}
              </button>
            </div>
          </div>

          {/* 2. Tecla de Captura de Tela */}
          <div className="rounded-xl bg-[#070708] border border-white/[0.09] p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10.5px] font-mono-code uppercase tracking-wider text-zinc-400 flex items-center gap-1.5">
                <Camera className="w-3.5 h-3.5 text-white" />
                2. Tecla de Captura (Screenshot)
              </span>
              <span className="text-[10px] font-mono-code text-zinc-600">KeyScreenshot</span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <div className="px-3 py-1.5 rounded-lg bg-[#040405] border border-white/[0.1] font-mono-code text-xs text-white">
                {capturing === "screenshot"
                  ? "Pressione a nova tecla (Esc cancela)..."
                  : formatReshadeKey(keyScreenshot)}
              </div>
              <button
                onClick={() => setCapturing(capturing === "screenshot" ? null : "screenshot")}
                disabled={!rs?.installed}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer disabled:opacity-35 ${
                  capturing === "screenshot"
                    ? "bg-white text-black font-semibold"
                    : "btn-mono-secondary"
                }`}
              >
                {capturing === "screenshot" ? "Aguardando..." : "Trocar Tecla"}
              </button>
            </div>
          </div>

          {/* 3. Pasta de Capturas de Tela */}
          <div className="rounded-xl bg-[#070708] border border-white/[0.09] p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10.5px] font-mono-code uppercase tracking-wider text-zinc-400">
                3. Pasta das Capturas de Tela
              </span>
              <span className="text-[10px] font-mono-code text-zinc-600">SavePath</span>
            </div>
            <input
              value={screenshotPath}
              onChange={(e) => setScreenshotPath(e.target.value)}
              disabled={!rs?.installed}
              placeholder="C:\Users\...\Pictures\FiveM RP\"
              className="w-full px-3 py-1.5 rounded-lg bg-[#040405] border border-white/[0.1] font-mono-code text-xs text-zinc-200 focus:border-white/35 focus:outline-none disabled:opacity-40"
            />
            <div className="flex items-center gap-2">
              <button
                onClick={handlePickScreenshotsDir}
                disabled={!rs?.installed}
                className="btn-mono-secondary flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer disabled:opacity-35"
              >
                <FolderSearch className="w-3 h-3 text-zinc-400" />
                Selecionar Pasta
              </button>
              <button
                onClick={() => screenshotPath && openFolder(screenshotPath, true)}
                disabled={!screenshotPath}
                className="btn-mono-secondary flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer disabled:opacity-35"
              >
                <FolderOpen className="w-3 h-3 text-zinc-400" />
                Abrir Fotos
              </button>
            </div>
          </div>

          {/* 4. Pasta Padrão do ReShade + Preset Ativo */}
          <div className="rounded-xl bg-[#070708] border border-white/[0.09] p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10.5px] font-mono-code uppercase tracking-wider text-zinc-400">
                4. Pasta Padrão & Preset Ativo
              </span>
              <span className="text-[10px] font-mono-code text-zinc-600">
                {rs?.availablePresets.length ?? 0} presets .ini
              </span>
            </div>

            <div className="text-[11px] font-mono-code text-zinc-400 truncate px-2.5 py-1 rounded bg-[#040405] border border-white/[0.07]" title={presetsFolder}>
              {presetsFolder || "plugins\\reshades"}
            </div>

            <select
              value={selectedPresetRel}
              onChange={(e) => setSelectedPresetRel(e.target.value)}
              disabled={!rs?.installed || (rs?.availablePresets.length ?? 0) === 0}
              className="w-full px-3 py-1.5 rounded-lg bg-[#040405] border border-white/[0.12] font-mono-code text-xs text-white focus:border-white/40 focus:outline-none disabled:opacity-40"
            >
              {(rs?.availablePresets.length ?? 0) === 0 ? (
                <option value="">Instale o ReShade ou selecione a pasta com .ini</option>
              ) : (
                rs?.availablePresets.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))
              )}
            </select>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                onClick={handleUseDefaultPresetsDir}
                disabled={!rs?.installed}
                className="btn-mono-secondary px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer disabled:opacity-35"
              >
                Padrão (plugins\reshades)
              </button>
              <button
                onClick={handlePickPresetsDir}
                disabled={!rs?.installed}
                className="btn-mono-secondary flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer disabled:opacity-35"
              >
                <FolderSearch className="w-3 h-3 text-zinc-400" />
                Outra Pasta
              </button>
              <button
                onClick={() => presetsFolder && openFolder(presetsFolder, true)}
                disabled={!presetsFolder}
                className="btn-mono-secondary flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer disabled:opacity-35"
              >
                <FolderOpen className="w-3 h-3 text-zinc-400" />
                Abrir
              </button>
            </div>
          </div>
        </div>

        {/* Save Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-white/[0.06]">
          <button
            onClick={() => refreshAll()}
            className="btn-mono-secondary flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Recarregar ReShade.ini
          </button>

          <button
            onClick={handleSaveConfig}
            disabled={busyRs !== null || !rs?.installed}
            className="btn-mono-primary flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs cursor-pointer disabled:opacity-40"
          >
            <Save className="w-3.5 h-3.5" />
            {busyRs === "save" ? "Salvando..." : "Salvar Configurações no ReShade.ini"}
          </button>
        </div>
      </SpotlightCard>
    </div>
  );
}
