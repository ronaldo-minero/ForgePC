import type { TabId } from "../types";

/** Ordem das abas (igual à Sidebar). Ctrl+1…9 segue esta ordem. */
export const TAB_ORDER: TabId[] = [
  "overview",
  "storage",
  "apps",
  "games",
  "files",
  "skills",
  "tweaks",
  "updater",
  "settings",
];

export const TAB_META: Record<TabId, { label: string; hint: string; keywords: string }> = {
  overview: {
    label: "Hardware & Início",
    hint: "CPU, GPU, RAM, discos, periféricos e drivers recomendados",
    keywords: "hardware inicio cpu gpu placa mae ram memoria disco periferico metricas temperatura preset",
  },
  storage: {
    label: "Armazenamento",
    hint: "Mapa visual do disco e limpeza segura",
    keywords: "armazenamento disco espaco spacesniffer treemap limpar lixeira arquivos grandes pasta",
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
  updater: {
    label: "Drivers & Updates",
    hint: "BIOS, drivers, atualização do ForgePC e winget",
    keywords: "drivers updates atualizar bios uefi nvidia windows update winget forgepc versao",
  },
  settings: {
    label: "Configurações",
    hint: "Plugin FiveM, perfil e pastas portáteis",
    keywords: "configuracoes settings plugin perfil exportar importar pasta portatil",
  },
};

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
