import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import {
  advice,
  band,
  button,
  calculate,
  change,
  date,
  details,
  month,
  observe,
  start,
} from "./garden";

function compose(project: string, ...args: string[]) {
  return execFileSync(
    "docker",
    ["compose", "--project-name", project, ...args],
    {
      cwd: fileURLToPath(new URL("../../", import.meta.url)),
      encoding: "utf8",
      timeout: 30_000,
    },
  );
}

function snapshot(project: string, filter: "--all" | "--legacy") {
  const argv = ["-m", "app.report", filter, "--json"];
  if (project)
    return JSON.parse(compose(project, "exec", "-T", "api", "python", ...argv));
  const url = process.env.E2E_CLEAN_DATABASE_URL || "";
  if (
    !/^postgresql\+psycopg:\/\/(?:localhost|127\.0\.0\.1)?(?::\d+)?\/\w+_test(?:\?|$)/.test(
      url,
    )
  )
    throw new Error(
      "Для запуска без Docker нужна отдельная локальная база *_test",
    );
  return JSON.parse(
    execFileSync(".venv/bin/python", argv, {
      cwd: fileURLToPath(new URL("../../backend/", import.meta.url)),
      env: { ...process.env, DATABASE_URL: url },
      encoding: "utf8",
      timeout: 30_000,
    }),
  );
}
const report = (project: string) => snapshot(project, "--legacy").demo;

test("@clean A11 • показ Валерия, воронка в чистой демонстрационной БД", async ({
  page,
  baseURL,
}) => {
  const project = process.env.E2E_PROJECT || "";
  test.skip(
    !project && !process.env.E2E_CLEAN_DATABASE_URL,
    "Нужны отдельная пустая БД и BASE_URL",
  );
  test.setTimeout(90_000);
  expect(project).not.toBe("dacha");
  const target = new URL(baseURL!);
  expect(["localhost", "127.0.0.1"]).toContain(target.hostname);
  expect(target.port).toMatch(/^\d+$/);
  expect(target.port).not.toBe("8080");
  if (project)
    expect(compose(project, "port", "api", "8080").trim()).toBe(
      "127.0.0.1:" + target.port,
    );
  expect((await (await page.request.get("/api/v1/config")).json()).mode).toBe(
    "demo",
  );
  expect(snapshot(project, "--all").counts.visits).toBe(0);
  expect(report(project).visits).toBe(0);
  const log = observe(page);
  await start(page);
  await expect(month(page)).toHaveValue("5");
  await expect(page.locator("body")).toContainText(/10\s*[–—-]\s*23 мая/);
  await expect(page.locator("body")).toContainText(
    /16 августа\s*[–—-]\s*12 сентября/,
  );
  await expect(calculate(page)).toHaveAccessibleName(
    /Рассчитать риск фитофтороза/i,
  );
  expect(log.forPath("forecast")).toHaveLength(0);

  await calculate(page).click();
  await expect(month(page)).toHaveValue("7");
  await expect(details(page)).toContainText(/Сигнал в 4 из 5 сезонов/i);
  await expect(page.locator("body")).toContainText(
    /Демо\s*·\s*условные данные/i,
  );
  expect(log.events()).not.toContain("week_open");
  expect(log.forPath("diseases/potato_blight")).toHaveLength(0);
  await date(page, "07-15").click();
  await expect(details(page)).toContainText(/12\s*[–—-]\s*18 июля/);
  await expect(details(page)).toContainText(
    /2022[\s\S]*2023[\s\S]*2024[\s\S]*2025/,
  );
  await button(page, "О болезни").click();
  await expect(details(page)).toContainText(/Иллюстрация/i);
  expect(log.forPath("diseases/potato_blight")).toHaveLength(1);
  expect(log.forPath("recommendations")).toHaveLength(0);
  await advice(page).click();
  await expect(details(page)).toContainText("Запланируйте осмотр растений.");
  await expect(details(page)).toContainText(
    "Проверенные сведения пока не добавлены",
  );
  await expect(date(page, "07-12")).toHaveAccessibleName(/Осмотр растений/i);

  await date(page, "07-26").click();
  await expect(details(page)).toContainText(/Недостаточно данных/i);
  await change(page, "place", "Коломна");
  await expect(page.locator("[data-week]")).toHaveCount(0);
  await expect(date(page, "07-12")).not.toHaveAccessibleName(
    /Осмотр растений/i,
  );
  expect(log.forPath("forecast")).toHaveLength(1);
  await date(page, "07-15").click();
  await calculate(page).click();
  await expect(details(page)).toContainText(/1 из 5/);
  await expect(band(page, "07-12")).toBeVisible();

  await change(page, "crop", "Яблоня");
  await expect(month(page)).toHaveValue("4");
  await expect(calculate(page)).toHaveAccessibleName(/парши/i);
  await calculate(page).click();
  await expect(button(page, "Хочу попробовать в сезоне")).toBeVisible();
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt) await button(page, "Изменить ответ").click();
    await button(page, "Хочу попробовать в сезоне").click();
    await expect(page.getByText(/Ответ сохранён/i)).toBeVisible();
  }
  await expect
    .poll(log.events)
    .toEqual(
      expect.arrayContaining([
        "calendar_view",
        "forecast_click",
        "forecast_view",
        "disease_open",
        "week_open",
        "advice_open",
        "interest_click",
        "location_change",
        "crop_change",
      ]),
    );
  expect(log.bodies("forecast").map((r) => [r.crop_id, r.cell_id])).toEqual([
    ["potato", "mo_01"],
    ["potato", "mo_02"],
    ["apple", "mo_02"],
  ]);
  const before = log.events();
  if (project && process.env.E2E_RESTART === "1") {
    compose(project, "restart", "api");
    await expect
      .poll(
        async () => {
          const response = await page.request
            .get("/api/v1/health", { timeout: 2_000 })
            .catch(() => null);
          return response?.status();
        },
        { timeout: 30_000 },
      )
      .toBe(200);
  }
  await page.reload();
  await expect(page.getByText(/Ответ сохранён/i)).toBeVisible();
  await expect(page.locator("body")).toContainText(/Парша яблони/i);
  await expect(button(page, "Пересчитать")).toBeVisible();
  expect(log.events()).toEqual(before);
  expect(log.forPath("forecast")).toHaveLength(3);
  expect(log.forPath("interest")).toHaveLength(2);

  await expect
    .poll(() => report(project))
    .toMatchObject({
      visits: 1,
      forecasts: 3,
      distinct_crops: 2,
      multi_crop_visits: 1,
      interests: 1,
      positive_interests: 1,
      stages: {
        calendar_view: 1,
        forecast_view: 1,
        advice_open: 1,
        interest_click: 1,
      },
    });
  await expect
    .poll(() => snapshot(project, "--all"))
    .toMatchObject({
      counts: {
        visits: 1,
        forecasts: 3,
        answers: 2,
        answered_visits: 1,
        positive_visits: 1,
      },
      stages: {
        landing_view: { events: 1, visits: 1 },
        calendar_view: { events: 3, visits: 1 },
        forecast_view: { events: 3, visits: 1 },
        interest_saved: { events: 2, visits: 1 },
      },
    });
});
