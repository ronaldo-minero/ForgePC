import type { TabId } from "../types";

/** Ordem padrão das abas. A ordem real vem do perfil (Configurações → Interface). */
export const TAB_ORDER: TabId[] = [
  "overview",
  "postformat",
  "storage",
  "apps",
  "games",
  "files",
  "skills",
  "tweaks",
  "verified",
  "updater",
  "settings",
];

export const TAB_META: Record<TabId, { label: string; hint: string; keywords: string }> = {
  overview: {
    label: "Hardware & Início",
    hint: "CPU, GPU, RAM, discos, periféricos e drivers recomendados",
    keywords: "hardware inicio cpu gpu placa mae ram memoria disco periferico metricas temperatura preset",
  },
  postformat: {
    label: "Pós-Formatação",
    hint: "Assistente passo a passo: visual, tela, tweaks, drivers, apps e configs",
    keywords: "pos formatacao acabei de formatar assistente wizard steps passo a passo modo escuro monitor hz apps setup rapido",
  },
  storage: {
    label: "Armazenamento",
    hint: "Mapa visual do disco, limpeza segura e saúde S.M.A.R.T. (CrystalDisk)",
    keywords: "armazenamento disco espaco spacesniffer treemap limpar lixeira arquivos grandes pasta smart crystaldisk saude ssd hd nvme sata ciclos horas temperatura sensores bad sectors",
  },
  apps: {
    label: "Aplicativos",
    hint: "Instalar apps via winget, GitHub ou link direto",
    keywords: "aplicativos apps programas instalar winget steam discord navegador chrome",
  },
  games: {
    label: "Jogos & Mods",
    hint: "FiveM / GTA V, ReShade, keybinds, VALORANT e Medal.tv",
    keywords: "jogos games mods fivem gta reshade keybinds teclas voz valorant resolucao esticada nvidia cache medal clipes",
  },
  files: {
    label: "Addons & Dotfiles",
    hint: "Configurações prontas (Vencord, VS Code, Git)",
    keywords: "addons dotfiles arquivos config vencord discord vscode git gitconfig",
  },
  skills: {
    label: "Skills de IA",
    hint: "Prompts e skills para agentes de IA",
    keywords: "skills ia ai claude cursor antigravity gemini chatgpt codex prompt",
  },
  tweaks: {
    label: "Otimização",
    hint: "Tweaks, RAM, inicialização e DNS",
    keywords: "otimizacao tweaks ram memoria temp inicializacao startup dns benchmark ponto restauracao windows",
  },
  verified: {
    label: "Ajustes Verificados",
    hint: "Otimizações comprovadas do Windows e arquivos .ini de jogos/engines",
    keywords: "ajustes verificados otimizacoes comprovadas windows ini unreal engine dxvk shader cache pso input lag latencia mouse animacoes hags gamedvr sysmain",
  },
  updater: {
    label: "Drivers & Updates",
    hint: "BIOS, drivers, atualização do ForgePC e winget",
    keywords: "drivers updates atualizar bios uefi nvidia windows update winget forgepc versao",
  },
  settings: {
    label: "Configurações",
    hint: "Notificações de bateria, ordem das abas, plugin FiveM e pastas",
    keywords: "configuracoes settings notificacao bateria alerta mouse headset controle ordem abas barra lateral sidebar reorganizar plugin perfil pasta portatil",
  },
};

/** Configurações fica sempre por último na barra lateral, fora da ordem personalizável. */
export const PINNED_LAST_TAB: TabId = "settings";

/**
 * Ordem salva no perfil → ordem válida: ignora abas desconhecidas e repetidas, acrescenta
 * no fim (na ordem padrão) as que faltam (ex.: abas novas de uma atualização) e mantém
 * Configurações por último.
 */
export function normalizeTabOrder(saved: unknown): TabId[] {
  const out: TabId[] = [];
  if (Array.isArray(saved)) {
    for (const t of saved) {
      if (isTabId(t) && t !== PINNED_LAST_TAB && !out.includes(t)) out.push(t);
    }
  }
  for (const t of TAB_ORDER) {
    if (t !== PINNED_LAST_TAB && !out.includes(t)) out.push(t);
  }
  out.push(PINNED_LAST_TAB);
  return out;
}

export function isDefaultTabOrder(order: TabId[]): boolean {
  return order.length === TAB_ORDER.length && order.every((t, i) => t === TAB_ORDER[i]);
}

export function isTabId(value: unknown): value is TabId {
  return typeof value === "string" && (TAB_ORDER as string[]).includes(value);
}

/** Minúsculas e sem acento, para busca tolerante ("otimizacao" acha "Otimização"). */
export function normalizeSearch(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();
}
