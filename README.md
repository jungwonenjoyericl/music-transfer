# MusicTransfer

MusicTransfer kopierar låtreferenser från en Spotify-spellista till en ny spellista i ditt Apple Music-bibliotek. Du granskar träffarna och väljer vilka versioner du vill ta med. När du klickar på **Kopiera till Apple Music** skapas målspellistan och låtarna läggs till i källans ordning. Spotify används enbart för läsning.

## Prova lokalt

Du behöver Node.js 22 eller senare och npm.

```sh
npm ci
cp .env.example .env.local
npm run dev
```

Öppna [MusicTransfer lokalt](http://127.0.0.1:3000). Märket **Demoläge** visas överst. Anslut båda demotjänsterna, välj **Kvällsskiftet** och klicka på **Förhandsgranska**. Välj en alternativ träff eller hoppa över en låt, och klicka sedan på **Kopiera till Apple Music**. **Nattbussen hem** simulerar två misslyckade låtval och visar hur en delvis lyckad överföring rapporteras. Demoläget arbetar med lokal exempeldata och gör inga leverantörsanrop.

## Anslut riktiga konton

1. Skapa en app för Spotify Web API. Ange dess klient-ID och klienthemlighet i `.env.local`. Registrera exakt `http://127.0.0.1:3000/api/spotify/callback` som redirect URI. För en annan appadress sätter du `APP_ORIGIN` till den adressens origin och registrerar motsvarande `/api/spotify/callback`. Spotify kräver HTTPS utom för loopback-IP-adresser. Nya appar i Development Mode kräver Premium för appägaren och tillåter högst fem godkända användare. Lägg till testkontona i Spotify-appen. [Spotifys redirectkrav](https://developer.spotify.com/documentation/web-api/concepts/redirect_uri) · [Spotifys kvotlägen](https://developer.spotify.com/documentation/web-api/concepts/quota-modes) · [Spotifys migreringsguide](https://developer.spotify.com/documentation/web-api/tutorials/february-2026-migration-guide)
2. Skapa en MusicKit-identifierare och nyckel i Apple Developer. Ange Team ID, Key ID och innehållet i `.p8`-filen i `.env.local`. Citattecken runt PEM-värdet låter dig använda faktiska radbrytningar eller bokstavliga `\n`. Använd ett konto med aktivt Apple Music-abonnemang. MusicKit hanterar Apple-auktoriseringen i webbläsaren. Apple använder därför ingen callback-route i appen. Utvecklartoken för webbläsaren begränsas till `APP_ORIGIN`. [Apple MusicKit](https://developer.apple.com/musickit/) · [Apples utvecklartoken](https://developer.apple.com/documentation/applemusicapi/generating-developer-tokens)
3. Ändra `MUSIC_TRANSFER_MODE` till `live`, starta om appen och öppna exakt den adress som anges i `APP_ORIGIN`. Om någon leverantörsuppgift saknas eller fortfarande är en platshållare används demoläget. Håll `.env.local` och privata nyckelfiler utanför Git.

## API och matchning

- Spotify använder Authorization Code med `state` och läsbehörigheterna `playlist-read-private` och `playlist-read-collaborative`. Adaptern hämtar kontots ID från `GET /v1/me`, dess spellistor från `GET /v1/me/playlists` och låtar från `GET /v1/playlists/{id}/items`. För en spellista som kontot inte äger kontrollerar appen samarbetsflaggan och att Spotify faktiskt låter kontot läsa innehållet. [Spotifys officiella OAuth-exempel](https://github.com/spotify/web-api-examples/tree/master/authorization/authorization_code) · [Spotify om behörigheter](https://developer.spotify.com/documentation/web-api/concepts/scopes) · [Spotify om spellisteinnehåll](https://developer.spotify.com/documentation/web-api/reference/get-playlists-items)
- Apple Music använder en servergenererad ES256-utvecklartoken och en Music User Token från MusicKit. Användarens region hämtas från `GET /v1/me/storefront`. Appen söker i den regionens katalog, först med `filter[isrc]` och sedan med sökord. Efter bekräftelsen skapas spellistan med `POST /v1/me/library/playlists` och låtreferenser läggs till i ordning med `POST /v1/me/library/playlists/{id}/tracks`. [Apple Music API](https://developer.apple.com/documentation/applemusicapi) · [Skapa en spellista](https://developer.apple.com/documentation/applemusicapi/create-a-new-library-playlist) · [Lägg till låtar](https://developer.apple.com/documentation/applemusicapi/add-tracks-to-a-library-playlist)
- Utan matchande ISRC kräver automatiskt val en entydig träff på normaliserad titel och artist, högst 2,5 sekunders skillnad i speltid och inga tydliga tecken på en alternativ version. Osäkra träffar börjar som överhoppade och kan väljas manuellt. Lokala Spotify-filer, avsnitt och poster utan läsbara låtdata hoppas över.
- Förhandsgranskningar och kopieringsresultat lagras i en enda Node-process i upp till 30 minuter. En omstart kräver en ny förhandsgranskning. Upprepade bekräftelser med samma låtval återanvänder resultatet så länge förhandsgranskningen finns kvar. Vid ett obekräftat svar på en skrivning avbryts återstående tillägg för att skydda ordningen. Kontrollera Apple Music-biblioteket om ett skrivsvar uteblev.

## Kontroller

```sh
npm run lint
npm run typecheck
npm test
npm run build
```

Inloggning med riktiga konton, katalogåtkomst, samarbetsbehörighet, spellisteskrivning och resultatlänkar har inte verifierats live. Molnmiljön blockerade direktåtkomst till leverantörernas utvecklarsajter. OAuth och Spotify-behörigheterna kontrollerades via Spotifys officiella GitHub-exempel och SDK. Apples anropsformat kontrollerades mot en arkiverad kopia av Apples API-referens. Testerna använder mockade svar och demodata. [Spotifys SDK](https://github.com/spotify/spotify-web-api-ts-sdk/blob/main/src/Scopes.ts) · [Arkiverad Apple-referens](https://github.com/He0xD4C0/PearMusic/tree/16cc6f429d99988723a8c82d6e8ccb6f7d83a9ce/docs/apple-music-api/applemusicapi)
