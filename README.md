# MusicTransfer

MusicTransfer copies playlists and followed artists between Spotify, Apple Music, SoundCloud, and YouTube Music. Choose a source and destination, review track matches, and listen to suggested versions. MusicTransfer adds the selected tracks to the destination in source order.

## Try it locally

You need Node.js 22.13 or later and npm.

```sh
npm ci
cp .env.example .env.local
npm run dev
```

Open MusicTransfer and choose a source and destination. **Try a playlist** loads an example from the selected source. The main demo playlists are **Evening Shift**, **Studio Favorites**, **Night Lights**, and **Sunday Mix**. **The Night Bus Home** and **The Late Train** show how a partial transfer is reported. [Open MusicTransfer locally](http://127.0.0.1:3000)

Click **Preview** and filter by **Uncertain and missing** to find tracks that need review. Choose **So Close** and listen to the two demo clips. Click **Select for playlist** on the version you want. Use **Search manually** to look up another title or artist and listen to any available previews. Click **Copy** when you are ready. Demo mode uses sample data and original instrumental clips.

## Copy playlists and liked tracks

- Choose **Multiple playlists**, select the lists you want, and open the preview. Use the review queue to check suggested versions for each playlist. Confirm the batch once and see a separate result for each playlist.
- Choose **Choose an existing playlist** before previewing to add tracks to it. MusicTransfer keeps the source order and identifies tracks already present by the destination track ID or recording code (ISRC).
- **Liked tracks** includes Spotify saved tracks and SoundCloud likes. Apple Music offers **Library tracks** and YouTube Music offers **Liked music videos** through the YouTube Data API. You can save tracks directly to the library on Spotify, Apple Music, and SoundCloud, or copy them to a playlist. For YouTube Music, a new playlist is named **Liked Songs**. Spotify may ask for library permissions. Apple Music tracks count as saved once the library confirms them.
- **History** shows up to 100 saved playlist transfers from the same browser and connected accounts. Choose **View results** to review or resume a transfer. After a transfer finishes, **Review and retry** opens a new review for skipped and failed tracks. Confirmed retries use the original destination playlist.

## Saved albums and listening activity

- Open **Albums** and choose Spotify or Apple Music as the source. When copying between them, compare the title, artist, release year, and track count, then select the edition to save in the destination library. Try **Quiet Rooms** in demo mode to compare the standard and deluxe versions. Apple Music may take time to confirm that the album was saved. [Spotify saved albums](https://developer.spotify.com/documentation/web-api/reference/get-users-saved-albums) · [Apple Music library](https://developer.apple.com/documentation/applemusicapi/add-a-resource-to-a-library)
- With SoundCloud or YouTube Music as the destination, you review matches track by track. Confirmed tracks are copied to a new playlist in album order.
- Under **Playlists**, choose **Recently played** for Spotify or Apple Music, or **Top tracks** for one of three Spotify time ranges. Review the matches and copy them to a playlist or export the same list as CSV. Spotify may request additional permissions for the listening list you choose. [Spotify recently played](https://developer.spotify.com/documentation/web-api/reference/get-recently-played) · [Spotify top tracks](https://developer.spotify.com/documentation/web-api/reference/get-users-top-artists-and-tracks) · [Apple Music recently played](https://developer.apple.com/documentation/applemusicapi/get-v1-me-recent-played-tracks)

## Import and export CSV

Choose and connect the destination service, then click **Import CSV** to search for tracks from a file. **Download sample CSV** gives you two tracks that can be matched in demo mode. Review the results and select the tracks to copy.

Save the file as UTF-8 with `title` and `artist` columns. The optional `duration_ms` and `isrc` columns help match the right version. You can also supply `album`. The importer accepts comma, semicolon, and tab delimiters and supports up to 10,000 tracks per file, with a 2 MB file limit.

**Export CSV** in the preview and **Export all tracks** in the result save the original track list in order, including duplicates. Use **Export unresolved tracks** to save outstanding rows. You can import the files again. Check unconfirmed tracks on the destination service before attempting another transfer.

## Connect live accounts

1. Create a Spotify Web API app and enter its client ID and client secret in `.env.local`. Register exactly `http://127.0.0.1:3000/api/spotify/callback` as the redirect URI. For another host, set `APP_ORIGIN` to its origin and register the corresponding `/api/spotify/callback`. Spotify requires HTTPS except for loopback IP addresses. New Development Mode apps require Premium for the app owner and allow up to five authorized users. Add your test accounts to the Spotify app. [Spotify redirect URI requirements](https://developer.spotify.com/documentation/web-api/concepts/redirect_uri) · [Spotify quota modes](https://developer.spotify.com/documentation/web-api/concepts/quota-modes) · [Spotify migration guide](https://developer.spotify.com/documentation/web-api/tutorials/february-2026-migration-guide)
2. Create a MusicKit identifier and key in Apple Developer. Enter the Team ID, Key ID, and contents of the `.p8` file in `.env.local`. Quote the PEM value to use actual line breaks or literal `\n` sequences. Use an account with an active Apple Music subscription. MusicKit handles authorization in the browser. The browser developer token is restricted to `APP_ORIGIN`. [Apple MusicKit](https://developer.apple.com/musickit/) · [Apple developer tokens](https://developer.apple.com/documentation/applemusicapi/generating-developer-tokens)
3. Register a SoundCloud app with API access. Set `SOUNDCLOUD_CLIENT_ID` and `SOUNDCLOUD_CLIENT_SECRET`. Register `/api/soundcloud/callback` on the same origin as `APP_ORIGIN`, for example `http://127.0.0.1:3000/api/soundcloud/callback` if your SoundCloud app permits that local address. [SoundCloud API guide](https://developers.soundcloud.com/docs/api/guide)
4. Enable YouTube Data API v3 in a Google Cloud project. Create an OAuth client for a web application and enter `YOUTUBE_CLIENT_ID` and `YOUTUBE_CLIENT_SECRET`. Register the exact callback URI, such as `http://127.0.0.1:3000/api/youtube/callback` for local use. Add test accounts in the Google OAuth configuration when the app is in testing mode. The account needs a YouTube channel. [Google OAuth for web apps](https://developers.google.com/identity/protocols/oauth2/web-server) · [YouTube Data API](https://developers.google.com/youtube/v3)
5. Set `MUSIC_TRANSFER_MODE` to `live`, restart the app, and open the exact address set in `APP_ORIGIN`. With two or more configured services, connect the pair you want to use. The app uses demo mode until at least two services are configured. Keep `.env.local` and private key files out of Git.
6. For playlist transfers to Spotify or YouTube Music, the app requests permission to create private playlists. If you already connected with read access, grant write access in the connections panel.

## Transfer followed artists

1. Open **Followed artists** and choose a source and destination. **Try an artist transfer** loads sample profiles in demo mode. For a live transfer, connect both services and choose **Load followed artists**.
2. Review the profiles. Names that match appear first. For SoundCloud and YouTube Music, select the destination profile manually. You can search the destination service directly from a row. The app shows profile links and existing follows where the service makes them available.
3. Confirm your selection to add follows, subscriptions, or artist favorites. The app skips profiles you already follow and reports them in the results.
4. Results show added, already followed, skipped, and failed rows. Apple Music displays **Submitted** when it accepts a favorite request asynchronously. For a paused transfer, reopen the same link in the same browser with the same accounts and resume from the saved checkpoint.

| Service | Source | Destination |
| --- | --- | --- |
| Spotify | Followed artists | Follow the artist if the Spotify app has API access |
| SoundCloud | Followed profiles, including non-artist accounts | Follow the selected profile |
| YouTube Music | YouTube channel subscriptions | Subscribe to the selected music channel |
| Apple Music | — | Favorite the selected catalog artist |

- Spotify uses `user-follow-read` to read followed artists and `user-follow-modify` to add follows. If Spotify denies access, check whether artist follows are available in your app quota mode. [Spotify scopes](https://developer.spotify.com/documentation/web-api/concepts/scopes) · [Spotify migration guide](https://developer.spotify.com/documentation/web-api/tutorials/february-2026-migration-guide)
- SoundCloud follows are tied to user profiles. The YouTube Data API represents music follows as channel subscriptions. [SoundCloud API](https://developers.soundcloud.com/docs/api/explorer/open-api) · [YouTube subscriptions](https://developers.google.com/youtube/v3/docs/subscriptions)
- Apple Music supports submitting a favorite request for a catalog artist. MusicTransfer supports Apple Music as the destination for artist transfers. [Add an Apple Music favorite](https://developer.apple.com/documentation/applemusicapi/add-resource-to-favorites)

## Scheduled playlist sync

Open **Sync** and choose a source playlist, an existing destination playlist, and an interval. **Check now** runs an additional check. You can pause, enable, or delete a schedule. The schedule watches for new tracks after it is saved. It adds tracks with a verified ISRC match and skips tracks already present. Other tracks go to a review queue where you can listen to suggestions and approve versions. Sync appends tracks to the destination playlist.

In demo mode, the first check simulates new tracks so you can try both automatic copying and the review queue. For a live server, generate an encryption key with `openssl rand -hex 32` and store it as the `MUSIC_TRANSFER_SYNC_KEY` environment secret. Use the same key and `MUSIC_TRANSFER_DB_PATH` for every Node process running the app. When the user approves a schedule, the app encrypts both account connections so the running server can check playlists after the page closes. Due schedules are picked up when the server starts again. If a provider revokes access, the schedule pauses until the connection is renewed. If Apple Music issues a different user token, recreate the schedule. Schedules are kept until deleted or until 30 days after the last visit to **Sync** in the same browser.

## API and matching

### Spotify and Apple Music

- Spotify uses OAuth Authorization Code with `state` and the `playlist-read-private` and `playlist-read-collaborative` scopes. The adapter gets the account ID from `GET /v1/me`, playlists from `GET /v1/me/playlists`, and tracks from `GET /v1/playlists/{id}/items`. For playlists owned by another account, the app checks collaboration and actual access to the playlist contents. [Spotify OAuth example](https://github.com/spotify/web-api-examples/tree/master/authorization/authorization_code) · [Spotify scopes](https://developer.spotify.com/documentation/web-api/concepts/scopes) · [Spotify playlist items](https://developer.spotify.com/documentation/web-api/reference/get-playlists-items)
- Apple Music uses a server-generated ES256 developer token and a Music User Token from MusicKit. The app gets the storefront from `GET /v1/me/storefront` and searches that catalog by `filter[isrc]` first, then by search term. After confirmation, it creates the playlist through `POST /v1/me/library/playlists` and adds track references in order through `POST /v1/me/library/playlists/{id}/tracks`. [Apple Music API](https://developer.apple.com/documentation/applemusicapi) · [Create a playlist](https://developer.apple.com/documentation/applemusicapi/create-a-new-library-playlist) · [Add tracks](https://developer.apple.com/documentation/applemusicapi/add-tracks-to-a-library-playlist)
- The Apple Music adapter reads the user library through `GET /v1/me/library/playlists` and `GET /v1/me/library/playlists/{id}/tracks`. It shows playlists Apple reports as editable by the user. When a track has an Apple catalog ID, it retrieves any available ISRC from the catalog. [Apple Music library playlists](https://developer.apple.com/documentation/applemusicapi/get-all-library-playlists) · [Apple Music playlist tracks](https://developer.apple.com/documentation/applemusicapi/fetch-a-relationship-on-this-resource-by-name-5l22w) · [Catalog songs by ID](https://developer.apple.com/documentation/applemusicapi/get-multiple-catalog-songs-by-id)
- The Spotify adapter uses `GET /v1/search` and tries an ISRC search first when available. It requests `playlist-modify-private` for Spotify playlist destinations. After confirmation, it creates a private playlist with `POST /v1/me/playlists` and adds Spotify track URIs through `POST /v1/playlists/{id}/items`. [Spotify search](https://developer.spotify.com/documentation/web-api/reference/search) · [Create a Spotify playlist](https://developer.spotify.com/documentation/web-api/reference/create-playlist) · [Add tracks](https://developer.spotify.com/documentation/web-api/reference/add-items-to-playlist)

### SoundCloud and YouTube Music

- SoundCloud uses OAuth with PKCE. It reads playlists owned by the connected account and searches the public catalog. It creates a private playlist and copies approved SoundCloud track IDs in source order. The app uses the SoundCloud player for previews when a track can be embedded. [SoundCloud API specification](https://github.com/soundcloud/api/blob/1432861/openapi/api.yaml) · [SoundCloud Widget API](https://developers.soundcloud.com/docs/api/html5-widget)
- YouTube Music uses the YouTube Data API v3 to read the channel playlists and match public music videos. Transfers create a private playlist and add tracks one at a time. Playlist and track availability depends on what the YouTube Data API exposes for the channel. The project API quota affects large transfers. [Playlists in YouTube Music](https://support.google.com/youtubemusic/answer/7205933) · [YouTube API quotas](https://developers.google.com/youtube/v3/determine_quota_cost)

### All transfer directions

- When ISRC does not match, automatic selection requires one clear match on normalized title and artist, a duration difference of 2.5 seconds or less, and no strong indication of an alternate version. Review uncertain matches to choose a version. Local files, entries with missing track data, and items outside the destination catalog are skipped.
- For uncertain tracks, the closest version appears first. Audio previews or embedded players are available where the destination provides them.
- The app writes tracks in source order, in batches of up to 50 where supported. If the destination rejects a batch because of invalid track references, it tries each reference individually. When rate limited, it saves a checkpoint and can resume after the service retry time.
- Previews are stored in SQLite for 30 minutes and started playlist transfers for up to 30 days after their latest update. The link in the address bar opens the saved status in the same browser with the same connected accounts. **Continue transfer** resumes from the latest confirmed step and reuses the created playlist. If the destination does not confirm a write, the app reports confirmed progress and how many tracks need checking.
- The default database path is `.data/music-transfer.sqlite`. In production, set `MUSIC_TRANSFER_DB_PATH` to a file on persistent storage. Processes handling the same transfers need to share the same SQLite file.

## Checks

```sh
npm run lint
npm run typecheck
npm test
npm run build
npm run test:demo
```

GitHub Actions runs checks on pushes and pull requests. The demo HTTP tests cover all twelve playlist directions and nine artist directions, including catalog selection, partial results, and recovery after a restart.

Live account sign-in, catalog access, collaboration permissions, playlist writes, and result links still need verification. OAuth and Spotify scopes were checked against the official examples and SDK. Apple request formats were checked against an archived copy of its API reference. [Spotify SDK](https://github.com/spotify/spotify-web-api-ts-sdk/blob/main/src/Scopes.ts) · [Archived Apple API reference](https://github.com/He0xD4C0/PearMusic/tree/16cc6f429d99988723a8c82d6e8ccb6f7d83a9ce/docs/apple-music-api/applemusicapi)
