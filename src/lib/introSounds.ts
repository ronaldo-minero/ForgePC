/**
 * Sons da abertura com tema de forja, sintetizados na hora com Web Audio (zero arquivos de áudio).
 *  - brand:    "whoosh" subindo + estalos elétricos → impacto de bigorna (parciais inarmônicos),
 *              grave seco e chiado de metal quente resfriando.
 *  - uptodate: dois tiques metálicos curtos (FM).
 *  - welcome:  ressoar grave de metal, suave.
 */
export type IntroSoundStage = "brand" | "uptodate" | "welcome";

function noiseBuffer(ctx: AudioContext, seconds: number): AudioBuffer {
  const buf = ctx.createBuffer(1, Math.max(1, Math.floor(ctx.sampleRate * seconds)), ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  return buf;
}

export function playIntroSound(stage: IntroSoundStage, strikeMs = 950) {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    if (ctx.state === "suspended") ctx.resume().catch(() => {});

    // Compressor dá "punch" e evita picos no impacto
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16;
    comp.knee.value = 10;
    comp.ratio.value = 4;
    comp.attack.value = 0.002;
    comp.release.value = 0.18;
    const master = ctx.createGain();
    master.gain.value = 0.9;
    master.connect(comp);
    comp.connect(ctx.destination);

    const now = ctx.currentTime;
    const noise = noiseBuffer(ctx, 2);

    /** Ruído filtrado com envelope. */
    const noiseHit = (
      t: number,
      dur: number,
      peak: number,
      filter: BiquadFilterType,
      freq: number,
      q = 0.8,
      attack = 0.003
    ) => {
      const src = ctx.createBufferSource();
      src.buffer = noise;
      const f = ctx.createBiquadFilter();
      f.type = filter;
      f.frequency.value = freq;
      f.Q.value = q;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(peak, t + attack);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      src.connect(f);
      f.connect(g);
      g.connect(master);
      src.start(t, Math.random() * 1.2);
      src.stop(t + dur + 0.05);
      return f;
    };

    /** Metal percutido: parciais inarmônicos com decaimentos diferentes (som de barra/bigorna). */
    const metal = (t: number, f0: number, level: number, attack = 0.002, decayScale = 1) => {
      const partials = [
        { r: 1, g: 1, d: 1.5 },
        { r: 2.76, g: 0.55, d: 0.95 },
        { r: 5.4, g: 0.32, d: 0.55 },
        { r: 8.93, g: 0.16, d: 0.32 },
        { r: 13.34, g: 0.08, d: 0.18 },
      ];
      partials.forEach((p, i) => {
        const osc = ctx.createOscillator();
        osc.type = "sine";
        osc.frequency.value = f0 * p.r;
        const g = ctx.createGain();
        const peak = level * p.g;
        const d = p.d * decayScale;
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(peak, t + attack);
        g.gain.exponentialRampToValueAtTime(0.0001, t + d);
        osc.connect(g);
        g.connect(master);
        osc.start(t);
        osc.stop(t + d + 0.05);
        // Batimento sutil no parcial grave: o metal "vibra"
        if (i === 0) {
          const beat = ctx.createOscillator();
          beat.frequency.value = f0 + 2.2;
          const bg = ctx.createGain();
          bg.gain.setValueAtTime(0.0001, t);
          bg.gain.exponentialRampToValueAtTime(peak * 0.45, t + attack);
          bg.gain.exponentialRampToValueAtTime(0.0001, t + d);
          beat.connect(bg);
          bg.connect(master);
          beat.start(t);
          beat.stop(t + d + 0.05);
        }
      });
    };

    /** Tique metálico FM curto. */
    const fmTick = (t: number, freq: number, level: number) => {
      const car = ctx.createOscillator();
      const mod = ctx.createOscillator();
      const modGain = ctx.createGain();
      const g = ctx.createGain();
      car.frequency.value = freq;
      mod.frequency.value = freq * 3.51;
      modGain.gain.setValueAtTime(freq * 2.2, t);
      modGain.gain.exponentialRampToValueAtTime(1, t + 0.18);
      mod.connect(modGain);
      modGain.connect(car.frequency);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(level, t + 0.002);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.28);
      car.connect(g);
      g.connect(master);
      car.start(t);
      mod.start(t);
      car.stop(t + 0.32);
      mod.stop(t + 0.32);
    };

    let closeAfter = 1.4;

    if (stage === "brand") {
      const hit = now + strikeMs / 1000;
      const rise = Math.max(0.2, strikeMs / 1000 - 0.04);

      // Whoosh subindo enquanto as faíscas convergem
      const riser = ctx.createBufferSource();
      riser.buffer = noise;
      const bp = ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.Q.value = 5;
      bp.frequency.setValueAtTime(220, now);
      bp.frequency.exponentialRampToValueAtTime(4800, hit);
      const rg = ctx.createGain();
      rg.gain.setValueAtTime(0.0001, now);
      rg.gain.exponentialRampToValueAtTime(0.09, hit - 0.02);
      rg.gain.exponentialRampToValueAtTime(0.0001, hit + 0.03);
      riser.connect(bp);
      bp.connect(rg);
      rg.connect(master);
      riser.start(now);
      riser.stop(hit + 0.1);

      // Estalos elétricos, cada vez mais densos perto do impacto
      const crackles = Math.round(10 + rise * 12);
      for (let i = 0; i < crackles; i++) {
        const k = Math.pow(Math.random(), 0.45);
        noiseHit(now + k * rise, 0.012 + Math.random() * 0.02, 0.05 + Math.random() * 0.05, "highpass", 2500 + Math.random() * 3500);
      }

      // IMPACTO: transiente + grave seco + bigorna (duas camadas desafinadas) + chiado de resfriamento
      noiseHit(hit, 0.06, 0.32, "highpass", 1800);
      const sub = ctx.createOscillator();
      const sg = ctx.createGain();
      sub.type = "sine";
      sub.frequency.setValueAtTime(110, hit);
      sub.frequency.exponentialRampToValueAtTime(32, hit + 0.4);
      sg.gain.setValueAtTime(0.0001, hit);
      sg.gain.exponentialRampToValueAtTime(0.35, hit + 0.008);
      sg.gain.exponentialRampToValueAtTime(0.0001, hit + 0.5);
      sub.connect(sg);
      sg.connect(master);
      sub.start(hit);
      sub.stop(hit + 0.55);

      metal(hit, 311, 0.085);
      metal(hit + 0.004, 467, 0.04, 0.002, 0.7);

      // Chiado de metal quente na água (vapor), descendo de brilho
      const hiss = noiseHit(hit + 0.05, 1.3, 0.035, "highpass", 4200, 0.6, 0.08);
      hiss.frequency.exponentialRampToValueAtTime(1800, hit + 1.3);

      // Ecos metálicos de faíscas caindo
      for (let i = 0; i < 5; i++) {
        fmTick(hit + 0.18 + i * 0.09 + Math.random() * 0.05, 1800 + Math.random() * 1600, 0.012);
      }
      closeAfter = strikeMs / 1000 + 1.9;
    } else if (stage === "uptodate") {
      fmTick(now + 0.02, 988, 0.05);
      fmTick(now + 0.13, 1480, 0.04);
      noiseHit(now + 0.02, 0.05, 0.03, "bandpass", 6000, 2);
    } else {
      // Ressoar grave de metal com ataque lento (como uma placa vibrando)
      metal(now + 0.02, 147, 0.04, 0.09, 1.6);
      noiseHit(now + 0.05, 0.9, 0.012, "highpass", 5000, 0.6, 0.2);
      closeAfter = 2.8;
    }

    setTimeout(() => ctx.close().catch(() => {}), closeAfter * 1000);
  } catch {
    // Sem saída de áudio: ignora
  }
}
