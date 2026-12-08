# MusicTransfer

MusicTransfer kopierar låtreferenser mellan Spotify och Apple Music. Välj vilken tjänst som är källa, granska träffarna och välj vilka versioner du vill ta med. När du klickar på **Kopiera** skapas en ny spellista i måltjänsten och låtarna läggs till i källans ordning. Appen läser källspellistan och skriver enbart till den nya spellistan.

## Prova lokalt

Du behöver Node.js 22.13 eller senare och npm.

```sh
npm ci
cp .env.example .env.local
npm run dev
```

Öppna [MusicTransfer lokalt](http://127.0.0.1:3000). Klicka på **Prova en spellista** för att öppna ett färdigt exempel i den valda riktningen. Du kan också ansluta båda demotjänsterna och välja en lista själv:

- **Spotify → Apple Music:** Välj **Kvällsskiftet**. **Nattbussen hem** visar ett delvis misslyckat resultat.
- **Apple Music → Spotify:** Klicka på **Byt riktning** och välj **Studiofavoriter**. **Sena tåget** visar ett delvis misslyckat resultat.

Klicka på **Förhandsgranska** och använd **Osäkra och saknade** för att visa låtar som behöver granskas. Prova **Så nära** och lyssna på de två demoklippen. Klicka på **Välj till spellistan** för den version du vill ha. Med **Sök manuellt** kan du också söka efter en annan titel eller artist och lyssna på träffarna. Klicka på **Kopiera** när låtvalen är klara. Demoläget använder exempeldata och egna instrumentala klipp.

## Anslut riktiga konton

1. Skapa en app för Spotify Web API. Ange dess klient-ID och klienthemlighet i `.env.local`. Registrera exakt `http://127.0.0.1:3000/api/spotify/callback` som redirect URI. För en annan appadress sätter du `APP_ORIGIN` till den adressens origin och registrerar motsvarande `/api/spotify/callback`. Spotify kräver HTTPS utom för loopback-IP-adresser. Nya appar i Development Mode kräver Premium för appägaren och tillåter högst fem godkända användare. Lägg till testkontona i Spotify-appen. [Spotifys redirectkrav](https://developer.spotify.com/documentation/web-api/concepts/redirect_uri) · [Spotifys kvotlägen](https://developer.spotify.com/documentation/web-api/concepts/quota-modes) · [Spotifys migreringsguide](https://developer.spotify.com/documentation/web-api/tutorials/february-2026-migration-guide)
2. Skapa en MusicKit-identifierare och nyckel i Apple Developer. Ange Team ID, Key ID och innehållet i `.p8`-filen i `.env.local`. Citattecken runt PEM-värdet låter dig använda faktiska radbrytningar eller bokstavliga `\n`. Använd ett konto med aktivt Apple Music-abonnemang. MusicKit hanterar Apple-auktoriseringen i webbläsaren. Apple använder därför ingen callback-route i appen. Utvecklartoken för webbläsaren begränsas till `APP_ORIGIN`. [Apple MusicKit](https://developer.apple.com/musickit/) · [Apples utvecklartoken](https://developer.apple.com/documentation/applemusicapi/generating-developer-tokens)
3. Ändra `MUSIC_TRANSFER_MODE` till `live`, starta om appen och öppna exakt den adress som anges i `APP_ORIGIN`. Om någon leverantörsuppgift saknas eller fortfarande är en platshållare används demoläget. Håll `.env.local` och privata nyckelfiler utanför Git.
4. För Apple Music → Spotify, välj den riktningen innan du ansluter Spotify. Om Spotify redan är anslutet med läsbehörighet väljer du **Ge Spotify skrivbehörighet** och godkänner att appen får skapa privata spellistor. Samma Spotify-callback används för båda riktningarna.

## API och matchning

### Spotify → Apple Music

- Spotify använder Authorization Code med `state` och läsbehörigheterna `playlist-read-private` och `playlist-read-collaborative`. Adaptern hämtar kontots ID från `GET /v1/me`, dess spellistor från `GET /v1/me/playlists` och låtar från `GET /v1/playlists/{id}/items`. För en spellista som kontot inte äger kontrollerar appen samarbetsflaggan och att Spotify faktiskt låter kontot läsa innehållet. [Spotifys officiella OAuth-exempel](https://github.com/spotify/web-api-examples/tree/master/authorization/authorization_code) · [Spotify om behörigheter](https://developer.spotify.com/documentation/web-api/concepts/scopes) · [Spotify om spellisteinnehåll](https://developer.spotify.com/documentation/web-api/reference/get-playlists-items)
- Apple Music använder en servergenererad ES256-utvecklartoken och en Music User Token från MusicKit. Användarens region hämtas från `GET /v1/me/storefront`. Appen söker i den regionens katalog, först med `filter[isrc]` och sedan med sökord. Efter bekräftelsen skapas spellistan med `POST /v1/me/library/playlists` och låtreferenser läggs till i ordning med `POST /v1/me/library/playlists/{id}/tracks`. [Apple Music API](https://developer.apple.com/documentation/applemusicapi) · [Skapa en spellista](https://developer.apple.com/documentation/applemusicapi/create-a-new-library-playlist) · [Lägg till låtar](https://developer.apple.com/documentation/applemusicapi/add-tracks-to-a-library-playlist)
### Apple Music → Spotify

- Apple Music-adaptern läser användarens bibliotek via `GET /v1/me/library/playlists` och `GET /v1/me/library/playlists/{id}/tracks`. Appen visar spellistor som Apple rapporterar att användaren kan redigera. När en låt har ett Apple-katalog-ID hämtas tillgänglig ISRC från katalogen. [Apples spellistebibliotek](https://developer.apple.com/documentation/applemusicapi/get-all-library-playlists) · [Apples spellistelåtar](https://developer.apple.com/documentation/applemusicapi/fetch-a-relationship-on-this-resource-by-name-5l22w) · [Kataloglåtar via ID](https://developer.apple.com/documentation/applemusicapi/get-multiple-catalog-songs-by-id)
- Spotify-adaptern söker med `GET /v1/search`, först på ISRC när det finns. När Spotify är mål begärs även `playlist-modify-private`. Efter bekräftelsen skapas en privat spellista via `POST /v1/me/playlists`, och låtarna läggs till som Spotify-URI:er via `POST /v1/playlists/{id}/items`. [Spotify-sökning](https://developer.spotify.com/documentation/web-api/reference/search) · [Skapa en Spotify-spellista](https://developer.spotify.com/documentation/web-api/reference/create-playlist) · [Lägg till spår](https://developer.spotify.com/documentation/web-api/reference/add-items-to-playlist)

### Gemensamt för båda riktningarna

- Utan matchande ISRC kräver automatiskt val en entydig träff på normaliserad titel och artist, högst 2,5 sekunders skillnad i speltid och inga tydliga tecken på en alternativ version. Osäkra träffar börjar som överhoppade och kan väljas manuellt. Lokala Spotify-filer, poddavsnitt, musikvideor och poster utan läsbara låtdata hoppas över.
- För osäkra träffar visas närmaste version först. Spelaren använder klippet från måltjänsten när katalogen lämnar ut ett. När Spotify saknar en klipplänk kan användaren öppna Spotifys inbäddade spelare för samma spår.
- Låtar skrivs i ordning i grupper om högst 50 låtar. När måltjänsten avvisar hela gruppen på grund av ogiltiga låtreferenser prövar appen gruppen låt för låt. Vid en anropsbegränsning sparas steget så att kopieringen kan fortsätta efter väntetiden som tjänsten anger.
- Förhandsgranskningar sparas i SQLite i 30 minuter och påbörjade kopieringar i upp till 24 timmar efter senaste uppdatering. Länken i adressfältet öppnar statusen i samma webbläsarsession med samma anslutna konton. **Fortsätt kopiera** fortsätter från senaste bekräftade steg och återanvänder den skapade spellistan. Om ett skrivsvar uteblir visas vilka delresultat som är bekräftade och hur många låtar som behöver kontrolleras i måltjänsten.
- Databasen ligger som standard i `.data/music-transfer.sqlite`. Sätt `MUSIC_TRANSFER_DB_PATH` till en sökväg på en beständig volym i drift. Alla processer som hanterar samma kopieringar behöver använda samma SQLite-fil.

## Kontroller

```sh
npm run lint
npm run typecheck
npm test
npm run build
npm run test:demo
```

GitHub Actions kör kontrollerna vid push och pull request. HTTP-testet startar produktionsbygget i demoläge och provar båda riktningarna, inklusive katalogval, delvis misslyckade kopieringar och återupptagning efter omstart.

Inloggning med riktiga konton, katalogåtkomst, samarbetsbehörighet, spellisteskrivning och resultatlänkar återstår att verifiera live. OAuth och Spotify-behörigheterna kontrollerades via Spotifys officiella GitHub-exempel och SDK. Apples anropsformat kontrollerades mot en arkiverad kopia av Apples API-referens. [Spotifys SDK](https://github.com/spotify/spotify-web-api-ts-sdk/blob/main/src/Scopes.ts) · [Arkiverad Apple-referens](https://github.com/He0xD4C0/PearMusic/tree/16cc6f429d99988723a8c82d6e8ccb6f7d83a9ce/docs/apple-music-api/applemusicapi)
