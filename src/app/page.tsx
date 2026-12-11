"use client";

import {
  ArrowLeftRight,
  ArrowRight,
  ArrowUp,
  Check,
  ChevronDown,
  CircleAlert,
  Disc3,
  Link2,
  ListMusic,
  LoaderCircle,
  LockKeyhole,
  Play,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { defaultDirection, demoExamples, directions, getDirection, isProvider, parseDirection, providerIds, providers, type Provider, type TransferDirection } from "@/lib/direction";
import { connectAppleMusic, prepareAppleMusic } from "@/lib/musickit";
import { savedSongsSourceId, supportsSavedSongsLibrary, type SavedSongsDestination } from "@/lib/saved-song-options";
import { listeningSource, listeningSourceOptions } from "@/lib/listening-options";
import type { Track } from "@/lib/types";
import type { PreviewResponse, SessionStatus, SourcePlaylist, TransferProgress } from "@/lib/workflow-types";
import { BatchPicker, BatchReview, BatchSummary, confirmTransfer, driveTransfer, transferStatusUrl, useBatchTransfer } from "./batch-transfer";
import batchStyles from "./batch-transfer.module.css";
import { DestinationSelect } from "./destination-select";
import { TrackCsvImport } from "./track-csv-controls";
import { PreviewTracks, TransferSummary } from "./transfer-view";
import { errorText, postJson, requestJson, RequestError } from "./workflow-http";
import { PlaylistCover, ProviderRoute, ServiceIcon, WorkflowHeader, WorkflowSteps } from "./workflow-ui";

type Playlist = PreviewResponse["playlist"];

const oauthProviders = ["spotify", "soundcloud", "youtube"] as const;
const oauthReturnKey = "musictransfer-oauth-return";
const oauthReviewKey = "musictransfer-oauth-review";
const savedSongsReturnKey = "musictransfer-saved-songs-return";
const listeningReturnKey = "musictransfer-listening-return";
const previewFallback = "Det gick inte att förhandsgranska spellistan. Försök igen.";

function rememberTransfer(previewId?: string, reviewId?: string): void {
  const url = new URL(window.location.href);
  if (url.searchParams.get("transfer") === (previewId ?? null) && url.searchParams.get("preview") === (reviewId ?? null)) return;
  if (previewId) url.searchParams.set("transfer", previewId);
  else url.searchParams.delete("transfer");
  if (reviewId) url.searchParams.set("preview", reviewId);
  else url.searchParams.delete("preview");
  window.history.replaceState(window.history.state, "", url);
}

export default function MusicTransfer() {
  const [direction, setDirection] = useState<TransferDirection>(defaultDirection);
  const [session, setSession] = useState<SessionStatus>();
  const [sessionError, setSessionError] = useState("");
  const [sessionAttempt, setSessionAttempt] = useState(0);
  const [connecting, setConnecting] = useState<Provider>();
  const [connectionError, setConnectionError] = useState("");
  const [appleReady, setAppleReady] = useState(false);
  const [appleError, setAppleError] = useState("");
  const [appleAttempt, setAppleAttempt] = useState(0);
  const [playlists, setPlaylists] = useState<Playlist[]>();
  const [savedSongs, setSavedSongs] = useState<SourcePlaylist>();
  const [savedSongsDestination, setSavedSongsDestination] = useState<SavedSongsDestination>("playlist");
  const [playlistError, setPlaylistError] = useState("");
  const [playlistAttempt, setPlaylistAttempt] = useState(0);
  const [playlistId, setPlaylistId] = useState("");
  const [destinationId, setDestinationId] = useState("");
  const [preview, setPreview] = useState<PreviewResponse>();
  const [previewBusy, setPreviewBusy] = useState(false);
  const [previewError, setPreviewError] = useState("");
  const [copyBusy, setCopyBusy] = useState(false);
  const [copyError, setCopyError] = useState("");
  const [progress, setProgress] = useState<TransferProgress>();
  const [restoreId, setRestoreId] = useState<string>();
  const [restorePreviewId, setRestorePreviewId] = useState<string>();
  const [restoreAttempt, setRestoreAttempt] = useState(0);
  const [batchMode, setBatchMode] = useState(false);
  const [batchDemoBusy, setBatchDemoBusy] = useState(false);
  const batch = useBatchTransfer(direction, () => setSessionAttempt((attempt) => attempt + 1));
  const live = session?.demo === false;
  const { source, target, sourceName, targetName } = directions[direction];
  const sourceAccount = session?.providers[source];
  const targetAccount = session?.providers[target];
  const needsWrite = Boolean(targetAccount?.connected && !targetAccount.canWrite);
  const ready = Boolean(sourceAccount?.available && sourceAccount.connected && targetAccount?.available && targetAccount.connected && !needsWrite);
  const targetReady = Boolean(targetAccount?.available && targetAccount.connected && targetAccount.canWrite);
  const copyReady = preview?.targetOnly || progress?.targetOnly ? targetReady : ready;
  const includesApple = source === "apple" || target === "apple";
  const loadAppleKit = live && includesApple && session?.providers.apple.available;
  const previewId = preview?.previewId;
  const transferEnded = progress?.state === "completed" || progress?.state === "interrupted";
  const hasPreview = batchMode ? Boolean(batch.active?.preview) : Boolean(preview);
  const copying = batchMode ? batch.started : Boolean(progress) || copyBusy;
  const workflowStep = copying ? 3 : hasPreview ? 2 : ready ? 1 : 0;
  const busy = Boolean(connecting) || previewBusy || copyBusy || Boolean(batch.busy) || batchDemoBusy;
  const reviewingSavedSongs = playlistId === savedSongsSourceId;
  const canSaveToLibrary = supportsSavedSongsLibrary(target);
  const needsSavedRead = reviewingSavedSongs && sourceAccount?.savedSongsCanRead === false;
  const needsSavedWrite = reviewingSavedSongs && savedSongsDestination === "library" && targetAccount?.savedSongsCanSave === false;
  const listening = listeningSource(playlistId);
  const listeningOptions = listeningSourceOptions(source);
  const needsListeningAccess = source === "spotify" && (listening?.intent === "recently-played"
    ? sourceAccount?.canReadRecentTracks === false : listening?.intent === "top-tracks" && sourceAccount?.canReadTopTracks === false);

  useEffect(() => {
    const controller = new AbortController();
    const fallback = "Det gick inte att läsa anslutningarna. Försök igen.";
    requestJson<SessionStatus>("/api/session", fallback, { signal: controller.signal })
      .then((status) => {
        if (controller.signal.aborted) return;
        const url = new URL(window.location.href);
        const savedDirection = parseDirection(url.searchParams.get("direction"));
        const available = providerIds.filter((provider) => status.providers[provider].available);
        const configuredDirection = available.length >= 2 ? getDirection(available[0], available[1]) : undefined;
        if (savedDirection || configuredDirection) setDirection(savedDirection ?? configuredDirection ?? defaultDirection);
        const returningProvider = oauthProviders.find((provider) => url.searchParams.has(provider));
        if (returningProvider) {
          const result = url.searchParams.get(returningProvider);
          const name = providers[returningProvider];
          if (result === "denied") {
            setConnectionError(`Åtkomst till ${name} nekades. Kontrollera att kontot har tillgång och godkänn behörigheten för överföringen.`);
          } else if (result === "error") {
            setConnectionError(`${name} kunde inte anslutas. Försök igen.`);
          }
          const previous = sessionStorage.getItem(oauthReturnKey);
          if (previous) url.searchParams.set("transfer", previous);
          sessionStorage.removeItem(oauthReturnKey);
          const previousReview = sessionStorage.getItem(oauthReviewKey);
          if (previousReview) url.searchParams.set("preview", previousReview);
          sessionStorage.removeItem(oauthReviewKey);
          if (url.searchParams.get("intent") === "saved-songs") {
            setPlaylistId(savedSongsSourceId);
            setSavedSongsDestination(sessionStorage.getItem(savedSongsReturnKey) === "library" ? "library" : "playlist");
            sessionStorage.removeItem(savedSongsReturnKey);
            url.searchParams.delete("intent");
          }
          const returningIntent = url.searchParams.get("intent");
          if (returningIntent === "recently-played" || returningIntent === "top-tracks") {
            const previousListening = listeningSource(sessionStorage.getItem(listeningReturnKey));
            setPlaylistId(previousListening?.intent === returningIntent ? previousListening.id
              : returningIntent === "recently-played" ? "recently-played" : "top-tracks-medium");
            sessionStorage.removeItem(listeningReturnKey);
            url.searchParams.delete("intent");
          }
          url.searchParams.delete(returningProvider);
          window.history.replaceState(window.history.state, "", url);
        }
        const savedTransferId = url.searchParams.get("transfer") || undefined;
        setRestoreId(savedTransferId);
        setRestorePreviewId(savedTransferId ? undefined : url.searchParams.get("preview") || undefined);
        setSession(status);
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setSessionError(errorText(error, fallback));
      });
    return () => controller.abort();
  }, [sessionAttempt]);

  useEffect(() => {
    if (!session || !restoreId) return;
    const controller = new AbortController();
    const fallback = "Det gick inte att läsa sparad kopieringsstatus.";
    requestJson<TransferProgress>(transferStatusUrl(restoreId), fallback, { signal: controller.signal })
      .then((saved) => {
        if (controller.signal.aborted) return;
        setDirection(saved.direction);
        setProgress(saved);
        setCopyError("");
        setRestoreId(undefined);
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setCopyError(errorText(error, fallback));
        if (error instanceof RequestError && error.status === 404) {
          setRestoreId(undefined);
          rememberTransfer();
        }
      });
    return () => controller.abort();
  }, [session, restoreId, restoreAttempt]);

  useEffect(() => {
    if (!session || !restorePreviewId) return;
    const controller = new AbortController();
    const fallback = "Det gick inte att läsa den sparade förhandsgranskningen.";
    requestJson<PreviewResponse>(`/api/preview?previewId=${encodeURIComponent(restorePreviewId)}`, fallback, { signal: controller.signal })
      .then((saved) => {
        if (controller.signal.aborted) return;
        setDirection(saved.direction);
        setPreview(saved);
        setPlaylistId(saved.playlist.id);
        setPreviewError("");
        setRestorePreviewId(undefined);
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setPreviewError(errorText(error, fallback));
        if (error instanceof RequestError && error.status === 404) {
          setRestorePreviewId(undefined);
          rememberTransfer();
        }
      });
    return () => controller.abort();
  }, [session, restorePreviewId, restoreAttempt]);

  useEffect(() => {
    if (!loadAppleKit) return;
    let active = true;
    prepareAppleMusic().then(() => {
      if (active) setAppleReady(true);
    }).catch((error: unknown) => {
      if (active) setAppleError(errorText(error, "Det gick inte att läsa in Apple Music."));
    });
    return () => { active = false; };
  }, [loadAppleKit, appleAttempt]);

  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    const fallback = `Det gick inte att hämta dina spellistor från ${sourceName}.`;
    requestJson<{ playlists: Playlist[]; savedSongs?: SourcePlaylist }>(`/api/playlists?direction=${direction}`, fallback, { signal: controller.signal })
      .then(({ playlists, savedSongs }) => {
        if (controller.signal.aborted) return;
        setPlaylists(playlists);
        setSavedSongs(savedSongs);
        setPlaylistError("");
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setPlaylistError(errorText(error, fallback));
        if (error instanceof RequestError && error.status === 401) {
          setPlaylists(undefined);
          setSavedSongs(undefined);
          setSessionAttempt((attempt) => attempt + 1);
        }
      });
    return () => controller.abort();
  }, [direction, sourceName, ready, playlistAttempt]);

  useEffect(() => {
    if (previewId) document.getElementById("preview-title")?.focus();
  }, [previewId]);

  useEffect(() => {
    if (transferEnded) document.getElementById("result-title")?.focus();
  }, [transferEnded]);

  async function connect(provider: Provider, intent?: "saved-songs" | "recently-played" | "top-tracks") {
    if (!session?.providers[provider].available || busy) return;
    setConnectionError("");
    setConnecting(provider);
    const fallback = "Anslutningen misslyckades. Försök igen.";
    if (!session.demo && provider !== "apple") {
      const currentTransferId = progress?.previewId ?? restoreId;
      if (currentTransferId) sessionStorage.setItem(oauthReturnKey, currentTransferId);
      const currentReviewId = new URL(window.location.href).searchParams.get("preview");
      if (!currentTransferId && currentReviewId) sessionStorage.setItem(oauthReviewKey, currentReviewId);
      const params = new URLSearchParams({ direction });
      if (intent) {
        params.set("intent", intent);
        if (intent === "saved-songs") sessionStorage.setItem(savedSongsReturnKey, savedSongsDestination);
        else sessionStorage.setItem(listeningReturnKey, playlistId);
      }
      window.location.assign(new URL(`/api/${provider}/connect?${params}`, window.location.origin).href);
      return;
    }
    try {
      if (session.demo) {
        await requestJson<unknown>("/api/session", fallback, postJson({ provider }));
      } else {
        await connectAppleMusic();
        const currentTransferId = progress?.previewId ?? restoreId;
        if (currentTransferId) {
          setPreview(undefined);
          setProgress(undefined);
          setRestoreId(currentTransferId);
          setRestoreAttempt((attempt) => attempt + 1);
        } else {
          const currentReviewId = new URL(window.location.href).searchParams.get("preview");
          if (currentReviewId) {
            setPreview(undefined);
            setRestorePreviewId(currentReviewId);
          } else {
            clearPreview();
          }
        }
      }
      setSession(await requestJson<SessionStatus>("/api/session", fallback));
    } catch (error) {
      setConnectionError(errorText(error, fallback));
    } finally {
      setConnecting(undefined);
    }
  }

  function clearPreview() {
    setPreview(undefined);
    setPreviewError("");
    setCopyError("");
    setProgress(undefined);
    setRestoreId(undefined);
    setRestorePreviewId(undefined);
    rememberTransfer();
  }

  function changeDirection(next: TransferDirection | undefined) {
    if (!next || next === direction || busy) return;
    const url = new URL(window.location.href);
    url.searchParams.set("direction", next);
    window.history.replaceState(window.history.state, "", url);
    setDirection(next);
    setConnectionError("");
    setPlaylists(undefined);
    setSavedSongs(undefined);
    setDestinationId("");
    setSavedSongsDestination("playlist");
    setPlaylistId("");
    setPlaylistError("");
    batch.clear();
    clearPreview();
  }

  async function connectDemoPair(demoSession: SessionStatus, fallback: string) {
    let current = demoSession;
    for (const provider of [source, target]) {
      if (current.providers[provider].connected) continue;
      current = await requestJson<SessionStatus>("/api/session", fallback, postJson({ provider }));
      setSession(current);
    }
  }

  async function loadPreview(input: { playlistId: string } | { csv: string; name: string }, demoSession?: SessionStatus) {
    clearPreview();
    setPreviewBusy(true);
    try {
      if (demoSession) {
        await connectDemoPair(demoSession, previewFallback);
      }
      setPlaylistId("playlistId" in input ? input.playlistId : "");
      const library = "playlistId" in input && input.playlistId === savedSongsSourceId && savedSongsDestination === "library";
      setPreview(await requestJson<PreviewResponse>("/api/preview", previewFallback, postJson({
        ...input, direction,
        destinationId: library || demoSession ? undefined : destinationId || undefined,
        savedSongsDestination: library ? "library" : undefined,
      })));
    } catch (error) {
      setPreviewError(errorText(error, previewFallback));
      if (error instanceof RequestError && error.status === 401) {
        setSessionAttempt((attempt) => attempt + 1);
      }
    } finally {
      setPreviewBusy(false);
    }
  }

  async function openBatchDemo(demoSession: SessionStatus) {
    if (busy) return;
    setBatchMode(true);
    setBatchDemoBusy(true);
    clearPreview();
    try {
      await connectDemoPair(demoSession, previewFallback);
      const response = await requestJson<{ playlists: Playlist[] }>(`/api/playlists?direction=${direction}`, previewFallback);
      setPlaylists(response.playlists);
      await batch.loadPreviews(response.playlists.map((playlist) => ({ playlist })));
    } catch (error) {
      setPlaylistError(errorText(error, previewFallback));
    } finally {
      setBatchDemoBusy(false);
    }
  }

  function submitPreview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (ready && playlistId && !busy && !needsSavedRead && !needsSavedWrite && !needsListeningAccess) void loadPreview({ playlistId });
  }

  function selectCandidate(position: number, trackId: string | null) {
    setPreview((current) => current && {
      ...current,
      rows: current.rows.map((row) => row.position === position && row.selectedId !== trackId
        ? { ...row, selectedId: trackId, alreadyPresent: false } : row),
    });
    setCopyError("");
  }

  async function searchCatalog(position: number, query: string, signal: AbortSignal): Promise<Track[]> {
    const { matches } = await requestJson<{ matches: Track[] }>(
      "/api/preview/search",
      "Det gick inte att söka i katalogen.",
      { ...postJson({ previewId, position, query }), signal },
    );
    return matches;
  }

  function chooseSearchMatch(position: number, candidate: Track) {
    setPreview((current) => current && {
      ...current,
      rows: current.rows.map((row) => row.position !== position ? row : {
        ...row,
        candidates: row.candidates.some(({ id }) => id === candidate.id) ? row.candidates : [...row.candidates, candidate],
        selectedId: candidate.id,
        alreadyPresent: row.selectedId === candidate.id && row.alreadyPresent,
      }),
    });
    setCopyError("");
  }

  async function copyPlaylist() {
    const id = progress?.previewId ?? previewId;
    if (!id || !copyReady || connecting || copyBusy || transferEnded) return;
    const selections = preview?.rows.map(({ position, selectedId }) => ({ position, trackId: selectedId }));
    if (!progress && !selections?.some(({ trackId }) => trackId !== null)) return;

    setCopyBusy(true);
    setCopyError("");
    const fallback = "Det gick inte att hämta kopieringsstatus. Kontrollera din anslutning och försök igen.";
    try {
      rememberTransfer(id);
      const statusUrl = transferStatusUrl(id);
      const current = progress
        ? await requestJson<TransferProgress>(statusUrl, fallback)
        : await confirmTransfer(id, selections ?? []);
      setProgress(current);
      await driveTransfer(current, setProgress);
    } catch (error) {
      setCopyError(errorText(error, fallback));
      if (error instanceof RequestError && error.status === 401) {
        setSessionAttempt((attempt) => attempt + 1);
      }
    } finally {
      setCopyBusy(false);
    }
  }

  function applyRetryPreview(retry: PreviewResponse) {
    clearPreview();
    setPlaylistId(retry.playlist.id);
    setPreview(retry);
    rememberTransfer(undefined, retry.previewId);
  }

  function showBatchTransfer(id: string) {
    setBatchMode(false);
    clearPreview();
    setRestoreId(id);
    rememberTransfer(id);
  }

  const selectedPlaylist: SourcePlaylist | undefined = reviewingSavedSongs ? savedSongs : listening ?? playlists?.find((playlist) => playlist.id === playlistId);
  const playlistDetails = selectedPlaylist
    ? [selectedPlaylist.owner, typeof selectedPlaylist.trackCount === "number" ? `${selectedPlaylist.trackCount} låtar` : undefined].filter(Boolean).join(" · ")
    : "";

  return (
    <>
      <a className="skip-link" href="#connections">Till överföringen</a>
      <WorkflowHeader active="playlists" demo={session?.demo} />

      <main className="shell">
        <section className="hero" aria-labelledby="page-title">
          <div className="hero-copy">
            <div aria-live="polite"><ProviderRoute direction={direction} /></div>
            <h1 id="page-title">Ta med {batchMode ? "dina" : "din"}<br className="hero-break" /> <em>{batchMode ? "spellistor." : "spellista."}</em></h1>
            <p>Kopiera spellistor mellan Spotify, Apple Music, SoundCloud och YouTube Music. Lyssna på föreslagna versioner innan du väljer.</p>
            <div className={`hero-actions ${batchStyles.heroActions}`}>
              {batchMode ? (
                <a className="button button-accent" href={batch.started ? "#transfer" : hasPreview ? "#review" : "#playlist"}>
                  {batch.started ? "Visa överföringen" : hasPreview ? "Granska låtar" : "Välj spellistor"} <ArrowRight size={17} aria-hidden="true" />
                </a>
              ) : progress ? (
                <a className="button button-accent" href="#transfer">Visa överföringen <ArrowRight size={17} aria-hidden="true" /></a>
              ) : preview ? (
                <a className="button button-accent" href="#review">Granska låtar <ArrowRight size={17} aria-hidden="true" /></a>
              ) : session?.demo ? (
                <>
                  <button className="button button-accent" type="button" disabled={busy || Boolean(restoreId) || Boolean(restorePreviewId)} onClick={() => void loadPreview({ playlistId: demoExamples[source] }, session)}>
                    {previewBusy ? <>Öppnar demon <LoaderCircle size={16} className="spin" aria-hidden="true" /></> : <><Play size={16} aria-hidden="true" /> Prova en spellista</>}
                  </button>
                  <button className="button button-dark" type="button" disabled={busy || Boolean(restoreId) || Boolean(restorePreviewId)} onClick={() => void openBatchDemo(session)}>
                    <ListMusic size={16} aria-hidden="true" /> Prova flera spellistor
                  </button>
                </>
              ) : (
                <a className="button button-accent" href={ready ? "#playlist" : "#connections"}>
                  {ready ? "Välj en spellista" : "Anslut dina tjänster"} <ArrowRight size={17} aria-hidden="true" />
                </a>
              )}
            </div>
          </div>
        </section>

        <WorkflowSteps active={workflowStep} hasPreview={hasPreview} />

        <div className="dashboard">
          <div className="workspace">
            <section className="panel" id="connections" aria-labelledby="services-title">
              <div className="section-heading section-with-action">
                <span className="section-icon" aria-hidden="true"><Link2 size={20} /></span>
                <div className="section-name">
                  <h2 id="services-title">Anslut dina tjänster</h2>
                  <p>{session?.demo ? "Anslut demokonton för att prova flödet." : "Välj varifrån och vart du vill kopiera."}</p>
                </div>
                <button type="button" className="button button-quiet direction-switch" disabled={busy} onClick={() => changeDirection(getDirection(target, source))}>
                  <ArrowLeftRight size={16} aria-hidden="true" /> Byt riktning
                </button>
              </div>
              {sessionError && (
                <div className="notice error-notice" role="alert">
                  <CircleAlert size={18} aria-hidden="true" />
                  <div>
                    <p>{sessionError}</p>
                    <button className="text-button" type="button" onClick={() => {
                      setSessionError("");
                      setSessionAttempt((attempt) => attempt + 1);
                    }}>Försök igen</button>
                  </div>
                </div>
              )}
              {connectionError && <p className="notice error-notice" role="alert"><CircleAlert size={18} aria-hidden="true" />{connectionError}</p>}
              {includesApple && appleError && (
                <div className="notice error-notice" role="alert">
                  <CircleAlert size={18} aria-hidden="true" />
                  <div>
                    <p>{appleError}</p>
                    <button className="text-button" type="button" onClick={() => {
                      setAppleError("");
                      setAppleAttempt((attempt) => attempt + 1);
                    }}>Försök läsa in Apple Music igen</button>
                  </div>
                </div>
              )}
              <div className="service-list">
                {([["source", source], ["target", target]] as const).map(([role, provider]) => {
                  const isSource = role === "source";
                  const name = providers[provider];
                  const account = session?.providers[provider];
                  const connected = account?.connected && (isSource || account.canWrite);
                  const needsProviderWrite = !isSource && needsWrite;
                  const preparingApple = live && provider === "apple" && !appleReady;
                  const disabled = !account?.available || busy || preparingApple;
                  return (
                    <div className={`service-row service-${provider}`} key={role}>
                      <div className="service-main">
                        <ServiceIcon provider={provider} />
                        <div className="service-selector">
                          <label htmlFor={`service-${role}`}>{isSource ? "Källtjänst" : "Måltjänst"}</label>
                          <div className="select-shell">
                            <select
                              className="select-control"
                              id={`service-${role}`}
                              value={provider}
                              disabled={busy}
                              onChange={(event) => {
                                const next = event.target.value;
                                if (!isProvider(next)) return;
                                changeDirection(isSource ? getDirection(next, target) : getDirection(source, next));
                              }}
                            >
                              {providerIds.map((option) => (
                                <option key={option} value={option} disabled={option === (isSource ? target : source)}>
                                  {providers[option]}{session?.providers[option].available === false ? " (ej konfigurerad)" : ""}
                                </option>
                              ))}
                            </select>
                            <ChevronDown size={14} className="select-chevron" aria-hidden="true" />
                          </div>
                        </div>
                      </div>
                      {account?.available === false ? (
                        <span className="service-unavailable">Ej konfigurerad</span>
                      ) : connected ? (
                        <div className="service-state">
                          <span className="connection-badge"><Check size={14} aria-hidden="true" /> Ansluten</span>
                          {!session?.demo && (
                            <button
                              className="text-button"
                              type="button"
                              aria-label={`Anslut ${name} igen`}
                              disabled={disabled}
                              onClick={() => void connect(provider)}
                            >{connecting === provider ? "Ansluter…" : "Anslut igen"}</button>
                          )}
                        </div>
                      ) : (
                        <button
                          className="button button-outline"
                          type="button"
                          disabled={disabled}
                          onClick={() => void connect(provider)}
                        >
                          {connecting === provider ? <><LoaderCircle size={16} className="spin" aria-hidden="true" /> Ansluter…</> : preparingApple && !appleError ? "Läser in…" : needsProviderWrite
                            ? `Ge ${name} skrivbehörighet` : `Anslut ${name}`}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>

            <section className="panel" id="playlist" aria-labelledby="playlist-title">
              <div className="section-heading">
                <span className="section-icon" aria-hidden="true"><ListMusic size={20} /></span>
                <div>
                  <h2 id="playlist-title">{batchMode ? "Välj spellistor" : "Välj en spellista"}</h2>
                  <p>{ready ? `Välj från ${sourceName}.` : "Anslut båda tjänsterna för att se dina spellistor."}</p>
                </div>
              </div>
              <div className={`review-filters ${batchStyles.mode}`} role="group" aria-label="Antal spellistor">
                <button className="review-filter" type="button" aria-pressed={!batchMode} disabled={busy} onClick={() => setBatchMode(false)}>En spellista</button>
                <button className="review-filter" type="button" aria-pressed={batchMode} disabled={busy} onClick={() => setBatchMode(true)}>Flera spellistor</button>
              </div>
              {playlistError && (
                <div className="notice error-notice" role="alert">
                  <CircleAlert size={18} aria-hidden="true" />
                  <div>
                    <p>{playlistError}</p>
                    <button className="text-button" type="button" onClick={() => {
                      setPlaylistError("");
                      setPlaylistAttempt((attempt) => attempt + 1);
                    }}>Hämta spellistor igen</button>
                  </div>
                </div>
              )}
              {batchMode ? <>
                {!playlists && ready && !playlistError && <p className="empty-review" role="status">Hämtar spellistor…</p>}
                <BatchPicker batch={batch} playlists={playlists} locked={!ready || busy} />
              </> : <>
                <form className="playlist-form" onSubmit={submitPreview}>
                  <div className="select-shell playlist-picker">
                    <ListMusic size={20} aria-hidden="true" className="select-icon" />
                    <select
                      className="select-control"
                      aria-label={`${sourceName}-spellista`}
                      value={playlistId}
                      disabled={!ready || (!playlists?.length && !savedSongs && listeningOptions.length === 0) || busy}
                      onChange={(event) => {
                        setPlaylistId(event.target.value);
                        setSavedSongsDestination("playlist");
                        clearPreview();
                      }}
                    >
                      <option value="">
                        {needsWrite ? `Ge ${targetName} skrivbehörighet först` : !ready ? "Anslut båda tjänsterna först" : `Välj innehåll från ${sourceName}`}
                      </option>
                      {playlists?.map((playlist) => <option value={playlist.id} key={playlist.id}>{playlist.name}</option>)}
                      {savedSongs && <option value={savedSongs.id}>{savedSongs.name}</option>}
                      {listeningOptions.length > 0 && <optgroup label="Lyssningsaktivitet">
                        {listeningOptions.map(({ id, name }) => <option value={id} key={id}>{name}</option>)}
                      </optgroup>}
                    </select>
                    <ChevronDown size={17} aria-hidden="true" className="select-chevron" />
                  </div>
                  <button className="button button-dark" type="submit" disabled={!ready || !playlistId || busy || needsSavedRead || needsSavedWrite || needsListeningAccess}>
                    {previewBusy ? <>Söker låtträffar <LoaderCircle size={17} className="spin" aria-hidden="true" /></> : <>Förhandsgranska <ArrowRight size={17} aria-hidden="true" /></>}
                  </button>
                </form>
                {reviewingSavedSongs && ready && canSaveToLibrary && (
                  <fieldset className={batchStyles.libraryOptions} disabled={busy}>
                    <legend>Spara gillade låtar</legend>
                    <label><input type="radio" name="saved-songs-destination" checked={savedSongsDestination === "playlist"} onChange={() => {
                      setSavedSongsDestination("playlist");
                      clearPreview();
                    }} /> I en spellista</label>
                    <label><input type="radio" name="saved-songs-destination" checked={savedSongsDestination === "library"} onChange={() => {
                      setSavedSongsDestination("library");
                      setDestinationId("");
                      clearPreview();
                    }} /> Direkt i {targetName}-biblioteket</label>
                    {target === "apple" && savedSongsDestination === "library" && <p>Apple Music kan behöva tid för att bekräfta att låtarna lagts till.</p>}
                  </fieldset>
                )}
                {(needsSavedRead || needsSavedWrite) && (
                  <button className={`button button-outline ${batchStyles.extra}`} type="button" disabled={busy} onClick={() => void connect("spotify", "saved-songs")}>
                    {needsSavedRead ? "Ge Spotify läsbehörighet för gillade låtar" : "Ge Spotify behörighet att spara låtar"}
                  </button>
                )}
                {needsListeningAccess && listening && (
                  <button className={`button button-outline ${batchStyles.extra}`} type="button" disabled={busy} onClick={() => void connect("spotify", listening.intent)}>
                    {listening.intent === "recently-played" ? "Ge Spotify läsbehörighet för nyligen spelade låtar" : "Ge Spotify läsbehörighet för topplåtar"}
                  </button>
                )}
                {targetReady && !(reviewingSavedSongs && savedSongsDestination === "library") && (
                  <DestinationSelect key={`${direction}:${ready}`} direction={direction} disabled={busy} value={destinationId} targetOnly={!ready} onChange={(id) => {
                    setDestinationId(id);
                    clearPreview();
                  }} />
                )}
                <div className={batchStyles.extra}>
                  <TrackCsvImport disabled={!targetReady || busy} onImport={(input) => loadPreview(input)} />
                </div>
                {selectedPlaylist && !preview && (
                  <div className="playlist-selection">
                    <PlaylistCover playlist={selectedPlaylist} />
                    <div><strong>{selectedPlaylist.name}</strong>{playlistDetails && <span>{playlistDetails}</span>}</div>
                  </div>
                )}
                {previewError && <p className="notice error-notice" role="alert"><CircleAlert size={18} aria-hidden="true" />{previewError}</p>}
                {restorePreviewId && previewError && (
                  <button className="button button-outline" type="button" onClick={() => {
                    setPreviewError("");
                    setRestoreAttempt((attempt) => attempt + 1);
                  }}>Hämta sparad förhandsgranskning igen</button>
                )}
              </>}
            </section>

            {batchMode ? <BatchReview batch={batch} locked={!ready || busy} /> : preview && (
              <PreviewTracks
                key={preview.previewId}
                preview={preview}
                locked={!copyReady || busy || Boolean(progress)}
                onSelect={selectCandidate}
                onSearch={searchCatalog}
                onChooseMatch={chooseSearchMatch}
              />
            )}
          </div>

          <div className="sidebar" id="transfer">
            {batchMode ? (
              <BatchSummary batch={batch} direction={direction} targetName={targetName} locked={!ready || busy} openTransfer={showBatchTransfer} />
            ) : (
              <TransferSummary
                preview={preview}
                progress={progress}
                busy={copyBusy}
                blocked={!copyReady || Boolean(connecting)}
                error={copyError}
                copy={() => void copyPlaylist()}
                demo={session?.demo ?? false}
                targetName={targetName}
                direction={direction}
                onRetry={applyRetryPreview}
              />
            )}
            {!batchMode && restoreId && !progress && copyError && (
              <button className="button button-outline" type="button" disabled={!session} onClick={() => {
                setCopyError("");
                setRestoreAttempt((attempt) => attempt + 1);
              }}>Hämta sparad status igen</button>
            )}
            <Link className="button button-quiet" href="/history">Visa överföringshistorik</Link>
            <div className="privacy-note">
              <span aria-hidden="true"><LockKeyhole size={17} /></span>
              <p>{!batchMode && (preview?.targetOnly || progress?.targetOnly)
                ? "Din ursprungliga CSV-fil finns kvar på din enhet."
                : batchMode ? `Dina ursprungliga spellistor finns kvar i ${sourceName}.` : `Din ursprungliga spellista finns kvar i ${sourceName}.`}</p>
            </div>
          </div>
        </div>

        <footer className="footer">
          <Disc3 size={17} aria-hidden="true" />
          <span>MusicTransfer</span>
          <a href="#page-title" aria-label="Till sidans början"><ArrowUp size={16} aria-hidden="true" /></a>
        </footer>
      </main>
    </>
  );
}
