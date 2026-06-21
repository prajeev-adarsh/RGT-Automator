import { Link, useLocation } from "wouter";
import { Music, Layers, Settings2 } from "lucide-react";
import { cn } from "@/lib/utils";

const TABS = [
  { href: "/", label: "Song → Bank", icon: Music, match: (loc: string) => loc === "/" },
  {
    href: "/editor",
    label: "Bank Editor",
    icon: Layers,
    match: (loc: string) => loc.startsWith("/editor"),
  },
];

export function ModeNav() {
  const [location] = useLocation();
  return (
    <div className="w-full border-b border-border/50 bg-background/80 backdrop-blur sticky top-0 z-50">
      <div className="max-w-6xl mx-auto px-4 md:px-8 h-12 flex items-center gap-3">
        <div className="flex items-center gap-2 mr-auto min-w-0">
          <div className="w-7 h-7 rounded bg-primary/10 border border-primary/30 flex items-center justify-center shrink-0">
            <Settings2 className="w-4 h-4 text-primary" />
          </div>
          <span className="font-mono text-xs tracking-wider text-muted-foreground truncate hidden sm:inline">
            RGT-AUTOMATOR
          </span>
        </div>
        <div
          className="inline-flex items-center rounded-md border border-border bg-secondary/40 p-0.5"
          role="tablist"
          aria-label="App mode"
        >
          {TABS.map((tab) => {
            const active = tab.match(location);
            const Icon = tab.icon;
            return (
              <Link
                key={tab.href}
                href={tab.href}
                role="tab"
                aria-selected={active}
                data-testid={`mode-${tab.href === "/" ? "song" : "editor"}`}
                className={cn(
                  "flex items-center gap-1.5 rounded px-2.5 md:px-3 py-1.5 text-xs font-mono font-medium transition-colors",
                  active
                    ? "bg-primary/20 text-primary"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                <Icon className="w-3.5 h-3.5" />
                {tab.label}
              </Link>
            );
          })}
        </div>
      </div>
    </div>
  );
}
