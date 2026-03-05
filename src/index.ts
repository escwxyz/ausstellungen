import { chromium } from "playwright";
import {
  closeCookieBanner,
  collectCompanyPages,
  extractCompanyFromDetailPage,
  loadPage,
  saveCompaniesToJSONFile,
} from "./actions";
import { SITE_SCRAPERS } from "./config";
import {
  BETWEEN_DETAIL_REQUEST_MAX_MS,
  BETWEEN_DETAIL_REQUEST_MIN_MS,
  EXECUTABLE_PATH,
} from "./constants";
import type { Company, SiteKey } from "./types";

type CliOptions = {
  siteKey: SiteKey;
  outputFile: string;
  maxPages?: number;
  startPage: number;
  pagesPerRun?: number;
  detailDelayMinMs: number;
  detailDelayMaxMs: number;
};

function getSupportedSiteKeys(): SiteKey[] {
  return Object.keys(SITE_SCRAPERS) as SiteKey[];
}

function getArgValue(flag: string): string | undefined {
  const exact = process.argv.find((arg) => arg.startsWith(`${flag}=`));
  if (exact) {
    return exact.slice(flag.length + 1);
  }

  const index = process.argv.indexOf(flag);
  if (index >= 0) {
    return process.argv[index + 1];
  }

  return;
}

// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: <ignore>
function resolveCliOptions(): CliOptions {
  const supportedSites = getSupportedSiteKeys();
  const requestedSite = getArgValue("--site");
  const defaultSite: SiteKey = "solarSolutions";

  const maxPagesRaw = getArgValue("--max-pages");
  const parsedMaxPages = maxPagesRaw
    ? Number.parseInt(maxPagesRaw, 10)
    : Number.NaN;
  const maxPages =
    Number.isFinite(parsedMaxPages) && parsedMaxPages > 0
      ? parsedMaxPages
      : undefined;
  const startPageRaw = getArgValue("--start-page");
  const pagesPerRunRaw = getArgValue("--pages-per-run");
  const parsedStartPage = startPageRaw
    ? Number.parseInt(startPageRaw, 10)
    : Number.NaN;
  const parsedPagesPerRun = pagesPerRunRaw
    ? Number.parseInt(pagesPerRunRaw, 10)
    : Number.NaN;
  const startPage =
    Number.isFinite(parsedStartPage) && parsedStartPage > 0
      ? parsedStartPage
      : 1;
  const pagesPerRun =
    Number.isFinite(parsedPagesPerRun) && parsedPagesPerRun > 0
      ? parsedPagesPerRun
      : undefined;

  const detailDelayMinRaw = getArgValue("--detail-delay-min-ms");
  const detailDelayMaxRaw = getArgValue("--detail-delay-max-ms");
  const parsedDetailDelayMin = detailDelayMinRaw
    ? Number.parseInt(detailDelayMinRaw, 10)
    : Number.NaN;
  const parsedDetailDelayMax = detailDelayMaxRaw
    ? Number.parseInt(detailDelayMaxRaw, 10)
    : Number.NaN;

  const detailDelayMinMs =
    Number.isFinite(parsedDetailDelayMin) && parsedDetailDelayMin > 0
      ? parsedDetailDelayMin
      : BETWEEN_DETAIL_REQUEST_MIN_MS;
  const detailDelayMaxMs =
    Number.isFinite(parsedDetailDelayMax) &&
    parsedDetailDelayMax >= detailDelayMinMs
      ? parsedDetailDelayMax
      : BETWEEN_DETAIL_REQUEST_MAX_MS;

  if (!requestedSite) {
    return {
      siteKey: defaultSite,
      outputFile: `companies.${defaultSite}.json`,
      maxPages,
      startPage,
      pagesPerRun,
      detailDelayMinMs,
      detailDelayMaxMs,
    };
  }

  if (!supportedSites.includes(requestedSite as SiteKey)) {
    throw new Error(
      `Unsupported site "${requestedSite}". Supported sites: ${supportedSites.join(
        ", "
      )}`
    );
  }

  const siteKey = requestedSite as SiteKey;
  const outputFile =
    getArgValue("--out") ??
    getArgValue("--output") ??
    `companies.${siteKey}.json`;

  return {
    siteKey,
    outputFile,
    maxPages,
    startPage,
    pagesPerRun,
    detailDelayMinMs,
    detailDelayMaxMs,
  };
}

function randomDelayMs(minMs: number, maxMs: number) {
  const span = maxMs - minMs;
  return minMs + Math.floor(Math.random() * (span + 1));
}

async function main() {
  try {
    const {
      siteKey,
      outputFile,
      maxPages,
      startPage,
      pagesPerRun,
      detailDelayMinMs,
      detailDelayMaxMs,
    } = resolveCliOptions();
    const site = SITE_SCRAPERS[siteKey];

    const browser = await chromium.launch({
      headless: true,
      executablePath: EXECUTABLE_PATH,
    });

    console.log(`Browser launched for site: ${site.key}`);

    const context = await browser.newContext();
    const page = await context.newPage();
    console.log("Loading page...");
    await loadPage(page, site.listingUrl, site);
    console.log("Closing cookie banner...");
    await closeCookieBanner(page, site);

    console.log(
      `Collecting company pages (start page ${startPage}, run pages ${
        pagesPerRun ?? maxPages ?? "all"
      })...`
    );
    const detailTargets = await collectCompanyPages(page, site, {
      startPage,
      pagesPerRun,
      maxPages,
    });
    console.log("Extracting details...");
    console.log(
      `Detail request interval: ${detailDelayMinMs}-${detailDelayMaxMs}ms`
    );
    const companies: Company[] = [];
    for (const detailTarget of detailTargets) {
      try {
        const company = await extractCompanyFromDetailPage(
          page,
          detailTarget,
          site
        );
        await page.waitForTimeout(
          randomDelayMs(detailDelayMinMs, detailDelayMaxMs)
        );
        if (company) {
          companies.push(company);
          console.log(`Scraped ${company.name}`);
        }
      } catch (error) {
        console.warn(`Failed to scrape ${detailTarget.detailUrl}:`, error);
      }
    }

    console.log("Creating file...");
    await saveCompaniesToJSONFile(companies, outputFile);

    await browser.close();
  } catch (error) {
    console.error("Error in main function:", error);
  }
}

main();
