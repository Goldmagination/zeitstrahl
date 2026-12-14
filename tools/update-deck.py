#!/usr/bin/env python3
"""Copies year, title and artist from the checked song list (xlsx) into deck.json.

    python3 tools/update-deck.py ~/Downloads/Hitster_Songliste_geprueft.xlsx

Columns used: "Spotify Track ID", "Jahr für Karte", "Titel für Karte", "Interpret", "Nummerierung".
The Apple recording of each card stays as it is. Songs that are new in the list get no Apple
recording here; the app finds those by itself, like any card that is not in the list.
Needs openpyxl (pip install openpyxl).
"""
import json
import pathlib
import sys

import openpyxl

DECK = pathlib.Path(__file__).resolve().parent.parent / 'deck.json'
NEED = ['Spotify Track ID', 'Jahr für Karte', 'Titel für Karte', 'Interpret', 'Nummerierung']


def main(path: str) -> None:
    wb = openpyxl.load_workbook(path, data_only=True)
    ws = wb['Alle Songs'] if 'Alle Songs' in wb.sheetnames else wb.active
    header = [c.value for c in ws[1]]
    missing = [h for h in NEED if h not in header]
    if missing:
        sys.exit(f'Spalten fehlen: {", ".join(missing)}')
    col = {h: header.index(h) for h in NEED}

    deck = json.loads(DECK.read_text())
    cards = deck['cards']
    seen, changed, new = set(), [], []
    for row in ws.iter_rows(min_row=2, values_only=True):
        sid = row[col['Spotify Track ID']]
        if not sid:
            continue
        seen.add(sid)
        want = {
            'n': row[col['Nummerierung']],
            'title': str(row[col['Titel für Karte']]).strip(),
            'artist': str(row[col['Interpret']]).strip(),
            'year': int(row[col['Jahr für Karte']]),
        }
        card = cards.get(sid)
        if card is None:
            new.append(f"{want['n']}: {want['artist']} - {want['title']}")
            continue
        diff = {k: v for k, v in want.items() if card.get(k) != v}
        if diff:
            changed.append(f"{want['n']}: " + ', '.join(f'{k} {card.get(k)!r} -> {v!r}' for k, v in diff.items()))
            card.update(diff)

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


if __name__ == '__main__':
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(sys.argv[1])
