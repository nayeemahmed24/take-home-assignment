-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "DocumentType" AS ENUM ('invoice', 'lease', 'market_report');

-- CreateEnum
CREATE TYPE "VersionStatus" AS ENUM ('queued', 'extracting', 'extracted', 'failed');

-- CreateEnum
CREATE TYPE "AttemptOutcome" AS ENUM ('running', 'succeeded', 'failed');

-- CreateEnum
CREATE TYPE "FieldType" AS ENUM ('string', 'date', 'money', 'number', 'percent');

-- CreateEnum
CREATE TYPE "ReviewAction" AS ENUM ('approved', 'corrected');

-- CreateTable
CREATE TABLE "documents" (
    "id" TEXT NOT NULL,
    "type" "DocumentType" NOT NULL,
    "title" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "document_versions" (
    "id" TEXT NOT NULL,
    "document_id" TEXT NOT NULL,
    "version_no" INTEGER NOT NULL,
    "file" BYTEA NOT NULL,
    "file_sha256" TEXT NOT NULL,
    "parsed_text" TEXT,
    "status" "VersionStatus" NOT NULL DEFAULT 'queued',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "next_run_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "started_at" TIMESTAMP(3),
    "lease_token" TEXT,
    "lease_expires_at" TIMESTAMP(3),
    "error" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "document_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "extraction_attempts" (
    "id" TEXT NOT NULL,
    "version_id" TEXT NOT NULL,
    "attempt_no" INTEGER NOT NULL,
    "model" TEXT,
    "prompt" TEXT,
    "raw_response" TEXT,
    "outcome" "AttemptOutcome" NOT NULL DEFAULT 'running',
    "error" TEXT,
    "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMP(3),

    CONSTRAINT "extraction_attempts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "extracted_values" (
    "id" TEXT NOT NULL,
    "version_id" TEXT NOT NULL,
    "field" TEXT NOT NULL,
    "field_type" "FieldType" NOT NULL,
    "value" TEXT,
    "evidence" TEXT,
    "gap_reason" TEXT,
    "previous_value_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "extracted_values_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reviews" (
    "id" SERIAL NOT NULL,
    "value_id" TEXT NOT NULL,
    "action" "ReviewAction" NOT NULL,
    "corrected_value" TEXT,
    "note" TEXT,
    "carried_from_review_id" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "reviews_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "document_versions_status_next_run_at_idx" ON "document_versions"("status", "next_run_at");

-- CreateIndex
CREATE INDEX "document_versions_status_lease_expires_at_idx" ON "document_versions"("status", "lease_expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "document_versions_document_id_version_no_key" ON "document_versions"("document_id", "version_no");

-- CreateIndex
CREATE INDEX "extraction_attempts_version_id_idx" ON "extraction_attempts"("version_id");

-- CreateIndex
CREATE UNIQUE INDEX "extracted_values_version_id_field_key" ON "extracted_values"("version_id", "field");

-- CreateIndex
CREATE INDEX "reviews_value_id_id_idx" ON "reviews"("value_id", "id");

-- AddForeignKey
ALTER TABLE "document_versions" ADD CONSTRAINT "document_versions_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "documents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "extraction_attempts" ADD CONSTRAINT "extraction_attempts_version_id_fkey" FOREIGN KEY ("version_id") REFERENCES "document_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "extracted_values" ADD CONSTRAINT "extracted_values_version_id_fkey" FOREIGN KEY ("version_id") REFERENCES "document_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "extracted_values" ADD CONSTRAINT "extracted_values_previous_value_id_fkey" FOREIGN KEY ("previous_value_id") REFERENCES "extracted_values"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_value_id_fkey" FOREIGN KEY ("value_id") REFERENCES "extracted_values"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_carried_from_review_id_fkey" FOREIGN KEY ("carried_from_review_id") REFERENCES "reviews"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Added by hand: rules Prisma cannot express.

-- A value must carry evidence; otherwise it is a gap with a reason. Never both, never neither.
ALTER TABLE "extracted_values" ADD CONSTRAINT "extracted_values_value_or_gap" CHECK (
  ("value" IS NOT NULL AND "evidence" IS NOT NULL AND "gap_reason" IS NULL)
  OR ("value" IS NULL AND "evidence" IS NULL AND "gap_reason" IS NOT NULL)
);

-- A correction has a corrected value; an approval does not.
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_correction_has_value" CHECK (
  ("action" = 'corrected') = ("corrected_value" IS NOT NULL)
);

-- A version being extracted always has an owner and a deadline.
ALTER TABLE "document_versions" ADD CONSTRAINT "document_versions_lease" CHECK (
  "status" <> 'extracting'
  OR ("lease_token" IS NOT NULL AND "lease_expires_at" IS NOT NULL AND "started_at" IS NOT NULL)
);

ALTER TABLE "document_versions" ADD CONSTRAINT "document_versions_version_no_positive" CHECK ("version_no" >= 1);
