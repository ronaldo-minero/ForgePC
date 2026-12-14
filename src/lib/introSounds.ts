/**
 * Sons da abertura: "núcleo de energia ligando" (cinematic boot), sintetizados na hora com
 * Web Audio (zero arquivos de áudio). Nada metálico: é tudo tonal, grave e com ambiência.
 *  - brand:    tensão subindo (sub-grave + pad abrindo o filtro + sopro invertido) →
 *              no impacto, boom grave longo + acorde largo de sintetizador + brilhos agudos subindo.
 *  - uptodate: duas notas suaves (quinta), tipo "confirmado".
 *  - welcome:  acorde maior abrindo devagar, quente, com reverb.
 */
export type IntroSoundStage = "brand" | "uptodate" | "welcome";

const NOTE = (midi: number) => 440 * Math.pow(2, (midi - 69) / 12);

function noiseBuffer(ctx: AudioContext, seconds: number): AudioBuffer {
  const buf = ctx.createBuffer(1, Math.max(1, Math.floor(ctx.sampleRate * seconds)), ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  return buf;
}

/** Resposta de sala gerada (ruído estéreo decaindo): reverb sem arquivo. */
function reverbImpulse(ctx: AudioContext, seconds: number, decay: number): AudioBuffer {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const data = buf.getChannelData(ch);
    for (let i = 0; i < len; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
    }
  }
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

    // Cadeia: dry + envio para reverb → compressor → saída
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -18;
    comp.knee.value = 12;
    comp.ratio.value = 3.5;
    comp.attack.value = 0.004;
    comp.release.value = 0.25;
    comp.connect(ctx.destination);

    const master = ctx.createGain();
    master.gain.value = 0.85;
    master.connect(comp);

    const reverb = ctx.createConvolver();
    reverb.buffer = reverbImpulse(ctx, 2.8, 2.6);
    const wet = ctx.createGain();
    wet.gain.value = 0.55;
    reverb.connect(wet);
    wet.connect(master);

    const now = ctx.currentTime;
    const noise = noiseBuffer(ctx, 3);

    /** Liga um nó ao master (seco) e ao reverb (molhado). */
    const route = (node: AudioNode, send: number, pan = 0) => {
      const p = ctx.createStereoPanner();
      p.pan.value = pan;
      node.connect(p);
      p.connect(master);
      if (send > 0) {
        const s = ctx.createGain();
        s.gain.value = send;
        p.connect(s);
        s.connect(reverb);
      }
    };

    /** Voz de sintetizador: 2 serras desafinadas + seno, filtro passa-baixa com envelope. */
    const synthVoice = (
      t: number,
      freq: number,
      level: number,
      opts: { attack: number; decay: number; cutoffFrom: number; cutoffTo: number; pan?: number; send?: number }
    ) => {
      const filter = ctx.createBiquadFilter();
      filter.type = "lowpass";
      filter.Q.value = 2.2;
      filter.frequency.setValueAtTime(opts.cutoffFrom, t);
      filter.frequency.exponentialRampToValueAtTime(opts.cutoffTo, t + opts.attack + opts.decay * 0.8);
      const amp = ctx.createGain();
      amp.gain.setValueAtTime(0.0001, t);
      amp.gain.exponentialRampToValueAtTime(level, t + opts.attack);
      amp.gain.exponentialRampToValueAtTime(0.0001, t + opts.attack + opts.decay);
      const end = t + opts.attack + opts.decay + 0.1;
      ([-9, 9] as const).forEach((cents) => {
        const o = ctx.createOscillator();
        o.type = "sawtooth";
        o.frequency.value = freq;
        o.detune.value = cents;
        const g = ctx.createGain();
        g.gain.value = 0.5;
        o.connect(g);
        g.connect(filter);
        o.start(t);
        o.stop(end);
      });
      const s = ctx.createOscillator();
      s.type = "sine";
      s.frequency.value = freq / 2;
      const sg = ctx.createGain();
      sg.gain.value = 0.6;
      s.connect(sg);
      sg.connect(filter);
      s.start(t);
      s.stop(end);
      filter.connect(amp);
      route(amp, opts.send ?? 0.6, opts.pan ?? 0);
    };

    /** Nota de "brilho": triângulo + seno uma oitava acima, ataque rápido, cauda longa no reverb. */
    const sparkle = (t: number, freq: number, level: number, pan: number, decay = 0.9) => {
      [
        { type: "triangle" as OscillatorType, mul: 1, g: 1 },
        { type: "sine" as OscillatorType, mul: 2, g: 0.35 },
      ].forEach((layer) => {
        const o = ctx.createOscillator();
        o.type = layer.type;
        o.frequency.value = freq * layer.mul;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(level * layer.g, t + 0.006);
        g.gain.exponentialRampToValueAtTime(0.0001, t + decay);
        o.connect(g);
        route(g, 0.9, pan);
        o.start(t);
        o.stop(t + decay + 0.05);
      });
    };

    let closeAfter = 2;

    if (stage === "brand") {
      const hit = now + strikeMs / 1000;
      const build = Math.max(0.25, strikeMs / 1000);

      // 1) Tensão: sub-grave crescendo e subindo de afinação
      const sub = ctx.createOscillator();
      sub.type = "sine";
      sub.frequency.setValueAtTime(NOTE(26), now); // D1
      sub.frequency.exponentialRampToValueAtTime(NOTE(38), hit); // D2
      const subG = ctx.createGain();
      subG.gain.setValueAtTime(0.0001, now);
      subG.gain.exponentialRampToValueAtTime(0.22, hit - 0.03);
      subG.gain.exponentialRampToValueAtTime(0.0001, hit + 0.02);
      sub.connect(subG);
      route(subG, 0);
      sub.start(now);
      sub.stop(hit + 0.05);

      // 2) Pad abrindo o filtro (Ré menor com nona) — o "carregando"
      [NOTE(50), NOTE(57), NOTE(64)].forEach((f, i) =>
        synthVoice(now, f, 0.05, {
          attack: build - 0.02,
          decay: 0.12,
          cutoffFrom: 180,
          cutoffTo: 2600,
          pan: (i - 1) * 0.5,
          send: 0.4,
        })
      );

      // 3) Sopro "invertido": ruído grave→agudo crescendo até o impacto
      const swell = ctx.createBufferSource();
      swell.buffer = noise;
      const swellF = ctx.createBiquadFilter();
      swellF.type = "lowpass";
      swellF.Q.value = 1.2;
      swellF.frequency.setValueAtTime(300, now);
      swellF.frequency.exponentialRampToValueAtTime(9000, hit);
      const swellG = ctx.createGain();
      swellG.gain.setValueAtTime(0.0001, now);
      swellG.gain.exponentialRampToValueAtTime(0.07, hit - 0.01);
      swellG.gain.exponentialRampToValueAtTime(0.0001, hit + 0.04);
      swell.connect(swellF);
      swellF.connect(swellG);
      route(swellG, 0.3);
      swell.start(now);
      swell.stop(hit + 0.1);

      // 4) IMPACTO — boom grave longo com "clique" de ataque
      const boom = ctx.createOscillator();
      boom.type = "sine";
      boom.frequency.setValueAtTime(NOTE(38) * 1.6, hit);
      boom.frequency.exponentialRampToValueAtTime(NOTE(26) * 1.05, hit + 0.9);
      const boomG = ctx.createGain();
      boomG.gain.setValueAtTime(0.0001, hit);
      boomG.gain.exponentialRampToValueAtTime(0.42, hit + 0.006);
      boomG.gain.exponentialRampToValueAtTime(0.0001, hit + 1.4);
      boom.connect(boomG);
      route(boomG, 0.25);
      boom.start(hit);
      boom.stop(hit + 1.5);

      const click = ctx.createBufferSource();
      click.buffer = noise;
      const clickF = ctx.createBiquadFilter();
      clickF.type = "lowpass";
      clickF.frequency.value = 2400;
      const clickG = ctx.createGain();
      clickG.gain.setValueAtTime(0.0001, hit);
      clickG.gain.exponentialRampToValueAtTime(0.28, hit + 0.002);
      clickG.gain.exponentialRampToValueAtTime(0.0001, hit + 0.07);
      click.connect(clickF);
      clickF.connect(clickG);
      route(clickG, 0.5);
      click.start(hit, Math.random());
      click.stop(hit + 0.1);

      // 5) Acorde largo no impacto (Ré menor 9, aberto em estéreo), filtro fechando devagar
      const chord = [NOTE(38), NOTE(45), NOTE(50), NOTE(53), NOTE(57), NOTE(64)];
      chord.forEach((f, i) =>
        synthVoice(hit, f, 0.055, {
          attack: 0.008,
          decay: 1.8,
          cutoffFrom: 5200,
          cutoffTo: 420,
          pan: ((i / (chord.length - 1)) * 2 - 1) * 0.75,
          send: 0.7,
        })
      );

      // 6) Brilhos subindo (arpejo agudo), alternando lados
      [NOTE(74), NOTE(77), NOTE(81), NOTE(86), NOTE(88)].forEach((f, i) =>
        sparkle(hit + 0.1 + i * 0.075, f, 0.035 - i * 0.004, i % 2 === 0 ? -0.6 : 0.6, 1.1)
      );

      closeAfter = strikeMs / 1000 + 4;
    } else if (stage === "uptodate") {
      // "Confirmado": quinta justa, suave
      sparkle(now + 0.02, NOTE(81), 0.13, -0.2, 0.7);
      sparkle(now + 0.14, NOTE(88), 0.11, 0.2, 0.9);
      closeAfter = 3;
    } else {
      // Boas-vindas: Ré maior abrindo devagar (resolve o Ré menor da abertura)
      [NOTE(50), NOTE(57), NOTE(62), NOTE(66), NOTE(69)].forEach((f, i) =>
        synthVoice(now + 0.02, f, 0.07, {
          attack: 0.45,
          decay: 2.1,
          cutoffFrom: 400,
          cutoffTo: 1800,
          pan: (i - 2) * 0.3,
          send: 0.8,
        })
      );
      sparkle(now + 0.5, NOTE(81), 0.05, 0.4, 1.4);
      closeAfter = 5.5;
    }

    setTimeout(() => ctx.close().catch(() => {}), closeAfter * 1000);
  } catch {
    // Sem saída de áudio: ignora
  }
}
