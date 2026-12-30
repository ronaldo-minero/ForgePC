# ForgePC

Hub portátil pós-formatação, manutenção e otimização para Windows em um único executável leve (~7,36 MB), construído com **Tauri v2 + Rust + React 19 + TypeScript + Tailwind CSS v4**.

Todos os dados do usuário (perfil, downloads, backups e plugins) ficam armazenados de forma portátil em `ForgePC_Data/` ao lado de `ForgePC.exe`, com **auto-atualização automática via GitHub Releases**.

---

## Principais Recursos

- **Hardware & Início:** diagnóstico completo de CPU, GPU (+ VRAM real de 64 bits), placa-mãe, RAM, discos e periféricos USB/wireless (com nível de bateria na barra de título e notificações nativas do Windows), gráficos de telemetria ao vivo, recomendações automáticas de drivers e presets rápidos.
- **Pós-Formatação (Assistente em 7 etapas):** fluxo guiado para PC recém-formatado cobrindo tema/visual, taxa de atualização máxima dos monitores (Hz), tweaks essenciais, drivers, instalação de apps (com checagem e reparo do `winget` antes da fila) e configurações iniciais.
- **Armazenamento (SpaceSniffer, Limpeza Rápida & Saúde S.M.A.R.T. estilo CrystalDiskInfo):** scanner paralelo nativo em Rust com mapa visual **Squarified Treemap** aninhado em tempo real, painel de **Limpeza Rápida** com whitelist segura de caches reconstruíveis e detecção de pastas pesadas (hotspots), diagnóstico **S.M.A.R.T. nativo (NVMe + SATA/HDD)** com saúde em %, ciclos de energia, horas executadas, temperatura, TBW e destaque imediato de sensores em alerta ou erro crítico (com alternador `10 DEC / 16 HEX` e exportação de relatório), filtros rápidos, maiores arquivos e proteção contra exclusão de pastas críticas do Windows.
- **Aplicativos Sempre Atualizados:** instalação em lote via `winget`, GitHub Releases e links diretos, com pasta de instalação personalizável e detecção real do que já está instalado.
- **Jogos & Mods (GTA V / FiveM, VALORANT e Medal.tv):**
  - **FiveM / GTA V:** presets gráficos (2K Ultra / Full HD Low) com injeção automática da GPU em `gta5_settings.xml` e troca automática da pasta `citizen` sob demanda via GitHub Releases (Ks Graphic V3 `iKsC` no Modo Bonito; `@priv psiu` ou `Massinha by catatau` no Modo Batata; ou manter a atual), pacotes gráficos KS (IKSI/IKSM), mod de som com backup/restauração, limpeza de cache, configurador de **ReShade** e editor de keybinds (`user.xml` / `fivem.cfg`).
  - **VALORANT:** criação nativa de resoluções esticadas na NVIDIA (`1568x1080`, `1024`, `1100`) e configuração de Tela Cheia.
  - **Medal.tv:** editor direto do banco SQLite do Medal (atalho e duração do clipe, faixas de áudio, qualidade, pasta de clipes, Discord RPC) com backup automático antes de gravar.
- **Addons & Dotfiles:** backup e aplicação automatizada de arquivos de configuração (como Vencord, VS Code e Git).
- **Skills de IA:** catálogo e instalador de skills/prompts para agentes de IA (Antigravity, Claude Code, Cursor, etc.).
- **Otimização:** modos rápidos de 1 clique (*Destravar*, *Modo Jogo*, *Limpeza Profunda*), tweaks reversíveis do Windows, encerramento seguro de processos pesados, limpeza de RAM/Temp, Gerenciador de Inicialização e Benchmark/Troca de DNS.
- **Ajustes Verificados (Windows & `.ini`/`.conf`):**
  - **12 otimizações reais de Windows** sem degradação visual ou de usabilidade perceptível (ex.: animações não essenciais via `VisualFXSetting=3` + `SystemParametersInfo` preservando ClearType, miniaturas e arraste de janelas; GameDVR; HAGS; suspensão seletiva USB em AC; FTH; `SysMain` com guardrail estrito de SSD/NVMe; Delivery Optimization; mouse 1:1; Fast Startup).
  - **4 configurações seguras de jogos/engines** (`Engine.ini` PSO/loading assíncrono, `Engine.ini` pool de streaming ajustado à VRAM real, `Input.ini` Raw Mouse Input e `dxvk.conf` com fila mínima de frames), com descoberta automática de alvos, merge não destrutivo, backup `.forgepc.bak` e reversão em 1 clique.
  - Referências explícitas de fontes técnicas internacionais (Blur Busters, ElevenForum, Microsoft Learn, `valleyofdoom/PC-Tuning`, `djdallmann/GamingPCSetup`, `BoringBoredom/PC-Optimization-Hub`, `r/OptimizedGaming`, Epic Games Docs, PCGamingWiki e `doitsujin/dxvk`) e lista transparente de mitos/placebos descartados.
- **Drivers & Updates:** auto-atualizador do ForgePC (com verificação SHA-256 e rollback), verificador de BIOS/UEFI (Windows Update Firmware Capsule + API oficial ASUS), drivers oficiais (NVIDIA WHQL + Windows Update Agent) e atualizador `winget`.
- **Configurações:** alertas nativos de bateria para periféricos sem fio, reordenação personalizada das abas na barra lateral, gerenciamento do plugin sob demanda do FiveM (`fivem_pack.zip`) e do cache das Citizens (`ForgePC_Data/plugins/citizens/`), e atalhos para as pastas portáteis.

---

## Desenvolvimento e Testes

Requisitos: **Node.js 20+**, **Rust (`cargo`, toolchain MSVC)**, **Visual Studio 2022 Build Tools com C++ e Windows 11 SDK** e **WebView2 Runtime** (Windows 10/11).

Ambiente do zero (Windows recém-formatado):

```powershell
winget install -e --id Git.Git
winget install -e --id GitHub.cli
winget install -e --id OpenJS.NodeJS.LTS
winget install -e --id Rustlang.Rustup
winget install -e --id Microsoft.VisualStudio.2022.BuildTools --override "--wait --passive --add Microsoft.VisualStudio.Workload.VCTools --add Microsoft.VisualStudio.Component.Windows11SDK.26100 --includeRecommended"
gh auth login
git config --global user.name "SEU_NOME"
git config --global user.email "SEU_EMAIL"
gh repo clone ronaldo-minero/ForgePC
```

O auto-updater não usa chave de assinatura (só SHA-256 no `latest.json`): o que protege os updates é o acesso à conta GitHub e o repositório continuar público.

```powershell
# Instalar dependências do frontend
npm install

# Rodar o aplicativo em modo desenvolvimento
npm run tauri dev

# Validar compilação e testes automatizados (frontend + Rust)
npm run build
npm test
cargo test --manifest-path "src-tauri/Cargo.toml" --lib
```

## Build de Produção e Empacotamento

```powershell
npm run tauri -- build
powershell -ExecutionPolicy Bypass -File ".\scripts\pack-exe.ps1" -Notes "Resumo da versão"
```

O script gera `ForgePC.exe` (modo leve ~7,36 MB por padrão) e o manifesto `latest.json` para publicação em **GitHub Releases**. Os pacotes grandes do FiveM (`plugins-fivem-v1` com `ks_graphic_v3.zip` ~421 MB e `plugins-fivem-citizens-v1` com as 3 Citizens individuais) são baixados sob demanda pelo usuário (ou opcionalmente com o pacote KS embutido usando `-IncludeEmbeddedFivem`).

---

## Documentação Técnica

Consulte a pasta [`docs/`](./docs/README.md) para a documentação completa da arquitetura do projeto:

- **[docs/README.md](./docs/README.md)** — Visão geral, stack, mapa das 11 abas e fluxo de inicialização.
- **[docs/STRUCTURE.md](./docs/STRUCTURE.md)** — Mapa completo de pastas, componentes React, módulos Rust, scripts e testes.
- **[docs/ARCHITECTURE_IPC.md](./docs/ARCHITECTURE_IPC.md)** — Ponte IPC (todos os comandos Tauri `invoke` e eventos em tempo real) e convenções de código/UI.
- **[docs/BUILD_RELEASE.md](./docs/BUILD_RELEASE.md)** — Guia de build, empacotamento, auto-updater e publicação de releases.
