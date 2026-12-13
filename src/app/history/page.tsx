"use client";

import { ArrowRight, ArrowUpRight, CircleAlert, History, ListMusic, LoaderCircle, RotateCw } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import type { TransferHistoryEntry, TransferHistoryResponse } from "@/lib/history-types";
import { errorText, requestJson } from "../workflow-http";
import { ProviderRoute, WorkflowHeader } from "../workflow-ui";
import styles from "./history.module.css";

const fallback = "Transfer history could not be loaded. Try again.";
const dateFormat = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short" });

function completedCleanly({ progress }: TransferHistoryEntry) {
  return progress.state === "completed" && progress.result.failed === 0 && !progress.result.canRetry;
}

function historyStatus(entry: TransferHistoryEntry) {
  switch (entry.progress.state) {
    case "pending": return "Ready to resume";
    case "running": return "In progress";
    case "paused": return "Paused";
    case "interrupted": return "Interrupted";
    case "completed": return completedCleanly(entry) ? "Completed" : "Completed with tracks to review";
  }
}

function HistoryCard({ entry }: { entry: TransferHistoryEntry }) {
  const { progress: { previewId, direction, result, state, targetOnly }, expiresAt } = entry;
  const expiry = new Date(expiresAt);
  const details = `/?transfer=${encodeURIComponent(previewId)}&direction=${direction}`;
  const tallies = [
    { label: result.library ? "Saved" : "Copied", value: result.copied },
    { label: "Already present", value: result.alreadyPresent ?? 0 },
    { label: "Skipped", value: result.skipped },
    { label: "Failed", value: result.failed },
    { label: "Remaining", value: result.remaining },
    { label: "Unconfirmed", value: result.unconfirmed },
  ].filter(({ value }, index) => index === 0 || value > 0);

  return (
    <article className={`panel ${styles.card}`}>
      <div className={styles.cardHeader}>
        <h2>{result.name}</h2>
        <span className={styles.status} data-state={completedCleanly(entry) ? "good" : "attention"}>{historyStatus(entry)}</span>
      </div>
      <ProviderRoute direction={direction} targetOnly={targetOnly} />
      {result.destinationName && result.destinationName !== result.name && (
        <p className={styles.destination}>Destination playlist <strong>{result.destinationName}</strong></p>
      )}
      <dl className={styles.tallies}>
        {tallies.map(({ label, value }) => (
          <div key={label}><dt>{label}</dt><dd>{value}</dd></div>
        ))}
      </dl>
      <div className={styles.cardFooter}>
        <small>Available until <time dateTime={expiry.toISOString()}>{dateFormat.format(expiry)}</time></small>
        <div className={styles.actions}>
          {result.url && <a className="button button-outline" href={result.url} target="_blank" rel="noreferrer">Open on destination service <ArrowUpRight size={16} aria-hidden="true" /></a>}
          <Link className="button button-dark" href={details}>
            {state === "completed" || state === "interrupted" ? "View results" : "View transfer"} <ArrowRight size={16} aria-hidden="true" />
          </Link>
        </div>
      </div>
    </article>
  );
}

export default function HistoryPage() {
  const [history, setHistory] = useState<TransferHistoryResponse>();
  const [attempt, setAttempt] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    requestJson<TransferHistoryResponse>("/api/history", fallback, { signal: controller.signal })
      .then((response) => {
        if (!controller.signal.aborted) setHistory(response);
      })
      .catch((failure: unknown) => {
        if (controller.signal.aborted) return;
        setHistory(undefined);
        setError(errorText(failure, fallback));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [attempt]);

  function refresh() {
    setError("");
    setLoading(true);
    setAttempt((previous) => previous + 1);
  }

  return (
    <>
      <a className="skip-link" href="#history">Skip to history</a>
      <WorkflowHeader active="history" demo={history?.demo} />
      <main className={`shell ${styles.page}`} id="history">
        <div className={styles.heading}>
          <div>
            <h1>Transfer history</h1>
            <p>Open results, resume paused transfers, and review tracks that need another attempt.</p>
          </div>
          <button className="button button-outline" type="button" disabled={loading} onClick={refresh}>
            <RotateCw size={16} aria-hidden="true" /> Refresh
          </button>
        </div>
        {loading && <p className="notice" role="status"><LoaderCircle size={18} className="spin" aria-hidden="true" /> Loading transfers…</p>}
        {error && <p className="notice error-notice" role="alert"><CircleAlert size={18} aria-hidden="true" /> {error}</p>}
        {history?.transfers.length === 0 && !loading && !error && (
          <div className={`panel ${styles.empty}`}>
            <span className="section-icon" aria-hidden="true"><History size={22} /></span>
            <h2>No saved transfers</h2>
            <p>Transfers from this browser and your connected accounts will appear here.</p>
            <Link className="button button-accent" href="/">
              <ListMusic size={17} aria-hidden="true" /> Go to playlists
            </Link>
          </div>
        )}
        {Boolean(history?.transfers.length) && (
          <ul className={styles.list} aria-label="Saved transfers">
            {history?.transfers.map((entry) => <li key={entry.progress.previewId}><HistoryCard entry={entry} /></li>)}
          </ul>
        )}
      </main>
    </>
  );
}
