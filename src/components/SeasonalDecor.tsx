import { useEffect, useRef } from 'react';
import { Snowflake } from 'lucide-react';

export function WelcomeSplashOverlay({ visible }: { visible: boolean }) {
  return (
    <div
      className={`fixed inset-0 z-[70] flex flex-col items-center justify-center bg-background/70 backdrop-blur-xl transition-all duration-500 ${
        visible ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
      }`}
      aria-hidden={!visible}
    >
      {/* Subtle icy ambient glow */}
      <div className="pointer-events-none absolute h-64 w-64 rounded-full bg-primary/15 blur-3xl" />

      <div className="relative flex flex-col items-center px-6 text-center">
        {/* Modern rotating orbital ring around logo */}
        <div className="relative flex h-24 w-24 items-center justify-center">
          <div className="splash-orbit-ring absolute inset-0 rounded-full" />
          <div className="splash-orbit-ring-reverse absolute inset-1.5 rounded-full" />
          <div className="relative flex h-16 w-16 items-center justify-center rounded-2xl bg-card shadow-lg border border-border/80">
            <img src="/icons/icon.svg" alt="Đập hụt" className="h-11 w-11 rounded-xl" />
          </div>
        </div>

        <p className="mt-5 text-xs font-semibold uppercase tracking-[0.2em] text-primary">
          CLB Cầu Lông
        </p>
        <h2 className="mt-1.5 text-xl font-extrabold tracking-tight text-foreground sm:text-2xl">
          Chào mừng bạn đến với <span className="text-primary">Đập hụt</span>
        </h2>
        <p className="mt-1.5 flex items-center gap-1.5 text-xs text-muted-foreground">
          <Snowflake className="h-3.5 w-3.5 text-sky-500 animate-spin" style={{ animationDuration: '6s' }} />
          <span>Đang đồng bộ dữ liệu quỹ...</span>
        </p>
      </div>
    </div>
  );
}

export function NoelSnowfall({ enabled }: { enabled: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (!enabled) return;
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduced) return;

    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let width = (canvas.width = window.innerWidth);
    let height = (canvas.height = window.innerHeight);

    const onResize = () => {
      width = canvas.width = window.innerWidth;
      height = canvas.height = window.innerHeight;
    };
    window.addEventListener('resize', onResize);

    const count = width < 640 ? 28 : 48;
    const flakes = Array.from({ length: count }, () => ({
      x: Math.random() * width,
      y: Math.random() * height,
      r: 1.4 + Math.random() * 2.6,
      vy: 0.45 + Math.random() * 0.85,
      vx: -0.25 + Math.random() * 0.5,
      alpha: 0.35 + Math.random() * 0.45,
      phase: Math.random() * Math.PI * 2,
    }));

    const tick = () => {
      ctx.clearRect(0, 0, width, height);
      const isDark = document.documentElement.classList.contains('dark');
      for (const f of flakes) {
        f.phase += 0.015;
        f.y += f.vy;
        f.x += f.vx + Math.sin(f.phase) * 0.28;

        if (f.y > height + 6) {
          f.y = -6;
          f.x = Math.random() * width;
        }
        if (f.x > width + 6) f.x = -6;
        if (f.x < -6) f.x = width + 6;

        ctx.beginPath();
        ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
        ctx.fillStyle = isDark
          ? `rgba(224, 242, 254, ${f.alpha})`
          : `rgba(147, 197, 253, ${Math.min(0.85, f.alpha + 0.15)})`;
        ctx.fill();
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', onResize);
    };
  }, [enabled]);

  if (!enabled) return null;

  return (
    <>
      {/* Frosted ice shimmer bar at very top of screen */}
      <div
        className="pointer-events-none fixed top-0 right-0 left-0 z-50 h-1 bg-gradient-to-r from-sky-300/70 via-white/90 to-sky-400/70 dark:from-sky-500/40 dark:via-sky-200/60 dark:to-sky-500/40"
        aria-hidden="true"
      />
      {/* Gentle 60fps Snowfall */}
      <canvas
        ref={canvasRef}
        className="pointer-events-none fixed inset-0 z-40 h-full w-full"
        aria-hidden="true"
      />
    </>
  );
}
