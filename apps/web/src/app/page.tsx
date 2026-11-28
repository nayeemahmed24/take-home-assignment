import { DOCUMENT_TYPES } from "@docreview/contracts";

export default function Home() {
  return (
    <main>
      <h1>Document review</h1>
      <p>Placeholder. Supported types: {DOCUMENT_TYPES.join(", ")}</p>
    </main>
  );
}
