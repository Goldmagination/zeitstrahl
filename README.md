# Zeitstrahl

Musik-Kartenspiel für selbst gedruckte Karten: Vorne ist ein QR-Code mit einem Spotify-Link, hinten stehen Jahr, Interpret und Titel. Das Handy scannt die Karte und spielt den Song, ohne ihn zu verraten. Die Spieler legen die Karte in ihren Zeitstrahl und drehen sie zur Kontrolle um.

## Wie der Song gefunden wird

- Aus dem QR-Code kommt die Spotify-Track-ID. Spotify oEmbed liefert dazu Titel und Cover, ohne Login.
- Die iTunes-Suche liefert Kandidaten mit 30-Sekunden-Vorschau. Gewinnt der Kandidat, dessen Cover dem Spotify-Cover gleicht (Form und Farben), so fallen Cover-Versionen und gleichnamige Songs heraus.
- Bei seltenen Songs kann das danebengehen. Dafür gibt es **Karten prüfen**: einmal alle Karten scannen, das gefundene Lied ansehen und bei Bedarf „Anderer Treffer“ oder „Selbst suchen“ wählen. Das Handy merkt sich die Korrekturen (localStorage).

Test mit 44 bekannten Tracks: 36 richtig, alle als „Cover passt“ markierten Treffer stimmten; die Fehler waren Songs, die es bei Apple Music nicht oder nur mit anderem Cover gibt.

## Hosten

Reine statische Seite, kein Build. Die Kamera braucht HTTPS, also z. B. GitHub Pages: Repository anlegen, Dateien pushen, unter Settings → Pages den Branch `main` wählen.

Lokal testen: `python3 -m http.server 8777` und http://127.0.0.1:8777 öffnen (localhost darf die Kamera auch ohne HTTPS).

## Datenschutz

Die Seite fragt nur Spotify oEmbed (Track-Link) und die iTunes-Suche (Songtitel) an. Keine Konten, keine Tracker; Korrekturen bleiben auf dem Handy.
