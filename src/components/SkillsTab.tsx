import {
  Check,
  ClipboardCopy,
  Download,
  ExternalLink,
  FolderOpen,
  RefreshCw,
  Sparkles,
  Terminal,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import {
  AI_AGENT_TARGETS,
  AI_SKILLS_CATALOG,
  buildInstallAllPrompt,
  buildInstallPromptForAgent,
  type AiAgentTarget,
  type AiSkillDef,
} from "../data/aiSkills";
import {
  installAiSkill,
  listInstalledAiSkills,
  openExternalUrl,
  openFolder,
} from "../lib/tauriBridge";
import { SpotlightCard } from "./SpotlightCard";

interface SkillsTabProps {
  isBusy: boolean;
  onNotify?: (kind: "success" | "error" | "info", text: string) => void;
}

export function SkillsTab({ isBusy, onNotify }: SkillsTabProps) {
  const [target, setTarget] = useState<AiAgentTarget>("all");
  const [installedFolders, setInstalledFolders] = useState<string[]>([]);
  const [checking, setChecking] = useState(false);
  const [installingId, setInstallingId] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const refreshInstalled = useCallback(async () => {
    setChecking(true);
    try {
      const list = await listInstalledAiSkills();
      setInstalledFolders(list);
    } catch {
      setInstalledFolders([]);
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    refreshInstalled();
  }, [refreshInstalled]);

  const copyText = async (key: string, text: string, feedback: string) => {
    await navigator.clipboard.writeText(text);
    setCopiedKey(key);
    onNotify?.("success", feedback);
    window.setTimeout(() => {
      setCopiedKey((cur) => (cur === key ? null : cur));
    }, 1800);
  };

  const handleInstallSkill = async (skill: AiSkillDef) => {
    setInstallingId(skill.id);
    try {
      const res = await installAiSkill(skill.name, skill.repo);
      onNotify?.(res.ok ? "success" : "error", res.message);
      await refreshInstalled();
    } finally {
      setInstallingId(null);
    }
  };

  const isSkillInstalled = (skill: AiSkillDef) =>
    skill.folderHints.some((hint) =>
      installedFolders.some((f) => f === hint.toLowerCase() || f.includes(hint.toLowerCase()))
    );

  const activeAgentMeta = AI_AGENT_TARGETS.find((a) => a.id === target);

  return (
    <div className="space-y-6 pb-10 animate-view-enter">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-white/[0.07] pb-5">
        <div className="space-y-1">
          <div className="text-[10px] font-mono-code uppercase tracking-[0.18em] text-zinc-500">
            05 // AI Skills Hub
          </div>
          <h1 className="text-2xl font-semibold tracking-[-0.03em] text-white">
            Skills para IA
          </h1>
          <p className="text-[13px] text-zinc-400">
            Copie o prompt pronto para instalar no Antigravity, Claude Code, Gemini, ChatGPT/Codex ou Cursor, ou instale direto em 1 clique.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => openFolder("%USERPROFILE%\\.agents\\skills", true)}
            className="btn-mono-secondary flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium cursor-pointer"
          >
            <FolderOpen className="w-3.5 h-3.5 text-zinc-400" />
            Pasta Skills
          </button>
          <button
            onClick={refreshInstalled}
            disabled={checking}
            className="btn-mono-secondary flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium cursor-pointer disabled:opacity-40"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${checking ? "animate-spin" : ""}`} />
            Checar
          </button>
          <button
            onClick={() =>
              copyText(
                "all-bundle",
                buildInstallAllPrompt(target),
                `Prompt completo (${activeAgentMeta?.label}) copiado!`
              )
            }
            className="btn-mono-primary flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs cursor-pointer"
          >
            {copiedKey === "all-bundle" ? (
              <>
                <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                Pacote Copiado!
              </>
            ) : (
              <>
                <ClipboardCopy className="w-3.5 h-3.5" />
                Copiar Prompt (Todas)
              </>
            )}
          </button>
        </div>
      </div>

      {/* Target AI Selector Bar */}
      <div className="rounded-xl bg-[#0B0B0D] border border-white/[0.08] p-3.5 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs">
            <Sparkles className="w-3.5 h-3.5 text-white" />
            <span className="font-medium text-white">Escolha a IA para gerar o prompt:</span>
          </div>
          {activeAgentMeta && (
            <span className="text-[11px] font-mono-code text-zinc-500">
              {activeAgentMeta.shortHint}
            </span>
          )}
        </div>

        <div className="flex flex-wrap gap-1.5">
          {AI_AGENT_TARGETS.map((a) => {
            const active = target === a.id;
            return (
              <button
                key={a.id}
                onClick={() => setTarget(a.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all cursor-pointer ${
                  active
                    ? "bg-white text-black font-semibold"
                    : "bg-white/[0.03] text-zinc-400 border border-white/[0.07] hover:text-white hover:border-white/[0.16]"
                }`}
              >
                {a.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Skills Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
        {AI_SKILLS_CATALOG.map((skill) => {
          const installed = isSkillInstalled(skill);
          const promptText = buildInstallPromptForAgent(skill, target);
          const isInstallingThis = installingId === skill.id;
          const isPrincipal = skill.badge === "PRINCIPAL";

          return (
            <SpotlightCard
              key={skill.id}
              active={isPrincipal}
              className="rounded-xl p-4 flex flex-col justify-between gap-4"
            >
              <div className="space-y-3">
                {/* Title & Badges */}
                <div className="flex items-start justify-between gap-2">
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="text-[14.5px] font-semibold tracking-[-0.015em] text-white">
                        {skill.name}
                      </h3>
                      {skill.badge && (
                        <span
                          className={`px-1.5 py-0.5 rounded text-[9.5px] font-mono-code uppercase tracking-wider ${
                            isPrincipal
                              ? "bg-white text-black font-bold"
                              : "bg-white/[0.07] text-zinc-300 border border-white/[0.1]"
                          }`}
                        >
                          {skill.badge}
                        </span>
                      )}
                      {installed && (
                        <span className="px-1.5 py-0.5 rounded bg-white/[0.1] border border-white/20 text-[9.5px] font-mono-code text-white inline-flex items-center gap-1">
                          <Check className="w-2.5 h-2.5 stroke-[3]" />
                          INSTALADA
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] font-mono-code text-zinc-500">
                      {skill.category} · {skill.repo}
                    </div>
                  </div>

                  <button
                    onClick={() => openExternalUrl(skill.githubUrl)}
                    title="Abrir repositório oficial no GitHub"
                    className="p-1.5 rounded-lg text-zinc-500 hover:text-white hover:bg-white/[0.08] transition-colors cursor-pointer shrink-0"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                  </button>
                </div>

                {/* Summary */}
                <p className="text-xs text-zinc-400 leading-relaxed">{skill.summary}</p>

                {/* Highlights */}
                <div className="flex flex-wrap gap-1.5">
                  {skill.highlights.map((h) => (
                    <span
                      key={h}
                      className="text-[10.5px] font-mono-code px-2 py-0.5 rounded bg-white/[0.035] border border-white/[0.07] text-zinc-300"
                    >
                      {h}
                    </span>
                  ))}
                </div>

                {/* Ready-to-copy Prompt Box */}
                <div className="rounded-lg bg-[#050505] border border-white/[0.08] p-3 space-y-1.5">
                  <div className="flex items-center justify-between text-[10px] font-mono-code uppercase tracking-wider text-zinc-500">
                    <span>Prompt para {activeAgentMeta?.label}</span>
                    <span className="text-zinc-600">npx skills</span>
                  </div>
                  <pre className="text-[11px] font-mono-code text-zinc-300 whitespace-pre-wrap break-words leading-relaxed max-h-28 overflow-y-auto">
                    {promptText}
                  </pre>
                </div>
              </div>

              {/* Actions */}
              <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-white/[0.06]">
                <button
                  onClick={() =>
                    copyText(
                      `prompt-${skill.id}`,
                      promptText,
                      `Prompt de "${skill.name}" copiado! Cole no ${activeAgentMeta?.label}.`
                    )
                  }
                  className="btn-mono-primary flex-1 py-2 px-3 rounded-lg text-xs cursor-pointer flex items-center justify-center gap-1.5"
                >
                  {copiedKey === `prompt-${skill.id}` ? (
                    <>
                      <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                      Prompt Copiado!
                    </>
                  ) : (
                    <>
                      <ClipboardCopy className="w-3.5 h-3.5" />
                      Copiar Prompt
                    </>
                  )}
                </button>

                <button
                  onClick={() =>
                    copyText(
                      `cmd-${skill.id}`,
                      skill.npxCommand,
                      `Comando CLI de "${skill.name}" copiado!`
                    )
                  }
                  title="Copiar comando npx para terminal"
                  className="btn-mono-secondary px-3 py-2 rounded-lg text-xs font-medium cursor-pointer flex items-center gap-1.5"
                >
                  {copiedKey === `cmd-${skill.id}` ? (
                    <Check className="w-3.5 h-3.5" />
                  ) : (
                    <Terminal className="w-3.5 h-3.5 text-zinc-400" />
                  )}
                  CLI
                </button>

                <button
                  onClick={() => handleInstallSkill(skill)}
                  disabled={isBusy || installingId !== null}
                  title="Instalar diretamente neste PC via npx skills add -g -y (requer Node.js)"
                  className="btn-mono-secondary px-3 py-2 rounded-lg text-xs font-medium cursor-pointer disabled:opacity-40 flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5 text-zinc-400" />
                  {isInstallingThis ? "Instalando..." : "Instalar"}
                </button>
              </div>
            </SpotlightCard>
          );
        })}
      </div>
    </div>
  );
}
