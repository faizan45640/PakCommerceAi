import { cn } from "@/lib/utils";

/** "Level 1 · Always on" marker that orders the three sync rules on the Rules tab. */
export function LevelTag({ level, label, className }: { level: 1 | 2 | 3; label: string; className?: string }) {
  return (
    <p
      className={cn(
        "w-fit rounded-full border px-2 py-0.5 font-medium text-[10px] uppercase tracking-wide",
        level === 1 ? "border-emerald-600/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" : "text-muted-foreground",
        className,
      )}
    >
      Level {level} · {label}
    </p>
  );
}
