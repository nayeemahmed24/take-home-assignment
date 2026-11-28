import { DocumentView } from "../../../components/document-view";

interface Props {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ version?: string | string[] }>;
}

export default async function DocumentPage({ params, searchParams }: Props) {
  const { id } = await params;
  const { version } = await searchParams;
  const selected = typeof version === "string" && /^[1-9]\d{0,8}$/.test(version) ? Number(version) : null;

  return (
    <main>
      {/* A new key discards the previous version's data while the next one loads. */}
      <DocumentView key={`${id}:${selected}`} id={decodeURIComponent(id)} selected={selected} />
    </main>
  );
}
