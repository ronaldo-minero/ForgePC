import type {
  ExcludedTweakNote,
  VerifiedOptimizationCategory,
  VerifiedOptimizationDef,
} from "../types";
import { normalizeSearch } from "./navigation";

export const VERIFIED_OPTIMIZATIONS: VerifiedOptimizationDef[] = [
  // =========================================================================
  // Windows Optimizations (12 items)
  // =========================================================================
  {
    id: "win-ui-animations-clean",
    name: "Desativar Animações Não Essenciais (Preservando ClearType & Miniaturas)",
    category: "windows",
    subCategory: "Interface & DWM",
    risk: "Seguro",
    needsAdmin: false,
    needsReboot: false,
    reversible: true,
    objectiveGain:
      "Elimina atrasos artificiais de 150–400 ms na abertura/minimização de janelas e menus, além de reduzir sobrecarga de composição no DWM.",
    noLossRationale:
      "Diferente do VisualFXSetting=2 destrutivo, preserva explicitamente ClearType (fontes nítidas), miniaturas de pastas/imagens e conteúdo da janela ao arrastar.",
    mechanism: [
      "SystemParametersInfo: MinAnimate=0 e flags de animação de menu/tooltip/combobox/listbox/área-cliente em 0",
      "HKCU\\Control Panel\\Desktop\\MenuShowDelay = \"0\"",
      "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced\\TaskbarAnimations = 0",
      "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\VisualEffects\\VisualFXSetting = 3 (Custom) mantendo FontSmoothing=\"2\", FontSmoothingType=2, DragFullWindows=\"1\", IconsOnly=0",
    ],
    guardrails:
      "Escopo apenas do usuário atual (HKCU); reversível em 1 clique restaurando MinAnimate=1, MenuShowDelay=\"400\" e TaskbarAnimations=1.",
    sourceName: "ElevenForum & Microsoft Learn (SystemParametersInfoW)",
    sourceUrl:
      "https://www.elevenforum.com/t/turn-on-or-off-animation-effects-in-windows-11.1257/",
  },
  {
    id: "win-transparency-off",
    name: "Desativar Transparência Acrílica/Mica do Shell",
    category: "windows",
    subCategory: "Interface & DWM",
    risk: "Seguro",
    needsAdmin: false,
    needsReboot: false,
    reversible: true,
    objectiveGain:
      "Remove passes extras de desfoque gaussiano (Acrylic/Mica) renderizados pelo DWM atrás da barra de tarefas, Iniciar e menus, reduzindo picos de GPU no desktop.",
    noLossRationale:
      "Superfícies sólidas mantêm o mesmo layout, contraste elevado e legibilidade imediata sem perda funcional no dia a dia.",
    mechanism: [
      "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize\\EnableTransparency = 0 (DWORD)",
    ],
    guardrails:
      "Apenas HKCU; sem necessidade de reiniciar ou privilégios de Administrador. Reverter restaura EnableTransparency = 1.",
    sourceName: "BoringBoredom / PC-Optimization-Hub",
    sourceUrl: "https://github.com/BoringBoredom/PC-Optimization-Hub",
  },
  {
    id: "win-gamedvr-off",
    name: "Desativar Gravação em Segundo Plano (GameDVR)",
    category: "windows",
    subCategory: "Jogos & GPU",
    risk: "Seguro",
    needsAdmin: false,
    needsReboot: false,
    reversible: true,
    objectiveGain:
      "Impede o hooking passivo da swapchain DXGI e a codificação contínua de buffer de vídeo em segundo plano, recuperando 2–5% de FPS e estabilidade de 1% lows.",
    noLossRationale:
      "Gravadores dedicados como OBS Studio, Medal.tv e NVIDIA ShadowPlay continuam operando normalmente.",
    mechanism: [
      "HKCU\\System\\GameConfigStore\\GameDVR_Enabled = 0 (DWORD)",
      "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\GameDVR\\AppCaptureEnabled = 0 (DWORD)",
      "HKCU\\Software\\Microsoft\\GameBar\\UseNexusForGameBarEnabled = 0 (DWORD)",
    ],
    guardrails:
      "Altera somente chaves do usuário atual (HKCU); reversível restaurando os valores para 1.",
    sourceName: "Blur Busters Forums & valleyofdoom/PC-Tuning",
    sourceUrl: "https://forums.blurbusters.com/viewtopic.php?t=11675",
  },
  {
    id: "win-hags-on",
    name: "Ativar Hardware-Accelerated GPU Scheduling (HAGS)",
    category: "windows",
    subCategory: "Jogos & GPU",
    risk: "Seguro",
    needsAdmin: true,
    needsReboot: true,
    reversible: true,
    objectiveGain:
      "Transfere a fila de agendamento de frames do agendador de CPU do Windows para o processador dedicado da GPU e habilita DLSS Frame Generation em GPUs compatíveis.",
    noLossRationale:
      "Recurso nativo do WDDM 2.7+ completamente transparente para uso de escritório, navegadores e produtividade.",
    mechanism: [
      "HKLM\\SYSTEM\\CurrentControlSet\\Control\\GraphicsDrivers\\HwSchMode = 2 (DWORD)",
    ],
    guardrails:
      "Exige Administrador e reinicialização do Windows para entrar em vigor; reverter define HwSchMode = 1.",
    sourceName: "Microsoft DirectX Developer Blog",
    sourceUrl:
      "https://devblogs.microsoft.com/directx/hardware-accelerated-gpu-scheduling/",
  },
  {
    id: "win-usb-selective-suspend-off",
    name: "Desativar Suspensão Seletiva de USB (Tomada/AC)",
    category: "windows",
    subCategory: "Periféricos & Latência",
    risk: "Seguro",
    needsAdmin: false,
    needsReboot: false,
    reversible: true,
    objectiveGain:
      "Evita transições de economia de energia em hubs USB e receptores HID que causam quedas de polling 1kHz–8kHz, atraso ao acordar mouse sem fio e estalos em áudio USB.",
    noLossRationale:
      "Aplicado exclusivamente no índice de tomada (setacvalueindex); o perfil de bateria de notebooks permanece intocado.",
    mechanism: [
      "powercfg -setacvalueindex SCHEME_CURRENT 2a737441-1930-4402-8d77-b2bebba308a3 48e6b7a6-50f5-4782-a5d4-53bb8f07e226 0",
      "powercfg -setactive SCHEME_CURRENT",
    ],
    guardrails:
      "Afeta somente o esquema de energia ativo em AC; reverter restaura o índice AC para 1.",
    sourceName: "Blur Busters Forums",
    sourceUrl: "https://forums.blurbusters.com/viewtopic.php?t=10751",
  },
  {
    id: "win-power-throttling-off",
    name: "Desativar Power Throttling do Windows",
    category: "windows",
    subCategory: "CPU & Agendamento",
    risk: "Avançado",
    needsAdmin: true,
    needsReboot: true,
    reversible: true,
    objectiveGain:
      "Impede que o Windows reduza clocks e QoS de processos classificados como segundo plano (Discord, OBS, áudio ou jogos minimizados).",
    noLossRationale:
      "Em desktops ligados na tomada, mantém resposta consistente sem estrangular aplicativos auxiliares durante sessões pesadas.",
    mechanism: [
      "HKLM\\SYSTEM\\CurrentControlSet\\Control\\Power\\PowerThrottling\\PowerThrottlingOff = 1 (DWORD)",
    ],
    guardrails:
      "Exige Administrador e reinicialização; em notebooks, considere reverter quando fora da tomada. Reverter remove PowerThrottlingOff.",
    sourceName: "djdallmann/GamingPCSetup & Microsoft Learn (QoS)",
    sourceUrl: "https://github.com/djdallmann/GamingPCSetup",
  },
  {
    id: "win-fth-off",
    name: "Desativar Fault Tolerant Heap (FTH)",
    category: "windows",
    subCategory: "CPU & Memória",
    risk: "Avançado",
    needsAdmin: true,
    needsReboot: true,
    reversible: true,
    objectiveGain:
      "Impede que o Windows anexe o shim AcXtrnal.dll a jogos ou apps após qualquer fechamento inesperado anterior, eliminando sobrecarga de alocação de heap e micro-stutters.",
    noLossRationale:
      "Aplicações modernas de 64 bits gerenciam memória nativamente com menor latência e sem perda de estabilidade em software saudável.",
    mechanism: [
      "HKLM\\SOFTWARE\\Microsoft\\FTH\\Enabled = 0 (DWORD)",
    ],
    guardrails:
      "Exige Administrador e reinicialização; reverter restaura Enabled = 1.",
    sourceName: "valleyofdoom/PC-Tuning & Microsoft Learn (FTH)",
    sourceUrl: "https://github.com/valleyofdoom/PC-Tuning",
  },
  {
    id: "win-sysmain-ssd-off",
    name: "Desativar SysMain (Superfetch) apenas em SSD/NVMe",
    category: "windows",
    subCategory: "Armazenamento & I/O",
    risk: "Seguro",
    needsAdmin: true,
    needsReboot: false,
    reversible: true,
    objectiveGain:
      "Elimina leituras redundantes de pré-carregamento em segundo plano e rotatividade desnecessária de RAM Standby durante jogos e streaming em SSDs.",
    noLossRationale:
      "Em SSDs/NVMe (<0,1 ms de leitura aleatória), a abertura de programas continua instantânea enquanto picos na fila de disco diminuem.",
    mechanism: [
      "Verificação prévia: confirma que o disco do sistema (%SystemDrive%) é SSD ou NVMe",
      "HKLM\\SYSTEM\\CurrentControlSet\\Services\\SysMain\\Start = 4 (Disabled) e Stop-Service SysMain",
    ],
    guardrails:
      "Guardrail estrito de SSD: recusa aplicação com erro seguro caso o disco do sistema seja HDD ou não seja confirmado como SSD/NVMe. Reverter restaura Start = 2 e inicia o serviço.",
    sourceName: "valleyofdoom/PC-Tuning & BoringBoredom",
    sourceUrl: "https://github.com/valleyofdoom/PC-Tuning",
  },
  {
    id: "win-delivery-opt-off",
    name: "Desativar Upload P2P da Otimização de Entrega",
    category: "windows",
    subCategory: "Rede & Latência",
    risk: "Seguro",
    needsAdmin: true,
    needsReboot: false,
    reversible: true,
    objectiveGain:
      "Impede o Windows Update de enviar pacotes P2P em segundo plano para outros PCs na rede/internet, evitando saturação de upload e picos de ping.",
    noLossRationale:
      "As atualizações do Windows continuam sendo baixadas normalmente via HTTP direto dos servidores oficiais da Microsoft.",
    mechanism: [
      "HKLM\\SOFTWARE\\Policies\\Microsoft\\Windows\\DeliveryOptimization\\DODownloadMode = 0 (DWORD)",
    ],
    guardrails:
      "Exige Administrador; não desativa o Windows Update. Reverter remove a política DODownloadMode.",
    sourceName: "Microsoft Learn (Delivery Optimization)",
    sourceUrl:
      "https://learn.microsoft.com/en-us/windows/deployment/update/waas-delivery-optimization",
  },
  {
    id: "win-mouse-accel-off",
    name: "Desativar Aceleração do Mouse (1:1 Linear)",
    category: "windows",
    subCategory: "Periféricos & Latência",
    risk: "Seguro",
    needsAdmin: false,
    needsReboot: false,
    reversible: true,
    objectiveGain:
      "Remove a curva não linear de velocidade do ponteiro para que cada deslocamento físico produza resposta 1:1 previsível no desktop e em jogos sem Raw Input.",
    noLossRationale:
      "Mantém seu DPI e controle de sensibilidade intactos; apenas torna o mapeamento de movimento estritamente linear.",
    mechanism: [
      "HKCU\\Control Panel\\Mouse\\MouseSpeed = \"0\"",
      "HKCU\\Control Panel\\Mouse\\MouseThreshold1 = \"0\"",
      "HKCU\\Control Panel\\Mouse\\MouseThreshold2 = \"0\"",
    ],
    guardrails:
      "Apenas HKCU; grava diretamente as três chaves no registro do usuário (HKCU\\Control Panel\\Mouse). Reverter restaura \"1\", \"6\" e \"10\".",
    sourceName: "Blur Busters Forums & BoringBoredom",
    sourceUrl: "https://forums.blurbusters.com/",
  },
  {
    id: "win-startup-delay-off",
    name: "Remover Atraso Artificial de Inicialização",
    category: "windows",
    subCategory: "Inicialização",
    risk: "Seguro",
    needsAdmin: false,
    needsReboot: false,
    reversible: true,
    objectiveGain:
      "Remove a espera artificial de ~10 segundos que o Explorer aplica após o login antes de iniciar os programas de inicialização automática.",
    noLossRationale:
      "Os mesmos aplicativos iniciam exatamente como configurados, apenas sem pausa ociosa artificial.",
    mechanism: [
      "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Serialize\\StartupDelayInMSec = 0 (DWORD)",
    ],
    guardrails:
      "Apenas HKCU; reverter remove o valor StartupDelayInMSec.",
    sourceName: "ElevenForum",
    sourceUrl:
      "https://www.elevenforum.com/t/disable-startup-delay-in-windows-11.11604/",
  },
  {
    id: "win-fast-startup-off",
    name: "Desativar Inicialização Rápida (Kernel Session Cache)",
    category: "windows",
    subCategory: "Estabilidade & Kernel",
    risk: "Seguro",
    needsAdmin: true,
    needsReboot: false,
    reversible: true,
    objectiveGain:
      "Garante reinicialização limpa do kernel e dos drivers ao desligar o PC, evitando acúmulo de estado corrompido e aumento gradual de latência DPC após dias de uso.",
    noLossRationale:
      "Em SSDs NVMe a diferença no boot frio é de apenas 1–2 segundos, mantendo a hibernação manual funcionando normalmente.",
    mechanism: [
      "HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Power\\HiberbootEnabled = 0 (DWORD)",
    ],
    guardrails:
      "Exige Administrador; reverter restaura HiberbootEnabled = 1.",
    sourceName: "ElevenForum & djdallmann/GamingPCSetup",
    sourceUrl:
      "https://www.elevenforum.com/t/turn-on-or-off-fast-startup-in-windows-11.1212/",
  },

  // =========================================================================
  // Game & Engine .ini Optimizations (4 items)
  // =========================================================================
  {
    id: "ini-ue-pso-async",
    name: "Unreal Engine 4/5 — Cache de PSO & Loading Assíncrono",
    category: "ini",
    subCategory: "Unreal Engine",
    targetHint: "%LOCALAPPDATA%\\<Jogo>\\Saved\\Config\\WindowsClient\\Engine.ini",
    expectedFileName: "Engine.ini",
    risk: "Seguro",
    needsAdmin: false,
    needsReboot: false,
    reversible: true,
    objectiveGain:
      "Reduz engasgos (stutters) de compilação de shaders DX12 e move o carregamento de pacotes/assets para uma thread assíncrona dedicada.",
    noLossRationale:
      "Zero redução de qualidade gráfica; r.CreateShadersOnLoad=1 apenas antecipa compilação segura no carregamento para suavizar o frame-time em jogo.",
    mechanism: [
      "[SystemSettings]: D3D12.PSO.DiskCache=1, D3D12.PSO.DriverOptimizedDiskCache=1",
      "[SystemSettings]: r.ShaderPipelineCache.Enabled=1, r.ShaderPipelineCache.StartupMode=2, r.ShaderPipelineCache.GameFileMaskEnabled=1, r.ShaderPipelineCache.LazyLoadShadersWhenPSOCacheIsPresent=1, r.CreateShadersOnLoad=1",
      "[/Script/Engine.StreamingSettings]: s.AsyncLoadingThreadEnabled=True",
    ],
    guardrails:
      "Exige arquivo Engine.ini existente; cria backup Engine.ini.forgepc.bak na primeira edição, preserva demais seções/chaves e permite reversão individual ou restauração total do .bak.",
    sourceName: "Reddit r/OptimizedGaming & Epic Games PSO Docs",
    sourceUrl:
      "https://dev.epicgames.com/documentation/en-us/unreal-engine/pso-caching-in-unreal-engine",
  },
  {
    id: "ini-ue-vram-streaming",
    name: "Unreal Engine 4/5 — Pool de Streaming Ajustado à VRAM",
    category: "ini",
    subCategory: "Unreal Engine",
    targetHint: "%LOCALAPPDATA%\\<Jogo>\\Saved\\Config\\WindowsClient\\Engine.ini",
    expectedFileName: "Engine.ini",
    risk: "Seguro",
    needsAdmin: false,
    needsReboot: false,
    reversible: true,
    objectiveGain:
      "Dimensiona o pool de streaming de texturas com base na VRAM real da sua GPU (4GB→2048 MB, 6–8GB→4096 MB, 10–12GB→6144 MB, 14GB+→8192 MB), evitando texturas borradas e stutters de alocação.",
    noLossRationale:
      "Na prática evita perda visual de pop-in/blur sem o risco de estouro de VRAM causado pelo mito r.TextureStreaming=0.",
    mechanism: [
      "[SystemSettings]: r.Streaming.PoolSize=<auto_vram_mb>",
      "[SystemSettings]: r.Streaming.LimitPoolSizeToVRAM=1",
      "[SystemSettings]: r.Streaming.DefragDynamicBounds=1",
    ],
    guardrails:
      "Exige Engine.ini existente; cria backup .forgepc.bak único e realiza merge não destrutivo apenas em [SystemSettings].",
    sourceName: "Reddit r/OptimizedGaming & Epic Games Texture Streaming Docs",
    sourceUrl:
      "https://dev.epicgames.com/documentation/en-us/unreal-engine/texture-streaming-configuration-in-unreal-engine",
  },
  {
    id: "ini-ue-raw-mouse",
    name: "Unreal Engine 4/5 — Input Bruto & Sem Suavização",
    category: "ini",
    subCategory: "Unreal Engine",
    targetHint: "%LOCALAPPDATA%\\<Jogo>\\Saved\\Config\\WindowsClient\\Input.ini",
    expectedFileName: "Input.ini",
    risk: "Seguro",
    needsAdmin: false,
    needsReboot: false,
    reversible: true,
    objectiveGain:
      "Remove suavização e aceleração ocultas de mouse na Unreal Engine, entregando resposta 1:1 consistente na mira e movimentação de câmera.",
    noLossRationale:
      "Zero impacto em gráficos ou FPS; remove apenas filtragem artificial indesejada do input.",
    mechanism: [
      "[/script/engine.inputsettings]: RawMouseInputEnabled=Enabled",
      "[/script/engine.inputsettings]: bEnableMouseSmoothing=False",
      "[/script/engine.inputsettings]: bViewAccelerationEnabled=False",
    ],
    guardrails:
      "Aceita exclusivamente arquivo Input.ini existente; cria Input.ini.forgepc.bak e preserva keybinds e demais seções do jogo.",
    sourceName: "PCGamingWiki (Unreal Engine 5) & Reddit r/OptimizedGaming",
    sourceUrl: "https://www.pcgamingwiki.com/wiki/Engine:Unreal_Engine_5",
  },
  {
    id: "ini-dxvk-low-latency",
    name: "DXVK — Fila de Frames Mínima & Threads do Compilador",
    category: "ini",
    subCategory: "DXVK (DX9/DX11)",
    targetHint: "<Pasta do executável do jogo>\\dxvk.conf",
    expectedFileName: "dxvk.conf",
    risk: "Seguro",
    needsAdmin: false,
    needsReboot: false,
    reversible: true,
    objectiveGain:
      "Corta de 1 a 2 frames de fila de renderização (input lag) em jogos DX9/DX11 usando DXVK e limita threads do compilador para reduzir picos de uso de CPU.",
    noLossRationale:
      "Nenhuma diferença visual na imagem renderizada; atua apenas na profundidade da fila DXGI/D3D9 e concorrência do compilador.",
    mechanism: [
      "dxgi.maxFrameLatency = 1",
      "d3d9.maxFrameLatency = 1",
      "dxvk.numCompilerThreads = <metade_das_threads_entre_2_e_4>",
    ],
    guardrails:
      "Valida que o alvo se chama dxvk.conf (.conf/.ini) e existe no disco; preserva comentários '#' e demais diretivas com backup dxvk.conf.forgepc.bak.",
    sourceName: "GitHub doitsujin/dxvk & PCGamingWiki",
    sourceUrl: "https://github.com/doitsujin/dxvk/blob/master/dxvk.conf",
  },
];

export const EXCLUDED_PLACEBO_OR_RISKY: ExcludedTweakNote[] = [
  {
    id: "excl-hpet-bcdedit",
    name: "Desativar HPET / bcdedit useplatformclock & disabledynamictick",
    verdict: "Placebo",
    reason:
      "Em sistemas modernos (Windows 10/11 com TSC invariante), forçar relógios de plataforma via bcdedit pode dessincronizar timers, quebrar medições de frame-time e até piorar a latência.",
    sourceName: "Blur Busters Forums & valleyofdoom/PC-Tuning",
    sourceUrl: "https://github.com/valleyofdoom/PC-Tuning",
  },
  {
    id: "excl-visualfx-2",
    name: "VisualFXSetting = 2 (\"Ajustar para obter um melhor desempenho\")",
    verdict: "Degradação Visual",
    reason:
      "Além de desligar animações, desativa ClearType (deixando fontes serrilhadas), remove miniaturas de fotos/vídeos e oculta o conteúdo das janelas ao arrastar.",
    sourceName: "ElevenForum",
    sourceUrl:
      "https://www.elevenforum.com/t/turn-on-or-off-animation-effects-in-windows-11.1257/",
  },
  {
    id: "excl-r-texturestreaming-0",
    name: "r.TextureStreaming = 0 em Unreal Engine",
    verdict: "Risco de Estabilidade/Segurança",
    reason:
      "Força o carregamento simultâneo de todas as texturas em resolução máxima, causando estouro de VRAM, travamentos severos e crash em placas de 8 GB ou menos.",
    sourceName: "Epic Games Docs & Reddit r/OptimizedGaming",
    sourceUrl:
      "https://dev.epicgames.com/documentation/en-us/unreal-engine/texture-streaming-configuration-in-unreal-engine",
  },
  {
    id: "excl-mousedataqueuesize",
    name: "Alterar MouseDataQueueSize / KeyboardDataQueueSize no Registro",
    verdict: "Placebo",
    reason:
      "Esses valores apenas definem o tamanho máximo do buffer circular de fallback quando o sistema trava; reduzir demais causa perda de eventos em picos de carga sem diminuir a latência normal.",
    sourceName: "Blur Busters Forums & BoringBoredom",
    sourceUrl: "https://github.com/BoringBoredom/PC-Optimization-Hub",
  },
  {
    id: "excl-vbs-defender",
    name: "Desativar VBS/HVCI, Windows Defender ou Windows Update",
    verdict: "Risco de Estabilidade/Segurança",
    reason:
      "Compromete a proteção contra malware/ransomware e pode impedir o funcionamento de anti-cheats modernos em uso diário de produção.",
    sourceName: "Microsoft Learn",
    sourceUrl:
      "https://learn.microsoft.com/en-us/windows/security/hardware-security/enable-virtualization-based-protection-of-code-integrity",
  },
];

function extractBaseName(normalizedPath: string): string {
  const parts = normalizedPath.split(/[\\/]/).filter(Boolean);
  return parts.length > 0 ? parts[parts.length - 1] : "";
}

export function validateClientIniPath(
  rawPath: string,
  expectedFileName?: string
): { valid: boolean; error?: string } {
  const trimmed = rawPath.trim();
  if (!trimmed) {
    return { valid: false, error: "Caminho do arquivo .ini não informado." };
  }

  const segments = trimmed.split(/[\\/]/);
  if (segments.some((seg) => seg === "..")) {
    return { valid: false, error: "Caminho inválido: '..' não é permitido." };
  }

  if (/[\\/]$/.test(trimmed)) {
    return { valid: false, error: "Selecione um arquivo .ini ou .conf, não uma pasta." };
  }

  const baseName = extractBaseName(trimmed);
  if (!baseName) {
    return { valid: false, error: "Caminho do arquivo .ini inválido." };
  }

  const dotIdx = baseName.lastIndexOf(".");
  const ext = dotIdx >= 0 ? baseName.slice(dotIdx + 1).toLowerCase() : "";
  if (ext !== "ini" && ext !== "conf") {
    return { valid: false, error: "Extensão inválida: selecione um arquivo .ini ou .conf." };
  }

  if (expectedFileName && baseName.toLowerCase() !== expectedFileName.toLowerCase()) {
    return {
      valid: false,
      error: `Arquivo incompatível: esperado '${expectedFileName}', recebido '${baseName}'.`,
    };
  }

  return { valid: true };
}

export function filterVerifiedOptimizations(
  items: VerifiedOptimizationDef[],
  category: "all" | VerifiedOptimizationCategory,
  query: string
): VerifiedOptimizationDef[] {
  const tokens = normalizeSearch(query).split(/\s+/).filter(Boolean);
  return items.filter((item) => {
    if (category !== "all" && item.category !== category) {
      return false;
    }
    if (tokens.length === 0) {
      return true;
    }
    const haystack = normalizeSearch(
      [
        item.name,
        item.subCategory,
        item.expectedFileName ?? "",
        item.objectiveGain,
        item.noLossRationale,
        item.sourceName,
        item.guardrails,
        item.mechanism.join(" "),
      ].join(" ")
    );
    return tokens.every((token) => haystack.includes(token));
  });
}
