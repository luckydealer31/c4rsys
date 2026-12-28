"""Django settings for c4rsys.

Values come from the environment; secrets never live in the repository (A11, DEV_CONVENTIONS).
"""

import os
from decimal import Decimal
from pathlib import Path

import dj_database_url
from django.core.exceptions import ImproperlyConfigured

BASE_DIR = Path(__file__).resolve().parent.parent


def env_bool(name: str, default: bool = False) -> bool:
    value = os.environ.get(name)
    if value is None:
        return default
    return value.strip().lower() in {"1", "true", "yes", "on"}


DEBUG = env_bool("DJANGO_DEBUG", default=False)

SECRET_KEY = os.environ.get("DJANGO_SECRET_KEY", "")
if not SECRET_KEY:
    if DEBUG:
        SECRET_KEY = "dev-only-insecure-key-do-not-use-outside-local"  # noqa: S105
    else:
        raise ImproperlyConfigured("DJANGO_SECRET_KEY must be set when DJANGO_DEBUG is off")

ALLOWED_HOSTS = [
    h.strip()
    for h in os.environ.get("DJANGO_ALLOWED_HOSTS", "localhost,.localhost,127.0.0.1,backend").split(
        ","
    )
    if h.strip()
]

# The personal account is c4rsys.accounts.UserAccount with its own server-side sessions;
# django.contrib.auth and django.contrib.sessions are intentionally not installed.
INSTALLED_APPS = [
    "django.contrib.contenttypes",
    "django.contrib.postgres",
    "django.contrib.staticfiles",
    "c4rsys.platform",
    "c4rsys.accounts",
    "c4rsys.files",
    "c4rsys.recognition",
    "c4rsys.cabinet",
    "c4rsys.exports",
    "c4rsys.companies",
    "c4rsys.finance",
    "c4rsys.fleet",
    "c4rsys.parties",
    "c4rsys.orders",
    "c4rsys.inspections",
    "c4rsys.rentals",
    "c4rsys.warehouse",
    "c4rsys.service",
    "c4rsys.tyres",
    "c4rsys.delivery",
    "c4rsys.tasks",
    "c4rsys.notifications",
    "c4rsys.reports",
    "c4rsys.documents",
    "c4rsys.tags",
    "c4rsys.backoffice",
    "c4rsys.telegram",
    "c4rsys.appdata",
]

MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "c4rsys.platform.middleware.ApiMiddleware",
    "c4rsys.platform.ratelimit.RateLimitMiddleware",
    "c4rsys.cabinet.middleware.CabinetHostMiddleware",
    "c4rsys.backoffice.middleware.StaffHostMiddleware",
    "c4rsys.accounts.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
]

ROOT_URLCONF = "config.urls"
WSGI_APPLICATION = "config.wsgi.application"
ASGI_APPLICATION = "config.asgi.application"

TEMPLATES: list[dict[str, object]] = []

DATABASE_URL = os.environ.get(
    "DATABASE_URL", "postgres://c4rsys:c4rsys_dev_only@localhost:5432/c4rsys"
)
# A connection is kept for a minute between requests under gunicorn, whose threads are few and
# live long. The development server makes a new thread for every request, so a kept connection
# is left open behind each of them: on a busy stand — the browser tests — the database ran out of
# connections («too many clients», found on 18.11.2026). There a connection is closed with its
# request.
_CONN_MAX_AGE = int(os.environ.get("C4R_DB_CONN_MAX_AGE", "0" if DEBUG else "60"))
DATABASES = {
    "default": dj_database_url.parse(DATABASE_URL, conn_max_age=_CONN_MAX_AGE),
}
# Transactions are explicit per business command (A07), not per HTTP request.
DATABASES["default"]["ATOMIC_REQUESTS"] = False
# Audit item 20: a query that runs too long, or a transaction left open and idle, is stopped by the
# database instead of holding a worker and its locks. 0 — no limit (development, migrations). The
# test server sets 60 s and 60 s (PROPOSAL, агент, не подтверждено).
_STATEMENT_TIMEOUT_MS = int(os.environ.get("C4R_DB_STATEMENT_TIMEOUT_MS", "0"))
_IDLE_TRANSACTION_TIMEOUT_MS = int(os.environ.get("C4R_DB_IDLE_TRANSACTION_TIMEOUT_MS", "0"))
if _STATEMENT_TIMEOUT_MS or _IDLE_TRANSACTION_TIMEOUT_MS:
    DATABASES["default"].setdefault("OPTIONS", {})["options"] = (
        f"-c statement_timeout={_STATEMENT_TIMEOUT_MS}"
        f" -c idle_in_transaction_session_timeout={_IDLE_TRANSACTION_TIMEOUT_MS}"
    )

DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"

# Time: moments are stored in UTC; display uses the location time zone (ТЗ § 4.2.2).
USE_TZ = True
TIME_ZONE = "UTC"

# Interface languages of the MVP (ТЗ § 2.7.1). Texts come from prepared translations.
LANGUAGE_CODE = "en"
LANGUAGES = [("en", "English"), ("ru", "Русский"), ("th", "ไทย")]
USE_I18N = True

STATIC_URL = "static/"
STATIC_ROOT = BASE_DIR / "staticfiles"

# Content of uploaded files, outside the database (A10). On the server — a separate volume.
C4R_FILES_ROOT = os.environ.get("C4R_FILES_ROOT", str(BASE_DIR / "var" / "files"))
# Audit item 50: /api/health/full answers 503 when the disk of the files is filled above this
# share, so the outside check writes to the people on duty (80 %: PROPOSAL, агент, не подтверждено).
C4R_DISK_ALERT_PERCENT = int(os.environ.get("C4R_DISK_ALERT_PERCENT", "80"))

# The electronic seal of a signed document (decision П-7 of 24.12.2026): the key with its
# certificate (PKCS#12, base64) and the password of it, made by `manage.py make_seal_key`. Kept
# with the other secrets of the server, never in the database or the repository. Without them a
# development copy makes a key of its own; a server makes no sealed PDF until they are set.
C4R_SEAL_KEY = os.environ.get("C4R_SEAL_KEY", "")
C4R_SEAL_PASSWORD = os.environ.get("C4R_SEAL_PASSWORD", "")
C4R_SEAL_DEV_FILE = str(BASE_DIR / "var" / "seal" / "dev.p12") if DEBUG else ""

# Inspection videos (decision В-8.1): checked by ffprobe and compressed by ffmpeg on the server.
# "thread" — the compression starts right after the upload is committed; "off" — only
# `manage.py process_videos` compresses them. Uploads above FILE_UPLOAD_MAX_MEMORY_SIZE go to a
# temporary file, so a large original is never held in memory; DATA_UPLOAD_MAX_MEMORY_SIZE does
# not count file parts.
C4R_FFMPEG = os.environ.get("C4R_FFMPEG", "ffmpeg")
C4R_FFPROBE = os.environ.get("C4R_FFPROBE", "ffprobe")
C4R_VIDEO_COMPRESSION = os.environ.get("C4R_VIDEO_COMPRESSION", "thread")

# Cookies and transport security (A08). The session cookie is set by c4rsys.accounts.middleware.
CSRF_COOKIE_SAMESITE = "Lax"
CSRF_COOKIE_SECURE = not DEBUG

# Passwords and backup codes are stored as Argon2id hashes (ТЗ § 24.4.3).
PASSWORD_HASHERS = [
    "django.contrib.auth.hashers.Argon2PasswordHasher",
    "django.contrib.auth.hashers.PBKDF2PasswordHasher",
]
# Technical password policy of c4rsys, accepted by the customer on 22.10.2026:
# at least 8 characters, not a common password, not digits only.
AUTH_PASSWORD_VALIDATORS = [
    {
        "NAME": "django.contrib.auth.password_validation.MinimumLengthValidator",
        "OPTIONS": {"min_length": 8},
    },
    {"NAME": "django.contrib.auth.password_validation.CommonPasswordValidator"},
    {"NAME": "django.contrib.auth.password_validation.NumericPasswordValidator"},
]
SECURE_CONTENT_TYPE_NOSNIFF = True
X_FRAME_OPTIONS = "DENY"
if not DEBUG:
    SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")
    SECURE_SSL_REDIRECT = env_bool("DJANGO_SECURE_SSL_REDIRECT", default=True)
    # The container health check calls the server directly over HTTP.
    SECURE_REDIRECT_EXEMPT = [r"^api/health$"]
    SECURE_HSTS_SECONDS = int(os.environ.get("DJANGO_HSTS_SECONDS", "0"))

# One-time codes and invitations: "console" writes them to the backend log (development only);
# "email" sends them through the default mailer. The test server uses Amazon SES through
# django-anymail (decision on T20, 23.10.2026); another provider is a change of settings only.
C4R_MAIL_MODE = os.environ.get("C4R_MAIL_MODE", "console")
if C4R_MAIL_MODE not in ("console", "email"):
    raise ImproperlyConfigured("C4R_MAIL_MODE must be console or email")
if C4R_MAIL_MODE == "console" and not DEBUG and not env_bool("C4R_ALLOW_CONSOLE_MAIL", False):
    # Codes in the log are acceptable only on a developer's machine.
    raise ImproperlyConfigured("C4R_MAIL_MODE=console needs DJANGO_DEBUG or C4R_ALLOW_CONSOLE_MAIL")
MAILERS = {
    "default": {
        "BACKEND": os.environ.get(
            "DJANGO_MAIL_BACKEND", "django.core.mail.backends.locmem.EmailBackend"
        ),
    },
}
DEFAULT_FROM_EMAIL = os.environ.get("C4R_MAIL_FROM", "c4rsys <no-reply@c4rsys.com>")
ANYMAIL = {
    "AMAZON_SES_CLIENT_PARAMS": {"region_name": os.environ.get("AWS_SES_REGION", "ap-southeast-2")},
}
# Address of the interface in invitation messages.
# The outer service that reads documents (c4rsys.recognition); empty — the feature is off. The
# first service is «anthropic» (customer's decision of 21.11.2026): it needs ANTHROPIC_API_KEY,
# which the SDK reads from the environment itself; the model is the customer's decision of
# 28.12.2026.
C4R_INVOICE_RECOGNITION = os.environ.get("C4R_INVOICE_RECOGNITION", "")
C4R_ANTHROPIC_MODEL = os.environ.get("C4R_ANTHROPIC_MODEL", "") or "claude-sonnet-5-6"
# How many documents a company may read in a calendar month, and how many USD the platform spends on
# it in a month for all of them; empty — no limit. TODO(spec): the numbers are OPEN (§ 25.9.5).
C4R_RECOGNITION_COMPANY_LIMIT = int(os.environ.get("C4R_RECOGNITION_COMPANY_LIMIT") or 0)
C4R_RECOGNITION_BUDGET_USD = Decimal(os.environ.get("C4R_RECOGNITION_BUDGET_USD") or 0)
# How many queued documents the worker reads at once (manage.py read_documents).
C4R_RECOGNITION_WORKERS = int(os.environ.get("C4R_RECOGNITION_WORKERS") or 4)
C4R_PUBLIC_URL = os.environ.get("C4R_PUBLIC_URL", "http://localhost:5173")
# The Telegram bot of the system (c4rsys.telegram; customer's decision of 22.11.2026): the token
# BotFather gave. Empty — the bot is off.
C4R_TELEGRAM_BOT_TOKEN = os.environ.get("TELEGRAM_BOT_TOKEN", "")
# The personal cabinet works on its own domain (customer's decisions of 30.10.2026; the test one
# is system4rent.com). Requests of companies to a person lead there.
C4R_CABINET_HOSTS = [
    h.strip().lower()
    for h in os.environ.get("C4R_CABINET_HOSTS", "cabinet.localhost").split(",")
    if h.strip()
]
C4R_CABINET_URL = os.environ.get("C4R_CABINET_URL", C4R_PUBLIC_URL)
# The internal interface of the system staff on its own subdomain with its own sign-in
# (decision В-11.1; the test one is staff.test.c4rsys.com). Its API answers only there.
C4R_STAFF_HOSTS = [
    h.strip().lower()
    for h in os.environ.get("C4R_STAFF_HOSTS", "staff.localhost").split(",")
    if h.strip()
]
C4R_STAFF_URL = os.environ.get("C4R_STAFF_URL", "http://staff.localhost:5173")
# TODO(spec): the support contact given in a block notice (§ 24.2.2); set on the server.
C4R_SUPPORT_CONTACT = os.environ.get("C4R_SUPPORT_CONTACT", "")
# Decision В-11.2: the recovery of access through the support (§ 2.3.1) is built but switched off
# until the regulation of the check is ready.
C4R_SUPPORT_RECOVERY_ENABLED = env_bool("C4R_SUPPORT_RECOVERY_ENABLED", False)
# Cloudflare Turnstile before a code is sent to an address typed by an anonymous visitor
# (customer decision 02.11.2026). Without the secret key the check is off.
C4R_TURNSTILE_SITE_KEY = os.environ.get("C4R_TURNSTILE_SITE_KEY", "")
C4R_TURNSTILE_SECRET_KEY = os.environ.get("C4R_TURNSTILE_SECRET_KEY", "")
# The backend is reached only through Caddy, which sets X-Forwarded-For (audit item 37); on then.
C4R_TRUST_PROXY = env_bool("C4R_TRUST_PROXY", False)

# Audit item 22: one line of JSON per record on the server (docker-compose.prod.yml), plain text
# in development: c4rsys.platform.logs.
from c4rsys.platform import logs as _logs  # noqa: E402

LOGGING = _logs.config(env_bool("C4R_LOG_JSON", False), os.environ.get("DJANGO_LOG_LEVEL", "INFO"))

# Server errors to Sentry (audit item 21): c4rsys.platform.monitoring. Off without SENTRY_DSN.
SENTRY_DSN = os.environ.get("SENTRY_DSN", "")
if SENTRY_DSN:
    from c4rsys.platform import monitoring

    monitoring.init(
        SENTRY_DSN,
        environment=os.environ.get("C4R_SENTRY_ENVIRONMENT", "test"),
        release=os.environ.get("C4R_RELEASE", ""),
    )
