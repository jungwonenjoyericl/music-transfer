import {
  ArrowUpRight,
  Check,
  ChevronDown,
  CircleAlert,
  Disc3,
  LoaderCircle,
  Music,
  Search,
} from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { directions } from "@/lib/direction";
import type { Track } from "@/lib/types";
import type { PreviewResponse, TransferProgress } from "@/lib/workflow-types";
import { CandidatePreview, candidateDetails, durationLabel, type PreviewPlayback } from "./candidate-preview";

type PreviewRow = PreviewResponse["rows"][number];

const matchLabels: Record<PreviewRow["status"], string> = {
  confident: "Säker träff",
  uncertain: "Osäker träff",
  missing: "Ingen träff",
  unavailable: "Otillgänglig",
};

function TrackSearch({
  row,
  locked,
  targetName,
  playback,
  search,
  choose,
}: {
  row: PreviewRow;
  locked: boolean;
  targetName: string;
  playback: PreviewPlayback;
  search: (query: string, signal: AbortSignal) => Promise<Track[]>;
  choose: (candidate: Track) => void;
}) {
  const [query, setQuery] = useState(`${row.track.title} ${row.track.artist}`.trim().slice(0, 200));
  const [matches, setMatches] = useState<Track[]>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const request = useRef<AbortController>(null);

  useEffect(() => {
    inputRef.current?.focus();
    return () => request.current?.abort();
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || locked || !query.trim()) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setMatches(undefined);
    setError("");
    try {
      const results = await search(query, controller.signal);
      if (!controller.signal.aborted) setMatches(results);
    } catch (failure) {
      if (!controller.signal.aborted) {
        setError(failure instanceof Error && !(failure instanceof TypeError)
          ? failure.message : "Sökningen misslyckades. Försök igen.");
      }
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return (
    <div className="track-search" id={`track-search-${row.position}`}>
      <form className="track-search-form" onSubmit={(event) => void submit(event)}>
        <label htmlFor={`search-query-${row.position}`}>Sök i måltjänstens katalog</label>
        <div>
          <input
            ref={inputRef}
            id={`search-query-${row.position}`}
            type="search"
            className="select-control"
            value={query}
            maxLength={200}
            disabled={locked}
            onChange={(event) => setQuery(event.target.value)}
          />
          <button className="button button-outline" type="submit" disabled={locked || busy || !query.trim()}>
            {busy ? "Söker…" : "Sök"}
          </button>
        </div>
      </form>
      {error && <p className="notice error-notice" role="alert">{error}</p>}
      {matches?.length === 0 && <p className="empty-review" role="status">Inga låtar hittades. Prova en annan titel eller artist.</p>}
      {matches && matches.length > 0 && (
        <ul className="search-matches" aria-label="Sökresultat">
          {matches.map((candidate) => (
            <li key={candidate.id}>
              <CandidatePreview
                track={candidate}
                scope={`search-${row.position}`}
                targetName={targetName}
                playback={playback}
                selected={row.selectedId === candidate.id}
                locked={locked}
                onChoose={() => choose(candidate)}
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function VersionChoice({
  row,
  locked,
  targetName,
  playback,
  choose,
}: {
  row: PreviewRow;
  locked: boolean;
  targetName: string;
  playback: PreviewPlayback;
  choose: (candidateId: string) => void;
}) {
  const [listened, setListened] = useState<{ id: string; selectedId: string | null }>();
  const closest = row.status === "missing" ? undefined : row.candidates[0];
  const inspectedId = listened?.selectedId === row.selectedId ? listened.id : row.selectedId;
  const candidate = row.candidates.find(({ id }) => id === inspectedId) ?? row.candidates[0];

  return (
    <div className="version-choice">
      {row.candidates.length > 1 ? (
        <div className="version-picker">
          <label htmlFor={`listen-version-${row.position}`}>Version att lyssna på</label>
          <div className="select-shell">
            <select
              id={`listen-version-${row.position}`}
              className="select-control"
              value={candidate.id}
              onChange={(event) => setListened({ id: event.target.value, selectedId: row.selectedId })}
            >
              {row.candidates.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.id === closest?.id ? "Närmaste version · " : ""}{item.title} – {item.artist}
                  {candidateDetails(item) && ` (${candidateDetails(item)})`}
                </option>
              ))}
            </select>
            <ChevronDown size={15} aria-hidden="true" className="select-chevron" />
          </div>
        </div>
      ) : <p className="version-label">{closest ? "Närmaste version" : "Manuellt sökresultat"}</p>}
      <CandidatePreview
        key={candidate.id}
        track={candidate}
        scope={`suggested-${row.position}`}
        targetName={targetName}
        playback={playback}
        selected={row.selectedId === candidate.id}
        locked={locked}
        onChoose={() => choose(candidate.id)}
      />
    </div>
  );
}

export function PreviewTracks({
  preview,
  locked,
  onSelect,
  onSearch,
  onChooseMatch,
}: {
  preview: PreviewResponse;
  locked: boolean;
  onSelect: (position: number, trackId: string | null) => void;
  onSearch: (position: number, query: string, signal: AbortSignal) => Promise<Track[]>;
  onChooseMatch: (position: number, candidate: Track) => void;
}) {
  const [issuesOnly, setIssuesOnly] = useState(false);
  const [searchPosition, setSearchPosition] = useState<number>();
  const [activeEmbed, setActiveEmbed] = useState<string>();
  const activeAudio = useRef<HTMLAudioElement>(null);
  const searchButton = useRef<HTMLButtonElement>(null);
  const { targetName } = directions[preview.direction];
  const issues = preview.rows.filter(({ status }) => status === "uncertain" || status === "missing");
  const visibleRows = issuesOnly ? issues : preview.rows;
  const playback: PreviewPlayback = {
    activeEmbed,
    startAudio(audio) {
      if (activeAudio.current !== audio) activeAudio.current?.pause();
      activeAudio.current = audio;
      setActiveEmbed(undefined);
    },
    toggleEmbed(id) {
      activeAudio.current?.pause();
      setActiveEmbed((current) => current === id ? undefined : id);
    },
  };

  return (
    <section className="panel preview-panel" aria-labelledby="preview-title">
      <div className="section-heading">
        <span className="step-number" aria-hidden="true">03</span>
        <div>
          <h2 id="preview-title" tabIndex={-1}>Granska låtträffar</h2>
          <p>Lyssna på osäkra träffar och välj vilka versioner du vill kopiera.</p>
        </div>
      </div>
      <div className="review-playlist">
        <div className="review-playlist-icon" aria-hidden="true"><Music size={19} /></div>
        <div><strong>{preview.playlist.name}</strong><span>{preview.rows.length} låtar i originalordning</span></div>
      </div>
      {preview.rows.length > 0 && (
        <div className="review-filters" role="group" aria-label="Filtrera låtträffar">
          <button type="button" className="button button-outline" aria-pressed={!issuesOnly} onClick={() => setIssuesOnly(false)}>
            Alla låtar ({preview.rows.length})
          </button>
          <button type="button" className="button button-outline" aria-pressed={issuesOnly} onClick={() => {
            setIssuesOnly(true);
            setSearchPosition(undefined);
          }}>
            Osäkra och saknade ({issues.length})
          </button>
        </div>
      )}
      {visibleRows.length > 0 ? (
        <ol className="track-list" role="list" aria-label="Låtar i spellistan">
          {visibleRows.map((row) => {
            const duration = durationLabel(row.track.durationMs);
            const searchOpen = searchPosition === row.position;
            const reviewVersion = row.status !== "confident" && row.status !== "unavailable";
            const chosen = row.candidates.find(({ id }) => id === row.selectedId);
            return (
              <li className="track-row" key={row.position}>
                <span className="track-position" aria-hidden="true">{String(row.position + 1).padStart(2, "0")}</span>
                <div className="track-info">
                  <strong>{row.track.title}</strong>
                  <span>{[row.track.artist, duration].filter(Boolean).join(" · ")}</span>
                </div>
                <span className={`match-badge match-${row.status}`}><i aria-hidden="true" />{matchLabels[row.status]}</span>
                <div className="track-actions">
                  {!reviewVersion && row.candidates.length > 0 ? (
                    <div className="select-shell track-picker">
                      <select
                        className="select-control"
                        aria-label={`Val för ${row.track.title}, låt ${row.position + 1}`}
                        value={row.selectedId ?? ""}
                        disabled={locked}
                        onChange={(event) => onSelect(row.position, event.target.value || null)}
                      >
                        <option value="">Hoppa över</option>
                        {row.candidates.map((candidate) => {
                          const details = candidateDetails(candidate);
                          return (
                            <option value={candidate.id} key={candidate.id}>
                              {candidate.title} – {candidate.artist}{details && ` (${details})`}
                            </option>
                          );
                        })}
                      </select>
                      <ChevronDown size={15} aria-hidden="true" className="select-chevron" />
                    </div>
                  ) : chosen ? (
                    <button className="text-button track-choice-clear" disabled={locked} type="button" onClick={() => onSelect(row.position, null)}>
                      Hoppa över i stället
                    </button>
                  ) : <span className="skip-label">Hoppas över</span>}
                  {row.status !== "unavailable" && (
                    <button
                      type="button"
                      className="text-button track-search-toggle"
                      aria-label={`${searchOpen ? "Stäng sökning" : "Sök manuellt"} för ${row.track.title}, låt ${row.position + 1}`}
                      aria-expanded={searchOpen}
                      aria-controls={searchOpen ? `track-search-${row.position}` : undefined}
                      disabled={locked}
                      onClick={(event) => {
                        searchButton.current = event.currentTarget;
                        setSearchPosition(searchOpen ? undefined : row.position);
                      }}
                    >
                      <Search size={14} aria-hidden="true" /> {searchOpen ? "Stäng sökning" : "Sök manuellt"}
                    </button>
                  )}
                </div>
                {reviewVersion && row.candidates.length > 0 && (
                  <VersionChoice
                    row={row}
                    locked={locked}
                    targetName={targetName}
                    playback={playback}
                    choose={(candidateId) => onSelect(row.position, candidateId)}
                  />
                )}
                {searchOpen && (
                  <TrackSearch
                    row={row}
                    locked={locked}
                    targetName={targetName}
                    playback={playback}
                    search={(query, signal) => onSearch(row.position, query, signal)}
                    choose={(candidate) => {
                      onChooseMatch(row.position, candidate);
                      setSearchPosition(undefined);
                      searchButton.current?.focus();
                    }}
                  />
                )}
              </li>
            );
          })}
        </ol>
      ) : <p className="empty-review">{issuesOnly ? "Inga osäkra eller saknade träffar." : "Spellistan innehåller inga låtar."}</p>}
    </section>
  );
}

function ProgressSummary({
  progress,
  busy,
  blocked,
  error,
  copy,
  demo,
  targetName,
}: {
  progress: TransferProgress;
  busy: boolean;
  blocked: boolean;
  error: string;
  copy: () => void;
  demo: boolean;
  targetName: string;
}) {
  const { state, result, message, retryAt } = progress;
  const complete = state === "completed";
  const interrupted = state === "interrupted";
  const finished = complete || interrupted;
  const warning = interrupted || state === "paused" || result.failed > 0;
  let title = busy || state === "running" ? "Kopiering pågår" : "Kopieringen är pausad";
  if (interrupted) title = "Kopieringen avbröts";
  if (complete) {
    title = result.failed === 0 ? "Kopieringen är klar"
      : result.copied > 0 ? "Kopieringen blev delvis klar" : "Kopieringen misslyckades";
  }

  return (
    <section className="panel summary-panel" aria-labelledby="result-title">
      <div role="status">
        {(finished || warning || busy) && (
          <div className={`result-icon${warning ? " result-warning" : ""}`} aria-hidden="true">
            {warning ? <CircleAlert size={20} /> : complete ? <Check size={20} strokeWidth={2.8} /> : <LoaderCircle size={20} className="spin" />}
          </div>
        )}
        <h2 id="result-title" tabIndex={-1}>{title}</h2>
        <p className="summary-playlist">{result.name}</p>
        <dl className="summary-stats">
          <div><dt>Kopierade</dt><dd>{result.copied}</dd></div>
          <div><dt>Överhoppade</dt><dd>{result.skipped}</dd></div>
          <div><dt>Misslyckade</dt><dd>{result.failed}</dd></div>
          {result.unconfirmed > 0 && <div><dt>Obekräftade</dt><dd>{result.unconfirmed}</dd></div>}
          {result.remaining > 0 && <div><dt>{interrupted ? "Ej påbörjade" : "Återstår"}</dt><dd>{result.remaining}</dd></div>}
        </dl>
        {message && <p className="summary-caption">{message}</p>}
        {retryAt && <p className="summary-caption">Försök igen efter {new Date(retryAt).toLocaleTimeString("sv-SE")}.</p>}
        {demo && finished && <p className="summary-caption">Demokopieringen använde exempeldata och skrev inget till ett konto.</p>}
      </div>
      {error && <p className="notice error-notice" role="alert"><CircleAlert size={18} aria-hidden="true" />{error}</p>}
      {result.failures.length > 0 && (
        <details className="failure-list">
          <summary>Visa vad som gick fel</summary>
          <ul>
            {result.failures.map((failure) => (
              <li key={failure.position}>
                <strong>{failure.title ?? `Låt ${failure.position + 1}`}</strong>
                {failure.message}
              </li>
            ))}
          </ul>
        </details>
      )}
      {result.url && (
        <a className="button button-dark result-link" href={result.url} target="_blank" rel="noreferrer">
          Öppna i {targetName} <ArrowUpRight size={17} aria-hidden="true" />
        </a>
      )}
      {!finished && (
        <button className="button button-accent copy-button" type="button" disabled={blocked || busy} onClick={copy}>
          {busy ? "Kopierar…" : state === "running" ? "Kontrollera status" : "Fortsätt kopiera"}
        </button>
      )}
    </section>
  );
}

export function TransferSummary({
  preview,
  progress,
  busy,
  blocked,
  error,
  copy,
  demo,
  targetName,
}: {
  preview?: PreviewResponse;
  progress?: TransferProgress;
  busy: boolean;
  blocked: boolean;
  error: string;
  copy: () => void;
  demo: boolean;
  targetName: string;
}) {
  if (progress) return <ProgressSummary {...{ progress, busy, blocked, error, copy, demo, targetName }} />;

  const selected = preview?.rows.filter((row) => row.selectedId !== null).length ?? 0;
  const skipped = (preview?.rows.length ?? 0) - selected;

  return (
    <section className="panel summary-panel" aria-labelledby="summary-title">
      <div className="summary-heading">
        <span className="step-number step-accent" aria-hidden="true">04</span>
        <h2 id="summary-title">Överföring</h2>
      </div>
      {preview ? (
        <>
          <div className="summary-selected"><Disc3 size={20} aria-hidden="true" /><strong>{preview.playlist.name}</strong></div>
          <dl className="summary-stats" aria-live="polite">
            <div><dt>Att kopiera</dt><dd>{selected}</dd></div>
            <div><dt>Hoppas över</dt><dd>{skipped}</dd></div>
          </dl>
        </>
      ) : (
        <div className="summary-empty">
          <Disc3 size={24} strokeWidth={1.5} aria-hidden="true" />
          <p>Förhandsgranska en spellista för att se vilka låtar som kan kopieras.</p>
        </div>
      )}
      {error && <p className="notice error-notice" role="alert"><CircleAlert size={18} aria-hidden="true" />{error}</p>}
      <button className="button button-accent copy-button" type="button" disabled={selected === 0 || blocked || busy} onClick={copy}>
        {busy ? <>Kopierar… <LoaderCircle size={17} className="spin" aria-hidden="true" /></> : <>Kopiera till {targetName} <ArrowUpRight size={17} aria-hidden="true" /></>}
      </button>
      {preview && selected === 0 && preview.rows.length > 0 && (
        <p className="summary-caption">Välj minst en låt för att kopiera.</p>
      )}
      {selected > 0 && <p className="summary-caption">{demo ? "Du testar kopieringen med exempeldata." : "En ny spellista skapas när du klickar på Kopiera."}</p>}
    </section>
  );
}
