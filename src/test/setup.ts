import { configure } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

// Screens are lazy-loaded; the first import of one can take over a second on a busy machine.
configure({ asyncUtilTimeout: 4_000 });
