"""Названия из ДВ для справки по культуре. Не регламенты и не назначения."""

from functools import cache

import sqlalchemy as sa

from . import catalog_db as t
from .catalog_import import DV, digest
from .catalog_review import phrases
from .season_2027 import VERSION, release

# Разметка относится только к этой редакции E2:E15. Сырые строки и произвольные
# совпадения из словаря редактора не становятся публичными названиями.
RELEASE_DIGEST = "f8535de6a09b5ba7e11fae3ac8d88d67616062a27969b9361778c51c25f74bcc"
SUBSTANCES = (
    "Аверсектин С",
    "Азоксистробин",
    "Бета-циперметрин",
    "Диазинон",
    "Дифеноконазол",
    "Дифлубензурон",
    "Имидаклоприд",
    "Карбамид",
    "Малатион",
    "Мандипропамид",
    "Пенконазол",
    "Сера коллоидная",
    "Сульфат железа",
    "Сульфат меди",
    "Тиаметоксам",
    "Фамоксадон",
    "Флудиоксонил",
    "Хлорантранилипрол",
    "Хлорокись меди",
    "Цимоксанил",
    "Ципродинил",
)
ORGANISMS = (
    "Bacillus subtilis",
    "Bacillus thuringiensis",
    "Trichoderma harzianum",
    "Trichoderma viride",
)
NAMES = SUBSTANCES + ORGANISMS
MENTION = phrases(NAMES)

# Только отдельные, явно названные связи. Не назначаем каждому компоненту
# смеси все цели строки. В частности, в E3 учтён ответ 41, в E8 и E11
# разграничены цели внутри одной строки, а в E6 у строки два заголовка.
TOPICS = {
    "apple": {"apple_scab": ("Дифеноконазол",)},
    "strawberry": {"strawberry_mould": ("Bacillus subtilis",)},
    "potato": {
        "colorado_beetle": ("Хлорантранилипрол", "Тиаметоксам"),
        "potato_blight": ("Мандипропамид", "Bacillus subtilis"),
    },
    "onion": {"onion_fly": ("Диазинон", "Тиаметоксам", "Бета-циперметрин")},
    "winter_garlic": {"onion_fly": ("Аверсектин С",)},
    "zucchini": {"spider_mite": ("Аверсектин С",), "powdery_mildew": ("Bacillus subtilis",)},
    "pepper": {
        "aphid": ("Аверсектин С", "Имидаклоприд"),
        "pepper_blight": ("Bacillus subtilis", "Азоксистробин"),
    },
    "pear": {"pear_scab": ("Дифеноконазол",), "rust": ("Дифеноконазол",)},
}


@cache
def _sources():
    """Запоминаем только эталонный разбор из поставки, не ответы и не состояние БД."""
    data = release()
    if digest(data) != RELEASE_DIGEST:
        return {}
    return {
        row["parsed"]["crop_id"]: (row["source_ref"], row["parsed"])
        for row in data["sources"]
        if row["source_ref"].startswith(f"{DV}!E")
    }


def for_crop(conn, version, crop_id, issues):
    if version != VERSION or crop_id not in _sources():
        return []
    ref, expected = _sources()[crop_id]
    r, s = t.releases.c, t.sources.c
    parsed = conn.scalar(
        sa.select(s.parsed)
        .join_from(t.sources, t.releases)
        .where(
            r.active, r.version == version, r.digest == RELEASE_DIGEST,
            s.source_ref == ref, s.status != "rejected",
        )
    )
    if parsed != expected:
        return []

    mentions = set()
    for row in parsed["fragments"]:
        text = row["fragment"]
        if crop_id == "cucumber":  # E5, род второго вида сокращён.
            text = text.replace("harzianum / viride", "harzianum / Trichoderma viride")
        mentions.update(word.casefold() for word in MENTION.findall(text))

    topics = TOPICS.get(crop_id, {})
    return [
        {
            "name": name,
            "kind": "organism" if name in ORGANISMS else "substance",
            "issue_ids": [
                i["issue_id"] for i in issues if name in topics.get(i["issue_id"], ())
            ],
        }
        for name in NAMES
        if name.casefold() in mentions
    ]
