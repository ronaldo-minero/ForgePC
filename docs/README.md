# ForgePC — Documentação de Contexto do Projeto

> **Guia de referência rápida** para entender a arquitetura, localizar qualquer arquivo/módulo e evoluir o **ForgePC** com segurança em sessões futuras.

## O que é o ForgePC?

O **ForgePC** é um aplicativo desktop **portátil pós-formatação e manutenção para Windows** construído em **Tauri v2 + Rust + React 19 + TypeScript + Tailwind CSS v4**, empacotado em um único executável leve (`ForgePC.exe`, ~5,7 MB) com armazenamento portátil na pasta `ForgePC_Data/` ao lado do `.exe`.

Repositório oficial (público para auto-atualização): `https://github.com/ronaldo-minero/ForgePC`

---

## Stack Tecnológica

| Camada | Tecnologias |
| :--- | :--- |
| **Desktop Shell & Backend** | Tauri v2 (`2.x`), Rust (`edition 2021`), `tokio`, `reqwest` (rustls), `zip`, `serde`, Win32 FFI (`kernel32`, `shell32`, `user32`, `hid`, `setupapi`) e PowerShell/CIM/WUA |
| **Frontend UI** | React 19, TypeScript `5.7`, Vite 6, Tailwind CSS v4 (`@tailwindcss/vite`), `lucide-react` |
| **Plugins Tauri** | `@tauri-apps/plugin-dialog` (seletores nativos), `@tauri-apps/plugin-opener` (abrir URLs externas) |
| **Design System** | Obsidian Monochrome (`#050505` / `#0D0D0F`, `.mono-card`, `SpotlightCard`, tipografia limpa + `font-mono-code` tabular) |

---

## Índice da Documentação

| Documento | Conteúdo |
| :--- | :--- |
| **[STRUCTURE.md](./STRUCTURE.md)** | Mapa completo de **todas as pastas e arquivos** do repositório (raiz, `src/`, `src-tauri/`, `scripts/`, `ForgePC_Data/`) com a responsabilidade exata de cada um. |
| **[ARCHITECTURE_IPC.md](./ARCHITECTURE_IPC.md)** | Arquitetura de comunicação Frontend ↔ Rust, lista completa de **comandos Tauri (`invoke`)**, **eventos em tempo real (`emit`/`listen`)**, persistência do perfil e convenções de UI. |
| **[BUILD_RELEASE.md](./BUILD_RELEASE.md)** | Comandos de desenvolvimento, build de produção, script `pack-exe.ps1` (modo leve vs embutido), sistema de plugins sob demanda (`fivem_pack.zip`) e checklist para publicar novas releases no GitHub. |

---

## Abas do Aplicativo (Navegação Lateral)

Ordem atual em `src/components/Sidebar.tsx` (`TabId` em `src/types.ts`):

1. **`overview` — Hardware & Início** (`OverviewTab.tsx`): Diagnóstico de CPU, GPU (+ VRAM real), placa-mãe, RAM, discos, periféricos USB/wireless, métricas ao vivo (CPU/GPU/RAM), recomendações de drivers e presets rápidos de instalação.
2. **`storage` — Armazenamento** (`StorageTab.tsx`): Analisador visual de espaço em disco estilo **SpaceSniffer** com treemap squarified aninhado em tempo real, scanner paralelo em Rust, filtros rápidos, maiores arquivos, limpeza segura (Lixeira / exclusão direta com proteção de pastas do Windows) e esvaziar Lixeira.
3. **`apps` — Aplicativos** (`AppsTab.tsx`): Catálogo personalizável de softwares via `winget`, GitHub Releases e links diretos, instalação em lote, pasta de instalação customizada e detecção do que já está instalado.
4. **`games` — Jogos & Mods** (`GamesTab.tsx` + `ReShadePanel.tsx` + `FivemKeybindsPanel.tsx`): Guias e automações para GTA V / FiveM (presets gráficos, mods gráficos KS, mod de som com backup, limpeza de cache, ReShade, editor de keybinds) e VALORANT (resoluções esticadas NVIDIA customizadas + tela cheia).
5. **`files` — Addons & Dotfiles** (`FilesTab.tsx`): Aplicação/backup de configurações e arquivos personalizados (incluindo config do Vencord).
6. **`skills` — Skills de IA** (`SkillsTab.tsx`): Catálogo e instalador de skills de IA para agentes (Antigravity, Claude Code, Cursor, etc.).
7. **`tweaks` — Otimização** (`TweaksTab.tsx`): Tweaks reversíveis do Windows, Ponto de Restauração, limpeza de RAM/Temp, Gerenciador de Inicialização (Startup) e Benchmark/Troca de DNS.
8. **`updater` — Drivers & Updates** (`UpdaterTab.tsx`): Auto-atualizador do próprio ForgePC via GitHub Releases, verificador de **BIOS/UEFI** (Windows Update Firmware Capsule + API oficial ASUS + idade/atalho do fabricante), atualizador real de **Drivers** (NVIDIA WHQL oficial + Windows Update Agent) e atualizador de pacotes `winget`.
9. **`settings` — Configurações** (`SettingsTab.tsx`): Gerenciamento do plugin sob demanda do FiveM (`fivem_pack.zip`), sincronização/exportação/importação de perfil e caminhos portáteis.

---

## Fluxo de Inicialização do App

1. **Rust `lib.rs::run()`**:
   - Inicia `device_watcher::start_device_watcher()` em background (monitora plug/unplug USB/Bluetooth/discos e emite `hardware-changed`).
   - Registra atalho no Menu Iniciar / Busca do Windows (`start_menu::ensure_windows_search_registration()`).
2. **React `App.tsx`**:
   - Exibe `IntroSplash.tsx` enquanto carrega versão, nome do usuário Windows, `ForgePC_Data/profile.json`, hardware (`get_hardware_info`) e pacotes `winget` instalados.
   - Faz polling leve de bateria de periféricos sem fio (mouse/headset/controle) para a `TitleBar.tsx`.
   - Salva automaticamente qualquer alteração no `profile` em `ForgePC_Data/profile.json` com debounce de 350ms.
   - Escuta `task-log` globalmente para alimentar o `ConsoleDrawer.tsx` na barra inferior.
