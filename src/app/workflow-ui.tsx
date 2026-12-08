import Image from "next/image";
import { ArrowRight, Check, Disc3, Headphones, Link2, ListMusic, Music, Send } from "lucide-react";
import { directions, type TransferDirection } from "@/lib/direction";
import type { SourcePlaylist } from "@/lib/workflow-types";

type Provider = (typeof directions)[TransferDirection]["source"];

export function ServiceIcon({ provider }: { provider: Provider }) {
  if (provider === "apple") {
    return <span className="service-icon apple-icon" aria-hidden="true"><Music size={19} strokeWidth={2.5} /></span>;
  }
  return (
    <span className="service-icon spotify-icon" aria-hidden="true">
      <span className="spotify-mark"><i /><i /><i /></span>
    </span>
  );
}

export function ProviderRoute({ direction }: { direction: TransferDirection }) {
  const { source, sourceName, targetName } = directions[direction];
  const target = source === "spotify" ? "apple" : "spotify";
  return (
    <div className="provider-route" role="group" aria-label={`Från ${sourceName} till ${targetName}`}>
      <span><ServiceIcon provider={source} /> {sourceName}</span>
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
