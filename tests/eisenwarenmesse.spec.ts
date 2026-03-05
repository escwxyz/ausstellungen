import { expect, test } from "@playwright/test";
import { SITE_SCRAPERS } from "../src/config";
import { extractPaginationStartFromHref } from "../src/utils";

test.describe("eisenwarenmesse selectors", () => {
  test("listing selector is strict for exhibitor links", () => {
    const selector = SITE_SCRAPERS.eisenwarenmesse.listLinkSelector;
    expect(selector).toContain(".col1ergebnis");
    expect(selector).toContain("a.initial_noline.db-aslink");
    expect(selector).toContain("href*='/aussteller/'");
  });

  test("detail url pattern matches exhibitor URLs", () => {
    const pattern = SITE_SCRAPERS.eisenwarenmesse.detailPattern;

    expect(pattern.test("/aussteller/alfacoating/")).toBeTruthy();
    expect(pattern.test("/aussteller/2bm_srl/")).toBeTruthy();
    expect(pattern.test("/aussteller/_2bm_srl/")).toBeTruthy();
    expect(pattern.test("/halle-10.2-g060/")).toBeFalsy();
  });

  test("pagination start value can be extracted", () => {
    const nextHref =
      "/eisenwarenmesse-exhibitors/list-of-exhibitors/?route=aussteller/blaettern&&start=20&paginatevalues=%7B%22stichwort%22%3A%22%22%2C%22suchart%22%3A%22alle%22%7D";

    expect(extractPaginationStartFromHref(nextHref)).toBe(20);
    expect(extractPaginationStartFromHref("/foo?bar=1")).toBeNull();
  });

  test("pagination selector follows rel=next and start param", () => {
    const selector = SITE_SCRAPERS.eisenwarenmesse.paginationNextSelector;
    expect(selector).toBeTruthy();
    expect(selector).toContain("slick-next");
    expect(selector).toContain("rel='next'");
    expect(selector).toContain("href*='start='");
    expect(selector).toContain("route=aussteller/blaettern");
  });

  test("pagination start progression follows +20 pattern", () => {
    const hrefs = [
      "/eisenwarenmesse-exhibitors/list-of-exhibitors/?route=aussteller/blaettern&&start=20",
      "/eisenwarenmesse-exhibitors/list-of-exhibitors/?route=aussteller/blaettern&&start=40",
      "/eisenwarenmesse-exhibitors/list-of-exhibitors/?route=aussteller/blaettern&&start=60",
    ];

    const starts = hrefs
      .map((href) => extractPaginationStartFromHref(href))
      .filter((value): value is number => value !== null);

    expect(starts).toEqual([20, 40, 60]);
    expect(starts[1] - starts[0]).toBe(20);
    expect(starts[2] - starts[1]).toBe(20);
  });
});
