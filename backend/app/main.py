"""API и статический сайт с одного origin. В журналы не попадают параметры HTTP."""

import gzip
import json
import re
from contextlib import asynccontextmanager
from functools import lru_cache
from pathlib import Path
from typing import Annotated
from uuid import UUID, uuid4

import sqlalchemy as sa
from fastapi import (
    APIRouter,
    BackgroundTasks,
    Depends,
    FastAPI,
    Query,
    Request,
    Response,
)
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from starlette.concurrency import run_in_threadpool
from starlette.datastructures import Headers
from starlette.exceptions import HTTPException
from starlette.types import Scope

from . import answers, contexts, db, journal, public, service, settings
from .attribution import visit_key
from .content import MEDIA_DIR
from .dashboard import router as analytics_router
from .providers import SourceUnavailable, get_provider
from .schemas import ApiUUID, EventInput, ForecastInput, InterestInput, Slug
from .seed import normalize, ready
from .service import ApiError
from .telemetry import Answer, UserEvent

SPEC = json.loads((settings.KIT / "openapi.json").read_text(encoding="utf-8"))
PREFIX = "/api/v1"


@asynccontextmanager
async def lifetime(_app):
    get_provider(settings.MODE)
    await run_in_threadpool(answers.flush)
    yield
    db.engine.dispose()


app = FastAPI(lifespan=lifetime, docs_url=None, redoc_url=None, openapi_url=None, redirect_slashes=False)


def fail(status: int, code: str, message: str) -> JSONResponse:
    return JSONResponse(
        {"error": {"code": code, "message": message, "request_id": str(uuid4())}}, status_code=status
    )


@app.exception_handler(ApiError)
async def domain_error(request, exc):
    return fail(exc.status, exc.code, exc.message)


@app.exception_handler(RequestValidationError)
async def invalid_input(request, exc):
    return fail(422, "INVALID_INPUT", "Проверьте параметры запроса")


@app.exception_handler(SourceUnavailable)
async def unavailable(request, exc):
    return fail(503, "SOURCE_UNAVAILABLE", "Для этого расчёта пока нет проверенных данных")


@app.exception_handler(sa.exc.SQLAlchemyError)
async def db_error(request, exc):
    return fail(503, "DATABASE_UNAVAILABLE", "Сервис временно недоступен. Попробуйте ещё раз")


@app.exception_handler(HTTPException)
async def http_error(request, exc):
    if exc.status_code == 404:
        return fail(404, "NOT_FOUND", "Страница не найдена")
    return fail(exc.status_code, "HTTP_ERROR", "Проверьте адрес и метод запроса")


@app.middleware("http")
async def protect(request: Request, call_next):
    if request.method not in ("GET", "HEAD", "OPTIONS"):
        origin = request.headers.getlist("origin")
        if (origin and origin != [str(request.base_url).rstrip("/")]) or request.headers.get(
            "sec-fetch-site"
        ) == "cross-site":
            return fail(403, "FORBIDDEN_ORIGIN", "Запрос с другого сайта запрещён")
    try:
        response = await call_next(request)
    except Exception:  # noqa: BLE001
        # Не включать в лог или в ответ URL, переданные поля и внутренние ошибки.
        response = fail(500, "INTERNAL_ERROR", "Не удалось выполнить запрос")
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Referrer-Policy"] = "no-referrer"
    response.headers["Permissions-Policy"] = "geolocation=(self), camera=(), microphone=()"
    response.headers["X-Frame-Options"] = "DENY"
    if request.url.path.startswith(PREFIX):
        response.headers["Cache-Control"] = "private, no-store"
    return response


async def check_query(request: Request) -> None:
    path = request.scope["route"].path.removeprefix(PREFIX)
    op = SPEC["paths"].get(path, {}).get(request.method.lower(), {})
    allowed = {p["name"] for p in op.get("parameters", ()) if p["in"] == "query"}
    if any(q not in allowed or len(request.query_params.getlist(q)) != 1 for q in request.query_params):
        raise ApiError(422, "INVALID_QUERY", "Проверьте параметры запроса")


def connection():
    with db.engine.begin() as conn:
        yield conn


# Commit происходит до отправки ответа.
Conn = Annotated[sa.Connection, Depends(connection, scope="function")]
api = APIRouter(prefix=PREFIX, dependencies=[Depends(check_query)])


@app.get("/openapi.json")
def openapi():
    return SPEC


@app.get("/health")
@api.get("/health")
def health(conn: Conn):
    if not ready(conn):
        raise ApiError(503, "CATALOG_UNAVAILABLE", "Справочники ещё не готовы")
    return {"status": "ok"}


@api.get("/config")
def config():
    return settings.PUBLIC_CONFIG


def attach_choice(response: Response, conn: sa.Connection, visit_id: UUID) -> None:
    # A tab can outlive the visit. Reflect the choice belonging to this
    # request's cookie without returning a cross-tab or visit identifier.
    i = db.interests.c
    latest = conn.execute(sa.select(i.choice, i.version).where(i.visit_id == visit_id)).first()
    response.headers["X-Visit-Choice"] = latest.choice if latest else "none"
    response.headers["X-Choice-Version"] = str(latest.version if latest else 0)
    response.headers["X-Visit-Key"] = visit_key(visit_id)


@api.get("/crops", response_model=list[public.PublicCrop])
def crops(request: Request, response: Response, conn: Conn):
    visit_id = service.visit(conn, request, response)
    attach_choice(response, conn, visit_id)
    return contexts.crop_list(conn)


@api.get("/locations")
def locations(
    request: Request, response: Response, conn: Conn, q: Annotated[str, Query(max_length=64)] = ""
):
    service.visit(conn, request, response)
    loc = db.locations.c
    query = sa.select(loc.cell_id, loc.title, loc.region).order_by(loc.id)
    if q:
        query = query.where(loc.normalized.contains(normalize(q), autoescape=True))
    return [dict(row) for row in conn.execute(query).mappings()]


@api.get("/calendar", response_model=public.PublicCalendar, response_model_exclude_none=True)
def calendar(
    request: Request,
    response: Response,
    conn: Conn,
    crop_id: Slug,
    cell_id: Slug,
    year: Annotated[str, Query(pattern="^2027$")],
    flow_id: ApiUUID | None = None,
    calendar_id: ApiUUID | None = None,
):
    visit_id = service.visit(conn, request, None if calendar_id else response)
    attach_choice(response, conn, visit_id)
    return contexts.open_calendar(conn, visit_id, crop_id, cell_id, int(year), flow_id, calendar_id)


@api.get(
    "/calendar/{calendar_id}/issues/{issue_id}",
    response_model=public.IssueDetails,
    response_model_exclude_none=True,
)
def issue(request: Request, conn: Conn, calendar_id: ApiUUID, issue_id: Slug, advice: bool = False):
    return contexts.issue(conn, service.visit(conn, request), calendar_id, issue_id, advice)


@api.post("/forecast")
def forecast(request: Request, response: Response, conn: Conn, data: ForecastInput):
    visit_id = service.visit(conn, request)
    result = service.calculate(conn, visit_id, data)
    attach_choice(response, conn, visit_id)
    return result


@api.get("/forecast/{forecast_id}")
def snapshot(request: Request, conn: Conn, forecast_id: ApiUUID):
    return service.lookup(conn, service.visit(conn, request), forecast_id)


@api.get("/diseases/{disease_id}")
def disease(request: Request, response: Response, conn: Conn, disease_id: Slug):
    service.visit(conn, request, response)
    return service.disease(conn, disease_id)


@api.get("/recommendations", response_model=public.PublicAdvice, response_model_exclude_none=True)
def recommendations(request: Request, conn: Conn, forecast_id: ApiUUID, week_start: str):
    return service.recommendations(conn, service.visit(conn, request), forecast_id, week_start)


@api.post("/interest")
def interest(
    request: Request,
    response: Response,
    conn: Conn,
    data: Answer | InterestInput,
    tasks: BackgroundTasks,
):
    visit_id = service.visit(conn, request)
    receipt = answers.save(conn, visit_id, data)
    if isinstance(data, Answer):
        # У повтора прежняя квитанция, но выбор уже мог измениться в другой вкладке.
        attach_choice(response, conn, visit_id)
        tasks.add_task(answers.flush)
    return receipt


@api.post("/events", status_code=204)
def events(request: Request, conn: Conn, data: UserEvent | EventInput):
    journal.record(conn, service.visit(conn, request), data)
    return Response(status_code=204)


# Vite добавляет восьмисимвольный хеш содержимого только файлам сборки.
VERSIONED = re.compile(r"assets/[^/]+-[A-Za-z0-9_-]{8}\.(?:js|css|woff2?|webp|avif|png|svg)")
TEXT_ASSETS = {".js", ".css", ".svg", ".html", ".txt", ".json"}


def accepts_gzip(value: str) -> bool:
    for item in value.lower().split(","):
        name, _, params = item.partition(";")
        if name.strip() == "gzip":
            if not params:
                return True
            key, _, quality = params.partition("=")
            try:
                return key.strip() == "q" and 0 < float(quality) <= 1
            except ValueError:
                return False
    return False


@lru_cache(maxsize=24)
def gzipped(path: Path, etag: str) -> bytes:
    # ETag входит в ключ, чтобы повторная сборка под тем же именем не вернула старые байты.
    return gzip.compress(path.read_bytes(), compresslevel=6, mtime=0)


class SiteFiles(StaticFiles):
    async def get_response(self, path: str, scope: Scope) -> Response:
        # Проверка пути, If-None-Match и If-Modified-Since остаётся в Starlette.
        response = await super().get_response(path, scope)
        headers = response.headers
        headers["Cache-Control"] = (
            "public, max-age=31536000, immutable" if VERSIONED.fullmatch(path) else "no-cache"
        )
        if Path(path).suffix not in TEXT_ASSETS:
            return response
        headers.add_vary_header("Accept-Encoding")
        request_headers = Headers(scope=scope)
        if "range" in request_headers or not accepts_gzip(request_headers.get("accept-encoding", "")):
            return response
        # Один слабый валидатор для семантически одинаковых представлений.
        headers["ETag"] = "W/" + headers["ETag"]
        if not isinstance(response, FileResponse) or not 512 <= int(headers["Content-Length"]) <= 2**20:
            return response
        data = await run_in_threadpool(gzipped, Path(response.path), headers["ETag"])
        headers["Content-Encoding"] = "gzip"
        headers["Content-Length"] = str(len(data))
        del headers["Accept-Ranges"]
        return Response(b"" if scope["method"] == "HEAD" else data, headers=headers)


app.include_router(api)
app.include_router(analytics_router)
app.mount("/media/diseases", SiteFiles(directory=MEDIA_DIR), name="diseases")
frontend = SiteFiles(directory=settings.STATIC, check_dir=False)


@app.api_route("/", methods=["GET", "HEAD"])
@app.api_route("/calendar", methods=["GET", "HEAD"])
async def shell(request: Request):
    response = await frontend.get_response("index.html", request.scope)
    # The restored calendar does not need the large illustration on the home page.
    if request.url.path == "/":
        response.headers["Link"] = "</garden.webp>; rel=preload; as=image; fetchpriority=high"
    return response


if settings.STATIC.is_dir():
    app.mount("/", frontend, name="frontend")
