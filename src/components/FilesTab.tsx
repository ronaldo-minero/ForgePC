import {
  FileCode2,
  FolderOpen,
  FolderSearch,
  Github,
  Globe,
  Play,
  Plus,
  RefreshCw,
  Trash2,
  X,
} from "lucide-react";
import { useState } from "react";
import { openFolder, pickFolder, readLocalFileExpanded } from "../lib/tauriBridge";
import type { CustomFileTask } from "../types";
import { SpotlightCard } from "./SpotlightCard";
import { TabEyebrow } from "./TabEyebrow";

interface FilesTabProps {
  files: CustomFileTask[];
  isBusy: boolean;
  onRunFileTask: (task: CustomFileTask) => void;
  onUpdateFiles: (next: CustomFileTask[]) => void;
  onNotify?: (kind: "success" | "error" | "info", text: string) => void;
}

export function FilesTab({
  files,
  isBusy,
  onRunFileTask,
  onUpdateFiles,
  onNotify,
}: FilesTabProps) {
  const [showAdd, setShowAdd] = useState(false);
  const [name, setName] = useState("");
  const [category, setCategory] = useState<CustomFileTask["category"]>("Addons de Apps");
  const [description, setDescription] = useState("");
  const [actionType, setActionType] = useState<CustomFileTask["actionType"]>("write_file");
  const [githubRepo, setGithubRepo] = useState("");
  const [assetPattern, setAssetPattern] = useState(".zip");
  const [url, setUrl] = useState("");
  const [targetDir, setTargetDir] = useState("%USERPROFILE%\\Tools");
  const [fileName, setFileName] = useState("config.json");
  const [fileContent, setFileContent] = useState("");

  const handleAdd = () => {
    if (!name.trim()) return;
    const item: CustomFileTask = {
      id: `file-${Date.now()}`,
      name: name.trim(),
      category,
      description: description.trim() || "Arquivo ou configuração personalizado.",
      actionType,
      githubRepo: actionType === "github_zip" ? githubRepo.trim() : null,
      assetPattern: actionType === "github_zip" ? assetPattern.trim() : null,
      url: actionType.startsWith("direct") ? url.trim() : null,
      targetDir: targetDir.trim() || "%USERPROFILE%",
      fileName: actionType === "write_file" || actionType === "direct_file" ? fileName.trim() : null,
      fileContent: actionType === "write_file" ? fileContent : null,
    };
    onUpdateFiles([...files, item]);
    setName("");
    setDescription("");
    setGithubRepo("");
    setUrl("");
    setFileContent("");
    setShowAdd(false);
  };

  const handlePickTargetDir = async (task: CustomFileTask) => {
    const picked = await pickFolder();
    if (picked) {
      onUpdateFiles(
        files.map((f) => (f.id === task.id ? { ...f, targetDir: picked } : f))
      );
      onNotify?.("info", `Pasta de '${task.name}' atualizada para ${picked}`);
    }
  };

  const handleCaptureFromPc = async (task: CustomFileTask) => {
    if (!task.fileName) return;
    const sep = task.targetDir.endsWith("\\") ? "" : "\\";
    const fullPath = `${task.targetDir}${sep}${task.fileName}`;
    try {
      const content = await readLocalFileExpanded(fullPath);
      onUpdateFiles(
        files.map((f) => (f.id === task.id ? { ...f, fileContent: content } : f))
      );
      onNotify?.("success", `Config atual capturada de ${fullPath} e salva no seu perfil!`);
    } catch {
      onNotify?.(
        "info",
        `Arquivo '${task.fileName}' não encontrado em ${task.targetDir}. Selecione a pasta onde ele está!`
      );
      const picked = await pickFolder();
      if (!picked) return;
      const pSep = picked.endsWith("\\") ? "" : "\\";
      const altPath = `${picked}${pSep}${task.fileName}`;
      try {
        const content = await readLocalFileExpanded(altPath);
        onUpdateFiles(
          files.map((f) =>
            f.id === task.id ? { ...f, targetDir: picked, fileContent: content } : f
          )
        );
        onNotify?.("success", `Capturado com sucesso de ${altPath}!`);
      } catch (err) {
        onNotify?.("error", `Não encontrado em ${altPath}: ${String(err)}`);
      }
    }
  };

  return (
    <div className="space-y-6 pb-10 animate-view-enter">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-white/[0.07] pb-5">
        <div className="space-y-1">
          <TabEyebrow tab="files" />
          <h1 className="text-2xl font-semibold tracking-[-0.03em] text-white">
            Addons de Apps, Arquivos & Dotfiles
          </h1>
          <p className="text-[13px] text-zinc-400">
            Aplique suas configurações salvas (como o addon do Vencord, VS Code e Git) ou capture a versão atual do PC antes de formatar.
          </p>
        </div>

        <button
          onClick={() => setShowAdd(true)}
          className="btn-mono-primary flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
          Novo Arquivo
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
        {files.map((item) => (
          <SpotlightCard
            key={item.id}
            className="rounded-xl p-4 flex flex-col justify-between gap-4"
          >
            <div className="space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  {(item.actionType === "write_file" || item.actionType === "merge_ini") && (
                    <FileCode2 className="w-4 h-4 text-zinc-400 shrink-0" />
                  )}
                  {item.actionType === "github_zip" && (
                    <Github className="w-4 h-4 text-zinc-400 shrink-0" />
                  )}
                  {item.actionType.startsWith("direct") && (
                    <Globe className="w-4 h-4 text-zinc-400 shrink-0" />
                  )}
                  <h3 className="text-[14px] font-semibold tracking-[-0.015em] text-white truncate">
                    {item.name}
                  </h3>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <span className="px-2 py-0.5 rounded text-[10px] font-mono-code uppercase bg-white/[0.05] text-zinc-400 border border-white/[0.08]">
                    {item.category}
                  </span>
                  <button
                    onClick={() => onUpdateFiles(files.filter((f) => f.id !== item.id))}
                    className="p-1 text-zinc-600 hover:text-white cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <p className="text-xs text-zinc-400 leading-relaxed">{item.description}</p>

              <div className="px-2.5 py-1.5 rounded-lg bg-[#050505] border border-white/[0.07] text-[11px] font-mono-code text-zinc-500 truncate">
                {item.targetDir}
                {item.fileName ? `\\${item.fileName}` : ""}
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 pt-3 border-t border-white/[0.06]">
              <div className="flex items-center gap-3">
                <button
                  onClick={() => openFolder(item.targetDir, true)}
                  className="flex items-center gap-1.5 text-xs text-zinc-400 hover:text-white transition-colors cursor-pointer"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  Abrir pasta
                </button>
                <button
                  onClick={() => handlePickTargetDir(item)}
                  title="Selecionar outra pasta caso o app esteja em outro local"
                  className="flex items-center gap-1.5 text-xs text-zinc-400 hover:text-white transition-colors cursor-pointer"
                >
                  <FolderSearch className="w-3.5 h-3.5" />
                  Pasta
                </button>
                {(item.actionType === "write_file" || item.actionType === "merge_ini") && item.fileName && (
                  <button
                    onClick={() => handleCaptureFromPc(item)}
                    title="Lê o arquivo atual do seu PC e atualiza o backup salvo no ForgePC"
                    className="flex items-center gap-1.5 text-xs text-zinc-400 hover:text-white transition-colors cursor-pointer"
                  >
                    <RefreshCw className="w-3 h-3" />
                    Capturar do PC
                  </button>
                )}
              </div>
              <button
                onClick={() => onRunFileTask(item)}
                disabled={isBusy}
                className="btn-mono-primary flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs cursor-pointer disabled:opacity-40"
              >
                <Play className="w-3 h-3 fill-current" />
                {item.actionType === "write_file" || item.actionType === "merge_ini" ? "Aplicar" : "Baixar & Extrair"}
              </button>
            </div>
          </SpotlightCard>
        ))}
      </div>

      {showAdd && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4">
          <div className="w-full max-w-lg rounded-2xl bg-[#0C0C0E] border border-white/[0.14] p-5 space-y-3.5 shadow-2xl text-xs">
            <div className="flex items-center justify-between border-b border-white/[0.07] pb-3">
              <h2 className="text-sm font-semibold text-white">Novo Arquivo / Dotfile</h2>
              <button onClick={() => setShowAdd(false)} className="text-zinc-500 hover:text-white cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-zinc-400 mb-1">Nome *</label>
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#050505] border border-white/[0.12] text-white"
                />
              </div>
              <div>
                <label className="block text-zinc-400 mb-1">Categoria</label>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value as CustomFileTask["category"])}
                  className="w-full px-3 py-2 rounded-lg bg-[#050505] border border-white/[0.12] text-white"
                >
                  <option value="Addons de Apps">Addons de Apps</option>
                  <option value="Dotfiles">Dotfiles</option>
                  <option value="Ferramentas Portáteis">Ferramentas Portáteis</option>
                  <option value="Fontes & Visual">Fontes & Visual</option>
                  <option value="Scripts">Scripts</option>
                </select>
              </div>
            </div>
            <div>
              <label className="block text-zinc-400 mb-1">Descrição</label>
              <input
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#050505] border border-white/[0.12] text-white"
              />
            </div>
            <div>
              <label className="block text-zinc-400 mb-1">Modo</label>
              <select
                value={actionType}
                onChange={(e) => setActionType(e.target.value as CustomFileTask["actionType"])}
                className="w-full px-3 py-2 rounded-lg bg-[#050505] border border-white/[0.12] text-white"
              >
                <option value="write_file">Gravar arquivo de config embutido</option>
                <option value="github_zip">GitHub Latest (.zip → extrair)</option>
                <option value="direct_zip">URL Direta (.zip → extrair)</option>
                <option value="direct_file">URL Direta (arquivo único)</option>
              </select>
            </div>
            {actionType === "github_zip" && (
              <div className="grid grid-cols-3 gap-2">
                <div className="col-span-2">
                  <label className="block text-zinc-400 mb-1">GitHub Repo</label>
                  <input
                    value={githubRepo}
                    onChange={(e) => setGithubRepo(e.target.value)}
                    placeholder="dono/repo"
                    className="w-full px-3 py-2 rounded-lg bg-[#050505] border border-white/[0.12] font-mono-code text-white"
                  />
                </div>
                <div>
                  <label className="block text-zinc-400 mb-1">Filtro</label>
                  <input
                    value={assetPattern}
                    onChange={(e) => setAssetPattern(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-[#050505] border border-white/[0.12] font-mono-code text-white"
                  />
                </div>
              </div>
            )}
            {actionType.startsWith("direct") && (
              <div>
                <label className="block text-zinc-400 mb-1">URL</label>
                <input
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  placeholder="https://..."
                  className="w-full px-3 py-2 rounded-lg bg-[#050505] border border-white/[0.12] font-mono-code text-white"
                />
              </div>
            )}
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-zinc-400 mb-1">Pasta destino</label>
                <input
                  value={targetDir}
                  onChange={(e) => setTargetDir(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#050505] border border-white/[0.12] font-mono-code text-white"
                />
              </div>
              {(actionType === "write_file" || actionType === "direct_file") && (
                <div>
                  <label className="block text-zinc-400 mb-1">Nome do arquivo</label>
                  <input
                    value={fileName}
                    onChange={(e) => setFileName(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-[#050505] border border-white/[0.12] font-mono-code text-white"
                  />
                </div>
              )}
            </div>
            {actionType === "write_file" && (
              <div>
                <label className="block text-zinc-400 mb-1">Conteúdo</label>
                <textarea
                  rows={5}
                  value={fileContent}
                  onChange={(e) => setFileContent(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#050505] border border-white/[0.12] font-mono-code text-white"
                />
              </div>
            )}
            <div className="flex justify-end gap-2 pt-3 border-t border-white/[0.07]">
              <button onClick={() => setShowAdd(false)} className="px-3 py-2 text-zinc-400 hover:text-white cursor-pointer">
                Cancelar
              </button>
              <button onClick={handleAdd} className="btn-mono-primary px-4 py-2 rounded-lg cursor-pointer">
                Salvar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
