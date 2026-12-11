# MusicTransfer

MusicTransfer kopierar spellistor och följda artister mellan Spotify, Apple Music, SoundCloud och YouTube Music. För spellistor väljer du källa och mål, granskar träffarna och lyssnar på föreslagna versioner. Källspellistan läses och valda låtreferenser läggs till i en ny spellista i källans ordning.

## Prova lokalt

Du behöver Node.js 22.13 eller senare och npm.

```sh
npm ci
cp .env.example .env.local
npm run dev
```

Öppna MusicTransfer lokalt och välj **Källa** och **Mål**. **Prova en spellista** öppnar ett exempel från den valda källan. Demolistorna heter **Kvällsskiftet**, **Studiofavoriter**, **Nattljus** och **Söndagsmix**. Listorna **Nattbussen hem** och **Sena tåget** visar delvis misslyckade kopieringar. [Öppna MusicTransfer lokalt](http://127.0.0.1:3000)

Klicka på **Förhandsgranska** och använd **Osäkra och saknade** för att visa låtar som behöver granskas. Prova **Så nära** och lyssna på de två demoklippen. Klicka på **Välj till spellistan** för den version du vill ha. Med **Sök manuellt** kan du också söka efter en annan titel eller artist och lyssna på träffarna. Klicka på **Kopiera** när låtvalen är klara. Demoläget använder exempeldata och egna instrumentala klipp.

## Kopiera flera spellistor och gillade låtar

- Välj **Flera spellistor**, markera listorna och öppna förhandsgranskningen. Granska föreslagna versioner per spellista i samma kö. Kopiera de färdiggranskade listorna med en bekräftelse. Varje spellista får ett eget resultat.
- För att fylla på en spellista väljer du **Välj befintlig spellista** före förhandsgranskningen. Appen lägger till valda låtar i källans ordning och visar vilka som redan finns enligt måltjänstens låt-ID eller inspelningskod (ISRC).
- **Gillade låtar** läser Spotifys sparade låtar och SoundClouds gillningar. Apple Music visar **Bibliotekslåtar** och YouTube Music visar **Gillade musikvideor** via YouTube Data API. Du kan spara i biblioteket på Spotify, Apple Music och SoundCloud, eller välja en spellista. YouTube Music använder en spellista med namnet **Liked Songs** när du skapar en ny. Spotify kan behöva ny åtkomst till biblioteket. Apple Music räknar en låt som sparad först när biblioteket bekräftar den.
- **Historik** visar upp till 100 sparade spellistekopieringar från samma webbläsare och anslutna konton. Välj **Visa resultat** för att granska eller återuppta kopieringen. När ett jobb är avslutat öppnar **Granska och försök igen** en ny granskning av överhoppade och misslyckade låtar. Godkända omförsök återanvänder målspellistan.

## Sparade album och lyssningsaktivitet

- Öppna **Album** och välj Spotify eller Apple Music som källa. Mellan de två tjänsterna granskar du albumtitel, artist, utgivningsår och låtantal och väljer själv vilken utgåva som ska sparas i målbiblioteket. Prova **Stilla rum** i demoläget för att jämföra standard- och deluxeutgåvan. Apple Music kan behöva tid för att bekräfta att albumet har sparats. [Spotifys sparade album](https://developer.spotify.com/documentation/web-api/reference/get-users-saved-albums) · [Apple Music-biblioteket](https://developer.apple.com/documentation/applemusicapi/add-a-resource-to-a-library)
- Med SoundCloud eller YouTube Music som mål öppnas den vanliga låtgranskningen. Godkända albumspår kopieras till en ny spellista i albumets ordning.
- Under **Spellistor** finns **Nyligen spelade** för Spotify och Apple Music samt **Topplåtar** för tre Spotify-perioder. Granska träffarna och välj en målspellista eller exportera samma lista som CSV. Spotify kan be om ny behörighet för den valda lyssningslistan. [Nyligen spelade på Spotify](https://developer.spotify.com/documentation/web-api/reference/get-recently-played) · [Topplåtar på Spotify](https://developer.spotify.com/documentation/web-api/reference/get-users-top-artists-and-tracks) · [Nyligen spelade på Apple Music](https://developer.apple.com/documentation/applemusicapi/get-v1-me-recent-played-tracks)

## Importera och exportera CSV

Välj och anslut måltjänsten och klicka på **Importera CSV** för att söka efter låtar från en fil. **Hämta CSV-exempel** ger två låtar som går att matcha i demoläget. Granska träffarna och välj vilka låtar du vill kopiera.

Spara filen som UTF-8 med kolumnerna `title` och `artist`. Speltid i `duration_ms` och inspelningskod i `isrc` hjälper appen att hitta rätt version. Du kan också ange `album`. Appen läser kommatecken, semikolon och tabbar som avgränsare och tar emot upp till 10 000 låtar i en fil på högst 2 MB.

**Ladda ner CSV** i förhandsgranskningen och **Exportera alla låtar** i resultatet sparar den ursprungliga låtlistan i samma ordning, inklusive dubbletter. Använd **Exportera olösta låtar** för att spara rader som återstår. Filerna kan importeras på nytt. Kontrollera obekräftade låtar i måltjänsten före en ny kopiering.

## Anslut riktiga konton

1. Skapa en app för Spotify Web API. Ange dess klient-ID och klienthemlighet i `.env.local`. Registrera exakt `http://127.0.0.1:3000/api/spotify/callback` som redirect URI. För en annan appadress sätter du `APP_ORIGIN` till den adressens origin och registrerar motsvarande `/api/spotify/callback`. Spotify kräver HTTPS utom för loopback-IP-adresser. Nya appar i Development Mode kräver Premium för appägaren och tillåter högst fem godkända användare. Lägg till testkontona i Spotify-appen. [Spotifys redirectkrav](https://developer.spotify.com/documentation/web-api/concepts/redirect_uri) · [Spotifys kvotlägen](https://developer.spotify.com/documentation/web-api/concepts/quota-modes) · [Spotifys migreringsguide](https://developer.spotify.com/documentation/web-api/tutorials/february-2026-migration-guide)
2. Skapa en MusicKit-identifierare och nyckel i Apple Developer. Ange Team ID, Key ID och innehållet i `.p8`-filen i `.env.local`. Citattecken runt PEM-värdet låter dig använda faktiska radbrytningar eller bokstavliga `\n`. Använd ett konto med aktivt Apple Music-abonnemang. MusicKit hanterar Apple-auktoriseringen i webbläsaren. Apple använder därför ingen callback-route i appen. Utvecklartoken för webbläsaren begränsas till `APP_ORIGIN`. [Apple MusicKit](https://developer.apple.com/musickit/) · [Apples utvecklartoken](https://developer.apple.com/documentation/applemusicapi/generating-developer-tokens)
3. Registrera en app hos SoundCloud med API-åtkomst. Ange `SOUNDCLOUD_CLIENT_ID` och `SOUNDCLOUD_CLIENT_SECRET`. Registrera `/api/soundcloud/callback` på samma origin som `APP_ORIGIN`, till exempel `http://127.0.0.1:3000/api/soundcloud/callback` lokalt om din SoundCloud-app tillåter det. [SoundClouds API-guide](https://developers.soundcloud.com/docs/api/guide)
4. Aktivera YouTube Data API v3 i ett Google Cloud-projekt. Skapa en OAuth-klient för en webbapplikation och ange `YOUTUBE_CLIENT_ID` och `YOUTUBE_CLIENT_SECRET`. Registrera den exakta callback-adressen, till exempel `http://127.0.0.1:3000/api/youtube/callback` lokalt. Lägg till testkonton i Google OAuth-konfigurationen om appen är i testläge. Kontot behöver en YouTube-kanal. [Google OAuth för webbappar](https://developers.google.com/identity/protocols/oauth2/web-server) · [YouTube Data API](https://developers.google.com/youtube/v3)
5. Ändra `MUSIC_TRANSFER_MODE` till `live`, starta om appen och öppna exakt den adress som anges i `APP_ORIGIN`. Med två eller fler konfigurerade tjänster går det att ansluta just det par du vill använda. Färre än två kompletta konfigurationer aktiverar demoläget. Håll `.env.local` och privata nyckelfiler utanför Git.
6. När Spotify eller YouTube Music är mål begär appen rätt att skapa privata spellistor. Om tjänsten redan är ansluten med läsbehörighet väljer du knappen för skrivbehörighet i anslutningsvyn.

## Överför följda artister

1. Öppna **Följda artister** och välj källa och mål. I demoläget laddar **Prova artistöverföring** in en färdig lista. Med riktiga konton ansluter du båda tjänsterna och väljer **Hämta följda artister**.
2. Granska profilerna. Namn som matchar sorteras först bland förslagen. För SoundCloud och YouTube Music väljer du målprofil manuellt. Om rätt profil saknas kan du söka i måltjänsten på samma rad. Profillänkar och märkning av befintliga följningar finns där leverantören lämnar ut informationen.
3. Bekräfta valen för att lägga till följningar, prenumerationer eller artistfavoriter. Appen lämnar dina befintliga följningar på källan och målet i fred. Om en vald profil redan följs markeras den i resultatet och hoppas över vid skrivningen.
4. Resultatet visar följda, redan följda, överhoppade och misslyckade rader. Apple Music rapporteras som **Begäran mottagen** när tjänsten accepterar en favorit asynkront. Vid paus kan du öppna samma länk i samma webbläsare med samma konton och fortsätta där överföringen stannade.

| Tjänst | Källa | Mål |
| --- | --- | --- |
| Spotify | Följda artister | Följ artisten om din Spotify-app har API-behörighet |
| SoundCloud | Följda profiler, även andra profiler än artister | Följ den valda profilen |
| YouTube Music | YouTube-kanalprenumerationer | Prenumerera på den valda musikkanalen |
| Apple Music | — | Lägg till katalogartisten som favorit |

- Spotify kräver `user-follow-read` för följda artister och `user-follow-modify` för att lägga till dem. Vid avslag kan appen behöva stöd för artistföljning i sitt Spotify-kvotläge. [Spotify om behörigheter](https://developer.spotify.com/documentation/web-api/concepts/scopes) · [Spotifys migreringsguide](https://developer.spotify.com/documentation/web-api/tutorials/february-2026-migration-guide)
- SoundClouds följningar är kopplade till användarprofiler. YouTube Data API använder kanalprenumerationer, även för musikinnehåll. [SoundCloud API](https://developers.soundcloud.com/docs/api/explorer/open-api) · [YouTube subscriptions](https://developers.google.com/youtube/v3/docs/subscriptions)
- Apple Music-kopplingen kan skapa favoritbegäran för en katalogartist. En bibliotekartist är en separat resurs, och översikten över följda artister kan därför inte hämtas via appens Apple Music-integration. [Lägg till favorit i Apple Music](https://developer.apple.com/documentation/applemusicapi/add-resource-to-favorites)

## Schemalagd spellistesynk

Öppna **Synk**, välj en källspellista, en befintlig målspellista och ett intervall. **Kontrollera nu** kör en extra kontroll. Du kan pausa, återaktivera eller ta bort ett schema. Schemat bevakar nya låtar efter att det sparats. Det lägger till inspelningar med verifierad ISRC-match och hoppar över låtar som redan finns på målet. Övriga låtar hamnar i en granskningskö där du kan lyssna på förslag och godkänna versioner. Käll- och målspellistor skrivs aldrig över av synken.

I demoläget simulerar den första kontrollen nya låtar, så både automatisk kopiering och granskningskön går att prova. För en liveserver genererar du en krypteringsnyckel med `openssl rand -hex 32` och sparar den som miljöhemligheten `MUSIC_TRANSFER_SYNC_KEY`. Använd samma hemlighet och `MUSIC_TRANSFER_DB_PATH` på alla Node-processer som kör appen. När en användare godkänner ett schema sparas de två kontoanslutningarna krypterat, så att den körande Node-servern kan kontrollera spellistor även när sidan har stängts. Avstängda processer tar upp förfallna scheman vid nästa start. Om en tjänst återkallar en behörighet pausas schemat tills anslutningen förnyas. Om Apple Music utfärdar en ny användartoken behöver Apple-schemat skapas om. Scheman sparas tills användaren tar bort dem eller 30 dagar har gått sedan senaste besöket på Synk i samma webbläsare.

## API och matchning

### Spotify och Apple Music

- Spotify använder Authorization Code med `state` och läsbehörigheterna `playlist-read-private` och `playlist-read-collaborative`. Adaptern hämtar kontots ID från `GET /v1/me`, dess spellistor från `GET /v1/me/playlists` och låtar från `GET /v1/playlists/{id}/items`. För en spellista som kontot inte äger kontrollerar appen samarbetsflaggan och att Spotify faktiskt låter kontot läsa innehållet. [Spotifys officiella OAuth-exempel](https://github.com/spotify/web-api-examples/tree/master/authorization/authorization_code) · [Spotify om behörigheter](https://developer.spotify.com/documentation/web-api/concepts/scopes) · [Spotify om spellisteinnehåll](https://developer.spotify.com/documentation/web-api/reference/get-playlists-items)
- Apple Music använder en servergenererad ES256-utvecklartoken och en Music User Token från MusicKit. Användarens region hämtas från `GET /v1/me/storefront`. Appen söker i den regionens katalog, först med `filter[isrc]` och sedan med sökord. Efter bekräftelsen skapas spellistan med `POST /v1/me/library/playlists` och låtreferenser läggs till i ordning med `POST /v1/me/library/playlists/{id}/tracks`. [Apple Music API](https://developer.apple.com/documentation/applemusicapi) · [Skapa en spellista](https://developer.apple.com/documentation/applemusicapi/create-a-new-library-playlist) · [Lägg till låtar](https://developer.apple.com/documentation/applemusicapi/add-tracks-to-a-library-playlist)
- Apple Music-adaptern läser användarens bibliotek via `GET /v1/me/library/playlists` och `GET /v1/me/library/playlists/{id}/tracks`. Appen visar spellistor som Apple rapporterar att användaren kan redigera. När en låt har ett Apple-katalog-ID hämtas tillgänglig ISRC från katalogen. [Apples spellistebibliotek](https://developer.apple.com/documentation/applemusicapi/get-all-library-playlists) · [Apples spellistelåtar](https://developer.apple.com/documentation/applemusicapi/fetch-a-relationship-on-this-resource-by-name-5l22w) · [Kataloglåtar via ID](https://developer.apple.com/documentation/applemusicapi/get-multiple-catalog-songs-by-id)
- Spotify-adaptern söker med `GET /v1/search`, först på ISRC när det finns. När Spotify är mål begärs även `playlist-modify-private`. Efter bekräftelsen skapas en privat spellista via `POST /v1/me/playlists`, och låtarna läggs till som Spotify-URI:er via `POST /v1/playlists/{id}/items`. [Spotify-sökning](https://developer.spotify.com/documentation/web-api/reference/search) · [Skapa en Spotify-spellista](https://developer.spotify.com/documentation/web-api/reference/create-playlist) · [Lägg till spår](https://developer.spotify.com/documentation/web-api/reference/add-items-to-playlist)

### SoundCloud och YouTube Music

- SoundCloud använder OAuth med PKCE, läser spellistor som det anslutna kontot äger och söker i den publika katalogen. Kopian skapas som privat. Godkända låtar läggs till med SoundClouds spår-ID:n i källans ordning. Förhandslyssning sker i SoundClouds spelare när spåret går att bädda in. [SoundClouds API-specifikation](https://github.com/soundcloud/api/blob/1432861/openapi/api.yaml) · [SoundCloud Widget API](https://developers.soundcloud.com/docs/api/html5-widget)
- YouTube Music använder officiella YouTube Data API v3 för kanalens spellistor och matchning mot publika musikvideor. Kopian skapas som privat och fylls på ett spår åt gången. Vilka spellistor och låtar som syns i YouTube Music beror på vilka resurser YouTube exponerar för kanalen. Kopiering i större volym påverkas av projektets API-kvot. [Spellistor i YouTube Music](https://support.google.com/youtubemusic/answer/7205933) · [YouTubes API-kvoter](https://developers.google.com/youtube/v3/determine_quota_cost)

### Gemensamt för alla riktningar

- Utan matchande ISRC kräver automatiskt val en entydig träff på normaliserad titel och artist, högst 2,5 sekunders skillnad i speltid och inga tydliga tecken på en alternativ version. Osäkra träffar börjar som överhoppade och kan väljas manuellt. Lokala filer och poster som saknar låtdata eller ligger utanför tjänstens musikkatalog hoppas över.
- För osäkra träffar visas närmaste version först. Appen använder måltjänstens förhandsklipp eller inbäddade spelare där det finns stöd.
- Låtar skrivs i källans ordning, i grupper om högst 50 där API:et stödjer det. När måltjänsten avvisar hela gruppen på grund av ogiltiga låtreferenser prövar appen gruppen låt för låt. Vid en anropsbegränsning sparas steget så att kopieringen kan fortsätta efter väntetiden som tjänsten anger.
- Förhandsgranskningar sparas i SQLite i 30 minuter och påbörjade spellistekopieringar i upp till 30 dagar efter senaste uppdatering. Länken i adressfältet öppnar statusen i samma webbläsare med samma anslutna konton. **Fortsätt kopiera** fortsätter från senaste bekräftade steg och återanvänder den skapade spellistan. Om ett skrivsvar uteblir visas vilka delresultat som är bekräftade och hur många låtar som behöver kontrolleras i måltjänsten.
- Databasen ligger som standard i `.data/music-transfer.sqlite`. Sätt `MUSIC_TRANSFER_DB_PATH` till en sökväg på en beständig volym i drift. Alla processer som hanterar samma kopieringar behöver använda samma SQLite-fil.

## Kontroller

```sh
npm run lint
npm run typecheck
npm test
npm run build
npm run test:demo
```

GitHub Actions kör kontrollerna vid push och pull request. HTTP-testet provar alla tolv spellisteriktningar och nio artistriktningar i demoläge, inklusive katalogval, delvis misslyckade överföringar och återupptagning efter omstart.

Inloggning med riktiga konton, katalogåtkomst, samarbetsbehörighet, spellisteskrivning och resultatlänkar återstår att verifiera live. OAuth och Spotify-behörigheterna kontrollerades via Spotifys officiella GitHub-exempel och SDK. Apples anropsformat kontrollerades mot en arkiverad kopia av Apples API-referens. [Spotifys SDK](https://github.com/spotify/spotify-web-api-ts-sdk/blob/main/src/Scopes.ts) · [Arkiverad Apple-referens](https://github.com/He0xD4C0/PearMusic/tree/16cc6f429d99988723a8c82d6e8ccb6f7d83a9ce/docs/apple-music-api/applemusicapi)
