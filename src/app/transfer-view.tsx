import {
  ArrowUpRight,
  Check,
  ChevronDown,
  CircleAlert,
  Disc3,
  LoaderCircle,
  Music,
} from "lucide-react";
import type { PreviewResponse, TransferResult } from "@/lib/workflow-types";

type PreviewRow = PreviewResponse["rows"][number];

const matchLabels: Record<PreviewRow["status"], string> = {
  confident: "Säker träff",
  uncertain: "Osäker träff",
  missing: "Ingen träff",
  unavailable: "Otillgänglig",
};

function durationLabel(durationMs: number | null) {
  if (durationMs === null) return "";
  const seconds = Math.round(durationMs / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

export function PreviewTracks({
  preview,
  locked,
  onSelect,
}: {
  preview: PreviewResponse;
  locked: boolean;
  onSelect: (position: number, trackId: string | null) => void;
}) {
  return (
    <section className="panel preview-panel" aria-labelledby="preview-title">
      <div className="section-heading">
        <span className="step-number" aria-hidden="true">03</span>
        <div>
          <h2 id="preview-title" tabIndex={-1}>Granska låtträffar</h2>
          <p>Kontrollera osäkra träffar och välj en version eller hoppa över låten.</p>
        </div>
      </div>
      <div className="review-playlist">
        <div className="review-playlist-icon" aria-hidden="true"><Music size={19} /></div>
        <div><strong>{preview.playlist.name}</strong><span>{preview.rows.length} låtar i originalordning</span></div>
      </div>
      {preview.rows.length > 0 ? (
        <ol className="track-list" role="list" aria-label="Låtar i spellistan">
          {preview.rows.map((row, index) => {
            const duration = durationLabel(row.track.durationMs);
            return (
              <li className="track-row" key={row.position}>
                <span className="track-position" aria-hidden="true">{String(index + 1).padStart(2, "0")}</span>
                <div className="track-info">
                  <strong>{row.track.title}</strong>
                  <span>{[row.track.artist, duration].filter(Boolean).join(" · ")}</span>
                </div>
                <span className={`match-badge match-${row.status}`}><i aria-hidden="true" />{matchLabels[row.status]}</span>
                {row.candidates.length > 0 ? (
                  <div className="select-shell track-picker">
                    <select
                      className="select-control"
                      aria-label={`Val för ${row.track.title}, låt ${index + 1}`}
                      value={row.selectedId ?? ""}
                      disabled={locked}
                      onChange={(event) => onSelect(row.position, event.target.value || null)}
                    >
                      <option value="">Hoppa över</option>
                      {row.candidates.map((candidate) => {
                        const details = [candidate.album, durationLabel(candidate.durationMs)].filter(Boolean);
                        return (
                          <option value={candidate.id} key={candidate.id}>
                            {candidate.title} – {candidate.artist}{details.length > 0 && ` (${details.join(" · ")})`}
                          </option>
                        );
                      })}
                    </select>
                    <ChevronDown size={15} aria-hidden="true" className="select-chevron" />
                  </div>
                ) : <span className="skip-label">Hoppas över</span>}
              </li>
            );
          })}
        </ol>
      ) : <p className="empty-review">Spellistan innehåller inga låtar.</p>}
    </section>
  );
}

function ResultSummary({
  result,
  preview,
  demo,
  targetName,
}: {
  result: TransferResult;
  preview?: PreviewResponse;
  demo: boolean;
  targetName: string;
}) {
  const titles = new Map(preview?.rows.map((row) => [row.position, row.track.title]));
  const title = result.failed === 0
    ? "Kopieringen är klar"
    : result.copied > 0 ? "Kopieringen blev delvis klar" : "Kopieringen misslyckades";
  return (
    <section className="panel summary-panel" aria-labelledby="result-title">
      <div role="status">
        <div className={`result-icon${result.failed > 0 ? " result-warning" : ""}`} aria-hidden="true">
          {result.failed > 0 ? <CircleAlert size={20} /> : <Check size={20} strokeWidth={2.8} />}
        </div>
        <h2 id="result-title" tabIndex={-1}>{title}</h2>
        <p className="summary-playlist">{result.name}</p>
        <dl className="summary-stats">
          <div><dt>Kopierade</dt><dd>{result.copied}</dd></div>
          <div><dt>Överhoppade</dt><dd>{result.skipped}</dd></div>
          <div><dt>Misslyckade</dt><dd>{result.failed}</dd></div>
        </dl>
        {demo && <p className="summary-caption">Demokopieringen använde exempeldata och skrev inget till ett konto.</p>}
      </div>
      {result.failures.length > 0 && (
        <details className="failure-list">
          <summary>Visa vad som gick fel</summary>
          <ul>
            {result.failures.map((failure) => (
              <li key={failure.position}>
                <strong>{titles.get(failure.position) ?? `Låt ${failure.position + 1}`}</strong>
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
    </section>
  );
}

export function TransferSummary({
  preview,
  result,
  busy,
  blocked,
  error,
  copy,
  demo,
  targetName,
}: {
  preview?: PreviewResponse;
  result?: TransferResult;
  busy: boolean;
  blocked: boolean;
  error: string;
  copy: () => void;
  demo: boolean;
  targetName: string;
}) {
  if (result) return <ResultSummary result={result} preview={preview} demo={demo} targetName={targetName} />;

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
