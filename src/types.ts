import type { Page } from "playwright";

const CATEGORIES = [
  "Hersteller",
  "Großhändler",
  "Installationsunternehmen",
  "EPC-Unternehmen",
  "Finanzdienstleister",
  "Beratungsunternehmen",
  "Sonstige",
  "Unknown",
];

export type Category = (typeof CATEGORIES)[number];

// I only need these infos, as the country is not accurate, e.g. Huawei is counted as German company (branch company).
export type Company = {
  name: string;
  category?: Category;
  website?: string;
};

export type CompanyDetailTarget = {
  detailUrl: string;
  listingName?: string;
};

export type SiteKey = "solarSolutions" | "eisenwarenmesse";

export type SiteScraper = {
  key: SiteKey;
  baseUrl: string;
  listingUrl: string;
  detailUrlBase?: string;
  detailPattern: RegExp;
  listLinkSelector: string;
  paginationNextSelector?: string;
  maxPaginationPages?: number;
  cookieAcceptSelectors: string[];
  blockedWebsiteHostsRegex?: RegExp;
  extractCompany: (page: Page) => Promise<Company | null>;
};
