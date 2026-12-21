"""Разбор сроков из двух рабочих листов. Никаких расчётов по погоде."""

import re
from calendar import monthrange
from datetime import date

SEASON = 2027
CROPS = {
    "apple": ("Яблоня", ["яблоки"]),
    "strawberry": ("Земляника садовая", ["клубника", "земляника"]),
    "potato": ("Картофель", ["картошка"]),
    "cucumber": ("Огурец", ["огурцы"]),
    "tomato": ("Томат", ["помидор", "помидоры", "томаты"]),
    "onion": ("Лук на репку из севка", ["лук", "севок", "лук-репка"]),
    "winter_garlic": ("Чеснок озимый", ["чеснок", "озимый чеснок"]),
    "zucchini": ("Кабачок", ["кабачки"]),
    "pumpkin": ("Тыква", ["тыквы"]),
    "pepper": ("Перец", ["перцы"]),
    "gooseberry": ("Крыжовник", ["крыжовник"]),
    "currant": ("Смородина", ["смородина"]),
    "plum": ("Слива", ["сливы"]),
    "pear": ("Груша", ["груши"]),
}
WEATHER = {
    "apple": "apple_scab",
    "strawberry": "strawberry_mould",
    "potato": "potato_blight",
    "cucumber": "cucumber_downy",
    "tomato": "tomato_blight",
    "onion": "onion_downy",
}
MONTHS = ("янв", "фев", "мар", "апр", "ма", "июн", "июл", "авг", "сен", "окт", "ноя", "дек")


def normalize(value: str) -> str:
    return re.sub(r"[\s\-−–—]+", " ", value.casefold().replace("ё", "е")).strip()


def month(word: str) -> int:
    for m, name in enumerate(MONTHS, 1):
        if word.casefold().startswith(name):
            return m
    raise ValueError(f"Неизвестный месяц {word!r}")


def span(raw: str, offset: int = 0) -> dict:
    """Границы для отображения. Относительные даты сюда не попадают."""
    year = SEASON + offset
    value = " ".join(raw.casefold().replace("—", "–").split()).rstrip(".")
    single = value.startswith("с ")
    value = value.removeprefix("с ")
    edges = re.split(r"–(?!\d декада)", value)
    if len(edges) not in (1, 2):
        raise ValueError(raw)
    bounds, precision = [], []
    for side, part in enumerate((edges[0], edges[-1])):
        part = part.strip()
        if part.isdecimal() and not side:
            part += " " + edges[-1].split()[-1]
        match = re.fullmatch(
            r"(?:(\d{1,2}|кон\.?|нач\.?|сер\.?) )?([а-я]+)\.?(?: \(([1-3])(?:–([1-3]))? декада\))?",
            part,
        )
        if not match:
            raise ValueError(raw)
        day, name, first, last = match.groups()
        m = month(name)
        last_day = monthrange(year, m)[1]
        if first:
            decade = int((last if side else first) or first)
            n = (10, 20, last_day)[decade - 1] if side else 1 + (decade - 1) * 10
            label = "декада"
        elif not day:
            n, label = (last_day if side else 1), "месяц"
        elif day.isdecimal():
            n, label = int(day), "дни"
        else:
            start, end, label = {
                "кон": (21, last_day, "конец месяца"),
                "нач": (1, 10, "начало месяца"),
                "сер": (11, 20, "середина месяца"),
            }[day.rstrip(".")]
            n = end if side else start
        precision.append(label)
        bounds.append(date(year, m, n).isoformat())
    if bounds[0] > bounds[1]:
        raise ValueError(raw)
    return {
        "start": bounds[0],
        "end": bounds[1],
        "year_offset": offset,
        "precision": "с указанной даты" if single else " — ".join(dict.fromkeys(precision)),
    }


def lines(text: str):
    return [" ".join(line.split()) for line in text.splitlines() if line.strip()]


def period_condition(raw: str) -> tuple[str, str]:
    match = re.search(r"\((?!\d(?:–\d)? декада\))(.+)\)$", raw)
    return (raw[: match.start()].strip(), match[1]) if match else (raw.strip(), "")


STAGES = {
    "Рассада": ("planting", "Посев на рассаду", "seedlings"),
    "Семена в ОГ": ("planting", "Посев в открытый грунт", "direct"),
    "Высадка рассады": ("planting", "Высадка рассады", "transplant"),
    "Высадка в ОГ": ("planting", "Высадка в открытый грунт", "transplant"),
    "Посадка саженцев": ("planting", "Посадка саженцев", "tree_planting"),
    "Посадка": ("planting", "Посадка", "planting"),
    "Урожай": ("harvest", "Сбор урожая", "harvest"),
    "Старт роста": ("development", "Начало роста", "growth"),
    "Бутонизация": ("development", "Бутонизация", "budding"),
    "Набор зеленой массы и завязи": ("development", "Рост зелени и завязей", "leaf_growth"),
    "Активное плодоношение и налив": ("development", "Плодоношение и налив", "fruiting"),
    "Налив плодов и ягод": ("development", "Налив плодов и ягод", "fruiting"),
    "Подготовка к зиме": ("development", "Подготовка к зиме", "winter"),
    "Цветение": ("development", "Цветение", "flowering"),
    "Активный налив": ("development", "Активный налив", "fruiting"),
    "Формирование головки": ("development", "Формирование головки", "bulb"),
    "Рост завязей": ("development", "Рост завязей", "setting"),
    "Налив плодов": ("development", "Налив плодов", "fruiting"),
    "«Зеленый конус» и выдвижение бутонов": (
        "development",
        "«Зелёный конус» и выдвижение бутонов",
        "green_cone",
    ),
}


def stages(crop: str, raw: str):
    for line in lines(raw):
        if line in {"Урожай:", "Посадка:"}:
            continue
        variant = None
        if line.startswith("(под временное укрытие"):
            key, when = "Высадка рассады", line.split("— ")[1][:-1]
            variant = "Под временное укрытие"
        else:
            key, when = line.split(": ", 1)
        if key.startswith("• "):
            variant = key[2:]
            key = "Урожай"
        kind, title, phase = STAGES[key]
        if phase in {"direct", "seedlings", "transplant"} and crop in {
            "cucumber",
            "pumpkin",
            "zucchini",
        }:
            variant = "Прямой посев" if phase == "direct" else "Через рассаду"
        period, condition = period_condition(when)
        for pos, part in enumerate(period.split(" или ")):
            if " или " in period:
                variant = "Весной" if pos == 0 else ("Летом" if crop == "strawberry" else "Осенью")
            for offset in (-1, 0) if crop == "winter_garlic" and kind == "planting" else (0,):
                if crop == "winter_garlic" and kind == "planting":
                    variant = f"К урожаю {SEASON + offset + 1} года"
                layer = dict(kind=kind, title=title, phase_id=phase, **span(part, offset))
                if variant:
                    layer["variant"] = variant
                if condition:
                    layer["condition"] = condition
                yield layer


# Только справочные наименования. Один и тот же ключ допустим для нескольких культур.
PESTS = {
    "цветоед": "blossom_weevil",
    "плодожорка": "codling_moth",
    "долгоносик": "weevil",
    "клещ": "mite",
    "колорадский жук": "colorado_beetle",
    "паутинный клещ": "spider_mite",
    "луковая муха": "onion_fly",
    "скрытнохоботник": "onion_weevil",
    "бахчевая тля": "melon_aphid",
    "тля": "aphid",
    "слизни": "slugs",
    "огневка": "gooseberry_moth",
    "пилильщик": "sawfly",
    "почковый клещ": "bud_mite",
    "сливовая плодожорка": "plum_moth",
    "грушевая медяница": "pear_psylla",
}
DISEASES = {
    "серая гниль": "strawberry_mould",
    "пятнистости": "leaf_spots",
    "альтернариоз": "early_blight",
    "корневые гнили": "root_rot",
    "фузариоз": "fusarium",
    "ржавчина": "rust",
    "мучнистая роса": "powdery_mildew",
    "белая гниль": "white_rot",
    "бактериоз": "bacteriosis",
    "антракноз": "anthracnose",
    "септориоз": "septoria",
    "бокальчатая ржавчина": "goblet_rust",
    "монилиоз (ожог)": "moniliosis",
    "клястероспориоз": "shot_hole",
    "плодовая гниль": "fruit_rot",
}


def observations(crop: str, raw: str):
    for line in lines(raw):
        names, _, when = line.partition(": ")
        when, condition = period_condition(when)
        for value in re.split(r" / |, ", names):
            title = value[0].upper() + value[1:]
            key = normalize(title.removesuffix(" (1-е поколение)"))
            if key == "вершинная гниль":
                id_, kind = "blossom_end_rot", "disorder"
            elif key in PESTS:
                id_, kind = PESTS[key], "pest"
            elif key in ("парша", "фитофтороз", "пероноспороз"):
                id_, kind = (
                    crop
                    + "_"
                    + {"парша": "scab", "фитофтороз": "blight", "пероноспороз": "downy"}[key],
                    "disease",
                )
            else:
                id_, kind = DISEASES[key], "disease"
            issue = {"issue_id": id_, "title": title.removesuffix(" (1-е поколение)"), "type": kind}
            if condition or title != issue["title"]:
                issue["condition"] = " · ".join(
                    filter(None, ["Первое поколение" if title != issue["title"] else "", condition])
                )
            layer = (
                dict(kind="observation", title=title, issue_id=id_, **span(when)) if when else None
            )
            if layer and condition:
                layer["condition"] = condition
            yield issue, layer


# Нейтральные темы для календаря, без рецептов и неподтверждённых доз.
# Ключи соответствуют месяцу, а не порядку строк в ячейке C.
CARE = {
    "apple": {
        4: "Начало роста",
        5: "Перед цветением",
        6: "Рост и полив",
        7: "Налив плодов",
        8: "Созревание",
        9: "Полив и мульчирование",
    },
    "strawberry": {
        4: "Начало роста",
        5: "Бутонизация",
        6: "Налив ягод",
        7: "После сбора и обрезки",
        8: "Подготовка к зиме",
        9: "Мульчирование",
    },
    "potato": {
        5: "При посадке",
        6: "Перед окучиванием",
        7: "Цветение",
        8: "Подкормка не запланирована",
        9: "Уборка ботвы и подготовка почвы",
    },
    "cucumber": {
        5: "Рассада",
        6: "Через 10 дней после высадки",
        7: "Налив плодов",
        8: "Созревание",
        9: "Уборка ботвы и подготовка почвы",
    },
    "tomato": {4: "Рассада", 6: "Через 10 дней после высадки", 7: "Налив плодов", 8: "Созревание"},
    "onion": {
        5: "При появлении 3–4 перьев",
        6: "Формирование головки",
        7: "Завершение поливов и подкормок за 2–3 недели до сбора",
        8: "Подготовка грядок после уборки",
    },
    "winter_garlic": {
        4: "Начало роста",
        6: "Формирование головки",
        7: "Завершение поливов и подкормок за 2–3 недели до сбора",
        8: "Подготовка грядок после уборки",
        9: "Подготовка почвы при осенней посадке",
    },
}
for crop in ("zucchini", "pumpkin", "pepper"):
    CARE[crop] = {
        **(
            {5: "Рассада, до высадки"}
            if crop == "pumpkin"
            else {4: "Рассада"}
            if crop == "pepper"
            else {}
        ),
        6: "Через 10 дней после высадки",
        7: "Налив плодов",
        8: "Созревание",
        9: "Подготовка грядок после уборки",
    }
for crop in ("gooseberry", "currant", "plum", "pear"):
    CARE[crop] = {
        4: "Начало роста",
        5: "Бутонизация и цветение",
        6: "Рост завязей",
        7: "После сбора ягод" if crop in ("gooseberry", "currant") else "Налив плодов",
        8: "Подготовка к зиме",
        9: "Мульчирование и полив",
    }


def care(crop: str, raw: str):
    for line in lines(raw):
        if crop == "pepper" and line.startswith("Кабачки,"):
            continue
        period = line.split("(", 1)[0].strip()
        m = month(period.split()[0])
        topic = CARE[crop].get(m)
        if not topic:
            continue
        if (m == 7 and crop in ("onion", "winter_garlic")) or (crop == "potato" and m == 8):
            action = "skip"
        elif m >= 9 or (m == 8 and crop in ("onion", "winter_garlic")):
            action = "care"
        else:
            action = "feeding"
        title = {"skip": "Перерыв в подкормках", "care": "Уход", "feeding": "Подкормка"}[action]
        yield dict(kind="care", title=title, phase_id=action, condition=topic, **span(period)), line
