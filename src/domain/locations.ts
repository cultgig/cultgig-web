import type { CategorySlug } from "../types/marketplace";

export const indianCities = [
  "Mumbai",
  "Bengaluru",
  "New Delhi",
  "Jaipur",
  "Pune",
  "Hyderabad",
  "Chennai",
  "Kolkata",
  "Goa",
  "Udaipur",
  "Ahmedabad",
  "Kochi",
] as const;

/** State for each bundled city, so clients never have to type it. */
export const indianCityStates: Record<(typeof indianCities)[number], string> = {
  Mumbai: "Maharashtra",
  Bengaluru: "Karnataka",
  "New Delhi": "Delhi",
  Jaipur: "Rajasthan",
  Pune: "Maharashtra",
  Hyderabad: "Telangana",
  Chennai: "Tamil Nadu",
  Kolkata: "West Bengal",
  Goa: "Goa",
  Udaipur: "Rajasthan",
  Ahmedabad: "Gujarat",
  Kochi: "Kerala",
  
};

/** States and union territories, for a city that is not in the bundled list. */
export const indianStates = [
  "Andhra Pradesh", "Arunachal Pradesh", "Assam", "Bihar", "Chhattisgarh", "Goa", "Gujarat", "Haryana",
  "Himachal Pradesh", "Jharkhand", "Karnataka", "Kerala", "Madhya Pradesh", "Maharashtra", "Manipur",
  "Meghalaya", "Mizoram", "Nagaland", "Odisha", "Punjab", "Rajasthan", "Sikkim", "Tamil Nadu", "Telangana",
  "Tripura", "Uttar Pradesh", "Uttarakhand", "West Bengal", "Andaman and Nicobar Islands", "Chandigarh",
  "Dadra and Nagar Haveli and Daman and Diu", "Delhi", "Jammu and Kashmir", "Ladakh", "Lakshadweep", "Puducherry",
] as const;

export type IndianCity = (typeof indianCities)[number];

/** "New Delhi" becomes "new-delhi". */
export function citySlug(city: string): string {
  return city.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

/** The bundled city for a URL segment, or undefined when it is not one of ours. */
export function cityFromSlug(slug: string): IndianCity | undefined {
  return indianCities.find((city) => citySlug(city) === slug);
}

export interface CategoryCityPage {
  category: CategorySlug;
  city: IndianCity;
  /** One or two sentences written for this page alone, so no two city pages read alike. */
  blurb: string;
}

/**
 * The only category-and-city combinations that get their own page: ten, not hundreds. A page
 * for every pairing would be thin, near-duplicate content. The list is an editorial judgement
 * (large wedding and event cities for the trades that book most there), not measured demand.
 * Revisit it against Search Console data once there is some, and keep it short.
 */
export const categoryCityPages: readonly CategoryCityPage[] = [
  { category: "photography-and-videography", city: "Mumbai", blurb: "Mumbai has the country's largest mix of wedding, fashion and corporate shoots, so photographers here often specialise: candid weddings, brand work or portraits." },
  { category: "photography-and-videography", city: "New Delhi", blurb: "Delhi weddings run to several days and many functions, so many photographers and filmmakers here offer multi-day coverage." },
  { category: "photography-and-videography", city: "Bengaluru", blurb: "Bengaluru's photographers cover weddings as well as launches, offsites and start-up events through the year." },
  { category: "mehendi-artists", city: "Jaipur", blurb: "Mehendi is part of nearly every wedding in Rajasthan, and Jaipur artists are known for detailed bridal work with traditional motifs." },
  { category: "mehendi-artists", city: "New Delhi", blurb: "Delhi mehendi artists work on bridal hands and feet as well as guest henna for sangeet and mehendi evenings." },
  { category: "makeup-and-beauty", city: "Mumbai", blurb: "Mumbai makeup artists cover bridal looks, editorial shoots and event styling, many with their own hair teams." },
  { category: "music-and-bands", city: "Bengaluru", blurb: "Bengaluru has a long-running live-music circuit, and its bands play cafés, venues, weddings and corporate evenings." },
  { category: "music-and-bands", city: "Mumbai", blurb: "Mumbai bands play everything from hotel lounges and receptions to festivals and private parties." },
  { category: "decorators-and-florists", city: "Udaipur", blurb: "Udaipur is a destination-wedding city, so its decorators and florists are used to lakeside, palace and courtyard set-ups." },
  { category: "dance-and-choreography", city: "Mumbai", blurb: "Mumbai choreographers train families for sangeet performances and also stage troupes for receptions and brand events." },
];

export function findCategoryCityPage(category: string, citySegment: string): CategoryCityPage | undefined {
  const city = cityFromSlug(citySegment);
  return city ? categoryCityPages.find((page) => page.category === category && page.city === city) : undefined;
}

export function categoryCityPath(category: string, city: string): string {
  return `/categories/${category}/${citySlug(city)}`;
}
