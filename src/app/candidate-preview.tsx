import { ArrowUpRight, Check, Pause, Play } from "lucide-react";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import type { Track } from "@/lib/types";

export interface PreviewPlayback {
  activeEmbed?: string;
  closeEmbed: (id: string) => void;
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

function getEmbed(track: Track) {
  const url = track.providerUrl;
  if (!url || track.embeddable === false) return;

  const spotifyId = /^https:\/\/open\.spotify\.com\/track\/([A-Za-z0-9]{22})$/.exec(url)?.[1];
  if (spotifyId) return { provider: "spotify", name: "Spotify", src: `https://open.spotify.com/embed/track/${spotifyId}` };

  const youtubeId = /^https:\/\/music\.youtube\.com\/watch\?v=([A-Za-z0-9_-]{11})$/.exec(url)?.[1];
  if (youtubeId) return { provider: "youtube", name: "YouTube", src: `https://www.youtube-nocookie.com/embed/${youtubeId}` };

  if (/^https:\/\/(?:www\.)?soundcloud\.com\/[^/?#]+\/[^/?#]+\/?$/.test(url)) {
    return { provider: "soundcloud", name: "SoundCloud", src: `https://w.soundcloud.com/player/?url=${encodeURIComponent(url)}&auto_play=false` };
  }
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
  const [elapsed, setElapsed] = useState(0);
  const [length, setLength] = useState(0);
  const playbackId = `${scope}-${track.id}`;
  const trackName = `${track.title} – ${track.artist}`;
  const details = candidateDetails(track);
  const hasClip = Boolean(track.previewUrl && !audioFailed);
  const embed = !hasClip ? getEmbed(track) : undefined;
  const embedOpen = playback.activeEmbed === playbackId;
  const { closeEmbed } = playback;

  useEffect(() => {
    const audio = audioRef.current;
    return () => {
      audio?.pause();
      closeEmbed(playbackId);
    };
  }, [closeEmbed, playbackId]);

  useEffect(() => {
    if (locked) {
      audioRef.current?.pause();
      closeEmbed(playbackId);
    }
  }, [locked, closeEmbed, playbackId]);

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
          onTimeUpdate={({ currentTarget }) => setElapsed(currentTarget.currentTime)}
          onDurationChange={({ currentTarget }) => {
            setLength(Number.isFinite(currentTarget.duration) ? currentTarget.duration : 0);
          }}
          onError={() => setAudioFailed(true)}
        />
      )}
      {hasClip && (
        <div className="audio-player">
          <button
            type="button"
            className="audio-toggle"
            aria-label={`${playing ? "Pausa" : "Spela"} förhandsklipp av ${trackName}`}
            onClick={toggleAudio}
          >
            {playing ? <Pause size={17} aria-hidden="true" /> : <Play size={17} aria-hidden="true" />}
          </button>
          <div className="audio-timeline">
            <label htmlFor={`clip-${playbackId}`}>
              {playing ? "Spelar förhandsklipp" : "Förhandsklipp"}
              {length > 0 && <span>{durationLabel(Math.floor(elapsed) * 1000)} / {durationLabel(length * 1000)}</span>}
            </label>
            <input
              id={`clip-${playbackId}`}
              type="range"
              min={0}
              max={length || 1}
              step={0.1}
              value={elapsed}
              style={{ "--played": `${length > 0 ? Math.min(100, elapsed / length * 100) : 0}%` } as CSSProperties}
              disabled={length === 0}
              aria-label={`Spola i förhandsklipp av ${track.title}`}
              onChange={(event) => {
                if (!audioRef.current) return;
                const next = event.target.valueAsNumber;
                audioRef.current.currentTime = next;
                setElapsed(next);
              }}
            />
          </div>
        </div>
      )}
      <div className="candidate-actions">
        {embed && (
          <button
            type="button"
            className="button button-outline"
            aria-expanded={embedOpen}
            onClick={() => playback.toggleEmbed(playbackId)}
          >
            {embedOpen ? <Pause size={15} aria-hidden="true" /> : <Play size={15} aria-hidden="true" />}
            {embedOpen ? `Stäng ${embed.name}-spelaren` : `Lyssna i ${embed.name}-spelaren`}
          </button>
        )}
        {selected ? (
          <span className="candidate-selected" role="status"><Check size={15} aria-hidden="true" /> Vald till spellistan</span>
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
      {!hasClip && !embed && (
        <p className="candidate-note" role={audioFailed ? "status" : undefined}>
          {audioFailed ? "Klippet gick inte att spela." : "Inget förhandsklipp tillgängligt."}
        </p>
      )}
      {embed && embedOpen && (
        <iframe
          className={`candidate-embed candidate-embed-${embed.provider}`}
          src={embed.src}
          title={`${embed.name}-spelare för ${trackName}`}
          allow="encrypted-media"
          allowFullScreen={embed.provider === "youtube"}
          referrerPolicy="strict-origin-when-cross-origin"
        />
      )}
    </div>
  );
}
