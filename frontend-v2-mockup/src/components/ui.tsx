import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import { cva, type VariantProps } from "class-variance-authority";
import { Sparkles } from "lucide-react";
import { useEffect, useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import { useStore } from "@/store";
import { ACTORS, CATALOG } from "@/mock/data";

export const cn = (...v: ClassValue[]) => twMerge(clsx(v));

const button = cva(
  "inline-flex items-center justify-center gap-1.5 rounded-lg text-[13px] font-medium transition-colors disabled:opacity-50 disabled:pointer-events-none cursor-pointer",
  {
    variants: {
      variant: {
        primary: "bg-brand text-on-accent hover:bg-brand/90",
        agent: "bg-agent text-on-accent hover:bg-agent/90",
        outline: "border border-line-strong bg-surface hover:bg-paper",
        ghost: "hover:bg-ink/[0.06] text-ink-2",
        danger: "text-err hover:bg-err/10",
      },
      size: { sm: "h-7 px-2.5", md: "h-8 px-3", icon: "h-8 w-8" },
    },
    defaultVariants: { variant: "outline", size: "md" },
  }
);

export function Button({
  className,
  variant,
  size,
  ...p
}: ButtonHTMLAttributes<HTMLButtonElement> & VariantProps<typeof button>) {
  return <button className={cn(button({ variant, size }), className)} {...p} />;
}

/** Humans are circles, agents are rounded squares with a sparkle: identity never relies on color alone. */
export function Avatar({ id, size = 24, ring }: { id: string; size?: number; ring?: boolean }) {
  const a = ACTORS[id];
  if (!a) return null;
  const agent = a.kind === "agent";
  return (
    <span
      title={a.name}
      className={cn(
        "inline-flex shrink-0 items-center justify-center font-semibold text-white select-none",
        agent ? "rounded-[30%]" : "rounded-full",
        ring && "ring-2 ring-surface"
      )}
      style={{ width: size, height: size, background: a.color, fontSize: size * 0.4 }}
    >
      {agent ? <Sparkles size={size * 0.55} strokeWidth={2.2} /> : a.initials}
    </span>
  );
}



/** Texera operator icon (PNG from the current frontend). Inverted in dark mode so black glyphs stay visible. */
export function OpImage({ type, size = 16, className }: { type: string; size?: number; className?: string }) {
  const icon = CATALOG[type]?.icon ?? "PythonUDFV2";
  return (
    <img
      src={`/operator_images/${icon}.png`}
      alt=""
      width={size}
      height={size}
      draggable={false}
      className={cn("shrink-0 object-contain select-none dark:[filter:invert(1)_hue-rotate(180deg)]", className)}
    />
  );
}

/** Small inline operator icon used in chips, lists and the catalog. */
export function OpIcon({ type, size = 14 }: { type: string; size?: number }) {
  return <OpImage type={type} size={size} />;
}

export function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="rounded border border-line-strong bg-paper px-1 font-mono text-[10px] text-ink-3">
      {children}
    </kbd>
  );
}


/** Resolves the theme preference (light / dark / system) to a boolean and keeps <html class="dark"> in sync. */
export function useIsDark() {
  const pref = useStore((s) => s.theme);
  const [sysDark, setSysDark] = useState(() => matchMedia("(prefers-color-scheme: dark)").matches);
  useEffect(() => {
    const mq = matchMedia("(prefers-color-scheme: dark)");
    const on = (e: MediaQueryListEvent) => setSysDark(e.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return pref === "dark" || (pref === "system" && sysDark);
}
