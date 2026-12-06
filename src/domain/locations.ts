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
