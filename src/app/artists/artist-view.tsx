"use client";

import Image from "next/image";
import { ArrowDown, ArrowUpRight, BadgeCheck, CircleAlert, LoaderCircle, Search, UserRound, UsersRound } from "lucide-react";
import { useState } from "react";
import type { FormEvent } from "react";
import type { Artist, ArtistPreview, ArtistProgress } from "@/lib/artist-types";
import { directions } from "@/lib/direction";
import { errorText } from "../workflow-http";
import { ProviderRoute } from "../workflow-ui";

type PreviewRow = ArtistPreview["rows"][number];
type Outcome = ArtistProgress["rows"][number]["outcome"];
type ReviewFilter = "all" | "review" | "selected" | "following";
type ResultFilter = "all" | "followed" | "attention";

const pageSize = 30;

const outcomeLabels: Record<Outcome, string> = {
  pending: "Waiting",
  followed: "Added",
  requested: "Submitted",
  "already-followed": "Already present",
  skipped: "Skipped",
  failed: "Failed",
  unconfirmed: "Unconfirmed",
};

function Avatar({ artist }: { artist: Artist }) {
  const artwork = artist.artworkUrl;
  return (
    <span className="artist-avatar" aria-hidden="true">
      <UserRound size={18} />
      {artwork?.startsWith("https://") && (
        <Image
          key={artwork}
          src={artwork}
          width={42}
          height={42}
          loading="lazy"
          unoptimized
          alt=""
          onError={(event) => { event.currentTarget.hidden = true; }}
        />
      )}
    </span>
  );
}

function ArtistProfile({ artist }: { artist: Artist }) {
  return (
    <div className="artist-profile">
      <Avatar artist={artist} />
      <div>
        {artist.url?.startsWith("https://") ? (
          <a href={artist.url} target="_blank" rel="noreferrer" aria-label={`Open profile for ${artist.name} in a new tab`}>
            {artist.name} <ArrowUpRight size={14} aria-hidden="true" />
          </a>
        ) : <strong>{artist.name}</strong>}
        {artist.description && <p className="artist-note">{artist.description}</p>}
      </div>
    </div>
  );
}

function ReviewBadge({ row }: { row: PreviewRow }) {
  if (row.selectedId) return <span className="match-badge match-confident">Selected</span>;
  if (row.status === "missing") return <span className="match-badge match-missing">No match</span>;
  if (row.status === "review") return <span className="match-badge match-uncertain">Review profile</span>;
  return <span className="match-badge">Suggestions</span>;
}

function ArtistReviewRow({
  row, targetName, locked, onSelect, onSearch,
}: {
  row: PreviewRow;
  targetName: string;
  locked: boolean;
  onSelect: (id: string | null) => void;
  onSearch: (query: string) => Promise<Artist[]>;
}) {
  const [showSearch, setShowSearch] = useState(false);
  const [query, setQuery] = useState(row.artist.name);
  const [results, setResults] = useState<Artist[]>();
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState("");

  async function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (searching || locked || !query.trim()) return;
    setError("");
    setResults(undefined);
    setSearching(true);
    try {
      setResults(await onSearch(query.trim()));
    } catch (failure) {
      setError(errorText(failure, "The artist search failed."));
    } finally {
      setSearching(false);
    }
  }

  const displayedCandidates = results ?? row.candidates;
  const candidates = row.selectedId && !displayedCandidates.some(({ id }) => id === row.selectedId)
    ? [...row.candidates.filter(({ id }) => id === row.selectedId), ...displayedCandidates]
    : displayedCandidates;

  return (
    <li className="artist-row">
      <div className="artist-row-header">
        <ArtistProfile artist={row.artist} />
        <ReviewBadge row={row} />
      </div>
      <div className="artist-row-actions">
        <button type="button" className="text-button" aria-expanded={showSearch} onClick={() => setShowSearch(!showSearch)} disabled={locked}>
          <Search size={14} aria-hidden="true" /> {showSearch ? "Close search" : "Search manually"}
        </button>
        {row.selectedId && <button type="button" className="text-button" onClick={() => onSelect(null)} disabled={locked}>Skip</button>}
      </div>
      {showSearch && (
        <form className="track-search-form artist-catalog-search" onSubmit={(event) => void search(event)}>
          <label htmlFor={`artist-catalog-${row.position}`}>{`Search for ${row.artist.name} on ${targetName}`}</label>
          <div>
            <input id={`artist-catalog-${row.position}`} className="select-control" type="search" autoComplete="off" maxLength={200} value={query} onChange={(event) => setQuery(event.target.value)} />
            <button type="submit" className="button button-outline" disabled={locked || searching || !query.trim()}>
              {searching ? "Searching…" : "Search"}
            </button>
          </div>
          {error && <p className="empty-review" role="alert">{error}</p>}
          {results?.length === 0 && <p className="empty-review" role="status">No profiles found. Try another name.</p>}
          {results && results.length > 0 && <p className="artist-note" role="status">{results.length} profiles found.</p>}
        </form>
      )}
      {candidates.length > 0 && (
        <ul className="artist-candidates" aria-label={`Profiles for ${row.artist.name} on ${targetName}`}>
          {candidates.map((candidate) => (
            <li key={candidate.id} className={row.selectedId === candidate.id ? "artist-candidate selected" : "artist-candidate"}>
              <ArtistProfile artist={candidate} />
              <div className="artist-candidate-actions">
                {candidate.alreadyFollowing && <span className="match-badge match-confident">Already followed</span>}
                <button
                  type="button"
                  className={row.selectedId === candidate.id ? "button button-dark" : "button button-outline"}
                  aria-pressed={row.selectedId === candidate.id}
                  aria-label={`Select profile ${candidate.name} for ${row.artist.name}${candidate.description ? `, ${candidate.description}` : ""}`}
                  disabled={locked}
                  onClick={() => onSelect(row.selectedId === candidate.id ? null : candidate.id)}
                >
                  {row.selectedId === candidate.id ? <><BadgeCheck size={15} aria-hidden="true" /> Selected</> : "Select profile"}
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

export function ArtistReview({
  preview, locked, onSelect, onSearch,
}: {
  preview: ArtistPreview;
  locked: boolean;
  onSelect: (position: number, artistId: string | null) => void;
  onSearch: (position: number, query: string) => Promise<Artist[]>;
}) {
  const [filter, setFilter] = useState<ReviewFilter>("all");
  const [term, setTerm] = useState("");
  const [limit, setLimit] = useState(pageSize);
  const { sourceName, targetName } = directions[preview.direction];
  const options = [
    { id: "all", label: "All", rows: preview.rows },
    { id: "review", label: "Review", rows: preview.rows.filter((row) => row.status === "review" || row.status === "missing") },
    { id: "selected", label: "Selected", rows: preview.rows.filter((row) => row.selectedId !== null) },
    { id: "following", label: "Already followed", rows: preview.rows.filter((row) => row.candidates.some((artist) => artist.alreadyFollowing)) },
  ] as const;
  const rows = (options.find(({ id }) => id === filter)?.rows ?? []).filter(({ artist }) =>
    artist.name.toLocaleLowerCase("en").includes(term.trim().toLocaleLowerCase("en")),
  );

  return (
    <section className="panel artist-review" id="artist-review" aria-labelledby="artist-review-title">
      <div className="section-heading">
        <span className="section-icon" aria-hidden="true"><UsersRound size={20} /></span>
        <div>
          <h2 id="artist-review-title" tabIndex={-1}>Review profiles</h2>
          <p>Check the artist names and profiles on {targetName} before transferring.</p>
        </div>
      </div>
      {preview.rows.length === 0 ? (
        <p className="empty-review">No followed artists found on {sourceName}.</p>
      ) : (
        <>
          <div className="artist-list-tools">
            <div className="review-filters" role="group" aria-label="Filter artists">
              {options.map((option) => (
                <button key={option.id} type="button" className="review-filter" aria-pressed={filter === option.id} onClick={() => {
                  setFilter(option.id);
                  setLimit(pageSize);
                }}>{option.label} <span>{option.rows.length}</span></button>
              ))}
            </div>
            <div className="select-shell">
              <Search size={15} className="select-icon" aria-hidden="true" />
              <input aria-label="Filter by artist name" placeholder="Filter by name" className="select-control artist-list-filter" type="search" value={term} onChange={(event) => {
                setTerm(event.target.value);
                setLimit(pageSize);
              }} />
            </div>
          </div>
          <a className="button button-quiet review-jump" href="#artist-transfer">Skip to transfer <ArrowDown size={13} aria-hidden="true" /></a>
          {rows.length ? (
            <ul className="artist-list" aria-label="Followed artists and suggested profiles">
              {rows.slice(0, limit).map((row) => (
                <ArtistReviewRow
                  key={row.position}
                  row={row}
                  targetName={targetName}
                  locked={locked}
                  onSelect={(id) => onSelect(row.position, id)}
                  onSearch={(query) => onSearch(row.position, query)}
                />
              ))}
            </ul>
          ) : <p className="empty-review">No artists match this filter.</p>}
          {rows.length > limit && (
            <button className="button button-outline artist-more" type="button" onClick={() => setLimit(limit + pageSize)}>Show more artists ({rows.length - limit} remaining)</button>
          )}
        </>
      )}
    </section>
  );
}

export function ArtistResults({ progress }: { progress: ArtistProgress }) {
  const [filter, setFilter] = useState<ResultFilter>("all");
  const [limit, setLimit] = useState(pageSize);
  const options = [
    { id: "all", label: "All", rows: progress.rows },
    { id: "followed", label: "Added", rows: progress.rows.filter((row) => row.outcome === "followed" || row.outcome === "requested") },
    { id: "attention", label: "Needs review", rows: progress.rows.filter((row) => row.outcome === "failed" || row.outcome === "unconfirmed") },
  ] as const;
  const rows = options.find(({ id }) => id === filter)?.rows ?? [];
  return (
    <section className="panel" id="artist-results" aria-labelledby="artist-results-title">
      <div className="section-heading">
        <span className="section-icon" aria-hidden="true"><UsersRound size={20} /></span>
        <div>
          <h2 id="artist-results-title" tabIndex={-1}>Results by artist</h2>
          <p>See which profiles were processed and which need review.</p>
        </div>
      </div>
      <div className="review-filters" role="group" aria-label="Filter results">
        {options.map((option) => (
          <button key={option.id} type="button" className="review-filter" aria-pressed={filter === option.id} onClick={() => {
            setFilter(option.id);
            setLimit(pageSize);
          }}>{option.label} <span>{option.rows.length}</span></button>
        ))}
      </div>
      {rows.length ? (
        <ul className="artist-list" aria-label="Results by artist">
          {rows.slice(0, limit).map((row) => (
            <li className="artist-row artist-result-row" key={row.position}>
              <div className="artist-row-header">
                <strong>{row.name}</strong>
                <span className={`match-badge ${row.outcome === "failed" || row.outcome === "unconfirmed" ? "match-missing" : row.outcome === "followed" || row.outcome === "already-followed" ? "match-confident" : ""}`}>
                  {outcomeLabels[row.outcome]}
                </span>
              </div>
              {row.target && <ArtistProfile artist={row.target} />}
              {row.message && <p className="artist-note">{row.message}</p>}
            </li>
          ))}
        </ul>
      ) : <p className="empty-review">No artists match this filter.</p>}
      {rows.length > limit && <button type="button" className="button button-outline artist-more" onClick={() => setLimit(limit + pageSize)}>Show more results ({rows.length - limit} remaining)</button>}
    </section>
  );
}

export function ArtistSummary({
  direction,
  preview,
  progress,
  ready,
  busy,
  demo,
  error,
  restore,
  onConfirm,
  onRestore,
  onReset,
}: {
  direction: ArtistPreview["direction"];
  preview?: ArtistPreview;
  progress?: ArtistProgress;
  ready: boolean;
  busy: boolean;
  demo?: boolean;
  error: string;
  restore: boolean;
  onConfirm: () => void;
  onRestore: () => void;
  onReset: () => void;
}) {
  const selectedRows = preview?.rows.filter(({ selectedId }) => selectedId !== null) ?? [];
  const selected = selectedRows.length;
  const already = selectedRows.filter((row) => row.candidates.some((artist) => artist.id === row.selectedId && artist.alreadyFollowing)).length;
  const skipped = (preview?.rows.length ?? 0) - selected;
  const ended = progress?.state === "completed" || progress?.state === "interrupted";
  const counts = progress?.rows.reduce<Partial<Record<Outcome, number>>>((counts, row) => {
    counts[row.outcome] = (counts[row.outcome] ?? 0) + 1;
    return counts;
  }, {});
  const partial = Boolean(counts?.failed || counts?.unconfirmed);
  const title = progress?.state === "interrupted" ? "Transfer interrupted"
    : ended ? (partial ? "Completed with issues" : "Transfer complete")
      : busy ? "Transferring artists…" : progress?.state === "paused" ? "Transfer paused"
        : progress ? "Saved transfer" : "Artist transfer";
  const { target, targetName } = directions[direction];
  const createLabel = target === "apple" ? "Add as favorites" : target === "youtube" ? "Subscribe to selected channels" : "Follow selected artists";

  return (
    <section className="panel summary-panel" aria-labelledby="artist-summary-title">
      <div className="summary-heading">
        <span className="section-icon" aria-hidden="true"><UsersRound size={19} /></span>
        <h2 id="artist-summary-title">{title}</h2>
      </div>
      <ProviderRoute direction={direction} />
      {progress && counts ? (
        <div aria-live="polite">
          {!ended && progress.rows.length > 0 && (
            <progress className="transfer-meter" aria-label="Profiles processed" value={progress.rows.length - (counts.pending ?? 0)} max={progress.rows.length} />
          )}
          <dl className="summary-stats">
            <div><dt>Added</dt><dd>{counts.followed ?? 0}</dd></div>
            {Boolean(counts.requested) && <div><dt>Submitted</dt><dd>{counts.requested}</dd></div>}
            <div><dt>Already present</dt><dd>{counts["already-followed"] ?? 0}</dd></div>
            <div><dt>Skipped</dt><dd>{counts.skipped ?? 0}</dd></div>
            <div><dt>Failed</dt><dd>{counts.failed ?? 0}</dd></div>
            {Boolean(counts.unconfirmed) && <div><dt>Unconfirmed</dt><dd>{counts.unconfirmed}</dd></div>}
            {Boolean(counts.pending) && <div><dt>Remaining</dt><dd>{counts.pending}</dd></div>}
          </dl>
          {progress.message && <p className="summary-caption">{progress.message}</p>}
          {progress.retryAt && <p className="summary-caption">Try again after {new Date(progress.retryAt).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" })}.</p>}
        </div>
      ) : preview ? (
        <dl className="summary-stats" aria-live="polite">
          <div><dt>Selected</dt><dd>{selected}</dd></div>
          <div><dt>Already followed among selections</dt><dd>{already}</dd></div>
          <div><dt>Skipped</dt><dd>{skipped}</dd></div>
        </dl>
      ) : (
        <div className="summary-empty"><UsersRound size={24} aria-hidden="true" /><p>Load followed artists to see which profiles can be transferred.</p></div>
      )}
      {error && <p className="notice error-notice" role="alert"><CircleAlert size={18} aria-hidden="true" /> {error}</p>}
      {restore && !progress ? (
        <button className="button button-outline copy-button" type="button" disabled={busy} onClick={onRestore}>Restore saved status</button>
      ) : !ended ? (
        <button className="button button-accent copy-button" type="button" disabled={busy || !ready || (!progress && selected === 0)} onClick={onConfirm}>
          {busy ? <>Transferring… <LoaderCircle size={16} className="spin" aria-hidden="true" /></>
            : progress ? "Continue transfer" : <>{createLabel} <ArrowUpRight size={16} aria-hidden="true" /></>}
        </button>
      ) : <button className="button button-quiet copy-button" type="button" onClick={onReset}>New artist transfer</button>}
      <p className="summary-caption">
        {demo ? "The demo uses sample profiles." : target === "apple" ? "Apple Music receives the selected artists as favorites." : `Selected profiles will be added on ${targetName} once you confirm.`}
      </p>
    </section>
  );
}
