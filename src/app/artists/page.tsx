"use client";

import { ArrowLeftRight, ArrowRight, ArrowUp, Check, ChevronDown, CircleAlert, Disc3, Link2, LoaderCircle, LockKeyhole, Play, Send, UsersRound } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { Artist, ArtistPreview, ArtistProgress } from "@/lib/artist-types";
import {
  artistCapabilities, defaultArtistDirection, directions, getDirection, isProvider, parseDirection, providerIds,
  providers, supportsArtistDirection, type Provider, type TransferDirection,
} from "@/lib/direction";
import { connectAppleMusic, prepareAppleMusic } from "@/lib/musickit";
import type { SessionStatus } from "@/lib/workflow-types";
import { ArtistResults, ArtistReview, ArtistSummary } from "./artist-view";
import { errorText, postJson, requestJson, RequestError } from "../workflow-http";
import { ProviderRoute, ServiceIcon, WorkflowHeader } from "../workflow-ui";

const returnKey = "musictransfer-artist-oauth-return";
const api = "/api/artists";
const oauthProviders = ["spotify", "soundcloud", "youtube"] as const;

function preferredDirection(session: SessionStatus): TransferDirection {
  const choices = [defaultArtistDirection, ...Object.keys(directions) as TransferDirection[]];
  return choices.find((direction) => {
    const { source, target } = directions[direction];
    return supportsArtistDirection(direction) && session.providers[source].available && session.providers[target].available;
  }) ?? defaultArtistDirection;
}

function statusPath(id: string) {
  return `${api}/transfer?previewId=${encodeURIComponent(id)}`;
}

function rememberTransfer(id?: string) {
  const url = new URL(window.location.href);
  if (id) url.searchParams.set("transfer", id);
  else url.searchParams.delete("transfer");
  window.history.replaceState(window.history.state, "", url);
}

function ProviderExplanation({ source, target }: { source: Provider; target: Provider }) {
  return (
    <ul className="artist-provider-notes">
      {target === "apple" && <li><strong>Apple Music</strong> tar emot artister som favoriter. Endast måltjänst för artistöverföring.</li>}
      {source === "youtube" || target === "youtube" ? <li><strong>YouTube Music</strong> använder kanalprenumerationer. Kontrollera att kanalen tillhör rätt artist.</li> : null}
      {source === "soundcloud" || target === "soundcloud" ? <li><strong>SoundCloud</strong> använder profilföljningar. Kontrollera att profilen tillhör rätt artist.</li> : null}
    </ul>
  );
}

export default function ArtistsPage() {
  const [direction, setDirection] = useState<TransferDirection>(defaultArtistDirection);
  const [session, setSession] = useState<SessionStatus>();
  const [sessionAttempt, setSessionAttempt] = useState(0);
  const [sessionError, setSessionError] = useState("");
  const [connectionError, setConnectionError] = useState("");
  const [loadError, setLoadError] = useState("");
  const [transferError, setTransferError] = useState("");
  const [busy, setBusy] = useState<Provider | "preview" | "transfer">();
  const [preview, setPreview] = useState<ArtistPreview>();
  const [progress, setProgress] = useState<ArtistProgress>();
  const [restoreId, setRestoreId] = useState<string>();
  const [restoreAttempt, setRestoreAttempt] = useState(0);
  const transferRequest = useRef<AbortController>(null);
  const { source, target, sourceName } = directions[direction];
  const sourceAccount = session?.providers[source];
  const targetAccount = session?.providers[target];
  const setupApple = !session?.demo && target === "apple" && targetAccount?.available;
  const ready = Boolean(supportsArtistDirection(direction)
    && sourceAccount?.available && sourceAccount.connected && sourceAccount.artistCanRead
    && targetAccount?.available && targetAccount.connected && targetAccount.artistCanFollow);
  const canDemo = Boolean(session?.demo && sourceAccount?.available && targetAccount?.available && supportsArtistDirection(direction));
  const reversed = getDirection(target, source);
  const activeSection = progress ? "transfer" : preview ? "review" : "accounts";
  const resultReady = progress?.state === "completed" || progress?.state === "interrupted";
  const previewId = preview?.previewId;

  useEffect(() => {
    const controller = new AbortController();
    const fallback = "Det gick inte att läsa anslutningarna.";
    requestJson<SessionStatus>("/api/session", fallback, { signal: controller.signal }).then((status) => {
      if (controller.signal.aborted) return;
      const address = new URL(window.location.href);
      const saved = parseDirection(address.searchParams.get("direction"));
      setDirection(saved && supportsArtistDirection(saved) ? saved : preferredDirection(status));
      const provider = oauthProviders.find((option) => address.searchParams.has(option));
      if (provider) {
        const outcome = address.searchParams.get(provider);
        if (outcome === "denied") setConnectionError(`Ge ${providers[provider]} åtkomst till artistföljningarna för att fortsätta.`);
        if (outcome === "error") setConnectionError(`Anslutningen till ${providers[provider]} misslyckades. Försök igen.`);
        const id = sessionStorage.getItem(returnKey);
        if (id) address.searchParams.set("transfer", id);
        sessionStorage.removeItem(returnKey);
        address.searchParams.delete(provider);
        address.searchParams.delete("intent");
        window.history.replaceState(window.history.state, "", address);
      }
      setRestoreId(address.searchParams.get("transfer") || undefined);
      setSessionError("");
      setSession(status);
    }).catch((failure) => {
      if (!controller.signal.aborted) setSessionError(errorText(failure, fallback));
    });
    return () => controller.abort();
  }, [sessionAttempt]);

  useEffect(() => {
    if (setupApple) void prepareAppleMusic().catch(() => undefined);
  }, [setupApple]);

  useEffect(() => {
    if (!session || !restoreId) return;
    const controller = new AbortController();
    const fallback = "Det gick inte att läsa den sparade överföringen.";
    requestJson<ArtistProgress>(statusPath(restoreId), fallback, { signal: controller.signal }).then((saved) => {
      if (controller.signal.aborted) return;
      setDirection(saved.direction);
      setProgress(saved);
      setTransferError("");
      setRestoreId(undefined);
    }).catch((failure) => {
      if (controller.signal.aborted) return;
      setTransferError(errorText(failure, fallback));
      if (failure instanceof RequestError && (failure.status === 404 || failure.status === 409)) {
        rememberTransfer();
        setRestoreId(undefined);
      }
    });
    return () => controller.abort();
  }, [session, restoreId, restoreAttempt]);

  useEffect(() => () => transferRequest.current?.abort(), []);
  useEffect(() => {
    if (previewId) document.getElementById("artist-review-title")?.focus();
  }, [previewId]);
  useEffect(() => {
    if (resultReady) document.getElementById("artist-results-title")?.focus();
  }, [resultReady]);

  function clearTransfer() {
    setPreview(undefined);
    setProgress(undefined);
    setRestoreId(undefined);
    setLoadError("");
    setTransferError("");
    rememberTransfer();
  }

  function changeDirection(next: TransferDirection | undefined) {
    if (busy || !next || !supportsArtistDirection(next) || next === direction) return;
    const url = new URL(window.location.href);
    url.searchParams.set("direction", next);
    window.history.replaceState(window.history.state, "", url);
    setDirection(next);
    setConnectionError("");
    clearTransfer();
  }

  async function connect(provider: Provider) {
    if (busy || !session?.providers[provider].available) return;
    setBusy(provider);
    setConnectionError("");
    const fallback = `Det gick inte att ansluta ${providers[provider]}.`;
    try {
      if (session.demo) {
        setSession(await requestJson<SessionStatus>("/api/session", fallback, postJson({ provider })));
      } else if (provider === "apple") {
        await connectAppleMusic();
        const updated = await requestJson<SessionStatus>("/api/session", fallback);
        const id = progress?.previewId ?? restoreId;
        if (id) {
          setProgress(undefined);
          setRestoreId(id);
        } else {
          clearTransfer();
        }
        setSession(updated);
      } else {
        const id = progress?.previewId ?? restoreId;
        if (id) sessionStorage.setItem(returnKey, id);
        const query = new URLSearchParams({ direction, intent: "artists" });
        window.location.assign(new URL(`/api/${provider}/connect?${query}`, window.location.origin).href);
        return;
      }
    } catch (failure) {
      setConnectionError(errorText(failure, fallback));
    }
    setBusy(undefined);
  }

  async function loadPreview(demo = false) {
    if (busy || restoreId || (!ready && !(demo && canDemo))) return;
    clearTransfer();
    setBusy("preview");
    const fallback = `Det gick inte att hämta följda artister från ${sourceName}.`;
    try {
      if (demo && session?.demo) {
        let current = session;
        for (const provider of [source, target]) {
          if (current.providers[provider].connected) continue;
          current = await requestJson<SessionStatus>("/api/session", fallback, postJson({ provider }));
          setSession(current);
        }
      }
      setPreview(await requestJson<ArtistPreview>(`${api}/preview`, fallback, postJson({ direction })));
    } catch (failure) {
      setLoadError(errorText(failure, fallback));
      if (failure instanceof RequestError && failure.status === 401) setSessionAttempt((attempt) => attempt + 1);
    } finally {
      setBusy(undefined);
    }
  }

  function selectCandidate(position: number, artistId: string | null) {
    setPreview((current) => current && {
      ...current,
      rows: current.rows.map((row) => row.position === position ? { ...row, selectedId: artistId } : row),
    });
    setTransferError("");
  }

  async function searchCatalog(position: number, query: string): Promise<Artist[]> {
    const id = preview?.previewId;
    if (!id) return [];
    const { candidates } = await requestJson<{ candidates: Artist[] }>(
      `${api}/search`, "Det gick inte att söka efter artisten.", postJson({ previewId: id, position, query }),
    );
    setPreview((current) => current?.previewId === id ? {
      ...current,
      rows: current.rows.map((row) => row.position === position ? {
        ...row,
        candidates: [...new Map([...row.candidates, ...candidates].map((candidate) => [candidate.id, candidate])).values()],
      } : row),
    } : current);
    return candidates;
  }

  async function confirmTransfer() {
    const id = progress?.previewId ?? previewId;
    if (!id || !ready || busy || resultReady) return;
    const selections = preview?.rows.map(({ position, selectedId }) => ({ position, artistId: selectedId }));
    if (!progress && !selections?.some(({ artistId }) => artistId !== null)) return;
    const savedStatusPath = statusPath(id);
    const controller = new AbortController();
    transferRequest.current = controller;
    setBusy("transfer");
    setTransferError("");
    const fallback = "Överföringsstatus kunde inte hämtas. Försök igen för att läsa det sparade läget.";
    function getProgress() {
      return requestJson<ArtistProgress>(savedStatusPath, fallback, { signal: controller.signal });
    }
    function advance(body: unknown) {
      return requestJson<ArtistProgress>(`${api}/transfer`, fallback, { ...postJson(body), signal: controller.signal });
    }

    try {
      rememberTransfer(id);
      let current = progress ? await getProgress() : await advance({ previewId: id, selections });
      setProgress(current);
      let resumePaused = current.state === "paused";
      while (!controller.signal.aborted && (current.state === "pending" || current.state === "running" || (resumePaused && current.state === "paused"))) {
        if (current.state === "running") {
          await new Promise((resolve) => setTimeout(resolve, 750));
          if (controller.signal.aborted) break;
          current = await getProgress();
        } else {
          resumePaused = false;
          current = await advance({ previewId: id });
        }
        setProgress(current);
      }
    } catch (failure) {
      if (!controller.signal.aborted) {
        setTransferError(errorText(failure, fallback));
        if (failure instanceof RequestError && failure.status === 401) setSessionAttempt((attempt) => attempt + 1);
      }
    } finally {
      if (!controller.signal.aborted) setBusy(undefined);
      if (transferRequest.current === controller) transferRequest.current = null;
    }
  }

  return (
    <>
      <a className="skip-link" href="#artist-connections">Till artistöverföringen</a>
      <WorkflowHeader active="artists" demo={session?.demo} />
      <main className="shell">
        <section className="hero artist-hero" aria-labelledby="page-title">
          <div className="hero-copy">
            <ProviderRoute direction={direction} />
            <h1 id="page-title">Följda <em>artister</em></h1>
            <p>Ta med dina artistföljningar till en annan tjänst. Granska profilerna och välj vilka artister du vill lägga till.</p>
            <div className="hero-actions">
              {progress ? (
                <a className="button button-accent" href="#artist-results">Visa resultat <ArrowRight size={17} aria-hidden="true" /></a>
              ) : preview ? (
                <a className="button button-accent" href="#artist-review">Granska profiler <ArrowRight size={17} aria-hidden="true" /></a>
              ) : session?.demo ? (
                <button className="button button-accent" type="button" disabled={Boolean(busy || restoreId) || !canDemo} onClick={() => void loadPreview(true)}>
                  {busy === "preview" ? <>Hämtar demoprofiler <LoaderCircle className="spin" size={16} aria-hidden="true" /></> : <><Play size={16} aria-hidden="true" /> Prova artistöverföring</>}
                </button>
              ) : (
                <a className="button button-accent" href="#artist-connections">{ready ? "Hämta följda artister" : "Anslut dina tjänster"} <ArrowRight size={17} aria-hidden="true" /></a>
              )}
            </div>
          </div>
        </section>

        <nav className="workflow-nav artist-steps" aria-label="Steg för artistöverföring">
          <ol>
            <li><a href="#artist-connections" aria-current={activeSection === "accounts" ? "step" : undefined}><Link2 size={16} aria-hidden="true" /> Anslutningar</a></li>
            <li>{preview && !progress
              ? <a href="#artist-review" aria-current={activeSection === "review" ? "step" : undefined}><UsersRound size={16} aria-hidden="true" /> Granska profiler</a>
              : <span className="workflow-pending"><UsersRound size={16} aria-hidden="true" /> Granska profiler</span>}</li>
            <li><a href="#artist-transfer" aria-current={activeSection === "transfer" ? "step" : undefined}><Send size={16} aria-hidden="true" /> Överföring</a></li>
          </ol>
        </nav>

        <div className="dashboard">
          <div className="workspace">
            <section className="panel" id="artist-connections" aria-labelledby="artist-connections-title">
              <div className="section-heading section-with-action">
                <span className="section-icon" aria-hidden="true"><Link2 size={20} /></span>
                <div className="section-name">
                  <h2 id="artist-connections-title">Källa och mål</h2>
                  <p>Anslut kontona för att läsa följningar och lägga till valda profiler.</p>
                </div>
                {reversed && supportsArtistDirection(reversed) && (
                  <button className="button button-quiet direction-switch" type="button" disabled={Boolean(busy)} onClick={() => changeDirection(reversed)}><ArrowLeftRight size={16} aria-hidden="true" /> Byt riktning</button>
                )}
              </div>

              {sessionError && (
                <div className="notice error-notice" role="alert">
                  <CircleAlert size={18} aria-hidden="true" />
                  <div><p>{sessionError}</p><button className="text-button" type="button" onClick={() => {
                    setSessionError("");
                    setSessionAttempt((attempt) => attempt + 1);
                  }}>Försök igen</button></div>
                </div>
              )}
              {connectionError && <p className="notice error-notice" role="alert"><CircleAlert size={18} aria-hidden="true" /> {connectionError}</p>}

              <div className="service-list">
                {([["source", source], ["target", target]] as const).map(([role, provider]) => {
                  const account = session?.providers[provider];
                  const authorized = account?.connected && (role === "source" ? account.artistCanRead : account.artistCanFollow);
                  return (
                    <div className={`service-row service-${provider}`} key={role}>
                      <div className="service-main">
                        <ServiceIcon provider={provider} />
                        <div className="service-selector">
                          <label htmlFor={`artist-${role}`}>{role === "source" ? "Källtjänst" : "Måltjänst"}</label>
                          <div className="select-shell">
                            <select className="select-control" id={`artist-${role}`} value={provider} disabled={Boolean(busy)} onChange={(event) => {
                              const next = event.target.value;
                              if (isProvider(next)) changeDirection(role === "source" ? getDirection(next, target) : getDirection(source, next));
                            }}>
                              {providerIds.map((option) => (
                                <option key={option} value={option} disabled={!artistCapabilities[option][role] || option === (role === "source" ? target : source)}>
                                  {providers[option]}{!artistCapabilities[option][role] ? " (saknar stöd)" : session?.providers[option].available === false ? " (ej konfigurerad)" : ""}
                                </option>
                              ))}
                            </select>
                            <ChevronDown className="select-chevron" size={14} aria-hidden="true" />
                          </div>
                        </div>
                      </div>
                      {account?.available === false ? <span className="service-unavailable">Ej konfigurerad</span> : authorized
                        ? (<div className="service-state">
                          <span className="connection-badge"><Check size={14} aria-hidden="true" /> Ansluten</span>
                          {!session?.demo && <button className="text-button" type="button" disabled={Boolean(busy)} onClick={() => void connect(provider)}>Anslut igen</button>}
                        </div>)
                        : <button className="button button-outline" type="button" disabled={!account?.available || Boolean(busy)} onClick={() => void connect(provider)}>
                          {busy === provider ? <><LoaderCircle className="spin" size={15} aria-hidden="true" /> Ansluter…</>
                            : account?.connected ? `Ge ${providers[provider]} åtkomst` : `Anslut ${providers[provider]}`}
                        </button>}
                    </div>
                  );
                })}
              </div>

              <ProviderExplanation source={source} target={target} />
              <div className="artist-load">
                <button className="button button-dark" type="button" disabled={!ready || Boolean(busy || restoreId)} onClick={() => void loadPreview()}>
                  {busy === "preview" ? <>Hämtar artister <LoaderCircle className="spin" size={16} aria-hidden="true" /></> : <>Hämta följda artister <ArrowRight size={16} aria-hidden="true" /></>}
                </button>
                {loadError && <p className="notice error-notice" role="alert"><CircleAlert size={18} aria-hidden="true" /> {loadError}</p>}
              </div>
            </section>

            {progress ? <ArtistResults key={progress.previewId} progress={progress} /> : preview && (
              <ArtistReview
                key={preview.previewId}
                preview={preview}
                locked={Boolean(busy)}
                onSelect={selectCandidate}
                onSearch={searchCatalog}
              />
            )}
          </div>

          <div id="artist-transfer" className="sidebar">
            <ArtistSummary
              direction={progress?.direction ?? direction}
              preview={preview}
              progress={progress}
              ready={ready}
              busy={busy === "transfer"}
              demo={session?.demo}
              error={transferError}
              restore={Boolean(restoreId)}
              onConfirm={() => void confirmTransfer()}
              onRestore={() => setRestoreAttempt((attempt) => attempt + 1)}
              onReset={() => {
                clearTransfer();
                document.getElementById("artist-connections")?.scrollIntoView();
              }}
            />
            <div className="privacy-note"><span aria-hidden="true"><LockKeyhole size={17} /></span><p>Dina följningar hos {sourceName} finns kvar efter överföringen.</p></div>
          </div>
        </div>

        <footer className="footer">
          <Disc3 size={17} aria-hidden="true" /><span>MusicTransfer</span>
          <a href="#page-title" aria-label="Till sidans början"><ArrowUp size={16} aria-hidden="true" /></a>
        </footer>
      </main>
    </>
  );
}
