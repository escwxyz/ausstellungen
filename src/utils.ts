import type { Page } from "playwright";
import { BASE_URL } from "./constants";
import type { Category, SiteScraper } from "./types";

const URL_ESCAPE_REGEX = /[-/\\^$*+?.()|[\]{}]/g;

export function escapeForRegex(value: string) {
  return value.replace(URL_ESCAPE_REGEX, "\\$&");
}

export function resolveUrl(url: string) {
  try {
    return new URL(url).toString();
  } catch {
    return new URL(url, `${BASE_URL}/`).toString();
  }
}

export function normalizeCategory(raw: string): Category {
  const normalized = raw.toLowerCase();

  if (normalized.includes("hersteller")) {
    return "Hersteller";
  }
  if (
    normalized.includes("großhändler") ||
    normalized.includes("grosshaendler")
  ) {
    return "Großhändler";
  }
  if (normalized.includes("installations")) {
    return "Installationsunternehmen";
  }
  if (normalized.includes("epc")) {
    return "EPC-Unternehmen";
  }
  if (normalized.includes("finanz")) {
    return "Finanzdienstleister";
  }
  if (normalized.includes("beratung")) {
    return "Beratungsunternehmen";
  }

  if (normalized.trim().length === 0) {
    return "Unknown";
  }

  return "Sonstige";
}

export function extractPaginationStartFromHref(href: string): number | null {
  try {
    const parsed = new URL(href, "https://example.com");
    const startRaw = parsed.searchParams.get("start");
    if (!startRaw) {
      return null;
    }

    const start = Number.parseInt(startRaw, 10);
    return Number.isFinite(start) ? start : null;
  } catch {
    return null;
  }
}

export type PaginationState = {
  seenPaginationUrls: Set<string>;
  seenPaginationStarts: Set<number>;
  visitedPages: number;
  maxPages: number;
};

export function createPaginationState(
  site: SiteScraper,
  maxPagesOverride?: number
): PaginationState {
  const configuredMaxPages = site.maxPaginationPages ?? 1;
  const maxPages =
    typeof maxPagesOverride === "number" && maxPagesOverride > 0
      ? Math.floor(maxPagesOverride)
      : configuredMaxPages;

  return {
    seenPaginationUrls: new Set<string>(),
    seenPaginationStarts: new Set<number>(),
    visitedPages: 0,
    maxPages,
  };
}

export function canVisitMorePaginationPages(state: PaginationState) {
  return state.visitedPages < state.maxPages;
}

export function markPaginationTargetIfNew(
  state: PaginationState,
  href: string,
  baseUrl: string
) {
  const nextUrl = new URL(href, baseUrl).toString();
  if (state.seenPaginationUrls.has(nextUrl)) {
    return false;
  }
  state.seenPaginationUrls.add(nextUrl);

  const nextStart = extractPaginationStartFromHref(href);
  if (nextStart !== null) {
    if (state.seenPaginationStarts.has(nextStart)) {
      return false;
    }
    state.seenPaginationStarts.add(nextStart);
  }

  return true;
}

export async function waitForListingFirstLinkToChange(
  page: Page,
  listLinkSelector: string,
  previousFirstHref: string
) {
  await page
    .waitForFunction(
      ({ selector, expectedDifferentHref }) => {
        const firstLink = document.querySelector(
          selector
        ) as HTMLAnchorElement | null;
        if (!firstLink) {
          return false;
        }
        return firstLink.getAttribute("href") !== expectedDifferentHref;
      },
      {
        selector: listLinkSelector,
        expectedDifferentHref: previousFirstHref,
      },
      { timeout: 10_000 }
    )
    .catch(() => {
      //
    });
}
