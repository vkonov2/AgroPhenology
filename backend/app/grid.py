"""Проверка грубой ячейки. Точное положение участка API не принимает."""

import json
import re
from functools import lru_cache
from itertools import pairwise

from .providers import FIXTURES, SourceUnavailable

_ID = re.compile(r"ru_(0|[1-9][0-9]?)_(0|[1-9][0-9]{0,2})")
# Стабильные cell_id исходных примеров. Повторный код для того же места запрещён.
_RESERVED = {(29, 46): "mo_01", (21, 58): "mo_02", (33, 50): "mo_03"}


def center(cell_id: str) -> tuple[float, float]:
    """The three names are aliases for real cells in both weather grids."""
    indices = next((ij for ij, name in _RESERVED.items() if name == cell_id), None)
    if indices is None:
        if not valid_grid_cell(cell_id):
            raise SourceUnavailable("Нет такой ячейки")
        _, i, j = cell_id.split("_")
        indices = int(i), int(j)
    row, col = indices
    return (530 + row) / 10, (3000 + 15 * col) / 100


@lru_cache(maxsize=1)
def _rings():
    try:
        rings = json.loads((FIXTURES / "central-russia.json").read_text(encoding="utf-8"))["rings"]
        if not rings or any(len(ring) < 4 or ring[0] != ring[-1] for ring in rings):
            raise ValueError("Незамкнутая граница")
        return rings
    except (OSError, TypeError, KeyError, ValueError) as exc:
        raise SourceUnavailable("Нет границы территории") from exc


def valid_grid_cell(cell_id: str) -> bool:
    match = _ID.fullmatch(cell_id)
    if not match:
        return False
    row, col = map(int, match.groups())
    if row > 40 or col > 200 or (row, col) in _RESERVED:
        return False
    lat, lng = 53 + row / 10, 30 + col * 0.15
    # Отдельно от проверки прямоугольника отсекаем центры за границей РФ.
    inside = False
    for ring in _rings():
        for (x1, y1), (x2, y2) in pairwise(ring):
            if (y1 > lat) != (y2 > lat) and lng < x1 + (x2 - x1) * (lat - y1) / (y2 - y1):
                inside = not inside
    return inside
