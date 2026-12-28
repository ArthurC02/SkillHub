import { expect, test } from "vitest";
import {
  ARTIFACT,
  PUBLIC_BUNDLE_PUBLICATION,
  PUBLIC_PUBLICATION,
} from "../../testing/fixtures/platform";
import { renderedApp, type App } from "../../testing/app";

const app = renderedApp();

const NOT_CURRENT = "這不是目前的版本";
const EARLIER_ID = "66666666-6666-6666-6666-000000000001";
const TWO_RELEASES = {
  ...PUBLIC_PUBLICATION,
  releases: [
    ...PUBLIC_PUBLICATION.releases,
    {
      release_id: EARLIER_ID,
      version_number: 1,
      content_hash: "sha256:a1",
      released_at: "2026-08-01T00:00:00Z",
    },
  ],
};

const receipt = {
  artifact_id: ARTIFACT,
  file_name: "pdf-summariser-v2-standard.zip",
  size_bytes: 10,
  content_hash: "sha256:aa",
  expires_at: "2026-12-01T00:00:00Z",
  duplicate: false,
  content_url: `/downloads/${ARTIFACT}/content`,
};

async function opened(
  page: App,
  publication: { publisher: string; name: string; address: string },
) {
  const address = `/publications/${publication.publisher}/${publication.name}`;
  page.route(
    (url) => url.pathname === address,
    () => ({ json: publication }),
  );
  page.route(
    (url) => url.pathname === address + "/acquisitions",
    () => ({ status: 201, json: receipt }),
  );
  await page.goto(publication.address);
  await expect(page.getByRole("button", { name: "下載", exact: true })).toHaveCount(1);
  const sent = () =>
    page.requests.filter((r) => r.url.pathname === address + "/acquisitions").map((r) => r.body);
  return { sent };
}

const main = (page: App) => page.locator("main");
const picker = (page: App) => main(page).locator("select");

test("a publication with one release offers no version choice", async () => {
  const page = app();
  await opened(page, PUBLIC_PUBLICATION);
  expect(picker(page).count()).toBe(0);
  expect(main(page).text()).not.toContain(NOT_CURRENT);
});

test("choosing an earlier release says it is not current before downloading it", async () => {
  const page = app();
  const { sent } = await opened(page, TWO_RELEASES);
  const download = page.getByRole("button", { name: "下載", exact: true });
  expect(main(page).text()).not.toContain(NOT_CURRENT);

  await picker(page).select(EARLIER_ID);

  expect(main(page).text()).toContain(NOT_CURRENT);
  expect(sent()).toEqual([]);
  await download.click();
  await page.eventually(() => expect(main(page).text()).toContain(receipt.file_name));
  expect(sent()).toEqual([{ release_id: EARLIER_ID }]);
  expect(await page.axeViolations("main")).toEqual([]);
});

test("returning to the newest release names none and drops the other release's link", async () => {
  const page = app();
  const { sent } = await opened(page, TWO_RELEASES);
  const download = page.getByRole("button", { name: "下載", exact: true });
  await picker(page).select(EARLIER_ID);
  await download.click();
  await page.eventually(() => expect(main(page).text()).toContain(receipt.file_name));

  await picker(page).select("");

  await page.eventually(() => expect(main(page).text()).not.toContain(receipt.file_name));
  expect(main(page).text()).not.toContain(NOT_CURRENT);
  await download.click();
  await page.eventually(() => expect(sent()).toHaveLength(2));
  expect(sent()[1]).toBeUndefined();
});

test("an earlier Bundle release is downloaded by its own id", async () => {
  const page = app();
  const { sent } = await opened(page, PUBLIC_BUNDLE_PUBLICATION);
  const earlier = PUBLIC_BUNDLE_PUBLICATION.releases[1].release_id;

  await picker(page).select(earlier);

  expect(main(page).text()).toContain(NOT_CURRENT);
  await page.getByRole("button", { name: "下載", exact: true }).click();
  await page.eventually(() => expect(sent()).toEqual([{ release_id: earlier }]));
});
