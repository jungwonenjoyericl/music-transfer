"use client";

import { ArrowRight, ArrowUpRight, CircleAlert, History, ListMusic, LoaderCircle, RotateCw } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import type { TransferHistoryEntry, TransferHistoryResponse } from "@/lib/history-types";
import { errorText, requestJson } from "../workflow-http";
import { ProviderRoute, WorkflowHeader } from "../workflow-ui";
import styles from "./history.module.css";

const fallback = "Det gick inte att läsa kopieringshistoriken. Försök igen.";
const dateFormat = new Intl.DateTimeFormat("sv-SE", { dateStyle: "medium", timeStyle: "short" });

function completedCleanly({ progress }: TransferHistoryEntry) {
  return progress.state === "completed" && progress.result.failed === 0 && !progress.result.canRetry;
}

function historyStatus(entry: TransferHistoryEntry) {
  switch (entry.progress.state) {
    case "pending": return "Klar att fortsätta";
    case "running": return "Pågår";
    case "paused": return "Pausad";
    case "interrupted": return "Avbruten";
    case "completed": return completedCleanly(entry) ? "Slutförd" : "Slutförd med låtar att granska";
  }
}

function HistoryCard({ entry }: { entry: TransferHistoryEntry }) {
  const { progress: { previewId, direction, result, state, targetOnly }, expiresAt } = entry;
  const expiry = new Date(expiresAt);
  const details = `/?transfer=${encodeURIComponent(previewId)}&direction=${direction}`;
  const tallies = [
    { label: result.library ? "Sparade" : "Kopierade", value: result.copied },
    { label: "Fanns redan", value: result.alreadyPresent ?? 0 },
    { label: "Överhoppade", value: result.skipped },
    { label: "Misslyckade", value: result.failed },
    { label: "Kvar", value: result.remaining },
    { label: "Obekräftade", value: result.unconfirmed },
  ].filter(({ value }, index) => index === 0 || value > 0);

  return (
    <article className={`panel ${styles.card}`}>
      <div className={styles.cardHeader}>
        <h2>{result.name}</h2>
        <span className={styles.status} data-state={completedCleanly(entry) ? "good" : "attention"}>{historyStatus(entry)}</span>
      </div>
      <ProviderRoute direction={direction} targetOnly={targetOnly} />
      {result.destinationName && result.destinationName !== result.name && (
        <p className={styles.destination}>Målspellista <strong>{result.destinationName}</strong></p>
      )}
      <dl className={styles.tallies}>
        {tallies.map(({ label, value }) => (
          <div key={label}><dt>{label}</dt><dd>{value}</dd></div>
        ))}
      </dl>
      <div className={styles.cardFooter}>
        <small>Sparas till <time dateTime={expiry.toISOString()}>{dateFormat.format(expiry)}</time></small>
        <div className={styles.actions}>
          {result.url && <a className="button button-outline" href={result.url} target="_blank" rel="noreferrer">Öppna i måltjänsten <ArrowUpRight size={16} aria-hidden="true" /></a>}
          <Link className="button button-dark" href={details}>
            {state === "completed" || state === "interrupted" ? "Visa resultat" : "Visa kopiering"} <ArrowRight size={16} aria-hidden="true" />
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
      <a className="skip-link" href="#history">Hoppa till historiken</a>
      <WorkflowHeader active="history" demo={history?.demo} />
      <main className={`shell ${styles.page}`} id="history">
        <div className={styles.heading}>
          <div>
            <h1>Kopieringshistorik</h1>
            <p>Öppna resultat, fortsätt pausade kopieringar och granska låtar som behöver ett nytt försök.</p>
          </div>
          <button className="button button-outline" type="button" disabled={loading} onClick={refresh}>
            <RotateCw size={16} aria-hidden="true" /> Uppdatera
          </button>
        </div>
        {loading && <p className="notice" role="status"><LoaderCircle size={18} className="spin" aria-hidden="true" /> Hämtar kopieringar…</p>}
        {error && <p className="notice error-notice" role="alert"><CircleAlert size={18} aria-hidden="true" /> {error}</p>}
        {history?.transfers.length === 0 && !loading && !error && (
          <div className={`panel ${styles.empty}`}>
            <span className="section-icon" aria-hidden="true"><History size={22} /></span>
            <h2>Inga sparade kopieringar</h2>
            <p>Här visas kopieringar från den här webbläsaren för dina anslutna konton.</p>
            <Link className="button button-accent" href="/">
              <ListMusic size={17} aria-hidden="true" /> Till spellistor
            </Link>
          </div>
        )}
        {Boolean(history?.transfers.length) && (
          <ul className={styles.list} aria-label="Sparade kopieringar">
            {history?.transfers.map((entry) => <li key={entry.progress.previewId}><HistoryCard entry={entry} /></li>)}
          </ul>
        )}
      </main>
    </>
  );
}
