"""The words by which a table of another system is understood without a model (ТЗ § 25.9.4): the
names of columns and the values of fields with a fixed list, in English, Russian and Thai.

PROPOSAL (агент, не подтверждено): the lists are the agent's; what they do not know is shown to
the employee to choose."""

import re

# Words of a unit at the end of a title: «Пробег, км» is «Пробег».
_UNITS = {
    *("км", "km", "กม", "л", "л с", "с", "hp", "cc", "см3", "куб", "см", "шт", "pcs", "руб"),
    *("rub", "thb", "baht", "бат", "บาท", "usd", "eur", "ซีซี", "แรงม้า"),
}


def title(text: str) -> str:
    """A title in the form it is compared in."""
    text = text.lower().replace("ё", "е").replace("№", " номер ").replace("³", "3")
    # The vowels and the tones of Thai are not «letters» for \\w.
    return " ".join(re.sub(r"[^\w\u0e00-\u0e7f]+|_", " ", text).split())


def bare(text: str) -> str:
    """The title without the unit at its end."""
    words = title(text).split()
    while len(words) > 1 and words[-1] in _UNITS:
        words.pop()
    return " ".join(words)


_CONTACT = {
    "phone": "phone|phone number|telephone|tel|mobile|mobile phone|cell|contact phone|телефон|"
    "номер телефона|тел|мобильный|мобильный телефон|моб тел|моб телефон|контактный телефон|"
    "сотовый|เบอร์โทร|เบอร์โทรศัพท์|โทรศัพท์|โทร|มือถือ|เบอร์มือถือ",
    "phone_2": "phone 2|second phone|additional phone|телефон 2|второй телефон|доп телефон|"
    "дополнительный телефон|เบอร์โทร 2",
    "email": "email|e mail|mail|email address|почта|эл почта|электронная почта|имейл|емейл|อีเมล|"
    "อีเมล์",
    "email_2": "email 2|e mail 2|second email|почта 2|второй email",
    "address": "address|адрес|адрес проживания|адрес регистрации|юридический адрес|ที่อยู่",
    "comment": "comment|comments|note|notes|remark|remarks|комментарий|примечание|примечания|"
    "заметка|заметки|หมายเหตุ",
    "external_id": "id|external id|customer id|client id|код|код клиента|внешний id|id клиента|"
    "номер клиента|код контрагента|รหัสลูกค้า|รหัส",
}
_NAMES = {
    "kind": "client type|customer type|type|тип|тип клиента|вид клиента|тип контрагента|"
    "вид контрагента|юр физ лицо|ประเภทลูกค้า|ประเภท",
    "first_name": "first name|firstname|given name|имя|ชื่อจริง|ชื่อ",
    "last_name": "last name|lastname|surname|family name|фамилия|นามสกุล",
    "middle_name": "middle name|patronymic|отчество|ชื่อกลาง",
    "full_name_last_first": "фио|ф и о|фио клиента|фамилия имя отчество|фамилия имя|клиент фио|"
    "фамилия и имя",
    "full_name_first_last": "full name|name|customer|customer name|client|client name|contact name|"
    "имя фамилия|имя и фамилия|ชื่อ นามสกุล|ชื่อนามสกุล|ชื่อลูกค้า|ชื่อ สกุล",
    "company_name": "company|company name|organization|organisation|legal name|компания|"
    "название компании|организация|название организации|юр лицо|ชื่อบริษัท|บริษัท",
}
_LISTS = {
    "vehicles": {
        "location_id": "location|branch|office|site|локация|филиал|офис|точка|площадка|"
        "место нахождения|местонахождение|สาขา|สถานที่",
        "relation": "relation|ownership|owned|принадлежность|отношение|тип владения|"
        "форма владения|ความเป็นเจ้าของ",
        "name": "name|title|vehicle|car|название|наименование|автомобиль|авто|машина|т с|тс|"
        "ชื่อรถ|รถ",
        "odometer_unit": "odometer unit|mileage unit|единица пробега|ед пробега|หน่วยไมล์",
        "vehicle_type": "type|vehicle type|category|тип|тип тс|тип т с|вид транспорта|вид тс|"
        "категория|тип транспорта|ประเภท|ประเภทรถ",
        "make": "make|brand|manufacturer|марка|марка авто|марка автомобиля|производитель|бренд|"
        "ยี่ห้อ|ยี่ห้อรถ",
        "model": "model|модель|модель авто|модель автомобиля|รุ่น|รุ่นรถ",
        "make_model": "make model|make and model|brand model|car model|марка модель|"
        "марка и модель|марка модель тс|модель марка|авто марка модель|ยี่ห้อ รุ่น|ยี่ห้อรุ่น",
        "year": "year|model year|year of manufacture|production year|год|год выпуска|"
        "год изготовления|г в|г выпуска|ปี|ปีรถ|ปีที่ผลิต|รุ่นปี",
        "plate": "plate|plate number|license plate|licence plate|registration|reg no|"
        "registration number|reg number|гос номер|госномер|гос номер тс|номер|"
        "государственный номер|регистрационный номер|рег номер|грз|номер авто|номерной знак|"
        "номер машины|ทะเบียน|ทะเบียนรถ|เลขทะเบียน|ป้ายทะเบียน|หมายเลขทะเบียน",
        "plate_country": "plate country|country|registration country|страна|страна регистрации|"
        "ประเทศ",
        "vin": "vin|vin code|vin number|vin код|vin номер|вин|вин код|вин номер|"
        "идентификационный номер|เลขตัวถัง vin|เลขวิน",
        "body_number": "body number|body no|номер кузова|кузов номер|кузов",
        "chassis_number": "chassis|chassis number|chassis no|номер шасси|шасси|เลขตัวถัง|"
        "หมายเลขตัวถัง|เลขตัวรถ|เลขแชสซี",
        "frame_number": "frame number|frame no|номер рамы|рама",
        "engine_number": "engine number|engine no|номер двигателя|двигатель номер|เลขเครื่อง|"
        "เลขเครื่องยนต์|หมายเลขเครื่องยนต์",
        "color": "color|colour|цвет|цвет кузова|สี|สีรถ",
        "body_type": "body|body type|body style|тип кузова|вид кузова|ตัวถัง|ลักษณะรถ|แบบตัวถัง",
        "fuel_type": "fuel|fuel type|топливо|тип топлива|вид топлива|тип двигателя|เชื้อเพลิง|"
        "ชนิดเชื้อเพลิง|ประเภทเชื้อเพลิง",
        "transmission": "transmission|gearbox|gear|кпп|акпп мкпп|коробка|коробка передач|"
        "трансмиссия|тип кпп|เกียร์|ระบบเกียร์",
        "drive": "drive|drivetrain|drive type|wheel drive|привод|тип привода|ระบบขับเคลื่อน",
        "engine_volume_cc": "engine volume|engine size|engine capacity|displacement|"
        "engine displacement|engine|объем|объем двигателя|объем двс|рабочий объем|ความจุเครื่องยนต์|"
        "ขนาดเครื่องยนต์",
        "power_hp": "power|horsepower|engine power|мощность|мощность двигателя|л с|แรงม้า|กำลังเครื่อง",
        "seats": "seats|number of seats|мест|количество мест|число мест|ที่นั่ง|จำนวนที่นั่ง",
        "doors": "doors|number of doors|дверей|двери|количество дверей|ประตู|จำนวนประตู",
        "odometer": "odometer|mileage|current mileage|пробег|текущий пробег|одометр|"
        "показания одометра|เลขไมล์|ไมล์|ระยะทาง",
        "owner_name": "owner|owner name|investor|владелец|собственник|инвестор|фио владельца|"
        "เจ้าของ|เจ้าของรถ|ชื่อเจ้าของ",
        "owner_contact": "owner phone|owner contact|телефон владельца|контакт владельца|"
        "телефон собственника|เบอร์เจ้าของ",
    },
    "clients": {
        **_NAMES,
        **_CONTACT,
        "birth_date": "birth date|birthday|date of birth|dob|дата рождения|др|д р|день рождения|"
        "วันเกิด|วันเดือนปีเกิด",
    },
    "counterparties": {
        **_NAMES,
        **_CONTACT,
        "company_name": f"{_NAMES['company_name']}|supplier|supplier name|vendor|контрагент|"
        "поставщик|название|наименование|наименование контрагента|ผู้ขาย|ซัพพลายเออร์",
        "full_name_first_last": "full name|contact name|contact person|контактное лицо|"
        "имя фамилия|имя и фамилия|ชื่อ นามสกุล|ผู้ติดต่อ",
        "registration": "tax id|tin|vat|vat number|registration number|инн|инн кпп|огрн|"
        "реквизиты|регистрационный номер|เลขประจำตัวผู้เสียภาษี|เลขผู้เสียภาษี",
        "category": "category|group|категория|группа|вид деятельности|หมวดหมู่|กลุ่ม",
    },
    "items": {
        "name": "name|item|item name|product|product name|title|description|название|"
        "наименование|наименование товара|товар|номенклатура|запчасть|ชื่อสินค้า|สินค้า|รายการ|ชื่อ",
        "unit": "unit|uom|unit of measure|единица|ед|ед изм|единица измерения|หน่วย|หน่วยนับ",
        "article": "article|part number|part no|sku|sku code|article number|артикул|"
        "каталожный номер|номер запчасти|номер детали|код производителя|รหัสสินค้า|รหัสอะไหล่|"
        "หมายเลขอะไหล่",
        "category": "category|group|product group|категория|группа|группа товаров|หมวดหมู่|กลุ่ม|"
        "ประเภท",
        "manufacturer": "manufacturer|brand|make|производитель|бренд|марка|изготовитель|ยี่ห้อ|"
        "ผู้ผลิต|แบรนด์",
        "model_characteristic": "model|characteristic|characteristics|specification|spec|модель|"
        "характеристика|характеристики|размер|รุ่น|คุณสมบัติ|ขนาด",
        "side": "side|сторона|ด้าน",
        "originality": "originality|original|оригинальность|оригинал аналог|оригинал",
        "condition": "condition|состояние|สภาพ",
        "barcode": "barcode|bar code|ean|upc|штрихкод|штрих код|บาร์โค้ด",
        "comment": _CONTACT["comment"],
        "external_id": "id|code|external id|item code|код|код товара|внешний id|"
        "код номенклатуры|รหัส",
    },
    "stock": {
        "item_id": "article|part number|part no|sku|barcode|item code|code|id|артикул|"
        "каталожный номер|код|код товара|штрихкод|штрих код|รหัสสินค้า|รหัสอะไหล่|บาร์โค้ด|รหัส",
        "item_name": "name|item|item name|product|product name|description|название|"
        "наименование|наименование товара|товар|номенклатура|ชื่อสินค้า|สินค้า|รายการ",
        "context_id": "warehouse|store|location|branch|склад|локация|филиал|магазин|คลัง|"
        "คลังสินค้า|สาขา",
        "lot_external_number": "lot|lot number|batch|batch number|партия|номер партии|"
        "серия|ล็อต|เลขล็อต",
        "production_date": "production date|manufacture date|дата производства|"
        "дата изготовления|วันที่ผลิต",
        "expiry_date": "expiry|expiry date|expiration date|best before|срок годности|годен до|"
        "วันหมดอายุ",
        "packs": "packs|packages|упаковок|количество упаковок|จำนวนแพ็ค",
        "packaging_quantity": "pack size|package size|фасовка|объем упаковки|ขนาดบรรจุ",
        "quantity": "quantity|qty|stock|on hand|in stock|balance|количество|кол во|остаток|"
        "остатки|в наличии|остаток на складе|จำนวน|คงเหลือ|จำนวนคงเหลือ",
        "unit_cost": "cost|unit cost|purchase price|cost price|закупочная цена|цена закупки|"
        "закупка|себестоимость|цена закупочная|ต้นทุน|ราคาทุน|ราคาซื้อ",
        "sale_price": "price|sale price|selling price|retail price|цена|цена продажи|"
        "розничная цена|ราคาขาย|ราคา",
        "serial_number": "serial|serial number|serial no|серийный номер|ซีเรียล|หมายเลขซีเรียล",
        "place_tags": "place|bin|shelf|storage place|место|место хранения|полка|стеллаж|ячейка|"
        "ชั้นวาง|ตำแหน่ง",
    },
}
COLUMNS: dict[str, dict[str, str]] = {}
for _kind, _targets in _LISTS.items():
    _words: dict[str, str] = {}
    for _target, _line in _targets.items():
        for _word in _line.split("|"):
            _words.setdefault(title(_word), _target)
    COLUMNS[_kind] = _words

_SIDES = {"both": "both sides|обе|оба|обе стороны|ทั้งสอง"}
# Field -> code -> its other words; the code itself is always understood.
_VALUES: dict[str, dict[str, str]] = {
    "relation": {
        "own": "owned|our|company|own car|собственное|собственный|собственная|свой|своя|"
        "собственность|владение|наш|наша|ของบริษัท|บริษัท",
        "managed": "investor|investor's|management|managed car|инвесторское|инвестор|"
        "инвесторский|управление|в управлении|นักลงทุน|รับบริหาร",
    },
    "odometer_unit": {
        "km": "kilometers|kilometres|км|километры|километр|กม|กม.|กิโลเมตร",
        "mi": "miles|mile|мили|миля|миль|ไมล์",
    },
    "vehicle_type": {
        "passenger_car": "car|cars|passenger car|passenger|auto|легковой|легковая|легковое|"
        "легковой автомобиль|автомобиль|авто|รถยนต์|รถเก๋ง|รถยนต์นั่ง",
        "truck": "lorry|грузовик|грузовой|грузовая|грузовой автомобиль|รถบรรทุก",
        "bus": "автобус|микроавтобус|รถบัส|รถโดยสาร",
        "motorcycle": "motorbike|bike|moto|мотоцикл|мото|байк|รถจักรยานยนต์|มอเตอร์ไซค์|จักรยานยนต์",
        "other": "другое|прочее|อื่นๆ",
    },
    "body_type": {
        "sedan": "saloon|седан|เก๋ง|ซีดาน",
        "hatchback": "hatch|хэтчбек|хетчбек|хэтчбэк|แฮทช์แบ็ก",
        "wagon": "estate|station wagon|универсал",
        "suv": "внедорожник|джип|เอสยูวี",
        "crossover": "кроссовер",
        "coupe": "купе|คูเป้",
        "convertible": "cabrio|cabriolet|кабриолет",
        "minivan": "mpv|минивэн|минивен",
        "pickup": "pick-up|pick up|пикап|กระบะ",
        "moped": "мопед",
        "scooter": "скутер|สกู๊ตเตอร์",
        "maxi_scooter": "maxi scooter|макси-скутер|макси скутер|максискутер",
        "classic": "классик|классический",
        "naked": "нейкед",
        "sport": "sportbike|спорт|спортбайк|спортивный",
        "cruiser": "круизер|крузер",
        "touring": "tourer|туристический|турер",
        "enduro": "эндуро",
        "cross": "motocross|кросс|кроссовый",
        "flatbed": "бортовой|платформа",
        "van": "фургон",
        "refrigerator": "reefer|рефрижератор",
        "dump": "dump truck|tipper|самосвал",
        "tractor": "тягач|седельный тягач",
        "tow": "tow truck|эвакуатор",
        "other": "другое|прочее|อื่นๆ",
    },
    "fuel_type": {
        "petrol": "gasoline|benzine|benzin|gasohol|бензин|бензиновый|аи-92|аи-95|เบนซิน|แก๊สโซฮอล์",
        "diesel": "дизель|дизельное|дизельный|дт|ดีเซล",
        "hybrid": "hev|гибрид|гибридный|ไฮบริด",
        "plug_in_hybrid": "plug-in hybrid|plug in hybrid|phev|подключаемый гибрид|ปลั๊กอินไฮบริด",
        "electric": "ev|bev|электро|электрический|электричество|электромобиль|ไฟฟ้า",
        "gas": "lpg|cng|ngv|газ|метан|пропан|แก๊ส",
        "other": "другое|прочее|อื่นๆ",
    },
    "transmission": {
        "manual": "mt|m/t|m|мкпп|механика|механическая|ручная|мт|เกียร์ธรรมดา|ธรรมดา",
        "automatic": "at|a/t|a|auto|акпп|автомат|автоматическая|ат|เกียร์อัตโนมัติ|อัตโนมัติ|ออโต้",
        "robot": "amt|dct|dsg|робот|роботизированная|ркпп",
        "cvt": "variator|вариатор|вариаторная",
    },
    "drive": {
        "fwd": "front|front wheel drive|2wd front|передний|передний привод|ขับเคลื่อนล้อหน้า|ขับหน้า",
        "rwd": "rear|rear wheel drive|задний|задний привод|ขับเคลื่อนล้อหลัง|ขับหลัง",
        "awd": "4wd|4x4|full|all wheel drive|полный|полный привод|ขับเคลื่อนสี่ล้อ|ขับสี่",
    },
    "owner_kind": {
        "profile": "профиль",
        "person": "individual|физлицо|физ. лицо|физическое лицо|บุคคลธรรมดา",
        "organization": "organisation|company|юрлицо|юр. лицо|юридическое лицо|компания|"
        "организация|นิติบุคคล|บริษัท",
        "none": "нет|не указан",
    },
    "kind": {
        "person": "individual|private|физлицо|физ. лицо|физ лицо|физическое лицо|фл|частное лицо|"
        "บุคคลธรรมดา|บุคคล",
        "company": "organization|organisation|legal entity|corporate|business|юрлицо|юр. лицо|"
        "юр лицо|юридическое лицо|юл|компания|организация|ооо|ип|นิติบุคคล|บริษัท",
    },
    "unit": {
        "piece": "pcs|pcs.|pc|pc.|ea|each|unit|units|set|шт|шт.|штука|штук|штуки|ชิ้น|อัน|ตัว",
        "liter": "l|l.|ltr|litre|liters|litres|л|л.|литр|литры|литров|ลิตร",
        "kilogram": "kg|kg.|kgs|kilograms|кг|кг.|килограмм|กก|กก.|กิโลกรัม",
        "meter": "m|m.|metre|meters|metres|м|м.|метр|метры|пог. м|เมตร",
    },
    "side": {
        "left": "l|lh|левый|левая|левое|лев|лев.|ซ้าย",
        "right": "r|rh|правый|правая|правое|прав|прав.|ขวา",
        **_SIDES,
    },
    "longitudinal": {
        "front": "передний|передняя|переднее|перед|หน้า",
        "rear": "back|задний|задняя|заднее|зад|หลัง",
        **_SIDES,
    },
    "vertical": {
        "upper": "top|верхний|верхняя|верхнее|верх|บน",
        "lower": "bottom|нижний|нижняя|нижнее|низ|ล่าง",
        **_SIDES,
    },
    "placement": {
        "inner": "inside|внутренний|внутренняя|внутреннее|ใน",
        "outer": "outside|наружный|наружная|наружное|внешний|นอก",
        **_SIDES,
    },
    "originality": {
        "original": "oem|genuine|оригинал|оригинальный|оригинальная|แท้|ของแท้",
        "analog": "aftermarket|analogue|аналог|неоригинал|เทียบ|ของเทียบ",
    },
    "condition": {
        "new": "новый|новая|новое|нов|ใหม่|ของใหม่",
        "used": "second hand|second-hand|б/у|бу|б.у.|подержанный|มือสอง",
    },
    "plate_country": {
        "RU": "russia|rus|россия|рф|российская федерация|รัสเซีย",
        "TH": "thailand|tha|таиланд|тайланд|тай|ไทย|ประเทศไทย",
        "KZ": "kazakhstan|kaz|казахстан",
        "BY": "belarus|blr|беларусь|белоруссия",
        "AM": "armenia|arm|армения",
        "GE": "georgia|geo|грузия",
        "KG": "kyrgyzstan|kgz|киргизия|кыргызстан",
        "UZ": "uzbekistan|uzb|узбекистан",
        "AE": "uae|united arab emirates|оаэ|эмираты",
        "TR": "turkey|turkiye|tur|турция",
        "ID": "indonesia|idn|индонезия",
        "VN": "vietnam|vnm|вьетнам",
        "MY": "malaysia|mys|малайзия",
        "KH": "cambodia|khm|камбоджа",
        "LA": "laos|lao|лаос",
    },
}


def value(text: str) -> str:
    """A value in the form it is compared in."""
    return " ".join(text.lower().replace("ё", "е").split())


# Field -> the word -> the code.
VALUES: dict[str, dict[str, str]] = {
    field: {
        **{value(w): code for code, line in codes.items() for w in line.split("|")},
        **{value(code): code for code in codes},
    }
    for field, codes in _VALUES.items()
}
CODES: dict[str, list[str]] = {field: list(codes) for field, codes in _VALUES.items()}
