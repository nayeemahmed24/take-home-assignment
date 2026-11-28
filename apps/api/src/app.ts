import {
  reviewRequestSchema,
  uploadDocumentSchema,
  type VersionAccepted,
} from "@docreview/contracts";
import {
  addVersion,
  createDocument,
  getDocument,
  getProgress,
  getVersion,
  isDatabaseReady,
  listDocuments,
  retryVersion,
  reviewValue,
  type Db,
  type NewVersion,
} from "@docreview/db";
import cors from "cors";
import express, { type Express } from "express";
import type { Redis } from "ioredis";
import swaggerUi from "swagger-ui-express";
import { HttpError, errorHandler, invalidRequest, notFound } from "./errors.js";
import { apiSpec } from "./swagger.js";
import { readPdfUpload } from "./upload.js";

export interface Dependencies {
  db: Db;
  redis: Redis;
  enqueue: (versionId: string) => Promise<void>;
}

const MAX_VERSION_NO = 2_147_483_647;

function versionNumber(text: string): number {
  const number = /^[1-9]\d*$/.test(text) ? Number(text) : 0;
  if (number < 1 || number > MAX_VERSION_NO) throw notFound("Version");
  return number;
}

const found = <T>(value: T | null, what: string): T => {
  if (value === null) throw notFound(what);
  return value;
};

export function createApp({ db, redis, enqueue }: Dependencies): Express {
  const app = express();
  app.disable("x-powered-by");
  app.use(cors());
  app.use("/docs", swaggerUi.serve, swaggerUi.setup(apiSpec));

  /**
   * The version is already saved, so the answer does not wait for Redis. If
   * queuing fails, the scheduler finds the queued row later.
   */
  const queue = (versionId: string) => {
    void enqueue(versionId).catch((error: unknown) => {
      console.error(`could not enqueue ${versionId}:`, error);
    });
  };

  const accept = (version: NewVersion): VersionAccepted => {
    queue(version.versionId);
    return { id: version.documentId, version: version.versionNo, status: version.status };
  };

  app.get("/health", async (_req, res) => {
    const dbOk = await isDatabaseReady(db);
    const payload = { status: dbOk ? "ok" : "degraded", service: "api", db: dbOk ? "up" : "down" };
    res.status(dbOk ? 200 : 503).json(payload);
  });

  app.get("/documents", async (_req, res) => {
    res.json(await listDocuments(db));
  });

  app.post("/documents", async (req, res) => {
    const { file, filename, fields } = await readPdfUpload(req, res);
    const parsed = uploadDocumentSchema.safeParse(fields);
    if (!parsed.success) {
      const [issue] = parsed.error.issues;
      throw invalidRequest(`${issue?.path.join(".") || "fields"}: ${issue?.message}`);
    }
    const { type } = parsed.data;
    const title = parsed.data.title ?? (filename.replace(/\.pdf$/i, "").slice(0, 200) || type);

    res.status(201).json(accept(await createDocument(db, { type, title, file })));
  });

  app.post("/documents/:id/versions", async (req, res) => {
    const { file } = await readPdfUpload(req, res);
    const version = found(await addVersion(db, redis, req.params.id, file), "Document");
    res.status(201).json(accept(version));
  });

  app.get("/documents/:id", async (req, res) => {
    res.json(found(await getDocument(db, req.params.id), "Document"));
  });

  app.get("/documents/:id/versions/:n", async (req, res) => {
    const number = versionNumber(req.params.n);
    res.json(found(await getVersion(db, req.params.id, number), "Version"));
  });

  app.post("/documents/:id/versions/:n/retry", async (req, res) => {
    const number = versionNumber(req.params.n);
    const result = found(await retryVersion(db, req.params.id, number), "Version");
    // Only the call that revived the version queues it, so repeats are harmless.
    if (result.requeued) queue(result.versionId);
    const body: VersionAccepted = { id: req.params.id, version: number, status: result.status };
    res.json(body);
  });

  app.get("/documents/:id/progress", async (req, res) => {
    res.json(found(await getProgress(db, req.params.id), "Document"));
  });

  app.post("/values/:id/review", express.json({ limit: "20kb" }), async (req, res) => {
    const parsed = reviewRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      throw invalidRequest(
        'Send JSON: {"action": "approve"} or {"action": "correct", "value": "..."}, with an optional "note"',
      );
    }
    const outcome = await reviewValue(db, redis, req.params.id as string, parsed.data);
    switch (outcome.status) {
      case "created":
        res.status(201).json(outcome.review);
        return;
      case "not_found":
        throw notFound("Value");
      case "invalid":
        throw invalidRequest(outcome.message);
      case "superseded":
        throw new HttpError(
          409,
          "version_superseded",
          "A newer version has been extracted. Review its values instead.",
        );
    }
  });

  app.use((_req, _res, next) => next(notFound("Route")));
  app.use(errorHandler);

  return app;
}
