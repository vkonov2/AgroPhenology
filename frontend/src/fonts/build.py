"""Rebuild the local fonts from Fontsource. See docs/dacha-mvp/README.md.

Onest and Literata are distributed under SIL OFL 1.1 (public/licenses.txt).
"""

from pathlib import Path
from tempfile import TemporaryDirectory

from fontTools import subset
from fontTools.merge import Merger
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

HERE = Path(__file__).resolve().parent
SOURCES = HERE.parents[1] / "node_modules" / "@fontsource-variable"
RUSSIAN = " \u00a0\u0301Ёё№" + "".join(chr(c) for c in range(0x410, 0x450))
MARKS = " \u00a0«·»−" + "".join(
    chr(c)
    for start, end in ((0x21, 0x40), (0x5B, 0x60), (0x7B, 0x7E), (0x2000, 0x206F))
    for c in range(start, end + 1)
)


def extract(family, script, style, text, weight=None):
    source = SOURCES / family / "files" / f"{family}-{script}-wght-{style}.woff2"
    font = TTFont(source, recalcTimestamp=False, recalcBBoxes=False)
    options = subset.Options()
    options.layout_features = ["*"]
    sub = subset.Subsetter(options=options)
    sub.populate(text=text)
    sub.subset(font)
    if weight is not None:
        instantiateVariableFont(font, {"wght": weight}, inplace=True)
    return font


def heading():
    # The year on the home page is the only italic text. Keep all ten digits.
    parts = (
        extract("literata", "cyrillic", "italic", " вгоду", 530),
        extract("literata", "latin", "italic", "0123456789", 530),
    )
    with TemporaryDirectory() as temp:
        files = []
        for index, part in enumerate(parts):
            part.flavor = None
            files.append(str(Path(temp) / f"{index}.ttf"))
            part.save(files[-1])
        font = Merger().merge(files)
    # FontTools' merger uses the current date. Retain the source timestamps instead.
    font.recalcTimestamp = False
    font["head"].created = min(part["head"].created for part in parts)
    font["head"].modified = max(part["head"].modified for part in parts)
    font.flavor = "woff2"
    return font


if __name__ == "__main__":
    for family, style in (("onest", "normal"), ("literata", "normal"), ("literata", "italic")):
        chars = MARKS + ("°C" if family == "onest" else "")
        extract(family, "latin", style, chars).save(HERE / f"{family}-{style}-marks.woff2")
    extract("onest", "cyrillic", "normal", RUSSIAN).save(HERE / "onest-ru.woff2")
    extract("literata", "cyrillic", "normal", RUSSIAN, (450, 660)).save(HERE / "literata-ru.woff2")
    heading().save(HERE / "literata-year.woff2")
