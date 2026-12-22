#!/usr/bin/env python3
"""Copies the card backs from the song list (xlsx) into deck.json.

    python3 tools/update-deck.py ~/Downloads/Herbstlaubmusik_Songliste.xlsx

Understands both list layouts:
  - "Nummer", "Kartenjahr", "Original", "Interpret", "Spotify Track ID" (the card list)
  - "Nummerierung", "Jahr für Karte", "Titel für Karte", "Interpret", "Spotify Track ID" (the checked list)
The card year is what the game shows; "Original" (the original's year, covers only) is shown small.
"Gedruckt" = "Nein" marks songs that exist only in the digital stack; a "Playlist" with "Christmas"
marks Christmas songs (the digital game can play only those).
The Apple recording of each card stays as it is. Songs that are new in the list get no Apple
recording here; the app finds those by itself, like any card that is not in the list.
Needs openpyxl (pip install openpyxl).
"""
import json
import pathlib
import sys

import openpyxl

DECK = pathlib.Path(__file__).resolve().parent.parent / 'deck.json'
COLUMNS = {  # field -> accepted headers, first match wins
    'id': ['Spotify Track ID'],
    'n': ['Nummer', 'Nummerierung'],
    'year': ['Kartenjahr', 'Jahr für Karte'],
    'original': ['Original'],
    'title': ['Titel für Karte'],
    'artist': ['Interpret'],
    'printed': ['Gedruckt'],  # "Nein" = only in the digital stack
    'playlist': ['Playlist'],  # contains "Christmas" = Christmas song
}
REQUIRED = ['id', 'n', 'year', 'artist']


def main(path: str) -> None:
    wb = openpyxl.load_workbook(path, data_only=True)
    ws = wb['Alle Songs'] if 'Alle Songs' in wb.sheetnames else wb.active
    header = [c.value for c in ws[1]]
    col = {}
    for field, names in COLUMNS.items():
        for name in names:
            if name in header:
                col[field] = header.index(name)
                break
    missing = [COLUMNS[f][0] for f in REQUIRED if f not in col]
    if missing:
        sys.exit(f'Spalten fehlen: {", ".join(missing)}')

    deck = json.loads(DECK.read_text())
    cards = deck['cards']
    seen, changed, new = set(), [], []
    for row in ws.iter_rows(min_row=2, values_only=True):
        sid = row[col['id']]
        if not sid or not isinstance(row[col['n']], int):
            continue  # empty lines and the legend below the table
        seen.add(sid)
        want = {'n': row[col['n']], 'artist': str(row[col['artist']]).strip(), 'year': int(row[col['year']])}
        if 'title' in col:
            want['title'] = str(row[col['title']]).strip()
        if 'original' in col:
            orig = row[col['original']]
            want['original'] = int(orig) if orig not in (None, '') and int(orig) != want['year'] else None
        if 'printed' in col:
            want['printed'] = False if str(row[col['printed']] or '').strip().lower() == 'nein' else None
        if 'playlist' in col:
            want['xmas'] = True if 'christmas' in str(row[col['playlist']] or '').lower() else None
        card = cards.get(sid)
        if card is None:
            new.append(f"{want['n']}: {want['artist']} - {want.get('title', sid)}")
            continue
        diff = {k: v for k, v in want.items() if card.get(k) != v}
        if diff:
            changed.append(f"{want['n']} {card['title']}: " + ', '.join(f'{k} {card.get(k)!r} -> {v!r}' for k, v in diff.items()))
            card.update(diff)
        for k in ('original', 'printed', 'xmas'):  # only stored where it says something
            if card.get(k) is None:
                card.pop(k, None)

    gone = [f"{c['n']}: {c['artist']} - {c['title']}" for sid, c in cards.items() if sid not in seen]
    DECK.write_text(json.dumps(deck, ensure_ascii=False, indent=1) + '\n')
    print(f'{len(changed)} Karten geändert')
    for line in changed:
        print('  ', line)
    if new:
        print('Neu in der Liste, ohne feste Apple-Aufnahme (die App sucht selbst):')
        for line in new:
            print('  ', line)
    if gone:
        print('Im deck.json, aber nicht mehr in der Liste (bleiben drin, schaden nicht):')
        for line in gone:
            print('  ', line)
    print('Veröffentlichen: node tools/set-password.mjs (verschlüsselt die Liste), dann committen und pushen.')


if __name__ == '__main__':
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(sys.argv[1])
