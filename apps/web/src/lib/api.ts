import {
  apiErrorSchema,
  documentDetailSchema,
  documentListSchema,
  reviewSchema,
  versionAcceptedSchema,
  versionDetailSchema,
  type ReviewRequest,
} from "@docreview/contracts";

interface Schema<T> {
  parse(body: unknown): T;
}

/** Calls the API through the same-origin proxy and checks the shape of the answer. */
async function call<T>(schema: Schema<T>, path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, { cache: "no-store", ...init });
  } catch {
    throw new Error("Cannot reach the server");
  }
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const known = apiErrorSchema.safeParse(body);
    throw new Error(known.success ? known.data.error.message : `Request failed (${response.status})`);
  }
  return schema.parse(body);
}

export const listDocuments = (signal?: AbortSignal) =>
  call(documentListSchema, "/documents", { signal });

export const uploadDocument = (form: FormData) =>
  call(versionAcceptedSchema, "/documents", { method: "POST", body: form });

const documentPath = (documentId: string) => `/documents/${encodeURIComponent(documentId)}`;

export const getDocument = (documentId: string, signal?: AbortSignal) =>
  call(documentDetailSchema, documentPath(documentId), { signal });

export const getVersion = (documentId: string, version: number, signal?: AbortSignal) =>
  call(versionDetailSchema, `${documentPath(documentId)}/versions/${version}`, { signal });

export const uploadVersion = (documentId: string, form: FormData) =>
  call(versionAcceptedSchema, `${documentPath(documentId)}/versions`, {
    method: "POST",
    body: form,
  });

export const retryVersion = (documentId: string, version: number) =>
  call(versionAcceptedSchema, `${documentPath(documentId)}/versions/${version}/retry`, {
    method: "POST",
  });

export const reviewValue = (valueId: string, review: ReviewRequest) =>
  call(reviewSchema, `/values/${encodeURIComponent(valueId)}/review`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(review),
  });
