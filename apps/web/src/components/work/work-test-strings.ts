import { beforeAll } from "vitest";
import { ensureWorkStrings } from "@/lib/i18n";

// The Work strings ship in a lazy bundle (the entry-chunk budget). A test that
// reads English words loads them through the real loader, once, before anything
// renders, as the Work routes do.
beforeAll(() => ensureWorkStrings());
