import mongoose from "mongoose";

/**
 * Any object in a query filter that carries a `$` operator is compared literally, so a value that
 * arrived from a request can never act as a query. Operators the server writes itself are marked
 * with `trusted()`; scripts/check-trusted-filters.mjs fails the lint if one is missed.
 */
mongoose.set("sanitizeFilter", true);

export const trusted = <T>(value: T): T => mongoose.trusted(value) as T;
