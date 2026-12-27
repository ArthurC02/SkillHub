import { expect, test } from "@playwright/test";
import { RUN, RUN_DETAIL, platformResponse } from "../src/testing/fixtures/platform";
import { stubPlatform } from "./stub";

test("a changed takedown reason resets confirmation and cancel restores focus on a phone", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 375, height: 900 });
  await stubPlatform(page);
  const writes: string[] = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (request.method() === "DELETE" || path.endsWith("/takedown")) {
      writes.push(`${request.method()} ${path}`);
    }
  });

  await page.goto("/library");
  const skill = page.locator(".skill-card").filter({ hasText: "PDF Summariser" });
  const manage = skill.locator(".skill-menu > summary");
  await expect(manage).toBeVisible();
  await manage.click();

  const reason = skill.getByLabel("下架「PDF Summariser」的理由", { exact: true });
  await reason.fill("需要檢查授權");
  await skill.getByRole("button", { name: "下架", exact: true }).click();

  const confirm = skill.getByRole("button", { name: "確認下架", exact: true });
  await expect(confirm).toBeFocused();
  await reason.fill("");
  await expect(confirm).toHaveCount(0);
  const ask = skill.getByRole("button", { name: "下架", exact: true });
  await expect(ask).toBeDisabled();
  await expect(ask).toHaveAccessibleDescription("寫下理由才能下架；理由會留在紀錄裡。");
  await expect(reason).toBeFocused();
  await page.screenshot({
    path: testInfo.outputPath("confirm-delete-disabled-reason-phone.png"),
    fullPage: true,
  });

  await reason.fill("需要檢查授權");
  await expect(ask).toBeEnabled();
  await expect(confirm).toHaveCount(0);
  await ask.click();
  await expect(confirm).toBeFocused();
  await expect(confirm).toHaveAccessibleDescription(
    /下架「PDF Summariser」後，它會離開搜尋與公開頁面/,
  );

  await skill.getByRole("button", { name: "取消", exact: true }).click();
  await expect(skill.getByRole("button", { name: "下架", exact: true })).toBeFocused();
  expect(writes).toEqual([]);
});

test("a dispatch release needs a fresh confirmation after editing its reason", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 375, height: 900 });
  await stubPlatform(page);
  const writes: unknown[] = [];
  await page.route("**/admin/dispatch/halt", (route) => {
    expect(route.request().method()).toBe("DELETE");
    writes.push(route.request().postDataJSON());
    return route.fulfill({ status: 204 });
  });
  await page.goto("/admin/dispatch");
  await page.getByLabel("要解除的對象", { exact: true }).selectOption("pool");
  const reason = page.locator("#admin-halt-lift-note");
  const ask = page.getByRole("button", { name: "恢復派送", exact: true });
  const confirm = page.getByRole("button", { name: "確認恢復派送", exact: true });
  await reason.fill("觸發條件已消失");
  await ask.click();
  await expect(confirm).toBeFocused();
  await reason.fill("  觸發條件已消失  ");
  await expect(confirm).toBeEnabled();
  await reason.fill("觸發條件已消失，證據已保存");
  await expect(confirm).toHaveCount(0);
  await expect(ask).toBeEnabled();
  await expect(reason).toBeFocused();
  await reason.fill("");
  await expect(ask).toBeDisabled();
  await expect(ask).toHaveAccessibleDescription("「恢復派送」要等上面的欄位都填好。");
  await reason.fill("觸發條件已消失，證據已保存");
  expect(writes).toEqual([]);
  await page.screenshot({ path: testInfo.outputPath("dispatch-release-edited-reason-phone.png") });

  await ask.click();
  await expect(confirm).toBeFocused();
  await expect(confirm).toHaveAccessibleDescription(
    "將解除整個叢集的煞車；符合條件的 Run 會再次派送，其他煞車不受影響。",
  );
  await page.getByRole("button", { name: "取消", exact: true }).click();
  await expect(ask).toBeFocused();
  expect(writes).toEqual([]);
  await ask.click();
  await confirm.click();
  await expect.poll(() => writes).toEqual([{ note: "觸發條件已消失，證據已保存" }]);
  await expect(page.locator("#admin-dispatch-lift-result")).toContainText(
    "解除整個叢集煞車的請求已完成。",
  );
});

for (const width of [375, 1280]) {
  test(`cancellation keeps keyboard context and waits for acceptance at ${width}px`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width, height: 900 });
    await stubPlatform(page);
    await page.route(`**/runs/${RUN}`, (route) =>
      route.request().resourceType() === "document"
        ? route.fallback()
        : route.fulfill({ json: { ...RUN_DETAIL, status: "running" } }),
    );
    await page.route(`**/runs/${RUN}/trace`, (route) =>
      route.fulfill({
        json: { ...(platformResponse(route.request().url()).body as object), status: "running" },
      }),
    );
    const writes: string[] = [];
    let accept!: () => void;
    const acceptance = new Promise<void>((resolve) => {
      accept = resolve;
    });
    await page.route(`**/runs/${RUN}/cancel`, async (route) => {
      writes.push(`${route.request().method()} ${new URL(route.request().url()).pathname}`);
      await acceptance;
      await route.fulfill({
        status: 202,
        json: {
          ...RUN_DETAIL,
          status: "running",
          note: "已送出取消要求；在工作負載真的停下來之前，這個 Run 會維持目前的狀態。",
        },
      });
    });
    await page.goto(`/runs/${RUN}`);
    const rail = page.getByRole("complementary", { name: "試跑紀錄操作與區段導覽", exact: true });
    const ask = rail.getByRole("button", { name: "取消這次試跑", exact: true });
    const confirm = rail.getByRole("button", { name: "確認取消", exact: true });
    const back = rail.getByRole("button", { name: "返回", exact: true });
    await expect(ask).toBeVisible();
    await ask.focus();
    await page.keyboard.press("Enter");
    await expect(confirm).toBeFocused();
    await expect(confirm).toHaveAccessibleDescription(
      "確定要取消？已開始的 Sandbox 仍要等平台完成停止與清理。",
    );
    await page.screenshot({ path: testInfo.outputPath(`run-cancel-confirm-${width}.png`) });
    expect(writes).toEqual([]);
    await page.keyboard.press("Tab");
    await expect(back).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(ask).toBeFocused();
    expect(writes).toEqual([]);
    await page.keyboard.press("Enter");
    await expect(confirm).toBeFocused();
    await page.keyboard.press("Enter");
    await expect.poll(() => writes).toEqual([`POST /runs/${RUN}/cancel`]);
    await expect(confirm).toBeDisabled();
    await expect(back).toBeDisabled();
    await expect(rail.getByText("已送出取消要求；", { exact: false })).toHaveCount(0);
    accept();
    await expect(rail.getByRole("status")).toHaveText(
      "已送出取消要求；在工作負載真的停下來之前，這個 Run 會維持目前的狀態。",
    );
    await expect(ask).toHaveCount(0);
    await expect(confirm).toHaveCount(0);
    expect(writes).toEqual([`POST /runs/${RUN}/cancel`]);
  });
}
