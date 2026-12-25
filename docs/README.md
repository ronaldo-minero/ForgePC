# ForgePC — Documentação de Contexto do Projeto

> **Guia de referência rápida** para entender a arquitetura, localizar qualquer arquivo/módulo e evoluir o **ForgePC** com segurança em sessões futuras (atualizado para `v1.6.0`).

## O que é o ForgePC?

O **ForgePC** é um aplicativo desktop **portátil pós-formatação, manutenção e otimização para Windows** construído em **Tauri v2 + Rust + React 19 + TypeScript + Tailwind CSS v4**, empacotado em um único executável leve (`ForgePC.exe`, ~7,25 MB) com armazenamento portátil na pasta `ForgePC_Data/` ao lado do `.exe`.

Repositório oficial (público para auto-atualização): `https://github.com/ronaldo-minero/ForgePC`

---

## Stack Tecnológica

| Camada | Tecnologias |
| :--- | :--- |
| **Desktop Shell & Backend** | Tauri v2 (`2.x`), Rust (`edition 2021`), `tokio`, `reqwest` (rustls), `zip`, `serde`, `sha2`, `rusqlite` (SQLite bundled p/ Medal.tv), Win32 FFI (`kernel32`, `shell32`, `user32`, `hid`, `setupapi`) e PowerShell/CIM/WUA |
| **Frontend UI** | React 19, TypeScript `5.7`, Vite 6, Tailwind CSS v4 (`@tailwindcss/vite`), `lucide-react` |
| **Plugins Tauri** | `@tauri-apps/plugin-dialog` (seletores nativos), `@tauri-apps/plugin-opener` (abrir URLs externas) |
| **Testes Automatizados** | `node:test` + `react-dom/server` (`scripts/run-frontend-tests.mjs` / `tests/`) e testes unitários Rust (`cargo test --lib`) |
| **Design System** | Obsidian Monochrome (`#050505` / `#0D0D0F`, `.mono-card`, `SpotlightCard`, tipografia limpa + `font-mono-code tabular-nums`) |

---

## Índice da Documentação

| Documento | Conteúdo |
| :--- | :--- |
| **[STRUCTURE.md](./STRUCTURE.md)** | Mapa completo de **todas as pastas e arquivos** do repositório (raiz, `src/`, `src-tauri/`, `scripts/`, `tests/`, `ForgePC_Data/`) com a responsabilidade exata de cada um. |
| **[ARCHITECTURE_IPC.md](./ARCHITECTURE_IPC.md)** | Arquitetura de comunicação Frontend ↔ Rust, lista completa de **comandos Tauri (`invoke`)**, **eventos em tempo real (`emit`/`listen`)**, regras de segurança/testes e convenções de UI. |
| **[BUILD_RELEASE.md](./BUILD_RELEASE.md)** | Comandos de desenvolvimento, testes, build de produção, script `pack-exe.ps1` (modo leve vs embutido), sistema de plugins sob demanda (`fivem_pack.zip`), auto-updater e checklist para publicar novas releases no GitHub. |

---

## Abas do Aplicativo (Navegação Lateral)

Ordem padrão definida em `src/data/navigation.ts` (`TAB_ORDER` / `TabId` em `src/types.ts`, personalizável pelo usuário mantendo `settings` sempre fixada por último):

1. **`overview` — Hardware & Início** (`OverviewTab.tsx` + `MetricInspectorPanel.tsx` + `TelemetryChart.tsx`): Diagnóstico de CPU, GPU (+ VRAM real), placa-mãe, RAM, discos, periféricos USB/wireless, gráficos de telemetria ao vivo com histórico e sensores expandidos, recomendações de drivers e presets rápidos de instalação.
2. **`postformat` — Pós-Formatação** (`PostFormatTab.tsx`): Assistente passo a passo em 7 etapas para PCs recém-formatados (visual/tema do Windows, taxa de atualização máxima dos monitores em Hz, tweaks essenciais, drivers/BIOS, instalação de aplicativos, configurações e resumo final).
3. **`storage` — Armazenamento** (`StorageTab.tsx`): Analisador visual de espaço em disco estilo **SpaceSniffer** com treemap squarified aninhado em tempo real, scanner paralelo em Rust, filtros rápidos, maiores arquivos, limpeza segura (Lixeira / exclusão direta com proteção de pastas críticas do Windows) e esvaziar Lixeira.
4. **`apps` — Aplicativos** (`AppsTab.tsx`): Catálogo personalizável de softwares via `winget`, GitHub Releases e links diretos, instalação em lote, pasta de instalação customizada e detecção real do que já está instalado.
5. **`games` — Jogos & Mods** (`GamesTab.tsx` + `ReShadePanel.tsx` + `FivemKeybindsPanel.tsx` + `MedalConfigPanel.tsx` + `GameAutoProfilesPanel.tsx`): Guias e automações para GTA V / FiveM (presets gráficos, mods gráficos KS, mod de som com backup, limpeza de cache, ReShade, editor de keybinds), VALORANT (resoluções esticadas NVIDIA customizadas + tela cheia), **Medal.tv** (edição direta do SQLite com backup/restauração) e **Auto-Perfis por Jogo** (detector passivo via `WTSEnumerateProcessesW`, opt-in, modos Perguntar antes/Automático/Preparar antes de abrir e restauração automática ao sair).
6. **`files` — Addons & Dotfiles** (`FilesTab.tsx`): Aplicação/backup de configurações e arquivos personalizados (incluindo config do Vencord, VS Code e Git).
7. **`skills` — Skills de IA** (`SkillsTab.tsx`): Catálogo e instalador de skills de IA para agentes (Antigravity, Claude Code, Cursor, etc.).
8. **`tweaks` — Otimização** (`TweaksTab.tsx`): Modos rápidos de 1 clique (*Destravar*, *Modo Jogo*, *Limpeza Profunda*), tweaks reversíveis do Windows com leitura de estado real, Ponto de Restauração, encerramento seguro de processos pesados, limpeza de RAM/Temp, Gerenciador de Inicialização (Startup) e Benchmark/Troca de DNS.
9. **`verified` — Ajustes Verificados** (`VerifiedOptimizationsTab.tsx`): Catálogo auditado de **16 otimizações comprovadas** (12 ajustes reais de Windows sem perda visual/funcional perceptível + 4 presets seguros de `.ini`/`.conf` para Unreal Engine e DXVK) com busca/filtros, seleção múltipla, descoberta automática de alvos `.ini`/`.conf`, backup `.forgepc.bak`, reversão por item ou total, links para fontes técnicas internacionais e seção transparente de mitos/placebos descartados.
10. **`updater` — Drivers & Updates** (`UpdaterTab.tsx`): Auto-atualizador do próprio ForgePC via GitHub Releases, verificador de **BIOS/UEFI** (Windows Update Firmware Capsule + API oficial ASUS + idade/atalho do fabricante), atualizador real de **Drivers** (NVIDIA WHQL oficial + Windows Update Agent) e atualizador de pacotes `winget`.
11. **`settings` — Configurações** (`SettingsTab.tsx` + `TabOrderEditor.tsx`): Alertas nativos de bateria dos periféricos sem fio, reordenação da barra lateral, gerenciamento do plugin sob demanda do FiveM (`fivem_pack.zip`), sincronização/exportação/importação de perfil e caminhos portáteis.

---

## Fluxo de Inicialização do App

1. **Rust `src-tauri/src/lib.rs::run()`**:
   - Executa `self_updater::finish_pending_update()` para limpar `.old.exe`/temporários após auto-atualização e capturar a versão anterior para o toast.
   - Inicia `device_watcher::start_device_watcher()` em background (monitora plug/unplug USB/Bluetooth/discos e emite `hardware-changed`).
   - Em thread separada, registra atalho no Menu Iniciar (`start_menu::ensure_windows_search_registration()`) e o AUMID de notificações nativas (`win_notify::ensure_aumid_registered()`).
2. **React `src/App.tsx`**:
   - Envolve a árvore em `PerfMonitorProvider` (`src/lib/perfMonitorContext.tsx`, stream contínuo de telemetria `perf-snapshot`) e `TabOrderContext` (`src/components/TabEyebrow.tsx`).
   - Exibe `IntroSplash.tsx` (com verificação automática de atualização via `latest.json`, onboarding na 1ª abertura e sons Web Audio sintetizados em `src/lib/introSounds.ts`) enquanto carrega versão, nome do usuário Windows, `ForgePC_Data/profile.json`, hardware (`get_hardware_info`) e pacotes `winget` instalados.
   - Faz polling leve de bateria de periféricos sem fio (mouse/headset/controle) para a `TitleBar.tsx` e dispara notificações nativas via `batteryAlerts.ts` + `send_windows_notification`.
   - Salva automaticamente qualquer alteração no `profile` em `ForgePC_Data/profile.json` com debounce.
   - Escuta `task-log` globalmente para alimentar o `ConsoleDrawer.tsx` na barra inferior e oferece busca global via `CommandPalette.tsx` (**Ctrl+K**).
