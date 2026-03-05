/** biome-ignore-all lint/performance/useTopLevelRegex: <ignore> */
/** biome-ignore-all lint/complexity/noExcessiveCognitiveComplexity: <ignore> */
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { expect } from "@playwright/test";
import type { Page } from "playwright";
import { getSiteScraper } from "./config";
import { DETAIL_PAGE_DELAY_MS, LINK_VISIBILITY_TIMEOUT_MS } from "./constants";
import type {
  Company,
  CompanyDetailTarget,
  SiteKey,
  SiteScraper,
} from "./types";
import {
  canVisitMorePaginationPages,
  createPaginationState,
  markPaginationTargetIfNew,
  waitForListingFirstLinkToChange,
} from "./utils";

function resolveUrlForSite(url: string, site: SiteScraper) {
  try {
    return new URL(url).toString();
  } catch {
    return new URL(url, `${site.baseUrl}/`).toString();
  }
}

function resolveDetailUrlFromHref(
  href: string,
  pageUrl: string,
  scraper: SiteScraper
): string | null {
  const bases = [pageUrl, scraper.detailUrlBase, scraper.baseUrl].filter(
    (value): value is string => Boolean(value)
  );

  for (const base of bases) {
    try {
      const parsed = new URL(href, base);
      if (scraper.key === "eisenwarenmesse") {
        const listingHost = new URL(pageUrl).hostname;
        parsed.hostname = listingHost;
      }
      const normalizedPath = parsed.pathname.replace(/^\/+/, "");
      if (scraper.detailPattern.test(normalizedPath)) {
        return parsed.toString();
      }
    } catch {
      //
    }
  }

  return null;
}

function isExpectedDetailLocation(currentUrl: string, scraper: SiteScraper) {
  try {
    const parsed = new URL(currentUrl);
    const normalizedPath = parsed.pathname.replace(/^\/+/, "");
    if (scraper.detailPattern.test(normalizedPath)) {
      return true;
    }
    const fwGoto = parsed.searchParams.get("fw_goto") ?? "";
    return /(?:aussteller|exhibitor)\//i.test(fwGoto);
  } catch {
    return false;
  }
}

async function collectDetailUrlsFromCurrentListingPage(
  page: Page,
  scraper: SiteScraper,
  seen: Set<string>,
  pageIndex: number
) {
  const links = page.locator(scraper.listLinkSelector);
  await expect(links.first()).toBeVisible({
    timeout: LINK_VISIBILITY_TIMEOUT_MS,
  });

  const linkCount = await links.count();
  console.log(`links count (page ${pageIndex + 1}): `, linkCount);

  const detailTargets: CompanyDetailTarget[] = [];
  const currentPageUrl = page.url();

  for (let index = 0; index < linkCount; index += 1) {
    const href = await links.nth(index).getAttribute("href");
    if (!href) {
      continue;
    }

    const detailUrl = resolveDetailUrlFromHref(href, currentPageUrl, scraper);
    if (!detailUrl) {
      continue;
    }

    if (seen.has(detailUrl)) {
      continue;
    }

    const listingName = (await links.nth(index).getAttribute("title"))?.trim();
    seen.add(detailUrl);
    detailTargets.push({
      detailUrl,
      listingName: listingName || undefined,
    });
  }

  return { detailTargets, links };
}

async function goToNextListingPage(
  page: Page,
  scraper: SiteScraper,
  paginationState: ReturnType<typeof createPaginationState>,
  currentLinks: Awaited<
    ReturnType<typeof collectDetailUrlsFromCurrentListingPage>
  >["links"]
) {
  if (!scraper.paginationNextSelector) {
    return false;
  }

  const nextButton = page.locator(scraper.paginationNextSelector).first();
  if (!(await nextButton.isVisible().catch(() => false))) {
    return false;
  }

  const nextHref = await nextButton.getAttribute("href");
  if (!nextHref) {
    return false;
  }

  if (!markPaginationTargetIfNew(paginationState, nextHref, page.url())) {
    return false;
  }

  const previousFirstHref = await currentLinks.first().getAttribute("href");

  await closeCookieBanner(page, scraper);
  await nextButton.click({ timeout: 5000 });
  await page.waitForTimeout(800);

  if (previousFirstHref) {
    await waitForListingFirstLinkToChange(
      page,
      scraper.listLinkSelector,
      previousFirstHref
    );
  }

  paginationState.visitedPages += 1;
  return true;
}

export async function loadPage(
  page: Page,
  url: string,
  site?: SiteKey | SiteScraper
): Promise<boolean> {
  const scraper = getSiteScraper(site);

  try {
    const targetUrl = resolveUrlForSite(url, scraper);
    const response = await page.goto(targetUrl, {
      waitUntil: "domcontentloaded",
    });

    if (!response) {
      console.warn(`No response while navigating to ${targetUrl}`);
    }

    return true;
  } catch (error) {
    console.log("Failed to load page:", error);
    return false;
  }
}

export async function closeCookieBanner(
  page: Page,
  site?: SiteKey | SiteScraper
) {
  const scraper = getSiteScraper(site);
  const consentSdk = page.locator("#onetrust-consent-sdk");
  const banner = page.locator("#onetrust-banner-sdk");
  const maxWaitMs = 5000;
  const pollMs = 300;
  const deadline = Date.now() + maxWaitMs;

  try {
    while (Date.now() < deadline) {
      const sdkVisible = await consentSdk.isVisible().catch(() => false);
      const bannerVisible = await banner.isVisible().catch(() => false);
      if (!(sdkVisible || bannerVisible)) {
        await page.waitForTimeout(pollMs);
        continue;
      }

      for (const selector of scraper.cookieAcceptSelectors) {
        const button = page.locator(selector).first();
        if (!(await button.isVisible().catch(() => false))) {
          continue;
        }

        const clicked = await button
          .click({ timeout: 2000 })
          .then(() => true)
          .catch(
            async () =>
              await button
                .click({ timeout: 2000, force: true })
                .then(() => true)
                .catch(() => false)
          );

        if (!clicked) {
          console.warn(`Cookie click failed for selector: ${selector}`);
          continue;
        }

        await page.waitForTimeout(250);
        const sdkStillVisible = await consentSdk.isVisible().catch(() => false);
        const bannerStillVisible = await banner.isVisible().catch(() => false);
        if (!(sdkStillVisible || bannerStillVisible)) {
          console.log(`Cookie banner accepted with selector: ${selector}`);
          return;
        }

        console.warn(
          `Cookie banner still visible after clicking selector: ${selector}`
        );
      }

      await page.waitForTimeout(pollMs);
    }

    console.warn(
      `No working cookie accept selector for site: ${scraper.key} (timed out after ${maxWaitMs}ms)`
    );
  } catch (error) {
    console.error("Error handling cookie banner:", error);
  }
}

export async function collectCompanyPages(
  page: Page,
  site?: SiteKey | SiteScraper,
  options?: {
    startPage?: number;
    maxPages?: number;
    pagesPerRun?: number;
  }
): Promise<CompanyDetailTarget[]> {
  const scraper = getSiteScraper(site);
  const allDetailTargets: CompanyDetailTarget[] = [];
  const seen = new Set<string>();
  const pagesPerRun = options?.pagesPerRun ?? options?.maxPages;
  const paginationState = createPaginationState(scraper);
  const startPage = Math.max(1, options?.startPage ?? 1);
  const maxPagesToCollect = Math.max(
    1,
    pagesPerRun ?? scraper.maxPaginationPages ?? 1
  );
  let currentPageNumber = 1;

  while (
    currentPageNumber < startPage &&
    canVisitMorePaginationPages(paginationState)
  ) {
    const links = page.locator(scraper.listLinkSelector);
    await expect(links.first()).toBeVisible({
      timeout: LINK_VISIBILITY_TIMEOUT_MS,
    });
    const moved = await goToNextListingPage(page, scraper, paginationState, links);
    if (!moved) {
      console.warn(
        `Unable to reach requested start page ${startPage}. Stopped at page ${currentPageNumber}.`
      );
      return allDetailTargets;
    }
    currentPageNumber += 1;
  }

  let collectedPages = 0;
  while (
    collectedPages < maxPagesToCollect &&
    canVisitMorePaginationPages(paginationState)
  ) {
    const { detailTargets, links } = await collectDetailUrlsFromCurrentListingPage(
      page,
      scraper,
      seen,
      currentPageNumber - 1
    );

    allDetailTargets.push(...detailTargets);
    collectedPages += 1;

    if (collectedPages >= maxPagesToCollect) {
      break;
    }

    const hasNextPage = await goToNextListingPage(
      page,
      scraper,
      paginationState,
      links
    );

    if (!hasNextPage) {
      break;
    }
    currentPageNumber += 1;
  }

  if (
    paginationState.visitedPages === paginationState.maxPages &&
    scraper.paginationNextSelector
  ) {
    console.warn(
      `Pagination stopped at max page limit (${paginationState.maxPages}) for site ${scraper.key}.`
    );
  }

  return allDetailTargets;
}

export async function extractCompanyFromDetailPage(
  page: Page,
  detailTarget: CompanyDetailTarget,
  site?: SiteKey | SiteScraper
): Promise<Company | null> {
  const scraper = getSiteScraper(site);
  const { detailUrl, listingName } = detailTarget;

  try {
    const loaded = await loadPage(page, detailUrl, scraper);
    if (!loaded) {
      return null;
    }

    const landedUrl = page.url();
    if (!isExpectedDetailLocation(landedUrl, scraper)) {
      console.warn(
        `Unexpected redirect while navigating. expected="${detailUrl}" actual="${landedUrl}"`
      );
      return null;
    }

    await page.waitForTimeout(DETAIL_PAGE_DELAY_MS);

    const company = await scraper.extractCompany(page);
    if (!company) {
      return null;
    }

    const resolvedName = company.name.trim() || listingName?.trim() || "";
    if (!resolvedName) {
      return null;
    }

    const website = company.website?.trim();
    if (!website) {
      return {
        ...company,
        name: resolvedName,
      };
    }

    if (scraper.blockedWebsiteHostsRegex?.test(website)) {
      return {
        ...company,
        name: resolvedName,
        website: undefined,
      };
    }

    return {
      ...company,
      name: resolvedName,
    };
  } catch (error) {
    console.log("Error extracting...", error);
    return null;
  }
}

const INVALID_OUTPUT_WEBSITE_REGEX =
  /eisenwarenmesse\.de|eisenwarenmesse\.com|koelnmesse\.de|fw_goto=|\/aussteller\//i;

function sanitizeCompanyWebsiteForOutput(company: Company): {
  company: Company;
  stripped: boolean;
} {
  const website = company.website?.trim();
  if (!website) {
    return { company, stripped: false };
  }

  if (!INVALID_OUTPUT_WEBSITE_REGEX.test(website)) {
    return { company, stripped: false };
  }

  return {
    company: {
      ...company,
      website: undefined,
    },
    stripped: true,
  };
}

export async function saveCompaniesToJSONFile(
  companies: Company[],
  fileName = "companies.json"
) {
  const filePath = path.resolve(process.cwd(), fileName);
  let strippedWebsiteCount = 0;
  const sanitizedCompanies = companies.map((company) => {
    const { company: sanitized, stripped } =
      sanitizeCompanyWebsiteForOutput(company);
    if (stripped) {
      strippedWebsiteCount += 1;
    }
    return sanitized;
  });
  const payload = JSON.stringify(sanitizedCompanies, null, 2);

  await writeFile(filePath, payload, "utf-8");
  console.log(`Saved ${sanitizedCompanies.length} companies to ${filePath}`);
  if (strippedWebsiteCount > 0) {
    console.warn(
      `Removed ${strippedWebsiteCount} invalid exhibitor-platform website values from output.`
    );
  }
}
