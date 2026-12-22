#!/usr/bin/env python3
"""Copies the back colour of every printed card from the print file into deck.json.

    python3 tools/card-colors.py ~/Downloads/Herbstlaubmusik_Druckdatei.pdf

The digital cards then look like the printed ones (same colour for the same number).
Cards that are not printed get a colour by their number. Needs PyMuPDF (pip install pymupdf).
"""
import json
import pathlib
import re
import sys

import pymupdf

DECK = pathlib.Path(__file__).resolve().parent.parent / 'deck.json'
# back colours of the print file, in the order the site knows them (style.css .c0 to .c3)
PALETTE = ['#e0b6ca', '#a9c4e5', '#566fab', '#a65771']


def main(path: str) -> None:
    doc = pymupdf.open(path)
    found = {}
    for page in doc:
        fills = [(d['rect'], d['fill']) for d in page.get_drawings() if d.get('fill')]
        if not fills:
            continue  # a front page
        for block in page.get_text('dict')['blocks']:
            for line in block.get('lines', []):
                for span in line['spans']:
                    if not re.fullmatch(r'\d{3}', span['text'].strip()):
                        continue
                    x0, y0, x1, y1 = span['bbox']
                    centre = pymupdf.Point((x0 + x1) / 2, (y0 + y1) / 2)
                    hit = [f for r, f in fills if r.contains(centre)]
                    if hit:
                        found[int(span['text'])] = '#%02x%02x%02x' % tuple(round(v * 255) for v in hit[0])
    unknown = sorted({c for c in found.values()} - set(PALETTE))
    if unknown:
        sys.exit(f'Unbekannte Rückseitenfarben: {unknown}')
    deck = json.loads(DECK.read_text())
    printed = changed = 0
    for card in deck['cards'].values():
        colour = PALETTE.index(found[card['n']]) if card['n'] in found else card['n'] % len(PALETTE)
        printed += card['n'] in found
        if card.get('color') != colour:
            card['color'] = colour
            changed += 1
    DECK.write_text(json.dumps(deck, ensure_ascii=False, indent=1) + '\n')
    print(f'{printed} Karten mit Druckfarbe, {len(deck["cards"]) - printed} nach Nummer, {changed} geändert')
    print('Veröffentlichen: node tools/set-password.mjs (verschlüsselt die Liste), dann committen und pushen.')


if __name__ == '__main__':
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(sys.argv[1])
