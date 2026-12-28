import { expect, test, vi } from "vitest";
import { renderedApp } from "../../testing/app";

vi.mock("../../features/catalog/home/Home.page", () => ({
  Home: () => {
    throw new Error("page render failed");
  },
}));

const app = renderedApp();

test("a page that throws shows the heading, the reload button and the way back to the catalog", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  const page = app();
  await page.goto("/");

  await page.eventually(() =>
    expect(page.getByRole("heading", { name: "這一頁暫時無法顯示" }).count()).toBe(1),
  );
  expect(page.getByRole("button", { name: "重新載入頁面" }).count()).toBe(1);
  expect(page.getByRole("link", { name: "回目錄", exact: true }).attribute("href")).toBe("/");
});
