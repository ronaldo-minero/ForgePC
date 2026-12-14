import { useEffect, useRef } from "react";

interface ForgeSparksProps {
  /** Elemento cujo centro é o ponto de impacto (o emblema). */
  targetRef: React.RefObject<HTMLElement | null>;
  /** Momento do impacto em ms desde a montagem. */
  strikeAt: number;
}

type Particle = {
  x: number;
  y: number;
  px: number;
  py: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  warm: number; // 0 = branco, 1 = âmbar de forja
  kind: "converge" | "burst" | "ember";
  // converge
  sx?: number;
  sy?: number;
  delay?: number;
};

const rand = (a: number, b: number) => a + Math.random() * (b - a);

/**
 * Canvas de partículas da abertura: faíscas convergem para o emblema, explodem no impacto
 * do raio e deixam brasas subindo. Leve (um único canvas, ~250 partículas, para sozinho em ~4s).
 */
export function ForgeSparks({ targetRef, strikeAt }: ForgeSparksProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    let w = 0;
    let h = 0;
    const resize = () => {
      w = window.innerWidth;
      h = window.innerHeight;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener("resize", resize);

    const center = () => {
      const el = targetRef.current;
      if (!el) return { cx: w / 2, cy: h / 2 };
      const r = el.getBoundingClientRect();
      return { cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
    };

    const particles: Particle[] = [];
    const convergeTime = strikeAt * 0.92;

    // Fase 1: faíscas vindas de todos os lados
    for (let i = 0; i < 64; i++) {
      const ang = rand(0, Math.PI * 2);
      const dist = rand(Math.max(w, h) * 0.32, Math.max(w, h) * 0.62);
      particles.push({
        x: 0,
        y: 0,
        px: 0,
        py: 0,
        vx: Math.cos(ang) * dist,
        vy: Math.sin(ang) * dist,
        sx: Math.cos(ang) * dist,
        sy: Math.sin(ang) * dist,
        delay: rand(0, convergeTime * 0.45),
        life: 0,
        maxLife: 1,
        size: rand(0.6, 1.5),
        warm: Math.random() < 0.3 ? 1 : 0,
        kind: "converge",
      });
    }

    let burstDone = false;
    const spawnBurst = () => {
      burstDone = true;
      for (let i = 0; i < 150; i++) {
        const ang = rand(0, Math.PI * 2);
        const speed = Math.pow(Math.random(), 0.6) * rand(5, 17);
        particles.push({
          x: 0,
          y: 0,
          px: 0,
          py: 0,
          vx: Math.cos(ang) * speed,
          vy: Math.sin(ang) * speed - rand(0, 2.5),
          life: 0,
          maxLife: rand(40, 105),
          size: rand(0.7, 2),
          warm: Math.random() < 0.55 ? 1 : 0,
          kind: "burst",
        });
      }
      for (let i = 0; i < 46; i++) {
        particles.push({
          x: rand(-60, 60),
          y: rand(-20, 40),
          px: 0,
          py: 0,
          vx: rand(-0.35, 0.35),
          vy: rand(-1.1, -0.3),
          life: -rand(0, 30),
          maxLife: rand(110, 200),
          size: rand(0.8, 1.9),
          warm: Math.random() < 0.7 ? 1 : 0,
          kind: "ember",
        });
      }
    };

    const color = (warm: number, alpha: number) =>
      warm > 0.5 ? `rgba(255, 214, 160, ${alpha})` : `rgba(255, 255, 255, ${alpha})`;

    const start = performance.now();
    let last = start;
    let raf = 0;

    const tick = (now: number) => {
      const t = now - start;
      const step = Math.min(2.5, (now - last) / 16.667); // normaliza para 60 fps
      last = now;
      const { cx, cy } = center();

      ctx.clearRect(0, 0, w, h);
      ctx.globalCompositeOperation = "lighter";

      if (!burstDone && t >= strikeAt) spawnBurst();

      for (let i = particles.length - 1; i >= 0; i--) {
        const p = particles[i];

        if (p.kind === "converge") {
          const local = (t - (p.delay ?? 0)) / (convergeTime - (p.delay ?? 0));
          if (local <= 0) continue;
          if (local >= 1) {
            particles.splice(i, 1);
            continue;
          }
          const e = local * local * local; // acelera chegando no centro
          const nx = cx + (p.sx ?? 0) * (1 - e);
          const ny = cy + (p.sy ?? 0) * (1 - e);
          const tail = 0.06 + e * 0.12;
          const tx = cx + (p.sx ?? 0) * (1 - Math.max(0, e - tail));
          const ty = cy + (p.sy ?? 0) * (1 - Math.max(0, e - tail));
          const a = Math.min(1, local * 2.2) * 0.85;
          ctx.strokeStyle = color(p.warm, a);
          ctx.lineWidth = p.size;
          ctx.beginPath();
          ctx.moveTo(tx, ty);
          ctx.lineTo(nx, ny);
          ctx.stroke();
          continue;
        }

        p.life += step;
        if (p.life < 0) continue;
        if (p.life > p.maxLife) {
          particles.splice(i, 1);
          continue;
        }
        p.px = p.x;
        p.py = p.y;

        if (p.kind === "burst") {
          p.vx *= Math.pow(0.968, step);
          p.vy = p.vy * Math.pow(0.968, step) + 0.2 * step;
          p.x += p.vx * step;
          p.y += p.vy * step;
          const fade = 1 - p.life / p.maxLife;
          ctx.strokeStyle = color(p.warm, fade * 0.95);
          ctx.lineWidth = p.size * (0.5 + fade * 0.7);
          ctx.beginPath();
          ctx.moveTo(cx + p.x - p.vx * 1.6, cy + p.y - p.vy * 1.6);
          ctx.lineTo(cx + p.x, cy + p.y);
          ctx.stroke();
        } else {
          p.x += (p.vx + Math.sin((t + i * 97) / 380) * 0.25) * step;
          p.y += p.vy * step;
          const k = p.life / p.maxLife;
          const a = (k < 0.15 ? k / 0.15 : 1 - (k - 0.15) / 0.85) * 0.7;
          ctx.fillStyle = color(p.warm, a);
          ctx.beginPath();
          ctx.arc(cx + p.x, cy + p.y, p.size, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      ctx.globalCompositeOperation = "source-over";
      if (burstDone && particles.length === 0) {
        ctx.clearRect(0, 0, w, h);
        return;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
    };
  }, [targetRef, strikeAt]);

  return <canvas ref={canvasRef} className="pointer-events-none fixed inset-0 z-[5]" aria-hidden="true" />;
}
