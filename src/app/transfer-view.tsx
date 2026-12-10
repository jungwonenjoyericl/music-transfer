import {
  ArrowDown,
  ArrowUpRight,
  Check,
  ChevronDown,
  CircleAlert,
  Disc3,
  Download,
  Headphones,
  LoaderCircle,
  Search,
  Send,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { directions, type TransferDirection } from "@/lib/direction";
import type { Track } from "@/lib/types";
import type { PreviewResponse, TransferProgress } from "@/lib/workflow-types";
import { CandidatePreview, candidateDetails, durationLabel, type PreviewPlayback } from "./candidate-preview";
import { PlaylistCover, ProviderRoute } from "./workflow-ui";
import { errorText, postJson, requestJson } from "./workflow-http";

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
  initialFilter = "all",
  embedded = false,
}: {
  preview: PreviewResponse;
  locked: boolean;
  onSelect: (position: number, trackId: string | null) => void;
  onSearch: (position: number, query: string, signal: AbortSignal) => Promise<Track[]>;
  onChooseMatch: (position: number, candidate: Track) => void;
  initialFilter?: "all" | "issues" | "selected";
  embedded?: boolean;
}) {
  const [filter, setFilter] = useState(initialFilter);
  const [searchPosition, setSearchPosition] = useState<number>();
  const [activeEmbed, setActiveEmbed] = useState<string>();
  const activeAudio = useRef<HTMLAudioElement>(null);
  const searchButton = useRef<HTMLButtonElement>(null);
  const { targetName } = directions[preview.direction];
  const issues = preview.rows.filter(({ status }) => status === "uncertain" || status === "missing");
  const selected = preview.rows.filter(({ selectedId }) => selectedId !== null);
  const filters = [
    { id: "all", label: "Alla låtar", rows: preview.rows },
    { id: "issues", label: "Osäkra och saknade", rows: issues },
    { id: "selected", label: "Valda", rows: selected },
  ] as const;
  const visibleRows = filter === "issues" ? issues : filter === "selected" ? selected : preview.rows;
  const closeEmbed = useCallback((id: string) => {
    setActiveEmbed((current) => current === id ? undefined : current);
  }, []);
  const playback: PreviewPlayback = {
    activeEmbed,
    closeEmbed,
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
    <section className="panel preview-panel" id={embedded ? undefined : "review"} aria-labelledby="preview-title">
      <div className="section-heading">
        <span className="section-icon" aria-hidden="true"><Headphones size={20} /></span>
        <div>
          <h2 id="preview-title" tabIndex={-1}>Granska låtträffar</h2>
          <p>Lyssna på förslagen och välj vilka versioner du vill kopiera.</p>
        </div>
      </div>
      <div className="review-playlist">
        <PlaylistCover playlist={preview.playlist} />
        <div><strong>{preview.playlist.name}</strong><span>{preview.rows.length} låtar · {preview.targetOnly ? "CSV-import" : directions[preview.direction].sourceName}</span></div>
        {preview.rows.length > 0 && <CsvResultLink id={preview.previewId} label="Exportera CSV" />}
      </div>
      {preview.rows.length > 0 && (
        <div className="review-controls">
          <div className="review-filters" role="group" aria-label="Filtrera låtträffar">
            {filters.map(({ id, label, rows }) => (
              <button key={id} type="button" className="review-filter" aria-pressed={filter === id} onClick={() => {
                setFilter(id);
                setSearchPosition(undefined);
              }}>
                {label} <span>{rows.length}</span>
              </button>
            ))}
          </div>
          <a className="button button-quiet review-jump" href="#transfer">Till kopiering <ArrowDown size={13} aria-hidden="true" /></a>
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
                <span className={`match-badge match-${row.alreadyPresent || (reviewVersion && chosen) ? "chosen" : row.status}`}>
                  <i aria-hidden="true" />{row.alreadyPresent ? "Finns redan" : reviewVersion && chosen ? "Version vald" : matchLabels[row.status]}
                </span>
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
      ) : (
        <p className="empty-review">
          {filter === "issues" ? "Inga osäkra eller saknade träffar." : filter === "selected" ? "Inga låtar är valda ännu." : "Spellistan innehåller inga låtar."}
        </p>
      )}
    </section>
  );
}

function CsvResultLink({ id, label, unresolved }: { id: string; label: string; unresolved?: boolean }) {
  const params = new URLSearchParams({ previewId: id, ...(unresolved && { scope: "unresolved" }) });
  return <a className="button button-quiet csv-result-link" href={`/api/transfer/export?${params}`} download>
    <Download size={15} aria-hidden="true" /> {label}
  </a>;
}

function ProgressSummary({
  progress,
  busy,
  blocked,
  error,
  copy,
  demo,
  targetName,
  onRetry,
}: {
  progress: TransferProgress;
  busy: boolean;
  blocked: boolean;
  error: string;
  copy: () => void;
  demo: boolean;
  targetName: string;
  onRetry?: (preview: PreviewResponse) => void;
}) {
  const [retrying, setRetrying] = useState(false);
  const [retryError, setRetryError] = useState("");
  const { state, result, message, retryAt } = progress;
  const complete = state === "completed";
  const interrupted = state === "interrupted";
  const finished = complete || interrupted;
  const warning = interrupted || state === "paused" || result.failed > 0;
  const selected = result.copied + result.failed + result.remaining + result.unconfirmed;
  let title = busy || state === "running" ? "Kopiering pågår" : "Kopieringen är pausad";
  if (interrupted) title = "Kopieringen avbröts";
  if (complete) {
    title = result.failed === 0 ? "Kopieringen är klar"
      : result.copied > 0 ? "Kopieringen blev delvis klar" : "Kopieringen misslyckades";
  }

  async function retry() {
    if (!onRetry || retrying) return;
    const fallback = "Det gick inte att öppna låtarna för ett nytt försök.";
    setRetryError("");
    setRetrying(true);
    try {
      const replacement = await requestJson<PreviewResponse>("/api/transfer/retry", fallback, postJson({ previewId: progress.previewId }));
      onRetry(replacement);
    } catch (issue) {
      setRetryError(errorText(issue, fallback));
    } finally {
      setRetrying(false);
    }
  }

  return (
    <section className={`panel summary-panel${finished && !warning ? " completed-panel" : ""}`} aria-labelledby="result-title">
      <div role="status">
        {(finished || warning || busy) && (
          <div className={`result-icon${warning ? " result-warning" : ""}`} aria-hidden="true">
            {warning ? <CircleAlert size={20} /> : complete ? <Check size={20} strokeWidth={2.8} /> : <LoaderCircle size={20} className="spin" />}
          </div>
        )}
        <h2 id="result-title" tabIndex={-1}>{title}</h2>
        <p className="summary-playlist">{result.name}</p>
        {result.destinationName && <p className="summary-caption">Målspellista · {result.destinationName}</p>}
        <ProviderRoute direction={progress.direction} targetOnly={progress.targetOnly} />
        {!finished && selected > 0 && (
          <progress className="transfer-meter" aria-label="Bearbetade låtar" value={result.copied + result.failed} max={selected} />
        )}
        <dl className="summary-stats">
          <div><dt>{result.library ? "Sparade" : "Kopierade"}</dt><dd>{result.copied}</dd></div>
          {Boolean(result.alreadyPresent) && <div><dt>Fanns redan</dt><dd>{result.alreadyPresent}</dd></div>}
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
      {retryError && <p className="notice error-notice" role="alert">{retryError}</p>}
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
      {onRetry && result.canRetry && (
        <button type="button" className="button button-outline result-link" disabled={blocked || retrying} onClick={() => void retry()}>
          {retrying ? "Hämtar låtar…" : "Granska och försök igen"}
        </button>
      )}
      {finished && <CsvResultLink id={progress.previewId} label="Exportera alla låtar" />}
      {finished && (result.skipped > 0 || result.failed > 0 || result.unconfirmed > 0 || result.remaining > 0) && (
        <CsvResultLink id={progress.previewId} label="Exportera olösta låtar" unresolved />
      )}
      {finished && <a className="button button-quiet result-link" href="#playlist">Välj en annan spellista</a>}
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
  direction,
  onRetry,
}: {
  preview?: PreviewResponse;
  progress?: TransferProgress;
  busy: boolean;
  blocked: boolean;
  error: string;
  copy: () => void;
  demo: boolean;
  targetName: string;
  direction: TransferDirection;
  onRetry?: (preview: PreviewResponse) => void;
}) {
  if (progress) return <ProgressSummary key={progress.previewId} {...{ progress, busy, blocked, error, copy, demo, targetName, onRetry }} />;

  const selected = preview?.rows.filter((row) => row.selectedId !== null).length ?? 0;
  const skipped = (preview?.rows.length ?? 0) - selected;
  const existing = preview?.rows.filter((row) => row.selectedId && row.alreadyPresent).length ?? 0;
  const library = preview?.savedSongsDestination === "library";

  return (
    <section className="panel summary-panel" aria-labelledby="summary-title">
      <div className="summary-heading">
        <span className="section-icon" aria-hidden="true"><Send size={19} /></span>
        <h2 id="summary-title">Överföring</h2>
      </div>
      <ProviderRoute direction={direction} targetOnly={preview?.targetOnly} />
      {preview ? (
        <>
          <div className="summary-selected"><PlaylistCover playlist={preview.playlist} /><strong>{preview.playlist.name}</strong></div>
          {preview.destination && <p className="summary-caption">Målspellista · {preview.destination.name}</p>}
          {preview.rows.length > 0 && (
            <meter className="transfer-meter" aria-label="Valda låtar" value={selected} max={preview.rows.length} />
          )}
          <dl className="summary-stats" aria-live="polite">
            <div><dt>{library ? "Att spara" : "Att kopiera"}</dt><dd>{selected - existing}</dd></div>
            {existing > 0 && <div><dt>Finns redan</dt><dd>{existing}</dd></div>}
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
        {busy ? <>Kopierar… <LoaderCircle size={17} className="spin" aria-hidden="true" /></> : <>
          {library ? `Spara i ${targetName}` : preview?.destination ? "Bekräfta uppdatering" : `Kopiera till ${targetName}`}
          <ArrowUpRight size={17} aria-hidden="true" />
        </>}
      </button>
      {preview && selected === 0 && preview.rows.length > 0 && (
        <p className="summary-caption">Välj minst en låt för att kopiera.</p>
      )}
      {selected > 0 && !demo && !preview?.destination && !library && <p className="summary-caption">Skapar en ny spellista i {targetName}.</p>}
    </section>
  );
}
