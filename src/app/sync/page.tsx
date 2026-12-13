"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, ArrowUpRight, CircleAlert, Clock3, Headphones, Pause, Play, Plus, RefreshCw, Trash2 } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { defaultDirection, directions, getDirection, parseDirection, providerIds, providers, type TransferDirection } from "@/lib/direction";
import { syncIntervals, type SyncInterval, type SyncResponse, type SyncView } from "@/lib/sync-types";
import type { SessionStatus, SourcePlaylist } from "@/lib/workflow-types";
import { errorText, postJson, requestJson } from "../workflow-http";
import { ProviderRoute, WorkflowHeader } from "../workflow-ui";
import styles from "./sync.module.css";

const intervalLabels: Record<SyncInterval, string> = {
  1: "Hourly",
  24: "Daily",
  168: "Weekly",
};

const timeLabel = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short" });
const fallback = "Schedules could not be loaded. Try again.";
const actionFallback = "The schedule could not be updated. Try again.";
type Action = "run" | "pause" | "enable" | "delete" | "review" | "reconnect" | "clearQueue";

function ScheduleCard({ schedule, busy, onAction }: {
  schedule: SyncView;
  busy: boolean;
  onAction: (action: Action) => void;
}) {
  const { direction, running, reconnect, enabled } = schedule;
  const locked = busy || running;
  const connectionLink = `/?direction=${encodeURIComponent(direction)}`;
  return (
    <article className={styles.schedule}>
      <div className={styles.scheduleTop}>
        <ProviderRoute direction={direction} />
        <span className={`match-badge ${running ? "match-uncertain" : enabled ? "match-confident" : "match-missing"}`}>
          {running ? "Checking" : reconnect ? "Reconnect" : enabled ? "Active" : "Paused"}
        </span>
      </div>
      <h3 className={styles.playlists}>
        <span>{schedule.sourceName}</span><ArrowRight size={16} aria-hidden="true" />
        {schedule.destinationUrl?.startsWith("https://") ? (
          <a href={schedule.destinationUrl} target="_blank" rel="noreferrer">{schedule.destinationName} <ArrowUpRight size={14} aria-hidden="true" /></a>
        ) : <span>{schedule.destinationName}</span>}
      </h3>
      <dl className={styles.facts}>
        <div><dt>Interval</dt><dd>{intervalLabels[schedule.intervalHours]}</dd></div>
        <div><dt>Next check</dt><dd>{schedule.nextRunAt ? timeLabel.format(schedule.nextRunAt) : "Paused"}</dd></div>
        <div><dt>Last check</dt><dd>{schedule.lastRunAt ? timeLabel.format(schedule.lastRunAt) : "Waiting for the first check"}</dd></div>
        <div><dt>Added automatically</dt><dd>{schedule.copied}</dd></div>
      </dl>
      {schedule.message && <p className={styles.notice} role="status"><CircleAlert size={16} aria-hidden="true" /> {schedule.message}</p>}
      {schedule.unconfirmed > 0 && (
        <p className={styles.notice}><CircleAlert size={16} aria-hidden="true" /> {schedule.unconfirmed} tracks have unconfirmed writes. Check the destination playlist before selecting them again.</p>
      )}
      <div className={styles.actions}>
        {schedule.pending > 0 && <button type="button" className="button button-accent" disabled={locked} onClick={() => onAction("review")}><Headphones size={16} aria-hidden="true" /> Review {schedule.pending} tracks</button>}
        {(reconnect || schedule.locked) && <Link className="button button-outline" href={connectionLink}>Open connections <ArrowUpRight size={14} aria-hidden="true" /></Link>}
        {!schedule.locked && (reconnect ? (
          <button type="button" className="button button-outline" disabled={locked} onClick={() => onAction("reconnect")}><RefreshCw size={15} aria-hidden="true" /> Renew sync connection</button>
        ) : (
          <>
            <button type="button" className="button button-outline" disabled={locked} onClick={() => onAction("run")}><RefreshCw size={15} aria-hidden="true" /> Check now</button>
            <button type="button" className="button button-quiet" disabled={locked} onClick={() => onAction(enabled ? "pause" : "enable")}>
              {enabled ? <><Pause size={15} aria-hidden="true" /> Pause</> : <><Play size={15} aria-hidden="true" /> Enable</>}
            </button>
          </>
        ))}
        {schedule.pending > 0 && <button type="button" className="button button-quiet" disabled={locked} onClick={() => onAction("clearQueue")}>Clear review queue</button>}
        <button type="button" className="button button-quiet" disabled={locked} onClick={() => onAction("delete")}><Trash2 size={15} aria-hidden="true" /> Delete schedule</button>
      </div>
    </article>
  );
}

export default function SyncPage() {
  const router = useRouter();
  const [session, setSession] = useState<SessionStatus>();
  const [data, setData] = useState<SyncResponse>();
  const [direction, setDirection] = useState<TransferDirection>(defaultDirection);
  const [choices, setChoices] = useState<{ sources: SourcePlaylist[]; destinations: SourcePlaylist[] }>();
  const [choiceError, setChoiceError] = useState("");
  const [sourceId, setSourceId] = useState("");
  const [destinationId, setDestinationId] = useState("");
  const [intervalHours, setIntervalHours] = useState<SyncInterval>(24);
  const [authorized, setAuthorized] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState("");
  const [reloading, setReloading] = useState(0);
  const { source, target } = directions[direction];
  const available = providerIds.filter((provider) => session?.providers[provider].available);
  const ready = Boolean(session?.providers[source].connected && session?.providers[target].canWrite);

  useEffect(() => {
    const controller = new AbortController();
    const loadStatus = () => requestJson<SyncResponse>("/api/sync", fallback, { signal: controller.signal }).then((result) => {
      if (!controller.signal.aborted) setData(result);
    }, (failure: unknown) => {
      if (!controller.signal.aborted) setError(errorText(failure, fallback));
    });
    void loadStatus();
    void requestJson<SessionStatus>("/api/session", fallback, { signal: controller.signal }).then((result) => {
      if (controller.signal.aborted) return;
      const availableProviders = providerIds.filter((provider) => result.providers[provider].available);
      if (availableProviders.length >= 2 && !result.demo) {
        const fromUrl = parseDirection(new URLSearchParams(location.search).get("direction"));
        const first = getDirection(availableProviders[0], availableProviders[1]);
        setDirection(fromUrl ?? first ?? defaultDirection);
      }
      setSession(result);
    }, (failure: unknown) => {
      if (!controller.signal.aborted) setError(errorText(failure, fallback));
    });
    const polling = setInterval(() => void loadStatus(), 25_000);
    return () => { controller.abort(); clearInterval(polling); };
  }, [reloading]);

  useEffect(() => {
    if (!data?.available || !ready) return;
    const controller = new AbortController();
    const message = "Playlists could not be loaded for sync.";
    void requestJson<NonNullable<typeof choices>>(`/api/sync?direction=${encodeURIComponent(direction)}`, message, { signal: controller.signal })
      .then((result) => {
        if (controller.signal.aborted) return;
        setChoices(result);
        setChoiceError("");
      }, (failure: unknown) => {
        if (!controller.signal.aborted) setChoiceError(errorText(failure, message));
      });
    return () => controller.abort();
  }, [data?.available, direction, ready]);

  function changeDirection(next: string) {
    const value = parseDirection(next);
    if (!value) return;
    setDirection(value);
    setChoices(undefined);
    setChoiceError("");
    setSourceId("");
    setDestinationId("");
    setAuthorized(false);
  }

  async function connectExamples() {
    setBusy("connect");
    setError("");
    try {
      await requestJson<SessionStatus>("/api/session", actionFallback, postJson({ provider: source }));
      setSession(await requestJson<SessionStatus>("/api/session", actionFallback, postJson({ provider: target })));
    } catch (failure) {
      setError(errorText(failure, actionFallback));
    } finally {
      setBusy("");
    }
  }

  async function createSchedule(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy("create");
    setError("");
    setNotice("");
    try {
      const body = { action: "create", direction, sourceId, destinationId, intervalHours, authorized };
      const schedule = await requestJson<SyncView>("/api/sync", actionFallback, postJson(body));
      setData((current) => current && ({ ...current, schedules: [schedule, ...current.schedules] }));
      setNotice("Schedule saved.");
    } catch (failure) {
      setError(errorText(failure, actionFallback));
    } finally {
      setBusy("");
    }
  }

  async function act(schedule: SyncView, action: Action) {
    if (action === "delete" && !window.confirm(`Delete the schedule for ${schedule.sourceName}?`)) return;
    if (action === "clearQueue" && !window.confirm("Skip all tracks waiting for review?")) return;
    setBusy(schedule.id);
    setError("");
    setNotice("");
    try {
      const result = await requestJson<SyncView | { previewId: string } | { deleted: true }>("/api/sync", actionFallback, postJson({ action, id: schedule.id }));
      if ("previewId" in result) {
        router.push(`/?preview=${encodeURIComponent(result.previewId)}`);
      } else if ("deleted" in result) {
        setData((current) => current && ({ ...current, schedules: current.schedules.filter(({ id }) => id !== schedule.id) }));
        setNotice("Schedule deleted.");
      } else {
        setData((current) => current && ({ ...current, schedules: current.schedules.map((item) => item.id === result.id ? result : item) }));
      }
    } catch (failure) {
      setError(errorText(failure, actionFallback));
      if (action === "review") setReloading((attempt) => attempt + 1);
    } finally {
      setBusy("");
    }
  }

  return (
    <>
      <WorkflowHeader active="sync" demo={data?.demo} />
      <main className={`shell ${styles.main}`}>
        <header className={styles.header}>
          <h1>Sync playlists</h1>
          <p>Check a playlist regularly and copy new tracks to an existing playlist. Uncertain matches go to the review queue.</p>
        </header>
        {error && <p role="alert" className={styles.notice}><CircleAlert size={16} aria-hidden="true" /> {error}</p>}
        {notice && <p className={styles.notice} role="status">{notice}</p>}
        {data?.available === false && <p className={styles.notice}><CircleAlert size={16} aria-hidden="true" /> Scheduled sync needs to be enabled by the server administrator.</p>}
        {data?.available && session && (
          <section className="panel" aria-labelledby="sync-new-heading">
            <div className="section-heading">
              <span className="section-icon"><Plus size={19} aria-hidden="true" /></span>
              <div><h2 id="sync-new-heading">New schedule</h2><p>{data.demo ? "The first check simulates new tracks in the source playlist." : "The schedule watches for tracks added after it is saved."}</p></div>
            </div>
            <form className={styles.form} onSubmit={(event) => void createSchedule(event)}>
              <label>Music services
                <select aria-label="Music services" className="select-control" value={direction} onChange={(event) => changeDirection(event.target.value)}>
                  {Object.entries(directions).filter(([, pair]) => available.includes(pair.source) && available.includes(pair.target)).map(([key, pair]) => (
                    <option key={key} value={key}>{providers[pair.source]} → {providers[pair.target]}</option>
                  ))}
                </select>
              </label>
              {!ready && (data.demo ? (
                <button type="button" className="button button-accent" disabled={Boolean(busy)} onClick={() => void connectExamples()}>Connect demo accounts</button>
              ) : (
                <Link className="button button-outline" href={`/?direction=${encodeURIComponent(direction)}`}>Connect services <ArrowUpRight size={14} aria-hidden="true" /></Link>
              ))}
              {ready && !choices && <p role={choiceError ? "alert" : "status"}>{choiceError || "Loading playlists…"}</p>}
              {choices && <>
                <div className={styles.fields}>
                  <label>Source playlist
                    <select className="select-control" value={sourceId} required onChange={(event) => setSourceId(event.target.value)}>
                      <option value="">Choose playlist</option>
                      {choices.sources.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
                    </select>
                  </label>
                  <label>Destination playlist
                    <select className="select-control" value={destinationId} required onChange={(event) => setDestinationId(event.target.value)}>
                      <option value="">Choose playlist</option>
                      {choices.destinations.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
                    </select>
                  </label>
                  <label>Interval
                    <select className="select-control" value={intervalHours} onChange={(event) => setIntervalHours(Number(event.target.value) as SyncInterval)}>
                      {syncIntervals.map((hours) => <option key={hours} value={hours}>{intervalLabels[hours]}</option>)}
                    </select>
                  </label>
                </div>
                {!data.demo && (
                  <label className={styles.consent}>
                    <input type="checkbox" required checked={authorized} onChange={(event) => setAuthorized(event.target.checked)} />
                    I agree to let MusicTransfer store both account connections encrypted so the schedule can run after I close this page.
                  </label>
                )}
                <button type="submit" className="button button-accent" disabled={Boolean(busy) || !sourceId || !destinationId || (!data.demo && !authorized)}>
                  <Plus size={16} aria-hidden="true" /> {busy === "create" ? "Saving…" : "Save schedule"}
                </button>
              </>}
            </form>
          </section>
        )}
        <section className="panel" aria-labelledby="sync-saved-heading">
          <div className="section-heading">
            <span className="section-icon"><Clock3 size={19} aria-hidden="true" /></span>
            <div><h2 id="sync-saved-heading">Saved schedules</h2><p>MusicTransfer must be running on the server to check playlists. Schedules are kept for 30 days after your last visit here.</p></div>
          </div>
          {!data && <p role="status">Loading schedules…</p>}
          {data?.schedules.length === 0 && <p className={styles.empty}>Your schedules will appear here after you save one.</p>}
          <div className={styles.saved}>
            {data?.schedules.map((schedule) => <ScheduleCard key={schedule.id} schedule={schedule} busy={busy === schedule.id} onAction={(action) => void act(schedule, action)} />)}
          </div>
        </section>
      </main>
    </>
  );
}
