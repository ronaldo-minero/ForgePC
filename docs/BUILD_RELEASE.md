# Guia de Build, Empacotamento e Releases

## 1. Desenvolvimento Local

Requisitos: **Node.js 20+**, **Rust (cargo)** e **WebView2 Runtime** (nativo no Windows 10/11).

```powershell
# Instalar dependências frontend
npm install

# Rodar app desktop em modo desenvolvimento (hot-reload React + compila Rust)
npm run tauri dev

# Verificação rápida sem gerar binário final
npm run build
cargo check --manifest-path "src-tauri\Cargo.toml"
```

---

## 2. Build de Produção (`ForgePC.exe`)

> **Importante:** Feche o `ForgePC.exe` antes de empacotar, senão o `pack-exe.ps1` detectará o processo ativo (`FORGEPC_IS_RUNNING`) e não sobrescreverá o executável.

```powershell
# 1. Compila frontend (tsc + vite build) e binário release Rust otimizado (LTO)
npm run tauri -- build

# 2. Copia o binário leve (~5,7 MB) para ForgePC.exe na raiz do projeto
powershell -ExecutionPolicy Bypass -File ".\scripts\pack-exe.ps1"
```

### Modo Leve vs Modo Monolítico
- **Padrão (Recomendado — ~5,7 MB):** `pack-exe.ps1` gera o executável leve. O pacote grande do FiveM (`~421 MB`) é baixado sob demanda pelo usuário na aba **Configurações** (ou **Jogos & Mods**) a partir da release `plugins-fivem-v1`.
- **Monolítico (Opcional — ~427 MB):** `powershell -ExecutionPolicy Bypass -File ".\scripts\pack-exe.ps1" -IncludeEmbeddedFivem` anexa `src-tauri/assets/fivem/ks_graphic_v3.zip` ao final do PE com assinatura `FGPCZIP1`.

---

## 3. Como Funciona o Auto-Atualizador para Amigos

Atualização **automática e obrigatória na abertura** (`src-tauri/src/self_updater.rs` + `IntroSplash.tsx`):

1. **Checagem**: lê `https://github.com/ronaldo-minero/ForgePC/releases/latest/download/latest.json?t=<nonce>` (link de download, **sem o limite de 60 req/h da API REST**; o `?t=` evita o cache de alguns minutos do redirecionamento `latest` logo após uma Release), com 1 retry. Se a Release não tiver `latest.json`, cai para a API REST e usa o `digest` SHA256 do asset `ForgePC.exe`.
2. **Comparação**: `CARGO_PKG_VERSION` vs `version` do manifesto (semver).
3. **Download automático** (sem clique) ao lado do `.exe` atual como `ForgePC.update.tmp`, conferindo tamanho, **SHA256** e cabeçalho `MZ`. A URL vem só do Rust (o frontend não escolhe o que é baixado).
4. **Troca**: renomeia o `.exe` em execução para `ForgePC.old.exe` (Windows permite), move o novo para o lugar e o inicia com `--forgepc-updated-from=<versão>`. Se o novo processo fechar nos primeiros 2,5s, a troca é desfeita (rollback).
5. **Na abertura da nova versão**: `finish_pending_update` apaga `.old.exe`/temporários e a UI mostra o toast "ForgePC atualizado".
- Pular a intro (Esc/Enter/clique) **não pula a checagem**, só acelera até o resultado.
- Sem internet / GitHub fora: o app abre normalmente e tenta de novo na próxima abertura.
- Pasta protegida (ex.: Program Files): a splash oferece **Atualizar como Administrador**.
- O repositório **precisa permanecer público (`PUBLIC`)**.
- **Transição**: quem está na `v1.1.0` ainda usa o updater antigo (clicar em "Baixar e Atualizar Agora" uma vez). A partir da versão com este updater, tudo é automático.

---

## 4. Checklist para Publicar uma Nova Versão (ex.: `v1.2.0`)

1. **Atualizar versão** nos 3 arquivos:
   - `package.json` (`"version": "1.2.0"`)
   - `src-tauri/Cargo.toml` (`version = "1.2.0"`)
   - `src-tauri/tauri.conf.json` (`"version": "1.2.0"`)
   - (Opcional: fallback de preview em `src/App.tsx` e `src/lib/tauriBridge.ts`)
2. **Compilar e empacotar**:
   ```powershell
   npm run tauri -- build
   powershell -ExecutionPolicy Bypass -File ".\scripts\pack-exe.ps1"
   ```
3. **Commit e push** (somente quando solicitado explicitamente pelo dono do projeto):
   - Lembrar que `ForgePC.exe`, `ForgePC_Data/` e zips grandes ficam fora do Git (`.gitignore`).
   - O `pack-exe.ps1` também gera `latest.json` (versão, URL, SHA256, tamanho). Use `-Notes "texto"` para preencher as notas.
4. **Criar Release no GitHub** com `ForgePC.exe` **e** `latest.json` anexados (a tag precisa ser `v<versão do Cargo.toml>`, pois a URL do manifesto aponta para ela):
   ```powershell
   gh release create v1.2.0 ".\ForgePC.exe" ".\latest.json" --repo ronaldo-minero/ForgePC --title "ForgePC v1.2.0" --notes "Notas da atualização..."
   ```
   - A partir desse momento, qualquer amigo que abrir o ForgePC verá o alerta de atualização para `v1.2.0` e atualizará em 1 clique!

---

## 5. Notas Operacionais Importantes

- **Versionamento Git**: nunca criar commits ou pushes automáticos sem ordem explícita do usuário.
- **Limitações de fabricantes na BIOS**:
  - **ASUS**: possui API JSON pública (`GetPDBIOS`) consultada diretamente pelo `drivers_bios.rs`.
  - **Windows Update UEFI Capsule**: detecta atualizações oficiais de BIOS/Firmware entregues via Windows Update (Dell, Lenovo, HP, Surface, placas modernas compatíveis).
  - **Gigabyte / MSI / ASRock**: páginas web usam proteção WAF/bot-check; o ForgePC nunca tenta burlar proteções, e em vez disso exibe versão/data/idade exata da BIOS + botão direto para a página oficial já filtrada pelo modelo limpo da placa.
- **Privilégios de Administrador**:
  - Operações de leitura (hardware, treemap de disco, consulta de BIOS/drivers) funcionam sem Admin (algumas pastas restritas do Windows podem ser puladas no treemap sem Admin).
  - Instalar drivers via Windows Update (WUA), aplicar alguns tweaks de registro/sistema, configurar DNS e criar Ponto de Restauração exigem Admin (botão **Admin** na `TitleBar` eleva o app via UAC).
