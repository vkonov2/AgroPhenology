"""Кабинет команды. Один процесс HTTPS, без маршрутов календаря и записи визитов."""

import asyncio
import hashlib
import os
import secrets
import sys
import time
from collections import OrderedDict, deque
from contextlib import asynccontextmanager
from pathlib import Path
from urllib.parse import parse_qs

from fastapi import FastAPI, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import HTMLResponse, JSONResponse, RedirectResponse
from starlette.concurrency import run_in_threadpool

from . import dashboard, db

COOKIE = "__Host-dacha-team"
LIFETIME = 8 * 60 * 60
MAX_ATTEMPTS = 8
WINDOW = 300
TEMPLATE = Path(__file__).with_name("login.html").read_text(encoding="utf-8")
HEADERS = {
    **dashboard.HEADERS,
    "Vary": "Cookie",
    # При no-referrer Safari и Chromium посылают Origin: null для обычной формы.
    "Referrer-Policy": "same-origin",
    "Content-Security-Policy": (
        "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; "
        "img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
    ),
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
}


def derive(password: bytes, salt: bytes) -> bytes:
    return hashlib.scrypt(password, salt=salt, n=2**15, r=8, p=3, dklen=32, maxmem=64 * 1024**2)


def hash_password(password: bytes) -> str:
    if not 20 <= len(password) <= 128 or not password.strip():
        raise ValueError("Нужен пароль от 20 до 128 байт")
    salt = secrets.token_bytes(16)
    return salt.hex() + ":" + derive(password, salt).hex()


class Access:
    """Сеансы и счётчики не переживают перезапуск единственного процесса."""

    def __init__(self, path: Path):
        salt, expected = path.read_text(encoding="ascii").strip().split(":")
        self.salt = bytes.fromhex(salt)
        self.expected = bytes.fromhex(expected)
        if len(self.salt) != 16 or len(self.expected) != 32:
            raise ValueError("Проверьте файл доступа к кабинету")
        self.sessions: OrderedDict[str, float] = OrderedDict()
        self.attempts: OrderedDict[str, deque[float]] = OrderedDict()
        self.lock = asyncio.Lock()

    def active(self, token: str):
        return time.monotonic() < self.sessions.get(token, 0)

    def issue(self):
        token = secrets.token_urlsafe(32)
        self.sessions[token] = time.monotonic() + LIFETIME
        if len(self.sessions) > 64:
            self.sessions.popitem(last=False)
        return token

    async def verify(self, address: str, user: str, password: str):
        # Ограничиваем и число попыток, и одновременную память для проверки пароля.
        async with self.lock:
            now = time.monotonic()
            recent = self.attempts.setdefault(address, deque())
            self.attempts.move_to_end(address)
            if len(self.attempts) > 1024:
                self.attempts.popitem(last=False)
            while recent and recent[0] <= now - WINDOW:
                recent.popleft()
            if len(recent) >= MAX_ATTEMPTS:
                return 429
            recent.append(now)
            actual = await run_in_threadpool(derive, password.encode(), self.salt)
            if not secrets.compare_digest(actual, self.expected) or user != "team":
                return 401
            del self.attempts[address]
            return 200


@asynccontextmanager
async def startup(app: FastAPI):
    if os.getenv("DACHA_ANALYTICS_STANDALONE") != "1":
        raise RuntimeError("Включите отдельный режим кабинета")
    app.state.access = Access(Path(os.environ["DACHA_LOGIN_FILE"]))
    try:
        yield
    finally:
        db.engine.dispose()


app = FastAPI(
    lifespan=startup, openapi_url=None, docs_url=None, redoc_url=None, redirect_slashes=False
)


def login_form(message="", status=200):
    error = f'<p class="error" role="alert">{message}</p>' if message else ""
    return HTMLResponse(TEMPLATE.replace("<!-- error -->", error), status_code=status)


def invalid(request):
    if request.url.path == dashboard.ENDPOINT:
        return JSONResponse({"error": {"code": "INVALID_QUERY"}}, 422)
    return HTMLResponse(
        '<html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width">'
        "<title>Проверьте фильтры</title><h1>Проверьте фильтры</h1>"
        "<p>Начало периода должно быть раньше окончания. Вернитесь к фильтрам и исправьте значения.</p>"
        '<a href="/">Сбросить фильтры</a></html>',
        422,
    )


@app.exception_handler(RequestValidationError)
async def bad_filters(request, _exc):
    return invalid(request)


@app.middleware("http")
async def protect(request: Request, call_next):
    path = request.url.path
    access = request.app.state.access
    signed_in = access.active(request.cookies.get(COOKIE, ""))
    if request.url.scheme != "https":
        response = Response(status_code=400)
    elif request.method == "POST" and (
        request.headers.getlist("origin") != [str(request.base_url).rstrip("/")]
        or request.headers.get("sec-fetch-site", "same-origin") != "same-origin"
    ):
        response = Response(status_code=403)
    elif not signed_in and path not in ("/", "/login"):
        response = (
            RedirectResponse("/", 303) if path == dashboard.PAGE else Response(status_code=401)
        )
    elif len(request.query_params) != len(request.query_params.multi_items()):
        response = invalid(request)
    else:
        try:
            response = await call_next(request)
        except Exception:  # noqa: BLE001
            # Не передавать браузеру и журналу параметры подключения, запроса и сеанса.
            response = HTMLResponse(
                '<html lang="ru"><meta charset="utf-8"><title>Отчёт временно недоступен</title>'
                '<p>Не удалось загрузить отчёт. <a href="/">Повторить</a></p></html>',
                503,
            )
    response.headers.update(HEADERS)
    return response


@app.get("/")
def index(request: Request):
    if request.app.state.access.active(request.cookies.get(COOKIE, "")):
        return RedirectResponse(dashboard.DIAGNOSTIC, 303)
    return login_form()


@app.post("/login")
async def sign_in(request: Request):
    if request.headers.get("content-type", "").split(";")[0] != "application/x-www-form-urlencoded":
        return Response(status_code=415)
    raw = bytearray()
    async for part in request.stream():
        if len(raw) + len(part) > 1024:
            return Response(status_code=413)
        raw.extend(part)
    try:
        values = parse_qs(raw.decode("ascii"), strict_parsing=True, max_num_fields=2)
        if set(values) != {"username", "password"}:
            raise ValueError
    except ValueError:
        return login_form("Введите логин и пароль.", 400)
    access = request.app.state.access
    result = await access.verify(
        request.client.host if request.client else "local",
        values["username"][0],
        values["password"][0],
    )
    if result == 429:
        response = login_form("Слишком много попыток. Попробуйте через пять минут.", 429)
        response.headers["Retry-After"] = str(WINDOW)
        return response
    if result != 200:
        return login_form("Не удалось войти. Проверьте логин и пароль.", 401)
    access.sessions.pop(request.cookies.get(COOKIE, ""), None)
    response = RedirectResponse(dashboard.DIAGNOSTIC, 303)
    response.set_cookie(
        COOKIE, access.issue(), max_age=LIFETIME, secure=True, httponly=True, samesite="strict"
    )
    return response


@app.post("/logout")
def sign_out(request: Request):
    request.app.state.access.sessions.pop(request.cookies.get(COOKIE, ""), None)
    response = RedirectResponse("/", 303)
    response.delete_cookie(COOKIE, secure=True, httponly=True, samesite="strict")
    return response


@app.get("/dashboard.js")
def script():
    return Response(
        Path(__file__).with_name("dashboard.js").read_bytes(), media_type="text/javascript"
    )


# Повторно используем фильтры и расчёт отчёта. Публичный App сюда не монтируется.
app.add_api_route(dashboard.PAGE, dashboard.dashboard, methods=["GET"])
app.add_api_route(dashboard.ENDPOINT, dashboard.download, methods=["GET"])


if __name__ == "__main__":
    if sys.argv[1:] != ["hash-password"]:
        raise SystemExit("Используйте python -m app.portal hash-password < файл_пароля")
    print(hash_password(sys.stdin.buffer.readline(130).rstrip(b"\r\n")))
