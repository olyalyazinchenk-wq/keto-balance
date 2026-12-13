"""Bounded router. No raw messages, identity or health data in Mini App links."""
import re
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

PEOPLE = {"одного": 1, "одну": 1, "двоих": 2, "двух": 2, "четверых": 4}
PATTERN = re.compile(
    r"(?:(быстрый) )?ужин(?: на (1|2|4|одного|одну|двоих|двух|четверых)(?: человек[а]?)?)?"
    r"(?: (?:за )?(15 мин(?:ут)?))?[.!?]?"
)


def dinner_route(text, base):
    normalized = " ".join(text.casefold().replace("ё", "е").split())
    match = PATTERN.fullmatch(normalized)
    if not match:
        return None
    fast, count, limit = match.groups()
    url = urlsplit(base)
    query = {k: v for k, v in parse_qsl(url.query) if k not in {"quick", "screen", "people", "recipe"}}
    query["screen"] = "supper"
    if count:
        query["people"] = PEOPLE.get(count, count)
    if fast or limit:
        query["quick"] = 1
    return urlunsplit(url._replace(query=urlencode(query), fragment=""))
