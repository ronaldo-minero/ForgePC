# Mapa Completo de Pastas e Arquivos

Este documento descreve **o que é cada pasta e cada arquivo** no repositório do **ForgePC** (`v1.9.0`) para localização instantânea durante manutenção ou novas features.

---

## 1. Raiz do Repositório

| Caminho | Tipo | Descrição |
| :--- | :---: | :--- |
| `docs/` | Pasta | Documentação técnica e contexto do projeto (você está aqui). |
| `src/` | Pasta | Código-fonte do **Frontend** (React 19 + TypeScript + Tailwind CSS v4). |
| `src-tauri/` | Pasta | Código-fonte do **Backend** (Rust + Tauri v2 + assets/ícones/configuração). |
| `scripts/` | Pasta | Scripts auxiliares de empacotamento (`pack-exe.ps1`) e runner de testes frontend (`run-frontend-tests.mjs`). |
| `tests/` | Pasta | Suíte de testes automatizados TypeScript/SSR (`node:test`) para validar catálogo, navegação, guardrails e renderização. |
| `ForgePC_Data/` | Pasta | Diretório portátil criado ao lado do `.exe` em runtime (ignorado no Git). Guarda `profile.json`, `downloads/`, `backups/` e `plugins/`. |
| `dist/` | Pasta | Saída compilada do Vite (`npm run build`), embutida automaticamente no binário Rust pelo Tauri (ignorado no Git). |
| `node_modules/` | Pasta | Dependências Node/npm (ignorado no Git). |
| `ForgePC.exe` | Arquivo | Executável portátil de produção gerado por `scripts/pack-exe.ps1` (ignorado no Git). |
| `latest.json` | Arquivo | Manifesto do auto-updater gerado por `scripts/pack-exe.ps1` ao lado do `ForgePC.exe` (ignorado no Git, publicado junto à Release). |
| `AGENTS.md` | Arquivo | Regras operacionais do projeto ForgePC (testes obrigatórios, versionamento semver, commit limpo, publicação de releases e confirmação para `git push`). |
| `package.json` | Arquivo | Dependências frontend, versão do app e scripts (`dev`, `build`, `preview`, `test`, `tauri`). |
| `vite.config.ts` | Arquivo | Configuração do Vite + plugin React + plugin Tailwind v4. |
| `tsconfig.json` | Arquivo | Configuração estrita do TypeScript. |
| `index.html` | Arquivo | Ponto de entrada HTML do webview Tauri. |
| `README.md` | Arquivo | Apresentação pública do projeto no GitHub. |
| `.gitignore` | Arquivo | Ignora `node_modules`, `dist`, `src-tauri/target`, `ForgePC.exe`, `latest.json`, `ForgePC_Data/` e zips grandes. |

---

## 2. Frontend (`src/`)

### Arquivos Raiz de `src/`
| Arquivo | Responsabilidade |
| :--- | :--- |
| `src/main.tsx` | Monta `<App />` no `#root` e importa `index.css`. |
| `src/App.tsx` | Orquestrador principal: estado global (`activeTab`, `profile`, `hardware`, `batteries`, `upgrades`, `logs`, `toast`), listeners Tauri (`task-log`, `hardware-changed`), auto-save do perfil, contexto `PerfMonitorProvider`/`TabOrderContext` e roteamento entre as 11 abas. |
| `src/types.ts` | **Fonte única de tipagens TypeScript** espelhando todas as structs `#[serde(rename_all = "camelCase")]` de `src-tauri/src/models.rs`, `TabId` e tipos de otimizações verificadas. |
| `src/index.css` | Tokens e utilitários do tema **Obsidian Monochrome**: `.bg-obsidian-grid`, `.mono-card` (spotlight de cursor), `.btn-mono-primary`, `.btn-mono-secondary`, animações da `IntroSplash`, `.animate-scan-bar` e scrollbars finas. |

### `src/lib/` — Lógica, Contexto e Ponte IPC
| Arquivo | Responsabilidade |
| :--- | :--- |
| `src/lib/tauriBridge.ts` | **Camada única de comunicação com o Rust.** Encapsula todos os `invoke(...)`, `listen(...)` e diálogos nativos (`openDialog`, `openUrl`), com mocks completos de preview quando rodando fora do Tauri (browser dev e testes). |
| `src/lib/perfMonitorContext.tsx` | Contexto React (`PerfMonitorProvider` / `usePerfMonitor`) que assina o stream `perf-snapshot`, mantém buffer circular de histórico (30s / 60s / 180s), pausa/retoma e sincroniza gráficos ao vivo entre abas. |
| `src/lib/batteryAlerts.ts` | Regras de notificação de bateria dos periféricos (mouse/headset/controle): normalização de configuração, gatilhos de bateria baixa e 100%, e histerese anti-spam (+5%). |
| `src/lib/fivemCitizens.ts` | Catálogo de escolhas de Citizen do FiveM para Modo Bonito (`ks_v3` / manter) e Modo Batata (`priv_psiu` / `massinha_catatau` / manter) e formatadores de status/progresso. |
| `src/lib/profileMerge.ts` | `mergeProfileWithDefaults`: junta o `profile.json` salvo com o catálogo embutido. Perfil de versão antiga recebe as correções do catálogo por id (mantendo apps próprios, tweaks e o conteúdo capturado dos dotfiles); perfil atual volta como está (itens apagados pelo usuário não reaparecem). |
| `src/lib/introSounds.ts` | Sintetizador Web Audio sem arquivos externos para os efeitos sonoros da abertura `IntroSplash` (tensão grave, impacto da forja, acorde e brilhos agudos). |
| `src/lib/treemap.ts` | Motor de layout **Squarified Treemap Aninhado** (algoritmo Bruls-Huizing-van Wijk) usado na aba Armazenamento, além de formatadores (`formatBytes`, `formatCompactCount`, `formatTimestamp`) e paletas visuais (`classic`, `category`, `mono`). |

### `src/data/` — Catálogos e Presets Estáticos
| Arquivo | Responsabilidade |
| :--- | :--- |
| `src/data/defaultProfile.ts` | Perfil inicial (`DEFAULT_PROFILE`), catálogo de apps (`APP_CATEGORIES`, apps winget/GitHub), guias padrão de jogos, tarefas de arquivos e catálogo de `TWEAKS_CATALOG`. |
| `src/data/verifiedOptimizations.ts` | Catálogo auditado `VERIFIED_OPTIMIZATIONS` (12 otimizações reais de Windows + 4 presets `.ini`/`.conf` com fontes internacionais, mecanismo e guardrails), lista `EXCLUDED_PLACEBO_OR_RISKY`, validador client-side `validateClientIniPath` e filtro tolerante a acentos `filterVerifiedOptimizations`. |
| `src/data/aiSkills.ts` | Catálogo de skills de IA (`AI_SKILLS_CATALOG`), alvos suportados (`AI_AGENT_TARGETS`) e geradores de prompt de instalação. |
| `src/data/navigation.ts` | Ordem padrão das 11 abas (`TAB_ORDER`, usada por atalhos numéricos), `TAB_META` (rótulos/palavras-chave da paleta), `PINNED_LAST_TAB` (`settings`), `normalizeTabOrder` e `normalizeSearch`. |
| `src/data/vencordConfig.ts` | JSON pronto (`VENCORD_SETTINGS_JSON`) para aplicar configuração personalizada do Vencord no Discord. |

### `src/components/` — Interface e Abas
| Arquivo | Responsabilidade |
| :--- | :--- |
| `TitleBar.tsx` | Barra de título customizada (`decorations: false`): arrastar janela, indicador/botão de **Admin**, bateria em tempo real de periféricos sem fio (mouse, headset, controle), status de tarefa ativa e botões minimizar/maximizar/fechar. |
| `Sidebar.tsx` | Menu lateral fixo com as **11 abas** (na ordem personalizada do perfil), badges dinâmicos, botão da paleta **Ctrl+K** e cartão inferior de telemetria resumida (`SYS // LOCAL`: CPU, GPU, RAM, Build Windows). |
| `TabEyebrow.tsx` | Contexto `TabOrderContext` e cabeçalho numérico (`01 // Hardware & Início`, etc.) que acompanha dinamicamente a ordem das abas na barra lateral. |
| `TabOrderEditor.tsx` | Editor usado em `SettingsTab` para reordenar as abas da barra lateral (arrastar/botões e restaurar ordem padrão), mantendo `Configurações` fixada no fim. |
| `SpotlightCard.tsx` | Card reutilizável com efeito de brilho especular que segue o cursor (`--mx`, `--my`) sobre `.mono-card`. |
| `ConsoleDrawer.tsx` | Gaveta inferior expansível de logs em tempo real (`task-log`) com indicador de tarefa rodando, progresso e botão limpar. |
| `IntroSplash.tsx` | Tela de abertura: ato da forja (faíscas, impacto do raio, onda de choque, título decodificado), versão curta fora da 1ª abertura do dia, onboarding e checagem/aplicação automática de atualização. |
| `ForgeSparks.tsx` | Canvas de partículas da abertura (convergência, explosão no impacto e brasas); para sozinho e respeita `prefers-reduced-motion`. |
| `CommandPalette.tsx` | Paleta de comandos **Ctrl+K**: busca sem acentos por todas as abas e ações rápidas (RAM, ponto de restauração, Medal.tv, reescanear, atualizar, pasta de dados, Admin). |
| `OverviewTab.tsx` | Aba **Hardware & Início**: cards interativos de CPU/GPU/RAM/Discos com sensores expandidos e gráficos ao vivo, periféricos agrupados por marca, presets rápidos (`Essencial`, `Gamer`, `Dev`) e recomendações automáticas de drivers. |
| `MetricInspectorPanel.tsx` | Painel expansível de inspeção detalhada dentro de `OverviewTab` (CPU, GPU, RAM, Rede/Discos) conectado ao `PerfMonitorContext` com seleção de janela temporal (30s/60s/180s), pausa e limpeza do histórico. |
| `TelemetryChart.tsx` | Componente SVG leve de gráfico de linha/área para métricas em tempo real (CPU %, GPU %, temperaturas, VRAM, RAM e I/O). |
| `PostFormatTab.tsx` | Aba **Pós-Formatação**: assistente guiado em 7 etapas para configurar um Windows recém-formatado (visual/tema, monitores/Hz máximos, tweaks essenciais, drivers, instalação de apps, dotfiles/jogos e conclusão). |
| `StorageTab.tsx` | Aba **Armazenamento**: seletor de discos/pastas, sub-aba de Limpeza Rápida (`QuickCleanupPanel`), mapa visual treemap estilo **SpaceSniffer**, navegação por breadcrumbs/duplo clique, menu de contexto, filtros rápidos, painel inspetor + **Maiores Arquivos** + **Lista** com seleção em lote e modal de confirmação de limpeza segura. |
| `QuickCleanupPanel.tsx` | Subpainel dentro de `StorageTab` para **Limpeza Rápida** de caches seguros (whitelist fixa no Rust, agrupados por categoria) e lista de **pastas pesadas (hotspots)** com atalho para mapear no treemap. |
| `AppsTab.tsx` | Aba **Aplicativos**: busca, filtro por categoria, seleção múltipla, definição de diretório de instalação customizado, adição/remoção de apps no perfil e fila de instalação. |
| `GamesTab.tsx` | Aba **Jogos & Mods**: gestão de FiveM/GTA V (presets gráficos Ultra/Batata integrados com troca automática de **Citizen** — Ks Graphic V3 `iKsC`, `@priv psiu`, `Massinha by catatau` ou manter atual — com progresso em tempo real, instalação de mods KS IKSI/IKSM, mod de som + backup, cache), VALORANT (resoluções esticadas NVIDIA customizadas `1568x1080`, `1024`, `1100` e tela cheia) e sub-aba Medal.tv. |
| `ReShadePanel.tsx` | Subpainel dentro de `GamesTab` para instalar/remover ReShade no FiveM, escolher presets `.ini` e configurar teclas de overlay/screenshot. |
| `MedalConfigPanel.tsx` | Sub-aba "Medal.tv" dentro de `GamesTab`: tecla e duração do clipe, microfone, faixas de áudio separadas, modo de áudio, Discord RPC, qualidade de vídeo, pasta de clipes e extras. Aplica no SQLite do Medal (reiniciando se aberto), salva/carrega o preset no perfil e restaura backups. |
| `FivemKeybindsPanel.tsx` | Subpainel dentro de `GamesTab` para editar/aplicar/restaurar backup das teclas de voz e aeronaves do FiveM/GTA V (`user.xml` e `fivem.cfg`). |
| `FilesTab.tsx` | Aba **Addons & Dotfiles**: execução e criação de tarefas de cópia/download/extração de arquivos de configuração (ex.: Vencord). |
| `SkillsTab.tsx` | Aba **Skills de IA**: lista de skills instaladas/disponíveis com instalação via CLI/Git ou cópia de prompt pronto por agente. |
| `TweaksTab.tsx` | Aba **Otimização**: modos rápidos de 1 clique, criação de Ponto de Restauração, aplicação/reversão de tweaks do Windows com leitura de estado real, processos pesados, otimizador de RAM/Temp ao vivo, Gerenciador de Inicialização e Benchmark/Aplicação de DNS. |
| `VerifiedOptimizationsTab.tsx` | Aba **Ajustes Verificados**: filtros por categoria (`Todos`, `Windows`, `Arquivos .ini`), busca tolerante a acentos, seleção múltipla com aplicação/reversão em lote ou por item, ponto de restauração, seletor/scanner automático de alvos `Engine.ini`/`Input.ini`/`dxvk.conf`, restauração de backup `.forgepc.bak`, links de fontes técnicas e bloco de mitos/placebos descartados. |
| `UpdaterTab.tsx` | Aba **Drivers & Updates**: card de auto-atualização do ForgePC + sub-aba **Drivers & BIOS** (BIOS/UEFI/Secure Boot/TPM + progresso em etapas + drivers pendentes NVIDIA/Windows Update + inventário) + sub-aba **Aplicativos (Winget)**. |
| `SettingsTab.tsx` | Aba **Configurações**: notificações nativas do Windows para bateria dos periféricos, ordem personalizável das abas (`TabOrderEditor.tsx`), gerenciamento do plugin FiveM (`fivem_pack.zip`), gerenciamento do cache das Citizens do FiveM (`ForgePC_Data/plugins/citizens/`) e caminhos portáteis. |

---

## 3. Backend Rust / Tauri (`src-tauri/`)

### Configuração e Recursos
| Caminho | Responsabilidade |
| :--- | :--- |
| `src-tauri/Cargo.toml` | Dependências Rust (`tauri`, `tokio`, `reqwest`, `zip`, `serde`, `sha2`, `rusqlite`, etc.) e perfil `release` otimizado (`lto = true`, `opt-level = "s"`, `codegen-units = 1`, `strip = true`, `panic = "abort"`). |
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
| `lib.rs` | **Registro central** de todos os 24 módulos de domínio e de todos os `#[tauri::command]` no `tauri::generate_handler![...]`, além do `.setup(...)` inicial. |
| `models.rs` | **Todas as structs serializáveis (`Serialize`/`Deserialize`)** trocadas entre Rust e TypeScript (sempre com `#[serde(rename_all = "camelCase")]`). |
| `system_ops.rs` | Operações centrais do sistema: `emit_log`, caminhos portáteis (`ForgePC_Data`), expansão de variáveis `%ENV%`, elevação UAC (`relaunch_as_admin`), abrir Explorer, downloads streaming, extração ZIP, instalação via `winget`/GitHub/direto, upgrades `winget`, skills de IA, Ponto de Restauração e presets gráficos do FiveM. |
| `winget.rs` | `winget_status`/`repair_winget`: checa se o `winget` responde e, se não, registra de novo o Instalador de Aplicativo (com fallback para a página dele na Microsoft Store). Usado pelo preflight da fila do assistente Pós-Formatação. |
| `hardware.rs` | Varredura de hardware via PowerShell/CIM + registro (VRAM 64-bit real), detecção de marcas de periféricos (incluindo VID USB) e geração de recomendações automáticas de drivers. |
| `verified_optimizations.rs` | Motor completo da aba **Ajustes Verificados**: leitura real de estado das 12 otimizações de Windows + 4 `.ini`/`.conf`, verificação de disco SSD/NVMe do sistema (guardrail do `SysMain`), cálculo de pool de VRAM (`r.Streaming.PoolSize`), descoberta de arquivos `Engine.ini`/`Input.ini`/`dxvk.conf`, validação estrita de caminhos/extensões, parser/merge não destrutivo de `.ini`/`.conf` (com suporte a UTF-8 BOM, comentários `#`/`;` e chaves/seções duplicadas), backup `.forgepc.bak` com rollback atômico e 11 testes unitários/regressão. |
| `tweaks.rs` | Motor dos tweaks reversíveis da aba **Otimização** e assistente **Pós-Formatação**: scripts PowerShell documentados para aplicar/reverter ajustes de registro/`powercfg`, leitura do estado real no sistema (`get_tweaks_state`) e detecção/aplicação da maior taxa de atualização (Hz) por monitor. |
| `optimizer.rs` | Modos rápidos de 1 clique (*Destravar*, *Modo Jogo*, *Limpeza Profunda*) com relatório passo a passo do que realmente mudou, além da lista e encerramento seguro de processos pesados (com allowlist protegida de processos críticos do Windows e anti-cheats). |
| `storage_scanner.rs` | Motor completo da aba **Armazenamento**: listagem nativa de discos via Win32 `kernel32`, scanner paralelo multithread com cache em memória (`RwLock<HashMap>`), emissão de preview ao vivo (`storage-scan-progress`), filtragem/subárvore instantânea, proteção de caminhos críticos do Windows, envio seguro para Lixeira (`SHFileOperationW`), exclusão permanente, `explorer /select` e esvaziar Lixeira (`SHEmptyRecycleBinW`). |
| `quick_cleanup.rs` | Motor da **Limpeza Rápida** na aba Armazenamento: catálogo fixo (whitelist) de caches reconstruíveis (Windows, jogos/GPU, navegadores, apps e dev), remoção segura sem aceitar caminhos arbitrários do frontend e scanner de pastas pesadas (`hotspots`). |
| `drivers_bios.rs` | Motor completo de **Drivers & BIOS**: leitura de `Win32_BIOS`, `Win32_BaseBoard`, modo UEFI/Legacy, Secure Boot, TPM 2.0 e `Win32_PnPSignedDriver`; busca real via **Windows Update Agent COM API** (drivers + Firmware UEFI Capsule), API oficial **NVIDIA WHQL**, API oficial **ASUS BIOS**, eventos de progresso por etapa (`driver-scan-step`), instalação nativa WUA e download com progresso + execução de instaladores oficiais. |
| `self_updater.rs` | Auto-atualização automática do `ForgePC.exe`: manifesto `latest.json` da Release (fallback API REST), download com SHA-256, troca por rename (`.old.exe`) com rollback, progresso (`self-update-progress`) e limpeza pós-update na partida. |
| `plugins_manager.rs` | Gerenciamento do pacote sob demanda do FiveM (`ForgePC_Data/plugins/fivem_pack.zip` ou trailer embutido `FGPCZIP1`): download da release `plugins-fivem-v1`, importação local e remoção. |
| `perf_monitor.rs` | Telemetria leve ao vivo (CPU %, frequência, temperatura, RAM, commit, GPU/VRAM/temperatura/clocks/energia, rede e disco), stream em background (`perf-snapshot` com controle de geração), histórico em memória e limpeza imediata de RAM (working sets) + arquivos temporários. |
| `device_watcher.rs` | Thread de monitoramento Plug & Play no Windows que emite o evento `hardware-changed` quando dispositivos USB/Bluetooth/discos são conectados ou removidos. |
| `mouse_battery.rs` | Leitura nativa via Win32 HID/Bluetooth/XInput de nível de bateria e status de carregamento de mouses (ex.: Rapoo, Logitech, Razer), headsets (HyperX, etc.) e controles (Xbox/DualSense). |
| `display_nvidia.rs` | Gerenciamento nativo Win32 Display/CCD + registro NVIDIA para resoluções customizadas do VALORANT (`1568x1080`, `1024`, `1100`), modo Tela Cheia (stretch) e troca de resolução/Hz. |
| `dns_bench.rs` | Benchmark paralelo de latência DNS (Cloudflare, Google, Quad9, OpenDNS, AdGuard, NextDNS), leitura do DNS ativo e aplicação/reset para DHCP via `netsh`/PowerShell. |
| `startup_manager.rs` | Lista e ativa/desativa programas na inicialização do Windows (Registro HKCU/HKLM `Run` e `StartupApproved`). |
| `start_menu.rs` | Registra atalho do ForgePC no Menu Iniciar para aparecer na busca do Windows e obtém o primeiro nome do usuário logado. |
| `win_notify.rs` | Notificações nativas do Windows (WinRT Toast): registra o AUMID `com.forgepc.hub` no registro do usuário com o ícone do ForgePC e dispara toasts via PowerShell oculto (`CREATE_NO_WINDOW`). |
| `fivem_citizens.rs` | Gerenciador das Citizens do FiveM (Ks Graphic V3 `iKsC`, `@priv psiu`, `Massinha by catatau`): download sob demanda da release `plugins-fivem-citizens-v1`, verificação SHA-256, cache em `ForgePC_Data/plugins/citizens/`, detecção da Citizen ativa e substituição atômica de `FiveM.app/citizen`. |
| `fivem_mods.rs` | Instalação/remoção dos pacotes gráficos KS (IKSI/IKSM) e mod de som no FiveM/GTA V com backup/restauração automática do áudio original. |
| `fivem_reshade.rs` | Status, instalação, remoção, configuração de teclas/preset do ReShade no FiveM e limpeza de cache do FiveM. |
| `medal_config.rs` | Configurador do Medal.tv: localiza `medal-<userId>.db`, converte as chaves JSONB em `MedalConfig`, grava apenas chaves alteradas com o Medal fechado, faz backup via SQLite Backup API e restaura. Possui testes em banco em memória (`cargo test --lib medal_config`). |
| `fivem_keybinds.rs` | Leitura, preset padrão, salvamento e restauração de backup das keybinds do FiveM/GTA V (`user.xml` e `fivem.cfg`). |

---

## 4. Scripts (`scripts/`) e Testes (`tests/`)

| Arquivo | Responsabilidade |
| :--- | :--- |
| `scripts/pack-exe.ps1` | Copia `src-tauri/target/release/forgepc.exe` para `ForgePC.exe` na raiz (modo leve ~7,36 MB por padrão) ou anexa `ks_graphic_v3.zip` com trailer binário `FGPCZIP1` (`-IncludeEmbeddedFivem`) e gera `latest.json` (manifesto do auto-updater com versão, URL, SHA-256, tamanho e notas). |
| `scripts/run-frontend-tests.mjs` | Runner leve em Node.js (`npm test`) que empacota os testes TypeScript/TSX via `esbuild` e executa a suíte `tests/` com `node:test`. |
| `tests/fivemCitizens.test.ts` | Testes automatizados das opções de Citizen (Bonito/Feio/Manter), formatadores, ponte preview e renderização SSR do card FiveM em `GamesTab`. |
| `tests/verifiedOptimizations.test.ts` | Testes automatizados (8 casos) verificando registro/seleção da aba `Ajustes Verificados`, invariantes do catálogo (12 Windows + 4 `.ini`/`.conf` com URLs HTTPS e sem `VisualFXSetting=2`), busca tolerante a acentos, validação segura de caminhos `.ini`, ciclo completo aplicar/reverter/restaurar backup em preview e renderização SSR da aba e barra lateral. |

---

## 5. Dados Portáteis em Runtime (`ForgePC_Data/`)

Criada automaticamente ao lado de `ForgePC.exe` (ou em `%APPDATA%\ForgePC` se a pasta do `.exe` for somente leitura):

| Caminho | Uso |
| :--- | :--- |
| `ForgePC_Data/profile.json` | Perfil do usuário (apps personalizados, jogos, dotfiles, tweaks aplicados, ordem das abas, alertas de bateria, pasta de instalação customizada, `onboardingDone`, `lastTab`, `lastFullIntroDate` e `medalPreset`). |
| `ForgePC_Data/downloads/` | Instaladores baixados temporariamente (apps diretos, driver NVIDIA WHQL, etc.). |
| `ForgePC_Data/backups/` | Backups automáticos (áudio original GTA V, keybinds `user.xml`, `medal/` com backup original e da última aplicação, etc.). |
| `ForgePC_Data/plugins/fivem_pack.zip` | Plugin opcional do pacote FiveM baixado sob demanda. |
| `ForgePC_Data/plugins/citizens/` | Cache local portátil dos pacotes `.zip` de Citizens do FiveM baixados sob demanda do GitHub Releases. |

> **Nota sobre backups de `.ini`/`.conf`:** ao editar um arquivo de jogo na aba **Ajustes Verificados**, o módulo `verified_optimizations.rs` cria automaticamente um backup único `<arquivo>.forgepc.bak` na mesma pasta do arquivo alvo (com rollback automático em caso de erro de escrita) para permitir restauração fiel em 1 clique.
