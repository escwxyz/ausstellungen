import { expect } from "@playwright/test";
import type { Page } from "playwright";
import {
  BASE_URL,
  CATEGORY_BLOCK_TIMEOUT_MS,
  CATEGORY_TEXT_TIMEOUT_MS,
  HEADING_TIMEOUT_MS,
} from "./constants";
import type { Company, SiteKey, SiteScraper } from "./types";
import { normalizeCategory } from "./utils";

const SOLAR_DETAIL_PATTERN =
  /^(?:\/)?(?:ausstellerliste\/)?[^?#/]+-\w[\w-]*\.html(?:[?#].*)?$/i;
const EISENWAREN_DETAIL_PATTERN =
  /^(?:\/)?(?:exhibitor|aussteller)\/_?[a-z0-9][a-z0-9_-]*\/?(?:[?#].*)?$/i;

const DEFAULT_BLOCKED_HOSTS_REGEX =
  /linkedin|facebook|instagram|youtube|x\.com|twitter/i;

function normalizeWebsiteCandidate(raw: string): string | null {
  const cleaned = raw.trim().replace(/[),.;]+$/g, "");
  if (!cleaned) {
    return null;
  }

  // biome-ignore lint/performance/useTopLevelRegex: <ignore>
  const withProtocol = /^https?:\/\//i.test(cleaned)
    ? cleaned
    : `https://${
        // biome-ignore lint/performance/useTopLevelRegex: <ignore>
        cleaned.replace(/^\/\//, "")
      }`;

  try {
    const parsed = new URL(withProtocol);
    return parsed.toString();
  } catch {
    return null;
  }
}

function isBlockedExhibitorWebsite(urlValue: string): boolean {
  const value = urlValue.toLowerCase();
  return (
    value.includes("eisenwarenmesse.de") ||
    value.includes("eisenwarenmesse.com") ||
    value.includes("koelnmesse.de") ||
    value.includes("fw_goto=") ||
    value.includes("/aussteller/") ||
    value.includes("/exhibitor/")
  );
}

async function extractSolarCompany(page: Page): Promise<Company | null> {
  const heading = page.locator(".nawgegevens strong, h1, h2").first();
  await expect(heading).toBeVisible({ timeout: HEADING_TIMEOUT_MS });
  const name = (await heading.innerText()).trim();

  const categoryBlockLocator = page
    .locator(".compTypes p:has-text('ART BETRIEB')")
    .first();

  const hasCategoryBlock = (await categoryBlockLocator.count()) > 0;
  let categoryText = "";

  if (hasCategoryBlock) {
    await expect(categoryBlockLocator).toBeVisible({
      timeout: CATEGORY_BLOCK_TIMEOUT_MS,
    });

    const rawCategory = await categoryBlockLocator
      .innerText({ timeout: CATEGORY_TEXT_TIMEOUT_MS })
      .catch(() => "");

    categoryText =
      rawCategory
        .split("\n")
        .map((line) => line.trim())
        .find(
          (line) => line.length > 0 && line.toLowerCase() !== "art betrieb"
        ) ?? "";
  }

  const category = normalizeCategory(categoryText);

  const websiteLocator = page
    .locator("a.urlExternal[href^='http']")
    .filter({ hasNotText: DEFAULT_BLOCKED_HOSTS_REGEX })
    .first();

  const website =
    (await websiteLocator.count()) > 0
      ? await websiteLocator.getAttribute("href")
      : null;

  return {
    name,
    category,
    website: website || undefined,
  };
}

async function extractEisenwarenmesseCompany(
  page: Page
): Promise<Company | null> {
  const name = await page
    .evaluate(() => {
      const getText = (selector: string) =>
        (document.querySelector(selector)?.textContent ?? "").trim();

      const headingText = getText(
        ".asdb54-detailseite-unternehmensinfo .headline-title, .noSocialsContainer .headline-title, .headline-title, h1"
      );
      if (headingText) {
        return headingText;
      }

      const textLeft = getText(".noSocialsContainer .text-left");
      if (!textLeft) {
        return "";
      }

      const firstLine =
        textLeft
          .split("\n")
          .map((line) => line.trim())
          .find((line) => line.length > 0) ?? "";

      return firstLine;
    })
    .catch(() => "");

  // Eisenwarenmesse detail pages do not consistently expose a typed category block.
  const category = normalizeCategory("");

  const websiteLocator = page
    .locator(
      ".noSocialsContainer .sico.ico_link.linkellipsis a.xsecondarylink[href], .noSocialsContainer .sico.ico_link.linkellipsis a[href], .sico.ico_link.linkellipsis a[href]"
    )
    .first();

  const websiteHref =
    (await websiteLocator.count()) > 0
      ? await websiteLocator.getAttribute("href")
      : null;
  const websiteText =
    (await websiteLocator.count()) > 0
      ? await websiteLocator.innerText().catch(() => "")
      : "";

  const normalizedWebsite = normalizeWebsiteCandidate(
    websiteHref?.trim() || websiteText.trim()
  );
  const finalWebsite =
    normalizedWebsite && !isBlockedExhibitorWebsite(normalizedWebsite)
      ? normalizedWebsite
      : null;

  return {
    name,
    category,
    website: finalWebsite || undefined,
  };
}

export const SITE_SCRAPERS: Record<SiteKey, SiteScraper> = {
  solarSolutions: {
    key: "solarSolutions",
    baseUrl: BASE_URL,
    listingUrl: `${BASE_URL}/ausstellerliste/`,
    detailUrlBase: `${BASE_URL}/ausstellerliste/`,
    detailPattern: SOLAR_DETAIL_PATTERN,
    listLinkSelector: 'a.buttonMeer:has-text("Weiterlesen")',
    cookieAcceptSelectors: [
      "#cookieBanner button:has-text('Akzeptieren')",
      "#onetrust-accept-btn-handler",
      "button:has-text('Alle akzeptieren')",
      "button:has-text('Akzeptieren')",
    ],
    blockedWebsiteHostsRegex: DEFAULT_BLOCKED_HOSTS_REGEX,
    extractCompany: extractSolarCompany,
  },
  eisenwarenmesse: {
    key: "eisenwarenmesse",
    baseUrl: "https://www.eisenwarenmesse.com",
    listingUrl:
      "https://www.eisenwarenmesse.com/eisenwarenmesse-exhibitors/list-of-exhibitors/",
    detailUrlBase: "https://www.eisenwarenmesse.com",
    detailPattern: EISENWAREN_DETAIL_PATTERN,
    listLinkSelector:
      ".esr.search-results .item .col1ergebnis a.initial_noline.db-aslink[href*='/exhibitor/'], .esr.search-results .item .col1ergebnis a.initial_noline.db-aslink[href*='/aussteller/']",
    paginationNextSelector:
      "a.slick-next[rel='next'][href*='start='][href*='route=aussteller/blaettern']",
    maxPaginationPages: 300,
    cookieAcceptSelectors: [
      "button#onetrust-accept-btn-handler",
      "#onetrust-banner-sdk button:has-text('Alle akzeptieren')",
      "button:has-text('Alle akzeptieren')",
      "button:has-text('Akzeptieren')",
      "button:has-text('Accept all')",
    ],
    blockedWebsiteHostsRegex: DEFAULT_BLOCKED_HOSTS_REGEX,
    extractCompany: extractEisenwarenmesseCompany,
  },
};

export function getSiteScraper(site?: SiteKey | SiteScraper): SiteScraper {
  if (!site) {
    return SITE_SCRAPERS.solarSolutions;
  }

  if (typeof site === "string") {
    return SITE_SCRAPERS[site];
  }

  return site;
}
