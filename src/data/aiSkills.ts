export type AiAgentTarget =
  | "all"
  | "antigravity"
  | "claude"
  | "gemini"
  | "gpt"
  | "cursor";

export interface AiSkillDef {
  id: string;
  folderHints: string[];
  name: string;
  badge?: "PRINCIPAL" | "ESSENCIAL" | "DEV";
  category: "Design & UI" | "Apresentações" | "Escrita" | "Engenharia & Dev";
  repo: string;
  githubUrl: string;
  npxCommand: string;
  summary: string;
  highlights: string[];
  chatgptQuickPrompt: string;
}

export const AI_AGENT_TARGETS: {
  id: AiAgentTarget;
  label: string;
  shortHint: string;
}[] = [
  { id: "all", label: "Universal (Todas)", shortHint: "Funciona em qualquer agente com terminal" },
  { id: "antigravity", label: "Antigravity", shortHint: "Salva em ~/.agents/skills" },
  { id: "claude", label: "Claude Code", shortHint: "Salva em ~/.claude/skills e ~/.agents/skills" },
  { id: "gemini", label: "Gemini CLI", shortHint: "Salva em ~/.gemini/skills e ~/.agents/skills" },
  { id: "gpt", label: "ChatGPT / Codex", shortHint: "Codex CLI ou prompt direto no ChatGPT" },
  { id: "cursor", label: "Cursor", shortHint: "Salva em ~/.cursor/skills e ~/.agents/skills" },
];

export const AI_SKILLS_CATALOG: AiSkillDef[] = [
  {
    id: "ui-ux-pro-max",
    folderHints: ["ui-ux-pro-max", "ui-ux-pro-max-skill"],
    name: "UI / UX Pro Max",
    badge: "PRINCIPAL",
    category: "Design & UI",
    repo: "nextlevelbuilder/ui-ux-pro-max-skill",
    githubUrl: "https://github.com/nextlevelbuilder/ui-ux-pro-max-skill",
    npxCommand: "npx -y skills add nextlevelbuilder/ui-ux-pro-max-skill -g -y",
    summary:
      "Inteligência de UI/UX profissional com 50+ estilos visuais, 21 paletas, 50 combinações de fontes e 20 gráficos. Elimina visual genérico de IA em sites e apps.",
    highlights: ["50+ estilos & 21 paletas", "Tipografia & contraste", "React, Tailwind, Next, SwiftUI"],
    chatgptQuickPrompt:
      "Atue como um Product Designer sênior (estilo UI/UX Pro Max). Antes de escrever código, defina paleta com hierarquia clara, par tipográfico intencional, espaçamento consistente, estados de hover/focus/disabled e zero estética genérica de IA (sem gradientes roxo/azul clichê nem excesso de cards repetitivos). Aplique isso em tudo que construirmos nesta conversa.",
  },
  {
    id: "frontend-slides",
    folderHints: ["frontend-slides"],
    name: "HTML Slides (Frontend Slides)",
    badge: "PRINCIPAL",
    category: "Apresentações",
    repo: "zarazhangrui/frontend-slides",
    githubUrl: "https://github.com/zarazhangrui/frontend-slides",
    npxCommand: "npx -y skills add zarazhangrui/frontend-slides -g -y",
    summary:
      "Cria apresentações HTML/CSS/JS animadas e com cara de estúdio do zero ou convertendo arquivos PowerPoint (.ppt/.pptx) para slides web fluidos.",
    highlights: ["Slides HTML standalone", "Conversão de PPT/PPTX", "Animações & navegação por teclado"],
    chatgptQuickPrompt:
      "Atue como especialista em apresentações HTML interativas (Frontend Slides). Gere um único arquivo HTML autocontido com slides em 16:9, navegação por setas/teclado, barra de progresso discreta, tipografia forte, animações CSS suaves de entrada por slide e layout editorial limpo (sem poluição visual).",
  },
  {
    id: "humanizer",
    folderHints: ["humanizer"],
    name: "Humanizer (Texto Natural)",
    badge: "ESSENCIAL",
    category: "Escrita",
    repo: "blader/humanizer",
    githubUrl: "https://github.com/blader/humanizer",
    npxCommand: "npx -y skills add blader/humanizer -g -y",
    summary:
      "Reescreve textos, READMEs, e-mails e apresentações removendo vícios clássicos de IA (travessões excessivos, frases clichê e tom robótico) sem mudar o sentido.",
    highlights: ["Remove vícios de IA", "Mantém seu tom natural", "Ideal para docs e textos"],
    chatgptQuickPrompt:
      "Atue como editor humano (Humanizer). Reescreva meus textos removendo sinais típicos de IA: evite estruturas 'não é X, mas Y', evite travessões em excesso, evite adjetivos inflados e encerramentos genéricos. Mantenha o texto direto, natural e fiel à minha ideia original.",
  },
  {
    id: "vercel-agent-skills",
    folderHints: ["web-design-guidelines", "vercel-react-best-practices", "agent-skills"],
    name: "Vercel React & Web Design Skills",
    badge: "DEV",
    category: "Engenharia & Dev",
    repo: "vercel-labs/agent-skills",
    githubUrl: "https://github.com/vercel-labs/agent-skills",
    npxCommand: "npx -y skills add vercel-labs/agent-skills -g -y",
    summary:
      "Skills oficiais da Vercel com boas práticas de performance em React/Next.js, auditoria de interface, acessibilidade e prevenção de waterfalls.",
    highlights: ["Performance React/Next", "Auditoria Web Design", "Oficial Vercel Labs"],
    chatgptQuickPrompt:
      "Siga rigorosamente as boas práticas da Vercel para React e Web Design: elimine waterfalls de requisições usando Promise.all, evite re-renders desnecessários, mantenha acessibilidade (ARIA, foco por teclado, contraste) e código TypeScript estrito e limpo.",
  },
  {
    id: "superpowers",
    folderHints: ["superpowers", "systematic-debugging", "brainstorming"],
    name: "Superpowers (Planejamento & Debug)",
    badge: "DEV",
    category: "Engenharia & Dev",
    repo: "obra/superpowers",
    githubUrl: "https://github.com/obra/superpowers",
    npxCommand: "npx -y skills add obra/superpowers -g -y",
    summary:
      "Adiciona disciplina de engenharia sênior à IA: planejamento antes de codar, debug sistemático por causa raiz e verificação real antes de declarar pronto.",
    highlights: ["Debug por causa raiz", "Plano antes de editar", "Verificação rigorosa"],
    chatgptQuickPrompt:
      "Trabalhe com engenharia sistemática: (1) investigue a causa raiz antes de chutar correções, (2) proponha um plano enxuto antes de mudanças grandes, (3) faça alterações mínimas e limpas e (4) verifique o resultado real antes de afirmar que funcionou.",
  },
  {
    id: "anthropic-skills",
    folderHints: ["frontend-design", "pdf", "docx", "skill-creator"],
    name: "Anthropic Official Skills Pack",
    badge: "ESSENCIAL",
    category: "Design & UI",
    repo: "anthropics/skills",
    githubUrl: "https://github.com/anthropics/skills",
    npxCommand: "npx -y skills add anthropics/skills -g -y",
    summary:
      "Pacote oficial da Anthropic com Frontend Design autoral, geração/manipulação avançada de PDF, DOCX, XLSX e criador de novas skills.",
    highlights: ["Frontend Design autoral", "PDF / DOCX / PPTX", "Criador de Skills"],
    chatgptQuickPrompt:
      "Aplique princípios de Frontend Design autoral (Anthropic Skills): escolha uma direção estética coerente, contraste bem calibrado, hierarquia tipográfica marcante e micro-interações sutis que valorizem o conteúdo sem exageros.",
  },
];

export function buildInstallPromptForAgent(skill: AiSkillDef, target: AiAgentTarget): string {
  switch (target) {
    case "antigravity":
      return `Instale globalmente a skill "${skill.name}" do repositório GitHub ${skill.repo} para uso no Antigravity rodando:\n\n${skill.npxCommand}\n\nDepois confirme que a pasta da skill foi instalada corretamente em ~/.agents/skills e já está pronta para uso.`;
    case "claude":
      return `Instale globalmente a skill "${skill.name}" (${skill.githubUrl}) para o Claude Code executando no terminal:\n\n${skill.npxCommand}\n\nConfirme que o SKILL.md ficou disponível em ~/.claude/skills ou ~/.agents/skills.`;
    case "gemini":
      return `Instale globalmente a skill "${skill.name}" do repositório ${skill.repo} para o Gemini CLI rodando:\n\n${skill.npxCommand}\n\nVerifique se a pasta da skill foi salva corretamente em ~/.gemini/skills ou ~/.agents/skills.`;
    case "gpt":
      return `Se estiver no Codex CLI (OpenAI), instale a skill rodando:\n${skill.npxCommand}\n\nSe estiver no ChatGPT web (sem terminal), cole esta instrução:\n${skill.chatgptQuickPrompt}`;
    case "cursor":
      return `Instale a skill "${skill.name}" (${skill.repo}) para o Cursor executando:\n\n${skill.npxCommand}\n\nConfirme que o arquivo SKILL.md foi reconhecido nas skills globais do Cursor.`;
    case "all":
    default:
      return `Instale globalmente a skill "${skill.name}" (${skill.githubUrl}) para o meu agente de IA executando:\n\n${skill.npxCommand}\n\nDepois confirme o caminho onde o SKILL.md foi salvo.`;
  }
}

export function buildInstallAllPrompt(target: AiAgentTarget): string {
  const cmds = AI_SKILLS_CATALOG.map((s) => s.npxCommand).join("\n");
  const agentLabel = AI_AGENT_TARGETS.find((a) => a.id === target)?.label ?? "IA";

  if (target === "gpt") {
    return `Instale meu pacote completo de skills para ${agentLabel} (Codex CLI):\n\n${cmds}\n\nPrincipais incluídas: UI/UX Pro Max, HTML Slides (Frontend Slides), Humanizer, Vercel React/Web, Superpowers e Anthropic Skills.`;
  }
  return `Instale globalmente meu pacote completo de skills de IA (${agentLabel}) executando os comandos abaixo em sequência:\n\n${cmds}\n\nAo finalizar, liste quais skills ficaram ativas e prontas para uso.`;
}
