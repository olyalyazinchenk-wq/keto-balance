"""Bounded router. No raw messages, identity or health data in Mini App links."""
import re
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

PEOPLE = {"одного": 1, "одну": 1, "двоих": 2, "двух": 2, "троих": 3, "три": 3, "трех": 3, "четырех": 4, "четверых": 4}
PATTERN = re.compile(
    r"(?:(?:хочу|собери|подбери|нужен|давай) )?(?:(быстрый) )?ужин"
    r"(?: на (1|2|3|4|одного|одну|двоих|двух|троих|три|трех|четверых|четырех)"
    r"(?: человек[а]?| порци(?:и|ю|й))?)?(?: (?:за )?(15 мин(?:ут)?))?[.!?]?"
)


def dinner_route(text, base):
    normalized = " ".join(text.casefold().replace("ё", "е").split())
    if normalized in {"покупки", "мои покупки", "список покупок", "нас сегодня четверо", "планы изменились"}:
        url = urlsplit(base)
        params = {k: v for k, v in parse_qsl(url.query) if k not in {"screen", "people", "quick", "recipe"}}
        params["screen"] = "supplies"
        return urlunsplit(url._replace(query=urlencode(params), fragment=""))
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
