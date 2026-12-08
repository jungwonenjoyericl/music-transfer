import { ArrowUpRight, Check, Pause, Play } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { Track } from "@/lib/types";

export interface PreviewPlayback {
  activeEmbed?: string;
  startAudio: (audio: HTMLAudioElement) => void;
  toggleEmbed: (id: string) => void;
}

export function durationLabel(durationMs: number | null): string {
  if (durationMs === null) return "";
  const seconds = Math.round(durationMs / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

export function candidateDetails(track: Track): string {
  return [track.album, durationLabel(track.durationMs)].filter(Boolean).join(" · ");
}

export function CandidatePreview({
  track,
  scope,
  targetName,
  playback,
  selected,
  locked,
  onChoose,
}: {
  track: Track;
  scope: string;
  targetName: string;
  playback: PreviewPlayback;
  selected: boolean;
  locked: boolean;
  onChoose: () => void;
}) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [audioFailed, setAudioFailed] = useState(false);
  const playbackId = `${scope}-${track.id}`;
  const trackName = `${track.title} – ${track.artist}`;
  const details = candidateDetails(track);
  const hasClip = Boolean(track.previewUrl && !audioFailed);
  const spotifyId = /^https:\/\/open\.spotify\.com\/track\/([A-Za-z0-9]{22})$/.exec(track.providerUrl ?? "")?.[1];
  const showEmbed = !hasClip && Boolean(spotifyId);
  const embedOpen = playback.activeEmbed === playbackId;

  useEffect(() => {
    const audio = audioRef.current;
    return () => audio?.pause();
  }, []);

  function toggleAudio() {
    const audio = audioRef.current;
    if (!audio) return;
    if (!audio.paused) {
      audio.pause();
      return;
    }

    playback.startAudio(audio);
    void audio.play().catch((error: unknown) => {
      if (!(error instanceof DOMException) || error.name !== "AbortError") setAudioFailed(true);
    });
  }

  return (
    <div className="candidate-preview">
      <div className="candidate-info">
        <strong>{trackName}</strong>
        {details && <span>{details}</span>}
      </div>
      {track.previewUrl && (
        <audio
          ref={audioRef}
          src={track.previewUrl}
          preload="none"
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onEnded={() => setPlaying(false)}
          onError={() => setAudioFailed(true)}
        />
      )}
      <div className="candidate-actions">
        {hasClip && (
          <button
            type="button"
            className="button button-outline"
            aria-label={`${playing ? "Pausa" : "Spela"} förhandsklipp av ${trackName}`}
            onClick={toggleAudio}
          >
            {playing ? <Pause size={15} aria-hidden="true" /> : <Play size={15} aria-hidden="true" />}
            {playing ? "Pausa" : "Spela klipp"}
          </button>
        )}
        {showEmbed && (
          <button
            type="button"
            className="button button-outline"
            aria-expanded={embedOpen}
            onClick={() => playback.toggleEmbed(playbackId)}
          >
            {embedOpen ? <Pause size={15} aria-hidden="true" /> : <Play size={15} aria-hidden="true" />}
            {embedOpen ? "Stäng Spotify-spelaren" : "Lyssna i Spotify-spelaren"}
          </button>
        )}
        {selected ? (
          <span className="candidate-selected"><Check size={15} aria-hidden="true" /> Vald till spellistan</span>
        ) : (
          <button type="button" className="button button-accent" disabled={locked} onClick={onChoose}>
            Välj till spellistan
          </button>
        )}
        {track.providerUrl && (
          <a className="text-button candidate-link" href={track.providerUrl} target="_blank" rel="noreferrer">
            Öppna i {targetName} <ArrowUpRight size={13} aria-hidden="true" />
          </a>
        )}
      </div>
      {!hasClip && !showEmbed && (
        <p className="candidate-note" role={audioFailed ? "status" : undefined}>
          {audioFailed ? "Klippet gick inte att spela." : "Inget förhandsklipp tillgängligt."}
        </p>
      )}
      {showEmbed && embedOpen && (
        <iframe
          className="candidate-embed"
          src={`https://open.spotify.com/embed/track/${spotifyId}`}
          title={`Spotify-spelare för ${trackName}`}
          allow="autoplay; encrypted-media"
        />
      )}
    </div>
  );
}
