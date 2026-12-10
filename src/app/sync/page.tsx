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
  1: "Varje timme",
  24: "Varje dag",
  168: "Varje vecka",
};

const timeLabel = new Intl.DateTimeFormat("sv-SE", { dateStyle: "medium", timeStyle: "short" });
const fallback = "Det gick inte att läsa scheman. Försök igen.";
const actionFallback = "Det gick inte att uppdatera schemat. Försök igen.";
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
          {running ? "Kontrollerar" : reconnect ? "Anslut igen" : enabled ? "Aktiv" : "Pausad"}
        </span>
      </div>
      <h3 className={styles.playlists}>
        <span>{schedule.sourceName}</span><ArrowRight size={16} aria-hidden="true" />
        {schedule.destinationUrl?.startsWith("https://") ? (
          <a href={schedule.destinationUrl} target="_blank" rel="noreferrer">{schedule.destinationName} <ArrowUpRight size={14} aria-hidden="true" /></a>
        ) : <span>{schedule.destinationName}</span>}
      </h3>
      <dl className={styles.facts}>
        <div><dt>Intervall</dt><dd>{intervalLabels[schedule.intervalHours]}</dd></div>
        <div><dt>Nästa kontroll</dt><dd>{schedule.nextRunAt ? timeLabel.format(schedule.nextRunAt) : "Pausad"}</dd></div>
        <div><dt>Senaste kontroll</dt><dd>{schedule.lastRunAt ? timeLabel.format(schedule.lastRunAt) : "Väntar på första kontrollen"}</dd></div>
        <div><dt>Automatiskt tillagda</dt><dd>{schedule.copied}</dd></div>
      </dl>
      {schedule.message && <p className={styles.notice} role="status"><CircleAlert size={16} aria-hidden="true" /> {schedule.message}</p>}
      {schedule.unconfirmed > 0 && (
        <p className={styles.notice}><CircleAlert size={16} aria-hidden="true" /> {schedule.unconfirmed} låtar har obekräftade skrivningar. Kontrollera målspellistan före ett nytt val.</p>
      )}
      <div className={styles.actions}>
        {schedule.pending > 0 && <button type="button" className="button button-accent" disabled={locked} onClick={() => onAction("review")}><Headphones size={16} aria-hidden="true" /> Granska {schedule.pending} låtar</button>}
        {(reconnect || schedule.locked) && <Link className="button button-outline" href={connectionLink}>Öppna anslutningar <ArrowUpRight size={14} aria-hidden="true" /></Link>}
        {!schedule.locked && (reconnect ? (
          <button type="button" className="button button-outline" disabled={locked} onClick={() => onAction("reconnect")}><RefreshCw size={15} aria-hidden="true" /> Förnya synk</button>
        ) : (
          <>
            <button type="button" className="button button-outline" disabled={locked} onClick={() => onAction("run")}><RefreshCw size={15} aria-hidden="true" /> Kontrollera nu</button>
            <button type="button" className="button button-quiet" disabled={locked} onClick={() => onAction(enabled ? "pause" : "enable")}>
              {enabled ? <><Pause size={15} aria-hidden="true" /> Pausa</> : <><Play size={15} aria-hidden="true" /> Aktivera</>}
            </button>
          </>
        ))}
        {schedule.pending > 0 && <button type="button" className="button button-quiet" disabled={locked} onClick={() => onAction("clearQueue")}>Töm granskningskön</button>}
        <button type="button" className="button button-quiet" disabled={locked} onClick={() => onAction("delete")}><Trash2 size={15} aria-hidden="true" /> Ta bort schema</button>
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
    const message = "Det gick inte att läsa spellistorna för synken.";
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
      setNotice("Schemat sparades.");
    } catch (failure) {
      setError(errorText(failure, actionFallback));
    } finally {
      setBusy("");
    }
  }

  async function act(schedule: SyncView, action: Action) {
    if (action === "delete" && !window.confirm(`Vill du ta bort schemat för ${schedule.sourceName}?`)) return;
    if (action === "clearQueue" && !window.confirm("Vill du hoppa över alla låtar som väntar på granskning?")) return;
    setBusy(schedule.id);
    setError("");
    setNotice("");
    try {
      const result = await requestJson<SyncView | { previewId: string } | { deleted: true }>("/api/sync", actionFallback, postJson({ action, id: schedule.id }));
      if ("previewId" in result) {
        router.push(`/?preview=${encodeURIComponent(result.previewId)}`);
      } else if ("deleted" in result) {
        setData((current) => current && ({ ...current, schedules: current.schedules.filter(({ id }) => id !== schedule.id) }));
        setNotice("Schemat togs bort.");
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
          <h1>Synka spellistor</h1>
          <p>Kontrollera en spellista regelbundet och kopiera nya låtar till en befintlig lista. Osäkra låtträffar hamnar i en granskningskö.</p>
        </header>
        {error && <p role="alert" className={styles.notice}><CircleAlert size={16} aria-hidden="true" /> {error}</p>}
        {notice && <p className={styles.notice} role="status">{notice}</p>}
        {data?.available === false && <p className={styles.notice}><CircleAlert size={16} aria-hidden="true" /> Schemalagd synk behöver aktiveras av serverns administratör.</p>}
        {data?.available && session && (
          <section className="panel" aria-labelledby="sync-new-heading">
            <div className="section-heading">
              <span className="section-icon"><Plus size={19} aria-hidden="true" /></span>
              <div><h2 id="sync-new-heading">Nytt schema</h2><p>{data.demo ? "Den första kontrollen simulerar att källspellistan fått nya låtar." : "Schemat börjar bevaka låtar som läggs till efter att det sparats."}</p></div>
            </div>
            <form className={styles.form} onSubmit={(event) => void createSchedule(event)}>
              <label>Musiktjänster
                <select aria-label="Musiktjänster" className="select-control" value={direction} onChange={(event) => changeDirection(event.target.value)}>
                  {Object.entries(directions).filter(([, pair]) => available.includes(pair.source) && available.includes(pair.target)).map(([key, pair]) => (
                    <option key={key} value={key}>{providers[pair.source]} → {providers[pair.target]}</option>
                  ))}
                </select>
              </label>
              {!ready && (data.demo ? (
                <button type="button" className="button button-accent" disabled={Boolean(busy)} onClick={() => void connectExamples()}>Anslut demokonton</button>
              ) : (
                <Link className="button button-outline" href={`/?direction=${encodeURIComponent(direction)}`}>Anslut tjänsterna <ArrowUpRight size={14} aria-hidden="true" /></Link>
              ))}
              {ready && !choices && <p role={choiceError ? "alert" : "status"}>{choiceError || "Läser spellistor…"}</p>}
              {choices && <>
                <div className={styles.fields}>
                  <label>Källspellista
                    <select className="select-control" value={sourceId} required onChange={(event) => setSourceId(event.target.value)}>
                      <option value="">Välj spellista</option>
                      {choices.sources.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
                    </select>
                  </label>
                  <label>Målspellista
                    <select className="select-control" value={destinationId} required onChange={(event) => setDestinationId(event.target.value)}>
                      <option value="">Välj spellista</option>
                      {choices.destinations.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
                    </select>
                  </label>
                  <label>Intervall
                    <select className="select-control" value={intervalHours} onChange={(event) => setIntervalHours(Number(event.target.value) as SyncInterval)}>
                      {syncIntervals.map((hours) => <option key={hours} value={hours}>{intervalLabels[hours]}</option>)}
                    </select>
                  </label>
                </div>
                {!data.demo && (
                  <label className={styles.consent}>
                    <input type="checkbox" required checked={authorized} onChange={(event) => setAuthorized(event.target.checked)} />
                    Jag godkänner att MusicTransfer sparar de två kontoanslutningarna krypterat så att schemat kan köras när jag har stängt sidan.
                  </label>
                )}
                <button type="submit" className="button button-accent" disabled={Boolean(busy) || !sourceId || !destinationId || (!data.demo && !authorized)}>
                  <Plus size={16} aria-hidden="true" /> {busy === "create" ? "Sparar…" : "Spara schema"}
                </button>
              </>}
            </form>
          </section>
        )}
        <section className="panel" aria-labelledby="sync-saved-heading">
          <div className="section-heading">
            <span className="section-icon"><Clock3 size={19} aria-hidden="true" /></span>
            <div><h2 id="sync-saved-heading">Sparade scheman</h2><p>MusicTransfer behöver vara igång på servern för att köra kontrollerna. Scheman sparas i 30 dagar efter ditt senaste besök här.</p></div>
          </div>
          {!data && <p role="status">Läser scheman…</p>}
          {data?.schedules.length === 0 && <p className={styles.empty}>Här visas dina scheman när du har sparat ett.</p>}
          <div className={styles.saved}>
            {data?.schedules.map((schedule) => <ScheduleCard key={schedule.id} schedule={schedule} busy={busy === schedule.id} onAction={(action) => void act(schedule, action)} />)}
          </div>
        </section>
      </main>
    </>
  );
}
