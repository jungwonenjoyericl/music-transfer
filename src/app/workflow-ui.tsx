import Image from "next/image";
import Link from "next/link";
import { ArrowRight, AudioLines, Check, CirclePlay, Cloud, Disc3, Headphones, History, Link2, ListMusic, Music, RefreshCw, Send, UsersRound } from "lucide-react";
import { directions, type Provider, type TransferDirection } from "@/lib/direction";
import type { SourcePlaylist } from "@/lib/workflow-types";

export function WorkflowHeader({ active, demo }: { active: "playlists" | "albums" | "artists" | "history" | "sync"; demo?: boolean }) {
  return (
    <header className="topbar">
      <div className="shell topbar-inner">
        <Link className="wordmark" href="/">
          <span className="wordmark-icon" aria-hidden="true"><AudioLines size={21} strokeWidth={2.6} /></span>
          MusicTransfer
        </Link>
        <nav className="workflow-tabs" aria-label="Typ av överföring">
          <Link href="/" aria-current={active === "playlists" ? "page" : undefined}><ListMusic size={15} aria-hidden="true" /> Spellistor</Link>
          <Link href="/albums" aria-current={active === "albums" ? "page" : undefined}><Disc3 size={15} aria-hidden="true" /> Album</Link>
          <Link href="/artists" aria-current={active === "artists" ? "page" : undefined}><UsersRound size={15} aria-hidden="true" /> Följda artister</Link>
          <Link href="/history" aria-current={active === "history" ? "page" : undefined}><History size={15} aria-hidden="true" /> Historik</Link>
          <Link href="/sync" aria-current={active === "sync" ? "page" : undefined}><RefreshCw size={15} aria-hidden="true" /> Synk</Link>
        </nav>
        {demo && <div className="demo-badge"><i aria-hidden="true" /> Demoläge</div>}
      </div>
    </header>
  );
}

export function ServiceIcon({ provider }: { provider: Provider }) {
  if (provider === "apple") {
    return <span className="service-icon apple-icon" aria-hidden="true"><Music size={19} strokeWidth={2.5} /></span>;
  }
  if (provider === "soundcloud") {
    return <span className="service-icon soundcloud-icon" aria-hidden="true"><Cloud size={21} strokeWidth={2.5} /></span>;
  }
  if (provider === "youtube") {
    return <span className="service-icon youtube-icon" aria-hidden="true"><CirclePlay size={22} strokeWidth={2.4} /></span>;
  }
  return (
    <span className="service-icon spotify-icon" aria-hidden="true">
      <span className="spotify-mark"><i /><i /><i /></span>
    </span>
  );
}

export function ProviderRoute({ direction, targetOnly }: { direction: TransferDirection; targetOnly?: boolean }) {
  const { source, target, sourceName, targetName } = directions[direction];
  return (
    <div className="provider-route" role="group" aria-label={`Från ${targetOnly ? "CSV-fil" : sourceName} till ${targetName}`}>
      <span>{targetOnly ? "CSV-fil" : <><ServiceIcon provider={source} /> {sourceName}</>}</span>
      <ArrowRight size={16} aria-hidden="true" />
      <span><ServiceIcon provider={target} /> {targetName}</span>
    </div>
  );
}

export function PlaylistCover({ playlist }: { playlist: SourcePlaylist }) {
  const artworkUrl = playlist.artworkUrl;
  return (
    <span className="playlist-cover" aria-hidden="true">
      <Disc3 size={24} strokeWidth={1.6} />
      {artworkUrl?.startsWith("https://") && (
        <Image
          key={artworkUrl}
          src={artworkUrl}
          width={56}
          height={56}
          alt=""
          unoptimized
          onError={(event) => { event.currentTarget.hidden = true; }}
        />
      )}
    </span>
  );
}

const steps = [
  { title: "Anslutningar", id: "connections", Icon: Link2 },
  { title: "Spellista", id: "playlist", Icon: ListMusic },
  { title: "Granska", id: "review", Icon: Headphones },
  { title: "Kopiera", id: "transfer", Icon: Send },
] as const;

export function WorkflowSteps({ active, hasPreview }: { active: number; hasPreview: boolean }) {
  return (
    <nav className="workflow-nav" aria-label="Överföringens steg">
      <ol>
        {steps.map(({ title, id, Icon }, index) => {
          const current = index === active;
          const isComplete = index < active;
          const canNavigate = id !== "review" || hasPreview;
          const content = <><span className="workflow-icon" aria-hidden="true">{isComplete ? <Check size={16} /> : <Icon size={16} />}</span>{title}</>;
          return (
            <li key={id}>
              {canNavigate ? (
                <a href={`#${id}`} aria-current={current ? "step" : undefined} data-complete={isComplete}>{content}</a>
              ) : <span className="workflow-pending">{content}</span>}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
