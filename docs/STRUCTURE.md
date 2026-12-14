# Mapa Completo de Pastas e Arquivos

Este documento descreve **o que é cada pasta e cada arquivo** no repositório do **ForgePC** para localização instantânea durante manutenção ou novas features.

---

## 1. Raiz do Repositório

| Caminho | Tipo | Descrição |
| :--- | :---: | :--- |
| `docs/` | Pasta | Documentação técnica e contexto do projeto (você está aqui). |
| `src/` | Pasta | Código-fonte do **Frontend** (React 19 + TypeScript + Tailwind CSS v4). |
| `src-tauri/` | Pasta | Código-fonte do **Backend** (Rust + Tauri v2 + assets/ícones/configuração). |
| `scripts/` | Pasta | Scripts auxiliares de empacotamento/build em PowerShell. |
| `ForgePC_Data/` | Pasta | Diretório portátil criado ao lado do `.exe` em runtime (ignorado no Git). Guarda `profile.json`, `downloads/`, `backups/` e `plugins/`. |
| `dist/` | Pasta | Saída compilada do Vite (`npm run build`), embutida automaticamente no binário Rust pelo Tauri (ignorado no Git). |
| `node_modules/` | Pasta | Dependências Node/npm (ignorado no Git). |
| `ForgePC.exe` | Arquivo | Executável portátil de produção gerado por `scripts/pack-exe.ps1` (ignorado no Git). |
| `package.json` | Arquivo | Dependências frontend, versão do app e scripts (`dev`, `build`, `tauri`). |
| `vite.config.ts` | Arquivo | Configuração do Vite + plugin React + plugin Tailwind v4. |
| `tsconfig.json` | Arquivo | Configuração estrita do TypeScript. |
| `index.html` | Arquivo | Ponto de entrada HTML do webview Tauri. |
| `README.md` | Arquivo | Apresentação pública do projeto no GitHub. |
| `.gitignore` | Arquivo | Ignora `node_modules`, `dist`, `src-tauri/target`, `ForgePC.exe`, `ForgePC_Data/` e zips grandes. |

---

## 2. Frontend (`src/`)

### Arquivos Raiz de `src/`
| Arquivo | Responsabilidade |
| :--- | :--- |
| `src/main.tsx` | Monta `<App />` no `#root` e importa `index.css`. |
| `src/App.tsx` | Orquestrador principal: estado global (`activeTab`, `profile`, `hardware`, `batteries`, `upgrades`, `logs`, `toast`), listeners Tauri (`task-log`, `hardware-changed`), auto-save do perfil e roteamento entre todas as abas. |
| `src/types.ts` | **Fonte única de tipagens TypeScript** espelhando todas as structs `#[serde(rename_all = "camelCase")]` de `src-tauri/src/models.rs` + `TabId`. |
| `src/index.css` | Tokens e utilitários do tema **Obsidian Monochrome**: `.bg-obsidian-grid`, `.mono-card` (spotlight de cursor), `.btn-mono-primary`, `.btn-mono-secondary`, animações da `IntroSplash`, `.animate-scan-bar` e scrollbars finas. |

### `src/lib/` — Lógica e Ponte IPC
| Arquivo | Responsabilidade |
| :--- | :--- |
| `src/lib/tauriBridge.ts` | **Camada única de comunicação com o Rust.** Encapsula todos os `invoke(...)`, `listen(...)` e diálogos nativos, com mocks de preview quando rodando fora do Tauri (browser dev). |
| `src/lib/batteryAlerts.ts` | Regras de notificação de bateria dos periféricos (mouse/headset/controle): normalização de configuração, gatilhos de bateria baixa e 100%, e histerese anti-spam (+5%). |
| `src/lib/treemap.ts` | Motor de layout **Squarified Treemap Aninhado** (algoritmo Bruls-Huizing-van Wijk) usado na aba Armazenamento, além de formatadores (`formatBytes`, `formatCompactCount`, `formatTimestamp`) e paletas visuais (`classic`, `category`, `mono`). |

### `src/data/` — Catálogos e Presets Estáticos
| Arquivo | Responsabilidade |
| :--- | :--- |
| `src/data/defaultProfile.ts` | Perfil inicial (`DEFAULT_PROFILE`), catálogo de apps (`APP_CATEGORIES`, apps winget/GitHub), guias padrão de jogos, tarefas de arquivos e catálogo completo de `TWEAKS_CATALOG`. |
| `src/data/aiSkills.ts` | Catálogo de skills de IA (`AI_SKILLS_CATALOG`), alvos suportados (`AI_AGENT_TARGETS`) e geradores de prompt de instalação. |
| `src/data/navigation.ts` | Ordem das abas (`TAB_ORDER`, usada por **Ctrl+1…9**), rótulos/palavras-chave da paleta e `normalizeSearch`. |
| `src/data/vencordConfig.ts` | JSON pronto (`VENCORD_SETTINGS_JSON`) para aplicar configuração personalizada do Vencord no Discord. |

### `src/components/` — Interface e Abas
| Arquivo | Responsabilidade |
| :--- | :--- |
| `TitleBar.tsx` | Barra de título customizada (`decorations: false`): arrastar janela, indicador/botão de **Admin**, bateria em tempo real de periféricos sem fio (mouse, headset, controle), status de tarefa ativa e botões minimizar/maximizar/fechar. |
| `Sidebar.tsx` | Menu lateral fixo (`218px`) com as 9 abas, badges dinâmicos e cartão inferior de telemetria resumida (`SYS // LOCAL`: CPU, GPU, RAM, Build Windows). |
| `SpotlightCard.tsx` | Card reutilizável com efeito de brilho especular que segue o cursor (`--mx`, `--my`) sobre `.mono-card`. |
| `ConsoleDrawer.tsx` | Gaveta inferior expansível de logs em tempo real (`task-log`) com indicador de tarefa rodando, progresso e botão limpar. |
| `IntroSplash.tsx` | Tela de abertura: ato da forja (faíscas, impacto do raio, onda de choque, título decodificado), versão curta (~2,5s) fora da 1ª abertura do dia, onboarding e atualização automática obrigatória. Tempos dos efeitos guiados por `--strike`. Sons em `src/lib/introSounds.ts` (sintetizados com Web Audio: tensão grave + pad abrindo, boom e acorde no impacto, brilhos agudos; sem arquivos de áudio). |
| `ForgeSparks.tsx` | Canvas de partículas da abertura (convergência, explosão no impacto e brasas); para sozinho e respeita `prefers-reduced-motion`. |
| `CommandPalette.tsx` | Paleta de comandos **Ctrl+K**: busca sem acentos por abas e ações rápidas (RAM, ponto de restauração, reescanear, atualizar, pasta de dados, Admin). |
| `OverviewTab.tsx` | Aba **Hardware & Início**: cards interativos de CPU/GPU/RAM/Discos com painel expansível de métricas ao vivo (2s), periféricos agrupados por marca, presets rápidos (`Essencial`, `Gamer`, `Dev`) e recomendações automáticas de drivers. |
| `StorageTab.tsx` | Aba **Armazenamento**: seletor de discos/pastas, mapa visual treemap estilo **SpaceSniffer**, navegação por breadcrumbs/duplo clique, menu de contexto (botão direito), filtros rápidos, painel inspetor + aba **Maiores Arquivos** + aba **Lista** com seleção em lote e modal de confirmação de limpeza segura. |
| `AppsTab.tsx` | Aba **Aplicativos**: busca, filtro por categoria, seleção múltipla, definição de diretório de instalação customizado, adição/remoção de apps no perfil e fila de instalação. |
| `GamesTab.tsx` | Aba **Jogos & Mods**: gestão de FiveM/GTA V (presets gráficos Ultra/Batata, instalação de mods KS IKSI/IKSM, mod de som + backup, cache) e VALORANT (resoluções esticadas NVIDIA customizadas `1568x1080`, `1024`, `1100` e modo tela cheia). |
| `ReShadePanel.tsx` | Subpainel dentro de `GamesTab` para instalar/remover ReShade no FiveM, escolher presets `.ini` e configurar teclas de overlay/screenshot. |
| `MedalConfigPanel.tsx` | Sub-aba "Medal.tv" dentro de `GamesTab`: tecla e duração do clipe, microfone, faixas de áudio separadas, modo de áudio (por app / PC inteiro), Discord RPC, qualidade de vídeo, pasta de clipes e extras. Aplica no Medal (reiniciando se aberto), salva/carrega o preset no perfil e restaura backups. Abre também pela paleta (ação "Configurar Medal.tv"). |
| `FivemKeybindsPanel.tsx` | Subpainel dentro de `GamesTab` para editar/aplicar/restaurar backup das teclas de voz e aeronaves do FiveM/GTA V (`user.xml` e `fivem.cfg`). |
| `FilesTab.tsx` | Aba **Addons & Dotfiles**: execução e criação de tarefas de cópia/download/extração de arquivos de configuração (ex.: Vencord). |
| `SkillsTab.tsx` | Aba **Skills de IA**: lista de skills instaladas/disponíveis com instalação via CLI/Git ou cópia de prompt pronto por agente. |
| `TweaksTab.tsx` | Aba **Otimização**: criação de Ponto de Restauração, aplicação/reversão de tweaks do Windows, otimizador de RAM/Temp ao vivo, Gerenciador de Inicialização (Startup) e Benchmark/Aplicação de DNS. |
| `UpdaterTab.tsx` | Aba **Drivers & Updates**: card de auto-atualização do ForgePC + sub-aba **Drivers & BIOS** (card de BIOS/UEFI/Secure Boot/TPM + lista de drivers pendentes NVIDIA/Windows Update + inventário de drivers instalados) + sub-aba **Aplicativos (Winget)**. |
| `SettingsTab.tsx` | Aba **Configurações**: notificações nativas do Windows para bateria dos periféricos (nível mínimo, carga 100%, som, escolha por dispositivo e teste), ordem personalizável das abas (`TabOrderEditor.tsx`), gerenciamento do plugin FiveM (`fivem_pack.zip`) e caminhos portáteis. |

---

## 3. Backend Rust / Tauri (`src-tauri/`)

### Configuração e Recursos
| Caminho | Responsabilidade |
| :--- | :--- |
| `src-tauri/Cargo.toml` | Dependências Rust e perfil `release` otimizado (`lto = true`, `opt-level = "s"`, `codegen-units = 1`, `strip = true`, `panic = "abort"`). |
| `src-tauri/tauri.conf.json` | Configuração da janela sem bordas (`1280x820`, `decorations: false`, `#050505`), `frontendDist: "../dist"`, `bundle.active: false` e metadados do app. |
| `src-tauri/build.rs` | Script de build padrão do `tauri-build`. |
| `src-tauri/capabilities/default.json` | Permissões ACL do Tauri v2 (janela principal, dialog, opener). |
| `src-tauri/icons/` | Ícones do aplicativo (`icon.ico`, `32x32.png`, `128x128.png`). |
| `src-tauri/assets/fivem/` | Presets XML embutidos (`modo_lindo.xml`, `modo_batata.xml`) e opcionalmente `ks_graphic_v3.zip` (ignorado no Git, usado no empacotamento monolítico ou publicado como plugin). |
| `src-tauri/gen/` | Schemas gerados automaticamente pelo Tauri CLI. |

### Módulos Rust (`src-tauri/src/`)
| Arquivo | Responsabilidade |
| :--- | :--- |
| `main.rs` | Entrypoint binário (oculta console no Windows em release) e chama `forgepc_lib::run()`. |
| `lib.rs` | **Registro central** de todos os módulos e de todos os `#[tauri::command]` no `tauri::generate_handler![...]`, além do `.setup(...)` inicial. |
| `models.rs` | **Todas as structs serializáveis (`Serialize`/`Deserialize`)** trocadas entre Rust e TypeScript (sempre com `#[serde(rename_all = "camelCase")]`). |
| `system_ops.rs` | Operações centrais do sistema: `emit_log`, caminhos portáteis (`ForgePC_Data`), expansão de variáveis `%ENV%`, elevação UAC (`relaunch_as_admin`), abrir Explorer, downloads streaming, extração ZIP, instalação via `winget`/GitHub/direto, upgrades `winget`, skills de IA, Ponto de Restauração, tweaks do Windows e presets gráficos do FiveM. |
| `hardware.rs` | Varredura de hardware via PowerShell/CIM + registro (VRAM 64-bit real), detecção de marcas de periféricos (incluindo VID USB) e geração de recomendações automáticas de drivers. |
| `storage_scanner.rs` | Motor completo da aba **Armazenamento**: listagem nativa de discos via Win32 `kernel32` (`GetLogicalDrives`, `GetDiskFreeSpaceExW`, `GetVolumeInformationW`), scanner paralelo multithread com cache em memória (`RwLock<HashMap>`), emissão de preview ao vivo (`storage-scan-progress`), filtragem/subárvore instantânea, proteção de caminhos críticos do Windows, envio seguro para Lixeira (`SHFileOperationW`), exclusão permanente, `explorer /select` e esvaziar Lixeira (`SHEmptyRecycleBinW`). |
| `drivers_bios.rs` | Motor completo de **Drivers & BIOS**: leitura de `Win32_BIOS`, `Win32_BaseBoard`, modo UEFI/Legacy, Secure Boot, TPM 2.0 e `Win32_PnPSignedDriver`; busca real via **Windows Update Agent COM API** (`Microsoft.Update.Session` para drivers + Firmware UEFI Capsule), consulta à **API oficial NVIDIA WHQL Game Ready**, consulta à **API oficial ASUS BIOS**, instalação nativa de drivers WUA e download com progresso + execução de instaladores oficiais. |
| `self_updater.rs` | Auto-atualização automática do `ForgePC.exe`: manifesto `latest.json` da Release (fallback API REST), download com SHA256, troca por rename (`.old.exe`) com rollback, progresso (`self-update-progress`) e limpeza pós-update na partida. |
| `plugins_manager.rs` | Gerenciamento do pacote sob demanda do FiveM (`ForgePC_Data/plugins/fivem_pack.zip` ou trailer embutido `FGPCZIP1`): download da release `plugins-fivem-v1`, importação local e remoção. |
| `perf_monitor.rs` | Coleta leve de telemetria ao vivo (CPU %, frequência, temperatura, RAM, commit, GPU/VRAM via `nvidia-smi`/contadores) e limpeza imediata de RAM (working sets) + arquivos temporários. |
| `device_watcher.rs` | Thread de monitoramento Plug & Play no Windows que emite o evento `hardware-changed` quando dispositivos USB/Bluetooth/discos são conectados ou removidos. |
| `mouse_battery.rs` | Leitura nativa via Win32 HID/Bluetooth/XInput de nível de bateria e status de carregamento de mouses (ex.: Rapoo, Logitech, Razer), headsets (HyperX, etc.) e controles (Xbox/DualSense). |
| `display_nvidia.rs` | Gerenciamento nativo Win32 Display/CCD + registro NVIDIA para resoluções customizadas do VALORANT (`1568x1080`, `1024`, `1100`), modo Tela Cheia (stretch) e troca de resolução/Hz. |
| `dns_bench.rs` | Benchmark paralelo de latência DNS (Cloudflare, Google, Quad9, OpenDNS, AdGuard, NextDNS), leitura do DNS ativo e aplicação/reset para DHCP via `netsh`/PowerShell. |
| `startup_manager.rs` | Lista e ativa/desativa programas na inicialização do Windows (Registro HKCU/HKLM `Run` e `StartupApproved`). |
| `start_menu.rs` | Registra atalho do ForgePC no Menu Iniciar para aparecer na busca do Windows e obtém o primeiro nome do usuário logado. |
| `win_notify.rs` | Notificações nativas do Windows (WinRT Toast): registra o AUMID `com.forgepc.hub` no registro do usuário com o ícone do ForgePC e dispara toasts via PowerShell oculto (`CREATE_NO_WINDOW`). |
| `fivem_mods.rs` | Instalação/remoção dos pacotes gráficos KS (IKSI/IKSM) e mod de som no FiveM/GTA V com backup/restauração automática do áudio original. |
| `fivem_reshade.rs` | Status, instalação, remoção, configuração de teclas/preset do ReShade no FiveM e limpeza de cache do FiveM. |
| `medal_config.rs` | Configurador do Medal.tv: localiza `medal-<userId>.db`, converte as chaves do Medal em `MedalConfig` (chave ausente = padrão do Medal), calcula só as chaves alteradas, fecha/reabre o Medal, faz backup com a API de backup do SQLite e restaura. Testes em banco em memória (`cargo test --lib medal_config`). |
| `fivem_keybinds.rs` | Leitura, preset padrão, salvamento e restauração de backup das keybinds do FiveM/GTA V (`user.xml` e `fivem.cfg`). |

---

## 4. Scripts (`scripts/`)

| Arquivo | Responsabilidade |
| :--- | :--- |
| `scripts/pack-exe.ps1` | Gera também `latest.json` (manifesto do auto-updater). Copia `src-tauri/target/release/forgepc.exe` para `ForgePC.exe` na raiz (modo leve ~5,7 MB por padrão) ou anexa `ks_graphic_v3.zip` com trailer binário `FGPCZIP1` quando chamado com `-IncludeEmbeddedFivem`. Verifica antes se `ForgePC.exe` está em execução. |

---

## 5. Dados Portáteis em Runtime (`ForgePC_Data/`)

Criada automaticamente ao lado de `ForgePC.exe` (ou em `%APPDATA%\ForgePC` se a pasta do `.exe` for somente leitura):

| Caminho | Uso |
| :--- | :--- |
| `ForgePC_Data/profile.json` | Perfil do usuário (apps personalizados, jogos, dotfiles, tweaks aplicados, pasta de instalação customizada, flag `onboardingDone`, `lastTab`, `lastFullIntroDate` e `medalPreset`). |
| `ForgePC_Data/downloads/` | Instaladores baixados temporariamente (apps diretos, driver NVIDIA WHQL, etc.). |
| `ForgePC_Data/backups/` | Backups automáticos (áudio original GTA V, keybinds `user.xml`, `medal/` com o banco do Medal original e o de antes da última aplicação, etc.). |
| `ForgePC_Data/plugins/fivem_pack.zip` | Plugin opcional do pacote FiveM baixado sob demanda. |
