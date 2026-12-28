"""What can be checked in a reading without a model: the digits a VIN and the machine-readable
zone of a passport carry for that. Nothing is corrected here: a value that does not add up is
named to the employee, who compares it with the document."""

import re
from dataclasses import asdict, dataclass

# The Cyrillic letters that look like Latin ones, and back: a service writes either.
LATIN = str.maketrans("АВЕКМНОРСТУХ", "ABEKMHOPCTYX")
CYRILLIC = str.maketrans("ABEKMHOPCTYX", "АВЕКМНОРСТУХ")


@dataclass(frozen=True)
class Check:
    """`field` — what to look at, `code` — why, `value` — what the other place of the document
    says, when it says."""

    field: str
    code: str
    value: str = ""

    def payload(self) -> dict[str, str]:
        return asdict(self)


# --- VIN ------------------------------------------------------------------------------------------

VIN_WEIGHTS = (8, 7, 6, 5, 4, 3, 2, 10, 0, 9, 8, 7, 6, 5, 4, 3, 2)
VIN_VALUES = {
    **{str(d): d for d in range(10)},
    **dict(zip("ABCDEFGH", range(1, 9), strict=True)),
    **dict(zip("JKLMN", range(1, 6), strict=True)),
    **{"P": 7, "R": 9},
    **dict(zip("STUVWXYZ", range(2, 10), strict=True)),
}


def vin(value: str) -> list[Check]:
    """The letters I, O and Q are never in a VIN (ISO 3779). The ninth sign is a check digit only
    in the VINs of North America (1–5) and of China (L): elsewhere it means nothing."""
    if not value:
        return []
    if re.search(r"[^A-HJ-NPR-Z0-9]", value):
        return [Check("vin", "vin_characters")]
    if len(value) != 17:
        return [Check("vin", "vin_length")]
    if value[0] in "12345L":
        rest = sum(VIN_VALUES[c] * w for c, w in zip(value, VIN_WEIGHTS, strict=True)) % 11
        if value[8] != ("X" if rest == 10 else str(rest)):
            return [Check("vin", "vin_check_digit")]
    return []


def vin_proved(value: str) -> bool:
    """The check digit means something in this VIN and agrees."""
    return bool(value) and value[0] in "12345L" and not vin(value)


# --- The plate of a vehicle -----------------------------------------------------------------------

_RU_PLATE = re.compile(r"[ABEKMHOPCTYX]\d{3}[ABEKMHOPCTYX]{2}\d{2,3}")


def russian_plate(plate: str, country: str) -> str:
    """A Russian plate holds only the letters both alphabets have, and a service writes it now in
    one, now in the other. It is brought to Cyrillic, as Russian papers print it (PROPOSAL, агент,
    не подтверждено); any other plate stays as read."""
    if country != "RU":
        return plate
    bare = re.sub(r"[\s\-]", "", plate).upper().translate(LATIN)
    return bare.translate(CYRILLIC) if _RU_PLATE.fullmatch(bare) else plate


# --- The machine-readable zone (ICAO 9303) --------------------------------------------------------

_LINE = re.compile(
    r"(?P<number>[A-Z0-9<]{1,12}?)(?P<number_digit>\d)(?P<state>[A-Z][A-Z<]{2})"
    r"(?P<birth>\d{6})(?P<birth_digit>\d)[MFX<](?P<expiry>\d{6})(?P<expiry_digit>\d)"
    r"(?P<rest>[A-Z0-9<]*)"
)
_CARD_FIRST = re.compile(r"[ACI][A-Z0-9<][A-Z<]{3}(?P<number>[A-Z0-9<]{9})(?P<digit>\d)")
_CARD_SECOND = re.compile(
    r"(?P<birth>\d{6})(?P<birth_digit>\d)[MFX<](?P<expiry>\d{6})(?P<expiry_digit>\d)"
)


def _adds_up(value: str, digit: str) -> bool:
    def worth(sign: str) -> int:
        return 0 if sign == "<" else int(sign) if sign.isdigit() else ord(sign) - 55

    return sum(worth(c) * (7, 3, 1)[i % 3] for i, c in enumerate(value)) % 10 == int(digit)


def _zone(text: str) -> dict[str, tuple[str, bool]] | None:
    """The number, the date of birth and the date of expiry of the zone, each with whether its
    check digit agrees; `None` — there is no zone, or it is not read well enough to tell."""
    lines = [re.sub(r"\s", "", line).upper() for line in text.splitlines()]
    lines = [line for line in lines if line]
    if len(lines) == 2 and (found := _LINE.match(lines[1])):
        number = found["number"]
        agrees = _adds_up(number, found["number_digit"])
        if lines[0].startswith("PNRUS") and re.fullmatch(r"\d", found["rest"][:1]):
            # The Russian internal passport: the fourth digit of the series stands apart.
            number = number[:3] + found["rest"][0] + number[3:]
    elif (
        len(lines) == 3
        and (first := _CARD_FIRST.match(lines[0]))
        and (found := _CARD_SECOND.match(lines[1]))
    ):
        number, agrees = first["number"], _adds_up(first["number"], first["digit"])
    else:
        return None
    return {
        "number": (number.replace("<", ""), agrees),
        "birth_date": (found["birth"], _adds_up(found["birth"], found["birth_digit"])),
        "expires_on": (found["expiry"], _adds_up(found["expiry"], found["expiry_digit"])),
    }


def _plain(value: str) -> str:
    return re.sub(r"[^A-Z0-9]", "", value.upper().translate(LATIN))


def mrz(zone: str, number: str, birth_date: str, expires_on: str) -> list[Check]:
    """The printed values compared with the zone. A part of the zone whose digit agrees is right:
    a printed value unlike it is named together with it. A digit that does not agree means that the
    zone itself is misread, and only that is said."""
    parts = _zone(zone)
    if parts is None:
        return []
    found = []
    printed = {
        "number": _plain(number),
        "birth_date": birth_date.replace("-", "")[2:],
        "expires_on": expires_on.replace("-", "")[2:],
    }
    for field, (value, agrees) in parts.items():
        if not agrees:
            found.append(Check(field, "mrz_digit"))
        elif printed[field] != value:
            shown = value
            if field != "number":
                shown = f"{value[4:6]}.{value[2:4]}.{value[:2]}"
            found.append(Check(field, "mrz_differs", shown))
    return found


def mrz_proved(zone: str, number: str, birth_date: str, expires_on: str) -> list[str]:
    """The printed values the zone confirms by a check digit that agrees."""
    if _zone(zone) is None:
        return []
    printed = {"number": number, "birth_date": birth_date, "expires_on": expires_on}
    doubted = {check.field for check in mrz(zone, number, birth_date, expires_on)}
    return [field for field, value in printed.items() if value and field not in doubted]
