"use client";

import { ArrowRight, ArrowUpRight, CircleAlert, Disc3, LoaderCircle, Search } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { albumDirections, supportsAlbumLibrary, type Album, type AlbumPreviewResponse, type AlbumReview } from "@/lib/album-types";
import { defaultDirection, directions, parseDirection, providers, type Provider, type TransferDirection } from "@/lib/direction";
import { connectAppleMusic, prepareAppleMusic } from "@/lib/musickit";
import type { SessionStatus } from "@/lib/workflow-types";
import { errorText, postJson, requestJson } from "../workflow-http";
import { PlaylistCover, ProviderRoute, WorkflowHeader } from "../workflow-ui";
import styles from "./album-page.module.css";

const fallback = "Det gick inte att slutföra albumöverföringen. Försök igen.";
const albumOAuthKey = "musictransfer-album-return";
const resultLabels = {
  saving: "Albumet sparas…",
  saved: "Albumet har sparats",
  paused: "Överföringen är pausad",
  failed: "Albumet kunde inte sparas",
  unconfirmed: "Sparandet är obekräftat",
};

function editionDetails(album: Album) {
  return [album.artist, album.releaseDate?.slice(0, 4), album.trackCount !== undefined ? `${album.trackCount} låtar` : ""].filter(Boolean).join(" · ");
}

function EditionInfo({ album }: { album: Album }) {
  return (
    <>
      <PlaylistCover playlist={{ id: album.id, name: album.title, artworkUrl: album.artworkUrl }} />
      <span className={styles.editionText}><strong>{album.title}</strong><small>{editionDetails(album)}</small></span>
    </>
  );
}

function transferUrl(id: string) {
  return `/api/albums/transfer?${new URLSearchParams({ previewId: id })}`;
}

export default function AlbumsPage() {
  const router = useRouter();
  const [session, setSession] = useState<SessionStatus>();
  const [direction, setDirection] = useState<TransferDirection>(defaultDirection);
  const [albums, setAlbums] = useState<Album[]>();
  const [albumId, setAlbumId] = useState("");
  const [review, setReview] = useState<AlbumReview>();
  const [restoreId, setRestoreId] = useState("");
  const [selected, setSelected] = useState("");
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [appleReady, setAppleReady] = useState(false);
  const [appleFailed, setAppleFailed] = useState(false);
  const [appleAttempt, setAppleAttempt] = useState(0);
  const { source, target, sourceName, targetName } = directions[direction];
  const native = supportsAlbumLibrary(target);
  const involvesApple = source === "apple" || target === "apple";
  const loadApple = involvesApple && session?.demo === false && session.providers.apple.available;
  const canUse = (provider: Provider) => {
    const state = session?.providers[provider];
    if (!state?.connected) return false;
    if (provider === source) return provider !== "spotify" || state.savedSongsCanRead;
    return native ? provider !== "spotify" || state.savedSongsCanSave : state.canWrite;
  };
  const ready = canUse(source) && canUse(target);
  const result = review?.result;
  const selectedEdition = review?.preview.candidates.find(({ id }) => id === (result?.albumId ?? selected));

  useEffect(() => {
    const controller = new AbortController();
    requestJson<SessionStatus>("/api/session", fallback, { signal: controller.signal }).then((status) => {
      if (controller.signal.aborted) return;
      const url = new URL(window.location.href);
      const chosen = parseDirection(url.searchParams.get("direction"));
      const available = albumDirections.find((pair) => [directions[pair].source, directions[pair].target].every((provider) => status.providers[provider].available));
      setDirection(chosen && albumDirections.includes(chosen) ? chosen : available ?? defaultDirection);
      const returning = (["spotify", "soundcloud", "youtube"] as const).find((provider) => url.searchParams.has(provider));
      if (returning) {
        if (url.searchParams.get(returning) !== "connected") setError(`Åtkomsten till ${providers[returning]} kunde inte godkännas.`);
        url.searchParams.delete(returning);
        url.searchParams.delete("intent");
        const savedAlbum = sessionStorage.getItem(albumOAuthKey);
        if (savedAlbum) url.searchParams.set("album", savedAlbum);
        sessionStorage.removeItem(albumOAuthKey);
        window.history.replaceState(window.history.state, "", url);
      }
      setRestoreId(url.searchParams.get("album") ?? "");
      setSession(status);
    }).catch((issue: unknown) => {
      if (!controller.signal.aborted) setError(errorText(issue, fallback));
    });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!loadApple) return;
    let active = true;
    prepareAppleMusic().then(() => { if (active) setAppleReady(true); })
      .catch(() => { if (active) setAppleFailed(true); });
    return () => { active = false; };
  }, [appleAttempt, loadApple]);

  useEffect(() => {
    if (!restoreId) return;
    const controller = new AbortController();
    requestJson<AlbumReview>(transferUrl(restoreId), fallback, { signal: controller.signal }).then((saved) => {
      if (controller.signal.aborted) return;
      setReview(saved);
      setDirection(saved.preview.direction);
      setQuery(`${saved.preview.album.title} ${saved.preview.album.artist}`.slice(0, 200));
    }).catch((issue: unknown) => {
      if (!controller.signal.aborted) setError(errorText(issue, fallback));
    });
    return () => controller.abort();
  }, [restoreId]);

  function updateUrl(next: TransferDirection, previewId?: string) {
    const url = new URL(window.location.href);
    url.searchParams.set("direction", next);
    if (previewId) url.searchParams.set("album", previewId);
    else url.searchParams.delete("album");
    window.history.replaceState(window.history.state, "", url);
  }

  function changeDirection(value: string) {
    const next = parseDirection(value);
    if (!next || !albumDirections.includes(next)) return;
    updateUrl(next);
    setDirection(next);
    setAlbums(undefined);
    setAlbumId("");
    setReview(undefined);
    setRestoreId("");
    setSelected("");
    setError("");
  }

  async function loadAlbums(useDemo = false) {
    if (!session || busy) return;
    setBusy(true);
    setError("");
    try {
      if (useDemo) {
        let current = session;
        for (const provider of [source, target]) {
          if (!current.providers[provider].connected) current = await requestJson<SessionStatus>("/api/session", fallback, postJson({ provider }));
        }
        setSession(current);
      }
      const { albums } = await requestJson<{ albums: Album[] }>(`/api/albums?direction=${direction}`, fallback);
      setAlbums(albums);
      if (albums.length && !albumId) setAlbumId(albums[0].id);
    } catch (issue) {
      setError(errorText(issue, fallback));
    } finally {
      setBusy(false);
    }
  }

  async function connect(provider: Provider) {
    if (!session || busy) return;
    if (provider !== "apple") {
      const currentAlbum = review?.preview.previewId ?? restoreId;
      if (currentAlbum) sessionStorage.setItem(albumOAuthKey, currentAlbum);
      window.location.assign(new URL(`/api/${provider}/connect?${new URLSearchParams({ direction, intent: "albums" })}`, window.location.origin).href);
      return;
    }
    setError("");
    setBusy(true);
    try {
      await connectAppleMusic();
      setSession(await requestJson<SessionStatus>("/api/session", fallback));
      if (restoreId && !review) setReview(await requestJson<AlbumReview>(transferUrl(restoreId), fallback));
    } catch (issue) {
      setError(errorText(issue, fallback));
    } finally {
      setBusy(false);
    }
  }

  async function previewAlbum(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !albumId || !ready) return;
    setBusy(true);
    setError("");
    try {
      const data = await requestJson<AlbumPreviewResponse>("/api/albums", fallback, postJson({ direction, albumId }));
      if (data.kind === "playlist") {
        router.push(`/?${new URLSearchParams({ direction, preview: data.previewId })}#review`);
        return;
      }
      setReview(data);
      setSelected("");
      setQuery(`${data.preview.album.title} ${data.preview.album.artist}`.slice(0, 200));
      updateUrl(direction, data.preview.previewId);
      requestAnimationFrame(() => document.getElementById("album-review-title")?.focus());
    } catch (issue) {
      setError(errorText(issue, fallback));
    } finally {
      setBusy(false);
    }
  }

  async function submitReview(body?: { query: string } | { albumId: string }) {
    if (!review || busy) return;
    setError("");
    setBusy(true);
    try {
      const { previewId } = review.preview;
      const data = body ? await requestJson<AlbumReview>("/api/albums/transfer", fallback, postJson({ previewId, ...body }))
        : await requestJson<AlbumReview>(transferUrl(previewId), fallback);
      setReview(data);
      if (body && "query" in body) setSelected("");
    } catch (issue) {
      setError(errorText(issue, fallback));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <a className="skip-link" href="#album-workflow">Till albumöverföringen</a>
      <WorkflowHeader active="albums" demo={session?.demo} />
      <main className={`shell ${styles.page}`} id="album-workflow">
        <header className={styles.heading}>
          <ProviderRoute direction={direction} />
          <h1>Överför sparade album</h1>
          <p>Välj ett album från ditt bibliotek och granska utgåvan innan du sparar den.</p>
        </header>
        <section className={`panel ${styles.setup}`} aria-labelledby="album-source-heading">
          <div className="section-heading"><span className="section-icon" aria-hidden="true"><Disc3 size={20} /></span><h2 id="album-source-heading">Välj källa och mål</h2></div>
          <label htmlFor="album-direction">Musiktjänster</label>
          <select className="select-control" id="album-direction" value={direction} disabled={!session || busy} onChange={(event) => changeDirection(event.target.value)}>
            {albumDirections.map((pair) => {
              const { source: from, target: to, sourceName: fromName, targetName: toName } = directions[pair];
              return <option key={pair} value={pair} disabled={Boolean(session && (!session.providers[from].available || !session.providers[to].available))}>{fromName} → {toName}</option>;
            })}
          </select>
          {!native && <p className="summary-caption">Albumets låtar kopieras till en ny spellista i {targetName}.</p>}
          {session?.demo && !albums && <button className="button button-accent" type="button" disabled={busy} onClick={() => void loadAlbums(true)}>Prova albumöverföring <ArrowRight size={16} aria-hidden="true" /></button>}
          {session?.demo === false && <div className={styles.actions}>
            {[source, target].filter((provider) => !canUse(provider)).map((provider) => (
              <button key={provider} type="button" className="button button-outline" disabled={busy || !session.providers[provider].available || (provider === "apple" && !appleReady)} onClick={() => void connect(provider)}>
                {session.providers[provider].connected ? `Ge ${providers[provider]} albumbehörighet` : `Anslut ${providers[provider]}`}
              </button>
            ))}
            {appleFailed && loadApple && <button className="button button-outline" type="button" onClick={() => { setAppleFailed(false); setAppleAttempt((previous) => previous + 1); }}>Läs in Apple Music igen</button>}
            {ready && !albums && <button className="button button-accent" type="button" disabled={busy} onClick={() => void loadAlbums()}>Hämta sparade album</button>}
          </div>}
          {albums?.length === 0 && <p className="empty-review">Inga sparade album hittades i {sourceName}.</p>}
          {albums && albums.length > 0 && <form className={styles.setup} onSubmit={(event) => void previewAlbum(event)}>
            <label htmlFor="album-source">Sparat album</label>
            <select className="select-control" id="album-source" value={albumId} disabled={busy} onChange={(event) => {
              setAlbumId(event.target.value);
              setReview(undefined);
              setRestoreId("");
              setError("");
              updateUrl(direction);
            }}>
              {albums.map((album) => <option value={album.id} key={album.id}>{album.title} · {editionDetails(album)}</option>)}
            </select>
            <button type="submit" className="button button-dark" disabled={busy || !ready || !albumId}>
              {native ? "Granska albumutgåvor" : "Förhandsgranska albumets låtar"} <ArrowRight size={16} aria-hidden="true" />
            </button>
          </form>}
        </section>
        {busy && <p className={styles.loading} role="status"><LoaderCircle size={16} className="spin" aria-hidden="true" /> Hämtar albumuppgifter…</p>}
        {error && <p className="notice error-notice" role="alert"><CircleAlert size={18} aria-hidden="true" />{error}</p>}
        {review && <section className={`panel ${styles.review}`} aria-labelledby="album-review-title">
          <h2 id="album-review-title" tabIndex={-1}>Granska albumutgåvor</h2>
          <div className={styles.sourceEdition}><EditionInfo album={review.preview.album} /></div>
          {!result && <form className={styles.search} onSubmit={(event) => {
            event.preventDefault();
            if (query.trim()) void submitReview({ query });
          }}>
            <label htmlFor="album-query">Sök i {targetName}</label>
            <div className={styles.searchRow}>
              <input className="select-control" id="album-query" type="search" value={query} maxLength={200} disabled={busy} onChange={(event) => setQuery(event.target.value)} />
              <button type="submit" className="button button-outline" disabled={busy || !query.trim()}><Search size={16} aria-hidden="true" /> Sök</button>
            </div>
          </form>}
          {!result && (review.preview.candidates.length > 0 ? <fieldset className={styles.editions} disabled={busy}>
            <legend>Välj utgåva i {targetName}</legend>
            {review.preview.candidates.map((album) => <div className={styles.edition} key={album.id}>
              <label>
                <input type="radio" name="album-edition" checked={selected === album.id} onChange={() => setSelected(album.id)} />
                <EditionInfo album={album} />
              </label>
              {album.url && <a className="text-button" href={album.url} target="_blank" rel="noreferrer" aria-label={`Öppna ${album.title} i ${targetName}`}>Öppna <ArrowUpRight size={13} aria-hidden="true" /></a>}
            </div>)}
          </fieldset> : <p className="empty-review">Inga album hittades. Prova att söka på albumtitel och artist.</p>)}
          {!result && <button className="button button-accent" type="button" disabled={!selected || !ready || busy} onClick={() => void submitReview({ albumId: selected })}>Spara album i {targetName}</button>}
          {result && <div className={styles.result} role="status">
            <h3>{resultLabels[result.state]}</h3>
            {selectedEdition && <div className={styles.sourceEdition}><EditionInfo album={selectedEdition} /></div>}
            {result.message && <p>{result.message}</p>}
            {result.retryAt && <p>Försök igen efter {new Date(result.retryAt).toLocaleTimeString("sv-SE")}.</p>}
            {result.state === "saving" && <button type="button" className="button button-outline" disabled={busy} onClick={() => void submitReview()}>Kontrollera status</button>}
            {result.state === "paused" && <button type="button" className="button button-outline" disabled={!ready || busy} onClick={() => void submitReview({ albumId: result.albumId })}>Försök spara igen</button>}
            {selectedEdition?.url && <a className="button button-outline" href={selectedEdition.url} target="_blank" rel="noreferrer">Öppna i {targetName} <ArrowUpRight size={16} aria-hidden="true" /></a>}
          </div>}
        </section>}
      </main>
    </>
  );
}
