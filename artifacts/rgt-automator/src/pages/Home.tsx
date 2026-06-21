import { Link } from "wouter";
import {
  Music,
  Layers,
  ArrowRight,
  AudioWaveform,
  Sparkles,
  type LucideIcon,
} from "lucide-react";
import { PianoKeys } from "@/components/PianoKeys";

interface ChoiceCardProps {
  href: string;
  icon: LucideIcon;
  eyebrow: string;
  title: string;
  description: string;
  bullets: string[];
  cta: string;
  testId: string;
}

function ChoiceCard({
  href,
  icon: Icon,
  eyebrow,
  title,
  description,
  bullets,
  cta,
  testId,
}: ChoiceCardProps) {
  return (
    <Link
      href={href}
      data-testid={testId}
      className="group relative flex flex-col overflow-hidden rounded-2xl border border-border bg-card p-6 md:p-8 shadow-sm transition-all duration-200 hover:-translate-y-1 hover:border-primary/40 hover:shadow-xl"
    >
      <div className="pointer-events-none absolute -right-8 -top-8 h-32 w-32 rounded-full bg-primary/10 opacity-0 blur-2xl transition-opacity duration-300 group-hover:opacity-100" />
      <AudioWaveform className="pointer-events-none absolute right-5 top-6 h-20 w-20 text-primary/[0.06]" />

      <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-primary/20 bg-gradient-to-br from-primary/15 to-primary/5 text-primary">
        <Icon className="h-6 w-6" />
      </div>

      <p className="mt-5 font-mono text-[11px] uppercase tracking-wider text-muted-foreground">
        {eyebrow}
      </p>
      <h2 className="mt-1 text-2xl font-bold tracking-tight text-foreground">
        {title}
      </h2>
      <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
        {description}
      </p>

      <ul className="mt-5 space-y-2">
        {bullets.map((b) => (
          <li
            key={b}
            className="flex items-center gap-2.5 text-sm text-foreground/80"
          >
            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-primary" />
            {b}
          </li>
        ))}
      </ul>

      <span className="mt-7 inline-flex items-center gap-2 text-sm font-semibold text-primary">
        {cta}
        <ArrowRight className="h-4 w-4 transition-transform duration-200 group-hover:translate-x-1" />
      </span>
    </Link>
  );
}

export default function Home() {
  return (
    <div className="relative w-full">
      <section className="relative overflow-hidden hero-surface">
        <div className="mx-auto max-w-5xl px-4 pb-12 pt-16 text-center md:px-8 md:pt-24">
          <span className="inline-flex items-center gap-2 rounded-full border border-primary/20 bg-primary/5 px-3 py-1 font-mono text-[11px] uppercase tracking-wider text-primary">
            <Sparkles className="h-3.5 w-3.5" />
            Yamaha PSR-SX900 toolkit
          </span>
          <h1 className="mt-6 text-4xl font-bold tracking-tight text-foreground md:text-6xl">
            Build keyboard registrations
            <br className="hidden md:block" /> the easy way
          </h1>
          <p className="mx-auto mt-5 max-w-2xl text-base leading-relaxed text-muted-foreground md:text-lg">
            Turn a song into a ready-to-play Registration Bank, or open the banks
            you already have to audition, swap and combine voices. Pick how you
            want to start.
          </p>
        </div>
        <PianoKeys className="h-12 border-t border-slate-900/10 md:h-16" />
      </section>

      <section className="mx-auto -mt-6 grid max-w-5xl grid-cols-1 gap-5 px-4 pb-12 md:-mt-8 md:grid-cols-2 md:gap-6 md:px-8">
        <ChoiceCard
          href="/song"
          icon={Music}
          eyebrow="Start from a song"
          title="Song → Bank"
          description="Upload a backing track or reference audio. We read its tempo, key and sections, then build matching registration buttons you can fine-tune and export."
          bullets={[
            "Reads tempo, key & sections",
            "Suggests styles & voices",
            "Exports a real .rgt file",
          ]}
          cta="Upload a song"
          testId="home-choice-song"
        />
        <ChoiceCard
          href="/editor"
          icon={Layers}
          eyebrow="Start from your banks"
          title="Bank Editor"
          description="Open one or more .rgt banks from your keyboard, audition every voice, then swap and combine them into a brand-new bank."
          bullets={[
            "Inspect every slot & voice",
            "Swap voices across banks",
            "Compose & export a new bank",
          ]}
          cta="Open the editor"
          testId="home-choice-editor"
        />
      </section>

      <p className="mx-auto max-w-5xl px-4 pb-16 text-center text-xs text-muted-foreground md:px-8">
        In-app voice previews are General-MIDI approximations to help you choose —
        exported banks load the real voices on your PSR-SX900.
      </p>
    </div>
  );
}
