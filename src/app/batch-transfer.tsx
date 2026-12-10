import { ArrowDown, ArrowRight, ArrowUpRight, CircleAlert, Headphones, ListMusic, LoaderCircle, Send } from "lucide-react";
import { useState } from "react";
import type { TransferDirection } from "@/lib/direction";
import type { Track } from "@/lib/types";
import type { PreviewResponse, SourcePlaylist, TransferItem, TransferProgress } from "@/lib/workflow-types";
import styles from "./batch-transfer.module.css";
import { PreviewTracks } from "./transfer-view";
import { errorText, postJson, requestJson, RequestError } from "./workflow-http";
import { PlaylistCover, ProviderRoute } from "./workflow-ui";

interface BatchEntry {
  playlist: SourcePlaylist;
  preview?: PreviewResponse;
  progress?: TransferProgress;
  error?: string;
  excluded?: boolean;
}

const previewFallback = "Det gick inte att förhandsgranska spellistan. Försök igen.";
const transferFallback = "Det gick inte att hämta kopieringsstatus. Kontrollera din anslutning och försök igen.";

export function transferStatusUrl(previewId: string): string {
  return `/api/transfer?previewId=${encodeURIComponent(previewId)}`;
}

export function confirmTransfer(previewId: string, selections: TransferItem[]): Promise<TransferProgress> {
  return requestJson("/api/transfer", transferFallback, postJson({ previewId, selections }));
}

export async function driveTransfer(
  initial: TransferProgress,
  onProgress: (progress: TransferProgress) => void,
): Promise<TransferProgress> {
  let current = initial;
  let resumePaused = current.state === "paused" && (current.retryAt ?? 0) <= Date.now();
  while (current.state === "pending" || current.state === "running" || (resumePaused && current.state === "paused")) {
    if (current.state === "running") {
      await new Promise((resolve) => setTimeout(resolve, 750));
      current = await requestJson<TransferProgress>(transferStatusUrl(current.previewId), transferFallback);
    } else {
      resumePaused = false;
      current = await requestJson<TransferProgress>("/api/transfer", transferFallback, postJson({ previewId: current.previewId }));
    }
    onProgress(current);
  }
  return current;
}

function selectedCount(entry: BatchEntry): number {
  return entry.preview?.rows.filter(({ selectedId }) => selectedId !== null).length ?? 0;
}

function eligible(entry: BatchEntry): boolean {
  if (entry.excluded || !entry.preview || selectedCount(entry) === 0) return false;
  return entry.progress?.state !== "completed" && entry.progress?.state !== "interrupted";
}

export function useBatchTransfer(direction: TransferDirection, onAuthFailure: () => void) {
  const [entries, setEntries] = useState<BatchEntry[]>([]);
  const [activeId, setActiveId] = useState<string>();
  const [busy, setBusy] = useState<"preview" | "transfer">();
  const [activeTransfer, setActiveTransfer] = useState<string>();
  const [started, setStarted] = useState(false);

  function updateEntry(id: string, update: (entry: BatchEntry) => BatchEntry) {
    setEntries((current) => current.map((entry) => entry.playlist.id === id ? update(entry) : entry));
  }

  function clear() {
    setEntries([]);
    setActiveId(undefined);
    setStarted(false);
  }

  function changeSelection(playlists: SourcePlaylist[]) {
    if (busy || started) return;
    setEntries((current) => playlists.map((playlist) => current.find((entry) => entry.playlist.id === playlist.id) ?? { playlist }));
  }

  async function loadPreviews(selection = entries) {
    const pending = selection.filter(({ preview }) => !preview);
    if (pending.length === 0 || busy || started) return;
    setEntries(selection);
    setBusy("preview");
    let first = activeId;
    try {
      for (const { playlist } of pending) {
        updateEntry(playlist.id, (entry) => ({ ...entry, error: undefined }));
        try {
          const preview = await requestJson<PreviewResponse>("/api/preview", previewFallback, postJson({ playlistId: playlist.id, direction }));
          updateEntry(playlist.id, (entry) => ({ ...entry, preview }));
          if (!first) {
            first = playlist.id;
            setActiveId(first);
          }
        } catch (error) {
          updateEntry(playlist.id, (entry) => ({ ...entry, error: errorText(error, previewFallback) }));
          if (error instanceof RequestError && error.status === 401) onAuthFailure();
          if (error instanceof RequestError && (error.status === 401 || error.status === 429)) break;
        }
      }
      document.getElementById("batch-review-title")?.focus();
    } finally {
      setBusy(undefined);
    }
  }

  function updateSelection(position: number, selectedId: string | null, candidate?: Track) {
    if (!activeId || busy || started) return;
    updateEntry(activeId, (entry) => entry.preview ? {
      ...entry,
      preview: {
        ...entry.preview,
        rows: entry.preview.rows.map((row) => row.position !== position ? row : {
          ...row,
          selectedId,
          candidates: candidate && !row.candidates.some(({ id }) => id === candidate.id)
            ? [...row.candidates, candidate] : row.candidates,
        }),
      },
    } : entry);
  }

  async function copyAll() {
    const pending = entries.filter(eligible);
    if (busy || pending.length === 0) return;
    setStarted(true);
    setBusy("transfer");
    const confirmed: { id: string; progress: TransferProgress }[] = [];
    const report = (id: string, progress: TransferProgress) => updateEntry(id, (entry) => ({ ...entry, progress }));
    const handleError = (id: string, error: unknown) => {
      updateEntry(id, (entry) => ({ ...entry, error: errorText(error, transferFallback) }));
      if (error instanceof RequestError && error.status === 401) onAuthFailure();
      return error instanceof RequestError && (error.status === 401 || error.status === 429);
    };
    try {
      for (const entry of pending) {
        const { preview, playlist } = entry;
        if (!preview) continue;
        setActiveTransfer(playlist.id);
        updateEntry(playlist.id, (item) => ({ ...item, error: undefined }));
        try {
          const progress = entry.progress
            ? await requestJson<TransferProgress>(transferStatusUrl(preview.previewId), transferFallback)
            : await confirmTransfer(preview.previewId, preview.rows.map(({ position, selectedId }) => ({ position, trackId: selectedId })));
          report(playlist.id, progress);
          confirmed.push({ id: playlist.id, progress });
        } catch (error) {
          if (handleError(playlist.id, error)) return;
        }
      }
      for (const { id, progress } of confirmed) {
        setActiveTransfer(id);
        try {
          const result = await driveTransfer(progress, (value) => report(id, value));
          if (result.state === "paused") break;
        } catch (error) {
          if (handleError(id, error)) break;
        }
      }
    } finally {
      setBusy(undefined);
      setActiveTransfer(undefined);
      document.getElementById("batch-summary-title")?.focus();
    }
  }

  return {
    entries,
    active: entries.find((entry) => entry.playlist.id === activeId && entry.preview) ?? entries.find(({ preview }) => preview),
    busy,
    activeTransfer,
    started,
    clear,
    changeSelection,
    loadPreviews,
    setActiveId,
    updateSelection,
    exclude: (id: string, excluded: boolean) => updateEntry(id, (entry) => ({ ...entry, excluded })),
    copyAll,
  };
}

type Batch = ReturnType<typeof useBatchTransfer>;

export function BatchPicker({ batch, playlists, locked }: { batch: Batch; playlists?: SourcePlaylist[]; locked: boolean }) {
  if (!playlists) return null;
  if (!playlists.length) return <p className="empty-review">Inga spellistor att visa.</p>;
  const selected = batch.entries.length;
  const pending = batch.entries.filter(({ preview }) => !preview).length;
  const selectedIds = new Set(batch.entries.map(({ playlist }) => playlist.id));
  const disabled = locked || Boolean(batch.busy) || batch.started;
  return (
    <div className={styles.picker}>
      <div className={styles.pickerActions}>
        <p aria-live="polite">{selected} av {playlists.length} valda</p>
        <button className="text-button" type="button" disabled={disabled} onClick={() => batch.changeSelection(selected === playlists.length ? [] : playlists)}>
          {selected === playlists.length ? "Avmarkera alla" : "Markera alla"}
        </button>
      </div>
      <ul className={styles.list} role="list" aria-label="Spellistor att förhandsgranska">
        {playlists.map((playlist) => (
          <li key={playlist.id}>
            <label className={styles.option}>
              <input type="checkbox" checked={selectedIds.has(playlist.id)} disabled={disabled} onChange={(event) => {
                if (event.target.checked) selectedIds.add(playlist.id);
                else selectedIds.delete(playlist.id);
                batch.changeSelection(playlists.filter(({ id }) => selectedIds.has(id)));
              }} />
              <PlaylistCover playlist={playlist} />
              <span><strong>{playlist.name}</strong>{typeof playlist.trackCount === "number" && <small>{playlist.trackCount} låtar</small>}</span>
            </label>
          </li>
        ))}
      </ul>
      {batch.entries.some(({ error, preview }) => error && !preview) && (
        <ul className={styles.errors}>
          {batch.entries.filter(({ error, preview }) => error && !preview).map(({ playlist, error }) => (
            <li className="notice error-notice" role="alert" key={playlist.id}><CircleAlert size={18} aria-hidden="true" /><span><strong>{playlist.name}</strong> {error}</span></li>
          ))}
        </ul>
      )}
      {batch.started ? (
        <button type="button" className="button button-outline" disabled={locked || Boolean(batch.busy)} onClick={batch.clear}>Välj en ny grupp</button>
      ) : pending > 0 || !selected ? (
        <button type="button" className="button button-dark" disabled={disabled || pending === 0} onClick={() => void batch.loadPreviews()}>
          {batch.busy === "preview" ? <>Söker låtträffar <LoaderCircle size={16} className="spin" aria-hidden="true" /></>
            : <>Förhandsgranska {pending === 1 ? "en spellista" : `${pending || "flera"} spellistor`} <ArrowRight size={16} aria-hidden="true" /></>}
        </button>
      ) : <a className="button button-quiet" href="#review">Till låtgranskningen <ArrowDown size={16} aria-hidden="true" /></a>}
    </div>
  );
}

export function BatchReview({ batch, locked }: { batch: Batch; locked: boolean }) {
  const preview = batch.active?.preview;
  if (!preview) return null;
  const review = batch.entries.filter((entry) => entry.preview);
  const index = review.findIndex(({ playlist }) => playlist.id === batch.active?.playlist.id);
  const next = review[index + 1];
  const previous = review[index - 1];
  return (
    <div id="review" className={styles.review}>
      <section className="panel" aria-labelledby="batch-review-title">
        <div className="section-heading">
          <span className="section-icon" aria-hidden="true"><Headphones size={20} /></span>
          <div>
            <h2 id="batch-review-title" tabIndex={-1}>Granskningskö</h2>
            <p>Välj en spellista för att lyssna på föreslagna versioner och godkänna låtträffarna.</p>
          </div>
        </div>
        <ul className={styles.reviewList} aria-label="Spellistor i granskningskön" role="list">
          {review.map((entry) => {
            const missing = entry.preview?.rows.filter((row) => row.selectedId === null && (row.status === "uncertain" || row.status === "missing")).length ?? 0;
            return (
              <li key={entry.playlist.id}>
                <button type="button" className={styles.reviewChoice} aria-pressed={entry === batch.active} onClick={() => batch.setActiveId(entry.playlist.id)}>
                  <span>{entry.playlist.name}</span>
                  <small>{entry.excluded ? "Hoppas över" : `${missing} osäkra eller saknade`}</small>
                </button>
              </li>
            );
          })}
        </ul>
      </section>
      <PreviewTracks
        key={preview.previewId}
        preview={preview}
        initialFilter="issues"
        embedded
        locked={locked || batch.started || Boolean(batch.busy) || Boolean(batch.active?.excluded)}
        onSelect={(position, trackId) => batch.updateSelection(position, trackId)}
        onSearch={async (position, query, signal) => {
          const { matches } = await requestJson<{ matches: Track[] }>("/api/preview/search", "Det gick inte att söka i katalogen.", {
            ...postJson({ previewId: preview.previewId, position, query }), signal,
          });
          return matches;
        }}
        onChooseMatch={(position, track) => batch.updateSelection(position, track.id, track)}
      />
      <div className={styles.pager}>
        {previous && <button className="button button-quiet" type="button" onClick={() => {
          batch.setActiveId(previous.playlist.id);
          document.getElementById("batch-review-title")?.focus();
        }}>Föregående spellista</button>}
        {next && <button className="button button-outline" type="button" onClick={() => {
          batch.setActiveId(next.playlist.id);
          document.getElementById("batch-review-title")?.focus();
        }}>Nästa spellista <ArrowRight size={16} aria-hidden="true" /></button>}
      </div>
    </div>
  );
}

const stateLabels: Record<TransferProgress["state"], string> = {
  pending: "I kö",
  running: "Kopierar",
  paused: "Pausad",
  completed: "Klar",
  interrupted: "Avbruten",
};

export function BatchSummary({ batch, direction, targetName, locked, openTransfer }: {
  batch: Batch;
  direction: TransferDirection;
  targetName: string;
  locked: boolean;
  openTransfer: (previewId: string) => void;
}) {
  const pending = batch.entries.filter(eligible);
  const ready = batch.entries.filter(({ preview }) => preview);
  const counts = ready.filter(({ excluded }) => !excluded).reduce((total, entry) => {
    const { result } = entry.progress ?? {};
    return {
      copied: total.copied + (result?.copied ?? 0),
      skipped: total.skipped + (result?.skipped ?? (entry.preview?.rows.length ?? 0) - selectedCount(entry)),
      failed: total.failed + (result?.failed ?? 0),
      selected: total.selected + selectedCount(entry),
    };
  }, { copied: 0, skipped: 0, failed: 0, selected: 0 });
  const finished = ready.filter(({ progress }) => progress?.state === "completed" || progress?.state === "interrupted").length;
  const unavailable = batch.entries.length - ready.length;
  const included = ready.filter((entry) => !entry.excluded && selectedCount(entry) > 0).length;
  return (
    <section className="panel summary-panel" aria-labelledby="batch-summary-title">
      <div className="summary-heading">
        <span className="section-icon" aria-hidden="true"><Send size={19} /></span>
        <h2 id="batch-summary-title" tabIndex={-1}>Gruppöverföring</h2>
      </div>
      <ProviderRoute direction={direction} />
      {!ready.length && <div className="summary-empty"><ListMusic size={24} aria-hidden="true" /><p>Välj spellistor och förhandsgranska deras låtar.</p></div>}
      {ready.length > 0 && (
        <>
          {batch.started && <progress className="transfer-meter" aria-label="Avslutade spellistor" max={included || 1} value={finished} />}
          <dl className="summary-stats" aria-live="polite">
            {batch.started ? <div><dt>Kopierade</dt><dd>{counts.copied}</dd></div> : <div><dt>Att kopiera</dt><dd>{counts.selected}</dd></div>}
            <div><dt>Överhoppade</dt><dd>{counts.skipped}</dd></div>
            {batch.started && <div><dt>Misslyckade</dt><dd>{counts.failed}</dd></div>}
          </dl>
          <ul className={styles.results} aria-label="Överföringsstatus per spellista" role="list">
            {ready.map((entry) => {
              const { playlist, progress, error, excluded } = entry;
              const result = progress?.result;
              let label = excluded ? "Hoppas över" : selectedCount(entry) ? `${selectedCount(entry)} valda` : "Inga valda låtar";
              if (progress) label = progress.state === "completed" && result?.failed ? "Delvis klar" : stateLabels[progress.state];
              if (batch.activeTransfer === playlist.id && !progress) label = "Startar…";
              if (error) label = "Behöver ses över";
              return (
                <li key={playlist.id}>
                  <div className={styles.resultHeading}><strong>{playlist.name}</strong><span>{label}</span></div>
                  {result && <p>{result.copied} kopierade · {result.skipped} överhoppade · {result.failed} misslyckade{result.unconfirmed > 0 && ` · ${result.unconfirmed} obekräftade`}{result.remaining > 0 && ` · ${result.remaining} återstår`}</p>}
                  {error && <p className={styles.warning} role="alert">{error}</p>}
                  {progress?.message && <p className={styles.warning}>{progress.message}</p>}
                  {progress?.retryAt && <p>Försök igen efter {new Date(progress.retryAt).toLocaleTimeString("sv-SE")}.</p>}
                  {result?.url && <a className="text-button" href={result.url} target="_blank" rel="noreferrer">Öppna i {targetName} <ArrowUpRight size={13} aria-hidden="true" /></a>}
                  {progress && !batch.busy && (
                    <button className="text-button" type="button" onClick={() => openTransfer(progress.previewId)}>Visa överföringen</button>
                  )}
                  {!batch.started && (
                    <label className={styles.exclude}><input type="checkbox" checked={!excluded} disabled={locked || Boolean(batch.busy)} onChange={(event) => batch.exclude(playlist.id, !event.target.checked)} /> Kopiera spellistan</label>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
      {unavailable > 0 && ready.length > 0 && <p className="summary-caption">{unavailable} {unavailable === 1 ? "spellista saknar" : "spellistor saknar"} förhandsgranskning och kan förberedas i spellisteväljaren.</p>}
      {(!batch.started || pending.length > 0) && (
        <button type="button" className="button button-accent copy-button" onClick={() => void batch.copyAll()} disabled={locked || Boolean(batch.busy) || pending.length === 0 || unavailable > 0}>
          {batch.busy === "transfer" ? <>Kopierar… <LoaderCircle size={17} className="spin" aria-hidden="true" /></>
            : batch.started ? "Fortsätt kopiera" : pending.length ? `Kopiera ${pending.length} ${pending.length === 1 ? "spellista" : "spellistor"}` : "Kopiera valda spellistor"}
        </button>
      )}
    </section>
  );
}
