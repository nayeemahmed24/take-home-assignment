import { prepareTestDatabase } from "@docreview/db/testing";

/** Applies the real migrations, so tests run against the real constraints. */
export default function setup() {
  prepareTestDatabase("scheduler");
}
