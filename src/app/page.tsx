"use client";

import {
  ArrowLeftRight,
  ArrowRight,
  ArrowUp,
  AudioLines,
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
import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { defaultDirection, directions, parseDirection, type TransferDirection } from "@/lib/direction";
import { connectAppleMusic, prepareAppleMusic } from "@/lib/musickit";
import type { Track } from "@/lib/types";
import type { PreviewResponse, SessionStatus, TransferProgress } from "@/lib/workflow-types";
import { PreviewTracks, TransferSummary } from "./transfer-view";
import { PlaylistCover, ProviderRoute, ServiceIcon, WorkflowSteps } from "./workflow-ui";

type Provider = "spotify" | "apple";
type Playlist = PreviewResponse["playlist"];

const services = [
  { provider: "spotify", name: "Spotify" },
  { provider: "apple", name: "Apple Music" },
] as const;

const spotifyReturnKey = "musictransfer-spotify-return";
const demoExample = { "spotify-to-apple": "kvallsskiftet", "apple-to-spotify": "studiofavoriter" };

class RequestError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

async function requestJson<T>(path: string, fallback: string, options?: RequestInit): Promise<T> {
  const response = await fetch(path, { ...options, cache: "no-store" });
  const body: unknown = await response.json().catch(() => undefined);
  if (!response.ok || !body) {
    const message = typeof body === "object" && body !== null && "error" in body
      ? body.error
      : undefined;
    throw new RequestError(typeof message === "string" ? message : fallback, response.status);
  }
  return body as T;
}

function postJson(body: unknown): RequestInit {
  return {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  };
}

function errorText(error: unknown, fallback: string) {
  return error instanceof Error && !(error instanceof TypeError) ? error.message : fallback;
}

function transferStatusUrl(previewId: string): string {
  return `/api/transfer?previewId=${encodeURIComponent(previewId)}`;
}

function rememberTransfer(previewId?: string): void {
  const url = new URL(window.location.href);
  if (url.searchParams.get("transfer") === (previewId ?? null)) return;
  if (previewId) url.searchParams.set("transfer", previewId);
  else url.searchParams.delete("transfer");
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
  const [playlistError, setPlaylistError] = useState("");
  const [playlistAttempt, setPlaylistAttempt] = useState(0);
  const [playlistId, setPlaylistId] = useState("");
  const [preview, setPreview] = useState<PreviewResponse>();
  const [previewBusy, setPreviewBusy] = useState(false);
  const [previewError, setPreviewError] = useState("");
  const [copyBusy, setCopyBusy] = useState(false);
  const [copyError, setCopyError] = useState("");
  const [progress, setProgress] = useState<TransferProgress>();
  const [restoreId, setRestoreId] = useState<string>();
  const [restoreAttempt, setRestoreAttempt] = useState(0);
  const live = session?.demo === false;
  const reverse = direction === "apple-to-spotify";
  const { sourceName, targetName } = directions[direction];
  const orderedServices = reverse ? [services[1], services[0]] : services;
  const needsSpotifyWrite = reverse && Boolean(session?.spotifyConnected && !session.spotifyCanWrite);
  const accountsConnected = Boolean(session?.spotifyConnected && session.appleConnected);
  const ready = accountsConnected && !needsSpotifyWrite;
  const previewId = preview?.previewId;
  const transferEnded = progress?.state === "completed" || progress?.state === "interrupted";
  const workflowStep = progress || copyBusy ? 3 : preview ? 2 : ready ? 1 : 0;
  const busy = Boolean(connecting) || previewBusy || copyBusy;

  useEffect(() => {
    const controller = new AbortController();
    const fallback = "Det gick inte att läsa anslutningarna. Försök igen.";
    requestJson<SessionStatus>("/api/session", fallback, { signal: controller.signal })
      .then((status) => {
        if (controller.signal.aborted) return;
        const url = new URL(window.location.href);
        const savedDirection = parseDirection(url.searchParams.get("direction"));
        if (savedDirection) setDirection(savedDirection);
        const spotifyStatus = url.searchParams.get("spotify");
        if (spotifyStatus === "denied") {
          setConnectionError("Spotify-åtkomst nekades. Godkänn behörigheten för överföringen och kontrollera att ditt konto har tillgång till Spotify-appen.");
        } else if (spotifyStatus === "error") {
          setConnectionError("Spotify kunde inte anslutas. Försök igen.");
        }
        if (spotifyStatus) {
          const previous = sessionStorage.getItem(spotifyReturnKey);
          if (previous) url.searchParams.set("transfer", previous);
          sessionStorage.removeItem(spotifyReturnKey);
          url.searchParams.delete("spotify");
          window.history.replaceState(window.history.state, "", url);
        }
        setRestoreId(url.searchParams.get("transfer") || undefined);
        setSession(status);
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setSessionError(errorText(error, fallback));
      });
    return () => controller.abort();
  }, [sessionAttempt]);

  useEffect(() => {
    if (!accountsConnected || !restoreId) return;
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
  }, [accountsConnected, restoreId, restoreAttempt]);

  useEffect(() => {
    if (!live) return;
    let active = true;
    prepareAppleMusic().then(() => {
      if (active) setAppleReady(true);
    }).catch((error: unknown) => {
      if (active) setAppleError(errorText(error, "Det gick inte att läsa in Apple Music."));
    });
    return () => { active = false; };
  }, [live, appleAttempt]);

  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    const fallback = `Det gick inte att hämta dina spellistor från ${sourceName}.`;
    requestJson<{ playlists: Playlist[] }>(`/api/playlists?direction=${direction}`, fallback, { signal: controller.signal })
      .then(({ playlists }) => {
        if (controller.signal.aborted) return;
        setPlaylists(playlists);
        setPlaylistError("");
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setPlaylistError(errorText(error, fallback));
        if (error instanceof RequestError && error.status === 401) {
          setPlaylists(undefined);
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

  async function connect(provider: Provider) {
    if (!session || connecting || previewBusy || copyBusy) return;
    setConnectionError("");
    setConnecting(provider);
    const fallback = "Anslutningen misslyckades. Försök igen.";
    if (!session.demo && provider === "spotify") {
      // The OAuth route redirects the entire document to Spotify.
      const currentTransferId = progress?.previewId ?? restoreId;
      if (currentTransferId) sessionStorage.setItem(spotifyReturnKey, currentTransferId);
      window.location.assign(new URL(`/api/spotify/connect?direction=${direction}`, window.location.origin).href);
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
          clearPreview();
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
    rememberTransfer();
  }

  function switchDirection() {
    const next = reverse ? defaultDirection : "apple-to-spotify";
    const url = new URL(window.location.href);
    if (next === defaultDirection) url.searchParams.delete("direction");
    else url.searchParams.set("direction", next);
    window.history.replaceState(window.history.state, "", url);
    setDirection(next);
    setConnectionError("");
    setPlaylists(undefined);
    setPlaylistId("");
    setPlaylistError("");
    clearPreview();
  }

  async function loadPreview(id: string, demoSession?: SessionStatus) {
    clearPreview();
    setPreviewBusy(true);
    const fallback = "Det gick inte att förhandsgranska spellistan. Försök igen.";
    try {
      if (demoSession) {
        let current = demoSession;
        if (!current.spotifyConnected) {
          current = await requestJson<SessionStatus>("/api/session", fallback, postJson({ provider: "spotify" }));
          setSession(current);
        }
        if (!current.appleConnected) {
          current = await requestJson<SessionStatus>("/api/session", fallback, postJson({ provider: "apple" }));
          setSession(current);
        }
        setPlaylistId(id);
      }
      setPreview(await requestJson<PreviewResponse>("/api/preview", fallback, postJson({ playlistId: id, direction })));
    } catch (error) {
      setPreviewError(errorText(error, fallback));
      if (error instanceof RequestError && error.status === 401) {
        setSessionAttempt((attempt) => attempt + 1);
      }
    } finally {
      setPreviewBusy(false);
    }
  }

  function submitPreview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (ready && playlistId && !busy) void loadPreview(playlistId);
  }

  function selectCandidate(position: number, trackId: string | null) {
    setPreview((current) => current && {
      ...current,
      rows: current.rows.map((row) => row.position === position ? { ...row, selectedId: trackId } : row),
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
      }),
    });
    setCopyError("");
  }

  async function copyPlaylist() {
    const id = progress?.previewId ?? previewId;
    if (!id || !ready || connecting || copyBusy || transferEnded) return;
    const selections = preview?.rows.map(({ position, selectedId }) => ({ position, trackId: selectedId }));
    if (!progress && !selections?.some(({ trackId }) => trackId !== null)) return;

    setCopyBusy(true);
    setCopyError("");
    const fallback = "Det gick inte att hämta kopieringsstatus. Kontrollera din anslutning och försök igen.";
    try {
      rememberTransfer(id);
      const statusUrl = transferStatusUrl(id);
      let current = progress
        ? await requestJson<TransferProgress>(statusUrl, fallback)
        : await requestJson<TransferProgress>("/api/transfer", fallback, postJson({ previewId: id, selections }));
      setProgress(current);

      let resumePaused = current.state === "paused";
      while (current.state === "pending" || current.state === "running" || (resumePaused && current.state === "paused")) {
        if (current.state === "running") {
          await new Promise((resolve) => setTimeout(resolve, 750));
          current = await requestJson<TransferProgress>(statusUrl, fallback);
        } else {
          resumePaused = false;
          current = await requestJson<TransferProgress>("/api/transfer", fallback, postJson({ previewId: id }));
        }
        setProgress(current);
      }
    } catch (error) {
      setCopyError(errorText(error, fallback));
      if (error instanceof RequestError && error.status === 401) {
        setSessionAttempt((attempt) => attempt + 1);
      }
    } finally {
      setCopyBusy(false);
    }
  }

  const selectedPlaylist = playlists?.find((playlist) => playlist.id === playlistId);
  const playlistDetails = selectedPlaylist
    ? [selectedPlaylist.owner, typeof selectedPlaylist.trackCount === "number" ? `${selectedPlaylist.trackCount} låtar` : undefined].filter(Boolean).join(" · ")
    : "";

  return (
    <>
      <a className="skip-link" href="#connections">Till överföringen</a>
      <header className="topbar">
        <div className="shell topbar-inner">
          <div className="wordmark">
            <span className="wordmark-icon" aria-hidden="true"><AudioLines size={21} strokeWidth={2.6} /></span>
            MusicTransfer
          </div>
          {session?.demo && (
            <div className="demo-badge"><i aria-hidden="true" /> Demoläge</div>
          )}
        </div>
      </header>

      <main className="shell">
        <section className="hero" aria-labelledby="page-title">
          <div className="hero-copy">
            <div aria-live="polite"><ProviderRoute direction={direction} /></div>
            <h1 id="page-title">Ta med din<br className="hero-break" /> <em>spellista.</em></h1>
            <p>Kopiera mellan Spotify och Apple Music. Lyssna på föreslagna versioner innan du väljer.</p>
            <div className="hero-actions">
              {progress ? (
                <a className="button button-accent" href="#transfer">Visa överföringen <ArrowRight size={17} aria-hidden="true" /></a>
              ) : preview ? (
                <a className="button button-accent" href="#review">Granska låtar <ArrowRight size={17} aria-hidden="true" /></a>
              ) : session?.demo ? (
                <button className="button button-accent" type="button" disabled={busy || Boolean(restoreId)} onClick={() => void loadPreview(demoExample[direction], session)}>
                  {previewBusy ? <>Öppnar demon <LoaderCircle size={16} className="spin" aria-hidden="true" /></> : <><Play size={16} aria-hidden="true" /> Prova en spellista</>}
                </button>
              ) : (
                <a className="button button-accent" href={ready ? "#playlist" : "#connections"}>
                  {ready ? "Välj en spellista" : "Anslut dina tjänster"} <ArrowRight size={17} aria-hidden="true" />
                </a>
              )}
            </div>
          </div>
        </section>

        <WorkflowSteps active={workflowStep} hasPreview={Boolean(preview)} />

        <div className="dashboard">
          <div className="workspace">
            <section className="panel" id="connections" aria-labelledby="services-title">
              <div className="section-heading section-with-action">
                <span className="section-icon" aria-hidden="true"><Link2 size={20} /></span>
                <div className="section-name">
                  <h2 id="services-title">Anslut dina tjänster</h2>
                  <p>{session?.demo ? "Anslut demokonton för att prova flödet." : "Välj varifrån och vart du vill kopiera."}</p>
                </div>
                <button type="button" className="button button-quiet direction-switch" disabled={busy} onClick={switchDirection}>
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
              {appleError && (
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
                {orderedServices.map(({ provider, name }, index) => {
                  const connected = provider === "spotify"
                    ? session?.spotifyConnected && !needsSpotifyWrite
                    : session?.appleConnected;
                  const preparingApple = live && provider === "apple" && !appleReady;
                  const disabled = !session || Boolean(connecting) || previewBusy || copyBusy || preparingApple;
                  return (
                    <div className={`service-row service-${provider}`} key={provider}>
                      <div className="service-main">
                        <ServiceIcon provider={provider} />
                        <div className="service-name"><strong>{name}</strong><span>{index === 0 ? "Källa" : "Mål"}</span></div>
                      </div>
                      {connected ? (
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
                          {connecting === provider ? <><LoaderCircle size={16} className="spin" aria-hidden="true" /> Ansluter…</> : preparingApple && !appleError ? "Läser in…" : provider === "spotify" && needsSpotifyWrite
                            ? "Ge Spotify skrivbehörighet" : `Anslut ${name}`}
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
                  <h2 id="playlist-title">Välj en spellista</h2>
                  <p>{ready ? `Välj från ${sourceName}.` : "Anslut båda tjänsterna för att se dina spellistor."}</p>
                </div>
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
              <form className="playlist-form" onSubmit={submitPreview}>
                <div className="select-shell playlist-picker">
                  <ListMusic size={20} aria-hidden="true" className="select-icon" />
                  <select
                    className="select-control"
                    aria-label={`${sourceName}-spellista`}
                    value={playlistId}
                    disabled={!ready || !playlists?.length || Boolean(connecting) || previewBusy || copyBusy}
                    onChange={(event) => {
                      setPlaylistId(event.target.value);
                      clearPreview();
                    }}
                  >
                    <option value="">
                      {needsSpotifyWrite ? "Ge Spotify skrivbehörighet först" : !ready ? "Anslut båda tjänsterna först" : playlistError ? "Det gick inte att hämta spellistor" : !playlists ? "Hämtar spellistor…" : playlists.length === 0 ? "Inga spellistor att visa" : `Välj en ${sourceName}-spellista`}
                    </option>
                    {playlists?.map((playlist) => <option value={playlist.id} key={playlist.id}>{playlist.name}</option>)}
                  </select>
                  <ChevronDown size={17} aria-hidden="true" className="select-chevron" />
                </div>
                <button className="button button-dark" type="submit" disabled={!ready || !playlistId || Boolean(connecting) || previewBusy || copyBusy}>
                  {previewBusy ? <>Söker låtträffar <LoaderCircle size={17} className="spin" aria-hidden="true" /></> : <>Förhandsgranska <ArrowRight size={17} aria-hidden="true" /></>}
                </button>
              </form>
              {selectedPlaylist && !preview && (
                <div className="playlist-selection">
                  <PlaylistCover playlist={selectedPlaylist} />
                  <div><strong>{selectedPlaylist.name}</strong>{playlistDetails && <span>{playlistDetails}</span>}</div>
                </div>
              )}
              {previewError && <p className="notice error-notice" role="alert"><CircleAlert size={18} aria-hidden="true" />{previewError}</p>}
            </section>

            {preview && (
              <PreviewTracks
                key={preview.previewId}
                preview={preview}
                locked={!ready || Boolean(connecting) || copyBusy || Boolean(progress)}
                onSelect={selectCandidate}
                onSearch={searchCatalog}
                onChooseMatch={chooseSearchMatch}
              />
            )}
          </div>

          <div className="sidebar" id="transfer">
            <TransferSummary
              preview={preview}
              progress={progress}
              busy={copyBusy}
              blocked={!ready || Boolean(connecting)}
              error={copyError}
              copy={() => void copyPlaylist()}
              demo={session?.demo ?? false}
              targetName={targetName}
              direction={direction}
            />
            {restoreId && !progress && copyError && (
              <button className="button button-outline" type="button" disabled={!accountsConnected} onClick={() => {
                setCopyError("");
                setRestoreAttempt((attempt) => attempt + 1);
              }}>Hämta sparad status igen</button>
            )}
            <div className="privacy-note">
              <span aria-hidden="true"><LockKeyhole size={17} /></span>
              <p>Din ursprungliga spellista finns kvar i {sourceName}.</p>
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
