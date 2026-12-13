import {
  Check,
  Cpu,
  Download,
  ExternalLink,
  FolderOpen,
  Github,
  Globe,
  Package,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { useMemo, useState } from "react";
import { APP_CATEGORIES } from "../data/defaultProfile";
import { openExternalUrl, pickFolder, previewGithubLatest } from "../lib/tauriBridge";
import type { AppItem, HardwareInfo } from "../types";
import { SpotlightCard } from "./SpotlightCard";

interface AppsTabProps {
  apps: AppItem[];
  hardware: HardwareInfo | null;
  customInstallDir: string | null;
  selectedAppIds: Set<string>;
  installedIds: Set<string>;
  checkingInstalled: boolean;
  isBusy: boolean;
  onChangeInstallDir: (dir: string | null) => void;
  onToggleSelect: (id: string) => void;
  onClearSelection: () => void;
  onInstallSingle: (item: AppItem) => void;
  onInstallSelected: () => void;
  onRefreshInstalled: () => void;
  onAddApp: (item: AppItem) => void;
  onDeleteApp: (id: string) => void;
}

export function AppsTab({
  apps,
  hardware,
  customInstallDir,
  selectedAppIds,
  installedIds,
  checkingInstalled,
  isBusy,
  onChangeInstallDir,
  onToggleSelect,
  onClearSelection,
  onInstallSingle,
  onInstallSelected,
  onRefreshInstalled,
  onAddApp,
  onDeleteApp,
}: AppsTabProps) {
  const [category, setCategory] = useState<string>("Todos");
  const [search, setSearch] = useState("");
  const [showAddModal, setShowAddModal] = useState(false);

  const [newName, setNewName] = useState("");
  const [newDesc, setNewDesc] = useState("");
  const [newCat, setNewCat] = useState<string>("Programação");
  const [newSource, setNewSource] = useState<"winget" | "github" | "direct">("winget");
  const [newWingetId, setNewWingetId] = useState("");
  const [newGithubRepo, setNewGithubRepo] = useState("");
  const [newPattern, setNewPattern] = useState(".zip");
  const [newUrl, setNewUrl] = useState("");
  const [newTargetDir, setNewTargetDir] = useState("");
  const [ghPreview, setGhPreview] = useState<string | null>(null);
  const [testingGh, setTestingGh] = useState(false);

  const hardwareTokens = useMemo(() => {
    const tokens = new Set<string>();
    if (!hardware) return tokens;
    hardware.gpus.forEach((g) => tokens.add(g.vendor.toUpperCase()));
    tokens.add(`${hardware.cpuVendor.toUpperCase()}_CPU`);
    hardware.peripherals.forEach((p) => tokens.add(p.brand.toUpperCase()));
    return tokens;
  }, [hardware]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return apps.filter((app) => {
      if (category !== "Todos" && app.category !== category) return false;
      if (!q) return true;
      return (
        app.name.toLowerCase().includes(q) ||
        app.description.toLowerCase().includes(q) ||
        app.tags.some((t) => t.toLowerCase().includes(q)) ||
        (app.wingetId ?? "").toLowerCase().includes(q)
      );
    });
  }, [apps, category, search]);

  const handleTestGithub = async () => {
    if (!newGithubRepo.trim()) return;
    setTestingGh(true);
    setGhPreview(null);
    try {
      const [, filename, tag] = await previewGithubLatest(newGithubRepo.trim(), newPattern.trim());
      setGhPreview(`OK · ${tag} → ${filename}`);
    } catch (e) {
      setGhPreview(`ERRO · ${String(e)}`);
    } finally {
      setTestingGh(false);
    }
  };

  const handleCreateApp = () => {
    if (!newName.trim()) return;
    const item: AppItem = {
      id: `custom-${Date.now()}`,
      name: newName.trim(),
      description: newDesc.trim() || "Aplicativo personalizado salvo no seu perfil.",
      category: newCat,
      sourceType: newSource,
      wingetId: newSource === "winget" ? newWingetId.trim() : null,
      githubRepo: newSource === "github" ? newGithubRepo.trim() : null,
      assetPattern: newSource === "github" ? newPattern.trim() : null,
      directUrl: newSource === "direct" ? newUrl.trim() : null,
      targetDir: newTargetDir.trim() || null,
      tags: ["custom"],
    };
    onAddApp(item);
    setNewName("");
    setNewDesc("");
    setNewWingetId("");
    setNewGithubRepo("");
    setNewUrl("");
    setNewTargetDir("");
    setGhPreview(null);
    setShowAddModal(false);
  };

  return (
    <div className="space-y-6 pb-20 animate-view-enter">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-white/[0.07] pb-5">
        <div className="space-y-1">
          <div className="text-[10px] font-mono-code uppercase tracking-[0.18em] text-zinc-500">
            02 // Software Catalog
          </div>
          <h1 className="text-2xl font-semibold tracking-[-0.03em] text-white">
            Aplicativos Sempre Atualizados
          </h1>
          <p className="text-[13px] text-zinc-400">
            Baixa sempre a release oficial mais recente via winget, GitHub Releases ou link direto.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={onRefreshInstalled}
            disabled={checkingInstalled}
            className="btn-mono-secondary flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium cursor-pointer disabled:opacity-40"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${checkingInstalled ? "animate-spin" : ""}`} />
            Checar instalados
          </button>
        </div>
      </div>

      {/* Search + Category Filters */}
      <div className="space-y-3">
        <div className="relative">
          <Search className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filtrar por nome, categoria ou package ID..."
            className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-[#0B0B0D] border border-white/[0.09] focus:border-white/35 focus:outline-none text-xs text-white placeholder:text-zinc-600 transition-colors"
          />
        </div>

        <div className="flex flex-wrap gap-1.5">
          {APP_CATEGORIES.map((cat) => {
            const active = category === cat;
            return (
              <button
                key={cat}
                onClick={() => setCategory(cat)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all cursor-pointer ${
                  active
                    ? "bg-white text-black font-semibold"
                    : "bg-white/[0.03] text-zinc-400 border border-white/[0.07] hover:text-white hover:border-white/[0.16]"
                }`}
              >
                {cat}
              </button>
            );
          })}
        </div>

        {/* Optional Custom Install Location Bar */}
        <div className="rounded-xl bg-[#0B0B0D] border border-white/[0.08] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 flex-1 space-y-0.5">
            <div className="flex items-center gap-2 text-xs">
              <FolderOpen className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
              <span className="text-zinc-400 shrink-0">Pasta de instalação:</span>
              <span className="font-mono-code text-white truncate">
                {customInstallDir
                  ? `${customInstallDir}\\<NomeDoApp>`
                  : "Padrão do Windows (C:\\Program Files / AppData)"}
              </span>
            </div>
            <p className="text-[11px] text-zinc-500">
              Apps compatíveis usam a pasta escolhida; instaladores fixos (Discord, FiveM, Vencord) usam o padrão do Windows automaticamente.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={async () => {
                const picked = await pickFolder(customInstallDir ?? undefined);
                if (picked) onChangeInstallDir(picked);
              }}
              disabled={isBusy}
              className="btn-mono-secondary px-2.5 py-1.5 rounded-lg text-[11px] font-medium cursor-pointer disabled:opacity-40 flex items-center gap-1.5"
            >
              <FolderOpen className="w-3 h-3" />
              Escolher Pasta
            </button>
            {customInstallDir && (
              <button
                onClick={() => onChangeInstallDir(null)}
                disabled={isBusy}
                className="btn-mono-secondary px-2.5 py-1.5 rounded-lg text-[11px] font-medium cursor-pointer disabled:opacity-40 flex items-center gap-1.5 text-zinc-300"
              >
                <RotateCcw className="w-3 h-3" />
                Usar Padrão
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
        {filtered.map((app) => {
          const selected = selectedAppIds.has(app.id);
          const installed =
            installedIds.has(app.id.toLowerCase()) ||
            (app.wingetId ? installedIds.has(app.wingetId.toLowerCase()) : false);
          const matchesHw = app.hardwareMatch
            ? hardwareTokens.has(app.hardwareMatch.toUpperCase())
            : false;

          return (
            <SpotlightCard
              key={app.id}
              active={selected}
              onClick={() => onToggleSelect(app.id)}
              className="rounded-xl p-4 cursor-pointer flex flex-col justify-between gap-3.5"
            >
              <div className="space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div
                      className={`w-4 h-4 rounded flex items-center justify-center shrink-0 border transition-colors ${
                        selected
                          ? "bg-white border-white text-black"
                          : "border-white/25 bg-transparent"
                      }`}
                    >
                      {selected && <Check className="w-3 h-3 stroke-[3]" />}
                    </div>
                    <h3 className="text-[13.5px] font-semibold tracking-[-0.01em] text-white truncate">
                      {app.name}
                    </h3>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    {installed && (
                      <span className="px-1.5 py-0.5 rounded bg-white/[0.08] border border-white/[0.14] text-[10px] font-mono-code text-zinc-200">
                        OK
                      </span>
                    )}
                    {app.id.startsWith("custom-") && (
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteApp(app.id);
                        }}
                        title="Remover"
                        className="p-1 rounded text-zinc-600 hover:text-white hover:bg-white/10 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                <p className="text-xs text-zinc-400 leading-relaxed line-clamp-2">
                  {app.description}
                </p>

                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[10px] font-mono-code px-1.5 py-0.5 rounded bg-white/[0.05] text-zinc-300 border border-white/[0.07] inline-flex items-center gap-1">
                    {app.sourceType === "winget" && <Package className="w-2.5 h-2.5 text-zinc-400" />}
                    {app.sourceType === "github" && <Github className="w-2.5 h-2.5 text-zinc-400" />}
                    {(app.sourceType === "direct" || app.sourceType === "url_page") && (
                      <Globe className="w-2.5 h-2.5 text-zinc-400" />
                    )}
                    {app.sourceType === "winget"
                      ? "winget"
                      : app.sourceType === "github"
                        ? "github/latest"
                        : app.sourceType === "url_page"
                          ? "site oficial"
                          : "url"}
                  </span>
                  <span className="text-[10px] text-zinc-500 px-1.5 py-0.5 rounded bg-white/[0.025]">
                    {app.category}
                  </span>
                  {matchesHw && (
                    <span className="text-[10px] font-mono-code px-1.5 py-0.5 rounded bg-white text-black font-semibold inline-flex items-center gap-1">
                      <Cpu className="w-2.5 h-2.5" />
                      SEU PC
                    </span>
                  )}
                </div>
              </div>

              <div className="flex items-center justify-between pt-2.5 border-t border-white/[0.06]">
                <span className="text-[10.5px] font-mono-code text-zinc-600 truncate max-w-[165px]">
                  {app.wingetId || app.githubRepo || "download oficial"}
                </span>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    if (app.sourceType === "url_page" && app.directUrl) {
                      openExternalUrl(app.directUrl);
                    } else {
                      onInstallSingle(app);
                    }
                  }}
                  disabled={isBusy && app.sourceType !== "url_page"}
                  className="btn-mono-secondary px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer disabled:opacity-40 flex items-center gap-1"
                >
                  {app.sourceType === "url_page" ? (
                    <>
                      <ExternalLink className="w-3 h-3" />
                      Abrir site
                    </>
                  ) : (
                    <>
                      <Download className="w-3 h-3" />
                      Instalar
                    </>
                  )}
                </button>
              </div>
            </SpotlightCard>
          );
        })}
      </div>

      {/* Floating Frosted Selection Dock */}
      {selectedAppIds.size > 0 && (
        <div className="fixed bottom-14 left-1/2 -translate-x-1/2 z-30 px-4 py-2.5 rounded-2xl bg-[#0D0D0F]/92 backdrop-blur-xl border border-white/20 shadow-[0_16px_48px_rgba(0,0,0,0.85)] flex items-center gap-4">
          <div className="text-xs text-zinc-300 font-mono-code tabular-nums">
            <span className="text-white font-bold">{selectedAppIds.size}</span> selecionado(s)
          </div>
          <button
            onClick={onClearSelection}
            className="text-xs text-zinc-500 hover:text-white transition-colors cursor-pointer"
          >
            Limpar
          </button>
          <button
            onClick={onInstallSelected}
            disabled={isBusy}
            className="btn-mono-primary flex items-center gap-1.5 px-4 py-1.5 rounded-xl text-xs cursor-pointer disabled:opacity-40"
          >
            <Download className="w-3.5 h-3.5" />
            Instalar fila
          </button>
        </div>
      )}

      {/* Add App Modal */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4">
          <div className="w-full max-w-lg rounded-2xl bg-[#0C0C0E] border border-white/[0.14] p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-white/[0.07] pb-3">
              <h2 className="text-sm font-semibold text-white">Novo Aplicativo</h2>
              <button
                onClick={() => setShowAddModal(false)}
                className="p-1 rounded-md text-zinc-500 hover:text-white hover:bg-white/10 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-zinc-400 mb-1">Nome *</label>
                  <input
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    placeholder="Ex: Notion, CurseForge..."
                    className="w-full px-3 py-2 rounded-lg bg-[#050505] border border-white/[0.12] text-white focus:border-white/40 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-zinc-400 mb-1">Categoria</label>
                  <select
                    value={newCat}
                    onChange={(e) => setNewCat(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-[#050505] border border-white/[0.12] text-white focus:border-white/40 focus:outline-none"
                  >
                    {APP_CATEGORIES.filter((c) => c !== "Todos").map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-zinc-400 mb-1">Descrição</label>
                <input
                  value={newDesc}
                  onChange={(e) => setNewDesc(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#050505] border border-white/[0.12] text-white focus:border-white/40 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-zinc-400 mb-1">Fonte</label>
                <div className="grid grid-cols-3 gap-2">
                  {(["winget", "github", "direct"] as const).map((src) => (
                    <button
                      key={src}
                      onClick={() => setNewSource(src)}
                      className={`py-2 rounded-lg border font-medium cursor-pointer transition-colors ${
                        newSource === src
                          ? "bg-white text-black border-white font-semibold"
                          : "bg-white/[0.03] border-white/[0.1] text-zinc-400 hover:text-white"
                      }`}
                    >
                      {src === "winget" ? "Winget ID" : src === "github" ? "GitHub Latest" : "URL Direta"}
                    </button>
                  ))}
                </div>
              </div>

              {newSource === "winget" && (
                <div>
                  <label className="block text-zinc-400 mb-1">Winget Package ID *</label>
                  <input
                    value={newWingetId}
                    onChange={(e) => setNewWingetId(e.target.value)}
                    placeholder="Ex: Notion.Notion"
                    className="w-full px-3 py-2 rounded-lg bg-[#050505] border border-white/[0.12] font-mono-code text-white focus:border-white/40 focus:outline-none"
                  />
                </div>
              )}

              {newSource === "github" && (
                <div className="space-y-2.5">
                  <div className="grid grid-cols-3 gap-2">
                    <div className="col-span-2">
                      <label className="block text-zinc-400 mb-1">Repositório (dono/repo) *</label>
                      <input
                        value={newGithubRepo}
                        onChange={(e) => setNewGithubRepo(e.target.value)}
                        placeholder="dono/repositorio"
                        className="w-full px-3 py-2 rounded-lg bg-[#050505] border border-white/[0.12] font-mono-code text-white focus:border-white/40 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-zinc-400 mb-1">Filtro asset</label>
                      <input
                        value={newPattern}
                        onChange={(e) => setNewPattern(e.target.value)}
                        placeholder="x64.zip"
                        className="w-full px-3 py-2 rounded-lg bg-[#050505] border border-white/[0.12] font-mono-code text-white focus:border-white/40 focus:outline-none"
                      />
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <button
                      onClick={handleTestGithub}
                      disabled={testingGh}
                      className="btn-mono-secondary px-3 py-1.5 rounded-lg font-medium cursor-pointer"
                    >
                      {testingGh ? "Consultando..." : "Testar última release"}
                    </button>
                    {ghPreview && (
                      <span className="text-[11px] font-mono-code text-zinc-300 truncate">
                        {ghPreview}
                      </span>
                    )}
                  </div>
                  <div>
                    <label className="block text-zinc-400 mb-1">Pasta destino (.zip, opcional)</label>
                    <input
                      value={newTargetDir}
                      onChange={(e) => setNewTargetDir(e.target.value)}
                      placeholder="%USERPROFILE%\Tools\MeuApp"
                      className="w-full px-3 py-2 rounded-lg bg-[#050505] border border-white/[0.12] font-mono-code text-white"
                    />
                  </div>
                </div>
              )}

              {newSource === "direct" && (
                <div className="space-y-2.5">
                  <div>
                    <label className="block text-zinc-400 mb-1">URL Direta *</label>
                    <input
                      value={newUrl}
                      onChange={(e) => setNewUrl(e.target.value)}
                      placeholder="https://..."
                      className="w-full px-3 py-2 rounded-lg bg-[#050505] border border-white/[0.12] font-mono-code text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-zinc-400 mb-1">Pasta destino (.zip, opcional)</label>
                    <input
                      value={newTargetDir}
                      onChange={(e) => setNewTargetDir(e.target.value)}
                      placeholder="%USERPROFILE%\Tools\MeuApp"
                      className="w-full px-3 py-2 rounded-lg bg-[#050505] border border-white/[0.12] font-mono-code text-white"
                    />
                  </div>
                </div>
              )}
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-white/[0.07]">
              <button
                onClick={() => setShowAddModal(false)}
                className="px-3.5 py-2 rounded-lg text-xs text-zinc-400 hover:text-white cursor-pointer"
              >
                Cancelar
              </button>
              <button
                onClick={handleCreateApp}
                className="btn-mono-primary px-4 py-2 rounded-lg text-xs cursor-pointer"
              >
                Salvar no perfil
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
