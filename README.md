# Zeitstrahl

Musik-Kartenspiel für selbst gedruckte Karten: Vorne ist ein QR-Code mit der Kartennummer (`https://herbstlaubmusik.de/#010`), hinten stehen Jahr, Interpret und Titel. Die Nummer führt über `deck.json` zum Song; Karten mit einem Spotify-Link (`open.spotify.com/track/…`) gehen auch. Wer die Karte mit der Kamera-App scannt, landet direkt auf der Seite und hört den Song. Das Handy scannt die Karte und spielt den Song, ohne ihn zu verraten. Die Spieler legen die Karte in ihren Zeitstrahl und drehen sie zur Kontrolle um.

## Spielmodi

Nach „Spiel starten“ fragt die Seite, wie gespielt wird:

- **Nur Karten**: Die gedruckten Karten liegen auf dem Tisch, das Handy ist nur der Player mit Spoilerschutz.
- **Karten und digitaler Stapel**: Dazu kommt ein Stapel aus den Songs, die nicht gedruckt sind (Spalte „Gedruckt“ = „Nein“, änderbar als Nummernbereich). Gezogen wird auf eine Blankokarte, die mit Folienstift beschriftet wird.
- **Nur digital**: Ein Handy geht reihum. Die Seite fragt Namen, Songs (alle, ungedruckte, Weihnachten, Jahrzehnte), Token ja/nein und das Ziel (Vorgabe 10) ab, führt Zeitstrahlen, Punkte und Token und übersteht ein Neuladen (localStorage). Regeln in `game.js`: 2 Token zum Start, höchstens 5, eins für Titel und Interpret (wird nach dem Aufdecken bestätigt), Token nur für „Hitster!“ im Zug eines anderen; jede Lücke höchstens einmal belegt.

`…/#042` öffnet immer den Player für Karte 42, egal was vorher offen war; der Song startet erst nach einem Tippen.

## Kartendesign

Die digitalen Karten sehen aus wie die gedruckten: Vorderseite mit dem Blätterrahmen (`card-front.jpg`, aus der Druckdatei), Rückseite in einer der vier Druckfarben mit Jahr, Titel, Interpret, „Original“ bei Covern und Nummer, in Poppins. Jede Karte hat dieselbe Farbe wie ihr gedrucktes Gegenstück; die Farben kommen aus der Druckdatei:

    python3 tools/card-colors.py ~/Downloads/Herbstlaubmusik_Druckdatei.pdf

## Passwort

Die Seite fragt jedes Handy einmal nach dem Passwort (`lock.js`). Die Songliste liegt nur verschlüsselt im Netz (`deck.enc.json`, AES-GCM, Schlüssel per PBKDF2 aus dem Passwort); ohne Passwort gibt es nichts abzuspielen. Das Handy merkt sich den Schlüssel, nicht das Passwort. Groß- und Kleinschreibung ist egal.

```
node tools/set-password.mjs          # Passwort setzen oder ändern, auch nach jeder Änderung an deck.json
node tools/set-password.mjs --open   # deck.json aus deck.enc.json zurückholen
```

`deck.json` selbst bleibt auf dem Rechner (`.gitignore`). Ältere Versionen davon stehen weiter im Git-Verlauf.

## Kartenliste (deck.json)

`deck.json` enthält eure Kartenliste: zu jeder Spotify-Track-ID die Rückseite der Karte (Nummer, Kartenjahr, bei Covern das Jahr des Originals, Titel, Interpret) und die passende Aufnahme bei Apple Music. Maßgeblich ist das Kartenjahr aus `Herbstlaubmusik_Songliste.xlsx`. Karten aus der Liste spielen sofort die richtige Aufnahme, und „Lösung zeigen“ zeigt genau das, was auf der Rückseite steht. Prüfen ist für sie nicht nötig.

Alle 131 Aufnahmen wurden mit Spotify abgeglichen (gleiche Länge, gleicher Interpret) und sind im deutschen Store mit Vorschau verfügbar.

Jahr, Titel oder Interpret geändert? In der Excel-Liste anpassen und dann:

```
python3 tools/update-deck.py ~/Downloads/Herbstlaubmusik_Songliste.xlsx
```

Neue Songs, die nicht in `deck.json` stehen, sucht die App selbst, wie unten beschrieben.

## Wie der Song gefunden wird (Karten außerhalb der Liste)

- Aus dem QR-Code kommt die Spotify-Track-ID. Spotify oEmbed liefert dazu Titel und Cover, ohne Login.
- Die iTunes-Suche liefert Kandidaten mit 30-Sekunden-Vorschau. Gewinnt der Kandidat, dessen Cover dem Spotify-Cover gleicht (Form und Farben), so fallen Cover-Versionen und gleichnamige Songs heraus.
- Bei seltenen Songs kann das danebengehen. Dafür gibt es **Karten prüfen**: einmal alle Karten scannen, das gefundene Lied ansehen und bei Bedarf „Anderer Treffer“ oder „Selbst suchen“ wählen. Das Handy merkt sich die Korrekturen (localStorage).

Test mit 44 bekannten Tracks: 36 richtig, alle als „Cover passt“ markierten Treffer stimmten; die Fehler waren Songs, die es bei Apple Music nicht oder nur mit anderem Cover gibt.

## Hosten

Reine statische Seite, kein Build. Die Kamera braucht HTTPS, also z. B. GitHub Pages: Repository anlegen, Dateien pushen, unter Settings → Pages den Branch `main` wählen.

Lokal testen: `python3 -m http.server 8777` und http://127.0.0.1:8777 öffnen (localhost darf die Kamera auch ohne HTTPS).

## Ganze Songs mit Spotify

Ohne Spotify spielt die Seite 30 Sekunden von Apple Music. Verbindet sich das Handy, das die Musik spielt, mit einem Spotify-Premium-Konto, läuft der ganze Song von Anfang an (`spotify.js`: Anmeldung mit PKCE, Web Playback SDK; `player.js` schaltet zwischen beiden um). Klappt etwas nicht, läuft die Vorschau und die Seite sagt, warum.

Einschalten:

1. Im [Spotify-Dashboard](https://developer.spotify.com/dashboard) eine App anlegen (das Konto braucht Premium), Web API und Web Playback SDK auswählen, als Redirect URIs `https://herbstlaubmusik.de/` und `http://127.0.0.1:8777/` eintragen.
2. Die Client ID in `spotify.js` bei `CLIENT_ID` eintragen. Sie ist nicht geheim; das Client Secret wird nicht gebraucht und gehört nicht hierher.
3. Unter „User Management“ bis zu 5 weitere Konten freischalten. Andere Konten können sich anmelden, hören aber nur die Vorschau.

Ohne `CLIENT_ID` ist davon auf der Seite nichts zu sehen. Die [Regeln von Spotify](https://developer.spotify.com/policy) erlauben mit diesen Werkzeugen keine Spiele und Quiz; Spotify kann die App deshalb sperren.

Die Spotify-App desselben Kontos zeigt den laufenden Titel an, also beim Spielen nicht hineinschauen.

## Datenschutz

Die Seite fragt nur Apple (iTunes-Lookup für die Vorschau) an, bei Karten außerhalb der Liste zusätzlich Spotify oEmbed (Track-Link) und die iTunes-Suche (Songtitel). Keine Tracker; Korrekturen bleiben auf dem Handy. Wer Spotify verbindet, meldet sich bei Spotify an; das Zugangstoken bleibt auf dem Handy, „Spotify trennen“ löscht es. Die Songliste wird nur verschlüsselt veröffentlicht.
