import type { HTMLAttributes, MouseEvent } from "react";

interface SpotlightCardProps extends HTMLAttributes<HTMLDivElement> {
  active?: boolean;
}

export function SpotlightCard({
  active = false,
  className = "",
  onMouseMove,
  children,
  ...rest
}: SpotlightCardProps) {
  const handleMove = (e: MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    e.currentTarget.style.setProperty("--mx", `${e.clientX - rect.left}px`);
    e.currentTarget.style.setProperty("--my", `${e.clientY - rect.top}px`);
    onMouseMove?.(e);
  };

  return (
    <div
      onMouseMove={handleMove}
      className={`mono-card ${
        active ? "!border-white/45 !bg-[#151518]" : ""
      } ${className}`}
      {...rest}
    >
      {children}
    </div>
  );
}
