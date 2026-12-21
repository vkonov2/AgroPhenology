"""Закрытые индексы для редактора. Никакой автоматической эквивалентности."""

import re
from collections import defaultdict

from .catalog_periods import normalize

# Включаем упоминания, отсутствующие в справочнике. Текст и исходное написание
# сохраняются целиком. Одно совпадение не является готовым составом или рецептом.
INGREDIENTS = (
    "сульфат меди",
    "гидроксид кальция",
    "вазелиновое масло",
    "малатион",
    "ципродинил",
    "тиаметоксам",
    "бета-циперметрин",
    "дифеноконазол",
    "дифлубензурон",
    "карбамид",
    "сульфат железа",
    "хлорокись меди",
    "сера коллоидная",
    "имидаклоприд",
    "флудиоксонил",
    "хлорантранилипрол",
    "аверсектин С",
    "мандипропамид",
    "фамоксадон",
    "цимоксанил",
    "азоксистробин",
    "пропамокарб",
    "фосетил алюминия",
    "метальдегид",
    "диазинон",
    "клофентезин",
    "пенконазол",
    "Bacillus subtilis",
    "Bacillus thuringiensis",
    "Trichoderma harzianum",
    "Trichoderma viride",
    "viride",
)
UNRESOLVED = (
    "фитоспорин",
    "триходерма",
    "триходермой",
    "глиокладином",
    "сенной палочкой",
    "железный купорос",
    "бордоская жидкость",
    "мочевины",
    "мочевина",
    "табачная пыль",
    "зола",
    "золой",
    "кальциевой селитрой",
    "брексилом Са",
)
FERTILIZERS = (
    "перегной",
    "мочевина",
    "борная кислота",
    "борной кислотой",
    "нитроаммофоска",
    "гумат калия",
    "суперфосфат",
    "суперфосфата",
    "сульфат калия",
    "сульфата калия",
    "аммиачная селитра",
    "настой коровяка",
    "маг-бором",
    "NPK",
    "монофосфат калия",
    "монофосфатом калия",
    "монофосфата калия",
    "зола",
    "зольный настой",
    "перепревший компост",
    "биогумус",
    "биогумусом",
    "настой травы",
    "кальциевой селитрой",
    "кальциевая селитра",
    "брексилом Са",
    "нашатырный спирт",
    "комплексное удобрение",
    "древесная зола",
    "птичий помет",
    "куриный помет",
    "перегной",
    "компост",
    "доломитовая мука",
)
WORKS = re.compile(
    r"(?:мульчирование|подкладка|утилизация|уборка|опудривание|очистка|полив|побелка)[^.;]*",
    re.IGNORECASE,
)
CONDITIONS = re.compile(
    r"\[[^]]+\]|\([^)]*\)|(?:запрещена|каждые|через|за \d|после|перед)[^.;]*", re.IGNORECASE
)


def phrases(vocabulary):
    terms = sorted(set(vocabulary), key=lambda v: (-len(v), v))
    return re.compile(
        r"(?<![\w-])(?:" + "|".join(re.escape(v) for v in terms) + r")(?![\w-])", re.IGNORECASE
    )


def concordance(rows):
    """Дать адрес каждой находке. Смежные строки разных листов не объединять."""
    ingredients = phrases(INGREDIENTS)
    unknown = phrases(UNRESOLVED)
    fertilizers = phrases(FERTILIZERS)
    analogs = defaultdict(list)
    work, care = [], []
    for row in rows:
        if row.source_ref.startswith("$."):
            for idx, title in enumerate(row.raw["analogs"]):
                ref = f"{row.source_ref}.analogs[{idx}]"
                analogs[normalize(title)].append({"source_ref": ref, "title": title})
        for topic in row.parsed.get("topics", []):
            fragment = topic["fragment"]
            care.append(
                dict(
                    **topic,
                    source_ref=row.source_ref,
                    crop_id=row.parsed["crop_id"],
                    nutrition_mentions=fertilizers.findall(fragment),
                    conditions=CONDITIONS.findall(fragment),
                    other_work=WORKS.findall(fragment),
                )
            )
        grouped = []
        for f in row.parsed.get("fragments", []):
            text = f["fragment"]
            if text.startswith(("🟢", "🔴")) and grouped:
                # Один перенос внутри абзаца E9. Метки относятся к тому же периоду.
                last = grouped[-1]
                pos = len(last["fragment"]) + 1
                last["fragment"] += " " + text
                last["mentions"].extend(
                    {**m, "start": m["start"] + pos, "end": m["end"] + pos} for m in f["mentions"]
                )
            else:
                grouped.append({**f, "mentions": list(f["mentions"])})
        for item in grouped:
            text = item["fragment"]
            item.pop("unverified_details", None)
            item.update(
                source_ref=row.source_ref,
                conditions=CONDITIONS.findall(text),
                other_work=WORKS.findall(text),
                unresolved=unknown.findall(text),
                ingredients=[
                    {"mention": m[0], "start": m.start(), "end": m.end()}
                    for m in ingredients.finditer(text)
                ],
                status="needs_review",
            )
            work.append(item)
    return {"care": care, "protection": work, "analog_mentions": dict(analogs)}
