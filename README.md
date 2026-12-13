# ForgePC

Hub portátil pós-formatação para Windows em um único executável (Tauri v2 + Rust + React + TypeScript + Tailwind CSS).

## Principais Recursos

- **Radar de Hardware:** detecta CPU, GPU (+ VRAM real), placa-mãe, discos e periféricos USB com recomendações automáticas de drivers.
- **Aplicativos Sempre Atualizados:** instala apps via `winget`, GitHub Releases e links oficiais, com opção de pasta de instalação personalizada (e fallback automático) e verificação real pós-instalação.
- **Jogos & Mods (GTA V / FiveM e VALORANT):**
  - Troca rápida de gráficos no FiveM (2K ULTRA / FULL HD LOW) com injeção automática da GPU em `gta5_settings.xml`.
  - Instalação/remoção de mods gráficos, mod de som (com backup automático), limpeza de cache e configurador completo de ReShade.
  - Configuração nativa de resolução personalizada (`1568x1080`) e modo Tela Cheia na NVIDIA para VALORANT.
- **Arquivos & Dotfiles:** backup e aplicação de configurações (incluindo Vencord).
- **Otimização ao Vivo:** monitor leve de CPU/RAM/GPU, limpeza de memória RAM e pastas temporárias, Gerenciador de Inicialização e Benchmark DNS.
- **Atualizador:** verificação e atualização de pacotes via `winget upgrade`.

## Desenvolvimento

```powershell
npm install
npm run tauri dev
```

## Build de Produção

```powershell
npx tauri build --no-bundle
.\scripts\pack-exe.ps1
```

> Nota: `ForgePC.exe` (~427 MB) e o pacote de assets `src-tauri/assets/fivem/ks_graphic_v3.zip` (~421 MB) são ignorados no Git pelo limite de 100 MB do GitHub. Publique o `ForgePC.exe` em **GitHub Releases**.
